import { createDatabase } from './database.js';

// 日志使用独立数据库（新版本）
const db = createDatabase('system_logs_v2.db');

// 防止 Statement error 事件未被捕获导致进程崩溃
db.on('error', (err) => {
  console.error('[DB] 未捕获的数据库错误:', err.message);
});

/**
 * 初始化系统日志表（新版本）
 *
 * 注意：对已有旧表用 ALTER TABLE 做幂等扩展。
 * 直接 fire-and-forget 而非先 PRAGMA 判断再 ALTER，
 * 因为 callback 异步排队会晚于后续操作，导致写入时列仍不存在。
 * "duplicate column name" 错误被 callback 吞噬即可。
 */
export const init = () => {
  db.run(`CREATE TABLE IF NOT EXISTS system_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type      TEXT NOT NULL DEFAULT 'system',
    level           TEXT NOT NULL DEFAULT 'info',
    category        TEXT NOT NULL DEFAULT '系统',
    message         TEXT NOT NULL,
    operator        TEXT DEFAULT '',
    timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP,
    event_data      TEXT DEFAULT '{}',
    algo_name       TEXT,
    algo_mode       TEXT,
    algo_result     TEXT,
    algo_metric     TEXT,
    algo_image      TEXT,
    sub_type        TEXT NOT NULL DEFAULT 'general',
    ts_day          TEXT,
    ts_hour         TEXT,
    ts_minute       TEXT,
    ts_month        TEXT
  )`);

  // 幂等扩展：直接尝试加 V3 列，已存在则忽略
  const V3_DDLS = [
    `ALTER TABLE system_logs ADD COLUMN sub_type  TEXT NOT NULL DEFAULT 'general'`,
    `ALTER TABLE system_logs ADD COLUMN ts_day    TEXT`,
    `ALTER TABLE system_logs ADD COLUMN ts_hour   TEXT`,
    `ALTER TABLE system_logs ADD COLUMN ts_minute TEXT`,
    `ALTER TABLE system_logs ADD COLUMN ts_month  TEXT`
  ];
  for (const ddl of V3_DDLS) {
    db.run(ddl, [], function (err) {
      if (err && !err.message.includes('duplicate column name')) {
        console.error('[DB] 添加列失败:', err.message);
      }
    });
  }

  // 创建索引加速查询
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON system_logs(timestamp)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_level ON system_logs(level)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_category ON system_logs(category)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_event_type ON system_logs(event_type)`);
  // V3 新增：分层筛选 + 时间桶索引
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_event_sub_type ON system_logs(event_type, sub_type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_ts_day         ON system_logs(ts_day, event_type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_ts_hour        ON system_logs(ts_hour, event_type)`);
  // V3.2 新增：月聚合索引（季度/年度趋势图）
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_ts_month       ON system_logs(ts_month, event_type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_logs_algorithm_day_time ON system_logs(event_type, ts_day, timestamp DESC)`);

  db.run(`
    UPDATE system_logs
    SET
      ts_day = COALESCE(NULLIF(ts_day, ''), substr(timestamp, 1, 10)),
      ts_hour = COALESCE(NULLIF(ts_hour, ''), substr(timestamp, 1, 13)),
      ts_minute = COALESCE(NULLIF(ts_minute, ''), substr(timestamp, 1, 16)),
      ts_month = COALESCE(NULLIF(ts_month, ''), substr(timestamp, 1, 7))
    WHERE ts_day IS NULL OR ts_day = ''
       OR ts_hour IS NULL OR ts_hour = ''
       OR ts_minute IS NULL OR ts_minute = ''
       OR ts_month IS NULL OR ts_month = ''
  `);

  // V3 新增：事件类型 → 子分类注册表
  db.run(`CREATE TABLE IF NOT EXISTS event_sub_type_registry (
    event_type    TEXT NOT NULL,
    sub_type      TEXT NOT NULL,
    label_zh      TEXT NOT NULL,
    default_level TEXT NOT NULL DEFAULT 'info',
    sort_order    INTEGER NOT NULL DEFAULT 0,
    enabled       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (event_type, sub_type)
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_registry_event_type ON event_sub_type_registry(event_type, enabled)`);
};

/**
 * 获取北京时间戳
 */
export function getBeijingTimestamp() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bjTime = new Date(utc + 8 * 3600000);
  // 不使用 toISOString()：它会按 UTC 输出，导致保存到溯源记录的时间比界面 SYNC 的北京时间少 8 小时。
  // 这里手动拼接北京时间字符串，保证后端日志时间与前端 SYNC(BJ) 显示保持一致。
  const YYYY = bjTime.getFullYear();
  const MM = String(bjTime.getMonth() + 1).padStart(2, '0');
  const DD = String(bjTime.getDate()).padStart(2, '0');
  const hh = String(bjTime.getHours()).padStart(2, '0');
  const mm = String(bjTime.getMinutes()).padStart(2, '0');
  const ss = String(bjTime.getSeconds()).padStart(2, '0');
  return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
}

/**
 * 写入一条系统日志（统一接口）
 * @param {Object} data - 日志数据
 * @param {string} data.event_type - 事件类型: system/robot/task/algorithm/alarm/user
 * @param {string} data.level - 日志级别: debug/info/success/warn/error
 * @param {string} data.category - 分类
 * @param {string} data.message - 消息内容
 * @param {string} data.operator - 操作者
 * @param {Object} data.event_data - 扩展数据（JSON对象）
 */
export const write = (data) => {
  return new Promise((resolve, reject) => {
    const bjTimestamp = getBeijingTimestamp();
    const eventData = typeof data.event_data === 'object' ? JSON.stringify(data.event_data) : (data.event_data || '{}');

    const sql = `
      INSERT INTO system_logs (
        event_type, level, category, message, operator, timestamp, event_data,
        algo_name, algo_mode, algo_result, algo_metric, algo_image,
        sub_type, ts_day, ts_hour, ts_minute, ts_month
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    db.run(sql, [
      data.event_type || 'system',
      data.level || 'info',
      data.category || '系统',
      data.message || '',
      data.operator || '',
      bjTimestamp,
      eventData,
      data.algo_name || null,
      data.algo_mode || null,
      data.algo_result || null,
      data.algo_metric || null,
      data.algo_image || null,
      data.sub_type || 'general',
      bjTimestamp.slice(0, 10),    // ts_day    = 'YYYY-MM-DD'
      bjTimestamp.slice(0, 13),    // ts_hour   = 'YYYY-MM-DD HH'
      bjTimestamp.slice(0, 16),    // ts_minute = 'YYYY-MM-DD HH:MM'
      bjTimestamp.slice(0, 7)      // ts_month  = 'YYYY-MM'  (V3.2)
    ], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, timestamp: bjTimestamp });
    });
  });
};

