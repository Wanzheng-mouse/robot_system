
import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import * as modelModel from '../db/modelModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireAdminRole, requireControlRole } from '../middleware/permissions.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const pythonCmd = PYTHON_CMD;

/**
 * 调用 Python 验证脚本，检查权重文件是否可加载且类型匹配
 * @returns {{ valid: boolean, error?: string }}
 */
function validateModelWeight(filePath, expectedType) {
  return new Promise((resolve) => {
    const scriptPath = path.join(__dirname, '../../algorithm/validateModel.py');
    const proc = spawn(pythonCmd, ['-u', scriptPath, filePath, expectedType]);
    trackProcess(proc);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      killProcessTree(proc);
      resolve({ valid: false, error: '验证脚本执行超时', class_names: [], num_classes: 0, task: '', box_format: '' });
    }, 60000);
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const r = JSON.parse(stdout.trim());
        resolve({
          valid: r.valid !== false,
          error: r.error || null,
          class_names: Array.isArray(r.class_names) ? r.class_names : [],
          num_classes: Number(r.num_classes) || 0,
          task: r.task || '',
          box_format: r.box_format || ''
        });
      } catch {
        // 解析失败视为验证失败
        resolve({ valid: false, error: stderr.slice(-200) || '验证脚本返回格式错误', class_names: [], num_classes: 0, task: '', box_format: '' });
      }
    });
  });
}

/**
 * 轻量级元数据提取（--inspect 模式，仅 CPU 读权重头部，不执行前向推理）
 */
function inspectModelWeight(filePath) {
  return new Promise((resolve) => {
    const scriptPath = path.join(__dirname, '../../algorithm/validateModel.py');
    const proc = spawn(pythonCmd, ['-u', scriptPath, '--inspect', filePath]);
    trackProcess(proc);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      killProcessTree(proc);
      resolve({ success: false, error: '读取权重类别超时', class_names: [], num_classes: 0, task: '', box_format: '' });
    }, 45000);
    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
        const r = JSON.parse(lines[lines.length - 1] || '{}');
        resolve({
          success: r.success !== false,
          error: r.error || null,
          class_names: Array.isArray(r.class_names) ? r.class_names : [],
          num_classes: Number(r.num_classes) || 0,
          task: r.task || '',
          box_format: r.box_format || '',
          note: r.note || ''
        });
      } catch {
        resolve({ success: false, error: stderr.slice(-200) || '解析权重类别输出失败', class_names: [], num_classes: 0, task: '', box_format: '' });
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

function resolveModelFilePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string' || !rawPath.trim()) return '';
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(__dirname, '../../', rawPath);
}

function inferBoxFormat(type, variant, name) {
  if (type === 'segment') return 'MASK';
  const text = `${variant || ''} ${name || ''}`.toLowerCase();
  if (text.includes('obb') || text.includes('oars') || text.includes('xnet')) return 'OBB';
  return 'HBB';
}

