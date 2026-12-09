import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import sqlite3 from 'sqlite3';
import { createAlgorithmRunModel, TRACE_RULE_VERSION } from '../db/algorithmRunModel.js';
import { listAlgorithmHistory, tagAlgorithmLog } from '../services/algorithmHistory.js';

const fixture = t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const runs = createAlgorithmRunModel(db, () => Date.parse('2026-12-05T01:00:00Z'));
  const sql = (statement, params = []) => new Promise((resolve, reject) => db.run(statement, params, error => error ? reject(error) : resolve()));
  const start = (mode, requestId = randomUUID()) => runs.start('u', '测试', { requestId, mode, model: 'yolo26', source: 'monitor', parameters: { steps: { '目标选择': { min_confidence: 0.5 } } } });
  const step = async (id, stage, output, ok = true, manual = false) => {
    const attempt = await runs.beginStep(id, 'u', stage, randomUUID(), manual);
    await runs.finishStep(id, attempt.stepId, { ok, output, error: ok ? null : '模拟错误' });
  };
  return { runs, sql, start, step, page: args => listAlgorithmHistory(runs, { limit: 25, ...args }) };
};

test('pre-upgrade schema is upgraded in place; previous executions and their images stay stored but inaccessible', async t => {
  const { runs, sql, start, page } = fixture(t);
  await sql(`CREATE TABLE algorithm_runs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, operator TEXT NOT NULL,
    mode TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL, camera TEXT, parameters TEXT NOT NULL,
    capture_id TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER, reason TEXT, stop_as TEXT, UNIQUE(owner, request_id))`);
  const old = randomUUID(), request = randomUUID();
  await sql(`INSERT INTO algorithm_runs (id, owner, request_id, operator, mode, status, source, model, parameters, started_at, updated_at)
    VALUES (?, 'u', ?, '测试', '目标检测', 'succeeded', 'monitor', 'yolo26', '{}', 100, 100)`, [old, request]);
  await runs.init();
  await sql(`INSERT INTO algorithm_run_steps (id, run_id, stage, attempt, request_id, started_at, status)
    VALUES (123, ?, 'detect', 1, 'x', 100, 'succeeded')`, [old]);
  await sql(`INSERT INTO algorithm_run_evidence (step_id, mime, bytes) VALUES (123, 'image/png', x'89')`);
  assert.equal(await runs.detail(old), null);
  assert.equal(await runs.evidence(old, 123), undefined);
  await assert.rejects(start('目标检测', request), { status: 409 }); // old row was not removed
  assert.deepEqual((await page()).rows, []);
  const a = await start('目标检测');
  assert.deepEqual((await page()).rows.map(row => row.id), [a.id]);
});

test('each full flow is one row with immutable plan, progress, and stable pagination', async t => {
  const { runs, start, step, page } = fixture(t);
  const request = randomUUID();
  const a = await start('全流程自动', request);
  assert.equal((await start('全流程自动', request)).id, a.id);
  await step(a.id, 'detect', [{ label: 'A', confidence: 0.8 }]);
  await step(a.id, 'select', { coords: [1, 2, 3, 4] });
  await step(a.id, 'segment', null);
  const b = await start('全流程自动');
  await step(b.id, 'detect', [{ confidence: 1 }]);
  await step(b.id, 'select', { coords: [1, 2, 3, 4] });
  await step(b.id, 'segment', null, false);
  await runs.transition(b.id, 'u', 'failed', '分割失败', 'segment');
  const one = await page({ limit: 1 });
  const two = await page({ limit: 1, cursor: one.next });
  assert.equal(one.ruleVersion, TRACE_RULE_VERSION);
  assert.deepEqual(new Set([one.rows[0].id, two.rows[0].id]), new Set([a.id, b.id]));
  assert.equal(two.next, null);
  assert.deepEqual((await page({ status: 'failed' })).rows.map(row => [row.id, row.completed_steps, row.issue_stage]), [[b.id, 2, 'segment']]);
  const detail = await runs.detail(a.id);
  assert.deepEqual(detail.plan, ['detect', 'select', 'segment']);
  assert.equal(detail.completed_steps, 3);
  assert.deepEqual(detail.steps.map(s => s.stage), detail.plan);
});

test('server blocks unusable results without inventing a successful downstream step', async t => {
  const { runs, start, step } = fixture(t);
  for (const targets of [[], [{ confidence: 0.01 }]]) {
    const { id } = await start('目标分割');
    await step(id, 'detect', targets);
    const detail = await runs.detail(id);
    assert.equal(detail.status, 'failed');
    assert.equal(detail.completed_steps, 1);
    assert.equal(detail.issue_stage, 'select');
    assert.deepEqual(detail.steps.map(item => item.stage), ['detect']);
    await assert.rejects(step(id, 'select', {}), { status: 409 });
  }
  const { id } = await start('目标分割');
  await step(id, 'detect', [{ confidence: 1 }]);
  await runs.transition(id, 'u', 'awaiting_selection');
  await step(id, 'select', null, true, true);
  const detail = await runs.detail(id);
  assert.equal(detail.issue_stage, 'segment');
  assert.equal(detail.completed_steps, 2);
  assert.equal(detail.steps.length, 2);
});

test('untracked calls are diagnostic only, while new traced text is tagged and the image is not duplicated', () => {
  const data = { mode: '目标检测', metric: '目标数 1', img_base64: 'result-image' };
  const req = { body: {} };
  assert.equal(tagAlgorithmLog(req, data).mode, undefined);
  assert.equal(tagAlgorithmLog(req, data).event_data.trace_source, 'untracked');
  req.body.run_id = randomUUID();
  const tracked = tagAlgorithmLog(req, data);
  assert.equal(tracked.event_data.algorithm_trace_version, TRACE_RULE_VERSION);
  assert.equal(tracked.img_base64, undefined);
  assert.equal(req.algorithmImage, data.img_base64);
});
