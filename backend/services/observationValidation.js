// P0.2：规划执行与能力检查共用同一套观测有效性校验。
// 关键约束：使用观测绑定的标定；眼在手必须使用与图像采集时刻同步的机器人位姿。

import fs from 'node:fs';

import * as visionModel from '../db/visionModel.js';

export const OBSERVATION_ERROR_CODES = Object.freeze([
  'DEPTH_NO_FRAME', 'DEPTH_STALE_OBSERVATION', 'TRANSFORM_NO_INTRINSICS',
  'TRANSFORM_CALIBRATION_MISSING', 'TRANSFORM_CALIBRATION_MISMATCH',
  'TRANSFORM_ROBOT_POSE_MISSING', 'TRANSFORM_ROBOT_POSE_TIME_UNKNOWN',
  'TRANSFORM_ROBOT_POSE_STALE', 'OBSERVATION_CLOCK_UNKNOWN'
]);

export function observationError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const poseToleranceMs = () => {
  const value = Number(process.env.IPRIS_OBSERVATION_POSE_TOLERANCE_MS);
  return Number.isFinite(value) && value >= 0 ? value : 1000;
};

// Number(null) === 0，不能直接用于时间转换；缺失值必须显式拒绝。
const finiteTime = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function validatePoseSync(meta, calibration, toleranceMs = poseToleranceMs()) {
  if (calibration?.rig_type === 'eye_to_hand') return { required: false };
  const pose = meta?.robotPose;
  if (!pose || !Array.isArray(pose.matrix)) {
    throw observationError('TRANSFORM_ROBOT_POSE_MISSING', '观测缺少抓帧时刻机器人位姿，请重新抓帧');
  }
  if (meta?.captureClock !== 'utc' || pose.clock !== 'utc') {
    throw observationError('OBSERVATION_CLOCK_UNKNOWN', '图像与位姿缺少可比较的 UTC 时钟来源，请重新抓帧');
  }
  const sampleAt = finiteTime(pose.sampleAt);
  const imageAt = finiteTime(meta.sampledAt);
  if (sampleAt === null || imageAt === null) {
    throw observationError('TRANSFORM_ROBOT_POSE_TIME_UNKNOWN', '无法确认位姿与图像的采集时刻，请重新抓帧');
  }
  if (Math.abs(sampleAt - imageAt) > toleranceMs) {
    throw observationError('TRANSFORM_ROBOT_POSE_STALE', '机器人位姿与图像采集时刻不同步，请重新抓帧');
  }
  return { required: true, sampleAt, imageAt };
}

export async function validateGraspObservation(meta, { cameraKey } = {}) {
  if (!meta) throw observationError('DEPTH_NO_FRAME', '抓帧记录不存在或已过期');
  if (!meta.depthPath || !fs.existsSync(meta.depthPath)) {
    throw observationError('DEPTH_NO_FRAME', '该抓帧没有可用深度数据');
  }
  if (!meta.intrinsics?.fx) {
    throw observationError('TRANSFORM_NO_INTRINSICS', '抓帧缺少相机内参');
  }
  if (meta.expiresAt && Date.parse(String(meta.expiresAt)) <= Date.now()) {
    throw observationError('DEPTH_STALE_OBSERVATION', '抓帧已过期，请重新采集');
  }
  if (cameraKey && cameraKey !== meta.cameraKey) {
    throw observationError('TRANSFORM_CALIBRATION_MISMATCH', '请求相机与观测相机不一致，请重新抓帧');
  }
  if (meta.calibrationId === null || meta.calibrationId === undefined || meta.calibrationId === ''
    || !Number.isFinite(Number(meta.calibrationId))) {
    throw observationError('TRANSFORM_CALIBRATION_MISSING', '观测未绑定标定版本，请重新抓帧');
  }
  const calibration = await visionModel.getCalibrationById(Number(meta.calibrationId));
  if (!calibration || calibration.camera_key !== meta.cameraKey) {
    throw observationError('TRANSFORM_CALIBRATION_MISMATCH', '观测绑定的标定不存在或与相机不匹配，请重新抓帧');
  }

  const poseSync = validatePoseSync(meta, calibration);
  return { calibration, eyeInHand: poseSync.required };
}
