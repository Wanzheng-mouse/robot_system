import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sqlite3 from 'sqlite3';

import {
  STAGES, STAGE_LABELS, RUN_PLANS, STAGE_STATUSES, stageIds, referencedStageIds,
  capabilities, registerStageHandler
} from '../services/stageRegistry.js';
import {
  normalizeExecutionMode, assertMotionAllowed, ExecutionModeError,
  beginRunMode, endRunMode, activeRunMode, activeRunModes
} from '../services/executionMode.js';
import { executePlan } from '../services/pipelineEngine.js';
import { startRunOnce, activeOrchestrations } from '../services/runOrchestrator.js';
import { createAlgorithmRunModel } from '../db/algorithmRunModel.js';
import { resolveWeightPaths, resolveRuntimeWeight, resolveWeightForStage } from '../services/weightPaths.js';
import { validateStartupConfig } from '../services/startupConfig.js';

const frontendSource = new URL('../../src/hooks/algorithmRuns.ts', import.meta.url);

test('P0.1 Registry 是节点定义唯一来源，RUN_PLANS 与前端标签保持一致', async () => {
  assert.deepEqual(stageIds(), [
    'detect', 'select', 'segment', 'pose', 'ik', 'view_align', 'view_match',
    'path_plan', 'grasp_plan', 'pose_refine', 'grasp', 'place'
  ]);
  assert.deepEqual(referencedStageIds(), [
    'detect', 'select', 'segment', 'grasp_plan', 'pose', 'ik', 'path_plan',
    'view_align', 'view_match', 'pose_refine'
  ]);
  assert.deepEqual(Object.keys(STAGE_LABELS), stageIds());
  for (const [mode, plan] of Object.entries(RUN_PLANS)) {
    for (const stage of plan) assert.ok(Object.hasOwn(STAGES, stage), `${mode} 引用了未注册节点 ${stage}`);
  }
  const source = await readFile(frontendSource, 'utf8');
  const lines = source.split('\n');
  const start = lines.findIndex(row => row.startsWith('export const STAGE_LABELS'));
  const block = lines.slice(start, start + 16).join('\n');
  for (const stage of stageIds()) assert.ok(block.includes(`${stage}:`), `前端缺少节点 ${stage}`);
  assert.equal(capabilities().contractVersion, 1);
  assert.ok(STAGE_STATUSES.includes('unknown') && STAGE_STATUSES.includes('blocked'));
});

test('P0.1 执行模式门禁：real 锁定、validation 禁运动、旧入口不回归', () => {
  assert.equal(normalizeExecutionMode(), 'validation');
  assert.equal(normalizeExecutionMode('sim'), 'sim');
  assert.throws(() => normalizeExecutionMode('real'), ExecutionModeError);
  assert.throws(() => normalizeExecutionMode('bogus'), ExecutionModeError);
  assert.throws(() => assertMotionAllowed('move_tcp', { executionMode: 'validation' }), /算法验证模式禁止/);
  assert.throws(() => assertMotionAllowed('grasp', { executionMode: 'sim', simulated: false }), /仿真模式未激活/);
  assert.doesNotThrow(() => assertMotionAllowed('move_tcp', { executionMode: 'sim', simulated: true }));
  assert.doesNotThrow(() => assertMotionAllowed('jog'));
  beginRunMode('active-run', 'validation');
  assert.equal(activeRunMode(), 'validation');
  assert.throws(() => assertMotionAllowed('grasp', { executionMode: activeRunMode() }), /算法验证模式禁止/);
  beginRunMode('other-run', 'sim');
  endRunMode('other-run');
  // 另一个 run 结束不能清掉仍在运行的 validation run。
  assert.throws(() => assertMotionAllowed('grasp'), /算法验证模式禁止/);
  endRunMode('active-run');
  assert.equal(activeRunMode(), undefined);
  assert.doesNotThrow(() => assertMotionAllowed('jog'));
  beginRunMode('manual-continue', 'validation');
  assert.throws(() => assertMotionAllowed('move_tcp'), /算法验证模式禁止/);
  endRunMode('manual-continue');
});

test('P0.1 并发门禁检查全部活动 run，重复登记用引用计数保护', () => {
  beginRunMode('sim-run', 'sim');
  beginRunMode('validation-run', 'validation');
  try {
    assert.deepEqual([...activeRunModes()].sort(), ['sim', 'validation']);
    assert.throws(
      () => assertMotionAllowed('grasp', { executionModes: activeRunModes(), simulated: true }),
      /算法验证模式禁止/
    );
    beginRunMode('validation-run', 'validation');
    endRunMode('validation-run');
    assert.deepEqual([...activeRunModes()].sort(), ['sim', 'validation']);
  } finally {
    endRunMode('validation-run');
    endRunMode('sim-run');
  }
  assert.deepEqual(activeRunModes(), []);
});

