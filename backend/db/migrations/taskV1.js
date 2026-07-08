/**
 * V1 迁移脚本：为 task 表补齐 V1 核心闭环所需的字段
 *
 * 目标：
 * 1. tasks 表加列（version, cancelled_at, paused_at, paused_duration_ms, retry_count, result_payload）
 *    - started_at / completed_at / error_msg 已在原 schema 中，跳过
 * 2. task_steps 表加列（pid, progress, error_msg, result_payload）
 *    - started_at / completed_at 已在原 schema 中，跳过
 * 3. 创建索引
 *
 * 设计原则：
 * - 全部 ALTER TABLE 用 IF NOT EXISTS / PRAGMA 幂等检查，可重复运行
 * - 默认值保证现有行不会破坏
 * - 不修改任何已有列的类型或语义
 */

import db from '../taskModel.js';

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve(this);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows || []);
    });
  });
}

async function tableExists(name) {
  const rows = await all(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
    [name]
  );
  return rows.length > 0;
}

async function columnExists(table, col) {
  const rows = await all(`PRAGMA table_info('${table}')`);
  return rows.some((r) => r.name === col);
}

const TASKS_NEW_COLUMNS = [
  { name: 'version',            ddl: `ALTER TABLE tasks ADD COLUMN version INTEGER NOT NULL DEFAULT 0` },
  { name: 'cancelled_at',       ddl: `ALTER TABLE tasks ADD COLUMN cancelled_at DATETIME` },
  { name: 'paused_at',          ddl: `ALTER TABLE tasks ADD COLUMN paused_at DATETIME` },
  { name: 'paused_duration_ms', ddl: `ALTER TABLE tasks ADD COLUMN paused_duration_ms INTEGER NOT NULL DEFAULT 0` },
  { name: 'retry_count',        ddl: `ALTER TABLE tasks ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0` },
  { name: 'result_payload',     ddl: `ALTER TABLE tasks ADD COLUMN result_payload TEXT NOT NULL DEFAULT '{}'` }
];

const TASK_STEPS_NEW_COLUMNS = [
  { name: 'pid',             ddl: `ALTER TABLE task_steps ADD COLUMN pid TEXT` },
  { name: 'progress',        ddl: `ALTER TABLE task_steps ADD COLUMN progress INTEGER NOT NULL DEFAULT 0` },
  { name: 'error_msg',       ddl: `ALTER TABLE task_steps ADD COLUMN error_msg TEXT NOT NULL DEFAULT ''` },
  { name: 'result_payload',  ddl: `ALTER TABLE task_steps ADD COLUMN result_payload TEXT NOT NULL DEFAULT '{}'` }
];

const NEW_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_tasks_status_created      ON tasks(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_operator_created    ON tasks(operator, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_type                ON tasks(type)`,
  `CREATE INDEX IF NOT EXISTS idx_task_steps_task_order     ON task_steps(task_id, step_order)`,
  `CREATE INDEX IF NOT EXISTS idx_task_steps_pid            ON task_steps(pid)`
];

export const migrateTaskV1 = async () => {
  console.log('[TaskV1] 开始迁移 tasks / task_steps 表...');

  if (!(await tableExists('tasks'))) {
    console.warn('[TaskV1] tasks 表不存在，请确认 taskModel.init() 已先运行');
    throw new Error('tasks table not found; run taskModel.init() first');
  }
  if (!(await tableExists('task_steps'))) {
    console.warn('[TaskV1] task_steps 表不存在，请确认 taskModel.init() 已先运行');
    throw new Error('task_steps table not found; run taskModel.init() first');
  }

  // 1) 加列（幂等）
  for (const col of TASKS_NEW_COLUMNS) {
    if (!(await columnExists('tasks', col.name))) {
      await run(col.ddl);
      console.log(`[TaskV1] tasks.${col.name} 已添加`);
    }
  }
  for (const col of TASK_STEPS_NEW_COLUMNS) {
    if (!(await columnExists('task_steps', col.name))) {
      await run(col.ddl);
      console.log(`[TaskV1] task_steps.${col.name} 已添加`);
    }
  }

  // 2) 索引
  for (const idx of NEW_INDEXES) {
    await run(idx);
  }
  console.log('[TaskV1] 索引已就绪');

  // 3) 验证
  const tasksCols = await all(`PRAGMA table_info('tasks')`);
  const stepsCols = await all(`PRAGMA table_info('task_steps')`);
  console.log(`[TaskV1] 当前 tasks 列数: ${tasksCols.length}, task_steps 列数: ${stepsCols.length}`);
  console.log('[TaskV1] 迁移完成 ✓');
};

// 允许直接 `node backend/db/migrations/taskV1.js` 跑
// 使用 argv 末尾 basename 比对，兼容 Windows / POSIX 路径
const isMainModule = (() => {
  if (!process.argv[1]) return false;
  const argvPath = process.argv[1].replace(/\\/g, '/');
  const moduleUrl = import.meta.url.replace(/^file:\/\/\/?/, '');
  return moduleUrl.endsWith(argvPath) || argvPath.endsWith(moduleUrl);
})();

if (isMainModule) {
  console.log('[TaskV1] 检测到直接运行模式，开始迁移...');
  (async () => {
    const taskModel = await import('../taskModel.js');
    taskModel.init();
    await new Promise((r) => setTimeout(r, 300));
    await migrateTaskV1();
    process.exit(0);
  })().catch((err) => {
    console.error('[TaskV1] 迁移失败:', err);
    process.exit(1);
  });
}