async function enrichModelRows(models) {
  if (!Array.isArray(models) || models.length === 0) return [];
  const { createDatabase } = await import('../db/database.js');
  const tDb = createDatabase('training.db');
  const parseClassNames = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };

  const enriched = [];
  try {
    for (const m of models) {
      if (!m) continue;
      let trainedMeta = null;
      let sessionMeta = null;
      if (m.training_session_id !== null && m.training_session_id !== undefined) {
        trainedMeta = await new Promise((resolve) => {
          tDb.get(
            'SELECT id, is_active, is_deleted, num_classes, class_names, note, model_type FROM trained_models WHERE training_session_id = ? ORDER BY id DESC LIMIT 1',
            [m.training_session_id],
            (_err, row) => resolve(row || null)
          );
        });
        if (trainedMeta && trainedMeta.is_deleted === 1) {
          continue;
        }
        sessionMeta = await new Promise((resolve) => {
          tDb.get(
            'SELECT id, model_type, val_map, num_classes, class_names, note FROM training_sessions WHERE id = ? LIMIT 1',
            [m.training_session_id],
            (_err, row) => resolve(row || null)
          );
        });
      }

      const resolvedPath = resolveModelFilePath(m.file_path);
      const fileExists = Boolean(resolvedPath && fs.existsSync(resolvedPath));
      let fileSize = Number(m.file_size) || 0;
      if (fileSize === 0 && fileExists) {
        try { fileSize = fs.statSync(resolvedPath).size; } catch {}
      }

      const ownClassNames = parseClassNames(m.class_names);
      const classNames = ownClassNames.length > 0
        ? ownClassNames
        : (parseClassNames(trainedMeta?.class_names).length > 0
          ? parseClassNames(trainedMeta?.class_names)
          : parseClassNames(sessionMeta?.class_names));
      const numClasses = Number(m.num_classes || trainedMeta?.num_classes || sessionMeta?.num_classes || classNames.length || 0);
      const valMap = sessionMeta?.val_map != null ? Number(sessionMeta.val_map) : null;
      const syncedNote = (trainedMeta?.note || sessionMeta?.note || '').trim();
      const variant = m.model_variant || trainedMeta?.model_type || sessionMeta?.model_type || '';

      enriched.push({
        ...m,
        file_size: fileSize,
        file_exists: fileExists,
        model_variant: variant === 'XNet' ? 'OARS-net' : variant,
        box_format: inferBoxFormat(m.type, variant, m.name),
        class_names: classNames,
        num_classes: numClasses,
        val_map: valMap,
        note: syncedNote || m.description || ''
      });
    }
  } finally {
    tDb.close();
  }
  return enriched;
}

/**
 * GET /api/models - 获取所有模型（含磁盘健康状态、训练元数据与备注，统一展示训练产出模型）
 */
router.get('/models', async (req, res) => {
  try {
    const { type } = req.query;
    const models = type ? await modelModel.getModelsByType(type) : await modelModel.getAllModels();
    const enriched = await enrichModelRows(models);
    res.json({ success: true, data: enriched });
  } catch (error) {
    console.error('获取模型列表失败:', error);
    res.status(500).json({ success: false, error: '获取模型列表失败' });
  }
});

/**
 * GET /api/models/active-summary - 一次返回当前生效的检测与分割模型富元数据（供监控/任务顶栏胶囊）
 */
router.get('/models/active-summary', async (_req, res) => {
  try {
    const [detRaw, segRaw] = await Promise.all([
      modelModel.getActiveModel('detection'),
      modelModel.getActiveModel('segment')
    ]);
    const [detArr, segArr] = await Promise.all([
      detRaw ? enrichModelRows([detRaw]) : Promise.resolve([]),
      segRaw ? enrichModelRows([segRaw]) : Promise.resolve([])
    ]);
    res.json({
      success: true,
      data: {
        detection: detArr[0] || null,
        segment: segArr[0] || null
      }
    });
  } catch (error) {
    console.error('获取生效模型摘要失败:', error);
    res.status(500).json({ success: false, error: '获取生效模型摘要失败' });
  }
});

/**
 * GET /api/models/active - 获取当前激活的模型（含富元数据）
 */
router.get('/models/active', async (req, res) => {
  try {
    const { type } = req.query;
    if (!type) {
      return res.status(400).json({ success: false, error: '缺少 type 参数' });
    }
    const model = await modelModel.getActiveModel(type);
    const enriched = model ? await enrichModelRows([model]) : [];
    res.json({ success: true, data: enriched[0] || null });
  } catch (error) {
    console.error('获取激活模型失败:', error);
    res.status(500).json({ success: false, error: '获取激活模型失败' });
  }
});

/**
 * GET /api/models/:id/download - 下载指定已注册模型的权重文件（admin / engineer）
 */
router.get('/models/:id/download', requireControlRole, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的模型 ID' });
    }
    const model = await modelModel.getModelById(id);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    const resolved = resolveModelFilePath(model.file_path);
    if (!resolved || !fs.existsSync(resolved)) {
      return res.status(404).json({ success: false, error: '磁盘上未找到该模型权重文件' });
    }
    const ext = path.extname(resolved) || '.pt';
    const safeBase = String(model.name || `model_${id}`).replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_');
    const filename = safeBase.endsWith(ext) ? safeBase : `${safeBase}${ext}`;
    res.download(resolved, filename);
  } catch (error) {
    console.error('下载模型权重失败:', error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: '下载模型权重失败' });
    }
  }
});

