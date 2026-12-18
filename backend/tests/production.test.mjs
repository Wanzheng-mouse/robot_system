import test from 'node:test';
import assert from 'node:assert/strict';
import sqlite3 from 'sqlite3';
import express from 'express';
import { createProductionModel } from '../db/productionModel.js';
import { productionRoutes } from '../routes/productionRoutes.js';
import { stageCandidates } from '../db/algorithmRunModel.js';

const part = {
  code: 'wp-01', name: '螺母',
  spec: { images: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='], category: '紧固件', dimensions: [20, 20, 10], label: 'nut', graspToleranceMm: 4 }
};
test('示意图数量、格式、去重和跨版本引用', async t => {
  const { catalog, first } = await setup(t);
  const [id] = first.spec.images;
  assert.equal((await catalog.image(id)).subarray(1,4).toString(), 'PNG');
  for (const images of [[], Array(6).fill(id), [id,id], ['bad'], ['data:image/png;base64,AAAA'], ['0'.repeat(64)]]) {
    await assert.rejects(catalog.save('workpieces',{ ...revise(first), spec:{ ...first.spec, images } },'admin'));
  }
  const next = await catalog.save('workpieces',revise(first),'admin');
  assert.deepEqual(next.spec.images, [id]);
});

test('训练类别入库不虚构尺寸，禁止重复导入和不完整发布，补齐参数后保留来源', async t => {
  const { catalog } = await setup(t);
  const source = { label:'mushroom', classId:0, modelIds:[20,21], sessionIds:[37,38] };
  const input = { ...part, code:'MUSH', spec:{ ...part.spec, label:source.label } };
  const draft = await catalog.save('workpieces', input, 'import', source);
  assert.deepEqual(draft.spec.dimensions, []);
  assert.equal(draft.spec.graspToleranceMm, null);
  await assert.rejects(catalog.transition(draft.id,'publish','admin'), /尺寸/);
  await assert.rejects(catalog.save('workpieces',{...input,code:'MUSH2'},'import',source), /已入库/);
  const next = await catalog.save('workpieces',{...revise(draft),spec:input.spec},'admin');
  assert.deepEqual((await catalog.transition(next.id,'publish','admin')).spec.trainingSource,source);
});

const rule = partId => ({ partId, destination: 'B', position: [440, 130, 60], placeToleranceMm: 5 });
const recipe = (...ids) => ({
  code: 'SORT', name: '混装分拣',
  spec: { source: 'A', mode: '单视角计划验证', timeoutSec: 135, rules: ids.map(rule) }
});
const revise = row => ({ ...row, baseId: row.id, baseStatus: row.status });
async function setup(t, getFlow) {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise(resolve => db.close(resolve)));
  const catalog = createProductionModel(db, getFlow);
  await catalog.ready;
  const publish = async (kind, input) => {
    const draft = await catalog.save(kind, input, 'designer');
    return catalog.transition(draft.id, 'publish', 'publisher');
  };
  const first = await publish('workpieces', part);
  return { catalog, publish, first };
}

test('绑定已发布视觉流版本，选点同时按类别和置信度过滤', async t => {
  const flow = { id:'v', version:3, name:'检测选点', published:true, recipeValid:true,
    recipe:{ steps:[{stage:'detect'},{stage:'select'}] } };
  const { first, catalog } = await setup(t, async id => id === flow.id ? flow : null);
  const input = recipe(first.id);
  input.spec.visualFlow = {id:'v', version:3};
  const draft = await catalog.save('recipes', input, 'designer');
  flow.version++;
  await assert.rejects(catalog.transition(draft.id,'publish','publisher'), /视觉算子流/);
  flow.version--;
  await catalog.transition(draft.id,'publish','publisher');
  const { production } = await catalog.resolveRule(draft.id, first.id);
  const items = [{label:'nut', confidence:0.2}, {label:'bolt', confidence:0.99}, {label:'NUT', confidence:0.8}];
  const steps = {'目标选择':{min_confidence:0.5}};
  assert.deepEqual(stageCandidates(items, { production, steps }), [items[2]]);
  assert.deepEqual(stageCandidates(items, { steps }), items.slice(1));
  assert.deepEqual(stageCandidates([{label:'unknown'}], { production }), []);
});

