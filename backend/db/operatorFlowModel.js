// v0.3 §3：版本化算子流存储（仿 algorithmRunModel 的队列/事务模式）。
// 每次保存生成新版本，旧版本只读保留；运行记录通过 flow_id/flow_version 回读当时的图与配方。

import { randomUUID } from 'node:crypto';

export class FlowError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const FLOW_STATUSES = Object.freeze(['active', 'archived']);
const NAME_LIMIT = 60;

const parse = (value, fallback = null) => {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};

export function createOperatorFlowModel(db, now = Date.now) {
  const query = (method, sql, args = []) => new Promise((resolve, reject) => {
    db[method](sql, args, function (error, value) {
      if (error) reject(error);
      else resolve(method === 'run' ? { id: this.lastID, changes: this.changes } : value);
    });
  });
  const get = (sql, args) => query('get', sql, args);
  const all = (sql, args) => query('all', sql, args);
  const run = (sql, args) => query('run', sql, args);
  let ready;
  const init = () => ready ??= new Promise((resolve, reject) => db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS operator_flows (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, version INTEGER NOT NULL,
      graph_json TEXT NOT NULL, recipe_json TEXT, validation_report TEXT,
      recipe_valid INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE(owner, name, version)
    );
    CREATE INDEX IF NOT EXISTS idx_flow_owner_time ON operator_flows(owner, updated_at DESC, version DESC);
  `, error => error ? reject(error) : resolve())).catch(error => { ready = undefined; throw error; });

  let tail = Promise.resolve();
  const locked = operation => {
    const result = tail.then(async () => { await init(); return operation(); });
    tail = result.catch(() => {});
    return result;
  };
  const transaction = operation => locked(async () => {
    await run('BEGIN IMMEDIATE');
    try { const value = await operation(); await run('COMMIT'); return value; }
    catch (error) { await run('ROLLBACK'); throw error; }
  });

  const normalized = row => row ? {
    id: row.id, owner: row.owner, name: row.name, version: row.version,
    graph: parse(row.graph_json, null),
    recipe: parse(row.recipe_json, null),
    report: parse(row.validation_report, null),
    recipeValid: Boolean(row.recipe_valid),
    status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at
  } : null;

  const owned = async (id, owner) => {
    const row = await get('SELECT * FROM operator_flows WHERE id = ? AND owner = ?', [id, owner]);
    if (!row) throw new FlowError(404, '算子流不存在');
    return row;
  };

  const model = {
    init,
    list: owner => locked(async () => {
      const rows = await all(`SELECT f.* FROM operator_flows f
        JOIN (SELECT name, MAX(version) AS version FROM operator_flows
              WHERE owner = ? AND status = 'active' GROUP BY name) latest
          ON f.name = latest.name AND f.version = latest.version
        WHERE f.owner = ? AND f.status = 'active'
        ORDER BY f.updated_at DESC`, [owner, owner]);
      return rows.map(normalized);
    }),
    versions: (owner, name) => locked(async () => {
      const rows = await all('SELECT * FROM operator_flows WHERE owner = ? AND name = ? ORDER BY version DESC', [owner, name]);
      return rows.map(normalized);
    }),
    get: id => locked(async () => normalized(await get('SELECT * FROM operator_flows WHERE id = ?', [id]))),
    getOwned: (id, owner) => locked(async () => normalized(await owned(id, owner))),
    // 保存即新版本；服务端在保存前完成编译，报告与配方随版本固化。
    save: (owner, { name, graph, modes, recipe, report, recipeValid }) => transaction(async () => {
      const cleanName = typeof name === 'string' ? name.trim() : '';
      if (!cleanName || cleanName.length > NAME_LIMIT) throw new FlowError(400, `算子流名称无效（1–${NAME_LIMIT} 字符）`);
      if (!graph || typeof graph !== 'object' || Array.isArray(graph)) throw new FlowError(400, '算子图数据无效');
      const latest = await get('SELECT MAX(version) AS version FROM operator_flows WHERE owner = ? AND name = ?', [owner, cleanName]);
      const version = (latest?.version ?? 0) + 1;
      const id = randomUUID();
      const time = now();
      await run(`INSERT INTO operator_flows
        (id, owner, name, version, graph_json, recipe_json, validation_report, recipe_valid, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      [id, owner, cleanName, version, JSON.stringify(graph),
        recipe ? JSON.stringify(recipe) : null,
        report ? JSON.stringify(report) : null,
        recipeValid ? 1 : 0, time, time]);
      return { id, name: cleanName, version, recipeValid: Boolean(recipeValid) };
    }),
    updateCompile: (id, owner, { recipe, report, recipeValid }) => transaction(async () => {
      await owned(id, owner);
      await run(`UPDATE operator_flows SET recipe_json = ?, validation_report = ?, recipe_valid = ?, updated_at = ?
        WHERE id = ? AND owner = ?`,
      [recipe ? JSON.stringify(recipe) : null, report ? JSON.stringify(report) : null,
        recipeValid ? 1 : 0, now(), id, owner]);
      return normalized(await get('SELECT * FROM operator_flows WHERE id = ?', [id]));
    }),
    archive: (id, owner) => transaction(async () => {
      await owned(id, owner);
      await run("UPDATE operator_flows SET status = 'archived', updated_at = ? WHERE id = ? AND owner = ?", [now(), id, owner]);
      return { id, status: 'archived' };
    })
  };
  return model;
}