/**
 * POST /api/models - 添加新模型
 */
router.post('/models', requireControlRole, async (req, res) => {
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
router.post('/models/upload', requireControlRole, upload.single('weight'), async (req, res) => {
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

    // 上传后立即验证权重文件类型是否匹配，并自动提取可检测类别列表落库
    const validation = await validateModelWeight(filePath, type);
    await modelModel.updateModelValidation(result.id, validation.valid, validation.error || '');
    if (validation.class_names?.length > 0) {
      await modelModel.updateModelClasses(
        result.id,
        validation.class_names,
        validation.task === 'obb' ? 'OBB' : null
      );
    }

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
 * POST /api/models/register-local - 按本地文件路径注册大模型（突破 500MB HTTP 上传限制，如 3.45GB sam3.pt）
 */
router.post('/models/register-local', requireControlRole, async (req, res) => {
  try {
    const rawPath = String(req.body?.filePath || req.body?.file_path || '').trim();
    const type = req.body?.type === 'segment' ? 'segment' : 'detection';
    const description = String(req.body?.description || '').trim().slice(0, 300);
    const modelVariant = String(req.body?.modelVariant || '').trim().slice(0, 40);

    if (!rawPath) {
      return res.status(400).json({ success: false, error: '请输入本地权重文件路径' });
    }
    const resolved = resolveModelFilePath(rawPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return res.status(400).json({ success: false, error: `磁盘上未找到权重文件：${rawPath}` });
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!['.pt', '.pth', '.onnx', '.engine', '.bin'].includes(ext)) {
      return res.status(400).json({ success: false, error: '仅支持 .pt / .pth / .onnx / .engine / .bin 格式' });
    }

    const baseName = String(req.body?.name || '').trim() || path.parse(resolved).name;
    const allBefore = await modelModel.getAllModels();
    let candidate = baseName;
    let seq = 0;
    while (allBefore.some(m => m.name === candidate)) {
      seq += 1;
      candidate = `${baseName}_${seq}`;
    }

    const normalizedPath = resolved.replace(/\\/g, '/');
    const fileSize = fs.statSync(resolved).size;
    const created = await modelModel.addModel({
      name: candidate,
      type,
      model_variant: modelVariant,
      file_path: normalizedPath,
      file_size: fileSize,
      description: description || `本地路径注册于 ${new Date().toLocaleString()}`
    });

    const skipValidation = Boolean(req.body?.skipValidation);
    let validation = { valid: true, error: null, class_names: [], task: '' };
    if (!skipValidation) {
      validation = await validateModelWeight(normalizedPath, type);
      await modelModel.updateModelValidation(created.id, validation.valid, validation.error || '');
      if (validation.class_names?.length > 0) {
        await modelModel.updateModelClasses(
          created.id,
          validation.class_names,
          !modelVariant && validation.task === 'obb' ? 'OBB' : null
        );
      }
    } else if (type === 'detection' && ['.pt', '.pth'].includes(ext) && fileSize <= 500 * 1024 * 1024) {
      // 跳过前向校验时，对检测 .pt/.pth 权重做轻量读头提取可检测类别
      const inspected = await inspectModelWeight(normalizedPath);
      if (inspected.class_names?.length > 0) {
        await modelModel.updateModelClasses(
          created.id,
          inspected.class_names,
          !modelVariant && inspected.task === 'obb' ? 'OBB' : null
        );
      }
    }

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: validation.valid ? 'info' : 'warn',
      message: `本地路径注册模型: ${candidate} (${type}) → ${normalizedPath}`,
      operator: req.body?.operator || req.user?.username || '系统'
    });

    res.json({
      success: true,
      id: created.id,
      name: candidate,
      file_path: normalizedPath,
      file_size: fileSize,
      validated: validation.valid,
      validation_error: validation.error || null
    });
  } catch (error) {
    console.error('本地路径注册模型失败:', error);
    res.status(500).json({ success: false, error: '注册失败: ' + error.message });
  }
});

/**
 * PATCH /api/models/:id - 编辑模型名称与备注（若关联训练记录则双向同步备注）
 */
router.patch('/models/:id', requireControlRole, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的模型 ID' });
    }
    const existing = await modelModel.getModelById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
    const description = req.body?.description !== undefined
      ? String(req.body.description).trim()
      : (req.body?.note !== undefined ? String(req.body.note).trim() : undefined);

    await modelModel.updateModelMeta(id, { name, description });

    // 若关联了训练会话，同步更新训练备注
    if (description !== undefined && existing.training_session_id != null) {
      const { createDatabase } = await import('../db/database.js');
      const tDb = createDatabase('training.db');
      await new Promise((resolve) => {
        tDb.serialize(() => {
          tDb.run('UPDATE trained_models SET note = ? WHERE registered_model_id = ? OR training_session_id = ?', [description, id, existing.training_session_id], () => {});
          tDb.run('UPDATE training_sessions SET note = ? WHERE id = ?', [description, existing.training_session_id], () => resolve());
        });
      });
      tDb.close();
    }

    res.json({ success: true, id, message: '模型信息已更新' });
  } catch (error) {
    if (error.message?.includes('UNIQUE')) {
      return res.status(409).json({ success: false, error: '模型名称已存在' });
    }
    console.error('更新模型信息失败:', error);
    res.status(500).json({ success: false, error: '更新模型信息失败' });
  }
});

