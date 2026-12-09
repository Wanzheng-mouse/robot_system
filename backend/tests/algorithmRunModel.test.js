import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import sqlite3 from 'sqlite3';
import { beijingDateRange, createAlgorithmRunModel, decodeEvidence } from '../db/algorithmRunModel.js';

const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
const fixture = (t, time = Date.parse('2026-12-05T01:00:00Z')) => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const repo = createAlgorithmRunModel(db, () => time);
  const start = (mode, owner = 'u1', requestId = randomUUID()) => repo.start(owner, owner, {
    requestId, mode, model: 'yolo26', source: 'monitor', parameters: { steps: {} }
  });
  const step = async (run, stage, outcome = { ok: true }, manual = false) => {
    const began = await repo.beginStep(run.id, 'u1', stage, randomUUID(), manual);
    await repo.finishStep(run.id, began.stepId, outcome);
    return began;
  };
  return { repo, start, step, setTime: value => { time = value; } };
};

test('same-day runs remain separate and only take the preceding output of their own run', async t => {
  const { repo, start, step } = fixture(t);
  const a = await start('全流程自动');
  const b = await start('目标检测');
  const c = await start('目标分割');
  await Promise.all([
    step(a, 'detect', { ok: true, captureId: 'frame-a', output: [{ label: 'A' }] }),
    step(b, 'detect', { ok: true, captureId: 'frame-b', output: [{ label: 'B' }] }),
    step(c, 'detect', { ok: true, captureId: 'frame-c', output: [{ label: 'C' }] })
  ]);
  const selected = await step(a, 'select', { ok: true, output: { coords: [1, 2, 3, 4] } });
  assert.equal(selected.captureId, 'frame-a');
  assert.deepEqual(selected.input, [{ label: 'A' }]);
  const segmented = await step(a, 'segment', { ok: true, image: jpeg });
  assert.deepEqual(segmented.input, { coords: [1, 2, 3, 4] });
  await step(c, 'select', { ok: false, error: '测试失败' });
  await repo.transition(c.id, 'u1', 'failed', '选择失败');

  assert.equal((await repo.detail(a.id)).status, 'succeeded');
  assert.deepEqual((await repo.detail(b.id)).steps.map(s => s.stage), ['detect']);
  assert.deepEqual((await repo.detail(c.id)).steps.map(s => s.status), ['succeeded', 'failed']);
  assert.equal((await repo.evidence(a.id, segmented.stepId)).mime, 'image/jpeg');
  assert.equal(await repo.evidence(b.id, segmented.stepId), undefined);
  const result = await repo.list({ from: '2026-12-05', to: '2026-12-05', limit: 50 });
  assert.equal(result.rows.length, 3);
  assert.ok(result.rows.every(row => !('steps' in row) && !('image' in row) && !('parameters' in row)));
});

test('stable pagination for runs started in the same millisecond and Beijing day boundary', async t => {
  const { repo, start, step, setTime } = fixture(t, Date.parse('2026-12-05T15:59:59.999Z'));
  const a = await start('目标检测');
  const b = await start('目标检测');
  setTime(Date.parse('2026-12-05T16:00:00Z'));
  await step(a, 'detect');
  const c = await start('目标检测');
  const first = await repo.list({ from: '2026-12-05', to: '2026-12-05', limit: 1 });
  const [time, id] = first.next.split(':');
  const second = await repo.list({ from: '2026-12-05', to: '2026-12-05', limit: 1, cursor: { time: +time, id } });
  assert.deepEqual(new Set([...first.rows, ...second.rows].map(row => row.id)), new Set([a.id, b.id]));
  assert.equal(second.next, null);
  assert.equal((await repo.list({ from: '2026-12-06', to: '2026-12-06', limit: 1 })).rows[0].id, c.id);
  assert.equal((await repo.detail(a.id)).ended_at, Date.parse('2026-12-05T16:00:00Z'));
  assert.throws(() => beijingDateRange('2026-02-30', undefined), { status: 400 });
  assert.throws(() => beijingDateRange('2026-12-06', '2026-12-05'), { status: 400 });
});

test('manual selection and retries preserve attempts, reject duplicate stage requests and enforce owner', async t => {
  const { repo, start, step } = fixture(t);
  const token = randomUUID();
  const a = await start('目标选择', 'u1', token);
  assert.equal((await start('目标选择', 'u1', token)).id, a.id);
  assert.notEqual((await start('目标选择', 'u2', token)).id, a.id);
  await assert.rejects(repo.beginStep(a.id, 'u2', 'detect', randomUUID(), false), { status: 404 });
  await assert.rejects(repo.beginStep(a.id, 'u1', 'select', randomUUID(), false), { status: 409 });
  const key = randomUUID();
  const initial = await repo.beginStep(a.id, 'u1', 'detect', key, false);
  await assert.rejects(repo.beginStep(a.id, 'u1', 'detect', key, false), { status: 409 });
  await repo.finishStep(a.id, initial.stepId, { ok: false, error: '第一次失败' });
  await step(a, 'detect');
  await repo.transition(a.id, 'u1', 'awaiting_selection');
  assert.equal((await repo.detail(a.id)).status, 'awaiting_selection');
  await assert.rejects(repo.beginStep(a.id, 'u1', 'select', randomUUID(), false), { status: 409 });
  await step(a, 'select', { ok: true }, true);
  const result = await repo.detail(a.id);
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.steps.map(s => s.attempt), [1, 2, 1]);
});

test('cancellation does not claim the current step stopped until it really returns; restart reconciles active rows', async t => {
  const { repo, start, step, setTime } = fixture(t);
  const a = await start('目标分割');
  const active = await repo.beginStep(a.id, 'u1', 'detect', randomUUID(), false);
  assert.equal((await repo.transition(a.id, 'u1', 'cancelled', '用户取消')).status, 'cancelling');
  assert.equal((await repo.detail(a.id)).steps[0].status, 'running');
  await repo.finishStep(a.id, active.stepId, { ok: true });
  assert.equal((await repo.detail(a.id)).status, 'cancelled');
  await assert.rejects(repo.beginStep(a.id, 'u1', 'select', randomUUID(), false), { status: 409 });
  const b = await start('目标检测');
  await repo.beginStep(b.id, 'u1', 'detect', randomUUID(), false);
  await repo.sweep(true);
  assert.equal((await repo.detail(b.id)).status, 'interrupted');
  assert.equal((await repo.detail(b.id)).steps[0].status, 'interrupted');
  const c = await start('目标选择');
  await step(c, 'detect');
  await repo.transition(c.id, 'u1', 'awaiting_selection');
  setTime(Date.parse('2026-12-05T01:21:00Z'));
  await repo.sweep();
  assert.equal((await repo.detail(c.id)).status, 'interrupted');
  assert.equal((await repo.detail(a.id)).status, 'cancelled');
});

test('image decoder only serves supported binary signatures', () => {
  assert.equal(decodeEvidence(jpeg).mime, 'image/jpeg');
  assert.equal(decodeEvidence('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(decodeEvidence('https://invalid.test/image.png'), null);
});
