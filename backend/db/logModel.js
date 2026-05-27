
import { createDatabase } from './database.js';

// 日志使用独立数据库
const db = createDatabase('system_logs.db');

/**
 * 初始化系统日志表
 */
export const init = () => {
  db.run(`CREATE TABLE IF NOT EXISTS system_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL DEFAULT 'info',
    category TEXT NOT NULL DEFAULT '系统',
    message TEXT NOT NULL,
    operator TEXT DEFAULT '',
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    mode TEXT,
    result TEXT,
    metric TEXT,
    img_base64 TEXT
  )`);

  // 创建索引加速查询
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON system_logs(timestamp)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_level ON system_logs(level)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_category ON system_logs(category)`);

  // 兼容旧表：如果缺少 mode 列则自动添加
  db.all("PRAGMA table_info(system_logs)", [], (err, rows) => {
    if (!err && rows) {
      if (!rows.some(col => col.name === 'mode')) {
        db.run("ALTER TABLE system_logs ADD COLUMN mode TEXT");
      }
      if (!rows.some(col => col.name === 'result')) {
        db.run("ALTER TABLE system_logs ADD COLUMN result TEXT");
      }
      if (!rows.some(col => col.name === 'metric')) {
        db.run("ALTER TABLE system_logs ADD COLUMN metric TEXT");
      }
      if (!rows.some(col => col.name === 'img_base64')) {
        db.run("ALTER TABLE system_logs ADD COLUMN img_base64 TEXT");
      }
    }
  });
};

/**
 * 写入一条系统日志
 */
export const saveLog = (data) => {
  return new Promise((resolve, reject) => {
    // 使用北京时间（UTC+8）作为时间戳
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const bjTime = new Date(utc + 8 * 3600000);
    const bjTimestamp = bjTime.toISOString().replace('T', ' ').split('.')[0];

    const sql = `INSERT INTO system_logs (level, category, message, operator, timestamp) VALUES (?, ?, ?, ?, ?)`;
    db.run(sql, [data.level, data.category, data.message, data.operator || '', bjTimestamp], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 保存算法推理结果（作为日志的一种类型）
 */
export const saveResult = (data) => {
  return new Promise((resolve, reject) => {
    // 使用北京时间（UTC+8）作为时间戳（如果传入了时间戳则使用传入的）
    let bjTimestamp;
    if (data.timestamp) {
      bjTimestamp = data.timestamp;
    } else {
      const now = new Date();
      const utc = now.getTime() + now.getTimezoneOffset() * 60000;
      const bjTime = new Date(utc + 8 * 3600000);
      bjTimestamp = bjTime.toISOString().replace('T', ' ').split('.')[0];
    }

    // message 字段用于通用日志展示，algorithm_results 用 result 作为 message
    const message = data.result || '';

    const sql = `INSERT INTO system_logs (level, category, message, operator, timestamp, mode, result, metric, img_base64) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    db.run(sql, [
      data.level || 'info',
      data.category || '系统',
      message,
      data.operator || '',
      bjTimestamp,
      data.mode || '',
      data.result || '',
      data.metric || '',
      data.img_base64 || ''
    ], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 查询日志列表（支持多条件筛选）
 */
export const queryLogs = (params = {}) => {
  return new Promise((resolve, reject) => {
    const { level, category, keyword, startDate, endDate, page = 1, pageSize = 50 } = params;
    const conditions = [];
    const values = [];

    if (level && level !== 'all') {
      conditions.push('level = ?');
      values.push(level);
    }
    if (category && category !== 'all') {
      conditions.push('category = ?');
      values.push(category);
    }
    if (keyword) {
      conditions.push('message LIKE ?');
      values.push(`%${keyword}%`);
    }
    if (startDate) {
      conditions.push("date(timestamp) >= date(?)");
      values.push(startDate);
    }
    if (endDate) {
      conditions.push("date(timestamp) <= date(?)");
      values.push(endDate);
    }

    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
    const offset = (page - 1) * pageSize;

    // 查询总数
    const countSql = `SELECT COUNT(*) as total FROM system_logs ${whereClause}`;
    db.get(countSql, values, (err, countResult) => {
      if (err) { reject(err); return; }

      // 查询数据
      const dataSql = `SELECT * FROM system_logs ${whereClause} ORDER BY timestamp DESC LIMIT ? OFFSET ?`;
      db.all(dataSql, [...values, pageSize, offset], (err2, rows) => {
        if (err2) reject(err2);
        else resolve({
          total: countResult.total,
          page: Number(page),
          pageSize: Number(pageSize),
          totalPages: Math.ceil(countResult.total / pageSize),
          data: rows
        });
      });
    });
  });
};

/**
 * 获取所有日志分类列表
 */
export const getCategories = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT DISTINCT category FROM system_logs ORDER BY category`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows.map(r => r.category));
    });
  });
};

/**
 * 获取日志统计信息
 */
export const getLogStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
        SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) as warnCount,
        SUM(CASE WHEN level = 'success' THEN 1 ELSE 0 END) as successCount,
        SUM(CASE WHEN level = 'info' THEN 1 ELSE 0 END) as infoCount,
        MIN(timestamp) as firstLog,
        MAX(timestamp) as lastLog
      FROM system_logs
    `;
    db.get(sql, [], (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

/**
 * 清空日志
 */
export const clearLogs = () => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM system_logs', [], (err) => {
      if (err) reject(err);
      else resolve({ cleared: true });
    });
  });
};

/**
 * 按日期获取算法结果列表（用于日志迁移兼容）
 */
export const getResultsByDate = (dateStr) => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM system_logs WHERE date(timestamp) = date(?) AND mode IS NOT NULL AND mode != '' ORDER BY timestamp DESC`;
    db.all(sql, [dateStr], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取所有算法结果（用于日志迁移）
 */
export const getAllResults = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM system_logs WHERE mode IS NOT NULL AND mode != '' ORDER BY timestamp ASC`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取每日日志统计（用于曲线图）
 * 返回最近 N 天的每日 错误数、警告数、成功数、总日志数
 */
export const getDailyStats = (days = 7) => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        date(timestamp) as date,
        COUNT(*) as total,
        SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
        SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) as warnCount,
        SUM(CASE WHEN level = 'success' THEN 1 ELSE 0 END) as successCount,
        SUM(CASE WHEN level = 'info' THEN 1 ELSE 0 END) as infoCount
      FROM system_logs
      WHERE timestamp >= date('now', '-${days} days', 'utc', '+8 hours')
      GROUP BY date(timestamp)
      ORDER BY date(timestamp) ASC
    `;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取所有有记录的日期列表（算法结果）
 */
export const getDatesWithResults = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT DISTINCT date(timestamp) as date FROM system_logs WHERE mode IS NOT NULL AND mode != '' ORDER BY date DESC`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows.map(r => r.date));
    });
  });
};
