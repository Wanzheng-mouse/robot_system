// v0.3 算子流：版本化存储与运行快照测试（依赖 sqlite3，需在可加载原生模块的环境运行）。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import sqlite3 from 'sqlite3';

import { createAlgorithmRunModel } from '../db/algorithmRunModel.js';
import { createOperatorFlowModel } from '../db/operatorFlowModel.js';
import { compileGraph } from '../services/flowCompiler.js';
import { executePlan } from '../services/pipelineEngine.js';

const edge = (id, from, fromHandle, to, toHandle) => ({
  edgeId: id, type: 'flow', from: { nodeId: from, handle: fromHandle }, to: { nodeId: to, handle: toHandle }
});
const node = (nodeId, op, impl, params = {}) => ({ nodeId, op, impl, params });

const chainGraph = () => ({
  contract: 'operator-graph/v0',
  modes: ['validation'],
  nodes: [
    node('n1', 'detect', 'yolo'),
    node('n2', 'select', 'auto'),
    node('n3', 'segment', 'sam'),
    node('n4', 'grasp_plan', 'cand')
  ],
  edges: [
    edge('e1', 'n1', 'boxes', 'n2', 'boxes'),
    edge('e2', 'n2', 'target', 'n3', 'target'),
    edge('e3', 'n3', 'mask', 'n4', 'mask')
  ]
});

test('存储：保存即新版本，列表取最新，编译结果落库，归档不删除', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const model = createOperatorFlowModel(db, () => 1_800_000_000_000);
  const compiled = compileGraph(chainGraph());
  const first = await model.save('u1', {
    name: '混装料抓取 A', graph: chainGraph(),
    recipe: compiled.recipe, report: compiled.report, recipeValid: compiled.valid
  });
  assert.equal(first.version, 1);
  assert.equal(first.recipeValid, true);
  const second = await model.save('u1', {
    name: '混装料抓取 A', graph: chainGraph(),
    recipe: compiled.recipe, report: compiled.report, recipeValid: compiled.valid
  });
  assert.equal(second.version, 2);
  const list = await model.list('u1');
  assert.equal(list.length, 1);
  assert.equal(list[0].version, 2);
  const detail = await model.getOwned(first.id, 'u1');
  assert.equal(detail.recipe.steps.length, 4);
  assert.equal(detail.report.valid, true);
  await model.archive(first.id, 'u1');
  await assert.rejects(() => model.getOwned(first.id, 'u2'), /不存在/);
  const versions = await model.versions('u1', '混装料抓取 A');
  assert.equal(versions[0].version, 2);
});

test('运行快照：flow run 固化 plan/recipe，末步 skipped 正常终结', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const repo = createAlgorithmRunModel(db, () => 1_800_000_000_000);
  const compiled = compileGraph(chainGraph());
  const started = await repo.start('u1', 'u1', {
    requestId: randomUUID(), mode: '算子流', model: 'yolo26', source: 'monitor',
    parameters: { steps: {} }, executionMode: 'validation', orchestrated: true,
    flowId: 'fl-test', flowVersion: 3, recipe: compiled.recipe,
    planStages: compiled.recipe.steps.map(step => step.stage)
  });
  const detail = await repo.detail(started.id);
  assert.deepEqual(detail.plan, ['detect', 'select', 'segment', 'grasp_plan']);
  assert.equal(detail.flowId, 'fl-test');
  assert.equal(detail.flowVersion, 3);
  assert.equal(detail.recipe.steps.length, 4);
  for (const stage of detail.plan) {
    const row = await repo.detail(started.id);
    if (row.status !== 'running') break;
    await repo.skipStage(started.id, 'u1', stage, 'optional-input-missing');
  }
  const final = await repo.detail(started.id);
  assert.equal(final.status, 'succeeded');
  assert.deepEqual(final.steps.map(step => step.status), ['skipped', 'skipped', 'skipped', 'skipped']);
});

