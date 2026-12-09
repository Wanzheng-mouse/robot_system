import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  correlateViews, refineCandidate, positionResidualMm, rotationResidualDeg, targetFingerprint
} from '../services/multiViewService.js';
import { RUN_PLANS, getStage, getStageHandler } from '../services/stageRegistry.js';
import { solveIK, planJointPath, trajectoryFresh, replayTrajectory, consumeTrajectory, trajectoryHash } from '../services/planningService.js';

// 阶段 D：多视角节点为纯计算，算法核心（几何关联 + 有界校正）在此独立验证，
// 完整链路（双观测、抓取规划、逆解、轨迹回放）由 pc-e2e 覆盖。

const candidate = (position, orientation = { rx: 180, ry: 0, rz: 30 }) => ({
  id: 'cand-1',
  positionBaseMm: position,
  orientationDeg: orientation
});

test('阶段 D：多视角计划验证 Run Plan 已登记且节点实现声明为 plan-only', () => {
  assert.deepEqual(
    RUN_PLANS['多视角计划验证'],
    ['grasp_plan', 'view_align', 'view_match', 'pose_refine', 'ik', 'path_plan']
  );
  for (const id of ['view_align', 'view_match', 'pose_refine']) {
    assert.equal(getStage(id).implemented, true, id);
    assert.equal(getStage(id).availability, 'plan-only', id);
  }
});

test('阶段 D：双视角位置/姿态残差计算', () => {
  assert.equal(positionResidualMm(candidate([0, 0, 0]), candidate([3, 4, 0])), 5);
  assert.equal(rotationResidualDeg(candidate([0, 0, 0], { rz: 30 }), candidate([0, 0, 0], { rz: 35 })), 5);
  // 180° 回卷：359° 与 1° 的残差应为 2° 而非 358°。
  assert.equal(rotationResidualDeg(candidate([0, 0, 0], { rz: 359 }), candidate([0, 0, 0], { rz: 1 })), 2);
});

test('阶段 D：两视角候选几何关联在阈值内判定为匹配', () => {
  const primary = candidate([100, 100, 200], { rz: 30 });
  const second = candidate([101, 100, 200], { rz: 32 });
  const match = correlateViews(primary, second);
  assert.equal(match.matched, true);
  assert.equal(match.reason, null);
  assert.ok(match.positionResidualMm <= 8);
  assert.ok(match.correspondenceScore > 0.7);
});

test('阶段 D：低重叠（位置偏移超阈值）负例拒绝', () => {
  const primary = candidate([100, 100, 200]);
  const second = candidate([200, 100, 200]); // 100mm 偏移
  const match = correlateViews(primary, second, { matchThresholdMm: 8 });
  assert.equal(match.matched, false);
  assert.equal(match.reason, 'VIEW_LOW_OVERLAP');
});

test('阶段 D：姿态重投影残差超差负例拒绝', () => {
  const primary = candidate([100, 100, 200], { rz: 0 });
  const second = candidate([100, 100, 200], { rz: 60 });
  const match = correlateViews(primary, second, { rotationThresholdDeg: 15 });
  assert.equal(match.matched, false);
  assert.equal(match.reason, 'VIEW_REPROJ_FAIL');
});

test('阶段 D：无候选位姿（缺观测/无抓取点）拒绝', () => {
  const match = correlateViews(candidate(null), candidate([100, 100, 200]));
  assert.equal(match.matched, false);
  assert.equal(match.reason, 'VIEW_MISMATCH');
});

test('阶段 D：同一观测实例拒绝（VIEW_SAME_VIEW）', () => {
  const match = correlateViews(candidate([100, 100, 200]), candidate([100, 100, 200]), { sameView: true });
  assert.equal(match.matched, false);
  assert.equal(match.reason, 'VIEW_SAME_VIEW');
});

