
import { createDatabase } from './database.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = createDatabase('tasks.db');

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
      db.run('DELETE FROM tasks WHERE id = ?', [id], function (err2) {
        if (err2) reject(err2);
        else resolve({ deleted: this.changes > 0 });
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

/**
 * 获取任务统计数据
 */
export const getTaskStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) as running,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM tasks
    `;
    db.get(sql, [], (err, row) => {
      if (err) reject(err);
      else resolve(row || { total: 0, pending: 0, running: 0, completed: 0, failed: 0 });
    });
  });
};
