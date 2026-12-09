import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 阶段 E：PlanRef 绑定/快照/失效判定、计划引用任务步骤与对象证据。

const root = await mkdtemp(path.join(tmpdir(), 'ipris-planref-'));
process.env.IPRIS_TASK_DB = path.join(root, 'tasks.db');

const { bindPlanRef, verifyPlanRefSnapshot, PlanRefError, summarizePlanRef } = await import('../services/planRefService.js');
const { solveIK, planJointPath } = await import('../services/planningService.js');
const { createAlgorithmRunModel } = await import('../db/algorithmRunModel.js');
const { createDatabase } = await import('../db/database.js');
const taskModel = await import('../db/taskModel.js');
const { TaskEngine } = await import('../services/taskEngine.js');
const { verifyMotion } = await import('../services/motionVerification.js');
const { robotService } = await import('../services/robotService.js');

await taskModel.init();

let runsDb = null;
after(async () => {
  await taskModel.closeTaskDb();
  if (runsDb) await new Promise(resolve => runsDb.close(resolve));
  await rm(root, { recursive: true, force: true });
});

const scene = { id: 'sim-cell', version: '1', boxes: [] };
const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
assert.equal(goal.success, true);
const { trajectory } = await planJointPath(undefined, goal.joints, { scene, targetVersion: 'fp-e2e' });
const target = {
  position: trajectory.targetPositionMm,
  rotationMatrix: trajectory.targetRotationMatrix,
  version: trajectory.targetVersion
};

const makeRun = (overrides = {}) => ({
  id: 'run-1',
  mode: '单视角计划验证',
  status: 'succeeded',
  execution_mode: 'validation',
  ended_at: Date.now(),
  updated_at: Date.now(),
  parameters: { steps: { '路径规划': { scene } } },
  steps: [
    {
      id: 1, stage: 'grasp_plan', status: 'succeeded',
      output: {
        candidates: [{ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } }],
        observation: { targetId: 'obj-1' }
      }
    },
    { id: 2, stage: 'ik', status: 'succeeded', output: { target } },
    {
      id: 3, stage: 'path_plan', status: 'succeeded', ended_at: Date.now(),
      output: { success: true, trajectory, replay: true, trajectoryConsumable: true, independentTarget: target }
    }
  ],
  ...overrides
});

const algorithmRunsFor = detail => ({ detail: async id => (id === detail.id ? detail : null) });
const planRefOf = (overrides = {}) => ({
  runId: 'run-1',
  trajectoryHash: trajectory.hash,
  targetVersion: trajectory.targetVersion,
  scene: { id: trajectory.sceneId, version: String(trajectory.sceneVersion), hash: trajectory.sceneHash },
  robotModel: {
    id: trajectory.robotModelId,
    version: String(trajectory.robotModelVersion),
    hash: trajectory.robotModelHash
  },
  objectId: 'obj-1',
  ...overrides
});
const hashless = (({ hash, ...rest }) => rest)(trajectory);
const fastPlanning = {
  // 与 replay 同语义：哈希剔除 `hash` 字段；篡改内容返回不一致哈希。
  trajectoryHash: async value => (JSON.stringify(value) === JSON.stringify(hashless) ? trajectory.hash : 'tampered-hash'),
  consumeTrajectory: async () => ({ usable: true, reason: null })
};

const expectCode = async (promise, code) => {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof PlanRefError, `应为 PlanRefError，实际 ${error?.constructor?.name}: ${error?.message}`);
    assert.equal(error.code, code, error.message);
    return true;
  });
};

test('阶段 E：已验证计划绑定成功并生成不可变快照', async () => {
  const snapshot = await bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf() });
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.runId, 'run-1');
  assert.equal(snapshot.runMode, '单视角计划验证');
  assert.equal(snapshot.trajectory.hash, trajectory.hash);
  assert.equal(snapshot.target.version, trajectory.targetVersion);
  assert.deepEqual(snapshot.scene, scene);
  assert.equal(snapshot.sceneHash, trajectory.sceneHash);
  assert.equal(snapshot.robotModel.hash, trajectory.robotModelHash);
  assert.equal(snapshot.objectRef, 'obj-1');
  assert.deepEqual(snapshot.orientationDeg, { rx: 180, ry: 0, rz: 90 });
  const summary = summarizePlanRef(snapshot);
  assert.equal(summary.trajectoryHash, trajectory.hash);
  assert.equal(summary.waypointCount, trajectory.waypoints.length);
  // 同一快照执行前复验通过。
  assert.equal(await verifyPlanRefSnapshot(snapshot), snapshot);
});

