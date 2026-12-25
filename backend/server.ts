import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import session from 'express-session';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { listenOnBackendPort, resolveBackendPort } from '../config/backendPort.mjs';

import userRoutes from './routes/userRoutes.js';
import detectionRoutes from './routes/detectionRoutes.js';
import algorithmRunRoutes, { algorithmRuns, tracedStep, initAlgorithmRuns } from './routes/algorithmRunRoutes.js';
import { getCapture } from './services/captureService.js';
import { artifactStore } from './services/artifactService.js';
import { productionRoutes } from './routes/productionRoutes.js';
import { createProductionModel } from './db/productionModel.js';
import { createDatabase } from './db/database.js';
import operatorFlowRoutes, { operatorFlows } from './routes/operatorFlowRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import logRoutes from './routes/logRoutes.js';
import modelRoutes from './routes/modelRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import trainingRoutes from './routes/trainingRoutes.js';
import cameraRoutes from './routes/cameraRoutes.js';
import robotRoutes from './routes/robotRoutes.js';
import configRoutes from './routes/configRoutes.js';
import calibrationRoutes from './routes/calibrationRoutes.js';
import visionRoutes from './routes/visionRoutes.js';
import * as configModel from './db/configModel.js';
import * as visionModel from './db/visionModel.js';
import * as userModel from './db/userModel.js';
import * as logModel from './db/logModel.js';
import * as modelModel from './db/modelModel.js';
import * as taskModel from './db/taskModel.js';
import * as trainingModel from './db/trainingModel.js';
import { requireAuth } from './middleware/auth.js';
import { killAllProcesses } from './utils/processRegistry.js';
import { robotService } from './services/robotService.js';
import { taskEngine } from './services/taskEngine.js';
import { validateStartupConfig, reportStartupConfig } from './services/startupConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 全局安全网：防止 Statement error 事件未被捕获导致进程崩溃
process.on('uncaughtException', (err) => {
  console.error('[进程] 未捕获异常保护:', err.message);
  if (process.env.NODE_ENV === 'production') {
    // 生产环境不退出进程
  }
});

// 服务退出时统一回收 Python 子进程，避免孤儿进程占用相机/GPU
const shutdownChildren = () => {
  try {
    taskEngine.stop();
  } catch {
    /* ignore */
  }
  try {
    void robotService.shutdown();
  } catch {
    /* ignore */
  }
  try {
    killAllProcesses();
  } catch (err: any) {
    console.error('[进程] 清理子进程失败:', err.message);
  }
};
process.on('SIGINT', () => { shutdownChildren(); process.exit(0); });
process.on('SIGTERM', () => { shutdownChildren(); process.exit(0); });
process.on('exit', shutdownChildren);

