import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';
import { cameraKey, getLatestFrame } from './frameCache.js';
import * as visionModel from '../db/visionModel.js';
import { robotService } from './robotService.js';
import { tcpPoseToMatrix } from '../utils/pose.js';

/**
 * 相机单帧抓取服务
 *
 * 算法链路（检测 → 选择 → 分割）必须使用同一张图，否则坐标对不上。
 * /api/detect 抓帧后返回 capture_id，后续接口携带同一个 capture_id 复用该帧。
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SCRIPT_PATH = path.resolve(__dirname, '../../algorithm/camera/capture_frame.py');
const RGBD_SCRIPT_PATH = path.resolve(__dirname, '../../algorithm/camera/capture_rgbd.py');
const SIM_DEPTH_SCRIPT_PATH = path.resolve(__dirname, '../../algorithm/vision/sim_depth.py');
const CAPTURE_DIR = path.resolve(process.env.IPRIS_CAPTURE_DIR || path.resolve(__dirname, '../tmp/captures'));
const TTL_MS = 10 * 60 * 1000;
const MAX_CAPTURES = 30;

/** @type {Map<string, { path: string; createdAt: number; depthPath?: string; intrinsics?: any; quality?: any; cameraKey?: string; simulated?: boolean }>} */
const captures = new Map();

function removeCaptureFiles(item) {
  for (const file of [item?.path, item?.depthPath]) {
    if (!file) continue;
    try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
  }
}

