import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import * as trainingModel from '../db/trainingModel.js';
import * as modelModel from '../db/modelModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { processRegistry } from '../services/processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';

// 训练图片存储目录
const TRAINING_DATA_DIR = path.join(__dirname, '../../algorithm/training_data');

// 确保目录存在
if (!fs.existsSync(TRAINING_DATA_DIR)) {
  fs.mkdirSync(TRAINING_DATA_DIR, { recursive: true });
}

// Multer 配置 - 复用已创建的文件夹
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // 使用预创建的文件夹路径，默认使用系统临时目录
    const dest = req.uploadFolder || TMP_DIR;
    cb(null, dest);
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }
});

const TMP_DIR = process.env.TEMP || process.env.TMP || (process.platform === 'win32' ? 'C:\\Windows\\Temp' : '/tmp');

// 标注上传用独立配置：先存系统临时目录，handler 再移动到目标批次
const uploadAnnotation = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, TMP_DIR),
    filename: (req, file, cb) => cb(null, file.originalname)
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() === '.json') cb(null, true);
    else cb(new Error('仅支持 .json 文件'), false);
  }
});

/**
 * POST /api/training/upload - 上传训练图片文件夹
 * 每次上传创建独立的子文件夹，避免文件混在一起
 * 可选 query 参数 targetFolder 指定要追加到的已有批次
 */
router.post('/training/upload', requireAuth, requireAdmin, (req, res, next) => {
  const { targetFolder } = req.query;

  // 如果指定了目标文件夹，则追加到该文件夹
  if (targetFolder && typeof targetFolder === 'string') {
    const folderPath = path.join(TRAINING_DATA_DIR, targetFolder);
    if (!fs.existsSync(folderPath)) {
      return res.status(400).json({ success: false, error: '指定的批次文件夹不存在' });
    }
    req.uploadFolder = folderPath;
    req.uploadFolderName = targetFolder;
    return next();
  }

  // 否则创建新文件夹
  let existingCount = 0;
  if (fs.existsSync(TRAINING_DATA_DIR)) {
    const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
      const p = path.join(TRAINING_DATA_DIR, f);
      return fs.statSync(p).isDirectory();
    });
    existingCount = subDirs.filter(d => d.startsWith('image_file')).length;
  }

  const folderName = `image_file${existingCount + 1}`;
  const folderPath = path.join(TRAINING_DATA_DIR, folderName);
  fs.mkdirSync(folderPath, { recursive: true });
  req.uploadFolder = folderPath;
  req.uploadFolderName = folderName;
  next();
}, upload.array('images'), async (req, res) => {
  try {
    const { files } = req;
    const uploadFolder = req.uploadFolder;

    if (!files || files.length === 0) {
      return res.status(400).json({ success: false, error: '未上传任何文件' });
    }

    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    const validFiles = [];
    const invalidFiles = [];

    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      if (allowedExts.includes(ext)) {
        validFiles.push(file);
      } else {
        invalidFiles.push(file.originalname);
      }
    }

    if (validFiles.length === 0) {
      // 如果是追加模式，空文件夹不清理（旧批次保留）
      const folderName = path.basename(uploadFolder);
      if (!folderName.startsWith('image_file')) {
        if (uploadFolder && fs.existsSync(uploadFolder)) {
          fs.rmSync(uploadFolder, { recursive: true });
        }
      }
      return res.status(400).json({
        success: false,
        error: '文件夹中不包含任何图片文件',
        invalidFiles
      });
    }

    const folderName = path.basename(uploadFolder);

    const savedFiles = validFiles.map(f => ({
      originalName: f.originalname,
      savedName: f.filename,
      size: f.size,
      path: f.path.replace(/\\/g, '/'),
      folder: folderName
    }));

    res.json({
      success: true,
      message: `成功上传 ${validFiles.length} 张图片`,
      totalFiles: validFiles.length,
      files: savedFiles,
      folder: folderName,
      invalidFiles: invalidFiles.length > 0 ? invalidFiles : undefined
    });
  } catch (error) {
    console.error('上传训练图片失败:', error);
    res.status(500).json({ success: false, error: '上传失败: ' + error.message });
  }
});

/**
 * POST /api/training/upload-annotations - 上传标注JSON文件
 * 上传JSON标注文件到指定批次，可追加到已有批次
 */