/**
 * 保存算法结果（兼容旧接口）
 */
export const saveResult = (data) => {
  return new Promise((resolve, reject) => {
    const bjTimestamp = data.timestamp || getBeijingTimestamp();
    const eventData = {
      algo_name: data.algo_name || data.category || '',
      algo_mode: data.mode || '',
      algo_result: data.result || '',
      algo_metric: data.metric || '',
      ...(data.event_data || {})
    };

    const sql = `
      INSERT INTO system_logs (
        event_type, level, category, message, operator, timestamp, event_data,
        algo_name, algo_mode, algo_result, algo_metric, algo_image,
        sub_type, ts_day, ts_hour, ts_minute, ts_month
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    db.run(sql, [
      'algorithm',
      data.level || 'info',
      data.category || '算法结果',
      data.result || data.message || '',
      data.operator || '',
      bjTimestamp,
      JSON.stringify(eventData),
      data.algo_name || null,
      data.mode || null,
      data.result || null,
      data.metric || null,
      data.img_base64 || null,
      data.sub_type || 'result',
      bjTimestamp.slice(0, 10),
      bjTimestamp.slice(0, 13),
      bjTimestamp.slice(0, 16),
      bjTimestamp.slice(0, 7)
    ], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  });
};

/**
 * 兼容旧接口：写入一条系统日志
 * @deprecated 请使用 writeTyped() (services/logService) 或 write()
 */
export const saveLog = (data) => {
  return write({
    event_type: 'system',
    level: data.level,
    category: data.category,
    message: data.message,
    operator: data.operator,
    sub_type: 'system',
    event_data: {}
  });
};

/**
 * 查询日志列表（支持多条件筛选）
 */
export const query = (params = {}) => {
  return new Promise((resolve, reject) => {
    const {
      event_type,
      sub_type,
      level,
      category,
      keyword,
      startDate,
      endDate,
      page = 1,
      pageSize = 50,
      sort = 'timestamp',
      order = 'desc'
    } = params;

    const conditions = [];
    const values = [];

    if (event_type && event_type !== 'all') {
      // 支持多个 event_type 逗号分隔
      const types = event_type.split(',').map(t => t.trim());
      if (types.length === 1) {
        conditions.push('event_type = ?');
        values.push(types[0]);
      } else {
        conditions.push(`event_type IN (${types.map(() => '?').join(',')})`);
        values.push(...types);
      }
    }

    if (sub_type && sub_type !== 'all') {
      // 镜像 event_type 的 IN-list 模式
      const subs = sub_type.split(',').map(s => s.trim());
      if (subs.length === 1) {
        conditions.push('sub_type = ?');
        values.push(subs[0]);
      } else {
        conditions.push(`sub_type IN (${subs.map(() => '?').join(',')})`);
        values.push(...subs);
      }
    }

    if (level && level !== 'all') {
      conditions.push('level = ?');
      values.push(level);
    }

    if (category && category !== 'all') {
      conditions.push('category = ?');
      values.push(category);
    }

    if (keyword) {
      conditions.push('(message LIKE ? OR event_data LIKE ?)');
      values.push(`%${keyword}%`, `%${keyword}%`);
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

    // 验证排序字段
    const validSorts = ['timestamp', 'level', 'event_type', 'category', 'sub_type'];
    const sortField = validSorts.includes(sort) ? sort : 'timestamp';
    const sortOrder = order === 'asc' ? 'ASC' : 'DESC';

    // 查询总数
    const countSql = `SELECT COUNT(*) as total FROM system_logs ${whereClause}`;
    db.get(countSql, values, (err, countResult) => {
      if (err) { reject(err); return; }

      // 查询数据
      const dataSql = `SELECT * FROM system_logs ${whereClause} ORDER BY ${sortField} ${sortOrder} LIMIT ? OFFSET ?`;
      db.all(dataSql, [...values, pageSize, offset], (err2, rows) => {
        if (err2) reject(err2);
        else {
          // 解析 event_data JSON
          const parsedRows = rows.map(row => ({
            ...row,
            event_data: row.event_data ? JSON.parse(row.event_data) : {}
          }));
          resolve({
            total: countResult.total,
            page: Number(page),
            pageSize: Number(pageSize),
            totalPages: Math.ceil(countResult.total / pageSize),
            data: parsedRows
          });
        }
      });
    });
  });
};

/**
 * 获取单条日志详情
 */
export const getById = (id) => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM system_logs WHERE id = ?`;
    db.get(sql, [id], (err, row) => {
      if (err) reject(err);
      else if (!row) resolve(null);
      else {
        resolve({
          ...row,
          event_data: row.event_data ? JSON.parse(row.event_data) : {}
        });
      }
    });
  });
};