/**
 * POST /api/models/:id/validate - 重新校验指定模型权重文件
 */
router.post('/models/:id/validate', requireControlRole, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const model = await modelModel.getModelById(id);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    const resolved = resolveModelFilePath(model.file_path);
    if (!resolved || !fs.existsSync(resolved)) {
      await modelModel.updateModelValidation(id, false, '磁盘上未找到权重文件');
      return res.json({ success: true, id, validated: false, validation_error: '磁盘上未找到权重文件' });
    }
    const validation = await validateModelWeight(resolved, model.type);
    await modelModel.updateModelValidation(id, validation.valid, validation.error || '');
    if (validation.class_names?.length > 0) {
      await modelModel.updateModelClasses(
        id,
        validation.class_names,
        !model.model_variant && validation.task === 'obb' ? 'OBB' : null
      );
    }
    res.json({
      success: true,
      id,
      validated: validation.valid,
      validation_error: validation.error || null,
      class_names: validation.class_names || [],
      num_classes: validation.num_classes || 0
    });
  } catch (error) {
    console.error('重新校验模型失败:', error);
    res.status(500).json({ success: false, error: '校验失败: ' + error.message });
  }
});

/**
 * POST /api/models/:id/inspect-classes - 从磁盘权重文件轻量解析可检测类别并回填至 models.db
 */
router.post('/models/:id/inspect-classes', requireControlRole, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const model = await modelModel.getModelById(id);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    const resolved = resolveModelFilePath(model.file_path);
    if (!resolved || !fs.existsSync(resolved)) {
      return res.status(400).json({ success: false, error: '磁盘上未找到该模型权重文件' });
    }
    const inspected = await inspectModelWeight(resolved);
    if (!inspected.success) {
      return res.status(400).json({ success: false, error: inspected.error || '未能解析权重类别信息' });
    }
    if (inspected.class_names?.length > 0) {
      await modelModel.updateModelClasses(
        id,
        inspected.class_names,
        !model.model_variant && inspected.task === 'obb' ? 'OBB' : null
      );
    }
    res.json({
      success: true,
      id,
      class_names: inspected.class_names || [],
      num_classes: inspected.num_classes || 0,
      task: inspected.task || '',
      box_format: inspected.box_format || '',
      note: inspected.note || ''
    });
  } catch (error) {
    console.error('解析模型类别失败:', error);
    res.status(500).json({ success: false, error: '解析类别失败: ' + error.message });
  }
});

/**
 * DELETE /api/models/:id - 删除模型（admin 权限）
 * 管理员可删除任意模型（已存在功能），同时删除物理权重文件
 * 并同步清空 trained_models 表中对应的 registered_model_id
 */