test('阶段 E：run 缺失/未成功/模式不符/缺路径步骤均拒绝', async () => {
  await expectCode(bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf({ runId: 'missing' }) }),
    'PLAN_REF_RUN_NOT_FOUND');
  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun({ status: 'failed' })), planRef: planRefOf(), planning: fastPlanning
  }), 'PLAN_REF_RUN_NOT_SUCCEEDED');
  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun({ mode: '全流程自动' })), planRef: planRefOf(), planning: fastPlanning
  }), 'PLAN_REF_RUN_MODE_INVALID');
  const noPath = makeRun({ steps: makeRun().steps.filter(step => step.stage !== 'path_plan') });
  await expectCode(bindPlanRef({ algorithmRuns: algorithmRunsFor(noPath), planRef: planRefOf(), planning: fastPlanning }),
    'PLAN_REF_PATH_MISSING');
});

test('阶段 E：轨迹不可消费/哈希不符/目标版本不符/场景或模型不符均拒绝', async () => {
  const notConsumable = makeRun();
  notConsumable.steps[2].output = { ...notConsumable.steps[2].output, trajectoryConsumable: false };
  await expectCode(bindPlanRef({ algorithmRuns: algorithmRunsFor(notConsumable), planRef: planRefOf(), planning: fastPlanning }),
    'PLAN_REF_NOT_CONSUMABLE');

  await expectCode(bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf({ trajectoryHash: 'bad-hash' }), planning: fastPlanning }),
    'PLAN_REF_HASH_MISMATCH');

  await expectCode(bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf({ targetVersion: 'other-version' }), planning: fastPlanning }),
    'PLAN_REF_TARGET_MISMATCH');

  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun()),
    planRef: planRefOf({ scene: { ...planRefOf().scene, id: 'other-scene' } }),
    planning: fastPlanning
  }), 'PLAN_REF_SCENE_MISMATCH');

  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun()),
    planRef: planRefOf({ robotModel: { ...planRefOf().robotModel, version: '99' } }),
    planning: fastPlanning
  }), 'PLAN_REF_MODEL_MISMATCH');
});

test('阶段 E：过期计划与消费侧拒绝均 fail-closed', async () => {
  const expiredRun = makeRun();
  expiredRun.steps[2].ended_at = Date.now() - 60_000;
  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(expiredRun),
    planRef: planRefOf({ maxAgeMs: 1_000 }),
    planning: fastPlanning
  }), 'PLAN_REF_EXPIRED');

  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun()),
    planRef: planRefOf(),
    planning: { ...fastPlanning, consumeTrajectory: async () => ({ usable: false, reason: 'TRAJ_STALE_TARGET' }) }
  }), 'PLAN_REF_CONSUME_REJECTED');
});

test('阶段 E：显式 objectId 与观测目标不一致时拒绝绑定', async () => {
  await expectCode(bindPlanRef({
    algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf({ objectId: 'obj-2' }), planning: fastPlanning
  }), 'PLAN_REF_OBJECT_MISMATCH');
});

test('阶段 E：执行前复验拒绝篡改与过期快照', async () => {
  const snapshot = await bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf(), planning: fastPlanning });
  const tampered = {
    ...snapshot,
    trajectory: {
      ...snapshot.trajectory,
      waypoints: snapshot.trajectory.waypoints.map((wp, index) => (index === 1 ? wp.map(v => v + 0.01) : wp))
    }
  };
  await expectCode(verifyPlanRefSnapshot(tampered, { planning: fastPlanning }), 'PLAN_REF_HASH_MISMATCH');
  await expectCode(verifyPlanRefSnapshot({ ...snapshot, planCreatedAt: Date.now() - 60_000, maxAgeMs: 1_000 }, { planning: fastPlanning }),
    'PLAN_REF_EXPIRED');
  await expectCode(verifyPlanRefSnapshot(snapshot, {
    planning: { ...fastPlanning, consumeTrajectory: async () => ({ usable: false, reason: 'TRAJ_STALE_TARGET' }) }
  }), 'PLAN_REF_CONSUME_REJECTED');
});

