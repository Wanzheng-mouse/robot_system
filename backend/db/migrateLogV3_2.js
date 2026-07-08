/**
 * V3.2 迁移脚本：
 *   1. 追加 ts_month 列（已在 logModel.init() 幂等 ALTER，此处 await 二次确认）
 *   2. 创建 idx_logs_ts_month 索引
 *   3. 回填 ts_month = substr(ts_day, 1, 7)
 *   4. 重命名 algorithm/select 子分类：'目标选择' → '算法模块'
 *      - 同步 event_sub_type_registry
 *      - 同步历史 system_logs.category
 *
 * 与 migrateLogV3.js 共享同一 db 连接，保证 schema 可见。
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

async function indexExists(table, idxName) {
  const rows = await all(`PRAGMA index_list('${table}')`);
  return rows.some(r => r.name === idxName);
}

export const migrateLogV3_2 = async () => {
  console.log('[Migration] V3.2 开始检查/扩展 system_logs 表...');

  // 1) ts_month 列（幂等）
  if (!(await columnExists('system_logs', 'ts_month'))) {
    await run(`ALTER TABLE system_logs ADD COLUMN ts_month TEXT`);
    console.log('[Migration] V3.2 添加列: ts_month');
  }

  // 2) 索引（幂等）
  if (!(await indexExists('system_logs', 'idx_logs_ts_month'))) {
    await run(`CREATE INDEX idx_logs_ts_month ON system_logs(ts_month, event_type)`);
    console.log('[Migration] V3.2 创建索引: idx_logs_ts_month');
  }

  // 3) 回填 ts_month
  const nullMonth = await get(`SELECT COUNT(*) as c FROM system_logs WHERE ts_month IS NULL OR ts_month = ''`);
  if (nullMonth.c > 0) {
    await run(`UPDATE system_logs SET ts_month = substr(ts_day, 1, 7) WHERE ts_month IS NULL OR ts_month = ''`);
    console.log(`[Migration] V3.2 回填 ts_month: ${nullMonth.c} 行`);
  }

  // 4) 重命名 algorithm/select 子分类（注册表 + 历史 category 字段）
  const regUpdate = await run(
    `UPDATE event_sub_type_registry
       SET label_zh = '算法模块'
     WHERE event_type = 'algorithm' AND sub_type = 'select' AND label_zh = '目标选择'`
  );
  if (regUpdate.changes > 0) {
    console.log(`[Migration] V3.2 注册表更新: ${regUpdate.changes} 行 (algorithm/select → 算法模块)`);
  }

  const catUpdate = await run(
    `UPDATE system_logs
       SET category = '算法模块'
     WHERE event_type = 'algorithm' AND sub_type = 'select' AND category = '目标选择'`
  );
  if (catUpdate.changes > 0) {
    console.log(`[Migration] V3.2 历史日志 category 更新: ${catUpdate.changes} 行`);
  }

  // 5) 校验
  const remaining = await get(`SELECT COUNT(*) as c FROM system_logs WHERE category = '目标选择'`);
  if (remaining.c > 0) {
    console.warn(`[Migration] V3.2 ⚠️ 仍有 ${remaining.c} 条历史日志 category = '目标选择'，请检查`);
  } else {
    console.log('[Migration] V3.2 ✓ 全部历史日志已迁移至新名称');
  }

  console.log('[Migration] V3.2 完成');
};

export default migrateLogV3_2;
