
import { cycleSchema } from './taskCycles.js';
import { createDatabase } from './database.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = createDatabase(process.env.IPRIS_TASK_DB || 'tasks.db');

export const closeTaskDb = () => new Promise(resolve => db.close(() => resolve()));

export const init = () => new Promise((resolve, reject) => {
  db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT    NOT NULL,
      type        TEXT    NOT NULL DEFAULT 'grasp',
      target      TEXT    NOT NULL DEFAULT 'Zone-A',
      priority    TEXT    NOT NULL DEFAULT 'normal',
      status      TEXT    NOT NULL DEFAULT 'pending',
      progress    INTEGER NOT NULL DEFAULT 0,
      operator    TEXT    NOT NULL DEFAULT '',
      description TEXT    NOT NULL DEFAULT '',
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      started_at  DATETIME,
      completed_at DATETIME,
      error_msg   TEXT    NOT NULL DEFAULT ''
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS task_steps (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     INTEGER NOT NULL,
      step_name   TEXT    NOT NULL,
      step_order  INTEGER NOT NULL,
      status      TEXT    NOT NULL DEFAULT 'pending',
      result      TEXT    NOT NULL DEFAULT '',
      started_at  DATETIME,
      completed_at DATETIME,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `);

  // C1/C2：队列、心跳、步骤详情
  const ensureColumn = (table, column, ddl) => {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${ddl}`, (err) => {
      if (err && !/duplicate column name/i.test(err.message)) {
        console.warn(` [TaskModel] 添加字段 ${table}.${column} 失败:`, err.message);
      }
    });
  };

  ensureColumn('tasks', 'recipe_id', 'recipe_id INTEGER');
  ensureColumn('tasks', 'payload', "payload TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('tasks', 'max_retries', 'max_retries INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'attempts', 'attempts INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'timeout_sec', 'timeout_sec INTEGER NOT NULL DEFAULT 180');
  ensureColumn('tasks', 'worker_id', "worker_id TEXT NOT NULL DEFAULT ''");
  ensureColumn('tasks', 'heartbeat_at', 'heartbeat_at DATETIME');
  ensureColumn('tasks', 'paused', 'paused INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'cancel_requested', 'cancel_requested INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'resume_pending', 'resume_pending INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'current_step', 'current_step INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'error_code', "error_code TEXT NOT NULL DEFAULT ''");
  ensureColumn('tasks', 'unconfirmed_command_id', "unconfirmed_command_id TEXT NOT NULL DEFAULT ''");
  // 阶段 E：已验证计划引用（PlanRef）的任务级快照与追溯字段。
  ensureColumn('tasks', 'plan_ref_json', "plan_ref_json TEXT NOT NULL DEFAULT ''");
  ensureColumn('tasks', 'plan_run_id', "plan_run_id TEXT NOT NULL DEFAULT ''");
  ensureColumn('tasks', 'object_ref', "object_ref TEXT NOT NULL DEFAULT ''");

  ensureColumn('task_steps', 'step_type', "step_type TEXT NOT NULL DEFAULT ''");
  ensureColumn('task_steps', 'attempt', 'attempt INTEGER NOT NULL DEFAULT 1');
  ensureColumn('task_steps', 'params', "params TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('task_steps', 'result_data', "result_data TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('task_steps', 'image_path', "image_path TEXT NOT NULL DEFAULT ''");
  ensureColumn('task_steps', 'error_code', "error_code TEXT NOT NULL DEFAULT ''");
  ensureColumn('task_steps', 'duration_ms', 'duration_ms INTEGER');

  db.run(`
    CREATE TABLE IF NOT EXISTS task_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id    INTEGER NOT NULL,
      type       TEXT    NOT NULL,
      payload    TEXT    NOT NULL DEFAULT '{}',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id, id)');
  ensureColumn('tasks','config_snapshot',"config_snapshot TEXT NOT NULL DEFAULT '{}'");
  db.exec(cycleSchema, err => err ? reject(err) : resolve());
  });
});

/**
 * 创建新任务
 */
export const createTask = (data) => {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO tasks (name, type, target, priority, status, progress, operator, description, payload, max_retries, timeout_sec, plan_ref_json, plan_run_id, object_ref, config_snapshot)
      VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    db.run(sql, [
      data.name || '未命名任务',
      data.type || 'grasp',
      data.target || 'Zone-A',
      data.priority || 'normal',
      data.operator || '',
      data.description || '',
      JSON.stringify(data.payload || {}),
      Number.isFinite(Number(data.max_retries)) ? Number(data.max_retries) : 0,
      Number.isFinite(Number(data.timeout_sec)) ? Number(data.timeout_sec) : 180,
      data.plan_ref_json || '',
      data.plan_run_id || '',
      data.object_ref || '',
      JSON.stringify({ schema:1, createdAt:Date.now(), payload:data.payload || {},
        timeoutSec:Number(data.timeout_sec ?? 180), maxRetries:Number(data.max_retries ?? 0),
        target:data.target || 'Zone-A', ...data.configuration })
    ], function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 分页查询任务列表
 */
export const getTasks = ({ page = 1, pageSize = 20, status = '', keyword = '' }) => {
  return new Promise((resolve, reject) => {
    const offset = (page - 1) * pageSize;
    const conditions = [];
    const params = [];

    if (status === 'abnormal') {
      conditions.push("status IN ('failed', 'interrupted', 'cancelled')");
    } else if (status === 'in_progress') {
      conditions.push("status IN ('queued', 'running', 'pausing', 'paused', 'cancelling')");
    } else if (status) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (keyword) {
      conditions.push('(name LIKE ? OR description LIKE ? OR target LIKE ? OR plan_run_id LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `SELECT COUNT(*) as total FROM tasks ${where}`;
    db.get(countSql, params, (err, row) => {
      if (err) { reject(err); return; }
      const total = row?.total || 0;

      const dataSql = `
        SELECT * FROM tasks ${where}
        ORDER BY
          CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
          created_at DESC
        LIMIT ? OFFSET ?
      `;
      db.all(dataSql, [...params, pageSize, offset], (err2, rows) => {
        if (err2) reject(err2);
        else resolve({ rows: rows || [], total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
      });
    });
  });
};

/**
 * 获取单个任务详情（包含步骤）
 */
export const runningTask = () => new Promise((resolve,reject)=>db.get(
  "SELECT id,name,type,status,target,current_step,progress,operator,payload FROM tasks WHERE status='running' ORDER BY id LIMIT 1",
  (err,row)=>err?reject(err):resolve(row ?? null)));

export const retriesInCycle = id => new Promise((resolve,reject)=>db.get(
  `SELECT COUNT(*) AS count FROM task_cycles WHERE task_id=? AND status='failed'
    AND cycle_no=(SELECT MAX(cycle_no) FROM task_cycles WHERE task_id=?)`,[id,id],
  (err,row)=>err?reject(err):resolve(row.count)));

export const cyclesFor = id => new Promise((resolve,reject)=>db.all(
  'SELECT * FROM task_cycles WHERE task_id=? ORDER BY attempt DESC', [id],
  (err,rows)=>err?reject(err):resolve(rows)));

export const getTaskById = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM tasks WHERE id = ?', [id], (err, row) => {
      if (err) { reject(err); return; }
      if (!row) { resolve(null); return; }

      db.all('SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_order', [id], (err2, steps) => {
        if (err2) reject(err2);
        else resolve({ ...row, steps: steps || [] });
      });
    });
  });
};

/**
 * 更新任务状态和进度
 */
export const updateTaskStatus = (id, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];

    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
      if (data.status === 'running' && !data.started_at) {
        fields.push('started_at = CURRENT_TIMESTAMP');
      }
      if (data.status === 'completed') {
        fields.push('completed_at = CURRENT_TIMESTAMP');
      }
    }
    if (data.progress !== undefined) {
      fields.push('progress = ?');
      values.push(data.progress);
    }
    if (data.error_msg !== undefined) {
      fields.push('error_msg = ?');
      values.push(data.error_msg);
    }

    if (fields.length === 0) { resolve({}); return; }
    values.push(id);

    db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/**
 * 删除任务
 */
export const deleteTask = (id) => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM task_steps WHERE task_id = ?', [id], (err) => {
      if (err) { reject(err); return; }
      db.run('DELETE FROM task_events WHERE task_id = ?', [id], () => {
        db.run('DELETE FROM tasks WHERE id = ?', [id], function (err2) {
          if (err2) reject(err2);
          else resolve({ deleted: this.changes > 0 });
        });
      });
    });
  });
};

/**
 * 批量清理终态/待执行任务（绝不删除运行中或含未确认运动命令的安全门控任务）
 */
export const deleteTasksByStatuses = (statuses = []) => {
  const ALLOWED = new Set(['failed', 'cancelled', 'completed', 'pending']);
  const clean = [...new Set((statuses || []).map(s => String(s).trim()).filter(s => ALLOWED.has(s)))];
  if (clean.length === 0) return Promise.resolve({ deletedCount: 0 });
  const placeholders = clean.map(() => '?').join(', ');
  const safeFilter = `status IN (${placeholders}) AND COALESCE(unconfirmed_command_id, '') = '' AND COALESCE(error_code, '') NOT IN ('ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED', 'TASK_STEP_COMMIT_FAILED')`;
  return new Promise((resolve, reject) => {
    db.all(`SELECT id FROM tasks WHERE ${safeFilter}`, clean, (err, rows) => {
      if (err) { reject(err); return; }
      const ids = (rows || []).map(r => r.id);
      if (ids.length === 0) { resolve({ deletedCount: 0 }); return; }
      const idPh = ids.map(() => '?').join(', ');
      db.serialize(() => {
        db.run(`DELETE FROM task_steps WHERE task_id IN (${idPh})`, ids, () => {});
        db.run(`DELETE FROM task_events WHERE task_id IN (${idPh})`, ids, () => {});
        db.run(`DELETE FROM tasks WHERE id IN (${idPh})`, ids, function (err2) {
          if (err2) reject(err2);
          else resolve({ deletedCount: this.changes || 0 });
        });
      });
    });
  });
};

/**
 * 添加任务步骤
 */
export const addTaskStep = (taskId, step) => {
  return new Promise((resolve, reject) => {
    const sql = `INSERT INTO task_steps (task_id, step_name, step_order) VALUES (?, ?, ?)`;
    db.run(sql, [taskId, step.name, step.order || 0], function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 更新任务步骤状态
 */
export const updateTaskStep = (stepId, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];

    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
      if (data.status === 'running') {
        fields.push('started_at = CURRENT_TIMESTAMP');
      }
      if (data.status === 'completed') {
        fields.push('completed_at = CURRENT_TIMESTAMP');
      }
    }
    if (data.result !== undefined) {
      fields.push('result = ?');
      values.push(data.result);
    }

    if (fields.length === 0) { resolve({}); return; }
    values.push(stepId);

    db.run(`UPDATE task_steps SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id: stepId, changes: this.changes });
    });
  });
};

