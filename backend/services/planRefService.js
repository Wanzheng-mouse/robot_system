// 阶段 E：已验证计划引用（PlanRef）的绑定、快照与失效判定。
//
// 任务 API 只接受「计划验证 run」的引用（runId + 轨迹哈希 + 目标版本 + 场景/模型版本），
// 由服务端从算法运行记录中解析并快照到任务库；执行前再按快照复验一遍（几何/哈希/目标/时效），
// 任一不符一律 fail-closed。客户端不能自行提交轨迹替换已验证引用。

import * as planningService from './planningService.js';

export const PLAN_REF_VERSION = 1;
export const PLAN_REF_PLAN_MODES = Object.freeze(['单视角计划验证', '多视角计划验证']);
export const DEFAULT_PLAN_REF_MAX_AGE_MS = 30 * 60_000;
export const MAX_PLAN_REF_MAX_AGE_MS = 24 * 60 * 60_000;

export const PLAN_REF_ERROR_CODES = Object.freeze([
  'PLAN_REF_INVALID', 'PLAN_REF_RUN_NOT_FOUND', 'PLAN_REF_RUN_NOT_SUCCEEDED',
  'PLAN_REF_RUN_MODE_INVALID', 'PLAN_REF_PATH_MISSING', 'PLAN_REF_NOT_CONSUMABLE',
  'PLAN_REF_HASH_MISMATCH', 'PLAN_REF_TARGET_MISMATCH', 'PLAN_REF_SCENE_REQUIRED',
  'PLAN_REF_SCENE_MISMATCH', 'PLAN_REF_MODEL_MISMATCH', 'PLAN_REF_EXPIRED',
  'PLAN_REF_CONSUME_REJECTED', 'PLAN_REF_OBJECT_MISMATCH', 'PLAN_REF_EVIDENCE_MISMATCH'
]);

export class PlanRefError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new PlanRefError(code, message);
};

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmptyString = value => typeof value === 'string' && value.trim().length > 0;
const sameVersion = (a, b) => String(a) === String(b);

// 轨迹哈希与 replay 的语义一致：哈希不含 `hash` 字段本身（否则自引用永远不匹配）。
const hashlessTrajectory = trajectory => Object.fromEntries(
  Object.entries(trajectory).filter(([key]) => key !== 'hash')
);

function validateStructure(planRef) {
  if (!isPlainObject(planRef)) fail('PLAN_REF_INVALID', 'planRef 必须是对象');
  if (!nonEmptyString(planRef.runId)) fail('PLAN_REF_INVALID', 'planRef.runId 无效');
  if (!nonEmptyString(planRef.trajectoryHash)) fail('PLAN_REF_INVALID', 'planRef.trajectoryHash 无效');
  if (!nonEmptyString(planRef.targetVersion)) fail('PLAN_REF_INVALID', 'planRef.targetVersion 无效');
  if (!isPlainObject(planRef.scene)
    || !nonEmptyString(planRef.scene.id) || !nonEmptyString(planRef.scene.version) || !nonEmptyString(planRef.scene.hash)) {
    fail('PLAN_REF_INVALID', 'planRef.scene 需要 id/version/hash');
  }
  if (!isPlainObject(planRef.robotModel)
    || !nonEmptyString(planRef.robotModel.id) || !nonEmptyString(planRef.robotModel.version) || !nonEmptyString(planRef.robotModel.hash)) {
    fail('PLAN_REF_INVALID', 'planRef.robotModel 需要 id/version/hash');
  }
  if (planRef.objectId !== undefined && planRef.objectId !== null && !nonEmptyString(planRef.objectId)) {
    fail('PLAN_REF_INVALID', 'planRef.objectId 无效');
  }
  if (planRef.maxAgeMs !== undefined && planRef.maxAgeMs !== null) {
    const value = Number(planRef.maxAgeMs);
    if (!Number.isFinite(value) || value <= 0) fail('PLAN_REF_INVALID', 'planRef.maxAgeMs 无效');
  }
}

function resolveMaxAge(planRef) {
  if (planRef.maxAgeMs === undefined || planRef.maxAgeMs === null) return DEFAULT_PLAN_REF_MAX_AGE_MS;
  return Math.min(Number(planRef.maxAgeMs), MAX_PLAN_REF_MAX_AGE_MS);
}