/**
 * 获取所有日志分类列表
 * @param {string} [eventType] - 可选，按事件类型过滤
 */
export const getCategories = (eventType) => {
  return new Promise((resolve, reject) => {
    if (eventType && eventType !== 'all') {
      const sql = `SELECT DISTINCT category FROM system_logs WHERE event_type = ? ORDER BY category`;
      db.all(sql, [eventType], (err, rows) => {
        if (err) reject(err);
        else resolve(rows.map(r => r.category));
      });
    } else {
      const sql = `SELECT DISTINCT category FROM system_logs ORDER BY category`;
      db.all(sql, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows.map(r => r.category));
      });
    }
  });
};

/**
 * 获取所有事件类型（从注册表读取，确保即使尚无日志也能返回完整列表）
 */
export const getEventTypes = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT DISTINCT event_type FROM event_sub_type_registry
                 WHERE enabled = 1 ORDER BY event_type`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows.map(r => r.event_type));
    });
  });
};

/**
 * 获取完整的事件类型注册表（含子分类）
 * 格式: [{event_type, label_zh, sort_order, sub_types: [...]}]
 */
export const getEventTypeRegistry = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT event_type, sub_type, label_zh, default_level, sort_order
                 FROM event_sub_type_registry
                 WHERE enabled = 1
                 ORDER BY sort_order, sub_type`;
    db.all(sql, [], (err, rows) => {
      if (err) return reject(err);
      const byType = new Map();
      for (const r of rows) {
        if (!byType.has(r.event_type)) byType.set(r.event_type, []);
        byType.get(r.event_type).push({
          sub_type: r.sub_type,
          label_zh: r.label_zh,
          default_level: r.default_level,
          sort_order: r.sort_order
        });
      }
      const result = [];
      for (const [event_type, sub_types] of byType) {
        // 借用第一个 sub_type 的 sort_order 作为事件类型排序依据
        const sort_order = sub_types[0]?.sort_order ?? 0;
        const firstSub = sub_types[0];
        result.push({
          event_type,
          label_zh: firstSub ? firstSub.label_zh : event_type,
          sort_order,
          sub_types
        });
      }
      // 按 sort_order 升序，再按 event_type 字典序
      result.sort((a, b) => (a.sort_order - b.sort_order) || a.event_type.localeCompare(b.event_type));
      resolve(result);
    });
  });
};