/* ============================================================
   C1/C2：队列、步骤详情、事件时间线
   ============================================================ */

const TASK_FIELDS = new Set([
  'status', 'progress', 'error_msg', 'error_code', 'current_step',
  'worker_id', 'heartbeat_at', 'paused', 'cancel_requested',
  'attempts', 'max_retries', 'payload', 'started_at', 'completed_at', 'resume_pending',
  'unconfirmed_command_id', 'plan_ref_json', 'plan_run_id', 'object_ref'
]);

export const updateTaskFields = (id, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(data || {})) {
      if (!TASK_FIELDS.has(key)) continue;
      fields.push(`${key} = ?`);
      values.push(value);
    }
    if (fields.length === 0) return resolve({ changes: 0 });
    values.push(id);
    db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id, changes: this.changes });
    });
  });
};

/** 原子领取一个 queued 任务 */
export const claimNextTask = (workerId) => {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run('BEGIN IMMEDIATE');
      db.get(
        `SELECT * FROM tasks WHERE status = 'queued'
         ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, id ASC
         LIMIT 1`,
        [],
        (err, row) => {
          if (err) { db.run('ROLLBACK'); return reject(err); }
          if (!row) { db.run('COMMIT'); return resolve(null); }
          db.run(
            `UPDATE tasks SET status='running', worker_id=?,
              attempts = attempts + CASE WHEN resume_pending = 1 AND attempts>0
                AND NOT EXISTS (SELECT 1 FROM task_cycles WHERE task_id=tasks.id AND attempt=tasks.attempts
                  AND status IN ('completed','failed','cancelled')) THEN 0 ELSE 1 END,
              resume_pending = 0,
              heartbeat_at=datetime('now'), started_at=COALESCE(started_at, datetime('now'))
             WHERE id=?`,
            [workerId, row.id],
            (updateErr) => {
              if (updateErr) { db.run('ROLLBACK'); return reject(updateErr); }
              db.get('SELECT * FROM tasks WHERE id=?', [row.id], (getErr, task) => {
                if (getErr) { db.run('ROLLBACK'); return reject(getErr); }
                db.run('COMMIT', (commitErr) => (commitErr ? reject(commitErr) : resolve(task)));
              });
            }
          );
        }
      );
    });
  });
};

