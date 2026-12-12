import express from 'express';
import * as captureService from '../services/captureService.js';
import * as visionTransformService from '../services/visionTransformService.js';
import * as graspService from '../services/graspService.js';
import * as poseService from '../services/poseService.js';
import { solveIK, planJointPath, replayTrajectory, consumeTrajectory, trajectoryFresh, resolveScene } from '../services/planningService.js';
import { alignViews, matchViews, refineViews } from '../services/multiViewService.js';
import { tracedStep } from './algorithmRunRoutes.js';
import { registerStageHandler } from '../services/stageRegistry.js';

const router = express.Router();

function fail(res, err, fallback) {
  console.error('[Vision]', err);
  res.status(err.code === 'DEPTH_NO_FRAME' || err.code === 'TRANSFORM_NO_CALIBRATION' ? 400 : 500).json({
    success: false,
    code: err.code || 'VISION_ERROR',
    message: err.message || fallback
  });
}

/**
 * POST /api/vision/capture
 * 抓取彩色 + 深度（真实 RealSense 或仿真）
 * body: { camera: {index,type,serial}, simulate?: boolean, seed?, noiseMm? }
 */
router.post('/vision/capture', async (req, res) => {
  try {
    const data = await captureService.captureColorDepth({
      camera: req.body?.camera || {},
      simulate: Boolean(req.body?.simulate),
      operator: req.user?.username || '',
      seed: req.body?.seed,
      noiseMm: req.body?.noiseMm,
      parentCaptureId: req.body?.parentCaptureId,
      targetId: req.body?.targetId,
      targetBaseMm: req.body?.targetBaseMm,
      extrinsics: req.body?.extrinsics
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[Vision] 抓帧失败:', err.message);
    res.status(400).json({ success: false, message: err.message || '抓帧失败' });
  }
});

/** GET /api/vision/capture/:id — 抓帧元数据 */
router.get('/vision/capture/:id', async (req, res) => {
  try {
    const meta = await captureService.getCaptureMeta(req.params.id);
    if (!meta) return res.status(404).json({ success: false, message: '抓帧记录不存在或已过期' });
    res.json({
      success: true,
      data: {
        id: meta.id,
        cameraKey: meta.cameraKey,
        intrinsics: meta.intrinsics,
        quality: meta.quality,
        simulated: meta.simulated,
        sampledAt: meta.sampledAt ?? null,
        captureClock: meta.captureClock ?? null,
        calibrationId: meta.calibrationId ?? null,
        parentCaptureId: meta.parentCaptureId ?? null,
        targetId: meta.targetId ?? null,
        robotPose: meta.robotPose ?? null,
        expiresAt: meta.expiresAt ?? null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取抓帧失败' });
  }
});

/** GET /api/vision/depth/quality?captureId= — 深度质量 */
router.get('/vision/depth/quality', async (req, res) => {
  try {
    const captureId = req.query.captureId;
    if (!captureId) return res.status(400).json({ success: false, message: '缺少 captureId' });
    const meta = await captureService.getCaptureMeta(String(captureId));
    if (!meta) return res.status(404).json({ success: false, message: '抓帧记录不存在或已过期' });
    res.json({
      success: true,
      data: {
        captureId: meta.id,
        cameraKey: meta.cameraKey,
        quality: meta.quality,
        intrinsics: meta.intrinsics,
        simulated: meta.simulated,
        sampledAt: meta.sampledAt ?? null,
        captureClock: meta.captureClock ?? null,
        calibrationId: meta.calibrationId ?? null,
        robotPose: meta.robotPose ?? null,
        expiresAt: meta.expiresAt ?? null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取深度质量失败' });
  }
});

/** GET /api/vision/depth/frame/:captureId — 下载 16-bit 深度 PNG */
router.get('/vision/depth/frame/:captureId', async (req, res) => {
  try {
    const depthPath = await captureService.getDepthFile(req.params.captureId);
    if (!depthPath) return res.status(404).json({ success: false, message: '深度帧不存在或已过期' });
    res.setHeader('Content-Type', 'image/png');
    res.sendFile(depthPath);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取深度帧失败' });
  }
});

/**
 * POST /api/vision/transform
 * 像素 + 深度 → 相机/基座坐标
 * body: { captureId, pixel:[u,v], depthMm?, cameraKey? }
 */
router.post('/vision/transform', async (req, res) => {
  try {
    const result = await visionTransformService.transformPixel({
      captureId: req.body?.captureId,
      pixel: req.body?.pixel,
      depthMm: req.body?.depthMm,
      cameraKey: req.body?.cameraKey
    });
    res.json({ success: true, data: result });
  } catch (err) {
    fail(res, err, '坐标变换失败');
  }
});

/**
 * POST /api/vision/plane/fit
 * 工作平面拟合
 * body: { captureId, roi?, cameraKey?, thresholdMm? }
 */
router.post('/vision/plane/fit', async (req, res) => {
  try {
    const result = await visionTransformService.fitPlane({
      captureId: req.body?.captureId,
      roi: req.body?.roi,
      cameraKey: req.body?.cameraKey,
      thresholdMm: req.body?.thresholdMm
    });
    res.json({ success: true, data: result });
  } catch (err) {
    fail(res, err, '平面拟合失败');
  }
});

/**
 * GET /api/vision/transform/self-test?cameraKey=
 * 坐标变换数学自检（往返误差）
 */
router.get('/vision/transform/self-test', async (req, res) => {
  try {
    const result = await visionTransformService.selfTest({
      cameraKey: req.query.cameraKey ? String(req.query.cameraKey) : undefined
    });
    res.json({ success: true, data: result });
  } catch (err) {
    fail(res, err, '坐标变换自检失败');
  }
});

/**
 * POST /api/grasp/plan
 * 生成抓取位姿候选
 * body: { captureId, maskBase64?, params?, cameraKey? }
 */
const graspPlanHandler = async (req, _res, send) => {
  try {
    const result = await graspService.planGrasp({
      captureId: req.body?.capture_id || req.body?.captureId,
      maskBase64: req.body?.maskBase64,
      maskArtifactId: req.body?.maskArtifactId,
      params: req.body?.params,
      cameraKey: req.body?.cameraKey,
      operator: req.user?.username || ''
    });
    if (result.success === false) {
      return send(400, { success: false, code: result.code || result.message, errorCode: result.code || result.message, message: result.message || '抓取规划失败' });
    }
    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    const topScore = candidates[0]?.score ?? candidates[0]?.confidence ?? null;
    const quality = result.depthQuality?.grade ?? result.depthQuality?.level
      ?? result.depthQuality?.score ?? result.depthQuality?.validRatio ?? '未知';
    req.algorithmMetric = [
      `候选: ${candidates.length}`,
      `最高分: ${topScore === null ? '无' : Number(topScore).toFixed(3)}`,
      `深度: ${quality}`,
      `算法: ${result.algorithmVersion || '未知'}`,
      `标定: ${result.calibration?.id || '未知'}`
    ].join(' | ');
    return send(200, { success: true, data: result });
  } catch (error) {
    const code = error?.code || 'GRASP_FAILED';
    return send(400, { success: false, code, errorCode: code, message: error?.message || '抓取规划失败' });
  }
};
registerStageHandler('grasp_plan', graspPlanHandler);
router.post('/grasp/plan', tracedStep('grasp_plan', graspPlanHandler));

/** GET /api/grasp/params — 默认参数 */
router.get('/grasp/params', (req, res) => {
  res.json({ success: true, data: graspService.DEFAULT_GRASP_PARAMS });
});

const poseHandler = async (req, _res, send) => {
  try {
    const result = await poseService.estimatePlanarPose({
      captureId: req.body?.capture_id || req.body?.captureId,
      maskArtifactId: req.body?.maskArtifactId,
      cameraKey: req.body?.cameraKey
    });
    req.algorithmMetric = `支撑点: ${result.supportPoints} | 残差: ${result.residualMm}mm | 自由度: ${result.degreesOfFreedom} | 算法: ${result.algorithmVersion}`;
    return send(200, { success: true, data: result });
  } catch (error) {
    return send(400, {
      success: false, code: error.code || 'POSE_FAILED',
      errorCode: error.code || 'POSE_FAILED', message: error.message || '姿态估计失败'
    });
  }
};
registerStageHandler('pose', poseHandler);

const ikHandler = async (req, _res, send) => {
  const input = req.body?.planInput ?? req.body?.candidate ?? null;
  const candidate = input?.candidates?.[0] ?? input;
  if (!candidate?.positionBaseMm) {
    return send(400, { success: false, code: 'IK_NO_TARGET', errorCode: 'IK_NO_TARGET', message: '缺少抓取候选位姿' });
  }
  const rawParams = req.body?.params ?? {};
  const maxIterations = Number.isFinite(Number(rawParams.maxit)) ? Number(rawParams.maxit) : 320;
  const positionTolMm = Number.isFinite(Number(rawParams.eps)) ? Number(rawParams.eps) : 1.0;
  const seed = typeof rawParams.seed === 'string' || Array.isArray(rawParams.seed) ? rawParams.seed : undefined;
  const result = await solveIK({
    positionBaseMm: candidate.positionBaseMm,
    orientationDeg: candidate.orientationDeg || { rx: 180, ry: 0, rz: 0 }
  }, { seed, maxIterations, positionTolMm });
  req.algorithmEffective = { maxit: result.maxIterations ?? maxIterations, eps: result.positionTolMm ?? positionTolMm, seed: typeof seed === 'string' ? seed : 'home' };
  if (!result.success) {
    return send(400, { success: false, code: result.reason || 'IK_NOT_CONVERGED', errorCode: result.reason || 'IK_NOT_CONVERGED', message: '逆解未收敛' });
  }
  // 把「当前目标」（位置+姿态+版本）随逆解输出向下游绑定：消费侧据此核对旧轨迹是否仍对应
  // 该目标，而不是依赖新轨迹末端位置（否则同一位置、朝向变化或小位移会漏判）。
  // 姿态用旋转矩阵（约定无关）绑定；版本用「目标身份指纹」（每次微调产生可区分版本），
  // 而非固定的算法标识 pose-refine-v1，使 <2mm 的目标更新也能使旧轨迹失效。
  const targetVersion = candidate.refinement?.id ?? candidate.id ?? 'grasp';
  result.target = {
    position: candidate.positionBaseMm,
    rotationMatrix: Array.isArray(candidate.rotationMatrix) ? candidate.rotationMatrix : null,
    version: targetVersion
  };
  req.algorithmMetric = `关节解: ${result.joints.length} | 位置误差: ${result.positionErrorMm.toFixed(3)}mm | 姿态误差: ${result.orientationErrorRad.toFixed(5)}rad | 模型: ${result.modelId}`;
  return send(200, { success: true, data: result });
};
registerStageHandler('ik', ikHandler);

const pathPlanHandler = async (req, _res, send) => {
  const input = req.body?.planInput ?? null;
  if (!Array.isArray(input?.joints)) {
    return send(400, { success: false, code: 'PATH_NO_JOINT_SOLUTION', errorCode: 'PATH_NO_JOINT_SOLUTION', message: '缺少关节解' });
  }
  const scene = resolveScene(req.body?.scene);
  const rawParams = req.body?.params ?? {};
  const samples = Number.isFinite(Number(rawParams.samples)) ? Math.max(8, Math.min(96, Math.round(Number(rawParams.samples)))) : undefined;
  const targetToleranceMm = Number.isFinite(Number(rawParams.ptol)) ? Math.max(0.5, Math.min(10, Number(rawParams.ptol))) : 2.0;
  const orientationToleranceDeg = Number.isFinite(Number(rawParams.otol)) ? Math.max(0.5, Math.min(10, Number(rawParams.otol))) : 2.0;
  // 独立「当前目标」：来自上游逆解绑定的抓取目标（位置+旋转矩阵+版本指纹）。
  // 新轨迹与旧轨迹的失效判定都必须基于该独立目标，绝不可用「轨迹自身字段」冒充当前目标。
  const independentTarget = input?.target ?? null;
  const hasIndependentTarget = Boolean(independentTarget)
    && Array.isArray(independentTarget?.position)
    && independentTarget.position.length === 3
    && Array.isArray(independentTarget?.rotationMatrix)
    && typeof independentTarget?.version === 'string' && independentTarget.version.length > 0;
  const targetVersion = independentTarget?.version ?? null;
  const result = await planJointPath(undefined, input.joints, { scene, samples, targetVersion });
  req.algorithmEffective = {
    scene: scene?.id ?? '未指定',
    samples: samples ?? 24,
    ptol: targetToleranceMm,
    otol: orientationToleranceDeg
  };
  if (!result.success) {
    return send(400, {
      success: false, code: result.reason, errorCode: result.reason,
      message: result.reason === 'SCENE_REQUIRED' ? '缺少显式场景 id/version/boxes' : '未找到无碰撞轨迹'
    });
  }
  // 新轨迹几何自检：版本化回放（模型/场景/哈希/碰撞），证明轨迹本身是可回放工件。
  // 这仅说明轨迹自洽，不代表它对应任何独立当前目标（后者由下方独立目标核对判定）。
  const replay = await replayTrajectory(result.trajectory, scene);
  // 新轨迹消费门控：必须核对「独立上游目标」，而非轨迹自身字段（自检轨迹自身字段是恒真、无意义）。
  //  - 有独立目标：consume 新轨迹对独立目标核对，版本/位置/姿态一致才可消费；
  //  - 缺独立目标：无法证明新轨迹对应任何独立当前目标，标记不可消费（只读，不得入队/下发）。
  let trajectoryConsumable = false;
  let trajectoryConsumeReason = null;
  if (hasIndependentTarget) {
    const consumed = await consumeTrajectory(result.trajectory, scene, independentTarget, { targetToleranceMm, orientationToleranceDeg });
    trajectoryConsumable = consumed.usable;
    trajectoryConsumeReason = consumed.reason ?? null;
    if (!trajectoryConsumable) {
      return send(500, {
        success: false, code: trajectoryConsumeReason || 'CONSUME_FAILED',
        errorCode: trajectoryConsumeReason || 'CONSUME_FAILED',
        message: '新规划轨迹未通过独立目标的消费侧门控'
      });
    }
  } else {
    trajectoryConsumeReason = 'CONSUME_NO_INDEPENDENT_TARGET';
  }
  // 旧轨迹失效判定（fail-closed）：必须对「独立当前目标」核对。
  //  - 提供独立目标 → consume 按其位置/姿态/版本判定；
  //  - 缺少独立目标 → 无法证明旧轨迹仍有效，直接拒绝（不得用新轨迹自身目标放行旧轨迹）。
  let oldTrajectoryRejected = null;
  let oldTrajectoryReason = null;
  if (req.body?.params?.oldTrajectory) {
    if (hasIndependentTarget) {
      const consumed = await consumeTrajectory(req.body.params.oldTrajectory, scene, independentTarget, { targetToleranceMm, orientationToleranceDeg });
      oldTrajectoryRejected = consumed.usable !== true;
      oldTrajectoryReason = consumed.reason ?? null;
    } else {
      oldTrajectoryRejected = true;
      oldTrajectoryReason = 'CONSUME_NO_INDEPENDENT_TARGET';
    }
  }
  req.algorithmMetric = [
    `路点: ${result.trajectory.waypoints.length}`,
    `规划器: ${result.trajectory.planner}`,
    `最小间隙: ${result.trajectory.minClearanceMm ?? '无碰撞体'}mm`,
    `新轨迹: ${replay ? '可回放' : '不可回放'}`,
    `消费判定: ${trajectoryConsumable ? '通过' : '不可消费（' + trajectoryConsumeReason + '）'}`,
    oldTrajectoryRejected === null ? '' : `旧轨迹: ${oldTrajectoryRejected ? `已拒绝（${oldTrajectoryReason}）` : '仍有效'}`
  ].filter(Boolean).join(' | ');
  return send(200, {
    success: true,
    data: {
      ...result,
      replay,
      trajectoryConsumable,
      trajectoryConsumeReason,
      independentTarget: hasIndependentTarget ? independentTarget : null,
      oldTrajectoryRejected, oldTrajectoryReason
    }
  });
};
registerStageHandler('path_plan', pathPlanHandler);

// D 阶段：多视角节点仅在「多视角计划验证」组合内运行，不开放独立路由（与 pose/ik/path_plan 同款门控）。

const viewAlignHandler = async (req, _res, send) => {
  const input = req.body?.planInput ?? null;
  const candidate = Array.isArray(input?.candidates) ? input.candidates[0] : input;
  try {
    const result = await alignViews({
      captureId: req.body?.capture_id || req.body?.captureId,
      secondCaptureId: req.body?.params?.secondCaptureId,
      secondMaskArtifactId: req.body?.params?.secondMaskArtifactId,
      candidate,
      params: req.body?.params ?? {},
      operator: req.user?.username || ''
    });
    const plan = result.viewPlan;
    req.algorithmMetric = [
      `主视角: ${plan.primary.cameraKey}`,
      `第二视角: ${plan.second.cameraKey}`,
      `可达: ${plan.reachable ? '是' : '否'}`,
      `时间差: ${plan.timeDeltaMs === null ? '未知' : `${plan.timeDeltaMs}ms`}`
    ].join(' | ');
    return send(200, { success: true, data: result });
  } catch (error) {
    const code = error?.code || 'VIEW_ALIGN_FAILED';
    return send(400, { success: false, code, errorCode: code, message: error?.message || '视角对齐失败' });
  }
};
registerStageHandler('view_align', viewAlignHandler);

const viewMatchHandler = async (req, _res, send) => {
  const input = req.body?.planInput ?? null;
  try {
    const result = matchViews(input, req.body?.params ?? {});
    if (result.success === false) {
      const code = result.viewMatch?.reason || 'VIEW_MISMATCH';
      return send(400, {
        success: false, code, errorCode: code,
        message: `视角匹配未通过（${code}）：${result.viewMatch?.positionResidualMm ?? '—'}mm 位置残差`,
        data: result
      });
    }
    req.algorithmMetric = [
      `关联: 成功`,
      `位置残差: ${result.viewMatch.positionResidualMm}mm`,
      `姿态残差: ${result.viewMatch.rotationResidualDeg}°`,
      `分数: ${result.viewMatch.correspondenceScore}`
    ].join(' | ');
    return send(200, { success: true, data: result });
  } catch (error) {
    const code = error?.code || 'VIEW_MATCH_FAILED';
    return send(400, { success: false, code, errorCode: code, message: error?.message || '视角匹配失败' });
  }
};
registerStageHandler('view_match', viewMatchHandler);

const poseRefineHandler = async (req, _res, send) => {
  const input = req.body?.planInput ?? null;
  const params = req.body?.params ?? {};
  try {
    const result = refineViews(input, params);
    if (result.success === false) {
      const code = result.matchReason || 'POSE_REFINE_NO_MATCH';
      return send(400, {
        success: false, code, errorCode: code,
        message: `位姿微调被阻断（${code}），旧轨迹须重新计算`,
        data: result
      });
    }
    const target = result.candidates[0].positionBaseMm;
    // 消费侧约束：若携带旧轨迹，机械性核对其末端是否仍对应当前目标；
    // 目标已因微调改变时，旧轨迹判定为陈旧并拒绝（必须重新规划，不得沿用）。
    let oldTrajectoryRejected = null;
    if (params.oldTrajectory) {
      const fresh = await trajectoryFresh(params.oldTrajectory, target, 2.0);
      oldTrajectoryRejected = fresh.fresh !== true;
      result.oldTrajectoryRejected = oldTrajectoryRejected;
      result.oldTrajectoryCheck = fresh;
    }
    const refine = result.candidates[0]?.refinement ?? {};
    req.algorithmMetric = [
      `校正位移: ${refine.deltaMm ?? '—'}mm`,
      `残差: ${refine.residualBeforeMm ?? '—'}→${refine.residualAfterMm ?? '—'}mm`,
      `改善: ${refine.improved ? '是' : '否'}`,
      `失效: ${refine.invalidated?.join(',') || '无'}`,
      `旧轨迹: ${oldTrajectoryRejected === null ? '未提供' : oldTrajectoryRejected ? '已拒绝（陈旧）' : '仍有效'}`
    ].join(' | ');
    return send(200, { success: true, data: result });
  } catch (error) {
    const code = error?.code || 'POSE_REFINE_FAILED';
    return send(400, { success: false, code, errorCode: code, message: error?.message || '位姿微调失败' });
  }
};
registerStageHandler('pose_refine', poseRefineHandler);

export default router;
