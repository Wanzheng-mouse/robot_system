/**
 * 日志数据迁移脚本
 * 将旧的 system_logs 表迁移到新的 system_logs_v2 表
 *
 * 执行方式: node migrateLogV2.js
 */

import { createDatabase } from './database.js';

const oldDb = createDatabase('system_logs.db');
const newDb = createDatabase('system_logs_v2.db');

/**
 * 获取北京时间戳
 */
function getBeijingTimestamp() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bjTime = new Date(utc + 8 * 3600000);
  return bjTime.toISOString().replace('T', ' ').split('.')[0];
}

/**
 * 初始化新表结构
 */
function initNewTable() {
  return new Promise((resolve, reject) => {
    newDb.serialize(() => {
      // 创建新表
      newDb.run(`
        CREATE TABLE IF NOT EXISTS system_logs (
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
          algo_image      TEXT
        )
      `);

      // 创建索引
      newDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_timestamp ON system_logs(timestamp)`);
      newDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_level ON system_logs(level)`);
      newDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_category ON system_logs(category)`);
      newDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_event_type ON system_logs(event_type)`);

      // 创建 event_data 索引（用于 JSON 查询）
      newDb.run(`CREATE INDEX IF NOT EXISTS idx_logs_event_data ON system_logs(event_data)`);

      console.log('[Migration] 新表 system_logs_v2 初始化完成');
      resolve();
    });
  });
}

/**
 * 从旧表读取所有数据
 */
function readOldData() {
  return new Promise((resolve, reject) => {
    oldDb.all(`SELECT * FROM system_logs ORDER BY timestamp ASC`, [], (err, rows) => {
      if (err) {
        reject(err);
      } else {
        console.log(`[Migration] 读取到 ${rows.length} 条旧日志`);
        resolve(rows);
      }
    });
  });
}

/**
 * 根据 category 推断 event_type
 */
function inferEventType(category, message) {
  const catLower = (category || '').toLowerCase();
  const msgLower = (message || '').toLowerCase();

  if (catLower.includes('机械臂') || msgLower.includes('robot') || msgLower.includes('关节') || msgLower.includes('夹爪')) {
    return 'robot';
  }
  if (catLower.includes('任务')) {
    return 'task';
  }
  if (catLower.includes('目标检测') || catLower.includes('目标分割') || catLower.includes('目标选择') || catLower.includes('算法')) {
    return 'algorithm';
  }
  if (catLower.includes('用户') || msgLower.includes('登录') || msgLower.includes('登出')) {
    return 'user';
  }
  if (catLower.includes('告警') || catLower.includes('异常') || catLower.includes('错误')) {
    return 'alarm';
  }
  return 'system';
}

/**
 * 构建 event_data JSON
 */
function buildEventData(row) {
  const data = {};

  // 如果有 mode/result/metric/img_base64，加入 event_data
  if (row.mode) {
    data.algo_mode = row.mode;
  }
  if (row.result) {
    data.algo_result = row.result;
  }
  if (row.metric) {
    data.algo_metric = row.metric;
  }

  return data;
}

/**
 * 执行数据迁移
 */
async function migrate() {
  console.log('[Migration] 开始迁移日志数据...');
  console.log('[Migration] 时间:', getBeijingTimestamp());

  try {
    // 1. 初始化新表
    await initNewTable();

    // 2. 读取旧数据
    const oldRows = await readOldData();

    if (oldRows.length === 0) {
      console.log('[Migration] 没有旧数据需要迁移');
      return;
    }

    // 3. 执行迁移
    let migrated = 0;
    let skipped = 0;

    const insertSql = `
      INSERT INTO system_logs (event_type, level, category, message, operator, timestamp, event_data, algo_name, algo_mode, algo_result, algo_metric, algo_image)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    for (const row of oldRows) {
      const eventType = inferEventType(row.category, row.message);
      const eventData = buildEventData(row);
      const timestamp = row.timestamp || getBeijingTimestamp();

      try {
        newDb.run(insertSql, [
          eventType,
          row.level || 'info',
          row.category || '系统',
          row.message || '',
          row.operator || '',
          timestamp,
          JSON.stringify(eventData),
          row.algo_name || null,
          row.algo_mode || null,
          row.algo_result || null,
          row.algo_metric || null,
          row.algo_image || null
        ], function(err) {
          if (err) {
            console.error(`[Migration] 迁移 ID ${row.id} 失败:`, err.message);
            skipped++;
          }
        });
        migrated++;
      } catch (e) {
        skipped++;
      }
    }

    // 等待所有插入完成
    await new Promise(resolve => {
      newDb.run('SELECT COUNT(*) as count', [], () => resolve());
    });

    console.log(`[Migration] 迁移完成: 成功 ${migrated}, 跳过 ${skipped}`);

    // 4. 验证
    newDb.get(`SELECT COUNT(*) as total FROM system_logs`, [], (err, row) => {
      if (!err) {
        console.log(`[Migration] 新表共有 ${row.total} 条日志`);
      }
    });

    // 5. 输出统计
    console.log('\n[Migration] 按 event_type 统计:');
    newDb.all(`SELECT event_type, COUNT(*) as count FROM system_logs GROUP BY event_type`, [], (err, rows) => {
      if (!err) {
        rows.forEach(r => console.log(`  ${r.event_type}: ${r.count}`));
      }
      console.log('\n[Migration] 迁移脚本执行完成');
      process.exit(0);
    });

  } catch (err) {
    console.error('[Migration] 迁移失败:', err);
    process.exit(1);
  }
}

// 执行迁移
migrate();