router.post('/training/upload-annotations', requireAuth, requireAdmin, uploadAnnotation.array('annotations'), async (req, res) => {
  try {
    const { files } = req;
    const { folder: folderParam } = req.body;
    const { targetFolder } = req.query;

    // 确定目标文件夹
    let target = null;
    if (targetFolder && typeof targetFolder === 'string') {
      target = targetFolder;
    } else if (folderParam && typeof folderParam === 'string') {
      target = folderParam;
    }

    if (!target) {
      return res.status(400).json({ success: false, error: '缺少目标批次参数，请指定 folder 或 targetFolder' });
    }

    const folderPath = path.join(TRAINING_DATA_DIR, target);
    if (!fs.existsSync(folderPath)) {
      return res.status(400).json({ success: false, error: '指定的批次文件夹不存在' });
    }

    if (!files || files.length === 0) {
      return res.status(400).json({ success: false, error: '未上传任何文件' });
    }

    const validFiles = [];
    const invalidFiles = [];

    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext === '.json') {
        // 简单验证是否为合法JSON
        try {
          JSON.parse(fs.readFileSync(file.path, 'utf-8'));
          validFiles.push(file);
        } catch {
          invalidFiles.push({ name: file.originalname, reason: 'JSON解析失败' });
        }
      } else {
        invalidFiles.push({ name: file.originalname, reason: '仅支持 .json 格式' });
      }
    }

    if (validFiles.length === 0) {
      return res.status(400).json({
        success: false,
        error: '没有有效的JSON标注文件',
        invalidFiles
      });
    }

    // 移动文件到目标批次文件夹（跨设备不能用 rename，改用 copy + unlink）
    const savedFiles = [];
    for (const file of validFiles) {
      const destPath = path.join(folderPath, file.originalname);
      // 如果已存在同名文件，先删除
      if (fs.existsSync(destPath)) {
        fs.unlinkSync(destPath);
      }
      fs.copyFileSync(file.path, destPath);
      fs.unlinkSync(file.path);
      savedFiles.push({
        originalName: file.originalname,
        savedName: file.filename,
        size: file.size,
        path: destPath.replace(/\\/g, '/'),
        folder: target
      });
    }

    res.json({
      success: true,
      message: `成功上传 ${validFiles.length} 个标注文件`,
      totalFiles: validFiles.length,
      files: savedFiles,
      folder: target,
      invalidFiles: invalidFiles.length > 0 ? invalidFiles : undefined
    });
  } catch (error) {
    console.error('上传标注文件失败:', error);
    res.status(500).json({ success: false, error: '上传失败: ' + error.message });
  }
});

/**
 * GET /api/training/images - 获取已上传的训练图片列表（按批次文件夹分组）
 */
router.get('/training/images', requireAuth, async (req, res) => {
  try {
    if (!fs.existsSync(TRAINING_DATA_DIR)) {
      return res.json({ success: true, images: [], total: 0, batches: [] });
    }

    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    const batches = [];

    // 读取所有批次文件夹
    const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
      const p = path.join(TRAINING_DATA_DIR, f);
      return fs.statSync(p).isDirectory();
    });

    for (const dir of subDirs) {
      const dirPath = path.join(TRAINING_DATA_DIR, dir);
      const files = fs.readdirSync(dirPath);
      const images = [];
      const annotations = [];

      for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        const filePath = path.join(dirPath, file);
        const stats = fs.statSync(filePath);

        if (allowedExts.includes(ext)) {
          images.push({
            name: file,
            size: stats.size,
            path: filePath.replace(/\\/g, '/'),
            createdAt: stats.birthtime
          });
        } else if (ext === '.json') {
          annotations.push({
            name: file,
            size: stats.size,
            path: filePath.replace(/\\/g, '/'),
            createdAt: stats.birthtime
          });
        }
      }

      if (images.length > 0) {
        batches.push({
          folder: dir,
          images,
          annotations,
          totalImages: images.length,
          totalAnnotations: annotations.length
        });
      }
    }

    // 兼容旧格式
    const allImages = batches.flatMap(b => b.images);
    res.json({
      success: true,
      images: allImages,
      total: allImages.length,
      batches
    });
  } catch (error) {
    console.error('获取训练图片列表失败:', error);
    res.status(500).json({ success: false, error: '获取图片列表失败' });
  }
});

/**
 * DELETE /api/training/images - 删除指定的训练图片（支持按批次文件夹删除）
 */
router.delete('/training/images', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { filenames, folders } = req.body;

    // 如果指定了文件夹批次，整体删除该批次
    if (folders && Array.isArray(folders) && folders.length > 0) {
      const deleted = [];
      const failed = [];

      for (const folder of folders) {
        const folderPath = path.join(TRAINING_DATA_DIR, folder);
        if (fs.existsSync(folderPath)) {
          fs.rmSync(folderPath, { recursive: true });
          deleted.push(folder);
        } else {
          failed.push(folder);
        }
      }

      return res.json({
        success: true,
        message: `成功删除 ${deleted.length} 个批次`,
        deleted,
        failed: failed.length > 0 ? failed : undefined
      });
    }

    // 否则按文件名删除
    if (!filenames || !Array.isArray(filenames)) {
      return res.status(400).json({ success: false, error: '缺少 filenames 参数' });
    }

    const deleted = [];
    const failed = [];

    for (const filename of filenames) {
      // 查找文件所在的文件夹
      const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
        const p = path.join(TRAINING_DATA_DIR, f);
        return fs.statSync(p).isDirectory();
      });

      let fileFound = false;
      for (const dir of subDirs) {
        const filePath = path.join(TRAINING_DATA_DIR, dir, filename);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          deleted.push(filename);
          fileFound = true;
          break;
        }
      }

      if (!fileFound) {
        failed.push(filename);
      }
    }

    res.json({
      success: true,
      message: `成功删除 ${deleted.length} 张图片`,
      deleted,
      failed: failed.length > 0 ? failed : undefined
    });
  } catch (error) {
    console.error('删除训练图片失败:', error);
    res.status(500).json({ success: false, error: '删除失败' });
  }
});

/**
 * GET /api/training/image/:folder/:filename - 获取训练图片预览（支持批次文件夹）
 */
router.get('/training/image/:folder/:filename', requireAuth, async (req, res) => {
  try {
    const { folder, filename } = req.params;
    const filePath = path.join(TRAINING_DATA_DIR, folder, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: '图片不存在' });
    }

    res.sendFile(filePath);
  } catch (error) {
    console.error('获取训练图片失败:', error);
    res.status(500).json({ success: false, error: '获取图片失败' });
  }
});

/**
 * GET /api/training/image/:filename - 获取训练图片预览（兼容旧版单文件）
 */