test('阶段 E：计划引用任务按轨迹步骤执行并携带同一对象证据', async () => {
  const snapshot = await bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf(), planning: fastPlanning });
  const engine = new TaskEngine();
  const pose = {
    positionBaseMm: snapshot.target.position,
    orientationDeg: snapshot.orientationDeg
  };
  const steps = engine.buildSteps({ placePose: { positionBaseMm: [620, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } } }, pose, snapshot);
  assert.deepEqual(steps.map(step => step.type),
    ['plan', 'move_trajectory', 'close', 'lift', 'grasp_verify', 'place_pre', 'place', 'open', 'place_verify', 'retreat']);
  const move = steps.find(step => step.type === 'move_trajectory');
  assert.equal(move.params.trajectory.hash, snapshot.trajectory.hash);
  assert.equal(move.params.trajectory.waypoints.length, snapshot.trajectory.waypoints.length);
  assert.equal(move.params.planRunId, snapshot.runId);
  assert.equal(move.params.objectRef, 'obj-1');
  assert.equal(steps.find(step => step.type === 'close').params.objectId, 'obj-1');
  assert.equal(steps.find(step => step.type === 'open').params.objectId, 'obj-1');
  assert.equal(steps.find(step => step.type === 'grasp_verify').params.objectRef, 'obj-1');
  assert.equal(steps.find(step => step.type === 'place_verify').params.objectRef, 'obj-1');
  assert.equal(steps[0].result.planRef.trajectoryHash, snapshot.trajectory.hash);
  // 轨迹终点 TCP 与仿真场景从已验证计划目标初始化（不是从请求 ID 凭空生成）。
  assert.deepEqual(move.params.endTcp, [
    ...snapshot.target.position.map(Number),
    snapshot.orientationDeg.rx, snapshot.orientationDeg.ry, snapshot.orientationDeg.rz
  ]);
  assert.equal(move.params.simScene.objects[0].id, 'obj-1');
  assert.deepEqual(move.params.simScene.objects[0].positionBaseMm, snapshot.target.position);
  assert.deepEqual(move.params.simScene.placementZone.centerMm, [620, 120, 70]);
});

test('阶段 E：任务执行前快照复验拒绝被篡改的计划', async () => {
  const snapshot = await bindPlanRef({ algorithmRuns: algorithmRunsFor(makeRun()), planRef: planRefOf(), planning: fastPlanning });
  const tampered = {
    ...snapshot,
    trajectory: {
      ...snapshot.trajectory,
      waypoints: snapshot.trajectory.waypoints.map((wp, index) => (index === 0 ? wp.map(v => v + 0.01) : wp))
    }
  };
  const engine = new TaskEngine();
  await assert.rejects(engine.resolvePlan({ plan_ref_json: JSON.stringify(tampered) }, {}), error => {
    assert.equal(error.code, 'PLAN_REF_HASH_MISMATCH');
    return true;
  });
});

test('阶段 E：旧 P0.3 任务路径仍返回位姿且无计划快照', async () => {
  const engine = new TaskEngine();
  const resolved = await engine.resolvePlan({}, {
    graspPose: { positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } }
  });
  assert.equal(resolved.planRefSnapshot, null);
  assert.deepEqual(resolved.pose.positionBaseMm, [500, 0, 70]);
});