/** 是否存在任何尚未人工确认的运动命令，用于设备级入队冻结 */
export const hasUnconfirmedCommands = () => new Promise((resolve, reject) => {
  db.get("SELECT 1 AS found FROM tasks WHERE COALESCE(unconfirmed_command_id, '') <> '' OR error_code = 'ROBOT_UNCONFIRMED' LIMIT 1",
    (err, row) => err ? reject(err) : resolve(Boolean(row?.found)));
});

/** 启动时把失去 worker 的 running 任务标记为 interrupted */
export const recoverInterrupted = () => {
  return new Promise((resolve, reject) => {
    db.all("SELECT id, name, unconfirmed_command_id FROM tasks WHERE status='running'", [], (err, rows) => {
      if (err) return reject(err);
      if (!rows || rows.length === 0) return resolve([]);
      db.run(
        `UPDATE tasks SET status='interrupted',
          error_code = CASE WHEN COALESCE(unconfirmed_command_id, '') <> '' THEN 'ROBOT_UNCONFIRMED' ELSE 'WORKER_LOST' END,
          error_msg = CASE WHEN COALESCE(unconfirmed_command_id, '') <> ''
            THEN '服务重启，运动命令结果未确认，禁止恢复或重试' ELSE '服务重启，任务执行中断' END
         WHERE status='running'`,
        (updateErr) => {
          if (updateErr) return reject(updateErr);
          const run = (sql, params = []) => new Promise((done, fail) => db.run(sql, params, err => err ? fail(err) : done()));
          const now = new Date().toISOString().replace('T', ' ').split('.')[0];
          Promise.all([
            run(`UPDATE task_steps SET status='unknown', error_code='ROBOT_UNCONFIRMED'
              WHERE status='running' AND task_id IN (SELECT id FROM tasks WHERE COALESCE(unconfirmed_command_id, '') <> '')`),
            run(`UPDATE task_steps SET status='failed', error_code='WORKER_LOST'
              WHERE status='running' AND task_id NOT IN (SELECT id FROM tasks WHERE COALESCE(unconfirmed_command_id, '') <> '')`),
            ...rows.map(row => run(
              "INSERT INTO task_events (task_id, type, payload, created_at) VALUES (?, 'status', ?, ?)",
              [row.id, JSON.stringify({
                status: 'interrupted',
                reason: row.unconfirmed_command_id ? 'ROBOT_UNCONFIRMED' : 'WORKER_LOST',
                commandId: row.unconfirmed_command_id || null
              }), now]
            ))
          ]).then(() => resolve(rows), reject);
        }
      );
    });
  });
};

