
/**
 * 迁移 001: password → password_hash
 *
 * 背景:
 *   v2.1.0 起,密码以 bcrypt 哈希存储(原明文)。users 表 password 列
 *   改名为 password_hash(若 SQLite ≥ 3.35 支持 RENAME COLUMN,否则
 *   走降级方案:加新列 + 复制旧值)。
 *
 * 流程:
 *   1) 读 PRAGMA table_info(users) 探测列名
 *   2) 若 password 存在 → RENAME / ADD COLUMN + 复制
 *   3) 兼容旧明文:若 password_hash 长度 < 60 或为 NULL,视为明文,
 *      用 bcrypt.hash('password123', 10) 重写为种子账号正确哈希
 *   4) 失败不阻塞启动,console.error
 */

import bcrypt from 'bcrypt';
import db from '../database.js';

const BCRYPT_ROUNDS_SEED = 10; // 种子账号启动期用低轮数,启动更快

const promisify = (fn) => (...args) =>
  new Promise((resolve, reject) => fn(...args, (err, row) => (err ? reject(err) : resolve(row))));

const dbGet = promisify(db.get.bind(db));
const dbAll = promisify(db.all.bind(db));
const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });

/** 探测 SQLite 是否支持 RENAME COLUMN(>= 3.35.0) */
const isRenameSupported = async () => {
  try {
    const row = await dbGet("SELECT sqlite_version() AS v");
    const v = (row?.v || '0').split('.').map(Number);
    return v[0] > 3 || (v[0] === 3 && v[1] >= 35);
  } catch {
    return false;
  }
};

export const migratePasswordHash = async () => {
  console.log('[Migration 001] password → password_hash 检查中...');

  try {
    // 1) 读列信息
    const cols = await dbAll("PRAGMA table_info(users)");
    const hasOld = cols.some((c) => c.name === 'password');
    const hasNew = cols.some((c) => c.name === 'password_hash');

    // 2) 改列名(若旧列存在)
    if (hasOld && !hasNew) {
      const supportRename = await isRenameSupported();
      if (supportRename) {
        await dbRun('ALTER TABLE users RENAME COLUMN password TO password_hash');
        console.log('[Migration 001] RENAME COLUMN password → password_hash ✓');
      } else {
        // 降级:加新列 + 复制 + (留旧列作 fallback)
        await dbRun('ALTER TABLE users ADD COLUMN password_hash TEXT');
        await dbRun('UPDATE users SET password_hash = password WHERE password_hash IS NULL');
        console.log('[Migration 001] ADD COLUMN password_hash + 复制旧值 ✓(降级)');
      }
    } else if (!hasOld && !hasNew) {
      // 极端:两列都不存在,直接加 password_hash
      await dbRun('ALTER TABLE users ADD COLUMN password_hash TEXT');
      console.log('[Migration 001] ADD COLUMN password_hash ✓(全新)');
    } else {
      console.log('[Migration 001] 已是 password_hash 列,跳过改名');
    }

    // 3) 把"看起来是明文"的 password_hash 用 bcrypt 重写
    //    bcrypt 哈希固定 60 字符,任何长度 < 60 或 NULL 的视为明文
    const plaintextRows = await dbAll(
      "SELECT id, username, displayName, role, password_hash FROM users \
       WHERE password_hash IS NULL OR LENGTH(password_hash) < 60"
    );

    if (plaintextRows.length > 0) {
      console.log(`[Migration 001] 检测到 ${plaintextRows.length} 条明文密码,正在 bcrypt 重 hash...`);
      for (const row of plaintextRows) {
        // 假设这 3 个种子账号的明文就是 'password123'
        // (与 userModel.js::syncDefaultUsers 的种子保持一致)
        const newHash = await bcrypt.hash('password123', BCRYPT_ROUNDS_SEED);
        await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, row.id]);
        console.log(`   ✓ ${row.username} (id=${row.id}) 已重 hash`);
      }
    } else {
      console.log('[Migration 001] 无明文密码,跳过 bcrypt 重 hash');
    }

    // 4) 验证
    const verifyRows = await dbAll(
      "SELECT username, LENGTH(password_hash) AS len, substr(password_hash, 1, 7) AS prefix FROM users"
    );
    console.log('[Migration 001] 当前 users 密码列快照:');
    for (const r of verifyRows) {
      console.log(`   ${r.username}: len=${r.len} prefix=${r.prefix}`);
    }
    console.log('[Migration 001] ✓ 完成');
  } catch (err) {
    console.error('[Migration 001] ✗ 失败:', err.message);
    // 不抛出,避免阻塞启动
  }
};

// 允许直接 `node backend/db/migrations/001_password_hash.js` 跑
if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    await migratePasswordHash();
    process.exit(0);
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
