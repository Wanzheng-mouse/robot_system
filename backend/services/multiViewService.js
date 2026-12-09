// D 阶段：多视角对齐 / 匹配 / 有界微调（纯计算，零运动）。
//
// 复用阶段 B/C 的纯计算能力：抓取规划（graspService.planGrasp）与逆解（planningService.solveIK），
// 不下发任何设备动作。三个节点只在「多视角计划验证」组合内运行，不开放独立路由。
//
// 数据流（step.input = 前一节点输出）：
//   grasp_plan → view_align → view_match → pose_refine → ik → path_plan
//   - view_align  计算第二视角候选 + 可达性探测 + 双观测时间/独立性校验，产出 ViewPlan；
//   - view_match  在同一参考系做几何候选关联（位置/姿态残差），产出 ViewMatch；
//   - pose_refine 对抓取候选做一次有界校正，并使既有逆解/轨迹失效，须重算。

import * as captureService from './captureService.js';
import * as graspService from './graspService.js';
import { solveIK, trajectoryFresh } from './planningService.js';
import { validateGraspObservation, observationError } from './observationValidation.js';
import { createHash } from 'node:crypto';

export const VIEW_ALIGN_VERSION = 'view-align-v1';
export const VIEW_MATCH_VERSION = 'view-match-v1';
export const POSE_REFINE_VERSION = 'pose-refine-v1';

