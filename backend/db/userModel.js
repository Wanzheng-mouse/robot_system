
import db from './database.js';

/**
 * 初始化表结构及种子数据
 */
export const init = () => {
  db.serialize(() => {
    // 1. 尝试创建表
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password TEXT,
      displayName TEXT,
      role TEXT
    )`, (err) => {
      if (err) {
        console.error(' [Model] 创建或检查表失败:', err.message);
      } else {
        // 2. 检查 role 字段是否存在
        db.all("PRAGMA table_info(users)", (err, columns) => {
          if (err) return console.error(' [Model] 无法检查表结构:', err.message);
          
          const hasRole = columns.some(col => col.name === 'role');
          if (!hasRole) {
            console.log(' [Model] 检测到旧版数据库，执行迁移...');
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
 * 同步默认用户信息：确保三种角色的种子账号存在且角色正确
 */
const syncDefaultUsers = () => {
  const defaultUsers = [
    { u: 'admin', p: 'password123', d: '系统管理员', r: 'admin' },
    { u: 'operator', p: 'password123', d: '现场操作员', r: 'operator' },
    { u: 'engineer', p: 'password123', d: '技术工程师', r: 'engineer' }
  ];

  defaultUsers.forEach(user => {
    // 使用 INSERT OR IGNORE 尝试创建
    const insertSql = "INSERT OR IGNORE INTO users (username, password, displayName, role) VALUES (?, ?, ?, ?)";
    db.run(insertSql, [user.u, user.p, user.d, user.r], function(err) {
      if (err) return;
      
      // 关键修复：如果该用户已存在（可能从旧版迁移来），则强制更新其 role 字段
      // 确保登录渠道能正确匹配到该账号
      const updateSql = "UPDATE users SET role = ?, displayName = ? WHERE username = ? AND (role IS NULL OR role = '')";
      db.run(updateSql, [user.r, user.d, user.u]);
    });
  });
  
  console.log(' [Model] 权限系统校验完成');
};

/**
 * 根据用户名、密码和角色查找用户
 */
export const findUserByCredentials = (username, password, role) => {
  return new Promise((resolve, reject) => {
    // 严格匹配：账号 + 密码 + 登录渠道(role)
    const sql = "SELECT username, displayName, role FROM users WHERE username = ? AND password = ? AND role = ?";
    db.get(sql, [username, password, role], (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};
