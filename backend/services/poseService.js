import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import * as captureService from './captureService.js';
import * as visionTransformService from './visionTransformService.js';
import { artifactStore } from './artifactService.js';
import { validateGraspObservation } from './observationValidation.js';
import { runPythonJsonFile } from '../utils/pythonRunner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const POSE_SCRIPT = path.join(PROJECT_ROOT, 'algorithm/vision/pose_estimate.py');
const TEMP_DIR = path.resolve(__dirname, '../tmp/captures');

export const POSE_ALGORITHM_VERSION = 'pose-planar-v1';

function poseError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export async function estimatePlanarPose({ captureId, maskArtifactId, cameraKey } = {}) {
  if (!captureId) throw poseError('DEPTH_NO_FRAME', '缺少 captureId，无法估计姿态');
  const meta = await captureService.getCaptureMeta(captureId);
  await validateGraspObservation(meta, { cameraKey });
  if (!maskArtifactId) throw poseError('POSE_MASK_REQUIRED', '姿态估计需要绑定观测的掩膜 artifact');
  const artifact = artifactStore.getArtifact(maskArtifactId);
  if (!artifact || artifact.type !== 'mask') throw poseError('POSE_MASK_INVALID', '掩膜 artifact 不存在或类型错误');
  if (artifact.captureId && artifact.captureId !== captureId) {
    throw poseError('POSE_MASK_OBSERVATION_MISMATCH', '掩膜 artifact 不属于当前观测');
  }
  const { T, calibration } = await visionTransformService.getBaseTransform(meta.cameraKey, {
    calibrationId: meta.calibrationId, robotPose: meta.robotPose, requireBound: true
  });
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  const maskPath = path.join(TEMP_DIR, `pose_${Date.now()}_${Math.random().toString(16).slice(2)}.png`);
  try {
    fs.writeFileSync(maskPath, artifact.bytes);
    const result = await runPythonJsonFile(POSE_SCRIPT, {
      depthPath: meta.depthPath,
      maskPath,
      intrinsics: meta.intrinsics,
      extrinsics: T
    }, { timeoutMs: 30000 });
    if (result.success === false) throw poseError(result.code || 'POSE_FAILED', result.message || '姿态估计失败');
    return {
      ...result,
      captureId,
      cameraKey: meta.cameraKey,
      calibration,
      maskArtifactId,
      algorithmVersion: result.algorithmVersion || POSE_ALGORITHM_VERSION,
      observation: {
        captureId,
        sampledAt: meta.sampledAt ?? null,
        calibrationId: calibration?.id ?? null,
        robotPose: meta.robotPose ?? null
      }
    };
  } finally {
    try { fs.rmSync(maskPath, { force: true }); } catch { /* ignore */ }
  }
}