function assertFresh(planCreatedAt, maxAgeMs, now) {
  if (!Number.isFinite(planCreatedAt)) fail('PLAN_REF_EXPIRED', '计划时间缺失，引用不可消费');
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) fail('PLAN_REF_INVALID', '计划时效配置无效');
  const age = now - planCreatedAt;
  // 时钟回拨 >60s 视为不可信，fail-closed。
  if (!Number.isFinite(age) || age < -60_000) fail('PLAN_REF_EXPIRED', '计划时间与当前时钟不一致，引用不可消费');
  if (age > maxAgeMs) fail('PLAN_REF_EXPIRED', `计划已过期（${Math.round(age / 1000)}s > ${Math.round(maxAgeMs / 1000)}s）`);
}

function pathStepOf(detail) {
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  return steps
    .filter(step => step.stage === 'path_plan' && step.status === 'succeeded' && step.output)
    .at(-1) ?? null;
}

function candidateStepOf(detail) {
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  return steps
    .filter(step => ['pose_refine', 'grasp_plan'].includes(step.stage) && step.status === 'succeeded')
    .at(-1) ?? null;
}

function sceneOf(detail) {
  const parameters = isPlainObject(detail?.parameters) ? detail.parameters : {};
  return parameters.scene ?? parameters.steps?.['路径规划']?.scene ?? null;
}

function objectIdOf(detail, planRef) {
  const observation = detail?.steps?.find(step => step.stage === 'grasp_plan' && step.status === 'succeeded')?.output?.observation;
  const observedTargetId = nonEmptyString(observation?.targetId) ? observation.targetId : null;
  const explicit = nonEmptyString(planRef.objectId) ? planRef.objectId : null;
  if (explicit && observedTargetId && explicit !== observedTargetId) {
    fail('PLAN_REF_OBJECT_MISMATCH', 'planRef.objectId 与观测目标不一致，不能把不同对象绑定到同一计划');
  }
  return explicit ?? observedTargetId ?? null;
}

function orientationOf(detail) {
  const candidate = candidateStepOf(detail)?.output?.candidates?.[0];
  const orientation = candidate?.orientationDeg;
  if (orientation && ['rx', 'ry', 'rz'].every(key => Number.isFinite(Number(orientation[key])))) {
    return { rx: Number(orientation.rx), ry: Number(orientation.ry), rz: Number(orientation.rz) };
  }
  return { rx: 180, ry: 0, rz: 0 };
}

/**
 * 从算法运行记录解析并快照一条已验证计划。
 * 失败抛出 PLAN_REF_* 错误码，任务不落库。
 */
