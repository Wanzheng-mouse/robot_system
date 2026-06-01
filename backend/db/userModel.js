
import bcrypt from 'bcrypt';
import db from './database.js';

/**
 * bcrypt 哈希轮数
 * - 12 在性能与安全间取得平衡(单次 ~200ms,不可暴力破解)
 */
const BCRYPT_ROUNDS = 12;

/**
 * 初始化表结构及种子数据(v2.1.0 兼容 password_hash)
 */
export const init = () => {
  db.serialize(() => {
    // 1) 创建表(若完全新建):直接用 password_hash 字段
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password_hash TEXT,
      displayName TEXT,
      role TEXT
    )`, (err) => {
      if (err) {
        console.error(' [Model] 创建或检查表失败:', err.message);
      } else {
        // 2) 检查 role 字段是否存在(老库迁移兼容)
        db.all("PRAGMA table_info(users)", (err, columns) => {
          if (err) return console.error(' [Model] 无法检查表结构:', err.message);

          const hasRole = columns.some(col => col.name === 'role');
          if (!hasRole) {
            console.log(' [Model] 检测到旧版数据库,执行迁移...');
            db.run("ALTER TABLE users ADD COLUMN role TEXT", (alterErr) => {
              if (alterErr) console.error(' [Model] 迁移失败:', alterErr.message);
              else syncDefaultUsers();
            });
          } else {
            syncDefaultUsers();
          }
        });
      }
    });
  });
};

/**
 * 同步默认用户信息:确保 3 个种子账号存在且为 bcrypt 哈希
 */
const syncDefaultUsers = () => {
  const defaultUsers = [
    { u: 'admin',    d: '系统管理员',  r: 'admin' },
    { u: 'operator', d: '现场操作员',  r: 'operator' },
    { u: 'engineer', d: '技术工程师',  r: 'engineer' }
  ];

  (async () => {
    for (const user of defaultUsers) {
      const newHash = await bcrypt.hash('password123', BCRYPT_ROUNDS);
      // INSERT OR IGNORE:用固定 hash 首次插入;若已存在则不覆盖
      await new Promise((resolve) => {
        db.run(
          "INSERT OR IGNORE INTO users (username, password_hash, displayName, role) VALUES (?, ?, ?, ?)",
          [user.u, newHash, user.d, user.r],
          (err) => {
            if (err) console.error(` [Model] 插入种子 ${user.u} 失败:`, err.message);
            resolve();
          }
        );
      });
      // 强制更新 role + displayName(老库兼容)
      await new Promise((resolve) => {
        db.run(
          "UPDATE users SET role = ?, displayName = ? WHERE username = ? AND (role IS NULL OR role = '')",
          [user.r, user.d, user.u],
          () => resolve()
        );
      });
    }
    console.log(' [Model] 权限系统校验完成(bcrypt 已生效)');
  })();
};

/**
 * 根据 id 获取用户完整信息(含 password_hash,供 requireAuth 内部使用)
 */
export const getUserById = (id) => {
  return new Promise((resolve, reject) => {
    const sql = "SELECT id, username, displayName, role, password_hash FROM users WHERE id = ?";
    db.get(sql, [id], (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
};

/**
 * 根据用户名+密码+角色查找用户(用于登录)
 * v2.1.0:用 bcrypt.compare 校验哈希,不再明文比较
 */
export const findUserByCredentials = (username, password, role) => {
  return new Promise((resolve, reject) => {
    const sql = "SELECT id, username, displayName, role, password_hash FROM users WHERE username = ? AND role = ?";
    db.get(sql, [username, role], async (err, row) => {
      if (err) return reject(err);
      if (!row) return resolve(null);

      try {
        const match = await bcrypt.compare(password, row.password_hash || '');
        if (!match) return resolve(null);
        // 登录成功 → 返回不含 password_hash 的 row
        const { password_hash, ...safe } = row;
        resolve(safe);
      } catch (cmpErr) {
        reject(cmpErr);
      }
    });
  });
};

/**
 * 校验明文密码与 bcrypt 哈希
 */
export const verifyPassword = async (plain, hash) => {
  if (!hash) return false;
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
};

/**
 * 用 bcrypt 哈希明文密码
 */
export const hashPassword = async (plain) => {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
};

/**
 * 更新用户密码(写入 bcrypt 哈希)
 */
export const updateUserPassword = (id, newHash) => {
  return new Promise((resolve, reject) => {
    db.run("UPDATE users SET password_hash = ? WHERE id = ?", [newHash, id], function (err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  });
};
