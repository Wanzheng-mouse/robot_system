
import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import * as modelModel from '../db/modelModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { processRegistry } from '../services/processRegistry.js';

const router = express.Router();

const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';

/**
 * 调用 Python 验证脚本，检查权重文件是否可加载且类型匹配
 * @returns {{ valid: boolean, error?: string }}
 */
function validateModelWeight(filePath, expectedType) {
  return new Promise((resolve) => {
    const scriptPath = path.join(__dirname, '../../algorithm/validateModel.py');
    const proc = processRegistry.spawn('model', pythonCmd, ['-u', scriptPath, filePath, expectedType]);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({ valid: false, error: '验证脚本执行超时' });
    }, 60000);
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(stdout.trim());
        resolve({ valid: r.valid !== false, error: r.error || null });
      } catch {
        // 解析失败视为验证失败
        resolve({ valid: false, error: stderr.slice(-200) || '验证脚本返回格式错误' });
      }
    });
  });
}

// Multer 文件上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const type = req.body.type === 'segment' ? 'SAM' : 'YOLO';
    cb(null, path.join(__dirname, `../../algorithm/weights/${type}/`));
  },
  filename: (req, file, cb) => {
    // 先用原始名占位，实际重命名在 route handler 中完成
    cb(null, `__temp__${Date.now()}-${file.originalname}`);
  }
});
const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = ['.pt', '.pth', '.onnx', '.engine', '.bin'];
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('不支持的文件格式'));
    }
  },
  limits: { fileSize: 500 * 1024 * 1024 } // 500MB
});

/**
 * GET /api/models - 获取所有模型
 */
router.get('/models', requireAuth, async (req, res) => {
  try {
    const { type } = req.query;
    let models = type ? await modelModel.getModelsByType(type) : await modelModel.getAllModels();

    // 过滤训练产出但未激活的候选模型（trained_models.is_active = 0 的不要显示）
    const { createDatabase } = await import('../db/database.js');
    const tDb = createDatabase('training.db');

    const filtered = [];
    for (const m of models) {
      if (m.training_session_id === null || m.training_session_id === undefined) {
        // 非训练产出模型，直接显示
        filtered.push(m);
      } else {
        // 检查对应的 trained_models 是否处于激活状态
        const trained = await new Promise((resolve) => {
          tDb.get('SELECT is_active FROM trained_models WHERE training_session_id = ? AND is_deleted = 0 LIMIT 1', [m.training_session_id], (err, row) => resolve(row));
        });
        if (trained && trained.is_active === 1) {
          // 训练模型已激活，显示（但 is_active 仍以 models 表为准）
          filtered.push(m);
        }
        // 否则不显示（已被取消激活或不存在）
      }
    }
    tDb.close();

    res.json({ success: true, data: filtered });
  } catch (error) {
    console.error('获取模型列表失败:', error);
    res.status(500).json({ success: false, error: '获取模型列表失败' });
  }
});

/**
 * GET /api/models/active - 获取当前激活的模型
 */
router.get('/models/active', requireAuth, async (req, res) => {
  try {
    const { type } = req.query;
    if (!type) {
      return res.status(400).json({ success: false, error: '缺少 type 参数' });
    }
    const model = await modelModel.getActiveModel(type);
    res.json({ success: true, data: model });
  } catch (error) {
    console.error('获取激活模型失败:', error);
    res.status(500).json({ success: false, error: '获取激活模型失败' });
  }
});

/**
 * POST /api/models - 添加新模型
 */
router.post('/models', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, type, file_path, file_size, description } = req.body;
    if (!name || !type) {
      return res.status(400).json({ success: false, error: '缺少 name 或 type 参数' });
    }
    const result = await modelModel.addModel({ name, type, file_path, file_size, description });
    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'info',
      message: `新增模型: ${name} (${type})`,
      operator: req.body.operator || '系统'
    });
    res.json({ success: true, ...result });
  } catch (error) {
    if (error.message?.includes('UNIQUE')) {
      return res.status(409).json({ success: false, error: '模型名称已存在' });
    }
    console.error('添加模型失败:', error);
    res.status(500).json({ success: false, error: '添加模型失败' });
  }
});

/**
 * POST /api/models/upload - 上传模型权重文件
 */