test('阶段 D：有界微调按匹配强度平移候选并声明旧轨迹失效', () => {
  const primary = candidate([100, 100, 200]);
  const second = candidate([103, 100, 200]); // 3mm 偏移，关联分数 0.69 > 0.55
  const match = correlateViews(primary, second);
  assert.equal(match.matched, true);
  assert.ok(match.correspondenceScore > 0.55);
  const result = refineCandidate(primary, second, match, { weight: 0.5, maxCorrectionMm: 20 });
  assert.equal(result.blocked, false);
  const refined = result.candidate;
  // 0.5 权重 × 关联强度 向 second 平移，位移应小于完整 3mm 且大于 0。
  assert.ok(refined.positionBaseMm[0] > 100 && refined.positionBaseMm[0] < 103);
  assert.deepEqual(refined.refinement.invalidated, ['ik', 'path_plan']);
  assert.equal(refined.refinement.improved, true);
  assert.ok(refined.refinement.residualAfterMm < refined.refinement.residualBeforeMm);
});

test('阶段 D：未匹配不得微调（阻断且保留原候选）', () => {
  const primary = candidate([100, 100, 200]);
  const second = candidate([100, 100, 200]);
  const match = correlateViews(primary, second, { sameView: true });
  const result = refineCandidate(primary, second, match, { weight: 0.5, maxCorrectionMm: 20 });
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'VIEW_SAME_VIEW');
  assert.equal(result.candidate, primary);
});

test('阶段 D：超出允许校正范围必须阻断', () => {
  const primary = candidate([100, 100, 200]);
  const second = candidate([100, 100, 300]); // 100mm 偏移
  const match = { matched: true, reason: null, correspondenceScore: 0.5, positionResidualMm: 100, rotationResidualDeg: 0 };
  const result = refineCandidate(primary, second, match, { weight: 0.5, maxCorrectionMm: 20 });
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'POSE_REFINE_OUT_OF_BOUNDS');
});

test('阶段 D：校正后越过工作空间须判不可达', () => {
  const primary = candidate([860, 100, 200]);
  const second = candidate([960, 100, 200]); // 校正落点 x≈910 越出 max=900
  const match = { matched: true, reason: null, correspondenceScore: 0.9, positionResidualMm: 100, rotationResidualDeg: 0 };
  const result = refineCandidate(primary, second, match, {
    weight: 0.5, maxCorrectionMm: 1000,
    workspaceMin: [100, -500, -100], workspaceMax: [900, 500, 800]
  });
  assert.equal(result.blocked, true);
  assert.equal(result.reason, 'POSE_REFINE_UNREACHABLE');
});

test('阶段 D：两次真实微调产生不同且可传递的目标指纹（含亚微米级更新）', () => {
  const match = { matched: true, reason: null, correspondenceScore: 0.9, positionResidualMm: 3, rotationResidualDeg: 0 };
  // 同一主候选，两次不同的第二视角候选 → 两次真实 refineCandidate。
  const primary = candidate([500, 0.5, 0.8]);
  const first = refineCandidate(primary, candidate([503, 0.5, 0.8]), match, { weight: 0.5, maxCorrectionMm: 30 });
  const second = refineCandidate(primary, candidate([503.00001, 0.5, 0.8]), match, { weight: 0.5, maxCorrectionMm: 30 });
  assert.equal(first.blocked, false);
  assert.equal(second.blocked, false);
  // 指纹已随候选传递（refinement.id）。
  assert.equal(typeof first.candidate.refinement.id, 'string');
  assert.equal(typeof second.candidate.refinement.id, 'string');
  // 两次结果即便仅 1e-5 mm 之差，指纹也必须不同（全精度参与哈希，不碰撞）。
  assert.notEqual(first.candidate.refinement.id, second.candidate.refinement.id,
    '亚微米级目标更新也必须产生不同指纹');
  // 确定性：相同输入复现相同指纹。
  const same = refineCandidate(primary, candidate([503, 0.5, 0.8]), match, { weight: 0.5, maxCorrectionMm: 30 });
  assert.equal(same.candidate.refinement.id, first.candidate.refinement.id);
});