router.delete('/models/:id', requireAdminRole, async (req, res) => {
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

    // 仅删除通过模型管理上传到 algorithm/weights/ 下的物理文件，避免误删训练产物或用户外部本地权重
    if (model.file_path && model.file_path.trim() !== '') {
      const weightsRoot = path.resolve(__dirname, '../../algorithm/weights');
      const filePath = resolveModelFilePath(model.file_path);
      if (filePath.startsWith(weightsRoot + path.sep) && !model.training_session_id && fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch {}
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
 * PUT /api/models/:id/deactivate - 取消激活指定模型（并同步 trained_models.is_active）
 */
router.put('/models/:id/deactivate', requireControlRole, async (req, res) => {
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

    await modelModel.deactivateModel(id);

    // 同步取消 trained_models 激活态（统一激活语义）
    if (type === 'detection') {
      const { createDatabase } = await import('../db/database.js');
      const tDb = createDatabase('training.db');
      await new Promise((resolve) => {
        tDb.run(
          'UPDATE trained_models SET is_active = 0 WHERE registered_model_id = ? OR (training_session_id IS NOT NULL AND training_session_id = ?)',
          [Number(id), model.training_session_id],
          () => resolve()
        );
      });
      tDb.close();
    }

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'info',
      message: `取消激活模型: ${model.name} (${type})`,
      operator: req.body.operator || req.user?.username || '系统'
    });
    res.json({ success: true });
  } catch (error) {
    console.error('取消激活模型失败:', error);
    res.status(500).json({ success: false, error: '取消激活模型失败' });
  }
});

/**
 * PUT /api/models/:id/activate - 激活指定模型（并同步 trained_models.is_active，单点生效）
 */
router.put('/models/:id/activate', requireControlRole, async (req, res) => {
  try {
    const { id } = req.params;
    const { type } = req.body;
    if (!type) {
      return res.status(400).json({ success: false, error: '缺少 type 参数' });
    }
    const models = await modelModel.getModelsByType(type);
    const model = models.find((m) => m.id === Number(id));
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    await modelModel.setActiveModel(id, type);

    // 同步 trained_models 激活态（先清除其他检测训练模型激活态，再激活当前关联模型）
    if (type === 'detection') {
      const { createDatabase } = await import('../db/database.js');
      const tDb = createDatabase('training.db');
      await new Promise((resolve) => {
        tDb.serialize(() => {
          tDb.run('UPDATE trained_models SET is_active = 0 WHERE is_active = 1', [], () => {});
          if (model.training_session_id != null) {
            tDb.run(
              'UPDATE trained_models SET is_active = 1, registered_model_id = ? WHERE training_session_id = ? AND is_deleted = 0',
              [Number(id), model.training_session_id],
              () => resolve()
            );
          } else {
            tDb.run(
              'UPDATE trained_models SET is_active = 1 WHERE registered_model_id = ? AND is_deleted = 0',
              [Number(id)],
              () => resolve()
            );
          }
        });
      });
      tDb.close();
    }

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'success',
      message: `切换激活模型: ${model.name} (${type})`,
      operator: req.body.operator || req.user?.username || '系统'
    });
    res.json({ success: true });
  } catch (error) {
    console.error('激活模型失败:', error);
    res.status(500).json({ success: false, error: '激活模型失败' });
  }
});

/**
 * PATCH /api/models/:id/stage - 更新模型版本发布阶段（D5：dev / staging / prod）
 */
router.patch('/models/:id/stage', requireControlRole, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const stage = String(req.body?.stage || '').trim();
    if (!['dev', 'staging', 'prod'].includes(stage)) {
      return res.status(400).json({ success: false, error: 'stage 必须为 dev / staging / prod' });
    }
    const model = await modelModel.getModelById(id);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    await modelModel.updateModelStage(id, stage);
    const stageLabel = stage === 'prod' ? '生产(prod)' : stage === 'staging' ? '灰度(staging)' : '开发(dev)';
    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'model',
      level: 'info',
      message: `更新模型「${model.name}」发布阶段为 ${stageLabel}`,
      operator: req.user?.username || '系统'
    });
    res.json({ success: true, id, stage, message: `模型阶段已更新为 ${stageLabel}` });
  } catch (error) {
    console.error('更新模型阶段失败:', error);
    res.status(500).json({ success: false, error: '更新模型阶段失败' });
  }
});

/**
 * GET /api/models/:id/evaluation - 解析并返回模型评估报告（D4：results.csv 指标、Loss 趋势与评估图清单）
 */