test('执行引擎：joins 前置未就绪时按 fail-closed 失败阻断', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const repo = createAlgorithmRunModel(db, () => 1_800_000_000_000);
  const brokenRecipe = {
    recipeContract: 'execution-recipe/v0',
    steps: [
      { stepId: 's1', stage: 'detect', impl: 'yolo', params: {}, skipIf: null, joins: ['s_missing'] }
    ]
  };
  const started = await repo.start('u1', 'u1', {
    requestId: randomUUID(), mode: '算子流', model: 'yolo26', source: 'monitor',
    parameters: { steps: {} }, executionMode: 'validation', orchestrated: true,
    flowId: 'fl-join-test', flowVersion: 1, recipe: brokenRecipe, planStages: ['detect']
  });
  const result = await executePlan({
    algorithmRuns: repo,
    tracedStep: () => async () => {},
    runId: started.id,
    owner: 'u1',
    user: { id: 'u1', username: 'u1' }
  });
  assert.equal(result.status, 'failed');
  assert.match(result.reason, /前置汇聚依赖未就绪/);
});

test('发布管理：仅有效算子流可发布，新版发布自动取代旧版，归档自动下线', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const model = createOperatorFlowModel(db, () => 1_800_000_000_000);
  const compiled = compileGraph(chainGraph());
  const invalid = await model.save('u1', {
    name: '无效流', graph: { nodes: [], edges: [] }, recipe: null, report: { valid: false, errors: [], warnings: [] }, recipeValid: false
  });
  await assert.rejects(() => model.publish(invalid.id, 'u1'), /尚未通过编译校验/);

  const v1 = await model.save('u1', {
    name: '混装产线 A', graph: chainGraph(), recipe: compiled.recipe, report: compiled.report, recipeValid: true
  });
  const pub1 = await model.publish(v1.id, 'u1');
  assert.equal(pub1.published, true);
  assert.equal((await model.listPublished()).length, 1);

  const v2 = await model.save('u1', {
    name: '混装产线 A', graph: chainGraph(), recipe: compiled.recipe, report: compiled.report, recipeValid: true
  });
  const pub2 = await model.publish(v2.id, 'u1');
  assert.equal(pub2.published, true);
  assert.equal((await model.get(v1.id)).published, false);
  assert.deepEqual((await model.listPublished()).map(item => item.id), [v2.id]);

  await model.archive(v2.id, 'u1');
  assert.equal((await model.listPublished()).length, 0);
});

test('链式单算子测试：prepareFlowTestStep 仅限 flow-test，支持接力续测与重测清理下游', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const repo = createAlgorithmRunModel(db, () => 1_800_000_000_000);

  const prodRun = await repo.start('u1', 'u1', {
    requestId: randomUUID(), mode: '算子流', model: 'yolo26', source: 'monitor',
    parameters: { steps: {} }, executionMode: 'validation', orchestrated: true,
    flowId: 'fl-1', flowVersion: 1, planStages: ['detect', 'select']
  });
  await assert.rejects(() => repo.prepareFlowTestStep(prodRun.id, 'u1', 'select', {}), /仅允许在算子测试会话中接力执行/);

  const testRun = await repo.start('u1', 'u1', {
    requestId: randomUUID(), mode: '算子流', model: 'yolo26', source: 'flow-test',
    parameters: { steps: { 目标检测: { conf: 0.25 } } }, executionMode: 'validation', orchestrated: false,
    flowId: 'fl-1', flowVersion: 1, planStages: ['detect', 'select', 'segment']
  });
  const s1 = await repo.beginStep(testRun.id, 'u1', 'detect', randomUUID());
  await repo.finishStep(testRun.id, s1.stepId, { ok: true, output: [{ coords: [1, 1, 10, 10], confidence: 0.9 }] });
  const s2 = await repo.beginStep(testRun.id, 'u1', 'select', randomUUID());
  await repo.finishStep(testRun.id, s2.stepId, { ok: true, output: { coords: [1, 1, 10, 10] } });

  // 重测 select：清理已有 select（及下游）并合并新参数，保留 detect 产出
  await repo.prepareFlowTestStep(testRun.id, 'u1', 'select', {
    parametersPatch: { steps: { 目标选择: { strategy: 'largest' } } }
  });
  const afterReset = await repo.detail(testRun.id);
  assert.deepEqual(afterReset.steps.map(s => s.stage), ['detect']);
  assert.equal(afterReset.parameters.steps['目标选择'].strategy, 'largest');
  assert.equal(afterReset.parameters.steps['目标检测'].conf, 0.25);

  const s2Retry = await repo.beginStep(testRun.id, 'u1', 'select', randomUUID());
  assert.equal(s2Retry.input.length, 1);
});