test('P0.1 同一 run 的重复编排不会并发启动，模式取数据库值', async () => {
  registerStageHandler('detect', () => {});
  const detail = {
    id: 'dedupe-run', status: 'running', execution_mode: 'sim', model: 'yolo26',
    plan: ['detect'], steps: []
  };
  const fixture = harness(detail);
  const first = startRunOnce({
    algorithmRuns: fixture.runs, tracedStep: fixture.tracedStep, runId: detail.id,
    persistedMode: 'sim', owner: '1', user: { id: 1, username: 'tester' }
  });
  assert.equal(first.started, true);
  assert.deepEqual(activeOrchestrations(), ['dedupe-run']);
  assert.ok(activeRunModes().includes('sim'));
  const second = startRunOnce({
    algorithmRuns: fixture.runs, tracedStep: fixture.tracedStep, runId: detail.id,
    persistedMode: 'validation', owner: '1', user: { id: 1, username: 'tester' }
  });
  assert.equal(second.started, false);
  assert.ok(!activeRunModes().includes('validation'));
  await first.task;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(activeOrchestrations(), []);
  assert.deepEqual(activeRunModes(), []);
  assert.deepEqual(fixture.calls.map(call => call.stage), ['detect']);
});

const harness = (detail) => {
  const calls = [];
  const transitions = [];
  const runs = {
    detail: async () => ({ ...detail, steps: [...detail.steps] }),
    transition: async (_id, _owner, status, reason, stage) => {
      transitions.push({ status, reason, stage });
      detail.status = status;
      return { status };
    }
  };
  const tracedStep = (stage, handler) => async (req, res) => {
    calls.push({ stage, handler, body: req.body });
    res.status(200).json({ success: true });
  };
  return { calls, transitions, runs, tracedStep };
};

test('P0.1 编排按 Run Plan 顺序执行，已完成节点跳过', async () => {
  for (const stage of stageIds()) registerStageHandler(stage, () => {});
  const detail = {
    id: 'run-1', status: 'running', execution_mode: 'validation', model: 'yolo26',
    plan: ['detect', 'select', 'segment'], steps: [
      { stage: 'detect', status: 'succeeded' }
    ]
  };
  const fixture = harness(detail);
  const result = await executePlan({
    algorithmRuns: fixture.runs, tracedStep: fixture.tracedStep, runId: detail.id,
    owner: '1', user: { id: 1, username: 'tester' }, model: 'yolo26'
  });
  assert.deepEqual(fixture.calls.map(call => call.stage), ['select', 'segment']);
  assert.equal(result.status, 'running');
});

test('P0.1 人工选择模式由后端切换到等待状态，不在前端逐段编排', async () => {
  const detail = {
    id: 'run-2', status: 'running', execution_mode: 'validation', model: 'yolo26',
    plan: ['detect', 'select', 'segment'], steps: [{ stage: 'detect', status: 'succeeded' }]
  };
  const fixture = harness(detail);
  await executePlan({
    algorithmRuns: fixture.runs, tracedStep: fixture.tracedStep, runId: detail.id,
    owner: '1', user: { id: 1, username: 'tester' }, model: 'yolo26', selectionMode: 'manual'
  });
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.transitions[0].status, 'awaiting_selection');
});

test('P0.1 real 模式 run 在编排入口被拒绝，不会下发任何 stage', async () => {
  const detail = {
    id: 'run-3', status: 'running', execution_mode: 'real', model: 'yolo26',
    plan: ['detect'], steps: []
  };
  const fixture = harness(detail);
  await executePlan({
    algorithmRuns: fixture.runs, tracedStep: fixture.tracedStep, runId: detail.id,
    owner: '1', user: { id: 1, username: 'tester' }, model: 'yolo26'
  });
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.transitions[0].status, 'failed');
});

