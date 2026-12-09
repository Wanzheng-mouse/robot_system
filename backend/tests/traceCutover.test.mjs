import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sqlite3 from 'sqlite3';
import { createAlgorithmRunModel, TRACE_RULE_VERSION } from '../db/algorithmRunModel.js';
import { traceCutover } from '../scripts/trace-cutover.mjs';

const close = db => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
const exec = (db, sql) => new Promise((resolve, reject) => db.exec(sql, error => error ? reject(error) : resolve()));
const get = (db, sql) => new Promise((resolve, reject) => db.get(sql, (error, value) => error ? reject(error) : resolve(value)));
const withDb = async (dir, name, work) => {
  const db = new sqlite3.Database(path.join(dir, name));
  try { return await work(db); } finally { await close(db); }
};
const fileHash = async file => createHash('sha256').update(await readFile(file)).digest('hex');

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'ipris-cutover-test-'));
  t.after(async () => {
    if (path.dirname(path.resolve(parent)) === path.resolve(tmpdir()) && path.basename(parent).startsWith('ipris-cutover-test-')) {
      await rm(parent, { recursive: true, force: true });
    }
  });
  const dir = path.join(parent, 'db');
  const bk = path.join(parent, 'backups');
  await mkdir(dir);
  await mkdir(bk);
  const newId = await withDb(dir, 'algorithm_runs.db', async db => {
    const model = createAlgorithmRunModel(db);
    await model.init();
    await exec(db, `INSERT INTO algorithm_runs (id, owner, request_id, operator, mode, status, source, model, parameters, started_at, updated_at) VALUES
      ('old', 'u', 'old', 'u', '目标检测', 'succeeded', 'monitor', 'yolo26', '{}', 1, 1);
      INSERT INTO algorithm_run_steps (run_id, stage, attempt, request_id, started_at, status) VALUES ('old', 'detect', 1, 'old', 1, 'succeeded');
      INSERT INTO algorithm_run_evidence (step_id, mime, bytes) VALUES (last_insert_rowid(), 'image/png', x'01');`);
    const { id } = await model.start('u','u',{mode:'目标检测',model:'yolo26',source:'monitor',requestId:randomUUID(),parameters:{}});
    const step = await model.beginStep(id,'u','detect',randomUUID(),false);
    await model.finishStep(id, step.stepId, { ok: true, output: [], image: '/9j/2Q==' });
    return id;
  });
  await withDb(dir, 'system_logs_v2.db', db => exec(db, `CREATE TABLE system_logs (event_type TEXT, algo_mode TEXT, event_data TEXT);
    INSERT INTO system_logs VALUES ('algorithm', '旧检测', '{}'), ('algorithm','旧分析','{"algorithm_run_id":"old"}'),
      ('algorithm','新检测','{"algorithm_trace_version":${TRACE_RULE_VERSION}}'),
      ('algorithm',NULL,'{"diagnostic_step":"目标检测"}'), ('alarm',NULL,'{}'), ('user',NULL,'{}')`));
  await withDb(dir, 'users.db', db => exec(db, `CREATE TABLE users (value TEXT); INSERT INTO users VALUES ('保留账号');
    CREATE TABLE algorithm_results (value TEXT); INSERT INTO algorithm_results VALUES ('过时数据');`));
  await withDb(dir, 'tasks.db', db => exec(db, "CREATE TABLE tasks (status TEXT); INSERT INTO tasks VALUES ('completed');"));
  return { dir, bk, newId };
}

test('read-only preflight, verified backup, and one-time cleanup preserve current data and operational logs', async t => {
  const { dir, bk, newId } = await fixture(t);
  const names = ['algorithm_runs.db','system_logs_v2.db','users.db','tasks.db'];
  const initial = await Promise.all(names.map(name => fileHash(path.join(dir, name))));
  const plan = await traceCutover({ dbDirectory: dir });
  assert.deepEqual(plan.targets, { executions: 1, steps: 1, images: 1, algorithmLogResults: 2, oldUserAlgorithmResults: 1 });
  assert.deepEqual(await Promise.all(names.map(name => fileHash(path.join(dir, name)))), initial);
  await assert.rejects(traceCutover({ dbDirectory: dir, applyToken: plan.token, backupDirectory: bk }), /offline/);
  const result = await traceCutover({ dbDirectory: dir, applyToken: plan.token, backupDirectory: bk, offline: true });
  assert.deepEqual(await Promise.all(names.slice(0, 3).map(name => fileHash(path.join(result.backup, name)))), initial.slice(0, 3));
  assert.equal(await fileHash(path.join(dir, 'tasks.db')), initial[3]);
  const refreshed = await traceCutover({ dbDirectory: dir });
  assert.equal(refreshed.previouslyAppliedAt, result.appliedAt);
  assert.ok(Object.values(refreshed.targets).every(value => value === 0));
  await withDb(dir, 'algorithm_runs.db', async db => {
    const model = createAlgorithmRunModel(db);
    await model.sweep(true); // restarting doesn't import old rows or purge the new execution
    const visible = await model.detail(newId);
    assert.equal(visible.status, 'succeeded');
    assert.ok((await model.evidence(newId, visible.steps[0].id)).bytes.length);
    assert.equal((await get(db,'SELECT COUNT(*) AS n FROM algorithm_run_evidence')).n, 1);
  });
  await withDb(dir, 'users.db', async db => assert.equal((await get(db, 'SELECT value FROM users')).value, '保留账号'));
  await withDb(dir, 'system_logs_v2.db', async db => {
    assert.equal((await get(db,'SELECT COUNT(*) AS n FROM system_logs')).n, 4);
    assert.equal((await get(db,"SELECT COUNT(*) AS n FROM system_logs WHERE event_type IN ('alarm','user')")).n, 2);
  });
  await assert.rejects(traceCutover({ dbDirectory: dir, applyToken: refreshed.token, backupDirectory: bk, offline: true }), /已经执行过/);
});

test('refuses an altered snapshot or unfinished production task without deleting anything', async t => {
  const { dir, bk } = await fixture(t);
  const plan = await traceCutover({ dbDirectory: dir });
  await withDb(dir, 'system_logs_v2.db', db => exec(db, "INSERT INTO system_logs VALUES ('alarm', NULL, '{}')"));
  const apply = token => traceCutover({ dbDirectory: dir, applyToken: token, backupDirectory: bk, offline: true });
  await assert.rejects(apply(plan.token), /自预检后已变化/);
  const changed = await traceCutover({ dbDirectory: dir });
  await withDb(dir, 'tasks.db', db => exec(db, "INSERT INTO tasks VALUES ('running')"));
  await assert.rejects(apply(changed.token), /未结束执行或生产任务/);
  assert.deepEqual((await traceCutover({ dbDirectory: dir })).targets, plan.targets);
});