test('工件版本互斥、大小写唯一、旧草稿和过期客户端不可覆盖', async t => {
  const { catalog, first } = await setup(t);
  await assert.rejects(catalog.save('workpieces', { ...part, code: 'WP-01' }, 'a'), /编码已存在/);
  await assert.rejects(catalog.save('workpieces', { ...revise(first), spec: { ...part.spec, dimensions: [1,-2,3] } }, 'a'), /尺寸/);
  const edits = await Promise.allSettled(['a','b'].map(actor => catalog.save('workpieces', revise(first), actor)));
  assert.equal(edits.filter(r => r.status === 'fulfilled').length, 1);
  const draft = edits.find(r => r.status === 'fulfilled').value;
  const next = await catalog.save('workpieces', revise(draft), 'a');
  await assert.rejects(catalog.transition(draft.id, 'publish', 'a'), /最新草稿/);
  assert.equal((await catalog.list()).find(r => r.status === 'published').id, first.id);
  await catalog.transition(next.id, 'publish', 'a');
  await assert.rejects(catalog.save('workpieces', revise(next), 'a'), /状态已变化/);
  assert.deepEqual((await catalog.list()).map(r => r.status), ['published', 'superseded', 'superseded']);
});

test('多工件配方固定旧版本、禁止标签冲突和引用中归档、发布前复检', async t => {
  const { catalog, first, publish } = await setup(t);
  const second = await publish('workpieces', { ...part, code: 'WP02', name: '螺钉', spec: { ...part.spec, label: 'screw' } });
  const duplicate = await publish('workpieces', { ...part, code: 'WP03' });
  await assert.rejects(catalog.save('recipes', recipe(first.id, duplicate.id), 'a'), /重复/);
  await assert.rejects(catalog.save('recipes', recipe(99), 'a'), /重新选择/);
  const active = await publish('recipes', recipe(first.id, second.id));
  const draft = await catalog.save('recipes', revise(active), 'a');
  const newer = await publish('workpieces', { ...revise(first), name: '螺母新版' });
  assert.equal((await catalog.resolveRule(active.id, first.id)).part.name, '螺母');
  await assert.rejects(catalog.transition(draft.id, 'publish', 'a'), /重新选择/);
  await assert.rejects(catalog.transition(newer.id, 'archive', 'a'), /SORT/);
  await catalog.transition(active.id, 'archive', 'a');
  await assert.rejects(catalog.resolveRule(active.id, first.id), /失效/);
  assert.equal((await catalog.transition(newer.id, 'archive', 'a')).status, 'archived');
});

