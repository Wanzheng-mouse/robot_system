import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import type { ViteDevServer, Plugin } from 'vite';

import userRoutes from './routes/userRoutes.js';
import detectionRoutes from './routes/detectionRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import logRoutes from './routes/logRoutes.js';
import modelRoutes from './routes/modelRoutes.js';
import taskRoutes from './routes/taskRoutes.js';
import trainingRoutes from './routes/trainingRoutes.js';
import * as userModel from './db/userModel.js';
import * as logModel from './db/logModel.js';
import { logService } from './services/logService.js';
import * as modelModel from './db/modelModel.js';
import * as taskModel from './db/taskModel.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 是否已初始化（避免重复初始化）
let initialized = false;

function initDB() {
  if (initialized) return;
  initialized = true;

  userModel.init();
  logModel.init();
  modelModel.init();
  taskModel.init();
}

// 历史数据迁移
async function migrateData(logModel: any) {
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
          await logService.writeAlgorithmResult({
            level: 'success',
            sub_type: 'result',
            category: '算法结果',
            algo_name: '算法结果',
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
}

// Vite 插件：将 Express API + Camera WebSocket 注入到 Vite 开发服务器
export default function iprisPlugin(): Plugin {
  return {
    name: 'ipris-backend',
    configureServer(server: ViteDevServer) {
      // 初始化数据库（不迁移历史数据）
      // initDB();

      // 迁移历史数据
      migrateData(logModel).then(() => {
        logService.writeTyped({
          event_type: 'system',
          sub_type: 'system',
          level: 'info',
          message: '系统服务启动成功，所有模块初始化完毕。',
          operator: '系统'
        }).catch(() => {});
      });

      // 创建 Express app 作为中间件
      const app = express();

      app.use(cors({
        origin: ['http://localhost:3000', 'http://127.0.0.1:3000'],
        credentials: true
      }));
      app.use(bodyParser.json({ limit: '50mb' }));

      // API Routes
      app.use('/api', userRoutes);
      app.use('/api', detectionRoutes);
      app.use('/api', systemRoutes);
      app.use('/api', logRoutes);
      app.use('/api', modelRoutes);
      app.use('/api', taskRoutes);
      app.use('/api', trainingRoutes);

      // Health check
      app.get('/api/health', (req, res) => {
        res.json({
          status: 'online',
          timestamp: new Date().toISOString(),
          version: '1.4.0-vite-integrated'
        });
      });

      // 将 Express 中间件接入 Vite
      server.middlewares.use(app);

      // Camera WebSocket 绑定到 Vite httpServer
      import('./services/cameraService.ts').then(({ cameraService }) => {
        cameraService.init(server.httpServer);
      });
    }
  };
}
