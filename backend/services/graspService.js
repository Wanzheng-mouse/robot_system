import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import * as captureService from './captureService.js';
import * as visionTransformService from './visionTransformService.js';
import { artifactStore, maskArtifactFromBase64 } from './artifactService.js';
import { validateGraspObservation, OBSERVATION_ERROR_CODES, observationError } from './observationValidation.js';
import { runPythonJsonFile } from '../utils/pythonRunner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const GRASP_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/grasp_pose.py');
const CAPTURE_DIR = path.resolve(__dirname, '../tmp/captures');

export const GRASP_ALGORITHM_VERSION = 'grasp_pose-v1';
export const GRASP_INPUT_ERRORS = Object.freeze([
  ...OBSERVATION_ERROR_CODES,
  'TRANSFORM_NO_CALIBRATION', 'GRASP_CALIBRATION_INVALID', 'GRASP_EMPTY_MASK',
  'GRASP_MASK_INVALID', 'GRASP_MASK_ARTIFACT_INVALID', 'GRASP_MASK_OBSERVATION_MISMATCH',
  'GRASP_CAMERA_MISMATCH'
]);

export const DEFAULT_GRASP_PARAMS = {
  gripperMinWidthMm: 10,
  gripperMaxWidthMm: 80,
  edgeMarginMm: 5,
  approachDistanceMm: 80,
  retreatDistanceMm: 100,
  graspZOffsetMm: 0,
  minScore: 0.3,
  maxCandidates: 5,
  minAreaPx: 800,
  topDown: true,
  workspace: { min: [100, -500, -100], max: [900, 500, 800] }
};

const graspError = observationError;

function validateMaskBytes(bytes) {
  if (!bytes || !bytes.length) throw graspError('GRASP_EMPTY_MASK', '掩膜为空，无法生成抓取位姿');
  if (bytes[0] !== 0x89 || bytes.subarray(1, 4).toString('ascii') !== 'PNG') {
    throw graspError('GRASP_MASK_INVALID', '掩膜不是有效 PNG 图片');
  }
}

function resolveMask({ maskBase64, maskArtifactId, captureId }) {
  if (maskArtifactId !== undefined && maskArtifactId !== null && maskArtifactId !== false) {
    if (!maskArtifactId) throw graspError('GRASP_MASK_ARTIFACT_INVALID', '掩膜 artifact 引用为空');
    const artifact = artifactStore.getArtifact(maskArtifactId);
    if (!artifact || artifact.type !== 'mask') {
      throw graspError('GRASP_MASK_ARTIFACT_INVALID', '掩膜 artifact 不存在或类型错误');
    }
    if (artifact.captureId && artifact.captureId !== captureId) {
      throw graspError('GRASP_MASK_OBSERVATION_MISMATCH', '掩膜与当前观测不属于同一帧');
    }
    validateMaskBytes(artifact.bytes);
    return { bytes: artifact.bytes, artifact };
  }
  // 严格区分“未提供”和“提供了但无效”：只有未提供才允许自动掩膜。
  if (maskBase64 === undefined || maskBase64 === null) return { bytes: null, artifact: null };
  if (maskBase64 === '') throw graspError('GRASP_EMPTY_MASK', '显式传入的掩膜为空');
  const artifact = maskArtifactFromBase64(maskBase64, { captureId, producer: 'legacy-maskBase64' });
  if (!artifact) throw graspError('GRASP_MASK_INVALID', '掩膜 Base64 无效');
  validateMaskBytes(artifact.bytes);
  return { bytes: artifact.bytes, artifact };
}

export async function planGrasp({
  captureId, maskBase64, maskArtifactId, params = {}, cameraKey, operator = ''
} = {}) {
  if (!captureId) throw graspError('DEPTH_NO_FRAME', '缺少 captureId');
  const meta = await captureService.getCaptureMeta(captureId);
  const validated = await validateGraspObservation(meta, { cameraKey });
  const key = cameraKey || meta.cameraKey;
  // 校验与执行共用同一份观测绑定标定，避免能力检查与规划结论不一致。
  const { T, calibration } = await visionTransformService.getBaseTransform(key, {
    calibrationId: meta.calibrationId,
    robotPose: meta.robotPose || null,
    requireBound: true,
    boundCalibration: validated.calibration
  });
  if (!calibration?.id || !Array.isArray(T) || T.length !== 4) {
    throw graspError('GRASP_CALIBRATION_INVALID', '标定无效，无法生成抓取位姿');
  }

  const mergedParams = {
    ...DEFAULT_GRASP_PARAMS,
    ...params,
    workspace: { ...DEFAULT_GRASP_PARAMS.workspace, ...(params.workspace || {}) }
  };
  const mask = resolveMask({ maskBase64, maskArtifactId, captureId });
  if (mask.bytes && !mask.bytes.length) {
    throw graspError('GRASP_EMPTY_MASK', '掩膜为空，无法生成抓取位姿');
  }

  let maskPath = null;
  try {
    if (mask.bytes) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      maskPath = path.join(CAPTURE_DIR, `mask_${Date.now()}_${Math.random().toString(16).slice(2)}.png`);
      fs.writeFileSync(maskPath, mask.bytes);
    }
    const result = await runPythonJsonFile(GRASP_SCRIPT, {
      depthPath: meta.depthPath,
      maskPath,
      autoMask: !maskPath,
      intrinsics: meta.intrinsics,
      extrinsics: T,
      params: mergedParams
    }, { timeoutMs: 30000 });
    if (result.success === false) {
      throw graspError(result.code || 'GRASP_FAILED', result.message || '抓取规划失败');
    }

    return {
      ...result,
      captureId,
      cameraKey: key,
      calibration,
      params: {
        gripperMinWidthMm: mergedParams.gripperMinWidthMm,
        gripperMaxWidthMm: mergedParams.gripperMaxWidthMm,
        approachDistanceMm: mergedParams.approachDistanceMm,
        retreatDistanceMm: mergedParams.retreatDistanceMm
      },
      maskArtifactId: mask.artifact?.artifactId ?? null,
      maskSource: maskPath ? 'artifact' : (result.maskSource || 'auto'),
      algorithmVersion: GRASP_ALGORITHM_VERSION,
      depthQuality: meta.quality ?? null,
      observation: {
        captureId,
        parentCaptureId: meta.parentCaptureId ?? null,
        targetId: meta.targetId ?? null,
        sampledAt: meta.sampledAt ?? null,
        robotPose: meta.robotPose ?? null,
        calibrationId: calibration.id
      },
      operator
    };
  } finally {
    if (maskPath) {
      try { fs.rmSync(maskPath, { force: true }); } catch { /* ignore */ }
    }
  }
}
