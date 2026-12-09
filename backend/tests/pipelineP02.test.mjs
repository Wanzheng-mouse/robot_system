import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { PYTHON_CMD } from '../utils/pythonEnv.js';

import { createArtifactStore } from '../services/artifactService.js';
import { STAGES, RUN_PLANS, STAGE_LABELS, getStage } from '../services/stageRegistry.js';
import { stageAvailability } from '../services/stageAvailability.js';
import { tcpPoseToMatrix } from '../utils/pose.js';
import { validatePoseSync } from '../services/observationValidation.js';

const execFileAsync = promisify(execFile);

test('P0.2 pose 可选且能力声明与抓取规划计划一致', () => {
  assert.equal(getStage('pose').implemented, true);
  assert.equal(getStage('pose').required, false);
  assert.equal(getStage('pose').availability, 'plan-only');
  assert.equal(getStage('grasp_plan').availability, 'depth-calibration');
  assert.deepEqual(RUN_PLANS['抓取规划'], ['grasp_plan']);
  assert.equal(STAGE_LABELS.grasp_plan, '抓取规划');
  assert.ok(getStage('grasp_plan').aliases.includes('抓取点选择'));
  assert.ok(STAGES.grasp_plan.output.includes('maskArtifactId'));
  assert.ok(STAGES.grasp_plan.output.includes('algorithmVersion'));
});

test('P0.2 capability availability 区分已实现与当前可运行', async () => {
  const detect = await stageAvailability('detect');
  assert.equal(detect.implemented, true);
  assert.equal(detect.available, true);
  const pose = await stageAvailability('pose');
  assert.equal(pose.implemented, true);
  assert.equal(pose.available, false);
  assert.match(pose.reason, /计划验证/);
});

test('P0.2 artifact 兼容层保存、引用、校验与过期', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ipris-p02-artifact-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createArtifactStore(root);
  const bytes = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
  const saved = store.saveArtifact({
    type: 'mask', captureId: 'cap-1', producer: 'legacy-maskBase64', bytes, meta: { source: 'test' }
  });
  assert.equal(saved.type, 'mask');
  assert.equal(saved.captureId, 'cap-1');
  assert.equal(saved.bytes, bytes.length);
  const loaded = store.getArtifact(saved.artifactId);
  assert.deepEqual(loaded.bytes, bytes);
  assert.equal(loaded.meta.source, 'test');
  assert.equal(store.getArtifact('not-found'), null);
});

test('P0.2 artifact 过期后不再返回，避免旧观测被复用', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ipris-p02-expiry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createArtifactStore(root);
  const saved = store.saveArtifact({ type: 'mask', captureId: 'cap-2', bytes: Buffer.from([1, 2, 3]), retentionMs: -1 });
  assert.equal(store.getArtifact(saved.artifactId), null);
});

test('P0.2 抓帧脚本在编码写盘前输出原始采集时间', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ipris-p02-capture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../algorithm/vision/sim_depth.py', import.meta.url));
  const payload = {
    colorPath: path.join(root, 'color.jpg'), depthPath: path.join(root, 'depth.png'), seed: 7, noiseMm: 0.5
  };
  const before = Date.now();
  const { stdout } = await execFileAsync(PYTHON_CMD, [script, JSON.stringify(payload)]);
  const result = JSON.parse(stdout);
  const capturedAt = Date.parse(result.capturedAt);
  const after = Date.now();
  assert.equal(result.clock, 'utc');
  assert.ok(Number.isFinite(capturedAt));
  assert.ok(capturedAt >= before - 1000 && capturedAt <= after);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(Date.parse(result.capturedAt), capturedAt);
});

test('P0.2 眼在手拒绝过期位姿与缺失时间，不回退当前 TCP', () => {
  const matrix = tcpPoseToMatrix([100, 200, 300, 0, 0, 0]);
  const calibration = { rig_type: 'eye_in_hand' };
  const observation = (sampleAt, extra = {}) => ({
    captureClock: 'utc', sampledAt: 1000,
    robotPose: { matrix, sampleAt, clock: 'utc' }, ...extra
  });
  assert.doesNotThrow(() => validatePoseSync(observation(1000), calibration, 100));
  // 图像采集后处理延迟：位姿时间来自帧到达时刻，仍与图像时间同步。
  assert.doesNotThrow(() => validatePoseSync(
    { ...observation(1000), processingDelayMs: 5000 }, calibration, 100
  ));
  // 消息传输延迟：机器人时间来自状态帧顶层 ts，不是后端接收时间。
  assert.doesNotThrow(() => validatePoseSync(
    { ...observation(1000), robotPose: { matrix, sampleAt: 1000, clock: 'utc', receivedAt: 6000 } }, calibration, 100
  ));
  assert.throws(() => validatePoseSync(observation(61000), calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_STALE');
  assert.throws(() => validatePoseSync(observation(1000, { robotPose: { matrix, clock: 'utc' } }), calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN');
  assert.throws(() => validatePoseSync(observation(1000, { captureClock: null }), calibration, 100),
    error => error.code === 'OBSERVATION_CLOCK_UNKNOWN');
  assert.throws(() => validatePoseSync({ captureClock: 'utc', sampledAt: 1000 }, calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_MISSING');
  // 两个时间同时为 null 时不能被 Number(null)===0 误判为同步。
  assert.throws(() => validatePoseSync({ captureClock: 'utc', sampledAt: null, robotPose: { matrix, sampleAt: null, clock: 'utc' } }, calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN');
  assert.throws(() => validatePoseSync({ captureClock: 'utc', sampledAt: undefined, robotPose: { matrix, sampleAt: 1000, clock: 'utc' } }, calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN');
  assert.throws(() => validatePoseSync({ captureClock: 'utc', sampledAt: 1000, robotPose: { matrix, sampleAt: '', clock: 'utc' } }, calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN');
  assert.throws(() => validatePoseSync({ captureClock: 'utc', sampledAt: 'not-a-time', robotPose: { matrix, sampleAt: 1000, clock: 'utc' } }, calibration, 100),
    error => error.code === 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN');
  assert.doesNotThrow(() => validatePoseSync(
    { sampledAt: 1000 }, { rig_type: 'eye_to_hand' }, 100
  ));
});

test('P0.2 抓帧时刻 TCP 位姿转换为 4x4 刚体变换', () => {
  const matrix = tcpPoseToMatrix([100, 200, 300, 0, 0, 0]);
  assert.equal(matrix.length, 4);
  assert.deepEqual(matrix[3], [0, 0, 0, 1]);
  assert.deepEqual([matrix[0][3], matrix[1][3], matrix[2][3]], [100, 200, 300]);
  assert.equal(tcpPoseToMatrix([1, 2, 3]), null);
});