test('阶段 E：计划引用任务必须具有对象附着/释放证据才判 passed', () => {
  const state = { connected: true, simulated: true };
  const motion = { success: true, motionDone: true, commandId: 'm1' };
  const base = {
    mode: 'sim', state, commandId: 'verify', expectedCommandIds: { motion: 'm1', gripper: 'g1' }
  };
  const graspEvidence = { motionResult: motion, gripperResult: { success: true, gripper: 'close', commandId: 'g1', attachedObjectId: 'obj-1' } };
  const passed = verifyMotion({ ...base, stage: 'grasp_verify', commandResult: motion, evidence: graspEvidence, expectedObject: 'obj-1' });
  assert.equal(passed.verificationStatus, 'passed');
  assert.ok(passed.evidence.some(item => item.kind === 'object_attach' && item.status === 'passed' && item.attachedObjectId === 'obj-1'));

  const wrong = verifyMotion({
    ...base, stage: 'grasp_verify', commandResult: motion,
    evidence: { ...graspEvidence, gripperResult: { ...graspEvidence.gripperResult, attachedObjectId: 'obj-2' } },
    expectedObject: 'obj-1'
  });
  assert.equal(wrong.verificationStatus, 'unverified');
  assert.equal(wrong.reason, 'object_attachment_not_confirmed');

  const placeEvidence = (gripperResult, motionResult) => ({
    motionResult, gripperResult
  });
  const released = verifyMotion({
    ...base, stage: 'place_verify', commandResult: { success: true, motionDone: true, commandId: 'p1' },
    expectedCommandIds: { motion: 'p1', gripper: 'g2' },
    evidence: placeEvidence(
      { success: true, gripper: 'open', commandId: 'g2', releasedObjectId: 'obj-1', withinPlacementZone: true, placementDistanceMm: 1.2 },
      { success: true, motionDone: true, commandId: 'p1' }
    ),
    expectedObject: 'obj-1'
  });
  assert.equal(released.verificationStatus, 'passed');
  assert.ok(released.evidence.some(item => item.kind === 'object_release'
    && item.releasedObjectId === 'obj-1' && item.withinPlacementZone === true));

  const notReleased = verifyMotion({
    ...base, stage: 'place_verify', commandResult: { success: true, motionDone: true, commandId: 'p1' },
    expectedCommandIds: { motion: 'p1', gripper: 'g2' },
    evidence: placeEvidence(
      { success: true, gripper: 'open', commandId: 'g2', releasedObjectId: null },
      { success: true, motionDone: true, commandId: 'p1' }
    ),
    expectedObject: 'obj-1'
  });
  assert.equal(notReleased.verificationStatus, 'unverified');
  assert.equal(notReleased.reason, 'object_release_not_confirmed');

  // 释放 ID 匹配但落点不在放置区 → 仍不得判 passed。
  const outsideZone = verifyMotion({
    ...base, stage: 'place_verify', commandResult: { success: true, motionDone: true, commandId: 'p1' },
    expectedCommandIds: { motion: 'p1', gripper: 'g2' },
    evidence: placeEvidence(
      { success: true, gripper: 'open', commandId: 'g2', releasedObjectId: 'obj-1', withinPlacementZone: false, placementDistanceMm: 80 },
      { success: true, motionDone: true, commandId: 'p1' }
    ),
    expectedObject: 'obj-1'
  });
  assert.equal(outsideZone.verificationStatus, 'unverified');
  assert.equal(outsideZone.reason, 'object_not_in_placement_zone');

  // 旧 P0.3 任务（无 expectedObject）保持原行为。
  const legacy = verifyMotion({ ...base, stage: 'grasp_verify', commandResult: motion, evidence: graspEvidence });
  assert.equal(legacy.verificationStatus, 'passed');
});

test('阶段 E：dryRun 无执行证据时校验步骤与任务不得标成功', async () => {
  const created = await taskModel.createTask({
    name: 'dry-run-no-evidence', type: 'grasp', operator: 'test',
    payload: {
      executionMode: 'sim', dryRun: true, simulate: true,
      graspPose: { positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } }
    }
  });
  const engine = new TaskEngine();
  const task = await taskModel.getTaskById(created.id);
  await engine.runTask(task, 'sim');
  const after = await taskModel.getTaskById(created.id);
  assert.equal(after.status, 'failed');
  assert.equal(after.error_code, 'TASK_GRASP_UNVERIFIED');
  const graspVerify = after.steps.find(step => step.step_type === 'grasp_verify');
  assert.equal(graspVerify.status, 'failed');
  const result = JSON.parse(graspVerify.result_data);
  assert.equal(result.verification.verificationStatus, 'unverified');
  assert.equal(result.verification.reason, 'dryRun_no_evidence');
});

