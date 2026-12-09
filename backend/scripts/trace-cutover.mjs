import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdtemp, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sqlite3 from 'sqlite3';
import { TRACE_RULE_VERSION } from '../db/algorithmRunModel.js';
import { LEGACY_ALGORITHM_WHERE } from '../db/legacyTraceModel.js';

const files = { main: 'algorithm_runs.db', logs: 'system_logs_v2.db', users: 'users.db' };
const emptyCounts = counts => Object.values(counts).every(value => value === 0);

async function fileAt(root, name, optional = false) {
  const file = path.join(root, name);
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error(`${name} 必须是指定目录内的普通数据库文件`);
    return file;
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  }
}

async function sha(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function open(file, write = false) {
  return new Promise((resolve, reject) => {
    const uri = pathToFileURL(file);
    uri.searchParams.set('mode', write ? 'rw' : 'ro');
    const db = new sqlite3.Database(uri.href, (write ? sqlite3.OPEN_READWRITE : sqlite3.OPEN_READONLY) | sqlite3.OPEN_URI,
      error => error ? reject(error) : resolve(db));
  });
}
const close = db => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
const query = (db, method, sql, args = []) => new Promise((resolve, reject) => {
  db[method](sql, args, function (error, value) { error ? reject(error) : resolve(method === 'run' ? this.changes : value); });
});

async function checkSidecars(paths) {
  for (const file of Object.values(paths)) {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try {
        await lstat(`${file}${suffix}`);
        throw new Error(`${path.basename(file)} 存在 SQLite 日志旁文件；请离线核实并让 SQLite 正常完成恢复，勿手工删除旁文件`);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
}

async function activeTasks(root) {
  const tasks = await fileAt(root, 'tasks.db', true);
  if (!tasks) return 0;
  const db = await open(tasks);
  try {
    const row = await query(db, 'get', `SELECT COUNT(*) AS n FROM tasks
      WHERE status IN ('queued', 'running', 'pausing', 'paused', 'cancelling')`);
    return row.n;
  } finally { await close(db); }
}

export async function traceCutover({ dbDirectory, applyToken, offline = false, backupDirectory } = {}) {
  if (!dbDirectory) throw new Error('必须显式指定 --db-dir');
  const root = await realpath(dbDirectory);
  if (!(await stat(root)).isDirectory()) throw new Error('--db-dir 必须是目录');
  const paths = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, name]) => [key, await fileAt(root, name)])));
  const applying = applyToken !== undefined;
  let backupRoot;
  if (applying) {
    if (!offline || !backupDirectory || !/^[a-f0-9]{64}$/.test(applyToken)) throw new Error('应用需要 --offline、--backup-dir 及预检生成的完整确认令牌');
    backupRoot = await realpath(backupDirectory);
    if (!(await stat(backupRoot)).isDirectory()) throw new Error('--backup-dir 必须是已存在的目录');
    const relative = path.relative(root, backupRoot);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('备份目录必须在数据库目录之外');
    }
  }
  await checkSidecars(paths);
  const db = await open(paths.main, applying);
  const run = (sql, args) => query(db, 'run', sql, args);
  const get = (sql, args) => query(db, 'get', sql, args);
  const all = (sql, args) => query(db, 'all', sql, args);
  const count = async (table, where = '1') => (await get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)).n;
  let transaction = false;
  try {
    await run('PRAGMA busy_timeout = 1500');
    await run('PRAGMA foreign_keys = ON');
    for (const alias of ['logs', 'users']) {
      const uri = pathToFileURL(paths[alias]);
      uri.searchParams.set('mode', applying ? 'rw' : 'ro');
      await run(`ATTACH DATABASE ? AS ${alias}`, [uri.href]);
    }
    for (const alias of Object.keys(files)) {
      const { journal_mode } = await get(`PRAGMA ${alias}.journal_mode`);
      if (journal_mode !== 'delete') throw new Error(`${files[alias]} 的日志模式为 ${journal_mode}；工具只接受离线 DELETE 日志模式`);
      if (applying) await run(`PRAGMA ${alias}.synchronous = FULL`);
    }
    await run(applying ? 'BEGIN EXCLUSIVE' : 'BEGIN');
    transaction = true;
    const existing = await get("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name = 'trace_cutovers'");
    const applied = existing && await get('SELECT applied_at FROM main.trace_cutovers WHERE rule_version = ?', [TRACE_RULE_VERSION]);
    const columns = await all('PRAGMA main.table_info(algorithm_runs)');
    if (!columns.length) throw new Error('algorithm_runs 表不存在，不能确认目标数据库');
    const old = columns.some(column => column.name === 'rule_version') ? `COALESCE(rule_version, 1) < ${TRACE_RULE_VERSION}` : '1';
    const oldIds = `SELECT id FROM main.algorithm_runs WHERE ${old}`;
    const oldStepIds = `SELECT id FROM main.algorithm_run_steps WHERE run_id IN (${oldIds})`;
    const usersTable = !!await get("SELECT name FROM users.sqlite_master WHERE type = 'table' AND name = 'algorithm_results'");
    const readCounts = async () => ({
      executions: await count('main.algorithm_runs', old),
      steps: await count('main.algorithm_run_steps', `run_id IN (${oldIds})`),
      images: await count('main.algorithm_run_evidence', `step_id IN (${oldStepIds})`),
      algorithmLogResults: await count('logs.system_logs', LEGACY_ALGORITHM_WHERE),
      oldUserAlgorithmResults: usersTable ? await count('users.algorithm_results') : 0
    });
    const targets = await readCounts();
    const blockers = {
      openRuns: await count('main.algorithm_runs', "status IN ('running', 'awaiting_selection', 'cancelling')"),
      runningSteps: await count('main.algorithm_run_steps', "status = 'running'"),
      openTasks: await activeTasks(root)
    };
    // Approval is bound to the exact three database snapshots, not just equal row counts.
    const hashes = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, file]) => [key, await sha(file)])));
    const token = createHash('sha256').update(JSON.stringify({ rule: TRACE_RULE_VERSION, root, hashes })).digest('hex');
    const report = { mode: applying ? 'apply' : 'plan', root, ruleVersion: TRACE_RULE_VERSION,
      targets, blockers, previouslyAppliedAt: applied?.applied_at ?? null, token };
    if (!applying) { await run('ROLLBACK'); transaction = false; return report; }
    if (applied) throw new Error('这一版清理已经执行过；禁止重复清理');
    if (!emptyCounts(blockers)) throw new Error(`存在未结束执行或生产任务，拒绝清理：${JSON.stringify(blockers)}`);
    if (token !== applyToken) throw new Error('数据库自预检后已变化，请重做预检并重新确认');
    await checkSidecars(paths);

    const backup = await mkdtemp(path.join(backupRoot, 'ipris-trace-cutover-'));
    for (const [key, file] of Object.entries(paths)) {
      const copy = path.join(backup, files[key]);
      await copyFile(file, copy, constants.COPYFILE_EXCL);
      if (await sha(copy) !== hashes[key]) throw new Error(`备份校验失败：${files[key]}；未提交清理`);
    }
    await writeFile(path.join(backup, 'manifest.json'), JSON.stringify({ ...report, hashes }, null, 2), { flag: 'wx' });

    const preservedRuns = await count('main.algorithm_runs', `NOT (${old})`);
    const preservedLogs = await count('logs.system_logs', `NOT (${LEGACY_ALGORITHM_WHERE})`);
    await run(`DELETE FROM main.algorithm_run_evidence WHERE step_id IN (${oldStepIds})`);
    await run(`DELETE FROM main.algorithm_run_steps WHERE run_id IN (${oldIds})`);
    await run(`DELETE FROM main.algorithm_runs WHERE ${old}`);
    await run(`DELETE FROM logs.system_logs WHERE ${LEGACY_ALGORITHM_WHERE}`);
    if (usersTable) await run('DELETE FROM users.algorithm_results');
    if (!emptyCounts(await readCounts()) || preservedRuns !== await count('main.algorithm_runs')
      || preservedLogs !== await count('logs.system_logs') || (await all('PRAGMA main.foreign_key_check')).length) {
      throw new Error('清理后的隔离或完整性检查失败，已拒绝提交');
    }
    await run(`CREATE TABLE IF NOT EXISTS main.trace_cutovers (
      rule_version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL, removed_counts TEXT NOT NULL, approved_token TEXT NOT NULL
    )`);
    const appliedAt = new Date().toISOString();
    await run('INSERT INTO main.trace_cutovers VALUES (?, ?, ?, ?)', [TRACE_RULE_VERSION, appliedAt, JSON.stringify(targets), token]);
    await run('COMMIT');
    transaction = false;
    return { ...report, appliedAt, backup, retainedNewExecutions: preservedRuns, retainedOtherLogs: preservedLogs };
  } catch (error) {
    if (transaction) await run('ROLLBACK').catch(() => {});
    throw error;
  } finally { await close(db); }
}

function parseArgs(args) {
  const options = {};
  const names = { '--db-dir': 'dbDirectory', '--apply': 'applyToken', '--backup-dir': 'backupDirectory' };
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--offline' && !options.offline) { options.offline = true; continue; }
    if (!Object.hasOwn(names, flag) || !args[index + 1] || args[index + 1].startsWith('--') || options[names[flag]]) throw new Error(`无效参数：${flag}`);
    options[names[flag]] = args[++index];
  }
  return options;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { console.log(JSON.stringify(await traceCutover(parseArgs(process.argv.slice(2))), null, 2)); }
  catch (error) { console.error(`[溯源切换] ${error.message}`); process.exitCode = 1; }
}
