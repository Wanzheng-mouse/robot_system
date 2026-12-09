// P0.2：implemented 与 available 分离；available 由当前观测/标定状态决定。

import { getStage } from './stageRegistry.js';
import * as captureService from './captureService.js';
import { validateGraspObservation } from './observationValidation.js';

export async function stageAvailability(stageId, { captureId, cameraKey } = {}) {
  const stage = getStage(stageId);
  if (!stage) return { stage: stageId, implemented: false, available: false, reason: '节点未注册' };
  if (!stage.implemented) {
    return { stage: stageId, implemented: false, available: false, reason: '节点尚未接入处理器' };
  }
  if (stage.availability === 'task-engine') {
    return {
      stage: stageId, implemented: true, available: false,
      reason: '该能力由任务引擎执行，不在算法监控直接运行'
    };
  }
  if (stage.availability === 'plan-only') {
    return {
      stage: stageId, implemented: true, available: false,
      reason: '该节点仅在计划验证组合（单视角/多视角）内运行，不开放独立调用'
    };
  }
  if (stage.availability === 'always') {
    return { stage: stageId, implemented: true, available: true, reason: null };
  }
  if (!captureId) {
    return { stage: stageId, implemented: stage.implemented, available: false, reason: '缺少 captureId' };
  }
  const meta = await captureService.getCaptureMeta(captureId);
  let validated;
  try {
    validated = await validateGraspObservation(meta, { cameraKey });
  } catch (error) {
    return {
      stage: stageId, implemented: stage.implemented, available: false,
      reason: error?.message || '观测不可用', errorCode: error?.code || null
    };
  }
  const active = validated.calibration;
  return {
    stage: stageId,
    implemented: stage.implemented,
    available: stage.implemented,
    reason: null,
    captureId,
    calibrationId: active.id,
    observation: {
      sampledAt: meta.sampledAt ?? null,
      parentCaptureId: meta.parentCaptureId ?? null,
      targetId: meta.targetId ?? null,
      robotPose: meta.robotPose ?? null
    }
  };
}

export async function allStageAvailability(context = {}) {
  const { stageIds } = await import('./stageRegistry.js');
  return Promise.all(stageIds().map(stage => stageAvailability(stage, context)));
}