test('阶段 D：指纹消费链路——同算法版本下目标更新即旧轨迹失效', async () => {
  const scene = { id: 'sim-cell', version: '1', boxes: [] };
  // 第一次微调 → 目标 A；据此规划轨迹。
  const goalA = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goalA.success, true);
  const { trajectory } = await planJointPath(undefined, goalA.joints, { scene, targetVersion: 'fp-a' });
  assert.equal(trajectory.targetVersion, 'fp-a');
  // 第二次微调（同 pose-refine-v1）产生不同指纹版本 fp-b，位置仅 1mm 偏移。
  const targetB = {
    position: [521, 120, 70],
    rotationMatrix: trajectory.targetRotationMatrix,
    version: 'fp-b'
  };
  const stale = await consumeTrajectory(trajectory, scene, targetB);
  assert.equal(stale.usable, false, `同算法版本下目标更新应使旧轨迹失效: ${JSON.stringify(stale)}`);
  assert.equal(stale.reason, 'TRAJ_TARGET_VERSION_MISMATCH');
});

test('阶段 D：旧轨迹在目标改变后被机械拒绝，自身目标仍新鲜（trajectoryFresh）', async () => {
  const scene = { id: 'sim-cell', version: '1', boxes: [] };
  // 旧目标 A 规划出的轨迹。
  const goalA = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goalA.success, true);
  const { trajectory } = await planJointPath(undefined, goalA.joints, { scene });
  assert.equal(trajectory.collisionFree, true);

  // 目标未变（轨迹末端仍对应旧目标）→ 新鲜（消费侧放行）。
  const freshSelf = await trajectoryFresh(trajectory, [520, 120, 70], 3.0);
  assert.equal(freshSelf.fresh, true, `自身目标应判定新鲜: ${JSON.stringify(freshSelf)}`);

  // 目标改变（微调后的新位姿）→ 旧轨迹末端不再匹配 → 陈旧，消费侧必须拒绝。
  const newTarget = [430, -60, 120];
  const staleForNew = await trajectoryFresh(trajectory, newTarget, 3.0);
  assert.equal(staleForNew.fresh, false, `旧轨迹应对新目标陈旧: ${JSON.stringify(staleForNew)}`);
  assert.equal(staleForNew.reason, 'TRAJ_STALE_TARGET');
  assert.ok(staleForNew.distanceMm > 3.0);

  // 关键：实际回放/消费入口（replayTrajectory）本身即按目标拒绝旧轨迹，而非仅声明。
  // 轨迹自身目标（旧目标 A）→ 回放通过。
  assert.equal(await replayTrajectory(trajectory, scene, { expectedTarget: trajectory.targetPositionMm }), true,
    '旧轨迹对自身目标回放仍应通过');
  // 目标已更新为新位姿 → 旧轨迹末端不再匹配 → 回放入口拒绝。
  assert.equal(await replayTrajectory(trajectory, scene, { expectedTarget: newTarget, targetToleranceMm: 3.0 }), false,
    '旧轨迹对新目标在回放/消费入口被机械拒绝');
});