export async function bindPlanRef({ algorithmRuns, planRef, now = Date.now(), planning = planningService } = {}) {
  validateStructure(planRef);
  const detail = await algorithmRuns.detail(planRef.runId);
  if (!detail) fail('PLAN_REF_RUN_NOT_FOUND', '计划验证运行不存在');
  if (!PLAN_REF_PLAN_MODES.includes(detail.mode)) {
    fail('PLAN_REF_RUN_MODE_INVALID', '只有单视角/多视角计划验证运行可以作为计划引用来源');
  }
  if (detail.status !== 'succeeded') {
    fail('PLAN_REF_RUN_NOT_SUCCEEDED', `计划验证运行未成功（当前 ${detail.status}）`);
  }
  if (detail.execution_mode !== 'validation') {
    fail('PLAN_REF_RUN_MODE_INVALID', '计划引用只接受算法验证模式产生的计划');
  }

  const pathStep = pathStepOf(detail);
  if (!pathStep) fail('PLAN_REF_PATH_MISSING', '运行记录中没有成功的路径规划步骤');
  const output = pathStep.output ?? {};
  const trajectory = output.trajectory;
  const target = output.independentTarget;
  if (!trajectory || !target || output.success !== true || output.replay !== true || output.trajectoryConsumable !== true) {
    fail('PLAN_REF_NOT_CONSUMABLE', '路径规划结果未判定为可消费（需 replay/独立目标/消费门控全部通过）');
  }

  if (trajectory.hash !== planRef.trajectoryHash) {
    fail('PLAN_REF_HASH_MISMATCH', '轨迹哈希与计划引用不一致');
  }
  const recomputedHash = await planning.trajectoryHash(hashlessTrajectory(trajectory));
  if (recomputedHash !== trajectory.hash) {
    fail('PLAN_REF_HASH_MISMATCH', '轨迹内容与存储哈希不一致，拒绝消费');
  }

  if (!sameVersion(planRef.targetVersion, trajectory.targetVersion)
    || !sameVersion(planRef.targetVersion, target.version)) {
    fail('PLAN_REF_TARGET_MISMATCH', '目标版本与轨迹绑定的目标不一致');
  }

  const scene = sceneOf(detail);
  if (!scene) fail('PLAN_REF_SCENE_REQUIRED', '缺少路径规划场景快照，无法复验轨迹');
  if (planRef.scene.id !== trajectory.sceneId
    || !sameVersion(planRef.scene.version, trajectory.sceneVersion)
    || planRef.scene.hash !== trajectory.sceneHash) {
    fail('PLAN_REF_SCENE_MISMATCH', '场景与轨迹绑定的场景不一致');
  }

  if (planRef.robotModel.id !== trajectory.robotModelId
    || !sameVersion(planRef.robotModel.version, trajectory.robotModelVersion)
    || planRef.robotModel.hash !== trajectory.robotModelHash) {
    fail('PLAN_REF_MODEL_MISMATCH', '机器人模型与轨迹绑定的模型不一致');
  }

  const maxAgeMs = resolveMaxAge(planRef);
  const planCreatedAt = Number(pathStep.ended_at ?? detail.ended_at ?? detail.updated_at);
  assertFresh(planCreatedAt, maxAgeMs, now);

  const consumed = await planning.consumeTrajectory(trajectory, scene, target);
  if (!consumed?.usable) {
    fail('PLAN_REF_CONSUME_REJECTED', `轨迹未通过消费侧门控：${consumed?.reason || 'CONSUME_FAILED'}`);
  }

  const production = detail.parameters?.production;
  const auto = production?.automatic;
  if (auto) {
    const outputOf = stage => detail.steps.find(s=>s.stage===stage && s.status==='succeeded')?.output;
    const selected = outputOf('select');
    const mask = outputOf('segment');
    const grasp = outputOf('grasp_plan');
    const capture = auto.observation?.captureId;
    const box = item => item?.coords?.length ? item.coords : item?.polygon;
    const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
    if (detail.mode==='多视角计划验证') {
      const second = auto.second;
      const child = second?.runId && await algorithmRuns.detail(second.runId);
      const evidence = child?.parameters?.production?.automatic;
      const alignment = detail.parameters.steps?.['视角对齐'];
      if (child?.status!=='succeeded' || child.owner!==detail.owner || evidence?.parentRunId!==detail.id ||
          child.parameters.production.partId!==production.partId || !second.mask?.checksum ||
          !same(second.mask,evidence.mask) || !same(second.selected,evidence.selected) ||
          !same(second.observation,evidence.observation) || second.observation.captureId===capture ||
          alignment?.secondCaptureId!==second.observation.captureId || alignment.secondMaskArtifactId!==second.mask.id)
        fail('PLAN_REF_EVIDENCE_MISMATCH','第二视角证据与计划不一致');
    }
    if (!capture || detail.capture_id!==capture || auto.parentRunId || production.scene!==scene.id ||
        !selected || !same(selected,auto.selected) || !box(selected)?.length ||
        !outputOf('detect')?.some(d=>d.class===selected.class && d.label===selected.label &&
          d.confidence===selected.confidence && same(box(d),box(selected))) ||
        !auto.rules?.some(r=>r.partId===production.partId && r.label===selected.label &&
          r.classId===selected.class && same(r.rule,auto.rule)) ||
        auto.rule?.destination!==production.destination || !auto.mask?.checksum ||
        mask?.captureId!==capture || mask.maskArtifactId!==auto.mask.id || !(mask.maskArea>0) ||
        grasp?.maskArtifactId!==auto.mask.id || grasp.observation?.captureId!==capture ||
        grasp.observation.calibrationId!==auto.observation.calibrationId || !grasp.candidates?.length)
      fail('PLAN_REF_EVIDENCE_MISMATCH','自动验证的目标、规则或同帧掩膜证据不一致');
  }
  return {
    ...(auto ? {productionEvidence:production} : {}),
    version: PLAN_REF_VERSION,
    runId: detail.id,
    runMode: detail.mode,
    planStepId: pathStep.id,
    planCreatedAt,
    maxAgeMs,
    trajectory,
    target: {
      position: target.position,
      rotationMatrix: target.rotationMatrix,
      version: target.version
    },
    scene,
    sceneHash: trajectory.sceneHash,
    robotModel: {
      id: trajectory.robotModelId,
      version: String(trajectory.robotModelVersion),
      hash: trajectory.robotModelHash
    },
    orientationDeg: orientationOf(detail),
    objectRef: objectIdOf(detail, planRef) ?? `plan:${detail.id}:${target.version}`
  };
}