router.post('/models/upload', requireAuth, requireAdmin, upload.single('weight'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: '未上传文件' });
    }
    const { originalname, filename: tmpFilename, size, destination } = req.file;
    const type = req.body.type === 'segment' ? 'segment' : 'detection';
    const baseName = req.body.name || originalname.replace(/\.[^.]+$/, '');
    const ext = path.extname(originalname);

    // 生成不冲突的名称：baseName -> baseName_1 -> baseName_2 -> ...
    const genName = (existing, base) => {
      let candidate = base;
      let seq = 0;
      while (existing.some(m => m.name === candidate)) {
        seq++;
        candidate = `${base}_${seq}`;
      }
      return candidate;
    };

    const allBefore = await modelModel.getAllModels();
    const name = genName(allBefore, baseName);

    // 将临时文件重命名为最终名称
    const tmpPath = path.join(destination, tmpFilename);
    const finalPath = path.join(destination, `${name}${ext}`);
    fs.renameSync(tmpPath, finalPath);
    const filePath = finalPath.replace(/\\/g, '/');

    let result;
    try {
      result = await modelModel.addModel({
        name,
        type,
        file_path: filePath,
        file_size: size,
        description: req.body.description || `上传于 ${new Date().toLocaleString()}`
      });
    } catch (addErr) {
      // UNIQUE 约束冲突时，删除刚重命名的文件，再抛错
      if (addErr.message?.includes('UNIQUE') || addErr.code === 'SQLITE_CONSTRAINT') {
        fs.unlinkSync(finalPath);
      }
      throw addErr;
    }

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'info',
      message: `上传模型权重: ${name} (${type}) → ${filePath}`,
      operator: req.body.operator || '系统'
    });

    // 上传后立即验证权重文件类型是否匹配
    const validation = await validateModelWeight(filePath, type);
    await modelModel.updateModelValidation(result.id, validation.valid, validation.error || '');

    if (!validation.valid) {
      // 验证失败：物理文件已在 DB 中标记为无效，但仍保留文件供排查
      await logService.writeTyped({
        event_type: 'system',
        sub_type: 'model',
        level: 'error',
        message: `模型验证失败 [${name}]（类型: ${type}）: ${validation.error}`,
        operator: req.body.operator || '系统'
      });
      return res.json({
        success: true,
        id: result.id,
        file_path: filePath,
        name,
        validated: false,
        validation_error: validation.error
      });
    }

    return res.json({ success: true, id: result.id, file_path: filePath, name, validated: true });
  } catch (error) {
    console.error('上传模型失败:', error);
    res.status(500).json({ success: false, error: '上传模型失败' });
  }
});

/**
 * DELETE /api/models/:id - 删除模型（admin 权限）
 * 管理员可删除任意模型（已存在功能），同时删除物理权重文件
 * 并同步清空 trained_models 表中对应的 registered_model_id
 */
router.delete('/models/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    // 获取模型信息用于日志和物理文件清理
    const models = await modelModel.getAllModels();
    const model = models.find((m) => m.id === Number(id));
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 同步清空 trained_models 表中指向该模型的 registered_model_id（取消激活）
    const { createDatabase } = await import('../db/database.js');
    const tDb = createDatabase('training.db');
    await new Promise((resolve) => {
      tDb.run(`UPDATE trained_models SET is_active = 0, registered_model_id = NULL WHERE registered_model_id = ?`, [id], function(err) {
        if (err) console.error('[模型删除] 同步 trained_models 失败:', err.message);
        else console.log(`[模型删除] 已清空 trained_models 中 registered_model_id=${id} 的记录`);
        resolve();
      });
    });
    tDb.close();

    // 删除物理权重文件
    if (model.file_path && model.file_path.trim() !== '') {
      const filePath = path.resolve(__dirname, '../../', model.file_path);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    const result = await modelModel.deleteModel(id);
    if (!result.deleted) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'warn',
      message: `删除模型: ${model.name} (ID: ${id})`,
      operator: req.body.operator || '系统'
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('删除模型失败:', error);
    res.status(500).json({ success: false, error: '删除模型失败' });
  }
});

/**
 * PUT /api/models/:id/deactivate - 取消激活指定模型（不清空 is_active 不激活其他）
 */
router.put('/models/:id/deactivate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.body;
    if (!type) {
      return res.status(400).json({ success: false, error: '缺少 type 参数' });
    }
    const models = await modelModel.getAllModels();
    const model = models.find((m) => m.id === Number(id));
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 将该模型置为非激活
    await modelModel.deactivateModel(id);

    // 注意：不同步到 trained_models 表！trained_models.is_active 表示"候选池"状态

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'info',
      message: `取消激活模型: ${model.name} (${type})`,
      operator: req.body.operator || '系统'
    });
    res.json({ success: true });
  } catch (error) {
    console.error('取消激活模型失败:', error);
    res.status(500).json({ success: false, error: '取消激活模型失败' });
  }
});

/**
 * PUT /api/models/:id/activate - 激活指定模型
 */
router.put('/models/:id/activate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.body;
    if (!type) {
      return res.status(400).json({ success: false, error: '缺少 type 参数' });
    }
    // 获取模型信息
    const models = await modelModel.getModelsByType(type);
    const model = models.find((m) => m.id === Number(id));
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    await modelModel.setActiveModel(id, type);

    // 注意：不同步到 trained_models 表！
    // trained_models.is_active 表示"候选池"状态，由已训练模型的激活操作单独控制

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'success',
      message: `切换激活模型: ${model.name} (${type})`,
      operator: req.body.operator || '系统'
    });
    res.json({ success: true });
  } catch (error) {
    console.error('激活模型失败:', error);
    res.status(500).json({ success: false, error: '激活模型失败' });
  }
});

export default router;