test('阶段 D：消费侧 fail-closed 门控（consumeTrajectory）覆盖实际消费入口', async () => {
  const scene = { id: 'sim-cell', version: '1', boxes: [] };
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goal.success, true);
  const { trajectory } = await planJointPath(undefined, goal.joints, { scene });

  const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const NaN3x3 = identity.map((row, i) => row.map((v, j) => (i === 0 && j === 0 ? Number.NaN : v)));
  const base = {
    position: trajectory.targetPositionMm,
    rotationMatrix: trajectory.targetRotationMatrix,
    version: trajectory.targetVersion
  };

  // 完整自身目标（位置+旋转+版本）→ 门控放行。
  const own = await consumeTrajectory(trajectory, scene, base);
  assert.equal(own.usable, true, `自身目标应放行: ${JSON.stringify(own)}`);
  assert.equal(own.reason, null);

  // 缺旋转矩阵（仅提供位置）→ 姿态校验不可被绕过，拒绝。
  const noRotation = await consumeTrajectory(trajectory, scene, { position: base.position, version: base.version });
  assert.equal(noRotation.usable, false, `缺旋转矩阵应拒绝: ${JSON.stringify(noRotation)}`);
  assert.equal(noRotation.reason, 'CONSUME_ROTATION_INVALID');
  // 旋转矩阵含 NaN → 拒绝（非有限旋转不可当真值）。
  const nanRotation = await consumeTrajectory(trajectory, scene, { ...base, rotationMatrix: NaN3x3 });
  assert.equal(nanRotation.usable, false, `含 NaN 的旋转矩阵应拒绝: ${JSON.stringify(nanRotation)}`);
  assert.equal(nanRotation.reason, 'CONSUME_ROTATION_INVALID');
  // 旋转矩阵被缩放（det≠1）或为反射矩阵 → 几何校验拒绝，不能当真值放行。
  const scaled = base.rotationMatrix.map(row => row.map(v => v * 2)); // 2·R, det=8
  const scaledOut = await consumeTrajectory(trajectory, scene, { ...base, rotationMatrix: scaled });
  assert.equal(scaledOut.usable, false, `缩放旋转矩阵(det=8)应拒绝: ${JSON.stringify(scaledOut)}`);
  assert.equal(scaledOut.reason, 'CONSUME_ROTATION_INVALID');
  const reflection = base.rotationMatrix.map((row, r) => row.map((v, c) => (r === c ? -v : v))); // 反射, det=-1
  const reflectionOut = await consumeTrajectory(trajectory, scene, { ...base, rotationMatrix: reflection });
  assert.equal(reflectionOut.usable, false, `反射矩阵(det=-1)应拒绝: ${JSON.stringify(reflectionOut)}`);
  assert.equal(reflectionOut.reason, 'CONSUME_ROTATION_INVALID');
  // 缺目标版本 → 拒绝（版本为必需输入，使旧轨迹可识别目标更新）。
  const noVersion = await consumeTrajectory(trajectory, scene, { position: base.position, rotationMatrix: base.rotationMatrix });
  assert.equal(noVersion.usable, false, `缺版本应拒绝: ${JSON.stringify(noVersion)}`);
  assert.equal(noVersion.reason, 'CONSUME_VERSION_REQUIRED');

  // 缺目标 / 结构错（缺位置、长度错）→ CONSUME_TARGET_REQUIRED。
  for (const missing of [null, undefined, {}, [1, 2], { position: [1, 2] }]) {
    const out = await consumeTrajectory(trajectory, scene, missing);
    assert.equal(out.usable, false, `缺目标应拒绝: ${JSON.stringify(missing)}`);
    assert.equal(out.reason, 'CONSUME_TARGET_REQUIRED');
  }
  // 位置含 NaN/inf/非数值 → CONSUME_TARGET_NOT_FINITE。
  for (const bad of [[Number.NaN, 0, 0], ['a', 'b', 'c'], [Number.POSITIVE_INFINITY, 0, 0]]) {
    const out = await consumeTrajectory(trajectory, scene, { position: bad, rotationMatrix: base.rotationMatrix, version: base.version });
    assert.equal(out.usable, false, `非有限位置应拒绝: ${JSON.stringify(bad)}`);
    assert.equal(out.reason, 'CONSUME_TARGET_NOT_FINITE');
  }

  // 同一位置但姿态漂移（目标旋转矩阵与轨迹绑定姿态不同）→ 拒绝（姿态一致性已纳入，约定无关）。
  const poseDrift = await consumeTrajectory(trajectory, scene, { ...base, rotationMatrix: identity });
  assert.equal(poseDrift.usable, false, `姿态漂移应拒绝: ${JSON.stringify(poseDrift)}`);
  assert.equal(poseDrift.reason, 'TRAJ_STALE_TARGET');
  assert.ok(poseDrift.orientationDeltaDeg > 2.0, `姿态残差应超容差: ${poseDrift.orientationDeltaDeg}`);

  // 同算法版本下、位置变化 <2mm（同 pose-refine-v1 的两次微调）→ 版本指纹不同 → 旧轨迹失效。
  // 模拟第二次微调产生的新目标：同位置但版本指纹不同，旧轨迹即被拒。
  const tinyShift = { ...base, position: base.position.map((v, i) => (i === 0 ? v + 1 : v)), version: `${base.version}-refined` };
  const versionDrift = await consumeTrajectory(trajectory, scene, tinyShift);
  assert.equal(versionDrift.usable, false, `同算法版本下的目标更新应使旧轨迹失效: ${JSON.stringify(versionDrift)}`);
  assert.equal(versionDrift.reason, 'TRAJ_TARGET_VERSION_MISMATCH');

  // 目标改变（新位置）→ 拒绝，理由为陈旧。
  const stale = await consumeTrajectory(trajectory, scene, { ...base, position: [430, -60, 120], version: 'new-target' }, 3.0);
  assert.equal(stale.usable, false, `旧轨迹对新目标应被拒: ${JSON.stringify(stale)}`);
  assert.equal(stale.reason, 'TRAJ_TARGET_VERSION_MISMATCH');
});

