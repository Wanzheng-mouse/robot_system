import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import cookie from 'cookie';
import session from 'express-session';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import crypto from 'crypto';

import userRoutes from './routes/userRoutes.js';
import detectionRoutes from './routes/detectionRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import logRoutes from './routes/logRoutes.js';
import modelRoutes from './routes/modelRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import trainingRoutes from './routes/trainingRoutes.js';
import cameraRoutes from './routes/cameraRoutes.js';
import robotRoutes from './routes/robotRoutes.js';
import configRoutes from './routes/configRoutes.js';
import * as userModel from './db/userModel.js';
import * as logModel from './db/logModel.js';
import * as modelModel from './db/modelModel.js';
import * as taskModel from './db/taskModel.js';
import * as trainingModel from './db/trainingModel.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 全局安全网：防止未捕获异常导致进程崩溃
process.on('uncaughtException', (err) => {
  console.error('[进程] 未捕获异常，1 秒后退出:', err.message);
  setTimeout(() => process.exit(1), 1000);
});

const DEFAULT_PORT = parseInt(process.env.PORT || '3000', 10);
const MAX_PORT_ATTEMPTS = 10;

/** 端口回退监听：被占用时自动 +1 重试，最多尝试 MAX_PORT_ATTEMPTS 次 */
async function listenWithRetry(app: express.Application, startPort: number): Promise<{ server: any; port: number }> {
  for (let port = startPort; port < startPort + MAX_PORT_ATTEMPTS; port++) {
    try {
      const server = await new Promise<any>((resolve, reject) => {
        const srv = app.listen(port, '0.0.0.0', () => resolve(srv));
        srv.on('error', (err: any) => {
          if (err.code === 'EADDRINUSE' && port < startPort + MAX_PORT_ATTEMPTS - 1) {
            console.log(`[Server] 端口 ${port} 被占用，尝试 ${port + 1}...`);
            srv.close();
            reject(err);
          } else {
            reject(err);
          }
        });
      });
      return { server, port };
    } catch (err: any) {
      if (err.code !== 'EADDRINUSE') throw err;
      // EADDRINUSE → 继续尝试下一个端口
    }
  }
  throw new Error(`[Server] 端口 ${startPort}-${startPort + MAX_PORT_ATTEMPTS - 1} 均被占用`);
}

