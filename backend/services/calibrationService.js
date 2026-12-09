import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import * as visionModel from '../db/visionModel.js';
import * as configModel from '../db/configModel.js';
import * as captureService from './captureService.js';
import * as logModel from '../db/logModel.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const SOLVE_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/solve_handeye.py');
const SIM_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/sim_calibration.py');
const BOARD_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/board_pose.py');
const ROBOT_TCP_SCRIPT = path.join(PROJECT_ROOT, 'robot/query_tcp.py');

export const DEFAULT_BOARD = {
  type: 'charuco',
  dictionary: 'DICT_6X6_250',
  squaresX: 8,
  squaresY: 6,
  squareLength: 30,
  markerLength: 22
};

export const DEFAULT_INTRINSICS = {
  fx: 600,
  fy: 600,
  cx: 320,
  cy: 240,
  width: 640,
  height: 480,
  D: []
};

const MIN_SAMPLES = 6;          // 数学下限；UI 建议 12+
const PASS_TRANSLATION_RMS_MM = 1.0;
const PASS_ROTATION_RMS_DEG = 0.5;

function runPython(scriptPath, args = [], stdinData = null, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', scriptPath, ...args], {
        cwd: PROJECT_ROOT,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });
      trackProcess(proc);
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`));
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(reject, new Error(`Python 执行超时 (${timeoutMs / 1000}s)`));
    }, timeoutMs);

    if (stdinData !== null) {
      proc.stdin.on('error', () => {});
      proc.stdin.write(stdinData);
      proc.stdin.end();
    } else {
      proc.stdin.end();
    }

    proc.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });
    proc.on('error', (err) => finish(reject, new Error(`Python 启动失败: ${err.message}`)));
    proc.on('close', (code) => {
      if (settled) return;
      const text = stdout.trim();
      let result = null;
      try {
        result = text ? JSON.parse(text) : null;
      } catch {
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start >= 0 && end > start) {
          try { result = JSON.parse(text.slice(start, end + 1)); } catch { /* ignore */ }
        }
      }
      if (!result) {
        console.error('[Calibration] Python stderr:', stderr.slice(-500));
        return finish(reject, new Error(stderr.trim().slice(-300) || `Python 未返回 JSON (exit ${code})`));
      }
      if (result.success === false) {
        return finish(reject, new Error(result.message || '算法执行失败'));
      }
      finish(resolve, result);
    });
  });
}

function writeAudit(req, action, message, eventData) {
  logModel.write({
    event_type: 'system',
    level: 'info',
    category: '标定',
    message,
    operator: req.user?.username || 'system',
    event_data: { action, ...eventData }
  }).catch((err) => console.warn('[CalibrationAudit] 写入失败:', err.message));
}

export function getDefaults() {
  return { board: DEFAULT_BOARD, intrinsics: DEFAULT_INTRINSICS };
}

export async function getConfigInfo() {
  const sessions = await visionModel.listSessions(10);
  const versions = await visionModel.getVersions(null);
  const active = versions.filter((v) => v.is_active);
  return {
    defaults: getDefaults(),
    sessions,
    versions,
    active
  };
}

export async function createSession({ cameraKey, rigType, boardParams, intrinsics, toolTarget, operator, note }) {
  if (!cameraKey) throw new Error('缺少相机标识');
  if (!['eye_to_hand', 'eye_in_hand'].includes(rigType)) {
    throw new Error('rigType 必须是 eye_to_hand 或 eye_in_hand');
  }
  const result = await visionModel.createSession({
    cameraKey,
    rigType,
    boardParams: boardParams || DEFAULT_BOARD,
    intrinsics: intrinsics || DEFAULT_INTRINSICS,
    toolTarget: toolTarget || null,
    operator: operator || '',
    note: note || ''
  });
  return visionModel.getSession(result.id);
}

async function queryRobotTcp() {
  const robotIp = await configModel.getRobotIp();
  const result = await runPython(ROBOT_TCP_SCRIPT, [JSON.stringify({ ip: robotIp })], null, 20000);
  if (!result.success || !Array.isArray(result.pose)) {
    throw new Error(result.message || '机器人 TCP 读取失败');
  }
  return result.pose;
}

/** 供坐标变换使用：读取机器人当前 TCP（T_base_tool） */
export async function getRobotTcpPose() {
  return queryRobotTcp();
}

async function detectBoard(imagePath, boardParams, intrinsics) {
  const payload = JSON.stringify({
    imagePath,
    board: boardParams || DEFAULT_BOARD,
    intrinsics: intrinsics || DEFAULT_INTRINSICS
  });
  return runPython(BOARD_SCRIPT, [], payload, 30000);
}

/**
 * 采集一个真实样本：
 *  1) 抓取当前相机画面
 *  2) 读取机器人 TCP（T_base_tool）
 *  3) 检测标定板（T_cam_target）
 */
export async function captureSample(sessionId, { camera, operator } = {}) {
  const session = await visionModel.getSession(sessionId);
  if (!session) throw new Error('标定会话不存在');
  if (!camera || (camera.type !== 'realsense' && !(Number(camera.index) >= 0))) {
    throw new Error('缺少有效的相机选择');
  }

  const capture = await captureService.captureFrame({
    index: Number(camera.index),
    type: camera.type === 'realsense' ? 'realsense' : 'webcam',
    serial: camera.serial,
    streamType: 'color'
  });

  const robotPose = await queryRobotTcp();
  const board = await detectBoard(capture.path, session.board_params, session.intrinsics);

  const seq = (session.samples?.length || 0) + 1;
  const inserted = await visionModel.addSample(sessionId, {
    seq,
    robotPose,
    boardPose: board.boardPose,
    corners: board.corners,
    imagePath: capture.path,
    quality: {
      reprojRms: board.reprojRms,
      cornerCount: board.cornerCount,
      foundRatio: board.foundRatio,
      synthetic: false,
      operator: operator || ''
    }
  });

  return { id: inserted.id, seq, robotPose, boardPose: board.boardPose, quality: board };
}

/**
 * 生成仿真样本（无硬件）。
 */
export async function simulateSamples(sessionId, { count = 20, seed = 42, noiseT = 0.5, noiseR = 0.2, truthExtrinsics = null, truthToolTarget = null } = {}) {
  const session = await visionModel.getSession(sessionId);
  if (!session) throw new Error('标定会话不存在');

  const payload = JSON.stringify({
    count: Math.max(1, Math.min(100, Number(count) || 20)),
    rigType: session.rig_type,
    seed: Number(seed) || 42,
    noiseT: Number(noiseT) || 0,
    noiseR: Number(noiseR) || 0,
    truthExtrinsics: truthExtrinsics ?? null,
    truthToolTarget: truthToolTarget ?? null
  });
  const generated = await runPython(SIM_SCRIPT, [payload], null, 30000);
  if (!generated.success || !Array.isArray(generated.samples)) {
    throw new Error(generated.message || '仿真样本生成失败');
  }

  let seq = session.samples?.length || 0;
  const inserted = [];
  for (const sample of generated.samples) {
    seq += 1;
    const row = await visionModel.addSample(sessionId, {
      seq,
      robotPose: sample.robot_pose,
      boardPose: sample.board_pose,
      corners: [],
      imagePath: '',
      quality: { synthetic: true, noiseT: payload.noiseT, noiseR: payload.noiseR }
    });
    inserted.push(row.id);
  }

  return {
    inserted: inserted.length,
    sampleIds: inserted,
    truth: generated.truth
  };
}

export async function deleteSample(sessionId, sampleId) {
  return visionModel.deleteSample(sessionId, sampleId);
}

export async function solveSession(sessionId, { method = 'PARK', optimizeToolTarget, refine = true } = {}) {
  const session = await visionModel.getSession(sessionId);
  if (!session) throw new Error('标定会话不存在');
  const samples = session.samples || [];
  if (samples.length < MIN_SAMPLES) {
    throw new Error(`样本数量不足：当前 ${samples.length}，至少需要 ${MIN_SAMPLES}（推荐 12+）`);
  }

  const payload = JSON.stringify({
    samples: samples.map((s) => ({
      robot_pose: s.robot_pose,
      board_pose: s.board_pose
    })),
    rig_type: session.rig_type,
    method,
    tool_target: session.tool_target,
    optimize_tool_target: optimizeToolTarget ?? !session.tool_target,
    refine
  });

  const solved = await runPython(SOLVE_SCRIPT, [], payload, 60000);
  const metrics = solved.metrics || {};
  const passed =
    Number(metrics.translationRmsMm) <= PASS_TRANSLATION_RMS_MM &&
    Number(metrics.rotationRmsDeg) <= PASS_ROTATION_RMS_DEG &&
    samples.length >= MIN_SAMPLES;

  const saved = await visionModel.saveCalibration({
    sessionId,
    cameraKey: session.camera_key,
    rigType: session.rig_type,
    extrinsics: solved.extrinsics,
    intrinsics: session.intrinsics,
    metrics: { ...metrics, passed },
    sampleCount: samples.length,
    operator: session.operator
  });

  await visionModel.updateSession(sessionId, { status: 'solved' });

  return {
    calibrationId: saved.id,
    version: saved.version,
    extrinsics: solved.extrinsics,
    toolTarget: solved.toolTarget || null,
    metrics: { ...metrics, passed },
    sampleCount: samples.length
  };
}

export async function activateCalibration(id, req) {
  const calibration = await visionModel.getVersions(null).then((list) => list.find((v) => v.id === Number(id)));
  if (!calibration) throw new Error('标定版本不存在');
  if (!calibration.metrics?.passed) {
    throw new Error('该标定版本未通过精度门槛，禁止激活');
  }
  const active = await visionModel.activateCalibration(calibration.id);
  await visionModel.updateSession(calibration.session_id, { status: 'active' });
  writeAudit(req, 'calibration_activate', `激活标定 ${calibration.camera_key} v${calibration.version}`, {
    cameraKey: calibration.camera_key,
    version: calibration.version,
    metrics: calibration.metrics
  });
  return active;
}

export async function getActive(cameraKey) {
  return visionModel.getActiveCalibration(cameraKey);
}

export async function getVersions(cameraKey) {
  return visionModel.getVersions(cameraKey);
}

export async function getSession(sessionId) {
  return visionModel.getSession(sessionId);
}

/**
 * 数学自检：用合成数据验证当前求解链路的方向与精度。
 */
export async function runSelfTest({ rigType = 'eye_to_hand', count = 20, seed = 42 } = {}) {
  const payload = JSON.stringify({
    selftest: true,
    rig_type: rigType,
    count,
    seed
  });
  return runPython(SOLVE_SCRIPT, [], payload, 60000);
}