async function startServer() {
  const backendPort = resolveBackendPort();
  const startupConfig = validateStartupConfig();
  reportStartupConfig(startupConfig);
  if (!startupConfig.ok) throw new Error('启动配置校验失败，请检查执行模式与仿真开关');
  const app = express();

  // Initialize DB
  userModel.init();
  await logModel.init();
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
  await taskModel.init();
  trainingModel.init();
  configModel.init();
  visionModel.init();
  try {
    await initAlgorithmRuns();
    app.locals.algorithmRunsReady = true;
  } catch (err: any) {
    console.error(' [DB] 算法溯源初始化失败:', err.message);
  }

  // 旧版算法结果不再自动导入。历史清理由独立维护工具显式执行。

  // 写入系统启动日志
  logModel.saveLog({
    level: 'info',
    category: '系统',
    message: '系统服务启动成功，所有模块初始化完毕。',
    operator: '系统'
  }).catch(() => {});

  app.use(cors({
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000', 'http://127.0.0.1:3000'],
    credentials: true
  }));
  app.use(bodyParser.json({ limit: '50mb' }));

  // V2.1.0: Session + Cookie 装配(改密与登录态)
  app.use(cookieParser());
  app.use(session({
    name: 'ipris.sid',
    secret: process.env.SESSION_SECRET || 'ipris-dev-secret-change-me',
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
  // userRoutes 内置登录/登出/健康检查，必须保持公开；其余业务接口一律要求登录态
  app.use('/api/user', userRoutes);
  app.use('/api', userRoutes);
  app.use('/api/algorithm-runs', requireAuth, algorithmRunRoutes);
  app.use('/api/operator-flows', requireAuth, operatorFlowRoutes);
  const catalog = createProductionModel(createDatabase(process.env.IPRIS_PRODUCTION_DB || 'production.db'), id => operatorFlows.get(id), modelModel.getAllModels);
  await catalog.ready;
  await catalog.list(); // Backfill unambiguous mappings for existing published parts.
  app.locals.productionCatalog = catalog;
  const { logService } = await import('./services/logService.js');
  app.use('/api/production', requireAuth, productionRoutes({ catalog, algorithmRuns, taskModel, logService,
    automatic: { tracedStep, getFrame:getCapture, getModel:modelModel.getModelById,
      getCalibration:visionModel.getActiveCalibration, getArtifact:id=>artifactStore.getArtifact(id) },
    recentCaptures: visionModel.recentPlanningCaptures }));
  app.use('/api', requireAuth, detectionRoutes);
  app.use('/api', requireAuth, systemRoutes);
  app.use('/api', requireAuth, logRoutes);
  app.use('/api', requireAuth, modelRoutes);
  app.use('/api', requireAuth, taskRoutes);
  app.use('/api', requireAuth, dashboardRoutes);
  app.use('/api', requireAuth, trainingRoutes);
  app.use('/api', requireAuth, cameraRoutes);
  app.use('/api', requireAuth, robotRoutes);
  app.use('/api', requireAuth, configRoutes);
  app.use('/api', requireAuth, calibrationRoutes);
  app.use('/api', requireAuth, visionRoutes);

  // 生产模式：Serving 前端静态文件
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, '../dist')));
    app.get('*', (req, res) => res.sendFile(path.resolve(__dirname, '../dist', 'index.html')));
  }

  const server = await listenOnBackendPort(app, backendPort);
  console.log(`\n🚀 IPRIS 后端服务已就绪`);
  console.log(`-----------------------------------------`);
  console.log(` API 地址: http://localhost:${backendPort}`);
  console.log(`-----------------------------------------\n`);

  // Initialize logService WebSocket (before cameraService to ensure proper initialization order)
  logService.init(server);
  console.log('[Server] 日志服务 WebSocket 已初始化');

  // Initialize Camera WebSocket Service
  const { cameraService } = await import('./services/cameraService.ts');
  cameraService.init(server);

  // B1：常驻机器人服务（命令队列 + 状态广播 + 看门狗）
  await robotService.init(server);

  // 缓存生命周期：启动延迟巡检 + 每日定时清理过期临时缓存（跳过运行中标注批次）
  const { startCacheCleanupScheduler } = await import('./services/cacheLifecycleService.js');
  const { getActiveAnnotationBatches } = await import('./routes/trainingRoutes.js');
  startCacheCleanupScheduler({
    getActiveBatches: getActiveAnnotationBatches,
    onComplete: (trigger, result) => {
      if (result.deletedFiles > 0) {
        logService.writeSystem(
          'info',
          '系统',
          `自动缓存清理（${trigger}）：删除 ${result.deletedFiles} 个过期文件，释放 ${(result.freedBytes / (1024 * 1024)).toFixed(2)} MB`,
          result,
          'system'
        ).catch(() => {});
      }
    }
  });
  console.log('[Server] 常驻机器人服务已启动');

  // C1：后端任务引擎（DB 队列 + worker + 步骤落库 + 事件 WS）
  await taskEngine.init(server);
  console.log('[Server] 后端任务引擎已启动');
}

startServer().catch(error => {
  console.error('[Server] 启动失败:', error.message);
  process.exitCode = 1;
});