async function startServer() {
  const app = express();

  // Initialize DB
  userModel.init();
  logModel.init();
  // V2.1.0 迁移:password → password_hash(bcrypt 重 hash)
  try {
    const { migratePasswordHash } = await import('./db/migrations/001_password_hash.js');
    await migratePasswordHash();
  } catch (err: any) {
    console.error(' [DB] password_hash 迁移失败:', err.message);
  }
  // V3 扩展：添加 sub_type / ts_day / ts_hour / ts_minute 列与索引
  try {
    const { migrateLogV3 } = await import('./db/migrateLogV3.js');
    await migrateLogV3();
  } catch (err: any) {
    console.error(' [DB] logV3 迁移失败:', err.message);
  }
  // V3.2 扩展：ts_month 列 + 子分类重命名（'目标选择' → '算法模块'）
  try {
    const { migrateLogV3_2 } = await import('./db/migrateLogV3_2.js');
    await migrateLogV3_2();
  } catch (err: any) {
    console.error(' [DB] logV3.2 迁移失败:', err.message);
  }
  // V3 注册表：灌入事件类型 → 子分类种子数据
  try {
    await logModel.seedRegistry();
    console.log(' [DB] 事件类型注册表就绪');
  } catch (err: any) {
    console.error(' [DB] seedRegistry 失败:', err.message);
  }
  await modelModel.init();
  taskModel.init();
  // V1 任务表扩展：状态机字段 + task_steps 字段 + 索引
  try {
    const { migrateTaskV1 } = await import('./db/migrations/taskV1.js');
    await migrateTaskV1();
  } catch (err: any) {
    console.error(' [DB] taskV1 迁移失败:', err.message);
  }
  trainingModel.init();
  // 阶段 3 引入：初始化 deviceId ↔ opencvIndex 绑定注册表
  try {
    const { bindingRegistry } = await import('./camera/bindingRegistry.ts');
    await bindingRegistry.init();
  } catch (err: any) {
    console.error(' [DB] bindingRegistry 初始化失败:', err.message);
  }

  // 历史数据迁移
  try {
    const { createDatabase } = await import('./db/database.js');
    const oldDb = createDatabase('users.db');

    const oldResults: any[] = await new Promise((resolve, reject) => {
      oldDb.all('SELECT * FROM algorithm_results ORDER BY timestamp ASC', [], (err, rows: any[]) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });

    if (oldResults.length > 0) {
      const currentResults: any[] = await logModel.getAllResults();
      const currentDates = new Set(currentResults.map((r: any) => r.timestamp ? r.timestamp.split(' ')[0] : ''));
      const needMigration = currentResults.length === 0 || currentDates.size <= 1;

      if (needMigration) {
        console.log(` [DB] 检测到需要迁移: 当前${currentResults.length}条记录，${currentDates.size}个日期，users.db有${oldResults.length}条记录`);
        if (currentResults.length > 0) {
          await logModel.clearLogs();
          console.log(` [DB] 已清空 system_logs (${currentResults.length}条)`);
        }
        for (const row of oldResults) {
          let bjTimestamp = row.timestamp;
          if (row.timestamp) {
            try {
              const utcDate = new Date(row.timestamp + 'Z');
              const bjDate = new Date(utcDate.getTime() + 8 * 3600000);
              bjTimestamp = bjDate.toISOString().replace('T', ' ').split('.')[0];
            } catch (e) {
              bjTimestamp = row.timestamp;
            }
          }
          await logModel.saveResult({
            level: 'success',
            category: '算法结果',
            mode: row.mode,
            result: row.result,
            metric: row.metric,
            img_base64: row.img_base64 || '',
            operator: '',
            timestamp: bjTimestamp
          });
        }
        console.log(` [DB] 已从 users.db 迁移 ${oldResults.length} 条历史算法结果`);
      } else {
        console.log(` [DB] 数据已存在，共${currentResults.length}条记录，${currentDates.size}个日期，跳过迁移`);
      }
    }
    oldDb.close();
  } catch (err: any) {
    console.error(' [DB] 历史数据迁移失败:', err.message);
  }

  // 写入系统启动日志
  logModel.saveLog({
    level: 'info',
    category: '系统',
    message: '系统服务启动成功，所有模块初始化完毕。',
    operator: '系统'
  }).catch(() => {});

  // CORS: 允许 localhost 开发 + 部署域名
  const deployDomain = process.env.COZE_PROJECT_DOMAIN_DEFAULT || '';
  const allowedOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ];
  if (deployDomain) {
    allowedOrigins.push(deployDomain);
  }

  app.use(cors({
    origin: (origin, callback) => {
      // 允许无 origin 的请求（如服务端调用、Postman）
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('CORS not allowed: ' + origin));
      }
    },
    credentials: true
  }));
  // 生产环境必须设置 SESSION_SECRET，否则拒绝启动
  if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    console.error('[Security] 生产环境必须设置 SESSION_SECRET 环境变量！');
    process.exit(1);
  }

  app.use(bodyParser.json({ limit: '50mb' }));

  // V2.1.0: Session + Cookie 装配(改密与登录态)
  app.use(cookieParser());
  app.use(session({
    name: 'ipris.sid',
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    // 生产环境必须设置 SESSION_SECRET 环境变量
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 8 * 60 * 60 * 1000  // 8 小时
    }
  }));

  // API Routes
  app.use('/api/user', userRoutes);
  app.use('/api', userRoutes);
  app.use('/api', detectionRoutes);
  app.use('/api', systemRoutes);
  app.use('/api', logRoutes);
  app.use('/api', modelRoutes);
  app.use('/api', taskRoutes);
  app.use('/api', trainingRoutes);
  app.use('/api', cameraRoutes);
  app.use('/api', robotRoutes);
  app.use('/api', configRoutes);

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'online',
      timestamp: new Date().toISOString(),
      version: '1.4.0-separated'
    });
  });

  // 生产模式：Serving 前端静态文件
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, '../dist')));
    app.get('*', (req, res) => res.sendFile(path.resolve(__dirname, '../dist', 'index.html')));
  }

  const { server, port: actualPort } = await listenWithRetry(app, DEFAULT_PORT);
  console.log(`\n🚀 IPRIS 后端服务已就绪`);
  console.log(`-----------------------------------------`);
  console.log(` API 地址: http://localhost:${actualPort}`);
  console.log(`-----------------------------------------\n`);

  // Initialize logService WebSocket (before cameraService to ensure proper initialization order)
  const { logService } = await import('./services/logService.js');

  // WebSocket 升级请求的会话校验函数
  // 从 Cookie 头解析 sid，查找对应 session，确认 userId 存在
  const validateWsSession = (req: any): Promise<boolean> => {
    return new Promise((resolve) => {
      try {
        const cookieHeader = req.headers?.cookie || '';
        const cookies = cookie.parse(cookieHeader);
        const sid = cookies['ipris.sid'];
        if (!sid) return resolve(false);

        // 使用 session store 查找会话
        const sessionStore = (app as any).sessionStore;
        if (!sessionStore) return resolve(false);

        sessionStore.get(sid, (err: any, sess: any) => {
          if (err || !sess || !sess.userId) return resolve(false);
          // 将 session 挂到 req 上供后续使用
          req.session = sess;
          resolve(true);
        });
      } catch {
        resolve(false);
      }
    });
  };

  logService.init(server, validateWsSession);
  console.log('[Server] 日志服务 WebSocket 已初始化');

  // Initialize Camera WebSocket Service
  const { cameraService } = await import('./services/cameraService.ts');
  cameraService.init(server, validateWsSession);

  // 优雅关停
  const shutdown = async (signal: string) => {
    console.log(`\n[Server] 收到 ${signal}，开始优雅关停...`);

    // 1. 停止接受新连接
    server.close(() => {
      console.log('[Server] HTTP 服务器已关闭');
    });

    // 2. 关闭 WebSocket 连接
    try { logService.shutdown?.(); } catch { /* ignore */ }
    try { cameraService.shutdown?.(); } catch { /* ignore */ }

    // 3. 等待 5 秒后强制退出
    setTimeout(() => {
      console.error('[Server] 超时强制退出');
      process.exit(1);
    }, 5000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