/**
 * 获取指定事件类型下的子分类
 * @param {string} eventType
 * @returns {Promise<Array<{sub_type, label_zh, default_level, sort_order}>>}
 */
export const getSubTypes = (eventType) => {
  return new Promise((resolve, reject) => {
    if (!eventType) return resolve([]);
    const sql = `SELECT sub_type, label_zh, default_level, sort_order
                 FROM event_sub_type_registry
                 WHERE event_type = ? AND enabled = 1
                 ORDER BY sort_order, sub_type`;
    db.all(sql, [eventType], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 灌入注册表种子数据（幂等，使用 INSERT OR IGNORE）
 * 数据源：基于现有 category 词汇表
 */
export const seedRegistry = () => {
  const SEEDS = [
    // event_type, sub_type,    label_zh,   default_level, sort_order
    ['system',    'system',    '系统',     'info',   10],
    ['system',    'model',     '模型管理', 'info',   20],
    ['system',    'training',  '训练管理', 'info',   30],
    ['system',    'general',   '其他系统', 'info',   99],

    ['robot',     'control',   '机械臂控制', 'info',  10],
    ['robot',     'general',   '其他机械臂', 'info',  99],

    ['task',      'manage',    '任务管理', 'info',   10],
    ['task',      'general',   '其他任务', 'info',   99],

    ['algorithm', 'detect',    '目标检测', 'info',   10],
    ['algorithm', 'select',    '算法模块', 'info',   20],
    ['algorithm', 'segment',   '目标分割', 'info',   30],
    ['algorithm', 'pose',      '姿态估计', 'info',   40],
    ['algorithm', 'result',    '算法结果', 'success', 50],
    ['algorithm', 'general',   '其他算法', 'info',   99],

    ['alarm',     'fault',     '设备告警', 'warn',   10],
    ['alarm',     'general',   '其他告警', 'warn',   99],

    ['user',      'operate',   '用户操作', 'info',   10],
    ['user',      'general',   '其他用户', 'info',   99]
  ];
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO event_sub_type_registry
         (event_type, sub_type, label_zh, default_level, sort_order, enabled)
         VALUES (?, ?, ?, ?, ?, 1)`
      );
      for (const row of SEEDS) {
        stmt.run(row, function (err) {
          if (err) console.error('[DB] seedRegistry 写入失败:', err.message);
        });
      }
      stmt.finalize((err) => {
        if (err) reject(err);
        else resolve({ inserted: SEEDS.length });
      });
    });
  });
};

/**
 * 获取日志统计信息
 * @param {string} [eventType] - 可选，按事件类型过滤
 */
export const getStats = (eventType) => {
  return new Promise((resolve, reject) => {
    const baseSelect = `
      COUNT(*) as total,
      SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
      SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) as warnCount,
      SUM(CASE WHEN level = 'success' THEN 1 ELSE 0 END) as successCount,
      SUM(CASE WHEN level = 'info' THEN 1 ELSE 0 END) as infoCount,
      SUM(CASE WHEN level = 'debug' THEN 1 ELSE 0 END) as debugCount,
      MIN(timestamp) as firstLog,
      MAX(timestamp) as lastLog
    `;
    if (eventType && eventType !== 'all') {
      const sql = `SELECT ${baseSelect} FROM system_logs WHERE event_type = ?`;
      db.get(sql, [eventType], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    } else {
      const sql = `SELECT ${baseSelect} FROM system_logs`;
      db.get(sql, [], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    }
  });
};

/**
 * 获取分类统计
 * @param {string} [eventType] - 可选，按事件类型过滤
 */
export const getCategoryStats = (eventType) => {
  return new Promise((resolve, reject) => {
    const baseSelect = `
      category,
      COUNT(*) as count,
      SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
      SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) as warnCount
    `;
    if (eventType && eventType !== 'all') {
      const sql = `SELECT ${baseSelect} FROM system_logs WHERE event_type = ?
                   GROUP BY category ORDER BY count DESC`;
      db.all(sql, [eventType], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    } else {
      const sql = `SELECT ${baseSelect} FROM system_logs
                   GROUP BY category ORDER BY count DESC`;
      db.all(sql, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    }
  });
};

/**
 * 获取事件类型统计
 */
export const getEventTypeStats = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT
        event_type,
        COUNT(*) as count
      FROM system_logs
      GROUP BY event_type
      ORDER BY count DESC
    `;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取每日日志统计（用于曲线图）
 * @param {number} [days=7] - 最近 N 天
 * @param {string} [eventType] - 可选，按事件类型过滤
 */
export const getDailyStats = (days = 7, eventType) => {
  return new Promise((resolve, reject) => {
    const baseSelect = `
      date(timestamp) as date,
      COUNT(*) as total,
      SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
      SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) as warnCount,
      SUM(CASE WHEN level = 'success' THEN 1 ELSE 0 END) as successCount,
      SUM(CASE WHEN level = 'info' THEN 1 ELSE 0 END) as infoCount
    `;
    const baseFrom = `FROM system_logs WHERE timestamp >= date('now', '-${days} days', 'utc', '+8 hours')`;
    let sql;
    if (eventType && eventType !== 'all') {
      sql = `SELECT ${baseSelect} ${baseFrom} AND event_type = ?
             GROUP BY date(timestamp) ORDER BY date(timestamp) ASC`;
      db.all(sql, [eventType], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    } else {
      sql = `SELECT
        ${baseSelect},
        SUM(CASE WHEN event_type = 'algorithm' THEN 1 ELSE 0 END) as algoCount,
        SUM(CASE WHEN event_type = 'robot' THEN 1 ELSE 0 END) as robotCount
        ${baseFrom}
        GROUP BY date(timestamp) ORDER BY date(timestamp) ASC`;
      db.all(sql, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    }
  });
};

/**
 * 获取按 sub_type 聚合的统计（V2 环形图联动 sub_type 分布）
 * 仅在选中具体 event_type 时调用；不传 event_type 或传 'all' 返回空
 * @param {string} eventType - 必填
 */
export const getSubTypeStats = (eventType) => {
  return new Promise((resolve, reject) => {
    if (!eventType || eventType === 'all') return resolve([]);
    const sql = `
      SELECT sub_type, COUNT(*) as count
      FROM system_logs
      WHERE event_type = ?
        AND timestamp >= date('now', '-90 days', 'utc', '+8 hours')
      GROUP BY sub_type
      ORDER BY count DESC
    `;
    db.all(sql, [eventType], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * V2 通用时间桶聚合（按 granularity 切换 day/week/month）
 * 替代 getDailyStats，前端通过 granularity 参数控制粒度
 * @param {Object} params
 * @param {number} [params.days=7] - 时间窗口天数
 * @param {string} [params.eventType] - 可选，按事件类型过滤
 * @param {'day'|'week'|'month'} [params.granularity='day'] - 时间桶粒度
 */
export const getStatsByGranularity = ({ days = 7, eventType, granularity = 'day' } = {}) => {
  return new Promise((resolve, reject) => {
    let bucketExpr, selectExpr, groupExpr;
    if (granularity === 'month') {
      // ts_month 物理列（V3.2），索引 idx_logs_ts_month
      bucketExpr = 'ts_month';
      selectExpr = 'ts_month as date';
      groupExpr = 'GROUP BY ts_month';
    } else if (granularity === 'week') {
      // strftime('%Y-%W', ...) SQLite 周编号；时间下限按 days 走
      bucketExpr = "strftime('%Y-%W', timestamp, 'utc', '+8 hours')";
      selectExpr = `${bucketExpr} as date`;
      groupExpr = `GROUP BY ${bucketExpr}`;
    } else {
      bucketExpr = "date(timestamp, 'utc', '+8 hours')";
      selectExpr = `${bucketExpr} as date`;
      groupExpr = `GROUP BY ${bucketExpr}`;
    }

    const aggregateSelect = `
      ${selectExpr},
      COUNT(*) as total,
      SUM(CASE WHEN level = 'error'   THEN 1 ELSE 0 END) as errorCount,
      SUM(CASE WHEN level = 'warn'    THEN 1 ELSE 0 END) as warnCount,
      SUM(CASE WHEN level = 'success' THEN 1 ELSE 0 END) as successCount,
      SUM(CASE WHEN level = 'info'    THEN 1 ELSE 0 END) as infoCount
    `;
    const baseFrom = `FROM system_logs WHERE timestamp >= date('now', '-${days} days', 'utc', '+8 hours')`;
    let sql;
    if (eventType && eventType !== 'all') {
      sql = `SELECT ${aggregateSelect} ${baseFrom} AND event_type = ?
             ${groupExpr} ORDER BY date ASC`;
      db.all(sql, [eventType], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    } else {
      sql = `SELECT
        ${aggregateSelect},
        SUM(CASE WHEN event_type = 'algorithm' THEN 1 ELSE 0 END) as algoCount,
        SUM(CASE WHEN event_type = 'robot'     THEN 1 ELSE 0 END) as robotCount
        ${baseFrom}
        ${groupExpr} ORDER BY date ASC`;
      db.all(sql, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    }
  });
};

/**
 * 获取最近 24 小时按小时聚合的日志统计（用于 24h 时段柱图）
 * 返回 24 项，缺失的小时 total=0
 * @param {string} [eventType] - 可选，按事件类型过滤
 */
export const getHourlyStats = (eventType) => {
  return new Promise((resolve, reject) => {
    const baseSelect = `
      substr(ts_hour, 12, 2) as hour,
      COUNT(*) as total,
      SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) as errorCount,
      SUM(CASE WHEN level = 'warn'  THEN 1 ELSE 0 END) as warnCount
    `;
    // ts_hour 形如 'YYYY-MM-DD HH'，>= 24 小时前对应的小时起点
    const baseFrom = `FROM system_logs WHERE ts_hour >= strftime('%Y-%m-%d %H', 'now', '-24 hours', 'utc', '+8 hours')`;
    const sql = eventType && eventType !== 'all'
      ? `SELECT ${baseSelect} ${baseFrom} AND event_type = ? GROUP BY ts_hour ORDER BY ts_hour ASC`
      : `SELECT ${baseSelect} ${baseFrom} GROUP BY ts_hour ORDER BY ts_hour ASC`;
    const params = eventType && eventType !== 'all' ? [eventType] : [];
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      // 补齐 0~23 小时空缺（前端图表友好）
      const map = new Map(rows.map(r => [parseInt(r.hour, 10), r]));
      const filled = [];
      for (let h = 0; h < 24; h++) {
        const r = map.get(h);
        filled.push({
          hour: h,
          total: r ? r.total : 0,
          errorCount: r ? r.errorCount : 0,
          warnCount: r ? r.warnCount : 0
        });
      }
      resolve(filled);
    });
  });
};

/**
 * 清空日志
 */
export const clear = () => {
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM system_logs', [], (err) => {
      if (err) reject(err);
      else resolve({ cleared: true });
    });
  });
};

/**
 * 批量删除日志
 */
export const deleteByIds = (ids) => {
  return new Promise((resolve, reject) => {
    if (!ids || ids.length === 0) {
      return resolve({ deleted: 0 });
    }
    const placeholders = ids.map(() => '?').join(',');
    const sql = `DELETE FROM system_logs WHERE id IN (${placeholders})`;
    db.run(sql, ids, function(err) {
      if (err) reject(err);
      else resolve({ deleted: this.changes });
    });
  });
};

/**
 * 获取所有算法结果（用于日志迁移）- 兼容旧接口
 */
export const getAllResults = () => {
  return new Promise((resolve, reject) => {
    const sql = `SELECT * FROM system_logs WHERE algo_mode IS NOT NULL AND algo_mode != '' ORDER BY timestamp ASC`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

/**
 * 获取某日算法历史结果（兼容 /api/results?date=YYYY-MM-DD）
 */
export const getResultsByDate = (date, options = {}) => {
  return new Promise((resolve, reject) => {
    const day = date || getBeijingTimestamp().slice(0, 10);
    // 溯源时间下拉只需要轻量记录；选中某次运行后再按需加载 base64 图片详情。
    const includeImages = options.includeImages !== false;
    const runStartedAt = typeof options.runStartedAt === 'string' ? options.runStartedAt.trim() : '';
    const values = [day];
    const runFilter = runStartedAt
      ? `AND (event_data LIKE ? OR timestamp = ?)`
      : '';

    if (runStartedAt) {
      values.push(`%"run_started_at":"${runStartedAt}"%`, runStartedAt);
    }

    const sql = `
      SELECT
        id,
        algo_mode   as mode,
        algo_result as result,
        algo_metric as metric,
        ${includeImages ? 'algo_image' : 'NULL'} as img,
        timestamp,
        event_data
      FROM system_logs
      WHERE event_type = 'algorithm'
        AND algo_mode IS NOT NULL
        AND algo_mode != ''
        AND ts_day = ?
        ${runFilter}
      ORDER BY timestamp DESC
    `;
    db.all(sql, values, (err, rows) => {
      if (err) reject(err);
      else {
        const parsedRows = rows.map((row) => {
          let eventData = {};
          try {
            eventData = row.event_data ? JSON.parse(row.event_data) : {};
          } catch (_) {
            eventData = {};
          }

          const { event_data, ...rest } = row;
          const testResultImage = eventData.test_result_image || rest.img || null;
          return {
            ...rest,
            run_started_at: eventData.run_started_at || null,
            test_result: eventData.test_result || eventData.algo_result || rest.result || null,
            test_result_image: includeImages ? testResultImage : null,
            test_image_url: eventData.test_image_url || '/api/test-image'
          };
        });
        resolve(parsedRows);
      }
    });
  });
};

/**
 * 获取存在算法历史结果的日期列表（兼容 /api/results/dates）
 */
export const getDatesWithResults = () => {
  return new Promise((resolve, reject) => {
    const sql = `
      SELECT DISTINCT ts_day as date
      FROM system_logs
      WHERE event_type = 'algorithm'
        AND algo_mode IS NOT NULL
        AND algo_mode != ''
        AND ts_day IS NOT NULL
        AND ts_day != ''
      ORDER BY date DESC
    `;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows.map((row) => row.date));
    });
  });
};

/**
 * 清空日志（兼容旧接口）
 */
export const clearLogs = clear;

export default db;