test('P0.1 启动检查与推理路由使用同一权重路径，环境变量优先于数据库路径', async () => {
  const env = { IPRIS_WEIGHT_YOLO: 'D:/weights/yolo.pt', IPRIS_WEIGHT_SAM: 'D:/weights/sam.pt' };
  const paths = resolveWeightPaths(env);
  assert.equal(paths.YOLO, 'D:/weights/yolo.pt');
  assert.equal(paths.SAM, 'D:/weights/sam.pt');
  const previous = process.env.IPRIS_WEIGHT_YOLO;
  try {
    process.env.IPRIS_WEIGHT_YOLO = 'D:/weights/yolo.pt';
    assert.equal(resolveRuntimeWeight({ envKey: 'IPRIS_WEIGHT_YOLO', databasePath: 'D:/db.pt', fallbackPath: paths.YOLO }), 'D:/weights/yolo.pt');
    delete process.env.IPRIS_WEIGHT_YOLO;
    assert.equal(resolveRuntimeWeight({ envKey: 'IPRIS_WEIGHT_YOLO', databasePath: 'D:/db.pt', fallbackPath: paths.YOLO }), 'D:/db.pt');
  } finally {
    if (previous !== undefined) process.env.IPRIS_WEIGHT_YOLO = previous;
  }
  const report = validateStartupConfig({ ...env, IPRIS_EXECUTION_MODE: 'validation' });
  assert.equal(report.weights.YOLO, paths.YOLO);
  assert.equal(report.weights.SAM, paths.SAM);

  let databaseReads = 0;
  process.env.IPRIS_WEIGHT_YOLO = 'D:/weights/yolo.pt';
  try {
    const resolved = await resolveWeightForStage({
      envKey: 'IPRIS_WEIGHT_YOLO',
      fallbackPath: 'D:/fallback.pt',
      lookup: async () => { databaseReads++; return { error: '数据库模型校验失败' }; }
    });
    assert.equal(resolved.path, 'D:/weights/yolo.pt');
    assert.equal(databaseReads, 0);
  } finally {
    if (previous === undefined) delete process.env.IPRIS_WEIGHT_YOLO;
    else process.env.IPRIS_WEIGHT_YOLO = previous;
  }
});

test('P0.1 真实 SQLite：run 模式固化、blocked 步骤不伪装成功、旧记录可读', async () => {
  const db = new sqlite3.Database(':memory:');
  let clock = 1_000_000;
  const model = createAlgorithmRunModel(db, () => clock++);
  await model.init();
  const started = await model.start('owner-1', 'tester', {
    requestId: '11111111-1111-4111-8111-111111111111', mode: '目标分割', model: 'yolo26',
    source: 'monitor', parameters: { steps: {} }, executionMode: 'sim', orchestrated: true
  });
  const detail = await model.detail(started.id);
  assert.equal(detail.execution_mode, 'sim');
  assert.equal(detail.owner, 'owner-1');
  assert.deepEqual(detail.plan, ['detect', 'select', 'segment']);

  const step = await model.beginStep(started.id, 'owner-1', 'detect', '22222222-2222-4222-8222-222222222222', false);
  await model.finishStep(started.id, step.stepId, { ok: false, status: 'blocked', error: '无效深度' });
  const blocked = await model.detail(started.id);
  assert.equal(blocked.steps[0].status, 'blocked');
  assert.equal(blocked.status, 'failed');
  assert.equal(blocked.issue_stage, 'detect');

  const failedRun = await model.start('owner-1', 'tester', {
    requestId: '33333333-3333-4333-8333-333333333333', mode: '目标检测', model: 'yolo26',
    source: 'monitor', parameters: { steps: {} }, executionMode: 'validation', orchestrated: true
  });
  const failedStep = await model.beginStep(failedRun.id, 'owner-1', 'detect', '44444444-4444-4444-8444-444444444444', false);
  await model.finishStep(failedRun.id, failedStep.stepId, { ok: false, error: '检测接口失败' });
  const failed = await model.detail(failedRun.id);
  assert.equal(failed.steps[0].status, 'failed');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.issue_stage, 'detect');

  const legacyRun = await model.start('owner-1', 'tester', {
    requestId: '55555555-5555-4555-8555-555555555555', mode: '目标检测', model: 'yolo26',
    source: 'monitor', parameters: { steps: {} }
  });
  const firstAttempt = await model.beginStep(legacyRun.id, 'owner-1', 'detect', '66666666-6666-4666-8666-666666666666', false);
  await model.finishStep(legacyRun.id, firstAttempt.stepId, { ok: false, error: '旧接口首次失败' });
  assert.equal((await model.detail(legacyRun.id)).status, 'running');
  const retry = await model.beginStep(legacyRun.id, 'owner-1', 'detect', '77777777-7777-4777-8777-777777777777', false);
  await model.finishStep(legacyRun.id, retry.stepId, { ok: true });
  const legacy = await model.detail(legacyRun.id);
  assert.equal(legacy.status, 'succeeded');
  assert.deepEqual(legacy.steps.map(step => step.attempt), [1, 2]);

  const page = await model.list({ limit: 25 });
  assert.equal(page.rows.length, 3);
  assert.ok(page.rows.some(row => row.execution_mode === 'sim'));
  await new Promise(resolve => db.close(resolve));
});
