import path from 'path';
import { fileURLToPath } from 'url';

import * as visionModel from '../db/visionModel.js';
import * as captureService from './captureService.js';
import * as calibrationService from './calibrationService.js';
import { runPythonJsonFile } from '../utils/pythonRunner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const TRANSFORM_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/transform.py');

function httpError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function matMul(a, b) {
  const out = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[i][k] * b[k][j];
      out[i][j] = sum;
    }
  }
  return out;
}

/** 解析当前相机可用的 T_base_cam */
async function resolveExtrinsics(cameraKey, {
  calibrationId = null, robotPose = null, requireBound = false, boundCalibration = null
} = {}) {
  let active;
  if (requireBound) {
    if (!Number.isFinite(Number(calibrationId))) {
      throw httpError('TRANSFORM_CALIBRATION_MISSING', '观测未绑定标定版本，请重新抓帧');
    }
    active = boundCalibration ?? await visionModel.getCalibrationById(Number(calibrationId));
    if (!active || active.camera_key !== cameraKey) {
      throw httpError('TRANSFORM_CALIBRATION_MISMATCH', '观测绑定的标定不存在或与相机不匹配，请重新抓帧');
    }
  } else {
    active = await visionModel.getActiveCalibration(cameraKey);
  }
  if (!active) {
    throw httpError('TRANSFORM_NO_CALIBRATION', `相机 ${cameraKey} 没有激活的标定，请先在标定中心完成并激活标定`);
  }
  if (active.rig_type === 'eye_to_hand') {
    return { T: active.extrinsics, calibration: active };
  }
  // eye-in-hand：T_B_C = T_B_G · T_G_C，必须用抓帧时刻位姿，不能用当前位姿。
  if (!robotPose || !Array.isArray(robotPose.matrix)) {
    if (requireBound) {
      throw httpError('TRANSFORM_ROBOT_POSE_MISSING', '观测缺少抓帧时刻机器人位姿，无法复算，请重新抓帧');
    }
    return { T: matMul(await calibrationService.getRobotTcpPose(), active.extrinsics), calibration: active };
  }
  return { T: matMul(robotPose.matrix, active.extrinsics), calibration: active };
}

function calibrationInfo(cal) {
  return cal ? { id: cal.id, version: cal.version, rigType: cal.rig_type, metrics: cal.metrics } : null;
}

/** 供抓取规划使用：返回当前相机的 T_base_cam 与标定信息 */
export async function getBaseTransform(cameraKey, {
  calibrationId = null, robotPose = null, requireBound = false, boundCalibration = null
} = {}) {
  const { T, calibration } = await resolveExtrinsics(cameraKey, {
    calibrationId, robotPose, requireBound, boundCalibration
  });
  return { T, calibration: calibrationInfo(calibration) };
}

/** 像素 + 深度 → 相机/基座坐标 */
export async function transformPixel({ captureId, pixel, depthMm, cameraKey }) {
  if (!captureId) throw httpError('DEPTH_NO_FRAME', '缺少 captureId');
  if (!Array.isArray(pixel) || pixel.length !== 2) {
    throw httpError('TRANSFORM_BAD_PIXEL', '缺少有效像素坐标 pixel=[u,v]');
  }
  const meta = await captureService.getCaptureMeta(captureId);
  if (!meta) throw httpError('DEPTH_NO_FRAME', '抓帧记录不存在或已过期');
  if (!meta.depthPath) throw httpError('DEPTH_NO_FRAME', '该抓帧没有深度数据');
  if (!meta.intrinsics || !meta.intrinsics.fx) {
    throw httpError('TRANSFORM_NO_INTRINSICS', '抓帧缺少相机内参');
  }

  const key = cameraKey || meta.cameraKey;
  const { T, calibration } = await resolveExtrinsics(key);

  const result = await runPythonJsonFile(TRANSFORM_SCRIPT, {
    mode: 'transform',
    depthPath: meta.depthPath,
    pixel,
    depthMm,
    intrinsics: meta.intrinsics,
    extrinsics: T
  }, { timeoutMs: 20000 });

  return {
    ...result,
    cameraKey: key,
    calibration: calibrationInfo(calibration)
  };
}

/** 工作平面拟合（基座坐标） */
export async function fitPlane({ captureId, roi, cameraKey, thresholdMm = 1.5 }) {
  if (!captureId) throw httpError('DEPTH_NO_FRAME', '缺少 captureId');
  const meta = await captureService.getCaptureMeta(captureId);
  if (!meta) throw httpError('DEPTH_NO_FRAME', '抓帧记录不存在或已过期');
  if (!meta.depthPath) throw httpError('DEPTH_NO_FRAME', '该抓帧没有深度数据');
  if (!meta.intrinsics || !meta.intrinsics.fx) {
    throw httpError('TRANSFORM_NO_INTRINSICS', '抓帧缺少相机内参');
  }

  const key = cameraKey || meta.cameraKey;
  const { T, calibration } = await resolveExtrinsics(key);

  const result = await runPythonJsonFile(TRANSFORM_SCRIPT, {
    mode: 'plane_fit',
    depthPath: meta.depthPath,
    roi,
    thresholdMm,
    intrinsics: meta.intrinsics,
    extrinsics: T
  }, { timeoutMs: 30000 });

  return {
    ...result,
    cameraKey: key,
    calibration: calibrationInfo(calibration)
  };
}

/** 坐标变换数学自检（往返误差） */
export async function selfTest({ cameraKey } = {}) {
  let calibration = cameraKey ? await visionModel.getActiveCalibration(cameraKey) : null;
  if (!calibration) {
    const all = await visionModel.getVersions(null);
    calibration = all.find((v) => v.is_active) || null;
  }
  const T = calibration?.extrinsics || [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1]
  ];
  const K = calibration?.intrinsics || { fx: 600, fy: 600, cx: 320, cy: 240 };

  const result = await runPythonJsonFile(TRANSFORM_SCRIPT, {
    mode: 'self_test',
    intrinsics: K,
    extrinsics: T
  }, { timeoutMs: 15000 });

  return {
    ...result,
    cameraKey: cameraKey || calibration?.camera_key || null,
    calibration: calibrationInfo(calibration),
    passed: result.maxPointErrorMm <= 0.01 && result.maxPixelError <= 0.01
  };
}