export const addEvent = (taskId, type, payload = {}) => {
  return new Promise((resolve, reject) => {
    db.run(
      'INSERT INTO task_events (task_id, type, payload) VALUES (?, ?, ?)',
      [taskId, type, JSON.stringify(payload)],
      function (err) {
        if (err) reject(err);
        else resolve({ id: this.lastID });
      }
    );
  });
};

export const getEvents = (taskId, afterId = 0, limit = 200) => {
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT * FROM task_events WHERE task_id = ? AND id > ? ORDER BY id ASC LIMIT ?',
      [taskId, Number(afterId) || 0, Math.max(1, Math.min(1000, Number(limit) || 200))],
      (err, rows) => {
        if (err) reject(err);
        else resolve((rows || []).map((row) => ({
          ...row,
          payload: (() => { try { return JSON.parse(row.payload); } catch { return {}; } })()
        })));
      }
    );
  });
};

export const createStep = (taskId, step) => {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO task_steps
       (task_id, step_name, step_order, step_type, attempt, params, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      [
        taskId,
        step.name,
        step.order,
        step.type || '',
        step.attempt || 1,
        JSON.stringify(step.params || {})
      ],
      function (err) {
        if (err) reject(err);
        else resolve({ id: this.lastID });
      }
    );
  });
};