router.get('/models/:id/evaluation', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const model = await modelModel.getModelById(id);
    if (!model) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    let outputDir = null;
    if (model.training_session_id != null) {
      const { createDatabase } = await import('../db/database.js');
      const tDb = createDatabase('training.db');
      const session = await new Promise((resolve) => {
        tDb.get('SELECT id, output_dir, epochs, model_type, val_map, created_at FROM training_sessions WHERE id = ?', [model.training_session_id], (_e, row) => resolve(row || null));
      });
      tDb.close();
      if (session?.output_dir && fs.existsSync(session.output_dir)) {
        outputDir = session.output_dir;
      }
    }
    if (!outputDir && model.file_path && fs.existsSync(model.file_path)) {
      const parent = path.dirname(model.file_path);
      const grand = path.dirname(parent);
      if (fs.existsSync(path.join(grand, 'results.csv'))) outputDir = grand;
      else if (fs.existsSync(path.join(parent, 'results.csv'))) outputDir = parent;
    }

    let csvPath = null;
    if (outputDir) {
      const direct = path.join(outputDir, 'results.csv');
      if (fs.existsSync(direct)) {
        csvPath = direct;
      } else {
        try {
          for (const ent of fs.readdirSync(outputDir, { withFileTypes: true })) {
            if (ent.isDirectory()) {
              const nested = path.join(outputDir, ent.name, 'results.csv');
              if (fs.existsSync(nested)) { csvPath = nested; break; }
            }
          }
        } catch {}
      }
    }

    const epochs = [];
    let summary = null;
    if (csvPath && fs.existsSync(csvPath)) {
      const lines = fs.readFileSync(csvPath, 'utf-8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length >= 2) {
        const headers = lines[0].split(',').map(h => h.trim());
        const findCol = (patterns) => headers.findIndex(h => patterns.some(re => re.test(h)));
        const iEpoch = findCol([/^epoch$/i]);
        const iP = findCol([/precision/i]);
        const iR = findCol([/recall/i]);
        const iMap50 = findCol([/mAP50\(B\)/i, /mAP50$/i]);
        const iMap5095 = findCol([/mAP50-95/i]);
        const iBoxLoss = findCol([/train\/box_loss/i, /box_loss/i]);
        const iClsLoss = findCol([/train\/cls_loss/i, /cls_loss/i]);

        for (let r = 1; r < lines.length; r++) {
          const cols = lines[r].split(',').map(v => v.trim());
          const numAt = (idx) => (idx >= 0 && cols[idx] !== undefined && cols[idx] !== '' ? Number(cols[idx]) : null);
          epochs.push({
            epoch: numAt(iEpoch) ?? r,
            precision: numAt(iP),
            recall: numAt(iR),
            map50: numAt(iMap50),
            map50_95: numAt(iMap5095),
            box_loss: numAt(iBoxLoss),
            cls_loss: numAt(iClsLoss)
          });
        }
        if (epochs.length > 0) {
          const last = epochs[epochs.length - 1];
          const best = epochs.reduce((acc, cur) => ((cur.map50 ?? -1) > (acc.map50 ?? -1) ? cur : acc), epochs[0]);
          summary = {
            totalEpochs: epochs.length,
            finalPrecision: last.precision,
            finalRecall: last.recall,
            finalMap50: last.map50,
            finalMap50_95: last.map50_95,
            bestMap50: best.map50,
            bestEpoch: best.epoch
          };
        }
      }
    }

    const artifacts = [];
    if (csvPath) {
      const scanDir = path.dirname(csvPath);
      const known = ['results.png', 'confusion_matrix.png', 'confusion_matrix_normalized.png', 'PR_curve.png', 'F1_curve.png', 'P_curve.png', 'R_curve.png'];
      for (const name of known) {
        if (fs.existsSync(path.join(scanDir, name))) artifacts.push(name);
      }
    }

    res.json({
      success: true,
      data: {
        modelId: id,
        modelName: model.name,
        stage: model.stage || 'dev',
        trainingSessionId: model.training_session_id ?? null,
        hasCsv: Boolean(csvPath),
        summary,
        epochs: epochs.slice(-50),
        artifacts
      }
    });
  } catch (error) {
    console.error('读取模型评估报告失败:', error);
    res.status(500).json({ success: false, error: '读取模型评估报告失败' });
  }
});

export default router;