function cleanup() {
  const now = Date.now();
  for (const [id, item] of captures) {
    if (now - item.createdAt > TTL_MS) {
      removeCaptureFiles(item);
      captures.delete(id);
    }
  }
  // 超量时删除最旧的
  if (captures.size > MAX_CAPTURES) {
    const sorted = [...captures.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (let i = 0; i < sorted.length - MAX_CAPTURES; i += 1) {
      const [id, item] = sorted[i];
      removeCaptureFiles(item);
      captures.delete(id);
    }
  }
}

/** 取帧：返回 { id, path }；失败抛出带明确原因的错误 */
export function captureFrame({ index = -1, type = 'webcam', serial, streamType = 'color' } = {}) {
  return new Promise((resolve, reject) => {
    if (type === 'realsense') {
      if (!serial) return reject(new Error('RealSense 相机缺少序列号'));
    } else if (!Number.isFinite(Number(index)) || Number(index) < 0) {
      return reject(new Error('未选择有效的相机'));
    }

    cleanup();

    // 预览流正在运行时，优先复用最新帧：既快，又避免相机被独占
    const cachedFrame = getLatestFrame(cameraKey(Number(index), type, serial, 'color'));
    if (cachedFrame && cachedFrame.length) {
      const cachedId = crypto.randomUUID();
      const cachedPath = path.join(CAPTURE_DIR, `capture_${cachedId}.jpg`);
      try {
        fs.mkdirSync(CAPTURE_DIR, { recursive: true });
        fs.writeFileSync(cachedPath, cachedFrame);
        captures.set(cachedId, { path: cachedPath, createdAt: Date.now() });
        return resolve({ id: cachedId, path: cachedPath, size: cachedFrame.length });
      } catch (err) {
        console.warn('[CaptureService] 写入缓存帧失败，改为现场抓帧:', err.message);
      }
    }

    const id = crypto.randomUUID();
    const outputPath = path.join(CAPTURE_DIR, `capture_${id}.jpg`);
    const payload = JSON.stringify({
      index: Number(index),
      type,
      serial: serial || null,
      stream: streamType || 'color',
      output: outputPath,
    });

    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', SCRIPT_PATH, payload], {
        cwd: path.resolve(__dirname, '../..'),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      trackProcess(proc);
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`));
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(proc);
      reject(new Error('相机取帧超时（15s）'));
    }, 15000);

    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });

    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Python 启动失败: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      try {
        const text = stdout.trim();
        let result = null;
        if (text) {
          try {
            result = JSON.parse(text);
          } catch {
            const start = text.indexOf('{');
            const end = text.lastIndexOf('}');
            if (start >= 0 && end > start) {
              try { result = JSON.parse(text.slice(start, end + 1)); } catch { /* ignore */ }
            }
          }
        }
        if (!result || !result.success) {
          throw new Error(result?.message || stderr.trim().slice(-300) || `取帧失败 (exit ${code})`);
        }
        const stat = fs.statSync(outputPath);
        if (!stat.size) throw new Error('相机返回了空帧');
        captures.set(id, { path: outputPath, createdAt: Date.now() });
        resolve({ id, path: outputPath, size: stat.size });
      } catch (err) {
        try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

/** 根据 capture_id 取回帧路径；过期/不存在返回 null */
export function getCapture(id) {
  if (!id) return null;
  const item = captures.get(id);
  if (!item) return null;
  if (Date.now() - item.createdAt > TTL_MS) {
    removeCaptureFiles(item);
    captures.delete(id);
    return null;
  }
  try {
    if (!fs.existsSync(item.path)) {
      captures.delete(id);
      return null;
    }
  } catch {
    return null;
  }
  return item;
}

/* ============================================================
   A2：彩色 + 深度抓帧
   ============================================================ */

function runPythonJson(scriptPath, payload, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', scriptPath, JSON.stringify(payload)], {
        windowsHide: true,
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
      finish(reject, new Error(`抓帧超时 (${timeoutMs / 1000}s)`));
    }, timeoutMs);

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
        console.error('[CaptureService] stderr:', stderr.slice(-400));
        return finish(reject, new Error(stderr.trim().slice(-300) || `抓帧失败 (exit ${code})`));
      }
      if (result.success === false) {
        return finish(reject, new Error(result.message || '抓帧失败'));
      }
      finish(resolve, result);
    });
  });
}

/**
 * 抓取彩色 + 深度（同一帧，已对齐）
 * - 真实：RealSense（需序列号）
 * - 仿真：simulate=true 或 IPRIS_VISION_SIM=1
 */
export async function captureColorDepth({
  camera = {}, simulate = false, operator = '', seed = 42, noiseMm = 0.8,
  parentCaptureId = null, targetId = null, capturePython = runPythonJson,
  targetBaseMm = null, extrinsics = null
} = {}) {
  const type = camera.type === 'realsense' ? 'realsense' : 'webcam';
  const index = Number(camera.index);
  const serial = camera.serial;
  const useSim = Boolean(simulate) || process.env.IPRIS_VISION_SIM === '1';

  if (!useSim) {
    if (type !== 'realsense' || !serial) {
      throw new Error('深度采集需要 RealSense 相机；无硬件时可使用仿真抓帧');
    }
  } else if (type === 'realsense' && !serial && !useSim) {
    throw new Error('RealSense 相机缺少序列号');
  }

  cleanup();

  const id = crypto.randomUUID();
  const colorPath = path.join(CAPTURE_DIR, `capture_${id}_color.jpg`);
  const depthPath = path.join(CAPTURE_DIR, `capture_${id}_depth.png`);
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });

  const payload = {
    serial: serial || null,
    colorPath,
    depthPath,
    seed,
    noiseMm,
    maxDepthMm: 3000,
    ...(targetBaseMm ? { targetBaseMm } : {}),
    ...(extrinsics ? { extrinsics } : {})
  };

  const result = useSim
    ? await capturePython(SIM_DEPTH_SCRIPT_PATH, payload, 20000)
    : await capturePython(RGBD_SCRIPT_PATH, payload, 20000);
  const sampledAt = Date.parse(result?.capturedAt ?? '');
  if (!Number.isFinite(sampledAt) || result?.clock !== 'utc') {
    throw new Error('抓帧脚本未提供可信 UTC 采集时间，已拒绝关联机器人位姿');
  }

  const key = useSim
    ? `sim-camera-${index >= 0 ? index : 0}`
    : cameraKey(index, type, serial, 'color');

  const state = robotService.getState?.();
  const matrix = state?.tcpMatrix || tcpPoseToMatrix(state?.tcp);
  const poseSampleAt = Date.parse(state?.ts ?? '');
  const poseClock = state?.clock === 'utc' ? 'utc' : null;
  const activeCalibration = await visionModel.getActiveCalibration(key).catch(() => null);
  const cleanId = value => typeof value === 'string' && value.trim() ? value.trim().slice(0, 128) : null;
  const meta = {
    id,
    path: colorPath,
    colorPath,
    depthPath,
    cameraKey: key,
    intrinsics: result.intrinsics || {},
    quality: result.quality || {},
    simulated: useSim,
    createdAt: Date.now(),
    sampledAt,
    captureClock: 'utc',
    parentCaptureId: cleanId(parentCaptureId),
    targetId: cleanId(targetId),
    calibrationId: activeCalibration?.id ?? null,
    robotPose: matrix ? {
      matrix, tcp: state?.tcp ?? null, joints: state?.joints ?? null,
      sampleAt: Number.isFinite(poseSampleAt) ? poseSampleAt : null,
      clock: poseClock,
      receivedAt: state?.receivedAt ?? null,
      at: Date.now()
    } : null,
    expiresAt: new Date(sampledAt + TTL_MS).toISOString()
  };
  captures.set(id, meta);

  await visionModel.saveDepthCapture({
    id,
    cameraKey: key,
    colorPath,
    depthPath,
    aligned: true,
    intrinsics: meta.intrinsics,
    quality: meta.quality,
    operator,
    captureClock: meta.captureClock,
    parentCaptureId: meta.parentCaptureId,
    targetId: meta.targetId,
    sampledAt,
    robotPose: meta.robotPose,
    calibrationId: meta.calibrationId,
    expiresAt: meta.expiresAt
  }).catch((err) => console.warn('[CaptureService] 写入深度抓帧记录失败:', err.message));

  return {
    id,
    cameraKey: key,
    intrinsics: meta.intrinsics,
    quality: meta.quality,
    simulated: useSim,
    createdAt: new Date(meta.createdAt).toISOString(),
    sampledAt: meta.sampledAt,
    captureClock: meta.captureClock,
    parentCaptureId: meta.parentCaptureId,
    targetId: meta.targetId,
    calibrationId: meta.calibrationId,
    robotPose: meta.robotPose
  };
}

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}

/** 仅用于隔离测试：强制后续读取走数据库，验证持久化字段。 */
export function clearCaptureCache() {
  captures.clear();
}

/** 读取抓帧元数据（内存优先，DB 兜底） */
export async function getCaptureMeta(id) {
  const item = getCapture(id);
  if (item) {
    return {
      id,
      cameraKey: item.cameraKey || '',
      intrinsics: item.intrinsics || {},
      quality: item.quality || {},
      simulated: Boolean(item.simulated),
      depthPath: item.depthPath || '',
      colorPath: item.path || item.colorPath || '',
      sampledAt: item.sampledAt ?? item.createdAt ?? null,
      captureClock: item.captureClock ?? null,
      parentCaptureId: item.parentCaptureId ?? null,
      targetId: item.targetId ?? null,
      calibrationId: item.calibrationId ?? null,
      robotPose: item.robotPose ?? null,
      expiresAt: item.expiresAt ?? null
    };
  }
  const row = await visionModel.getDepthCapture(id);
  if (!row) return null;
  const robotPose = parseJson(row.robot_pose, null);
  return {
    id: row.id,
    cameraKey: row.camera_key,
    intrinsics: row.intrinsics,
    quality: row.quality,
    simulated: Boolean(row.quality?.synthetic || row.quality?.simulated),
    depthPath: row.depth_path,
    colorPath: row.color_path,
    sampledAt: row.sampled_at ? Date.parse(row.sampled_at) : null,
    captureClock: row.capture_clock ?? null,
    parentCaptureId: row.parent_capture_id ?? null,
    targetId: row.target_id ?? null,
    calibrationId: row.calibration_id ?? null,
    robotPose,
    expiresAt: row.expires_at ?? null
  };
}

/** 列出当前可用（未过期且文件存在）的 RGB-D 抓帧，供算子流输入选择。 */
export function listRecentCaptures(limit = 10) {
  cleanup();
  const list = [];
  for (const [id, item] of captures) {
    if (!item?.depthPath || !item?.path) continue;
    try {
      if (!fs.existsSync(item.path) || !fs.existsSync(item.depthPath)) continue;
    } catch {
      continue;
    }
    list.push({
      id,
      cameraKey: item.cameraKey || '',
      simulated: Boolean(item.simulated),
      calibrationId: item.calibrationId ?? null,
      quality: item.quality || null,
      sampledAt: item.sampledAt ?? item.createdAt ?? null,
      createdAt: item.createdAt
    });
  }
  return list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, limit);
}

/** 取深度 PNG 路径（用于接口下发） */
export async function getDepthFile(id) {
  const meta = await getCaptureMeta(id);
  if (!meta?.depthPath) return null;
  try {
    if (!fs.existsSync(meta.depthPath)) return null;
  } catch {
    return null;
  }
  return meta.depthPath;
}
