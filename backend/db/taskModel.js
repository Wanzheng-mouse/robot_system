import { createDatabase } from './database.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = createDatabase('tasks.db');

// 防止 Statement error 事件未被捕获导致进程崩溃
db.on('error', (err) => {
  console.error('[DB tasks] 未捕获的数据库错误:', err.message);
});

export default db;

/**
 * V1 状态机合法跃迁表
 * pending → running | cancelled
 * running → paused | completed | failed | cancelled
 * paused  → running | cancelled
 * failed/cancelled → pending (仅 retry)
 * completed → 终态
 */
export const VALID_TRANSITIONS = {
  pending:   new Set(['running', 'cancelled']),
  running:   new Set(['paused', 'completed', 'failed', 'cancelled']),
  paused:    new Set(['running', 'cancelled']),
  failed:    new Set(['pending']),     // 仅 retry
  cancelled: new Set(['pending']),     // 仅 retry
  completed: new Set()                  // 终态
};

const isValidTransition = (from, to) => {
  const allowed = VALID_TRANSITIONS[from];
  return Boolean(allowed && allowed.has(to));
};

export const init = () => {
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
};

/**
 * 创建新任务
 * 注意：operator 应由调用方从 session 取，不信任前端 body
 */
export const createTask = (data) => {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO tasks (name, type, target, priority, status, progress, operator, description)
      VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)
    `;
    db.run(sql, [
      data.name || '未命名任务',
      data.type || 'grasp',
      data.target || 'Zone-A',
      data.priority || 'normal',
      data.operator || '',
      data.description || ''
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

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }
    if (keyword) {
      conditions.push('(name LIKE ? OR description LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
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
 * 获取任务的步骤列表
 */
export const getStepsByTaskId = (taskId) => {
  return new Promise((resolve, reject) => {
    db.all('SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_order ASC', [taskId], (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
};

/**
 * 通用更新任务状态（带状态机校验 + 乐观锁）
 * @param {number} id
 * @param {object} data  - { status?, progress?, error_msg?, result_payload? }
 * @param {object} opts  - { expectVersion?: number, allowTransition?: boolean }
 * @returns {Promise<{updated: boolean, version: number, conflict?: boolean, invalid?: boolean}>}
 */
export const updateTaskStatus = (id, data, opts = {}) => {
  return new Promise((resolve, reject) => {
    // 先查当前状态做状态机校验
    db.get('SELECT id, status, version FROM tasks WHERE id = ?', [id], (err, row) => {
      if (err) { reject(err); return; }
      if (!row) { resolve({ updated: false, conflict: false, invalid: false }); return; }

      const nextStatus = data.status !== undefined ? data.status : row.status;

      // 状态机校验
      if (data.status !== undefined && opts.allowTransition !== false) {
        if (!isValidTransition(row.status, data.status)) {
          resolve({ updated: false, conflict: false, invalid: true, from: row.status, to: data.status });
          return;
        }
      }

      // 乐观锁校验
      if (opts.expectVersion !== undefined && row.version !== opts.expectVersion) {
        resolve({ updated: false, conflict: true, currentVersion: row.version });
        return;
      }

      const fields = [];
      const values = [];

      if (data.status !== undefined) {
        fields.push('status = ?');
        values.push(data.status);
        if (data.status === 'running' && opts.setStartedAt !== false) {
          fields.push('started_at = COALESCE(started_at, CURRENT_TIMESTAMP)');
        }
        if (data.status === 'completed') {
          fields.push('completed_at = CURRENT_TIMESTAMP');
        }
        if (data.status === 'cancelled') {
          fields.push('cancelled_at = CURRENT_TIMESTAMP');
        }
        if (data.status === 'paused') {
          fields.push('paused_at = CURRENT_TIMESTAMP');
        }
        if (data.status === 'running' && row.status === 'paused') {
          // resume: 累加 paused 时长，清空 paused_at
          fields.push('paused_duration_ms = paused_duration_ms + CAST((julianday(CURRENT_TIMESTAMP) - julianday(paused_at)) * 86400000 AS INTEGER)');
          fields.push('paused_at = NULL');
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
      if (data.result_payload !== undefined) {
        fields.push('result_payload = ?');
        values.push(typeof data.result_payload === 'string' ? data.result_payload : JSON.stringify(data.result_payload));
      }
      // 每次更新 version +1（乐观锁）
      fields.push('version = version + 1');

      if (fields.length === 1) { // 只有 version
        resolve({ updated: false, version: row.version });
        return;
      }
      values.push(id);

      const sql = `UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`;
      db.run(sql, values, function (err2) {
        if (err2) reject(err2);
        else resolve({ updated: this.changes > 0, version: row.version + 1 });
      });
    });
  });
};

/**
 * 启动任务（带互斥检查 + 乐观锁）
 * @returns {Promise<{ok: boolean, reason?: 'BUSY'|'CONFLICT'|'INVALID'|'NOT_FOUND', currentTaskId?: number}>}
 */
export const startTask = (id) => {
  return new Promise((resolve, reject) => {
    // 1. 互斥检查
    db.get(
      `SELECT id, name FROM tasks WHERE status = 'running' AND id != ? LIMIT 1`,
      [id],
      (err, running) => {
        if (err) { reject(err); return; }
        if (running) {
          resolve({ ok: false, reason: 'BUSY', currentTaskId: running.id, currentTaskName: running.name });
          return;
        }

        // 2. 状态机校验 + 乐观锁更新
        updateTaskStatus(id, { status: 'running', progress: 0 }, { allowTransition: true })
          .then((result) => {
            if (result.invalid) resolve({ ok: false, reason: 'INVALID' });
            else if (result.conflict) resolve({ ok: false, reason: 'CONFLICT' });
            else if (!result.updated) resolve({ ok: false, reason: 'NOT_FOUND' });
            else resolve({ ok: true, version: result.version });
          })
          .catch(reject);
      }
    );
  });
};

/**
 * 暂停任务（running → paused）
 */
export const pauseTask = (id) => {
  return updateTaskStatus(id, { status: 'paused' });
};

/**
 * 恢复任务（paused → running）
 */
export const resumeTask = (id) => {
  return updateTaskStatus(id, { status: 'running' });
};

/**
 * 取消任务（pending/running/paused → cancelled）
 */
export const cancelTask = (id, data = {}) => {
  return updateTaskStatus(id, {
    status: 'cancelled',
    error_msg: data.reason || data.error_msg || '用户取消'
  });
};

/**
 * 标记任务失败（running/paused → failed）
 */
export const failTask = (id, errorMsg = '任务失败') => {
  return updateTaskStatus(id, {
    status: 'failed',
    error_msg: errorMsg
  });
};

/**
 * 标记任务完成（running/paused → completed）
 */
export const completeTask = (id, resultPayload = null) => {
  return updateTaskStatus(id, {
    status: 'completed',
    progress: 100,
    result_payload: resultPayload || {}
  });
};

/**
 * 重试任务（failed/cancelled → pending，retry_count++）
 */
export const retryTask = (id) => {
  return new Promise((resolve, reject) => {
    db.get('SELECT status, version FROM tasks WHERE id = ?', [id], (err, row) => {
      if (err) { reject(err); return; }
      if (!row) { resolve({ ok: false, reason: 'NOT_FOUND' }); return; }
      if (row.status !== 'failed' && row.status !== 'cancelled') {
        resolve({ ok: false, reason: 'INVALID', from: row.status });
        return;
      }

      const fields = [
        `status = 'pending'`,
        `progress = 0`,
        `error_msg = ''`,
        `result_payload = '{}'`,
        `started_at = NULL`,
        `completed_at = NULL`,
        `cancelled_at = NULL`,
        `paused_at = NULL`,
        `paused_duration_ms = 0`,
        `retry_count = retry_count + 1`,
        `version = version + 1`
      ];

      db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, [id], function (err2) {
        if (err2) reject(err2);
        else resolve({ ok: this.changes > 0, version: row.version + 1 });
      });
    });
  });
};

/**
 * 获取首个 running 任务（用于互斥检查）
 */
export const getFirstRunningTask = () => {
  return new Promise((resolve, reject) => {
    db.get(
      `SELECT id, name, type, target, priority, operator, progress FROM tasks WHERE status = 'running' LIMIT 1`,
      [],
      (err, row) => {
        if (err) reject(err);
        else resolve(row || null);
      }
    );
  });
};

/**
 * 获取多个状态的运行中任务
 */
export const getTasksByStatuses = (statuses) => {
  return new Promise((resolve, reject) => {
    if (!Array.isArray(statuses) || statuses.length === 0) {
      resolve([]);
      return;
    }
    const placeholders = statuses.map(() => '?').join(',');
    db.all(
      `SELECT * FROM tasks WHERE status IN (${placeholders})`,
      statuses,
      (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      }
    );
  });
};

/**
 * 更新任务进度（仅修改 progress 字段，不变更 status）
 */
export const updateProgress = (id, progress) => {
  return new Promise((resolve, reject) => {
    db.run(
      'UPDATE tasks SET progress = ?, version = version + 1 WHERE id = ?',
      [progress, id],
      function (err) {
        if (err) reject(err);
        else resolve({ updated: this.changes > 0 });
      }
    );
  });
};

/**
 * 删除任务
 */
export const deleteTask = (id) => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM task_steps WHERE task_id = ?', [id], (err) => {
      if (err) { reject(err); return; }
      db.run('DELETE FROM tasks WHERE id = ?', [id], function (err2) {
        if (err2) reject(err2);
        else resolve({ deleted: this.changes > 0 });
      });
    });
  });
};

// ============================================================================
// task_steps 操作
// ============================================================================

/**
 * 创建任务步骤（带 pid 与 result_payload）
 * @returns {Promise<{id: number}>}
 */
export const addTaskStep = (taskId, step) => {
  return new Promise((resolve, reject) => {
    const sql = `
      INSERT INTO task_steps (task_id, step_name, step_order, pid, status, started_at, progress)
      VALUES (?, ?, ?, ?, COALESCE(?, 'pending'), CASE WHEN ? = 'running' THEN CURRENT_TIMESTAMP ELSE NULL END, 0)
    `;
    db.run(
      sql,
      [
        taskId,
        step.name || step.step_name,
        step.order ?? step.step_order ?? 0,
        step.pid || null,
        step.status || 'pending',
        step.status || null
      ],
      function (err) {
        if (err) reject(err);
        else resolve({ id: this.lastID });
      }
    );
  });
};

/**
 * 更新任务步骤
 */
export const updateTaskStep = (stepId, data) => {
  return new Promise((resolve, reject) => {
    const fields = [];
    const values = [];

    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
      if (data.status === 'running' && data.setStartedAt !== false) {
        fields.push('started_at = COALESCE(started_at, CURRENT_TIMESTAMP)');
      }
      if (data.status === 'completed') {
        fields.push('completed_at = CURRENT_TIMESTAMP');
      }
    }
    if (data.progress !== undefined) {
      fields.push('progress = ?');
      values.push(data.progress);
    }
    if (data.result !== undefined) {
      fields.push('result = ?');
      values.push(data.result);
    }
    if (data.result_payload !== undefined) {
      fields.push('result_payload = ?');
      values.push(typeof data.result_payload === 'string' ? data.result_payload : JSON.stringify(data.result_payload));
    }
    if (data.error_msg !== undefined) {
      fields.push('error_msg = ?');
      values.push(data.error_msg);
    }
    if (data.pid !== undefined) {
      fields.push('pid = ?');
      values.push(data.pid);
    }

    if (fields.length === 0) { resolve({}); return; }
    values.push(stepId);

    db.run(`UPDATE task_steps SET ${fields.join(', ')} WHERE id = ?`, values, function (err) {
      if (err) reject(err);
      else resolve({ id: stepId, changes: this.changes });
    });
  });
};

// ============================================================================
// 统计
// ============================================================================

/**
 * 获取任务统计数据（COALESCE 防 NULL）
 */
export const getTaskStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        COALESCE(COUNT(*), 0)                                                  AS total,
        COALESCE(SUM(CASE WHEN status = 'pending'   THEN 1 ELSE 0 END), 0)     AS pending,
        COALESCE(SUM(CASE WHEN status = 'running'   THEN 1 ELSE 0 END), 0)     AS running,
        COALESCE(SUM(CASE WHEN status = 'paused'    THEN 1 ELSE 0 END), 0)     AS paused,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0)     AS completed,
        COALESCE(SUM(CASE WHEN status = 'failed'    THEN 1 ELSE 0 END), 0)     AS failed,
        COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0)     AS cancelled
      FROM tasks
    `;
    db.get(sql, [], (err, row) => {
      if (err) reject(err);
      else resolve(row || { total: 0, pending: 0, running: 0, paused: 0, completed: 0, failed: 0, cancelled: 0 });
    });
  });
};