test('阶段 D：path_plan 处理器缺独立上游目标时，携带旧轨迹 fail-closed 拒绝', async () => {
  // 导入路由以完成 stage 处理器注册（处理器为 registerStageHandler 注册的引用）。
  const { default: visionRoutes } = await import('../routes/visionRoutes.js');
  void visionRoutes;
  const pathPlanHandler = getStageHandler('path_plan');
  assert.equal(typeof pathPlanHandler, 'function', 'path_plan 处理器应已注册');

  const scene = { id: 'sim-cell', version: '1', boxes: [] };
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goal.success, true);
  const { trajectory } = await planJointPath(undefined, goal.joints, { scene });

  const run = async body => {
    const captured = {};
    const req = { body, user: { username: 'e2e' } };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
    const send = (code, payload) => { captured.status = code; captured.payload = payload; };
    await pathPlanHandler(req, res, send);
    return captured;
  };

  // 无独立上游目标（planInput 缺 target）且携带旧轨迹 → 必须 fail-closed 拒绝，不得用新轨迹自身目标放行旧轨迹。
  const noTarget = await run({
    planInput: { joints: goal.joints },
    scene,
    params: { oldTrajectory: trajectory }
  });
  assert.equal(noTarget.status, 200, `携带旧轨迹且缺独立目标仍须完成新规划并拒绝旧轨迹: ${JSON.stringify(noTarget)}`);
  assert.equal(noTarget.payload.data.oldTrajectoryRejected, true, '缺独立上游目标时旧轨迹必须被拒');
  assert.equal(noTarget.payload.data.oldTrajectoryReason, 'CONSUME_NO_INDEPENDENT_TARGET');
  assert.equal(noTarget.payload.data.independentTarget, null);
  assert.equal(noTarget.payload.data.trajectoryConsumable, false, '缺独立目标时新轨迹不得判定为可消费');
  assert.equal(noTarget.payload.data.trajectoryConsumeReason, 'CONSUME_NO_INDEPENDENT_TARGET');
  assert.equal(noTarget.payload.data.replay, true, '轨迹几何自洽性仍应可回放（与可消费性区分）');

  // 提供独立上游目标（同轨迹的目标）→ 新轨迹可消费、旧轨迹通过门控（仍有效），证明拒绝并非无条件。
  const withTarget = await run({
    planInput: { joints: goal.joints, target: {
      position: trajectory.targetPositionMm, rotationMatrix: trajectory.targetRotationMatrix, version: trajectory.targetVersion
    } },
    scene,
    params: { oldTrajectory: trajectory }
  });
  assert.equal(withTarget.payload.data.trajectoryConsumable, true, '有独立上游目标时新轨迹应判定可消费');
  assert.equal(withTarget.payload.data.trajectoryConsumeReason, null);
  assert.equal(withTarget.payload.data.oldTrajectoryRejected, false, '携带独立上游目标时同目标旧轨迹应放行');
  assert.equal(withTarget.payload.data.independentTarget?.version, trajectory.targetVersion);
});

