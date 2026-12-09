import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = await mkdtemp(path.join(tmpdir(), 'ipris-observation-sync-'));
process.env.IPRIS_VISION_DB = path.join(root, 'vision.db');
process.env.IPRIS_CAPTURE_DIR = path.join(root, 'captures');
process.env.IPRIS_OBSERVATION_POSE_TOLERANCE_MS = '250';

const visionModel = await import('../db/visionModel.js');
const captureService = await import('../services/captureService.js');
const { robotService } = await import('../services/robotService.js');
const { validateGraspObservation } = await import('../services/observationValidation.js');

const intrinsics = { fx: 600, fy: 600, cx: 320, cy: 240, width: 640, height: 480 };
const identity = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];

const setupCalibration = async () => {
  await visionModel.init();
  const session = await visionModel.createSession({ cameraKey: 'sim-camera-0', rigType: 'eye_in_hand', intrinsics, operator: 'test' });
  const saved = await visionModel.saveCalibration({
    sessionId: session.id, cameraKey: 'sim-camera-0', rigType: 'eye_in_hand',
    extrinsics: identity, intrinsics, metrics: {}, sampleCount: 1, operator: 'test'
  });
  await visionModel.activateCalibration(saved.id);
  return saved.id;
};

const publishRobotState = sampleAt => {
  robotService.handleLine(JSON.stringify({
    type: 'state',
    ts: new Date(sampleAt).toISOString(),
    data: { tcp: [100, 200, 300, 0, 0, 0], joints: [0, 0, 0, 0, 0, 0] }
  }));
};

const captureWithDelay = async (captureAt, { clock = 'utc' } = {}) => {
  const result = {
    success: true,
    capturedAt: new Date(captureAt).toISOString(),
    ...(clock ? { clock } : {}),
    intrinsics,
    quality: {}
  };
  return captureService.captureColorDepth({
    camera: { index: 0, type: 'webcam' },
    simulate: true,
    operator: 'test',
    capturePython: async (_script, payload) => {
      // 图像取得后，编码/写盘/进程通信耗时不应改变 capturedAt。
      await delay(120);
      fs.writeFileSync(payload.colorPath, Buffer.from('jpg'));
      fs.writeFileSync(payload.depthPath, Buffer.from('png'));
      return result;
    }
  });
};

test('observation sync survives capture processing and state transport delays after persistence', async t => {
  t.after(async () => {
    await visionModel.closeVisionDb();
    await rm(root, { recursive: true, force: true });
  });
  const calibrationId = await setupCalibration();
  const captureAt = Date.now();

  // 状态帧先到达，随后图像采集；后端接收时间在两者之后才发生。
  publishRobotState(captureAt);
  const receivedAt = Date.now();
  const capture = await captureWithDelay(captureAt);
  assert.ok(receivedAt >= captureAt);
  assert.equal(capture.sampledAt, captureAt);
  assert.equal(capture.captureClock, 'utc');

  // 清空内存缓存后从数据库读取，验证时钟来源被独立持久化。
  captureService.clearCaptureCache();
  const stored = await captureService.getCaptureMeta(capture.id);
  assert.equal(stored.captureClock, 'utc');
  assert.equal(stored.calibrationId, calibrationId);
  assert.equal(stored.robotPose.clock, 'utc');
  assert.ok(stored.robotPose.receivedAt >= stored.robotPose.sampleAt);
  const validated = await validateGraspObservation(stored);
  assert.equal(validated.eyeInHand, true);
  assert.equal(validated.calibration.id, calibrationId);

  // 状态帧时间比图像采集时间早 60 秒：即使都标 UTC 也必须阻断。
  const staleAt = captureAt - 60_000;
  publishRobotState(staleAt);
  const stale = await captureWithDelay(captureAt);
  captureService.clearCaptureCache();
  const staleStored = await captureService.getCaptureMeta(stale.id);
  await assert.rejects(validateGraspObservation(staleStored), error => error.code === 'TRANSFORM_ROBOT_POSE_STALE');

  // 历史观测缺少图像时钟来源时，不借用机器人位姿的 clock。
  const missingClockId = 'missing-image-clock';
  fs.writeFileSync(path.join(root, 'captures/missing.png'), Buffer.from('png'));
  await visionModel.saveDepthCapture({
    id: missingClockId,
    cameraKey: 'sim-camera-0',
    colorPath: path.join(root, 'captures/missing.jpg'),
    depthPath: path.join(root, 'captures/missing.png'),
    intrinsics,
    quality: {},
    calibrated: true,
    operator: 'test',
    calibrationId,
    sampledAt: captureAt,
    captureClock: null,
    robotPose: { matrix: identity, sampleAt: captureAt, clock: 'utc' }
  });
  captureService.clearCaptureCache();
  const missingClock = await captureService.getCaptureMeta(missingClockId);
  assert.equal(missingClock.captureClock, null);
  await assert.rejects(validateGraspObservation(missingClock), error => error.code === 'OBSERVATION_CLOCK_UNKNOWN');
});