test('阶段 E：暂停后继续恢复已完成步骤的命令号与校验证据', async () => {
  robotService.lastState = { connected: true, simulated: true, estop: false };
  robotService.lastStateSampleAt = new Date().toISOString();
  robotService.lastStateAt = Date.now();
  try {
    const created = await taskModel.createTask({
      name: 'pause-resume-evidence', type: 'grasp', operator: 'test',
      payload: {
        executionMode: 'sim', simulate: true,
        graspPose: { positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } }
      }
    });
    let pauseInjected = false;
    const verifyEngine = new TaskEngine();
    const impl = async (def, payload, context) => {
      if (def.type === 'plan') return def.result;
      if (def.type === 'grasp_verify' || def.type === 'place_verify') {
        return verifyEngine.executeStep(def, payload, context);
      }
      if (def.type === 'close') {
        if (!pauseInjected) {
          pauseInjected = true;
          await taskModel.updateTaskFields(created.id, { paused: 1 });
        }
        return { success: true, gripper: 'close', position: 50 };
      }
      if (def.type === 'open') return { success: true, gripper: 'open', position: 0 };
      return { success: true, motionDone: true };
    };
    const first = new TaskEngine({ executeStep: impl });
    await first.runTask(await taskModel.getTaskById(created.id), 'sim');
    const paused = await taskModel.getTaskById(created.id);
    assert.equal(paused.status, 'paused');
    const closeStep = paused.steps.find(step => step.step_type === 'close');
    const closeResult = JSON.parse(closeStep.result_data);
    assert.equal(closeStep.status, 'completed');
    assert.ok(closeResult.commandId, '闭合步骤命令号已落库');

    await taskModel.updateTaskFields(created.id, { status: 'queued', paused: 0, resume_pending: 1 });
    const second = new TaskEngine({ executeStep: impl });
    await second.runTask(await taskModel.getTaskById(created.id), 'sim');
    const completed = await taskModel.getTaskById(created.id);
    assert.equal(completed.status, 'completed');
    const graspVerify = completed.steps.find(step => step.step_type === 'grasp_verify');
    assert.equal(graspVerify.status, 'completed');
    const verifyResult = JSON.parse(graspVerify.result_data);
    assert.equal(verifyResult.verificationStatus, 'passed');
    const gripperEvidence = verifyResult.evidence.find(item => item.kind === 'gripper');
    assert.equal(gripperEvidence.commandId, closeResult.commandId,
      '恢复后的校验证据必须引用暂停前已落库的闭合命令号');
  } finally {
    robotService.lastState = null;
    robotService.lastStateAt = 0;
  }
});

test('阶段 E：合规跳过记录 skipped，且下游步骤可继续', async () => {
  runsDb = createDatabase(path.join(root, 'runs.db'));
  const model = createAlgorithmRunModel(runsDb);
  const started = await model.start('1', 'tester', {
    requestId: 'req-skip-1', mode: '单视角计划验证', model: 'yolo26', source: 'monitor',
    parameters: { steps: { '姿态估计': { skip: true } } }, executionMode: 'validation', orchestrated: true
  });
  const skipped = await model.skipStage(started.id, '1', 'pose', 'RECIPE_SKIPPED: 配方显式跳过可选节点');
  assert.equal(skipped.status, 'skipped');
  const detail = await model.detail(started.id);
  const poseStep = detail.steps.find(step => step.stage === 'pose');
  assert.equal(poseStep.status, 'skipped');
  assert.equal(poseStep.error_code, 'RECIPE_SKIPPED');
  // 下游 beginStep 接受 skipped 作为已完成前置。
  const begun = await model.beginStep(started.id, '1', 'grasp_plan', 'req-skip-step-2', false);
  assert.ok(begun.stepId);
  assert.equal(detail.status, 'running');
});