/** 步骤完成与命令保护解除必须同事务落库，避免两次写入之间崩溃导致重复执行 */
export const completeStepAndClearCommand = (
  taskId, stepId, result, durationMs, { commandId = null, failAt = null } = {}
) => new Promise((resolve, reject) => {
  const run = (sql, params = []) => new Promise((done, fail) => db.run(sql, params, function (err) {
    if (err) fail(err);
    else done(this.changes);
  }));
  const rollback = () => new Promise(done => db.run('ROLLBACK', () => done()));
  db.serialize(() => {
    run('BEGIN IMMEDIATE').then(async () => {
      if (failAt === 'step') throw new Error('injected step failure');
      const stepChanges = await run(
        `UPDATE task_steps SET status='completed', result_data = ?, duration_ms = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [JSON.stringify(result || {}), durationMs ?? null, stepId]
      );
      if (stepChanges !== 1) throw new Error('STEP_UPDATE_MISSING');
      if (failAt === 'task') throw new Error('injected task failure');
      const taskSql = commandId
        ? "UPDATE tasks SET unconfirmed_command_id = '', error_code = '' WHERE id = ? AND unconfirmed_command_id = ?"
        : "UPDATE tasks SET unconfirmed_command_id = '', error_code = '' WHERE id = ?";
      const taskChanges = await run(taskSql, commandId ? [taskId, commandId] : [taskId]);
      if (taskChanges !== 1) throw new Error('TASK_UPDATE_MISSING');
      if (failAt === 'commit') {
        const err = new Error('injected commit failure');
        err.code = 'SQLITE_BUSY';
        throw err;
      }
      await run('COMMIT');
      resolve({ taskId, stepId });
    }).catch(async err => {
      await rollback();
      // 命令可能已执行但完成状态无法可靠落库：无论原始错误码是什么，
      // 统一映射为未知状态错误；原始 SQLite 错误保留在 cause/originalCode。
      const wrapped = new Error('任务步骤完成事务失败，命令结果未知');
      wrapped.code = 'TASK_STEP_COMMIT_FAILED';
      wrapped.cause = err;
      wrapped.originalCode = err?.code || null;
      wrapped.detail = err?.message || null;
      reject(wrapped);
    });
  });
});

export const updateStep = (stepId, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];
    const mapping = {
      status: 'status',
      result: 'result',
      result_data: 'result_data',
      image_path: 'image_path',
      error_code: 'error_code',
      duration_ms: 'duration_ms'
    };
    for (const [key, column] of Object.entries(mapping)) {
      if (data[key] === undefined) continue;
      fields.push(`${column} = ?`);
      values.push(key === 'result_data' ? JSON.stringify(data[key]) : data[key]);
    }
    if (data.status === 'running') {
      fields.push('started_at = CURRENT_TIMESTAMP');
    }
    if (data.status === 'completed' || data.status === 'failed' || data.status === 'cancelled') {
      fields.push('completed_at = CURRENT_TIMESTAMP');
    }
    if (fields.length === 0) return resolve({ changes: 0 });
    values.push(stepId);
    db.run(`UPDATE task_steps SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id: stepId, changes: this.changes });
    });
  });
};

export const getTaskSteps = (taskId, attempt) => {
  return new Promise((resolve, reject) => {
    const sql = attempt
      ? 'SELECT * FROM task_steps WHERE task_id = ? AND attempt = ? ORDER BY step_order'
      : 'SELECT * FROM task_steps WHERE task_id = ? ORDER BY id';
    db.all(sql, attempt ? [taskId, attempt] : [taskId], (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
};

export const resetTaskForRetry = (id) => {
  return new Promise((resolve, reject) => {
    db.run(
      `UPDATE tasks SET status='queued', progress=0, error_msg='', error_code='',
        current_step=0, paused=0, cancel_requested=0, resume_pending=0, worker_id='',
        started_at=NULL, completed_at=NULL,
        attempts=MAX(attempts,COALESCE((SELECT MAX(attempt) FROM task_steps WHERE task_id = tasks.id), 0))
       WHERE id=?`,
      [id],
      function (err) {
        if (err) reject(err);
        else resolve({ changes: this.changes });
      }
    );
  });
};

/**
 * 获取任务统计数据
 */
export const getTaskStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status IN ('queued', 'running', 'pausing', 'paused', 'cancelling') THEN 1 ELSE 0 END) as running,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN status = 'interrupted' THEN 1 ELSE 0 END) as interrupted,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
        SUM(CASE WHEN status IN ('failed', 'interrupted', 'cancelled') THEN 1 ELSE 0 END) as abnormal,
        SUM(CASE WHEN COALESCE(unconfirmed_command_id, '') != '' OR error_code IN ('ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED') THEN 1 ELSE 0 END) as unconfirmed
      FROM tasks
    `;
    db.get(sql, [], (err, row) => {
      if (err) reject(err);
      else resolve({
        total: row?.total || 0,
        pending: row?.pending || 0,
        running: row?.running || 0,
        completed: row?.completed || 0,
        failed: row?.failed || 0,
        interrupted: row?.interrupted || 0,
        cancelled: row?.cancelled || 0,
        abnormal: row?.abnormal || 0,
        unconfirmed: row?.unconfirmed || 0
      });
    });
  });
};