router.get('/training/image/:filename', requireAuth, async (req, res) => {
  try {
    const { filename } = req.params;
    const filePath = path.join(TRAINING_DATA_DIR, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: '图片不存在' });
    }

    res.sendFile(filePath);
  } catch (error) {
    console.error('获取训练图片失败:', error);
    res.status(500).json({ success: false, error: '获取图片失败' });
  }
});

/**
 * POST /api/training/clear - 清空所有训练图片（按批次删除）
 */
router.post('/training/clear', requireAuth, requireAdmin, async (req, res) => {
  try {
    if (!fs.existsSync(TRAINING_DATA_DIR)) {
      return res.json({ success: true, message: '目录为空' });
    }

    const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
      const p = path.join(TRAINING_DATA_DIR, f);
      return fs.statSync(p).isDirectory();
    });

    let deletedCount = 0;

    for (const dir of subDirs) {
      const dirPath = path.join(TRAINING_DATA_DIR, dir);
      const files = fs.readdirSync(dirPath);
      for (const file of files) {
        const filePath = path.join(dirPath, file);
        if (fs.statSync(filePath).isFile()) {
          fs.unlinkSync(filePath);
          deletedCount++;
        }
      }
      fs.rmdirSync(dirPath);
    }

    res.json({
      success: true,
      message: `已清空 ${deletedCount} 个文件`
    });
  } catch (error) {
    console.error('清空训练图片失败:', error);
    res.status(500).json({ success: false, error: '清空失败' });
  }
});

// 训练输出目录（YOLO训练产物）
const TRAIN_OUTPUT_DIR = path.join(__dirname, '../../algorithm/training_output');

// 确保训练输出目录存在
if (!fs.existsSync(TRAIN_OUTPUT_DIR)) {
  fs.mkdirSync(TRAIN_OUTPUT_DIR, { recursive: true });
}

// --------------------------------------------------------
// 训练可视化图片访问路由
// GET /api/training/visualization/:sessionId/:imageType
//   imageType: 'train_batch' | 'val_result' | 'predict_result'
//   支持索引: /api/training/visualization/:sessionId/:imageType/:index
// --------------------------------------------------------
router.get('/training/visualization/:sessionId/:imageType/:index?', requireAuth, async (req, res) => {
  try {
    const { sessionId, imageType, index } = req.params;
    if (!['train_batch', 'val_result', 'predict_result'].includes(imageType)) {
      return res.status(400).json({ success: false, error: '无效的图片类型' });
    }

    const sessionsResult = await trainingModel.getSessions({ page: 1, pageSize: 1000, status: '' });
    const session = (sessionsResult.rows || []).find(s => String(s.id) === String(sessionId));
    if (!session || !session.output_dir) {
      return res.status(404).json({ success: false, error: '训练会话不存在' });
    }

    const progressFile = path.join(session.output_dir, 'training_progress.json');
    let imagePath = null;

    if (fs.existsSync(progressFile)) {
      try {
        const progress = JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
        const imageArray = progress?.images?.[imageType];
        if (Array.isArray(imageArray) && imageArray.length > 0) {
          const idx = index !== undefined ? parseInt(index) : 0;
          imagePath = imageArray[idx] || imageArray[0];
        } else if (typeof imageArray === 'string') {
          imagePath = imageArray;
        }
      } catch {}
    }

    if (!imagePath || !fs.existsSync(imagePath)) {
      return res.status(404).json({ success: false, error: '图片不存在或路径为空' });
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'image/jpeg');
    res.sendFile(imagePath);
  } catch (error) {
    console.error('获取训练可视化图片失败:', error);
    res.status(500).json({ success: false, error: '获取图片失败' });
  }
});

// --------------------------------------------------------
// 训练可视化图片轮询接口（返回所有可视化图片路径）
// GET /api/training/visualizations/:sessionId
// --------------------------------------------------------
router.get('/training/visualizations/:sessionId', requireAuth, async (req, res) => {
  try {
    const { sessionId } = req.params;

    const sessionsResult = await trainingModel.getSessions({ page: 1, pageSize: 1000, status: '' });
    const session = (sessionsResult.rows || []).find(s => String(s.id) === String(sessionId));
    if (!session || !session.output_dir) {
      return res.json({ success: true, train_batch: null, val_result: null, predict_result: null, message: '训练会话不存在' });
    }

    const outputDir = session.output_dir;
    const progressFile = path.join(outputDir, 'training_progress.json');

    let images = { train_batch: [], val_result: [], predict_result: [] };
    if (fs.existsSync(progressFile)) {
      try {
        const progress = JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
        if (progress?.images) {
          images = {
            train_batch: Array.isArray(progress.images.train_batch) ? progress.images.train_batch : (progress.images.train_batch ? [progress.images.train_batch] : []),
            val_result: Array.isArray(progress.images.val_result) ? progress.images.val_result : (progress.images.val_result ? [progress.images.val_result] : []),
            predict_result: Array.isArray(progress.images.predict_result) ? progress.images.predict_result : (progress.images.predict_result ? [progress.images.predict_result] : [])
          };
        }
      } catch {}
    }

    res.json({
      success: true,
      train_batch: images.train_batch,
      val_result: images.val_result,
      predict_result: images.predict_result
    });
  } catch (error) {
    console.error('获取训练可视化列表失败:', error);
    res.status(500).json({ success: false, error: '获取失败' });
  }
});