/**
 * 执行前复验任务快照：不依赖客户端再次提交，也不信任任务 payload 中的可写字段。
 * 轨迹哈希、目标绑定、场景/模型一致性与时效任一不符即拒绝。
 */
export async function verifyPlanRefSnapshot(snapshot, { now = Date.now(), planning = planningService } = {}) {
  if (!isPlainObject(snapshot) || snapshot.version !== PLAN_REF_VERSION) {
    fail('PLAN_REF_INVALID', '计划快照版本无效');
  }
  if (!nonEmptyString(snapshot.runId) || !isPlainObject(snapshot.trajectory)
    || !isPlainObject(snapshot.target) || !isPlainObject(snapshot.scene) || !isPlainObject(snapshot.robotModel)
    || !nonEmptyString(snapshot.sceneHash) || !nonEmptyString(snapshot.objectRef)) {
    fail('PLAN_REF_INVALID', '计划快照字段不完整');
  }
  const trajectory = snapshot.trajectory;
  if (!nonEmptyString(trajectory.hash)) fail('PLAN_REF_INVALID', '计划快照缺少轨迹哈希');
  const recomputedHash = await planning.trajectoryHash(hashlessTrajectory(trajectory));
  if (recomputedHash !== trajectory.hash) {
    fail('PLAN_REF_HASH_MISMATCH', '计划快照轨迹被修改，拒绝执行');
  }
  if (!sameVersion(snapshot.target.version, trajectory.targetVersion)) {
    fail('PLAN_REF_TARGET_MISMATCH', '计划快照目标版本与轨迹不一致');
  }
  if (snapshot.scene.id !== trajectory.sceneId
    || !sameVersion(snapshot.scene.version, trajectory.sceneVersion)
    || snapshot.sceneHash !== trajectory.sceneHash) {
    fail('PLAN_REF_SCENE_MISMATCH', '计划快照场景与轨迹不一致');
  }
  if (snapshot.robotModel.id !== trajectory.robotModelId
    || !sameVersion(snapshot.robotModel.version, trajectory.robotModelVersion)
    || snapshot.robotModel.hash !== trajectory.robotModelHash) {
    fail('PLAN_REF_MODEL_MISMATCH', '计划快照模型与轨迹不一致');
  }
  assertFresh(Number(snapshot.planCreatedAt), Number(snapshot.maxAgeMs), now);
  const consumed = await planning.consumeTrajectory(trajectory, snapshot.scene, snapshot.target);
  if (!consumed?.usable) {
    fail('PLAN_REF_CONSUME_REJECTED', `计划快照未通过消费侧门控：${consumed?.reason || 'CONSUME_FAILED'}`);
  }
  return snapshot;
}

/** 供任务步骤/接口展示的精简引用（不重复携带整条轨迹）。 */
export function summarizePlanRef(snapshot) {
  return {
    version: snapshot.version,
    runId: snapshot.runId,
    runMode: snapshot.runMode,
    planStepId: snapshot.planStepId,
    planCreatedAt: snapshot.planCreatedAt,
    trajectoryHash: snapshot.trajectory.hash,
    targetVersion: snapshot.target.version,
    scene: { id: snapshot.scene.id, version: String(snapshot.scene.version), hash: snapshot.sceneHash },
    robotModel: snapshot.robotModel,
    objectRef: snapshot.objectRef,
    waypointCount: Array.isArray(snapshot.trajectory.waypoints) ? snapshot.trajectory.waypoints.length : 0
  };
}