test('配方接口按会话鉴权，任务仅接受人工核对过的有效计划和服务端快照', async t => {
  const { catalog, first, publish } = await setup(t);
  const active = await publish('recipes', recipe(first.id));
  const trajectory = {
    hash: 'hash', targetVersion: 'v1', sceneId: 'scene', sceneVersion: '1', sceneHash: 's',
    robotModelId: 'model', robotModelVersion: '1', robotModelHash: 'm'
  };
  const detail = {
    id: 'run', mode: active.spec.mode, execution_mode: 'validation', status: 'succeeded', ended_at: Date.now(),
    parameters: { scene: { id: 'scene', version: '1' } },
    steps: [
      { stage: 'grasp_plan', status: 'succeeded', output: { observation: { targetId: 'target' } } },
      { stage: 'path_plan', status: 'succeeded', output: {
        success: true, replay: true, trajectoryConsumable: true, trajectory, independentTarget: { version: 'v1' }
      } }
    ]
  };
  const tasks = [];
  const app = express();
  app.use(express.json(), (req, res, next) => { req.user = { role: req.headers.role, username: 'tester' }; next(); });
  app.use(productionRoutes({
    catalog, algorithmRuns: { detail: async () => detail, list: async () => ({ rows: [detail] }) },
    planning: { trajectoryHash: async () => 'hash', consumeTrajectory: async () => ({ usable: true }) },
    taskModel: { createTask: async task => ({ id: tasks.push(task) }) }
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, role, body) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: body ? 'POST' : 'GET', headers: { role, 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const path = '/recipes/' + active.id + '/tasks';
  const body = { partId: first.id, confirmed: true, objectId: 'target', runId: 'run' };
  assert.equal((await call('/', 'operator')).status, 200);
  assert.equal((await call('/workpieces/drafts', 'operator', { ...part, role: 'admin' })).status, 403);
  assert.equal((await call('/workpieces/drafts', 'engineer', { ...part, code: 'B' })).status, 200);
  assert.equal((await call(path, 'engineer', body)).status, 403);
  const plans = await (await call('/plans?mode=' + encodeURIComponent(detail.mode), 'admin')).json();
  assert.equal(plans.data[0].objectId, 'target');
  assert.equal((await call(path, 'admin', { ...body, executionMode: 'real' })).status, 400);
  assert.equal((await call(path, 'admin', { ...body, confirmed: false })).status, 400);
  assert.equal((await call(path, 'admin', { ...body, objectId: 'other' })).status, 422);
  assert.equal((await call(path, 'admin', body)).status, 409);
  detail.parameters.production = (await catalog.resolveRule(active.id, first.id)).production;
  assert.equal((await call(path, 'admin', body)).status, 409);
  trajectory.sceneId = detail.parameters.scene.id = active.spec.scene;
  detail.ended_at -= 3600000;
  assert.equal((await call(path, 'admin', body)).status, 422);
  detail.ended_at = Date.now();
  assert.equal((await call(path, 'admin', body)).status, 200);
  assert.equal(tasks.length, 1);
  const task = tasks[0];
  assert.equal(task.payload.executionMode, 'sim');
  assert.equal(task.payload.recipeSnapshot.recipe.id, active.id);
  assert.equal(task.payload.graspToleranceMm, 4);
  assert.equal(task.payload.placeToleranceMm, 5);
  assert.equal(task.timeout_sec, 135);
  assert.deepEqual(task.payload.placePose.positionBaseMm, [440,130,60]);
  assert.equal(JSON.parse(task.plan_ref_json).objectRef, 'target');
  detail.steps[0].output.observation = { captureId: 'capture-1' };
  const fallback = await (await call('/plans?recipeId=' + active.id + '&mode=' + encodeURIComponent(detail.mode), 'admin')).json();
  assert.equal(fallback.data[0].hasTarget, false);
  assert.equal(fallback.data[0].captureId, 'capture-1');
  assert.equal((await call(path, 'admin', { ...body, objectId: fallback.data[0].objectId })).status, 200);
  assert.equal(tasks[1].object_ref, 'plan:run:v1');
  await catalog.transition(active.id, 'archive', 'tester');
  assert.equal((await call(path, 'admin', body)).status, 409);
  assert.equal(tasks.length, 2);
  assert.equal((await call(path,'operator',body)).status,403);
  const draft=await catalog.save('recipes',{...recipe(first.id),code:'GRANT'},'admin');
  const granted=await call('/versions/'+draft.id+'/publish','admin',{allowOperator:true});
  assert.equal(granted.status,200);
  detail.parameters.production=(await catalog.resolveRule(draft.id,first.id)).production;
  const delegated='/recipes/'+draft.id+'/tasks';
  assert.equal((await call(delegated,'operator',{...body,objectId:fallback.data[0].objectId})).status,200);
  assert.equal(tasks[2].payload.executionMode,'sim');
  await catalog.transition(draft.id,'archive','admin');
  assert.equal((await call(delegated,'operator',body)).status,403);
});