// 目标身份指纹：两次不同的微调即便同属 pose-refine-v1，也会因位置/姿态/残差不同而得到不同 id。
// 消费门控据此把「目标每次变化」识别为版本变更，使旧轨迹失效，而非只看算法版本。
// 位置按全精度参与哈希（不截断有效数字）：任意位置差异——哪怕 1e-5 mm——都会改变指纹，
// 保证「每次目标更新」都产生可区分版本；相同输入则确定性复现相同指纹。
export function targetFingerprint({ position, orientation, gain, residualAfterMm } = {}) {
  const payload = JSON.stringify({
    p: Array.isArray(position) ? position.map(v => Number(v)) : null,
    o: orientation ?? null,
    gain: gain ?? null,
    residualAfterMm: residualAfterMm ?? null
  });
  return createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export const VIEW_ERROR_CODES = Object.freeze([
  'VIEW_NO_SECOND', 'VIEW_SAME_VIEW', 'VIEW_TIME_EXCESS', 'VIEW_UNREACHABLE',
  'VIEW_LOW_OVERLAP', 'VIEW_REPROJ_FAIL', 'VIEW_MISMATCH', 'VIEW_NO_CANDIDATE',
  'POSE_REFINE_NO_MATCH', 'POSE_REFINE_OUT_OF_BOUNDS', 'POSE_REFINE_UNREACHABLE',
  'OBSERVATION_INVALID',
  ...Object.freeze(['DEPTH_NO_FRAME', 'TRANSFORM_NO_CALIBRATION'])
]);

// 欧拉角差按 360° 周期回卷到 (-180, 180]：358° 与 -2° 等价，而非 178°。
const wrapDeg = diff => {
  let a = ((Number(diff) || 0) + 180) % 360;
  if (a < 0) a += 360;
  return a - 180;
};

/** 两个候选姿态的最大欧拉分量残差（度，360° 周期回卷）；缺失时返回 null。 */
export function rotationResidualDeg(a, b) {
  const oa = a?.orientationDeg;
  const ob = b?.orientationDeg;
  if (!oa || !ob) return null;
  return Math.max(
    ...['rx', 'ry', 'rz'].map(key => Math.abs(wrapDeg((oa[key] || 0) - (ob[key] || 0))))
  );
}

/** 两个抓取候选在基座系的位置残差（mm）；缺失时返回 null。 */
export function positionResidualMm(a, b) {
  const pa = a?.positionBaseMm;
  const pb = b?.positionBaseMm;
  if (!Array.isArray(pa) || !Array.isArray(pb) || pa.length !== 3 || pb.length !== 3) return null;
  const delta = pa.map((v, i) => Number(v) - Number(pb[i]));
  return Math.sqrt(delta.reduce((sum, v) => sum + v * v, 0));
}

/**
 * 纯几何候选关联：把两视角候选放到同一参考系（各自经标定换算的基座系），
 * 按位置/姿态残差评估同一对象的关联强度。不用 ICP，不假设同类目标必对应。
 */
export function correlateViews(primary, second, options = {}) {
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const matchThresholdMm = finite(options.matchThresholdMm, 8);
  const rotationThresholdDeg = finite(options.rotationThresholdDeg, 15);
  const scoreMin = finite(options.scoreMin, 0.55);
  const sameView = options.sameView === true;

  if (sameView) {
    return { matched: false, reason: 'VIEW_SAME_VIEW', correspondenceScore: 0, positionResidualMm: null, rotationResidualDeg: null };
  }
  const positionResidual = positionResidualMm(primary, second);
  const rotationResidual = rotationResidualDeg(primary, second);
  if (positionResidual === null || rotationResidual === null) {
    return { matched: false, reason: 'VIEW_MISMATCH', correspondenceScore: 0, positionResidualMm: positionResidual, rotationResidualDeg: rotationResidual };
  }
  const positionScore = Math.exp(-positionResidual / Math.max(matchThresholdMm, 1e-6));
  const rotationScore = Math.exp(-rotationResidual / Math.max(rotationThresholdDeg, 1e-6));
  const correspondenceScore = positionScore * rotationScore;
  let reason = null;
  if (positionResidual > matchThresholdMm) reason = 'VIEW_LOW_OVERLAP';
  else if (rotationResidual > rotationThresholdDeg) reason = 'VIEW_REPROJ_FAIL';
  else if (correspondenceScore < scoreMin) reason = 'VIEW_MISMATCH';
  return {
    matched: reason === null,
    reason,
    correspondenceScore,
    positionResidualMm: positionResidual,
    rotationResidualDeg: rotationResidual
  };
}

/**
 * 有界校正：把主候选向匹配的第二视角候选按关联强度做加权平移，并施加位移上限。
 * 返回 blocked 与原因；成功时输出新候选与「校正前后」残差证据，并声明旧逆解/轨迹失效。
 */
export function refineCandidate(primary, second, match, options = {}) {
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const maxCorrectionMm = finite(options.maxCorrectionMm, 20);
  const weight = finite(options.weight, 0.5);
  const { workspaceMin, workspaceMax } = options;

  if (!match || match.matched !== true) {
    return {
      blocked: true,
      reason: match?.reason || 'POSE_REFINE_NO_MATCH',
      candidate: primary,
      refinement: { before: primary?.positionBaseMm ?? null, after: primary?.positionBaseMm ?? null, invalidated: ['ik', 'path_plan'], source: POSE_REFINE_VERSION }
    };
  }

  const before = primary.positionBaseMm;
  const target = second.positionBaseMm;
  const gain = Math.min(1, weight * (Number(match.correspondenceScore) || 0));
  const after = before.map((value, i) => value + (target[i] - value) * gain);
  const deltaMm = positionResidualMm({ positionBaseMm: after }, { positionBaseMm: before });

  if (Number.isFinite(maxCorrectionMm) && deltaMm > maxCorrectionMm) {
    return {
      blocked: true,
      reason: 'POSE_REFINE_OUT_OF_BOUNDS',
      candidate: primary,
      refinement: {
        before, after, deltaMm, outOfBounds: true,
        invalidated: ['ik', 'path_plan'], source: POSE_REFINE_VERSION
      }
    };
  }

  const outOfWorkspace =
    Array.isArray(workspaceMin) && Array.isArray(workspaceMax) && workspaceMin.length === 3
      ? after.some((v, i) => v < Number(workspaceMin[i]) || v > Number(workspaceMax[i]))
      : false;
  if (outOfWorkspace) {
    return {
      blocked: true,
      reason: 'POSE_REFINE_UNREACHABLE',
      candidate: primary,
      refinement: {
        before, after, deltaMm, outOfWorkspace: true,
        invalidated: ['ik', 'path_plan'], source: POSE_REFINE_VERSION
      }
    };
  }

  const residualBefore = positionResidualMm(primary, second);
  const residualAfter = positionResidualMm({ positionBaseMm: after }, second);
  return {
    blocked: false,
    reason: null,
    candidate: {
      ...primary,
      positionBaseMm: after,
      refinement: {
        id: targetFingerprint({ position: after, orientation: primary.orientationDeg, gain, residualAfterMm: residualAfter }),
        before, after, deltaMm, gain,
        residualBeforeMm: residualBefore,
        residualAfterMm: residualAfter,
        improved: residualAfter != null && residualBefore != null && residualAfter <= residualBefore + 1e-9,
        invalidated: ['ik', 'path_plan'],
        source: POSE_REFINE_VERSION
      }
    }
  };
}

async function observationMeta(captureId) {
  const meta = await captureService.getCaptureMeta(captureId);
  if (!meta) throw observationError('DEPTH_NO_FRAME', `观测 ${captureId} 不存在或已过期`);
  await validateGraspObservation(meta);
  return meta;
}

/**
 * view_align 计算入口：校验双观测独立性/时间同步，计算第二视角候选，
 * 并用逆解对第二视角候选做纯计算可达性探测（零运动）。
 */
export async function alignViews({
  captureId, secondCaptureId, secondMaskArtifactId, candidate, params = {}, operator = '', ikProbe = null
} = {}) {
  if (!candidate?.positionBaseMm) {
    const error = observationError('VIEW_NO_CANDIDATE', '缺少主视角抓取候选，无法对齐第二视角');
    error.code = 'VIEW_NO_CANDIDATE';
    throw error;
  }
  if (!secondCaptureId || String(secondCaptureId).trim() === '') {
    const error = observationError('VIEW_NO_SECOND', '缺少第二视角观测 captureId');
    error.code = 'VIEW_NO_SECOND';
    throw error;
  }

  const [primaryMeta, secondMeta] = await Promise.all([
    observationMeta(captureId),
    observationMeta(secondCaptureId)
  ]);

  const timeToleranceMs = params.timeToleranceMs;
  const envTolerance = Number(process.env.IPRIS_VIEW_TIME_TOLERANCE_MS);
  const tolerance = Number.isFinite(timeToleranceMs) && timeToleranceMs >= 0
    ? timeToleranceMs
    : (Number.isFinite(envTolerance) && envTolerance >= 0 ? envTolerance : 5000);

  const sameView = primaryMeta.id === secondMeta.id
    || (primaryMeta.cameraKey === secondMeta.cameraKey
      && Number.isFinite(primaryMeta.sampledAt) && primaryMeta.sampledAt === secondMeta.sampledAt);
  if (sameView) {
    const error = observationError('VIEW_SAME_VIEW', '主、第二视角为同一观测实例，无法形成独立双视角');
    error.code = 'VIEW_SAME_VIEW';
    throw error;
  }

  if (Number.isFinite(primaryMeta.sampledAt) && Number.isFinite(secondMeta.sampledAt)) {
    if (Math.abs(primaryMeta.sampledAt - secondMeta.sampledAt) > tolerance) {
      const error = observationError('VIEW_TIME_EXCESS', '双视角观测时间差超过容差，关联不可信');
      error.code = 'VIEW_TIME_EXCESS';
      throw error;
    }
  }

  const second = await graspService.planGrasp({
    captureId: secondMeta.id,
    maskArtifactId: secondMaskArtifactId,
    params,
    operator
  });
  const secondCandidate = (Array.isArray(second.candidates) ? second.candidates : [])[0] ?? null;
  if (!secondCandidate?.positionBaseMm) {
    const error = observationError('VIEW_UNREACHABLE', '第二视角观测未产生有效抓取候选');
    error.code = 'VIEW_NO_CANDIDATE';
    throw error;
  }

  // 临时可达性探测：用同一逆解服务确认第二视角候选在运动模型内可被表示，不下发动作。
  const probe = ikProbe
    ? await ikProbe(secondCandidate)
    : await solveIK({
      positionBaseMm: secondCandidate.positionBaseMm,
      orientationDeg: secondCandidate.orientationDeg || { rx: 180, ry: 0, rz: 0 }
    });
  const reachable = probe?.success === true;
  if (!reachable && !params.allowUnreachableSkip) {
    // 第二视角候选不可达（越工作空间 / 奇异 / 未收敛）必须阻断对齐，不允许假装完成。
    const error = observationError('VIEW_UNREACHABLE', '第二视角候选逆解不可达，对齐节点阻断');
    error.code = 'VIEW_UNREACHABLE';
    throw error;
  }

  return {
    success: true,
    viewPlan: {
      observationMode: 'pre-recorded-dual',
      primary: {
        captureId: primaryMeta.id,
        cameraKey: primaryMeta.cameraKey,
        calibrationId: primaryMeta.calibrationId ?? null,
        sampledAt: primaryMeta.sampledAt ?? null
      },
      second: {
        captureId: secondMeta.id,
        cameraKey: secondMeta.cameraKey,
        calibrationId: secondMeta.calibrationId ?? null,
        sampledAt: secondMeta.sampledAt ?? null
      },
      expectedObservationPose: {
        positionBaseMm: secondCandidate.positionBaseMm,
        orientationDeg: secondCandidate.orientationDeg ?? null
      },
      reachable,
      reachability: {
        positionErrorMm: probe?.positionErrorMm ?? null,
        modelId: probe?.modelId ?? null,
        reason: reachable ? null : (probe?.reason || 'IK_NOT_CONVERGED')
      },
      timeDeltaMs: Number.isFinite(primaryMeta.sampledAt) && Number.isFinite(secondMeta.sampledAt)
        ? secondMeta.sampledAt - primaryMeta.sampledAt
        : null,
      algorithmVersion: VIEW_ALIGN_VERSION
    },
    // 向下游转发：主候选 + 第二候选 + 第二观测引用。
    candidates: [candidate],
    secondCandidate,
    secondCaptureId: secondMeta.id,
    primaryCaptureId: primaryMeta.id
  };
}

/** view_match 计算入口（纯几何关联，复用 view_align 已算好的双候选）。 */
export function matchViews(input, params = {}) {
  const primary = Array.isArray(input?.candidates) ? input.candidates[0] : null;
  const second = input?.secondCandidate;
  if (!primary?.positionBaseMm || !second?.positionBaseMm) {
    const error = observationError('VIEW_NO_CANDIDATE', '缺少可用于匹配的视角候选');
    error.code = 'VIEW_NO_CANDIDATE';
    throw error;
  }
  const match = correlateViews(primary, second, {
    matchThresholdMm: Number(params.matchThresholdMm),
    rotationThresholdDeg: Number(params.rotationThresholdDeg),
    scoreMin: Number(params.matchScoreMin)
  });  return {
    success: match.matched,
    viewMatch: {
      matched: match.matched,
      reason: match.reason,
      correspondenceScore: round(match.correspondenceScore),
      positionResidualMm: match.positionResidualMm === null ? null : round(match.positionResidualMm),
      rotationResidualDeg: match.rotationResidualDeg === null ? null : round(match.rotationResidualDeg),
      primaryCaptureId: input?.primaryCaptureId ?? null,
      secondCaptureId: input?.secondCaptureId ?? null,
      algorithmVersion: VIEW_MATCH_VERSION
    },
    candidates: [primary],
    secondCandidate: second
  };
}

/** pose_refine 计算入口（有界校正，纯计算；旧逆解/轨迹失效由 refinement.invalidated 声明）。 */
export function refineViews(input, params = {}) {
  const primary = Array.isArray(input?.candidates) ? input.candidates[0] : null;
  const second = input?.secondCandidate;
  const match = input?.viewMatch ?? { matched: false, reason: 'POSE_REFINE_NO_MATCH' };
  if (!primary?.positionBaseMm) {
    const error = observationError('VIEW_NO_CANDIDATE', '缺少待微调的主视角候选');
    error.code = 'VIEW_NO_CANDIDATE';
    throw error;
  }
  const result = refineCandidate(primary, second, match, {
    maxCorrectionMm: Number(params.maxCorrectionMm),
    weight: Number(params.refineWeight),
    workspaceMin: params.workspace?.min,
    workspaceMax: params.workspace?.max
  });
  // 成功时 refinement 嵌套在 candidate 内；阻断时挂在顶层，取二者的并集。
  const refinement = result.candidate?.refinement ?? result.refinement;
  return {
    success: !result.blocked,
    candidates: [result.candidate],
    originalCandidate: primary,
    secondCandidate: second,
    refinement,
    matchReason: result.reason ?? match.reason
  };
}

const round = value => (value === null || value === undefined ? null : Math.round(value * 1000) / 1000);
