/**
 * V3 迁移脚本：确保 V3 列存在 + 回填数据 + 创建索引
 *
 * 使用 logModel 的同一个数据库连接（避免跨连接 schema 不可见）。
 * init() 已火抛 ALTER TABLE，但可能未执行完；
 * 此脚本用 await 再次确保列存在，保证后续 SQL 不报错。
 */

import logModelDb from './logModel.js';

const db = logModelDb;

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
      resolve(rows);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row);
    });
  });
}

async function columnExists(table, col) {
  const rows = await all(`PRAGMA table_info('${table}')`);
  return rows.some(r => r.name === col);
}

const NEW_COLUMNS = [
  { name: 'sub_type',  ddl: `ALTER TABLE system_logs ADD COLUMN sub_type  TEXT NOT NULL DEFAULT 'general'` },
  { name: 'ts_day',    ddl: `ALTER TABLE system_logs ADD COLUMN ts_day    TEXT` },
  { name: 'ts_hour',   ddl: `ALTER TABLE system_logs ADD COLUMN ts_hour   TEXT` },
  { name: 'ts_minute', ddl: `ALTER TABLE system_logs ADD COLUMN ts_minute TEXT` }
];

const NEW_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_logs_event_sub_type ON system_logs(event_type, sub_type)`,
  `CREATE INDEX IF NOT EXISTS idx_logs_ts_day         ON system_logs(ts_day, event_type)`,
  `CREATE INDEX IF NOT EXISTS idx_logs_ts_hour        ON system_logs(ts_hour, event_type)`
];

/**
 * 一次性回填 sub_type：从 category 文本与 event_type 启发式推导
 * 与 migrateLogV2.js 的 inferEventType 同形仿写
 */
const BACKFILL_SQL = `
  UPDATE system_logs SET
    sub_type  = CASE
      WHEN event_type = 'algorithm' AND category LIKE '%目标检测%' THEN 'detect'
      WHEN event_type = 'algorithm' AND category LIKE '%目标选择%' THEN 'select'
      WHEN event_type = 'algorithm' AND category LIKE '%目标分割%' THEN 'segment'
      WHEN event_type = 'algorithm'                          THEN 'result'
      WHEN event_type = 'robot'                              THEN 'control'
      WHEN event_type = 'task'                               THEN 'manage'
      WHEN event_type = 'user'                               THEN 'operate'
      WHEN event_type = 'alarm'                              THEN 'fault'
      WHEN event_type = 'system' AND category LIKE '%模型%'  THEN 'model'
      WHEN event_type = 'system' AND category LIKE '%训练%'  THEN 'training'
      ELSE 'general'
    END,
    ts_day    = substr(timestamp, 1, 10),
    ts_hour   = substr(timestamp, 1, 13),
    ts_minute = substr(timestamp, 1, 16)
  WHERE sub_type = 'general' OR sub_type IS NULL OR ts_day IS NULL
`;

export const migrateLogV3 = async () => {
  console.log('[Migration] V3 开始检查/扩展 system_logs 表...');

  // 1) 确保 V3 列存在（同连接 + await，保证后续 SQL 不报 no such column）
  for (const col of NEW_COLUMNS) {
    const exists = await columnExists('system_logs', col.name);
    if (!exists) {
      await run(col.ddl);
      console.log(`[Migration] V3 添加列: ${col.name}`);
    }
  }

  // 2) 创建索引（IF NOT EXISTS 幂等）
  for (const idx of NEW_INDEXES) {
    await run(idx);
  }
  console.log('[Migration] V3 索引就绪');

  // 3) 回填 sub_type / ts_day / ts_hour / ts_minute
  const before = await get(`SELECT COUNT(*) as c FROM system_logs WHERE sub_type = 'general' OR ts_day IS NULL`);
  await run('BEGIN');
  try {
    await run(BACKFILL_SQL);
    await run('COMMIT');
  } catch (e) {
    await run('ROLLBACK');
    throw e;
  }
  const after = await get(`SELECT COUNT(*) as c FROM system_logs WHERE sub_type = 'general'`);
  console.log(`[Migration] V3 回填完成：剩余 general=${after.c}（应接近 0）`);

  // 4) 打印分组概览
  const groups = await all(`
    SELECT event_type, sub_type, COUNT(*) as cnt
    FROM system_logs
    GROUP BY event_type, sub_type
    ORDER BY event_type, sub_type
  `);
  console.log('[Migration] V3 当前 event_type × sub_type 分布:');
  for (const g of groups) {
    console.log(`   (${g.event_type}, ${g.sub_type}) → ${g.cnt}`);
  }

  console.log('[Migration] V3 完成 ✓');
};

// 允许直接 `node backend/db/migrateLogV3.js` 跑
if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    const logModel = await import('./logModel.js');
    logModel.init();
    // 等待 init 队列中的 CREATE TABLE 完成
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    await migrateLogV3();
    process.exit(0);
  })().catch((err) => {
    console.error('[Migration] V3 失败:', err);
    process.exit(1);
  });
}