test('阶段 D：pose_refine 处理器携带旧轨迹时按微调后目标机械判定陈旧', async () => {
  const { default: visionRoutes } = await import('../routes/visionRoutes.js');
  void visionRoutes;
  const poseRefineHandler = getStageHandler('pose_refine');
  assert.equal(typeof poseRefineHandler, 'function', 'pose_refine 处理器应已注册');

  const primary = candidate([500, 0, 70]);
  const second = candidate([520, 0, 70]); // 20mm 偏移，按权重校正 >2mm → 旧轨迹必须陈旧
  const viewMatch = { matched: true, reason: null, correspondenceScore: 0.9, positionResidualMm: 20, rotationResidualDeg: 0 };
  const goal = await solveIK({ positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 30 } });
  assert.equal(goal.success, true);
  const { trajectory: oldTrajectory } = await planJointPath(undefined, goal.joints, { scene: { id: 'sim-cell', version: '1', boxes: [] } });

  const run = async params => {
    const captured = {};
    const req = { body: { planInput: { candidates: [primary], secondCandidate: second, viewMatch }, params } };
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; } };
    const send = (code, payload) => { captured.status = code; captured.payload = payload; };
    await poseRefineHandler(req, res, send);
    return captured;
  };

  // 旧轨迹末端在微调前目标 → 微调改变目标后判陈旧并拒绝（处理器真实执行 trajectoryFresh，而非异常兜底）。
  const stale = await run({ maxCorrectionMm: 30, refineWeight: 0.8, oldTrajectory });
  assert.equal(stale.status, 200, `旧轨迹陈旧必须正常返回证据: ${JSON.stringify(stale)}`);
  assert.equal(stale.payload.data.oldTrajectoryRejected, true, '微调改变目标后旧轨迹必须被拒');
  assert.equal(stale.payload.data.oldTrajectoryCheck.fresh, false);

  // 对照：按微调后的实际目标规划的同一条轨迹 → 新鲜放行，证明拒绝并非无条件。
  const refinedPosition = stale.payload.data.candidates[0].positionBaseMm;
  const refinedGoal = await solveIK({
    positionBaseMm: refinedPosition,
    orientationDeg: stale.payload.data.candidates[0].orientationDeg
  });
  const { trajectory: freshTrajectory } = await planJointPath(undefined, refinedGoal.joints, { scene: { id: 'sim-cell', version: '1', boxes: [] } });
  const fresh = await run({ maxCorrectionMm: 30, refineWeight: 0.8, oldTrajectory: freshTrajectory });
  assert.equal(fresh.status, 200);
  assert.equal(fresh.payload.data.oldTrajectoryRejected, false, '对微调后目标仍新鲜的轨迹应放行');
});

test('阶段 D：轨迹缺失目标绑定字段时按「可读但不可消费」拒绝（TRAJ_BINDING_REQUIRED）', async () => {
  const scene = { id: 'sim-cell', version: '1', boxes: [] };
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goal.success, true);
  const { trajectory } = await planJointPath(undefined, goal.joints, { scene });
  // 完整轨迹 + 匹配目标 → 可消费。
  const good = await consumeTrajectory(trajectory, scene, {
    position: trajectory.targetPositionMm, rotationMatrix: trajectory.targetRotationMatrix, version: trajectory.targetVersion
  });
  assert.equal(good.usable, true, `完整绑定轨迹应对自身目标可消费: ${JSON.stringify(good)}`);

  // 剥离绑定字段（targetVersion / targetRotationMatrix）并重算哈希，使几何回放仍通过 → 必须按缺绑定拒绝。
  const stripped = { ...trajectory };
  delete stripped.targetVersion;
  delete stripped.targetRotationMatrix;
  delete stripped.hash; // 先移除旧哈希，再按无哈希对象重算，保证与 replay 的「剥离哈希后比对」一致
  stripped.hash = await trajectoryHash(stripped);
  assert.equal(await replayTrajectory(stripped, scene), true, '剥离绑定字段后几何/版本回放仍通过（证明非几何校验拦下）');
  // 用「另一版本 + 不同姿态」的当前目标消费 → 因缺绑定被拒（而非跳过比较后放行）。
  const otherTarget = {
    position: stripped.targetPositionMm,
    rotationMatrix: [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
    version: 'other'
  };
  const out = await consumeTrajectory(stripped, scene, otherTarget);
  assert.equal(out.usable, false, `缺绑定字段的轨迹应拒消费: ${JSON.stringify(out)}`);
  assert.equal(out.reason, 'TRAJ_BINDING_REQUIRED');
});