// 初始化数据库，并将所有"训练中"会话标记为"已中断"
trainingModel.init();
trainingModel.resetStaleSessions().catch(err => console.error('[训练] 重置过时会话失败:', err));

// ------------------- 训练状态管理 -------------------

// 内存中保存正在运行的训练进程状态
const trainingProcesses = new Map();
// trainingProcesses: outputDir -> { pid, startTime, epochs, phase, progress }
// SSE 客户端订阅列表
const sseClients = new Map(); // outputDir -> Set<response>

/**
 * 读取训练进度文件
 */
function readTrainingProgress(outputDir) {
  const progressFile = path.join(outputDir, 'training_progress.json');
  try {
    if (fs.existsSync(progressFile)) {
      return JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
    }
  } catch (e) {
    console.error('[训练状态] 读取进度文件失败:', e.message);
  }
  return null;
}

/**
 * 广播进度更新到所有订阅的 SSE 客户端
 */
function broadcastProgress(outputDir, progressData) {
  const clients = sseClients.get(outputDir);
  if (!clients || clients.size === 0) return;
  const payload = `data: ${JSON.stringify(progressData)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch (e) {
      clients.delete(res);
    }
  }
}

/**
 * 轮询训练进度并同步写入数据库
 */
function startProgressPolling(outputDir) {
  const processInfo = trainingProcesses.get(outputDir);
  if (!processInfo) return;

  const interval = setInterval(async () => {
    const progress = readTrainingProgress(outputDir);
    if (!progress) return;

    // 广播给 SSE 客户端
    broadcastProgress(outputDir, progress);

    // 同步写入数据库
    if (processInfo.sessionId) {
      try {
        await trainingModel.updateSessionProgress(processInfo.sessionId, {
          status: progress.status === 'running' ? 'running' : progress.status,
          phase: progress.phase,
          current_epoch: progress.current_epoch,
          progress_percent: progress.progress_percent,
          current_loss: progress.current_loss ?? null,
          val_map: progress.val_map ?? null
        });
      } catch (e) {
        // 忽略 DB 写入错误
      }
    }

    if (progress.status === 'completed' || progress.status === 'failed') {
      clearInterval(interval);
    }
  }, 2000);
  return interval;
}

// POST /api/training/start - 开始模型训练
router.post('/training/start', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { epochs = 50, batchSize = 8, imgsz = 640, model = 'XNet' } = req.body;
    const operator = req.body.operator || '未知用户';

    // 支持的模型列表
    const validModels = ['XNet', 'YOLO11-OBB', 'YOLO11'];
    const selectedModel = validModels.includes(model) ? model : 'XNet';

    // 判断是否为OBB模型
    const isOBBModel = selectedModel === 'XNet' || selectedModel === 'YOLO11-OBB';

    // ---------- 检测标注格式（OBB多边形 vs HBB矩形） ----------
    function detectAnnotationFormat(jsonPath) {
      try {
        const content = fs.readFileSync(jsonPath, 'utf-8');
        const data = JSON.parse(content);
        const shapes = data.shapes || [];
        if (shapes.length === 0) return 'hbb'; // 无标注默认HBB
        // OBB格式：多边形标注（>2个点）
        for (const s of shapes) {
          const pts = s.points || [];
          if (pts.length > 2) return 'obb'; // 多边形 → OBB
        }
        return 'hbb'; // 仅有2个点 → HBB矩形
      } catch {
        return 'unknown';
      }
    }

    // 扫描所有JSON标注，检测格式
    let detectedAnnFormat = null;
    let conflictDirs = [];
    for (const dir of subDirs) {
      const dirPath = path.join(TRAINING_DATA_DIR, dir);
      const files = fs.readdirSync(dirPath);
      const jsonFiles = files.filter(f => /\.json$/i.test(f));
      for (const jf of jsonFiles) {
        const fmt = detectAnnotationFormat(path.join(dirPath, jf));
        if (fmt === 'unknown') continue;
        if (detectedAnnFormat === null) detectedAnnFormat = fmt;
        if (detectedAnnFormat !== fmt && fmt !== 'unknown') {
          if (!conflictDirs.includes(dir)) conflictDirs.push(dir);
        }
      }
    }

    // OBB模型需要多边形标注，HBB模型需要矩形标注
    if (isOBBModel && detectedAnnFormat === 'hbb') {
      return res.status(400).json({
        success: false,
        error: `模型类型冲突：${selectedModel} 为 OBB 旋转框模型，需要多边形标注（>2个点的标注）；当前数据为矩形标注（HBB格式），请使用矩形标注数据训练，或重新标注为多边形格式。`
      });
    }
    if (!isOBBModel && detectedAnnFormat === 'obb') {
      return res.status(400).json({
        success: false,
        error: `模型类型冲突：YOLOv11 为 HBB 水平框模型，只能使用矩形标注（2个点的轴对齐框）；当前数据包含多边形标注（OBB格式），请重新标注为矩形格式。`
      });
    }

    // 检查训练数据是否存在
    if (!fs.existsSync(TRAINING_DATA_DIR)) {
      return res.status(400).json({ success: false, error: '训练数据目录不存在' });
    }

    // 检查是否有批次数据
    const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
      const p = path.join(TRAINING_DATA_DIR, f);
      return fs.statSync(p).isDirectory();
    });

    if (subDirs.length === 0) {
      return res.status(400).json({ success: false, error: '没有任何训练数据，请先上传图片和标注' });
    }

    // 统计图片和标注
    let totalImages = 0;
    let totalAnnotations = 0;
    let incompleteBatches = [];

    for (const dir of subDirs) {
      const dirPath = path.join(TRAINING_DATA_DIR, dir);
      const files = fs.readdirSync(dirPath);
      const images = files.filter(f => /\.(jpg|jpeg|png|bmp|webp)$/i.test(f));
      const annotations = files.filter(f => /\.json$/i.test(f));
      totalImages += images.length;
      totalAnnotations += annotations.length;
      if (annotations.length > 0 && images.length !== annotations.length) {
        incompleteBatches.push({ folder: dir, images: images.length, annotations: annotations.length });
      }
    }

    if (totalAnnotations === 0) {
      return res.status(400).json({ success: false, error: '没有任何标注文件，无法开始训练' });
    }

    // 生成时间戳目录名
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outputDir = path.join(TRAIN_OUTPUT_DIR, `train_${timestamp}`);

    // 确保输出目录存在
    if (!fs.existsSync(TRAIN_OUTPUT_DIR)) {
      fs.mkdirSync(TRAIN_OUTPUT_DIR, { recursive: true });
    }

    // ---------- 写入数据库会话记录 ----------
    let sessionId = null;
    try {
      const session = await trainingModel.createSession({
        model_type: selectedModel,
        epochs,
        batch_size: batchSize,
        image_size: imgsz,
        total_images: totalImages,
        total_annotations: totalAnnotations,
        train_count: Math.floor(totalImages * 0.8),
        val_count: Math.floor(totalImages * 0.1),
        test_count: totalImages - Math.floor(totalImages * 0.8) - Math.floor(totalImages * 0.1),
        operator,
        output_dir: outputDir
      });
      sessionId = session.id;
      console.log(`[训练] 数据库会话已创建, session_id=${sessionId}`);
    } catch (dbErr) {
      console.error('[训练] 创建数据库会话失败:', dbErr);
      // 不阻塞训练，只打印错误
    }

    // 启动 Python 子进程
    const scriptPath = path.join(__dirname, '../../XNet/prepare_and_train.py');
    const pythonOpts = process.platform === 'win32' ? ['-u'] : [];
    const trainProcess = processRegistry.spawn('training', pythonCmd, [...pythonOpts, scriptPath,
      TRAINING_DATA_DIR,
      outputDir,
      String(epochs),
      String(batchSize),
      selectedModel
    ], {
      cwd: path.join(__dirname, '../../XNet'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });

    let outputData = '';
    const startTime = Date.now();

    trainProcess.stdout.on('data', (data) => {
      const text = data.toString();
      outputData += text;
      console.log('[训练]', text.trim());
    });

    trainProcess.stderr.on('data', (data) => {
      console.error('[训练错误]', data.toString().trim());
    });

    trainProcess.on('error', (err) => {
      console.error('[训练进程错误]', err);
    });

    // 保存进程状态到内存（追加 session_id）
    const processInfo = {
      pid: trainProcess.pid,
      sessionId,
      startTime,
      epochs,
      batchSize,
      totalImages,
      totalAnnotations,
      phase: 'preparing',
      progress: 0,
      status: 'running',
      outputDir
    };
    trainingProcesses.set(outputDir, processInfo);

    // 立即更新数据库为 running 状态
    if (sessionId) {
      trainingModel.updateSessionProgress(sessionId, { status: 'running' }).catch(console.error);
    }

    // 启动进度轮询（同时写数据库 + 广播 SSE）
    startProgressPolling(outputDir);

    // 子进程结束处理（训练真正结束后才写 DB）
    trainProcess.on('close', async (code) => {
      console.log(`[训练] 子进程退出，代码: ${code}，outputDir=${outputDir}`);
      trainingProcesses.delete(outputDir);

      // 读取最终进度文件
      const finalProgress = readTrainingProgress(outputDir);

      // 优先根据 progress 文件中的 status 判断结果（Python 崩溃时也能正确识别）
      const trainingFailed = code !== 0 || finalProgress?.status === 'failed';

      if (sessionId) {
        try {
          if (!trainingFailed) {
            // 解析 Python 最终输出
            const lines = outputData.trim().split('\n');
            const lastLine = lines[lines.length - 1];
            let resultData = {};
            try { resultData = JSON.parse(lastLine) || {}; } catch {}

            // 自动生成模型名称
            const modelName = `${selectedModel}_${timestamp.replace(/[-:]/g, '').replace('T', '_')}`;
            const weightsPath = resultData.best_weights || '';

            // 写入完成状态
            await trainingModel.finishSession(sessionId, {
              status: 'completed',
              current_epoch: finalProgress?.current_epoch || epochs,
              progress_percent: 100,
              current_loss: finalProgress?.current_loss ?? null,
              val_map: finalProgress?.val_map ?? null,
              best_weights: weightsPath,
              dataset_yaml: resultData.dataset_yaml || '',
              num_classes: resultData.classes?.length || 0,
              class_names: resultData.classes || []
            });

            // 在 trained_models 表中创建模型记录
            if (weightsPath) {
              // 先注册到模型管理，获取 models.id
              let registeredId = null;
              try {
                const regResult = await modelModel.addModel({
                  name: modelName,
                  type: 'detection',
                  model_variant: selectedModel,
                  file_path: weightsPath,
                  file_size: 0,
                  description: `训练生成 | ${selectedModel} | ${resultData.classes?.length || 0} 类`,
                  training_session_id: sessionId
                });
                registeredId = regResult.id;
                console.log(`[训练] 模型管理记录已创建: ${modelName}, id=${registeredId}`);
              } catch (regErr) {
                console.error('[训练] 注册模型管理失败:', regErr);
              }

              // 再创建 trained_models 记录，关联 registered_model_id（双向关联）
              await trainingModel.createTrainedModel({
                training_session_id: sessionId,
                model_name: modelName,
                model_type: selectedModel,
                weights_path: weightsPath,
                registered_model_id: registeredId,
                num_classes: resultData.classes?.length || 0,
                class_names: resultData.classes || [],
                input_size: imgsz
              });
              console.log(`[训练] trained_models 记录已创建: ${modelName}`);
            }
          } else {
            const errorMsg = finalProgress?.message || `子进程异常退出，代码: ${code}`;
            await trainingModel.finishSession(sessionId, {
              status: 'failed',
              current_epoch: finalProgress?.current_epoch || 0,
              progress_percent: finalProgress?.progress_percent || 0,
              error_msg: errorMsg
            });
          }
        } catch (dbErr) {
          console.error('[训练] 更新数据库会话失败:', dbErr);
        }
      }

      // 广播最终状态给 SSE 客户端
      if (finalProgress) {
        broadcastProgress(outputDir, {
          ...finalProgress,
          status: trainingFailed ? 'failed' : 'completed',
          exitCode: code,
          session_id: sessionId
        });
      }

      // 关闭所有 SSE 客户端
      const clients = sseClients.get(outputDir);
      if (clients) {
        for (const clientRes of clients) {
          try { clientRes.end(); } catch (e) {}
        }
        sseClients.delete(outputDir);
      }
    });

    // 立即返回
    res.json({
      success: true,
      message: '训练已启动',
      session_id: sessionId,
      pid: trainProcess.pid,
      output_dir: outputDir,
      stats: {
        total_images: totalImages,
        total_annotations: totalAnnotations,
        batches: subDirs.length,
        incomplete_batches: incompleteBatches
      }
    });

  } catch (error) {
    console.error('启动训练失败:', error);
    res.status(500).json({ success: false, error: '启动训练失败: ' + error.message });
  }
});

/**
 * GET /api/training/status - 查询训练进度
 * query: outputDir（可选，不传则返回所有训练状态）
 */
router.get('/training/status', requireAuth, async (req, res) => {
  const { outputDir } = req.query;

  if (outputDir && typeof outputDir === 'string') {
    // 返回指定训练的状态
    const progress = readTrainingProgress(outputDir);
    const stored = trainingProcesses.get(outputDir);
    if (!progress && !stored) {
      return res.json({ success: true, status: null, message: '训练不存在或已结束' });
    }
    return res.json({
      success: true,
      status: progress || {
        phase: stored ? 'unknown' : 'completed',
        status: 'unknown',
        message: stored ? '训练进行中（无进度文件）' : '训练已结束'
      },
      process: stored ? {
        pid: stored.pid,
        startTime: stored.startTime,
        epochs: stored.epochs,
        phase: stored.phase,
        progress: stored.progress
      } : null
    });
  }

  // 返回所有正在运行的训练
  const allStatuses = {};
  for (const [dir, proc] of trainingProcesses.entries()) {
    const progress = readTrainingProgress(dir);
    allStatuses[dir] = {
      process: {
        pid: proc.pid,
        startTime: proc.startTime,
        epochs: proc.epochs,
        phase: proc.phase
      },
      progress: progress || null
    };
  }
  res.json({ success: true, trainings: allStatuses });
});

/**
 * GET /api/training/sse - SSE 流式推送训练进度
 * query: outputDir（必填）
 * 客户端可通过这个端点建立 SSE 连接，实时接收训练进度更新
 */
router.get('/training/sse', requireAuth, async (req, res) => {
  const { outputDir } = req.query;

  if (!outputDir || typeof outputDir !== 'string') {
    return res.status(400).json({ success: false, error: '缺少 outputDir 参数' });
  }

  // 检查训练是否在运行
  const stored = trainingProcesses.get(outputDir);
  if (!stored) {
    // 训练不在运行，返回最新进度文件（如果存在）
    const progress = readTrainingProgress(outputDir);
    if (progress) {
      return res.json({ success: true, progress, message: '训练已结束' });
    }
    return res.status(404).json({ success: false, error: '训练不存在' });
  }

  // 设置 SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // 立即发送当前进度
  const currentProgress = readTrainingProgress(outputDir);
  res.write(`data: ${JSON.stringify(currentProgress || { status: 'running', message: '训练进行中...' })}\n\n`);

  // 将这个响应加入订阅列表
  if (!sseClients.has(outputDir)) {
    sseClients.set(outputDir, new Set());
  }
  sseClients.get(outputDir).add(res);

  // 心跳保活
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch (e) {
      clearInterval(heartbeat);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const clients = sseClients.get(outputDir);
    if (clients) {
      clients.delete(res);
      if (clients.size === 0) {
        sseClients.delete(outputDir);
      }
    }
  });
});

/**
 * GET /api/training/sessions - 分页查询训练历史
 */
router.get('/training/sessions', requireAuth, async (req, res) => {
  try {
    const { page = 1, pageSize = 10, status = '' } = req.query;
    const result = await trainingModel.getSessions({
      page: parseInt(page),
      pageSize: parseInt(pageSize),
      status: status || ''
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('获取训练历史失败:', error);
    res.status(500).json({ success: false, error: '获取训练历史失败' });
  }
});

/**
 * GET /api/training/sessions/stats - 训练统计
 */
router.get('/training/sessions/stats', requireAuth, async (req, res) => {
  try {
    const stats = await trainingModel.getSessionStats();
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('获取训练统计失败:', error);
    res.status(500).json({ success: false, error: '获取训练统计失败' });
  }
});

/**
 * GET /api/training/models - 查询所有已训练模型
 */
router.get('/training/models', requireAuth, async (req, res) => {
  try {
    const { modelType = '' } = req.query;
    const models = await trainingModel.getAllModels({ modelType: modelType || '' });
    res.json({ success: true, models });
  } catch (error) {
    console.error('获取模型列表失败:', error);
    res.status(500).json({ success: false, error: '获取模型列表失败' });
  }
});

/**
 * PUT /api/training/models/:id/activate - 激活指定模型
 */
router.put('/training/models/:id/activate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const trainedModels = await trainingModel.getTrainedModelById(parseInt(req.params.id));
    if (!trainedModels) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 激活 trained_models 中的记录（进入候选池）
    const result = await trainingModel.activateModel(parseInt(req.params.id));

    // 同步到 models 表（让模型管理界面能看到候选）
    // 训练模型激活后出现在 models 表候选列表，但 is_active=0（未应用）
    if (!trainedModels.registered_model_id) {
      // 还没有关联记录，需要在 models 表创建一条
      const allModels = await modelModel.getAllModels();
      const normalizedWeightsPath = trainedModels.weights_path.replace(/\\/g, '/');
      let matched = allModels.find(m => {
        if (!m.file_path) return false;
        return m.file_path.replace(/\\/g, '/') === normalizedWeightsPath;
      });

      if (!matched) {
        // 创建新记录到 models 表（is_active 默认为 0，表示未应用）
        const newModel = await modelModel.addModel({
          name: trainedModels.model_name,
          type: 'detection',
          model_variant: trainedModels.model_type || '',
          file_path: trainedModels.weights_path,
          file_size: 0,
          description: `训练产出模型 | 来自训练会话 ${trainedModels.training_session_id}`,
          training_session_id: trainedModels.training_session_id
        });
        // 建立关联
        await trainingModel.setRegisteredModelId(trainedModels.id, newModel.id);
        console.log(`[训练] models 表创建候选记录: id=${newModel.id}, model=${trainedModels.model_name}`);
      } else if (matched.training_session_id !== trainedModels.training_session_id) {
        // 已有同名记录但未关联，建立关联
        await trainingModel.setRegisteredModelId(trainedModels.id, matched.id);
      }
    }

    res.json({ success: true, ...result });
  } catch (error) {
    console.error('激活模型失败:', error);
    res.status(500).json({ success: false, error: '激活模型失败' });
  }
});

/**
 * PUT /api/training/models/:id/deactivate - 取消激活指定模型
 */
router.put('/training/models/:id/deactivate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const trainedModels = await trainingModel.getTrainedModelById(parseInt(req.params.id));
    if (!trainedModels) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 取消激活 trained_models 中的记录
    await trainingModel.deactivateModel(trainedModels.id);

    // 删除关联的 models 候选记录（如果存在）
    if (trainedModels.registered_model_id) {
      await modelModel.deleteModel(trainedModels.registered_model_id);
    }
    // 清除关联（无论有没有 registered_model_id 都清）
    await trainingModel.setRegisteredModelId(trainedModels.id, null);
    // 由模型管理界面的"取消应用"操作单独控制

    res.json({ success: true });
  } catch (error) {
    console.error('取消激活模型失败:', error);
    res.status(500).json({ success: false, error: '取消激活模型失败' });
  }
});

/**
 * DELETE /api/training/models/:id - 删除指定模型（软删除）
 * 同时清空 models 表中的激活状态（如果该模型有关联）
 */
router.delete('/training/models/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    // 获取模型信息用于日志
    const trainedModel = await trainingModel.getTrainedModelById(id);
    const modelName = trainedModel?.model_name || `ID:${id}`;

    // 如果有关联的 models 记录，先清空激活状态
    if (trainedModel?.registered_model_id) {
      try {
        await modelModel.setActiveModel(trainedModel.registered_model_id, 'detection');
      } catch {}
    }

    const result = await trainingModel.softDeleteModel(id);

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'training',
      level: 'warn',
      message: `删除训练模型: ${modelName}`,
      operator: req.body.operator || '系统'
    });

    res.json({ success: true, ...result });
  } catch (error) {
    console.error('删除模型失败:', error);
    res.status(500).json({ success: false, error: '删除模型失败' });
  }
});

/**
 * GET /api/training/download/:sessionId - 下载训练权重
 * query: filename（可选，直接指定文件名下载）
 */
router.get('/training/download/:sessionId', requireAuth, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { filename } = req.query;

    if (!sessionId) {
      return res.status(400).json({ success: false, error: '缺少 sessionId 参数' });
    }

    // 从数据库获取会话信息
    const sessions = await trainingModel.getSessions({ page: 1, pageSize: 1000, status: '' });
    const session = (sessions.rows || []).find(s => String(s.id) === String(sessionId));

    if (!session) {
      return res.status(404).json({ success: false, error: '训练会话不存在' });
    }

    let weightsPath = session.best_weights;
    let downloadFilename = 'weights.pt';

    // 如果指定了文件名，在 output_dir 中查找
    if (filename && typeof filename === 'string') {
      const outputDir = session.output_dir;
      const filePath = path.join(outputDir, filename);
      if (fs.existsSync(filePath)) {
        weightsPath = filePath;
        downloadFilename = filename;
      }
    }

    if (!weightsPath || !fs.existsSync(weightsPath)) {
      return res.status(404).json({ success: false, error: '权重文件不存在' });
    }

    console.log(`[下载] session=${sessionId}, path=${weightsPath}`);
    res.download(weightsPath, downloadFilename);
  } catch (error) {
    console.error('下载权重失败:', error);
    res.status(500).json({ success: false, error: '下载权重失败: ' + error.message });
  }
});

/**
 * POST /api/training/load - 加载外部训练权重文件到系统
 * 上传 .pt/.pth/.onnx 权重文件，自动注册为检测模型
 */
router.post('/training/load', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { weightsPath, modelName, numClasses, classNames, inputSize } = req.body;

    if (!weightsPath || typeof weightsPath !== 'string') {
      return res.status(400).json({ success: false, error: '缺少 weightsPath 参数' });
    }

    if (!fs.existsSync(weightsPath)) {
      return res.status(404).json({ success: false, error: '权重文件不存在: ' + weightsPath });
    }

    const stats = fs.statSync(weightsPath);
    const filename = path.basename(weightsPath);
    const name = modelName || filename.replace(/\.[^.]+$/, '');
    const classes = Array.isArray(classNames) ? classNames : [];
    const classesCount = numClasses || classes.length || 0;
    const size = inputSize || 640;

    // 1. 先写入 models 表（让检测/分割模块能使用）
    let registeredId = null;
    try {
      const regResult = await modelModel.addModel({
        name,
        type: 'detection',
        model_variant: 'detection',
        file_path: weightsPath,
        file_size: stats.size,
        description: `外部加载 | ${classesCount} 类`
      });
      registeredId = regResult.id;
      console.log(`[训练] 外部权重已注册到 models 表: id=${registeredId}, name=${name}`);
    } catch (regErr) {
      // 如果已存在同名模型，尝试获取其 id
      if (regErr.message?.includes('UNIQUE')) {
        const allModels = await modelModel.getAllModels();
        const existing = allModels.find(m => m.name === name);
        if (existing) {
          registeredId = existing.id;
          console.log(`[训练] 外部权重使用已有 models 记录: id=${registeredId}`);
        }
      } else {
        console.error('[训练] 注册到 models 表失败:', regErr.message);
      }
    }

    // 2. 写入 trained_models 表
    const model = await trainingModel.createTrainedModel({
      training_session_id: null,
      model_name: name,
      model_type: 'detection',
      weights_path: weightsPath,
      registered_model_id: registeredId,
      num_classes: classesCount,
      class_names: classes,
      input_size: size
    });

    res.json({
      success: true,
      message: '权重文件加载成功',
      model: {
        id: model.id,
        registered_model_id: registeredId,
        model_name: name,
        weights_path: weightsPath,
        file_size: stats.size,
        num_classes: classesCount,
        class_names: classes
      }
    });
  } catch (error) {
    console.error('加载权重失败:', error);
    res.status(500).json({ success: false, error: '加载权重失败: ' + error.message });
  }
});

/**
 * POST /api/training/stop - 停止训练
 * 用户手动停止训练时调用，将状态更新为 stopped
 */
router.post('/training/stop', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { outputDir } = req.body;
    
    if (!outputDir || typeof outputDir !== 'string') {
      return res.status(400).json({ success: false, error: '缺少 outputDir 参数' });
    }
    
    // 查找训练进程
    const processInfo = trainingProcesses.get(outputDir);
    if (!processInfo) {
      return res.status(404).json({ success: false, error: '训练不存在或已结束' });
    }
    
    // 杀死训练进程
    try {
      process.kill(processInfo.pid, 'SIGTERM');
      console.log(`[训练] 手动停止训练，PID: ${processInfo.pid}, outputDir: ${outputDir}`);
    } catch (err) {
      console.error('[训练] 停止进程失败:', err);
    }
    
    // 更新数据库状态为 stopped
    if (processInfo.sessionId) {
      try {
        // 读取当前进度
        const progress = readTrainingProgress(outputDir);
        await trainingModel.finishSession(processInfo.sessionId, {
          status: 'stopped',
          current_epoch: progress?.current_epoch || 0,
          progress_percent: progress?.progress_percent || 0,
          current_loss: progress?.current_loss ?? null,
          val_map: progress?.val_map ?? null,
          best_weights: progress?.best_weights || '',
          dataset_yaml: progress?.dataset_yaml || '',
          num_classes: progress?.num_classes || 0,
          class_names: progress?.class_names || [],
          error_msg: '用户手动停止训练'
        });
      } catch (dbErr) {
        console.error('[训练] 更新数据库状态失败:', dbErr);
      }
    }
    
    // 广播停止状态给 SSE 客户端
    const progress = readTrainingProgress(outputDir);
    if (progress) {
      broadcastProgress(outputDir, {
        ...progress,
        status: 'stopped',
        message: '训练已停止'
      });
    }
    
    // 关闭所有 SSE 客户端
    const clients = sseClients.get(outputDir);
    if (clients) {
      for (const clientRes of clients) {
        try { clientRes.end(); } catch (e) {}
      }
      sseClients.delete(outputDir);
    }
    
    // 从内存中删除
    trainingProcesses.delete(outputDir);
    
    res.json({ success: true, message: '训练已停止' });
  } catch (error) {
    console.error('停止训练失败:', error);
    res.status(500).json({ success: false, error: '停止训练失败: ' + error.message });
  }
});

export default router;
