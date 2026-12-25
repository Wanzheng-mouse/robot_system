import { registerDatasetPreview } from './datasetPreview.js';
import express from 'express';
import { resolveParts, PartError, preparePartDataset } from '../services/trainingParts.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import * as trainingModel from '../db/trainingModel.js';
import * as modelModel from '../db/modelModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireRole } from '../middleware/permissions.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

// 训练与数据集管理仅限管理员 / 技术工程师
// 必须限定 /training 前缀：路由挂在 /api 下，无前缀的 use 会拦截所有 /api 请求
router.use('/training', requireRole('admin', 'engineer'));

const pythonCmd = PYTHON_CMD;

// 训练图片存储目录
const TRAINING_DATA_DIR = path.join(__dirname, '../../algorithm/training_data');
const MERGED_DATASETS_DIR = path.join(__dirname, '../../algorithm/merged_datasets');
const SAM3_SCRIPT_PATH = path.join(__dirname, '../../algorithm/tools/sam3_auto_annotate.py');
const SAM3_WEIGHTS_PATH = path.join(__dirname, '../../algorithm/weights/SAM/sam3.pt');
const VLM_SCRIPT_PATH = path.join(__dirname, '../../algorithm/tools/vlm_complex_annotate.py');
const VLM_CONFIG_PATH = path.join(__dirname, '../tmp/vlm_config.json');
const vlmJobs = new Map(); // batch -> { pid, child, startedAt }

/**
 * P2 联动：优先读取「模型管理」中已激活的目标分割模型（存在且为 .pt/.pth），否则回退默认 algorithm/weights/SAM/sam3.pt
 */
async function resolveSam3SegmentWeights() {
  try {
    const activeSeg = await modelModel.getActiveModel('segment');
    if (activeSeg?.file_path) {
      const candidate = path.isAbsolute(activeSeg.file_path)
        ? activeSeg.file_path
        : path.resolve(__dirname, '../..', activeSeg.file_path);
      const ext = path.extname(candidate).toLowerCase();
      if (['.pt', '.pth'].includes(ext) && fs.existsSync(candidate)) {
        return {
          path: candidate,
          name: activeSeg.name || path.basename(candidate),
          source: 'model_management',
          available: true
        };
      }
    }
  } catch (err) {
    console.warn('[SAM3] 读取激活分割模型失败，回退默认路径:', err.message);
  }
  return {
    path: SAM3_WEIGHTS_PATH,
    name: 'sam3.pt (默认)',
    source: 'default',
    available: fs.existsSync(SAM3_WEIGHTS_PATH)
  };
}

// 正在运行的 SAM3 自动标注任务：batch -> { pid, child, startedAt }
const sam3Jobs = new Map();

function isSafePathSegment(seg) {
  if (typeof seg !== 'string' || !seg.trim()) return false;
  if (seg === '.' || seg === '..') return false;
  if (seg.includes('/') || seg.includes('\\') || seg.includes('\0')) return false;
  return true;
}

function resolveBatchDir(batchName) {
  if (!isSafePathSegment(batchName) || batchName.startsWith('_')) return null;
  const root = path.resolve(TRAINING_DATA_DIR);
  const full = path.resolve(root, batchName);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

const RAW_IMG_EXTS = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];

function batchHasAnyImages(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return false;
  try {
    const entries = fs.readdirSync(dirPath);
    for (const entry of entries) {
      if (entry.startsWith('_') || entry.startsWith('.')) continue;
      const full = path.join(dirPath, entry);
      const stat = fs.statSync(full);
      if (stat.isFile() && RAW_IMG_EXTS.includes(path.extname(entry).toLowerCase())) {
        return true;
      }
      if (stat.isDirectory()) {
        const subEntries = fs.readdirSync(full);
        for (const sub of subEntries) {
          if (sub.startsWith('_') || sub.startsWith('.')) continue;
          const sf = path.join(full, sub);
          if (fs.statSync(sf).isFile() && RAW_IMG_EXTS.includes(path.extname(sub).toLowerCase())) {
            return true;
          }
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

function readJsonSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch {
    // 忽略读取/解析错误
  }
  return null;
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf-8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.writeFileSync(filePath, payload, 'utf-8');
    } finally {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    }
  }
}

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
router.post('/training/upload', (req, res, next) => {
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

  // 否则创建新文件夹（支持前端通过 ?batchName=... 自定义命名）
  const rawBatchName = typeof req.query.batchName === 'string' ? req.query.batchName.trim() : '';
  let folderName = '';
  if (rawBatchName) {
    // 清洗非法路径字符，保留中英文、数字、下划线、短横线
    const cleaned = rawBatchName
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60);
    if (cleaned) {
      let candidate = cleaned;
      let seq = 2;
      while (fs.existsSync(path.join(TRAINING_DATA_DIR, candidate))) {
        candidate = `${cleaned}_${seq}`;
        seq += 1;
      }
      folderName = candidate;
    }
  }
  if (!folderName) {
    let existingCount = 0;
    if (fs.existsSync(TRAINING_DATA_DIR)) {
      const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
        const p = path.join(TRAINING_DATA_DIR, f);
        return fs.statSync(p).isDirectory();
      });
      existingCount = subDirs.filter(d => d.startsWith('image_file')).length;
    }
    let idx = existingCount + 1;
    while (fs.existsSync(path.join(TRAINING_DATA_DIR, `image_file${idx}`))) {
      idx += 1;
    }
    folderName = `image_file${idx}`;
  }
  const folderPath = path.join(TRAINING_DATA_DIR, folderName);
  fs.mkdirSync(folderPath, { recursive: true });
  req.uploadFolder = folderPath;
  req.uploadFolderName = folderName;
  req.isNewUploadFolder = true;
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
      // 仅清理本次新建的空文件夹，追加模式保留旧批次
      if (req.isNewUploadFolder && uploadFolder && fs.existsSync(uploadFolder)) {
        fs.rmSync(uploadFolder, { recursive: true });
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
router.post('/training/upload-annotations', uploadAnnotation.array('annotations'), async (req, res) => {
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

function getBatchSubgroups(batchDir) {
  const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
  const entries = fs.readdirSync(batchDir).filter(f => !f.startsWith('_') && !f.startsWith('.'));
  const groups = [];
  for (const name of entries) {
    const full = path.join(batchDir, name);
    if (!fs.statSync(full).isDirectory()) continue;
    const subFiles = fs.readdirSync(full).filter(sf => !sf.startsWith('_') && fs.statSync(path.join(full, sf)).isFile());
    const imgs = subFiles.filter(sf => allowedExts.includes(path.extname(sf).toLowerCase()));
    const anns = subFiles.filter(sf => {
      const ext = path.extname(sf).toLowerCase();
      return ext === '.json' || (ext === '.txt' && sf.toLowerCase() !== 'classes.txt');
    });
    const meta = readJsonSafe(path.join(full, '_class_meta.json'));
    let classId = groups.length;
    let className = name;
    if (meta && Number.isFinite(Number(meta.classId))) {
      classId = Number(meta.classId);
      className = String(meta.className || name).trim() || name;
    } else {
      const parts = name.split('_');
      if (parts.length >= 3 && parts[0] === 'cls' && /^\d+$/.test(parts[1])) {
        classId = parseInt(parts[1], 10);
        className = parts.slice(2).join('_');
      }
    }
    groups.push({
      subgroup: name,
      dirPath: full,
      classId,
      className,
      totalImages: imgs.length,
      totalAnnotations: anns.length,
      files: subFiles
    });
  }
  groups.sort((a, b) => a.classId - b.classId || a.subgroup.localeCompare(b.subgroup));
  return groups;
}

function syncBatchClassesTxt(batchDir) {
  const groups = getBatchSubgroups(batchDir);
  if (groups.length === 0) return;
  // 重新按顺序规范化 classId 为 0..N-1 并同步写回各子组 _class_meta.json 与批次 classes.txt
  const names = [];
  groups.forEach((g, idx) => {
    writeJsonAtomic(path.join(g.dirPath, '_class_meta.json'), {
      classId: idx,
      className: g.className
    });
    names.push(g.className);
  });
  fs.writeFileSync(path.join(batchDir, 'classes.txt'), `${names.join('\n')}\n`, 'utf-8');
}

function makeClassSubgroupDirName(classId, className) {
  const asciiSlug = String(className || '')
    .trim()
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  return `cls_${classId}_${asciiSlug || `c${classId}`}`;
}

// 保存混合图片批次的标注目标，不迁移图片或改写已有类别编号。
router.put('/training/batch-targets/:folder', async (req,res,next) => {
  try {
    const folder = req.params.folder;
    const dir = resolveBatchDir(folder);
    if (!dir || !fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory())
      throw new PartError('批次不存在，请刷新');
    const choices = req.body?.workpieces;
    const parts = Array.isArray(choices) && !choices.length ? [] :
      (await resolveParts(req.app.locals.productionCatalog,choices)).parts;
    if (sam3Jobs.has(folder) || vlmJobs.has(folder)) throw new PartError('该批次正在标注');
    if (getBatchSubgroups(dir).length) throw new PartError('已有独立图片子组，请在标注区按子组管理类别');
    // Target membership is independent of the numeric IDs of existing annotations.
    writeJsonAtomic(path.join(dir,'_batch_targets'),parts.map(p=>p.code));
    res.json({success:true});
  } catch (error) {
    if (error instanceof PartError) return res.status(400).json({success:false,error:error.message});
    next(error);
  }
});

// 可选的单类图片追加，首次使用会将原有单类图片归入独立子组。
router.post('/training/upload-class', async (req, res, next) => {
  try {
    const targetFolder = String(req.query.targetFolder || '').trim();
    const selections = [{id:Number(req.query.partId)}];
    if (req.query.basePartId) selections.push({id:Number(req.query.basePartId)});
    const {parts} = await resolveParts(req.app.locals.productionCatalog,selections);
    if (parts.some(p=>p.label.length>40)) throw new PartError('子组标签最多 40 个字符');
    const className = parts[0].label;
    const baseClassName = parts[1]?.label;
    if (!targetFolder) throw new PartError('请选择批次');
    const batchDir = resolveBatchDir(targetFolder);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '目标批次不存在' });
    }

    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    if (sam3Jobs.has(targetFolder) || vlmJobs.has(targetFolder)) throw new PartError('该批次正在标注');
    let groups = getBatchSubgroups(batchDir);

    // 若当前批次还没有类别子目录，但根目录存在非 mosaic 原图，自动迁移为 cls_0_<原类别>/
    if (groups.length === 0) {
      const rootEntries = fs.readdirSync(batchDir).filter(f => !f.startsWith('_') && !f.startsWith('.'));
      const rootRawImgs = rootEntries.filter(f => {
        const fp = path.join(batchDir, f);
        return fs.statSync(fp).isFile()
          && allowedExts.includes(path.extname(f).toLowerCase())
          && !/^mosaic_/i.test(f);
      });
      if (rootRawImgs.length > 0) {
        const codes = readJsonSafe(path.join(batchDir,'_batch_targets'));
        if (Array.isArray(codes) && codes.length && (codes.length>1 || codes[0]!==parts[1]?.code))
          throw new PartError('批次目标与单类图片分组不一致，请先核对并保存类别');
        if (!baseClassName) throw new PartError('请选择原有图片对应的已发布工件');
        const classesPath = path.join(batchDir,'classes.txt');
        if (fs.existsSync(classesPath) && fs.readFileSync(classesPath,'utf8').split(/\r?\n/).filter(s=>s.trim()).length>1) {
          throw new PartError('该批次已有多类别标注，无法将原图归为单一工件。请新建简单场景批次。');
        }
        const existingName = baseClassName;
        const baseSubName = makeClassSubgroupDirName(0, existingName);
        const baseSubDir = path.join(batchDir, baseSubName);
        fs.mkdirSync(baseSubDir, { recursive: true });
        for (const imgName of rootRawImgs) {
          const stem = path.parse(imgName).name;
          fs.renameSync(path.join(batchDir, imgName), path.join(baseSubDir, imgName));
          for (const annExt of ['.txt', '.json', '.xml']) {
            const annPath = path.join(batchDir, `${stem}${annExt}`);
            if (fs.existsSync(annPath)) {
              fs.renameSync(annPath, path.join(baseSubDir, `${stem}${annExt}`));
            }
          }
        }
        writeJsonAtomic(path.join(baseSubDir, '_class_meta.json'), {
          classId: 0,
          className: existingName
        });
        groups = getBatchSubgroups(batchDir);
      }
    }

    // 若同名类别子组已存在，则追加到该子组；否则新建下一个 classId 子组
    let targetGroup = groups.find(g => g.className.toLowerCase() === className.toLowerCase());
    if (!targetGroup) {
      const nextId = groups.length;
      const subName = makeClassSubgroupDirName(nextId, className);
      const subDir = path.join(batchDir, subName);
      fs.mkdirSync(subDir, { recursive: true });
      writeJsonAtomic(path.join(subDir, '_class_meta.json'), {
        classId: nextId,
        className
      });
      targetGroup = { subgroup: subName, dirPath: subDir, classId: nextId, className };
    }

    req.uploadFolder = targetGroup.dirPath;
    req.uploadFolderName = targetFolder;
    req.uploadClassMeta = targetGroup;
    return next();
  } catch (err) {
    if (err instanceof PartError) return res.status(400).json({success:false,error:err.message});
    console.error('[多类别上传] 预处理失败:', err);
    return res.status(500).json({ success: false, error: '准备类别目录失败: ' + err.message });
  }
}, upload.array('images'), async (req, res) => {
  try {
    const { files } = req;
    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    if (!files || files.length === 0) {
      return res.status(400).json({ success: false, error: '未上传任何图片文件' });
    }
    const valid = [];
    for (const f of files) {
      const ext = path.extname(f.originalname).toLowerCase();
      if (allowedExts.includes(ext)) {
        valid.push(f.originalname);
      } else {
        try { fs.unlinkSync(f.path); } catch {}
      }
    }
    const batchDir = resolveBatchDir(req.uploadFolderName);
    if (batchDir) {
      syncBatchClassesTxt(batchDir);
      const targets=path.join(batchDir,'_batch_targets');
      if (fs.existsSync(targets)) fs.unlinkSync(targets);
    }

    res.json({
      success: true,
      folder: req.uploadFolderName,
      subgroup: req.uploadClassMeta.subgroup,
      classId: req.uploadClassMeta.classId,
      className: req.uploadClassMeta.className,
      uploadedCount: valid.length,
      message: `已向批次 ${req.uploadFolderName} 添加类别「${req.uploadClassMeta.className}」（${valid.length} 张图）`
    });
  } catch (error) {
    console.error('[多类别上传] 失败:', error);
    res.status(500).json({ success: false, error: '上传类别图片失败: ' + error.message });
  }
});

function applyBatchClassNames(batchDir, rawNames) {
  const groups = getBatchSubgroups(batchDir);
  if (groups.length === 0) return [];
  const parsed = Array.isArray(rawNames)
    ? rawNames.map(s => String(s || '').trim()).filter(Boolean)
    : String(rawNames || '')
        .replace(/，/g, ',')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
  if (parsed.length === 0) return groups;

  const updated = [];
  groups.forEach((g, idx) => {
    const newName = (parsed[idx] || g.className || `class_${idx}`).slice(0, 40);
    writeJsonAtomic(path.join(g.dirPath, '_class_meta.json'), {
      classId: idx,
      className: newName
    });
    updated.push({ ...g, classId: idx, className: newName });
  });
  fs.writeFileSync(path.join(batchDir, 'classes.txt'), `${updated.map(u => u.className).join('\n')}\n`, 'utf-8');

  // 若已有 SAM3 报告，同步更新报告里的类别展示名
  const reportPath = path.join(batchDir, '_sam3_auto', 'report.json');
  const report = readJsonSafe(reportPath);
  if (report) {
    const namesArr = updated.map(u => u.className);
    if (report.config) report.config.class_names = namesArr;
    if (Array.isArray(report.stats?.per_class)) {
      report.stats.per_class.forEach(pc => {
        if (pc.class_id >= 0 && pc.class_id < namesArr.length) {
          pc.class_name = namesArr[pc.class_id];
        }
      });
    }
    if (Array.isArray(report.items)) {
      report.items.forEach(it => {
        if (it.class_id != null && it.class_id >= 0 && it.class_id < namesArr.length) {
          it.class_name = namesArr[it.class_id];
        }
      });
    }
    writeJsonAtomic(reportPath, report);
  }
  return updated;
}

/**
 * PATCH /api/training/classes/:folder - 批量重命名多类别批次内各类别名称（按 0, 1, 2... 对应）
 */
router.patch('/training/classes/:folder', async (req, res) => {
  try {
    const { folder } = req.params;
    const batchDir = resolveBatchDir(folder);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '目标批次不存在' });
    }
    const groups = getBatchSubgroups(batchDir);
    if (groups.length === 0) {
      return res.status(400).json({ success: false, error: '当前批次尚未包含类别子组' });
    }
    const {parts}=await resolveParts(req.app.locals.productionCatalog,req.body.workpieces);
    if (parts.length!==groups.length || parts.some(p=>p.label.length>40)) throw new PartError('请为每个子组选择一个已发布工件，标签最多 40 个字符');
    if (sam3Jobs.has(folder) || vlmJobs.has(folder)) throw new PartError('该批次正在标注');
    const updated = applyBatchClassNames(batchDir, parts.map(p=>p.label));
    res.json({
      success: true,
      folder,
      classGroups: updated.map(u => ({
        subgroup: u.subgroup,
        classId: u.classId,
        className: u.className,
        totalImages: u.totalImages,
        totalAnnotations: u.totalAnnotations
      })),
      message: `已更新类别名称：${updated.map(u => `${u.classId}:${u.className}`).join('，')}`
    });
  } catch (error) {
    if (error instanceof PartError) return res.status(400).json({success:false,error:error.message});
    console.error('[多类别重命名] 失败:', error);
    res.status(500).json({ success: false, error: '更新类别名称失败: ' + error.message });
  }
});

/**
 * DELETE /api/training/class/:folder/:subgroup - 删除批次内单个类别子组
 */
router.delete('/training/class/:folder/:subgroup', async (req, res) => {
  try {
    const { folder, subgroup } = req.params;
    const batchDir = resolveBatchDir(folder);
    if (!batchDir || !fs.existsSync(batchDir) || !isSafePathSegment(subgroup) || subgroup.startsWith('_')) {
      return res.status(400).json({ success: false, error: '非法批次或类别子组参数' });
    }
    if (sam3Jobs.has(folder)) {
      return res.status(409).json({ success: false, error: '当前批次正在运行 SAM3 标注，请先停止任务' });
    }
    const subDir = path.join(batchDir, subgroup);
    if (!fs.existsSync(subDir)) {
      return res.status(404).json({ success: false, error: '类别子组不存在' });
    }
    fs.rmSync(subDir, { recursive: true, force: true });
    if (!batchHasAnyImages(batchDir)) {
      fs.rmSync(batchDir, { recursive: true, force: true });
    } else {
      syncBatchClassesTxt(batchDir);
    }
    res.json({ success: true, message: `已删除类别子组 ${subgroup}` });
  } catch (error) {
    console.error('[多类别删除] 失败:', error);
    res.status(500).json({ success: false, error: '删除类别子组失败' });
  }
});

/**
 * GET /api/training/images - 获取已上传的训练图片列表（按批次文件夹分组，兼容 1 层类别子目录）
 */
router.get('/training/images', async (req, res) => {
  try {
    if (!fs.existsSync(TRAINING_DATA_DIR)) {
      return res.json({ success: true, images: [], total: 0, batches: [] });
    }

    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    const batches = [];

    const catalog = req.app.locals.productionCatalog;
    const published = catalog ? (await catalog.list()).filter(p=>p.kind==='workpieces' && p.status==='published') : [];
    // 读取所有批次文件夹（忽略 _ 开头内部目录）
    const subDirs = fs.readdirSync(TRAINING_DATA_DIR).filter(f => {
      if (f.startsWith('_')) return false;
      const p = path.join(TRAINING_DATA_DIR, f);
      return fs.statSync(p).isDirectory();
    });

    for (const dir of subDirs) {
      const dirPath = path.join(TRAINING_DATA_DIR, dir);
      const files = fs.readdirSync(dirPath);
      const images = [];
      const annotations = [];
      let mosaicCount = 0;

      // 1) 扫描批次根目录文件（包含平铺原图及 mosaic_* 合成图）
      for (const file of files) {
        if (file.startsWith('_') || file.startsWith('.')) continue;
        const ext = path.extname(file).toLowerCase();
        const filePath = path.join(dirPath, file);
        const stats = fs.statSync(filePath);
        if (!stats.isFile()) continue;

        if (allowedExts.includes(ext)) {
          const isMosaic = /^mosaic_/i.test(file);
          if (isMosaic) mosaicCount += 1;
          images.push({
            name: file,
            size: stats.size,
            path: filePath.replace(/\\/g, '/'),
            createdAt: stats.birthtime,
            isMosaic
          });
        } else if (ext === '.json') {
          annotations.push({
            name: file,
            size: stats.size,
            path: filePath.replace(/\\/g, '/'),
            createdAt: stats.birthtime,
            format: 'json'
          });
        } else if (ext === '.txt' && file.toLowerCase() !== 'classes.txt') {
          annotations.push({
            name: file,
            size: stats.size,
            path: filePath.replace(/\\/g, '/'),
            createdAt: stats.birthtime,
            format: 'txt'
          });
        }
      }

      // 2) 扫描 1 层类别子目录（形态一：同批次多类别简单场景）
      const groups = getBatchSubgroups(dirPath);
      const classGroups = groups.map(g => ({
        subgroup: g.subgroup,
        classId: g.classId,
        className: g.className,
        totalImages: g.totalImages,
        totalAnnotations: g.totalAnnotations
      }));
      for (const g of groups) {
        for (const sf of g.files) {
          const ext = path.extname(sf).toLowerCase();
          const fp = path.join(g.dirPath, sf);
          const stats = fs.statSync(fp);
          if (allowedExts.includes(ext)) {
            images.push({
              name: sf,
              subgroup: g.subgroup,
              classId: g.classId,
              className: g.className,
              size: stats.size,
              path: fp.replace(/\\/g, '/'),
              createdAt: stats.birthtime,
              isMosaic: false
            });
          } else if (ext === '.json') {
            annotations.push({
              name: `${g.subgroup}/${sf}`,
              size: stats.size,
              path: fp.replace(/\\/g, '/'),
              createdAt: stats.birthtime,
              format: 'json'
            });
          } else if (ext === '.txt' && sf.toLowerCase() !== 'classes.txt') {
            annotations.push({
              name: `${g.subgroup}/${sf}`,
              size: stats.size,
              path: fp.replace(/\\/g, '/'),
              createdAt: stats.birthtime,
              format: 'txt'
            });
          }
        }
      }

      if (images.length > 0 || classGroups.length > 0) {
        const report = readJsonSafe(path.join(dirPath, '_sam3_auto', 'report.json'));
        const sam3Summary = report
          ? {
              updatedAt: report.updated_at || report.generated_at || null,
              backend: report.engine || report.backend || null,
              boxFormat: report.config?.box_format || 'obb',
              className: report.config?.class_name || 'target',
              stats: report.stats || null
            }
          : null;

        const codes = readJsonSafe(path.join(dirPath,'_batch_targets'));
        const targets = classGroups.length
          ? classGroups.map(g=>published.find(p=>p.spec.label===g.className))
          : Array.isArray(codes) ? codes.map(code=>published.find(p=>p.code===code)) : [];
        batches.push({
          folder: dir,
          targetParts: targets.filter(Boolean),
          missingTargets: targets.some(p=>!p),
          images,
          annotations,
          classGroups,
          totalImages: images.length,
          rawImages: images.length - mosaicCount,
          mosaicCount,
          totalAnnotations: annotations.length,
          hasSam3Report: Boolean(report),
          sam3Running: sam3Jobs.has(dir),
          sam3Summary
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
router.delete('/training/images', async (req, res) => {
  try {
    const { filenames, folders } = req.body;

    // 如果指定了文件夹批次，整体删除该批次
    if (folders && Array.isArray(folders) && folders.length > 0) {
      const deleted = [];
      const failed = [];

      for (const folder of folders) {
        const folderPath = resolveBatchDir(folder);
        if (folderPath && fs.existsSync(folderPath)) {
          if (sam3Jobs.has(folder)) {
            const job = sam3Jobs.get(folder);
            try { killProcessTree(job.child); } catch {}
            sam3Jobs.delete(folder);
          }
          fs.rmSync(folderPath, { recursive: true, force: true });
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
 * GET /api/training/image/:folder/:subgroup/:filename - 获取多类别子目录内的训练图片预览
 */
router.get('/training/image/:folder/:subgroup/:filename', async (req, res) => {
  try {
    const { folder, subgroup, filename } = req.params;
    const batchDir = resolveBatchDir(folder);
    if (!batchDir || !isSafePathSegment(subgroup) || !isSafePathSegment(filename)) {
      return res.status(400).json({ success: false, error: '非法路径参数' });
    }
    const filePath = path.join(batchDir, subgroup, filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: '图片不存在' });
    }
    res.sendFile(filePath);
  } catch (error) {
    console.error('获取子组训练图片失败:', error);
    res.status(500).json({ success: false, error: '获取图片失败' });
  }
});

/**
 * GET /api/training/image/:folder/:filename - 获取训练图片预览（支持批次文件夹）
 */
router.get('/training/image/:folder/:filename', async (req, res) => {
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
router.get('/training/image/:filename', async (req, res) => {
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
router.post('/training/clear', async (req, res) => {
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
      if (sam3Jobs.has(dir)) {
        const job = sam3Jobs.get(dir);
        try { killProcessTree(job.child); } catch {}
        sam3Jobs.delete(dir);
      }
      const files = fs.readdirSync(dirPath);
      for (const file of files) {
        const filePath = path.join(dirPath, file);
        if (fs.statSync(filePath).isFile()) {
          deletedCount++;
        }
      }
      fs.rmSync(dirPath, { recursive: true, force: true });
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

function discoverSessionVisualizations(outputDir) {
  const result = { train_batch: [], val_result: [], predict_result: [] };
  if (!outputDir || !fs.existsSync(outputDir)) return result;

  const progressFile = path.join(outputDir, 'training_progress.json');
  const normList = (val) => {
    const arr = Array.isArray(val) ? val : (val ? [val] : []);
    return arr.filter(p => typeof p === 'string' && p.trim() && fs.existsSync(p));
  };

  if (fs.existsSync(progressFile)) {
    try {
      const progress = JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
      if (progress?.images) {
        result.train_batch = normList(progress.images.train_batch);
        result.val_result = normList(progress.images.val_result);
        result.predict_result = normList(progress.images.predict_result);
      }
    } catch {}
  }

  // 若 training_progress.json 未记录或路径已移动，自动扫描 outputDir 及一级子目录中的 Ultralytics 可视化图
  if (!result.train_batch.length || !result.val_result.length || !result.predict_result.length) {
    const scanDirs = [outputDir];
    try {
      for (const ent of fs.readdirSync(outputDir, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith('.') && ent.name !== 'weights') {
          scanDirs.push(path.join(outputDir, ent.name));
        }
      }
    } catch {}

    const foundTrain = [];
    const foundVal = [];
    const foundPred = [];
    for (const dir of scanDirs) {
      let files = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files.sort()) {
        if (!/\.(jpg|jpeg|png)$/i.test(f)) continue;
        const full = path.join(dir, f);
        try { if (!fs.statSync(full).isFile()) continue; } catch { continue; }
        const lower = f.toLowerCase();
        if (/^train_batch\d*\./i.test(lower)) {
          foundTrain.push(full);
        } else if (/^val_batch\d*_pred\./i.test(lower)) {
          foundPred.push(full);
        } else if (
          /^val_batch\d*_labels\./i.test(lower)
          || lower === 'results.png'
          || /^confusion_matrix/i.test(lower)
          || /curve\.png$/i.test(lower)
          || /^labels(_correlogram)?\.jpg$/i.test(lower)
        ) {
          foundVal.push(full);
        }
      }
    }

    if (!result.train_batch.length) result.train_batch = foundTrain;
    if (!result.val_result.length) result.val_result = foundVal;
    if (!result.predict_result.length) result.predict_result = foundPred;
  }

  return result;
}

// --------------------------------------------------------
// 训练可视化图片访问路由
// GET /api/training/visualization/:sessionId/:imageType
//   imageType: 'train_batch' | 'val_result' | 'predict_result'
//   支持索引: /api/training/visualization/:sessionId/:imageType/:index
// --------------------------------------------------------
router.get('/training/visualization/:sessionId/:imageType/:index?', async (req, res) => {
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

    const images = discoverSessionVisualizations(session.output_dir);
    const imageArray = images[imageType] || [];
    const idx = index !== undefined ? parseInt(index, 10) : 0;
    const imagePath = imageArray[idx] || imageArray[0] || null;

    if (!imagePath || !fs.existsSync(imagePath)) {
      return res.status(404).json({ success: false, error: '图片不存在或路径为空' });
    }

    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', imagePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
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
router.get('/training/visualizations/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;

    const sessionsResult = await trainingModel.getSessions({ page: 1, pageSize: 1000, status: '' });
    const session = (sessionsResult.rows || []).find(s => String(s.id) === String(sessionId));
    if (!session || !session.output_dir) {
      return res.json({ success: true, train_batch: [], val_result: [], predict_result: [], message: '训练会话不存在' });
    }

    const images = discoverSessionVisualizations(session.output_dir);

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
let preparingParts = false;
router.post('/training/start', async (req, res) => {
  let subset, ownsPreparation = false;
  if (preparingParts) return res.status(409).json({success:false,error:'正在准备训练数据'});
  try {
    if (trainingProcesses.size > 0) {
      return res.status(409).json({
        success: false,
        error: '当前已有模型训练任务在 GPU 上运行，请等待完成或先点击「停止当前训练」后再启动新任务（避免显存溢出）'
      });
    }
    const { epochs = 50, batchSize = 8, imgsz = 640, model = 'OARS-net', datasetSource } = req.body;
    const operator = req.body.operator || '未知用户';

    // 支持的模型列表（兼容旧名 XNet，统一归一化为 OARS-net）
    const normalizedReqModel = model === 'XNet' ? 'OARS-net' : model;
    const validModels = ['OARS-net', 'YOLO11-OBB', 'YOLO11'];
    const selectedModel = validModels.includes(normalizedReqModel) ? normalizedReqModel : 'OARS-net';

    // 判断是否为OBB模型
    const isOBBModel = selectedModel === 'OARS-net' || selectedModel === 'YOLO11-OBB';

    // 解析本次训练的数据来源：默认全部原始批次，或指定合成数据集
    let effectiveTrainingDir = TRAINING_DATA_DIR;
    let datasetLabel = '全部原始批次';
    if (datasetSource && datasetSource.type === 'merged' && datasetSource.name) {
      const dsName = String(datasetSource.name).trim();
      if (!isSafePathSegment(dsName)) {
        return res.status(400).json({ success: false, error: '合成数据集名称无效' });
      }
      const mergedDir = path.join(MERGED_DATASETS_DIR, dsName);
      if (!fs.existsSync(mergedDir) || !fs.existsSync(path.join(mergedDir, 'data'))) {
        return res.status(404).json({ success: false, error: `合成数据集「${dsName}」不存在` });
      }
      effectiveTrainingDir = mergedDir;
      datasetLabel = `合成数据集: ${dsName}`;
    }

    preparingParts = ownsPreparation = true;
    const {parts} = await resolveParts(req.app.locals.productionCatalog, req.body.workpieces);
    if (parts.length) {
      subset = preparePartDataset(effectiveTrainingDir, TRAIN_OUTPUT_DIR, parts, isOBBModel);
      effectiveTrainingDir = subset.dir;
      datasetLabel += ' · ' + parts.map(p=>p.label).join('、');
    }

    // 先检查训练数据目录和批次文件夹（修复 subDirs 提前引用导致的 ReferenceError）
    if (!fs.existsSync(effectiveTrainingDir)) {
      return res.status(400).json({ success: false, error: '训练数据目录不存在' });
    }

    const subDirs = fs.readdirSync(effectiveTrainingDir).filter(f => {
      if (f.startsWith('_')) return false;
      const p = path.join(effectiveTrainingDir, f);
      return fs.statSync(p).isDirectory();
    });

    if (subDirs.length === 0) {
      return res.status(400).json({ success: false, error: '没有任何训练数据，请先上传图片和标注' });
    }

    // ---------- 检测标注格式（OBB 多边形/8点 vs HBB 矩形/4值，同时支持 .json 与 SAM3 YOLO .txt） ----------
    function detectJsonAnnotationFormat(jsonPath) {
      try {
        const content = fs.readFileSync(jsonPath, 'utf-8');
        const data = JSON.parse(content);
        const shapes = data.shapes || [];
        if (shapes.length === 0) return 'hbb';
        for (const s of shapes) {
          const pts = s.points || [];
          if (pts.length > 2) return 'obb';
        }
        return 'hbb';
      } catch {
        return 'unknown';
      }
    }

    function detectTxtAnnotationFormat(txtPath) {
      try {
        const lines = fs.readFileSync(txtPath, 'utf-8')
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(Boolean);
        for (const line of lines) {
          const tokens = line.split(/\s+/);
          if (tokens.length >= 9) return 'obb';
          if (tokens.length === 5) return 'hbb';
        }
        return 'unknown';
      } catch {
        return 'unknown';
      }
    }

    // 扫描所有 JSON / YOLO TXT 标注，检测格式并统计数量
    let detectedAnnFormat = null;
    const conflictDirs = [];
    let totalImages = 0;
    let totalAnnotations = 0;
    const incompleteBatches = [];

    for (const dir of subDirs) {
      const dirPath = path.join(effectiveTrainingDir, dir);
      const scanDirs = [dirPath, ...getBatchSubgroups(dirPath).map(g => g.dirPath)];
      let batchImages = 0;
      let batchAnns = 0;

      for (const sd of scanDirs) {
        const files = fs.readdirSync(sd).filter(f => !f.startsWith('_') && fs.statSync(path.join(sd, f)).isFile());
        const images = files.filter(f => /\.(jpg|jpeg|png|bmp|webp)$/i.test(f));
        const jsonFiles = files.filter(f => /\.json$/i.test(f));
        const txtFiles = files.filter(f => /\.txt$/i.test(f) && f.toLowerCase() !== 'classes.txt');

        for (const jf of jsonFiles) {
          const fmt = detectJsonAnnotationFormat(path.join(sd, jf));
          if (fmt === 'unknown') continue;
          if (detectedAnnFormat === null) detectedAnnFormat = fmt;
          if (detectedAnnFormat !== fmt) {
            if (!conflictDirs.includes(dir)) conflictDirs.push(dir);
          }
        }
        for (const tf of txtFiles) {
          const fmt = detectTxtAnnotationFormat(path.join(sd, tf));
          if (fmt === 'unknown') continue;
          if (detectedAnnFormat === null) detectedAnnFormat = fmt;
          if (detectedAnnFormat !== fmt) {
            if (!conflictDirs.includes(dir)) conflictDirs.push(dir);
          }
        }

        const annotatedStems = new Set([
          ...jsonFiles.map(f => path.parse(f).name),
          ...txtFiles.map(f => path.parse(f).name)
        ]);
        batchImages += images.length;
        batchAnns += annotatedStems.size;
      }

      totalImages += batchImages;
      totalAnnotations += batchAnns;
      if (batchAnns > 0 && batchImages !== batchAnns) {
        incompleteBatches.push({ folder: dir, images: batchImages, annotations: batchAnns });
      }
    }

    if (totalAnnotations === 0) {
      return res.status(400).json({ success: false, error: '没有任何标注文件（.json 或 SAM3 生成的 .txt），无法开始训练' });
    }

    // OBB模型需要多边形/8点标注，HBB模型需要矩形/4值标注
    if (isOBBModel && detectedAnnFormat === 'hbb') {
      return res.status(400).json({
        success: false,
        error: `模型类型冲突：${selectedModel} 为 OBB 旋转框模型，需要多边形/8点 OBB 标注；当前数据为 HBB 水平框格式，请切换为 YOLOv11 或在 SAM3 自动标注中选择「OBB 旋转框」重新生成。`
      });
    }
    if (!isOBBModel && detectedAnnFormat === 'obb') {
      return res.status(400).json({
        success: false,
        error: `模型类型冲突：YOLOv11 为 HBB 水平框模型，需要矩形/4值 HBB 标注；当前数据包含 OBB 旋转框标注，请切换为 OARS-net / YOLO11-OBB 或在 SAM3 自动标注中选择「HBB 水平框」重新生成。`
      });
    }

    // 生成时间戳目录名
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const outputDir = path.join(TRAIN_OUTPUT_DIR, `train_${timestamp}`);

    // 确保输出目录存在
    if (!fs.existsSync(TRAIN_OUTPUT_DIR)) {
      fs.mkdirSync(TRAIN_OUTPUT_DIR, { recursive: true });
    }

    if (subset) {
      fs.mkdirSync(outputDir,{recursive:true});
      writeJsonAtomic(path.join(outputDir,'workpieces.json'),{parts,counts:subset.counts,datasetLabel});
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
    const trainProcess = spawn(pythonCmd, [...pythonOpts, scriptPath,
      effectiveTrainingDir,
      outputDir,
      String(epochs),
      String(batchSize),
      selectedModel
    ], {
      cwd: path.join(__dirname, '../../XNet'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    if (subset) {
      const {clean} = subset;
      trainProcess.once('close', () => { try { clean(); } catch (e) { console.warn('清理临时工件集失败',e.message); } });
      subset = undefined;
    }
    trackProcess(trainProcess);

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
      child: trainProcess,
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
                  training_session_id: sessionId,
                  class_names: resultData.classes || [],
                  num_classes: resultData.classes?.length || 0
                });
                registeredId = regResult.id;
                await req.app.locals.productionCatalog.bindTraining({
                  id:registeredId,type:'detection',class_names:resultData.classes || []
                }, parts);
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
    if (error instanceof PartError) return res.status(400).json({success:false,error:error.message});
    console.error('启动训练失败:', error);
    res.status(500).json({ success: false, error: '启动训练失败: ' + error.message });
  } finally {
    if (ownsPreparation) preparingParts = false;
    subset?.clean();
  }
});

/**
 * GET /api/training/status - 查询训练进度
 * query: outputDir（可选，不传则返回所有训练状态）
 */
router.get('/training/status', async (req, res) => {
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
        phase: stored ? 'preparing' : 'completed',
        status: stored ? 'running' : 'completed',
        current_epoch: 0,
        total_epochs: stored?.epochs || 0,
        progress_percent: Number(stored?.progress) || 0,
        current_loss: null,
        val_map: null,
        message: stored ? '训练进行中（正在初始化进度文件）' : '训练已结束'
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
router.get('/training/sse', async (req, res) => {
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
router.get('/training/sessions', async (req, res) => {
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
router.get('/training/sessions/stats', async (req, res) => {
  try {
    const stats = await trainingModel.getSessionStats();
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('获取训练统计失败:', error);
    res.status(500).json({ success: false, error: '获取训练统计失败' });
  }
});

/**
 * PATCH /api/training/sessions/:id/note - 更新训练会话备注
 */
router.patch('/training/sessions/:id/note', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的会话 ID' });
    }
    const existing = await trainingModel.getSessionById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: '训练会话不存在' });
    }
    const note = String(req.body?.note ?? '').trim().slice(0, 200);
    await trainingModel.updateSessionNote(id, note);
    res.json({ success: true, id, note, message: '备注已保存' });
  } catch (error) {
    console.error('更新训练会话备注失败:', error);
    res.status(500).json({ success: false, error: '保存备注失败' });
  }
});

/**
 * DELETE /api/training/sessions/:id - 删除单条训练会话记录
 */
router.delete('/training/sessions/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的会话 ID' });
    }
    const existing = await trainingModel.getSessionById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: '训练会话不存在' });
    }
    if (existing.status === 'running' || existing.status === 'preparing') {
      return res.status(409).json({ success: false, error: '正在运行的训练会话无法删除，请先停止训练' });
    }
    await trainingModel.deleteSession(id);
    res.json({ success: true, id, message: `已删除训练记录 #${id}` });
  } catch (error) {
    console.error('删除训练会话失败:', error);
    res.status(500).json({ success: false, error: '删除训练记录失败' });
  }
});

/**
 * DELETE /api/training/sessions?scope=failed_stopped - 批量清理失败/中断记录
 */
router.delete('/training/sessions', async (req, res) => {
  try {
    const scope = String(req.query?.scope || '');
    if (scope !== 'failed_stopped') {
      return res.status(400).json({ success: false, error: '请指定清理范围 scope=failed_stopped' });
    }
    const result = await trainingModel.deleteFailedAndStoppedSessions();
    res.json({
      success: true,
      deleted: result.changes || 0,
      message: `已清理 ${result.changes || 0} 条失败/中断训练记录`
    });
  } catch (error) {
    console.error('批量清理训练会话失败:', error);
    res.status(500).json({ success: false, error: '批量清理失败' });
  }
});

/**
 * POST /api/training/sessions/:id/register-model - 将已完成的历史训练会话重新加入「已训练模型」列表
 */
router.post('/training/sessions/:id/register-model', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的会话 ID' });
    }
    const session = await trainingModel.getSessionById(id);
    if (!session) {
      return res.status(404).json({ success: false, error: '训练会话不存在' });
    }
    if (session.status !== 'completed') {
      return res.status(400).json({ success: false, error: '仅已完成的训练会话可加入已训练模型列表' });
    }

    // 定位权重文件（优先 best_weights，其次回退到 output_dir/runs/train/weights/best.pt）
    let weightsPath = session.best_weights || '';
    if ((!weightsPath || !fs.existsSync(weightsPath)) && session.output_dir) {
      const candidates = [
        path.join(session.output_dir, 'runs', 'train', 'weights', 'best.pt'),
        path.join(session.output_dir, 'runs', 'train', 'weights', 'last.pt')
      ];
      weightsPath = candidates.find(p => fs.existsSync(p)) || weightsPath;
    }
    if (!weightsPath || !fs.existsSync(weightsPath)) {
      return res.status(404).json({ success: false, error: '未在磁盘上找到该训练会话的权重文件（best.pt）' });
    }

    // 若已存在记录：未删除则直接返回；已软删除则恢复
    const existing = await trainingModel.findTrainedModelBySessionId(id);
    if (existing) {
      if (existing.is_deleted === 1) {
        await trainingModel.restoreTrainedModel(existing.id);
        return res.json({
          success: true,
          restored: true,
          id: existing.id,
          model_name: existing.model_name,
          message: `已将 ${existing.model_name} 恢复至「已训练模型」列表`
        });
      }
      return res.json({
        success: true,
        alreadyExists: true,
        id: existing.id,
        model_name: existing.model_name,
        message: `${existing.model_name} 已在「已训练模型」列表中`
      });
    }

    const tsTag = String(session.created_at || new Date().toISOString())
      .replace(/[-:\sT]/g, '')
      .slice(0, 14);
    const displayModelType = session.model_type === 'XNet' ? 'OARS-net' : (session.model_type || 'OARS-net');
    const modelName = `${displayModelType}_${tsTag}_s${id}`;
    const classNames = Array.isArray(session.class_names) ? session.class_names : [];

    let registeredId = null;
    try {
      const regResult = await modelModel.addModel({
        name: modelName,
        type: 'detection',
        model_variant: displayModelType,
        file_path: weightsPath,
        file_size: fs.statSync(weightsPath).size || 0,
        description: `训练历史 #${id} 入库 | ${displayModelType} | ${session.num_classes || classNames.length} 类`,
        training_session_id: id,
        class_names: classNames,
        num_classes: session.num_classes || classNames.length
      });
      registeredId = regResult.id;
    } catch (regErr) {
      console.error('[训练] 同步注册到模型管理失败:', regErr);
    }

    const created = await trainingModel.createTrainedModel({
      training_session_id: id,
      model_name: modelName,
      model_type: displayModelType,
      weights_path: weightsPath,
      registered_model_id: registeredId,
      num_classes: session.num_classes || classNames.length,
      class_names: classNames,
      input_size: session.image_size || 640
    });

    res.json({
      success: true,
      id: created.id,
      model_name: modelName,
      message: `已将 ${modelName} 加入「已训练模型」列表`
    });
  } catch (error) {
    console.error('将历史会话加入已训练模型失败:', error);
    res.status(500).json({ success: false, error: '加入已训练模型失败: ' + error.message });
  }
});

/**
 * GET /api/training/models - 查询所有已训练模型
 */
router.get('/training/models', async (req, res) => {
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
 * PATCH /api/training/models/:id/note - 更新已训练模型备注（并双向同步关联的训练历史）
 */
router.patch('/training/models/:id/note', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ success: false, error: '无效的模型 ID' });
    }
    const existing = await trainingModel.getTrainedModelById(id);
    if (!existing) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }
    const note = String(req.body?.note ?? '').trim().slice(0, 200);
    await trainingModel.updateTrainedModelNote(id, note);
    res.json({ success: true, id, note, message: '模型备注已保存' });
  } catch (error) {
    console.error('更新模型备注失败:', error);
    res.status(500).json({ success: false, error: '保存模型备注失败' });
  }
});

/**
 * PUT /api/training/models/:id/activate - 激活指定模型
 */
router.put('/training/models/:id/activate', async (req, res) => {
  try {
    const trainedModels = await trainingModel.getTrainedModelById(parseInt(req.params.id));
    if (!trainedModels) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 激活 trained_models 中的记录，并同步在 models 表中激活（统一单点激活语义，无需在两处重复激活）
    const result = await trainingModel.activateModel(parseInt(req.params.id));

    let registeredId = trainedModels.registered_model_id;
    if (!registeredId) {
      const allModels = await modelModel.getAllModels();
      const normalizedWeightsPath = (trainedModels.weights_path || '').replace(/\\/g, '/');
      const matched = allModels.find(m => m.file_path && m.file_path.replace(/\\/g, '/') === normalizedWeightsPath);

      if (!matched) {
        const fileSize = trainedModels.weights_path && fs.existsSync(trainedModels.weights_path)
          ? fs.statSync(trainedModels.weights_path).size
          : 0;
        const newModel = await modelModel.addModel({
          name: trainedModels.model_name,
          type: 'detection',
          model_variant: trainedModels.model_type || '',
          file_path: trainedModels.weights_path,
          file_size: fileSize,
          description: trainedModels.note || `训练产出模型 | 来自训练会话 #${trainedModels.training_session_id || '-'}`,
          training_session_id: trainedModels.training_session_id
        });
        registeredId = newModel.id;
        await trainingModel.setRegisteredModelId(trainedModels.id, registeredId);
      } else {
        registeredId = matched.id;
        await trainingModel.setRegisteredModelId(trainedModels.id, registeredId);
      }
    }

    if (registeredId) {
      await modelModel.setActiveModel(registeredId, 'detection');
    }

    res.json({ success: true, registered_model_id: registeredId, ...result });
  } catch (error) {
    console.error('激活模型失败:', error);
    res.status(500).json({ success: false, error: '激活模型失败' });
  }
});

/**
 * PUT /api/training/models/:id/deactivate - 取消激活指定模型
 */
router.put('/training/models/:id/deactivate', async (req, res) => {
  try {
    const trainedModels = await trainingModel.getTrainedModelById(parseInt(req.params.id));
    if (!trainedModels) {
      return res.status(404).json({ success: false, error: '模型不存在' });
    }

    // 取消激活 trained_models 中的记录，并同步取消 models 表激活状态（保留记录在模型管理列表中，不误删）
    await trainingModel.deactivateModel(trainedModels.id);

    if (trainedModels.registered_model_id) {
      await modelModel.deactivateModel(trainedModels.registered_model_id);
    }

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
router.delete('/training/models/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    // 获取模型信息用于日志
    const trainedModel = await trainingModel.getTrainedModelById(id);
    const modelName = trainedModel?.model_name || `ID:${id}`;

    // 如果有关联的 models 记录，先取消激活状态
    if (trainedModel?.registered_model_id) {
      try {
        await modelModel.deactivateModel(trainedModel.registered_model_id);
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
router.get('/training/download/:sessionId', async (req, res) => {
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
router.post('/training/load', async (req, res) => {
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
router.post('/training/stop', async (req, res) => {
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
    
    // 杀死训练进程（含子进程树）
    try {
      if (processInfo.child) {
        killProcessTree(processInfo.child);
      } else {
        process.kill(processInfo.pid, 'SIGTERM');
      }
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

// ============================================================================
// SAM3 自动分割标注与 IQR 复核接口
// ============================================================================

/**
 * POST /api/training/auto-annotate/sam3 - 对指定数据批次启动 SAM3 自动分割标注
 */
router.post('/training/auto-annotate/sam3', async (req, res) => {
  try {
    const {
      batch,
      boxFormat = 'obb',
      promptType = 'point',
      promptMode = 'center',
      textConf = 0.25,
      minArea = 0.01,
      maxArea = 0.85,
      iqrMultiplier = 1.5,
      enableMosaic = false,
      augmentMode = 'copy_paste',
      mosaicCount = 12,
      kMin = 1,
      kMax = 4,
      scaleMin = 0.5,
      scaleMax = 1.2,
      rotationDeg = 30,
      exportPngAssets = false
    } = req.body || {};

    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(400).json({ success: false, error: '目标批次不存在或名称不合法' });
    }

    if (sam3Jobs.has(batch)) {
      return res.status(409).json({ success: false, error: `批次 ${batch} 正在执行 SAM3 自动标注，请稍候或先停止任务` });
    }

    if (!fs.existsSync(SAM3_SCRIPT_PATH)) {
      return res.status(500).json({ success: false, error: '未找到 SAM3 自动标注脚本（algorithm/tools/sam3_auto_annotate.py）' });
    }

    const {parts} = await resolveParts(req.app.locals.productionCatalog, req.body.workpieces);
    const resolvedWeights = await resolveSam3SegmentWeights();
    if (!resolvedWeights.available) {
      return res.status(400).json({ success: false, error: '未找到可用分割权重文件（请先在模型管理激活分割模型或部署 algorithm/weights/SAM/sam3.pt）' });
    }

    const subGroups = getBatchSubgroups(batchDir);
    if (sam3Jobs.has(batch) || vlmJobs.has(batch)) throw new PartError('该批次正在标注');
    if (parts.length) {
      if (parts.some(p=>p.label.length>40)) throw new PartError('SAM 工件标签最多 40 个字符');
      if (subGroups.length && (parts.length !== subGroups.length || subGroups.some((g,i)=>g.className !== parts[i].label)))
        throw new PartError('请按子组顺序匹配所有工件。若名称不同，请先应用到子组。');
      if (!subGroups.length && promptType !== 'text' && parts.length > 1)
        throw new PartError('单组点提示只能选择一个工件');
    }
    const rawImages = subGroups.length > 0
      ? subGroups.flatMap(g => g.files.filter(f => /\.(jpg|jpeg|png|bmp|webp)$/i.test(f) && !/^mosaic_/i.test(f)))
      : fs.readdirSync(batchDir).filter(f => {
          if (f.startsWith('_') || /^mosaic_/i.test(f)) return false;
          return /\.(jpg|jpeg|png|bmp|webp)$/i.test(f);
        });
    if (rawImages.length === 0) {
      return res.status(400).json({ success: false, error: `批次 ${batch} 中没有可标注的原始图片` });
    }

    const safeBoxFormat = boxFormat === 'hbb' ? 'hbb' : 'obb';
    const safePromptType = promptType === 'text' ? 'text' : 'point';
    const safePromptMode = promptMode === 'cross5' ? 'cross5' : 'center';
    const safeTextConf = Math.min(Math.max(Number(textConf) || 0.25, 0.05), 0.95);
    const safeMinArea = Math.min(Math.max(Number(minArea) || 0.01, 0.001), 0.9);
    const safeMaxArea = Math.min(Math.max(Number(maxArea) || 0.85, safeMinArea + 0.01), 0.99);
    const safeIqr = Math.min(Math.max(Number(iqrMultiplier) || 1.5, 0.5), 5.0);
    const safeAugmentMode = augmentMode === 'grid4' ? 'grid4' : 'copy_paste';
    const safeMosaicCount = Math.min(Math.max(parseInt(mosaicCount, 10) || 0, 0), 500);
    const safeKMin = Math.min(Math.max(parseInt(kMin, 10) || 1, 1), 8);
    const safeKMax = Math.min(Math.max(parseInt(kMax, 10) || 4, safeKMin), 10);
    const safeScaleMin = Math.min(Math.max(Number(scaleMin) || 0.5, 0.2), 1.5);
    const safeScaleMax = Math.min(Math.max(Number(scaleMax) || 1.2, safeScaleMin), 2.0);
    const safeRotationDeg = Math.min(Math.max(Number(rotationDeg) ?? 30, 0), 180);
    const autoDir = path.join(batchDir, '_sam3_auto');
    fs.mkdirSync(autoDir, { recursive: true });

    const configPath = path.join(autoDir, 'config.json');
    const progressPath = path.join(autoDir, 'progress.json');
    const jobConfig = {
      batch_dir: batchDir,
      weights_path: resolvedWeights.path,
      workpieces: parts,
      class_id: 0,
      class_name: parts[0].label,
      box_format: safeBoxFormat,
      prompt_type: safePromptType,
      prompt_mode: safePromptMode,
      text_prompts: parts.map(p=>p.label),
      text_conf: safeTextConf,
      min_area: safeMinArea,
      max_area: safeMaxArea,
      iqr_multiplier: safeIqr,
      enable_mosaic: Boolean(enableMosaic),
      augment_mode: safeAugmentMode,
      mosaic_count: Boolean(enableMosaic) ? safeMosaicCount : 0,
      k_min: safeKMin,
      k_max: safeKMax,
      scale_min: safeScaleMin,
      scale_max: safeScaleMax,
      rotation_deg: safeRotationDeg,
      export_png_assets: Boolean(exportPngAssets)
    };
    writeJsonAtomic(configPath, jobConfig);

    const startedAt = Date.now();
    writeJsonAtomic(progressPath, {
      status: 'running',
      phase: 'load_model',
      current: 0,
      total: rawImages.length,
      percent: 2,
      message: '正在启动 SAM3 自动分割进程并加载权重...',
      elapsed_sec: 0,
      updated_at: new Date().toISOString()
    });

    const args = ['-u', SAM3_SCRIPT_PATH, configPath];
    const child = spawn(pythonCmd, args, {
      cwd: path.join(__dirname, '../..'),
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true
    });
    trackProcess(child, `sam3_auto_${batch}`);

    const stderrChunks = [];
    child.stderr?.on('data', chunk => {
      stderrChunks.push(chunk.toString('utf-8'));
      if (stderrChunks.length > 40) stderrChunks.shift();
    });

    sam3Jobs.set(batch, {
      pid: child.pid,
      child,
      startedAt
    });

    child.on('close', (code, signal) => {
      const stillTracked = sam3Jobs.get(batch);
      if (stillTracked && stillTracked.pid === child.pid) {
        sam3Jobs.delete(batch);
      }
      const latestProgress = readJsonSafe(progressPath);
      if (code !== 0 && latestProgress?.status !== 'error' && latestProgress?.status !== 'stopped') {
        const errTail = stderrChunks.join('').trim().split(/\r?\n/).slice(-6).join('\n');
        writeJsonAtomic(progressPath, {
          status: 'error',
          phase: 'error',
          current: latestProgress?.current || 0,
          total: latestProgress?.total || rawImages.length,
          percent: latestProgress?.percent || 0,
          message: signal ? `SAM3 标注进程被终止 (${signal})` : `SAM3 自动标注异常退出 (code=${code})`,
          error: errTail || `exit code ${code}`,
          elapsed_sec: Math.round(((Date.now() - startedAt) / 1000) * 10) / 10,
          updated_at: new Date().toISOString()
        });
      }
    });

    child.on('error', err => {
      sam3Jobs.delete(batch);
      writeJsonAtomic(progressPath, {
        status: 'error',
        phase: 'error',
        current: 0,
        total: rawImages.length,
        percent: 0,
        message: `启动 Python 进程失败：${err.message}`,
        error: err.message,
        elapsed_sec: 0,
        updated_at: new Date().toISOString()
      });
    });

    res.json({
      success: true,
      batch,
      pid: child.pid,
      totalImages: rawImages.length,
      message: `已启动批次 ${batch} 的 SAM3 自动分割标注`
    });
  } catch (error) {
    if (error instanceof PartError) return res.status(400).json({success:false,error:error.message});
    console.error('[SAM3] 启动自动标注失败:', error);
    res.status(500).json({ success: false, error: '启动 SAM3 自动标注失败: ' + error.message });
  }
});

/**
 * GET /api/training/auto-annotate/status/:batch - 查询 SAM3 自动标注进度与结果报告
 */
router.get('/training/auto-annotate/status/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }

    const autoDir = path.join(batchDir, '_sam3_auto');
    let progress = readJsonSafe(path.join(autoDir, 'progress.json'));
    const report = readJsonSafe(path.join(autoDir, 'report.json'));
    const activeJob = sam3Jobs.get(batch);
    const running = Boolean(activeJob);

    if (running && progress) {
      progress = {
        ...progress,
        elapsed_sec: Math.round(((Date.now() - activeJob.startedAt) / 1000) * 10) / 10
      };
    } else if (!running && progress && (progress.status === 'running' || progress.status === 'starting')) {
      progress = {
        ...progress,
        status: report ? 'completed' : 'stopped',
        message: report ? '自动标注已完成' : '上次标注进程未正常结束'
      };
    }

    const resolvedWeights = await resolveSam3SegmentWeights();
    res.json({
      success: true,
      batch,
      running,
      weightsAvailable: resolvedWeights.available,
      weightsName: resolvedWeights.name,
      weightsSource: resolvedWeights.source,
      progress,
      report
    });
  } catch (error) {
    console.error('[SAM3] 读取状态失败:', error);
    res.status(500).json({ success: false, error: '读取 SAM3 状态失败' });
  }
});

/**
 * POST /api/training/auto-annotate/stop/:batch - 停止正在运行的 SAM3 自动标注任务
 */
router.post('/training/auto-annotate/stop/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }

    const job = sam3Jobs.get(batch);
    if (!job) {
      return res.json({ success: true, message: '当前批次没有正在运行的 SAM3 任务' });
    }

    try {
      killProcessTree(job.child);
    } catch (err) {
      console.error('[SAM3] 停止进程失败:', err);
    }
    sam3Jobs.delete(batch);

    const progressPath = path.join(batchDir, '_sam3_auto', 'progress.json');
    const prev = readJsonSafe(progressPath) || {};
    writeJsonAtomic(progressPath, {
      ...prev,
      status: 'stopped',
      phase: 'stopped',
      message: '已手动停止 SAM3 自动标注',
      elapsed_sec: Math.round(((Date.now() - job.startedAt) / 1000) * 10) / 10,
      updated_at: new Date().toISOString()
    });

    res.json({ success: true, message: '已停止 SAM3 自动标注任务' });
  } catch (error) {
    console.error('[SAM3] 停止自动标注失败:', error);
    res.status(500).json({ success: false, error: '停止任务失败: ' + error.message });
  }
});

/**
 * POST /api/training/auto-annotate/review/:batch - 人工复核单张样本（恢复保留 / 剔除）
 * body: { filename: string, action: 'restore' | 'reject' }
 */
router.post('/training/auto-annotate/review/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const { filename, subgroup, action } = req.body || {};

    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }
    if (!filename || typeof filename !== 'string' || !isSafePathSegment(filename)) {
      return res.status(400).json({ success: false, error: '缺少合法的 filename 参数' });
    }
    if (subgroup && (typeof subgroup !== 'string' || !isSafePathSegment(subgroup))) {
      return res.status(400).json({ success: false, error: '非法的 subgroup 参数' });
    }
    if (action !== 'restore' && action !== 'reject') {
      return res.status(400).json({ success: false, error: 'action 必须为 restore 或 reject' });
    }

    const reportPath = path.join(batchDir, '_sam3_auto', 'report.json');
    const report = readJsonSafe(reportPath);
    if (!report || !Array.isArray(report.items)) {
      return res.status(404).json({ success: false, error: '该批次暂无 SAM3 自动标注报告' });
    }

    const item = report.items.find(it =>
      it.filename === filename && (subgroup ? it.subgroup === subgroup : !it.subgroup)
    ) || report.items.find(it => it.filename === filename);
    if (!item) {
      return res.status(404).json({ success: false, error: `报告中未找到样本 ${filename}` });
    }

    const stem = path.parse(filename).name;
    const targetDir = item.subgroup && isSafePathSegment(item.subgroup)
      ? path.join(batchDir, item.subgroup)
      : batchDir;
    const txtPath = path.join(targetDir, `${stem}.txt`);
    const classesPath = path.join(batchDir, 'classes.txt');

    if (action === 'restore') {
      const restoreContent = Array.isArray(item.label_lines) && item.label_lines.length > 0
        ? item.label_lines.join('\n')
        : (item.label_line || '');
      if (!restoreContent) {
        return res.status(400).json({ success: false, error: '该样本分割失败，缺少可用标签坐标，无法直接恢复' });
      }
      fs.writeFileSync(txtPath, `${restoreContent}\n`, 'utf-8');
      if (!fs.existsSync(classesPath)) {
        const clsList = Array.isArray(report.config?.class_names) && report.config.class_names.length > 0
          ? report.config.class_names
          : [report.config?.class_name || 'target'];
        fs.writeFileSync(classesPath, `${clsList.join('\n')}\n`, 'utf-8');
      }
      item.status = 'passed';
      item.manual_override = 'restored';
      item.reason = '人工复核恢复保留';
    } else {
      if (fs.existsSync(txtPath)) {
        fs.unlinkSync(txtPath);
      }
      item.status = 'rejected_manual';
      item.manual_override = 'rejected';
      item.reason = '人工复核剔除';
    }

    // 重算统计数据
    const stats = report.stats || {};
    stats.total = report.items.length;
    stats.passed = report.items.filter(x => x.status === 'passed').length;
    stats.rejected_area = report.items.filter(x => x.status === 'rejected_area').length;
    stats.rejected_iqr = report.items.filter(x => x.status === 'rejected_iqr').length;
    stats.rejected_manual = report.items.filter(x => x.status === 'rejected_manual').length;
    stats.failed = report.items.filter(x => x.status === 'failed').length;
    report.stats = stats;
    report.updated_at = new Date().toISOString();

    writeJsonAtomic(reportPath, report);

    res.json({
      success: true,
      item,
      stats,
      message: action === 'restore' ? `已恢复保留 ${filename}` : `已剔除 ${filename}`
    });
  } catch (error) {
    console.error('[SAM3] 复核样本失败:', error);
    res.status(500).json({ success: false, error: '复核操作失败: ' + error.message });
  }
});

/**
 * GET /api/training/auto-annotate/preview/:batch/:kind/:filename - 获取叠加标注框的调试预览图
 * kind: 'debug' | 'mosaic'
 */
router.get('/training/auto-annotate/preview/:batch/:kind/:filename', async (req, res) => {
  try {
    const { batch, kind, filename } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !isSafePathSegment(filename)) {
      return res.status(400).json({ success: false, error: '非法参数' });
    }
    if (kind !== 'debug' && kind !== 'mosaic') {
      return res.status(400).json({ success: false, error: '无效的预览类型' });
    }
    const subFolder = kind === 'mosaic' ? 'mosaic_debug' : 'debug';
    const filePath = path.join(batchDir, '_sam3_auto', subFolder, filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: '预览图不存在' });
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[SAM3] 获取预览图失败:', error);
    res.status(500).json({ success: false, error: '获取预览图失败' });
  }
});

/**
 * GET /api/training/auto-annotate/label/:batch/:stem - 获取样本 YOLO .txt 标签内容（支持已剔除样本预览候选坐标）
 */
router.get('/training/auto-annotate/label/:batch/:stem', async (req, res) => {
  try {
    const { batch, stem } = req.params;
    const subgroup = typeof req.query.subgroup === 'string' && req.query.subgroup.trim() ? req.query.subgroup.trim() : null;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !isSafePathSegment(stem) || (subgroup && !isSafePathSegment(subgroup))) {
      return res.status(400).json({ success: false, error: '非法参数' });
    }

    const txtPath = subgroup
      ? path.join(batchDir, subgroup, `${stem}.txt`)
      : path.join(batchDir, `${stem}.txt`);
    const report = readJsonSafe(path.join(batchDir, '_sam3_auto', 'report.json'));
    const boxFormat = report?.config?.box_format || 'obb';
    const className = report?.config?.class_name || 'target';

    if (fs.existsSync(txtPath)) {
      const content = fs.readFileSync(txtPath, 'utf-8').trim();
      return res.json({
        success: true,
        existsOnDisk: true,
        boxFormat,
        className,
        content
      });
    }

    // 若磁盘已剔除，尝试从 report.json 返回候选坐标方便人工复核
    const matched = report?.items?.find(it =>
      path.parse(it.filename).name === stem && (subgroup ? it.subgroup === subgroup : true)
    );
    if (matched && matched.label_line) {
      return res.json({
        success: true,
        existsOnDisk: false,
        boxFormat,
        className,
        content: matched.label_line
      });
    }

    return res.json({
      success: true,
      existsOnDisk: false,
      boxFormat,
      className,
      content: ''
    });
  } catch (error) {
    console.error('[SAM3] 读取标签内容失败:', error);
    res.status(500).json({ success: false, error: '读取标签失败' });
  }
});

// ============================================================================
// 复杂场景自动标注（Agnes 3.0 Flash · 每 5 张一轮 · OpenAI 兼容多模态底座）
// ============================================================================

const DEFAULT_VLM_CONFIG = {
  baseUrl: 'https://apihub.agnes-ai.cn/v1',
  model: 'agnes-3.0-flash',
  apiKey: '',
  roundSize: 5,
  maxSide: 1024,
  requestDelay: 0.8
};

function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function readVlmConfig() {
  let saved = {};
  try {
    if (fs.existsSync(VLM_CONFIG_PATH)) {
      saved = JSON.parse(fs.readFileSync(VLM_CONFIG_PATH, 'utf-8')) || {};
    }
  } catch {}
  const envKey = process.env.IPRIS_VLM_API_KEY || process.env.AGNES_API_KEY || '';
  return {
    baseUrl: String(saved.baseUrl || DEFAULT_VLM_CONFIG.baseUrl).trim(),
    model: String(saved.model || DEFAULT_VLM_CONFIG.model).trim(),
    apiKey: String(saved.apiKey || envKey || '').trim(),
    roundSize: Math.max(1, Math.min(5, Number(saved.roundSize || DEFAULT_VLM_CONFIG.roundSize))),
    maxSide: Math.max(320, Math.min(2048, Number(saved.maxSide || DEFAULT_VLM_CONFIG.maxSide))),
    requestDelay: Math.max(0, Math.min(10, Number(saved.requestDelay ?? DEFAULT_VLM_CONFIG.requestDelay)))
  };
}

function writeVlmConfig(nextCfg) {
  const dir = path.dirname(VLM_CONFIG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(VLM_CONFIG_PATH, JSON.stringify(nextCfg, null, 2), 'utf-8');
}

function isLocalVlmEndpoint(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?/i.test(String(url || '').trim());
}

function exportVlmReportToDisk(batchDir, report) {
  const items = Array.isArray(report?.items) ? report.items : [];
  const classNames = Array.isArray(report?.class_names) && report.class_names.length > 0
    ? report.class_names
    : ['target'];
  const useObb = report?.box_format === 'obb';

  let exportedFiles = 0;
  let exportedBoxes = 0;
  let passedCount = 0;
  let emptyCount = 0;
  let failedCount = 0;
  const classCounts = Object.fromEntries(classNames.map(c => [c, 0]));

  for (const item of items) {
    const relPath = item.rel_path || item.filename;
    if (!relPath) continue;
    const imgPath = path.join(batchDir, relPath);
    const parsed = path.parse(imgPath);
    const txtPath = path.join(parsed.dir, `${parsed.name}.txt`);

    if (item.status === 'failed') {
      failedCount += 1;
      if (fs.existsSync(txtPath)) {
        try { fs.unlinkSync(txtPath); } catch {}
      }
      continue;
    }

    if (item.excluded) {
      if (fs.existsSync(txtPath)) {
        try { fs.unlinkSync(txtPath); } catch {}
      }
      continue;
    }

    const activeBoxes = (item.boxes || []).filter(b => !b.removed);
    item.box_count = activeBoxes.length;
    const lines = [];
    for (const b of activeBoxes) {
      if (useObb && b.yolo_obb) {
        lines.push(b.yolo_obb);
      } else if (useObb && Array.isArray(b.box) && b.box.length === 4) {
        const [x1, y1, x2, y2] = b.box;
        lines.push(`${b.class_id} ${x1.toFixed(6)} ${y1.toFixed(6)} ${x2.toFixed(6)} ${y1.toFixed(6)} ${x2.toFixed(6)} ${y2.toFixed(6)} ${x1.toFixed(6)} ${y2.toFixed(6)}`);
      } else if (b.yolo_hbb) {
        lines.push(b.yolo_hbb);
      }
      if (b.class_name && Object.prototype.hasOwnProperty.call(classCounts, b.class_name)) {
        classCounts[b.class_name] += 1;
      }
    }

    if (lines.length > 0) {
      fs.writeFileSync(txtPath, `${lines.join('\n')}\n`, 'utf-8');
      exportedFiles += 1;
      exportedBoxes += lines.length;
      passedCount += 1;
      item.status = 'passed';
    } else {
      fs.writeFileSync(txtPath, '', 'utf-8');
      emptyCount += 1;
      item.status = 'empty';
    }
  }

  fs.writeFileSync(path.join(batchDir, 'classes.txt'), `${classNames.join('\n')}\n`, 'utf-8');

  report.summary = {
    ...(report.summary || {}),
    total: items.length,
    passed: passedCount,
    empty: emptyCount,
    failed: failedCount,
    exported_files: exportedFiles,
    exported_boxes: exportedBoxes,
    class_counts: classCounts
  };
  return report.summary;
}

/**
 * GET /api/training/vlm/config - 获取复杂场景 VLM 底座配置（API Key 脱敏）
 */
router.get('/training/vlm/config', async (_req, res) => {
  try {
    const cfg = readVlmConfig();
    res.json({
      success: true,
      data: {
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        hasApiKey: Boolean(cfg.apiKey),
        apiKeyMasked: maskApiKey(cfg.apiKey),
        roundSize: cfg.roundSize,
        maxSide: cfg.maxSide,
        requestDelay: cfg.requestDelay
      }
    });
  } catch (error) {
    console.error('[VLM] 读取配置失败:', error);
    res.status(500).json({ success: false, error: '读取 VLM 配置失败' });
  }
});

/**
 * PUT /api/training/vlm/config - 保存复杂场景 VLM 底座配置
 */
router.put('/training/vlm/config', async (req, res) => {
  try {
    const prev = readVlmConfig();
    const rawKey = req.body?.apiKey !== undefined ? String(req.body.apiKey).trim() : undefined;
    const nextApiKey = rawKey === undefined
      ? prev.apiKey
      : (rawKey === '' ? '' : (rawKey.includes('****') ? prev.apiKey : rawKey));

    const nextCfg = {
      baseUrl: String(req.body?.baseUrl || prev.baseUrl || DEFAULT_VLM_CONFIG.baseUrl).trim(),
      model: String(req.body?.model || prev.model || DEFAULT_VLM_CONFIG.model).trim(),
      apiKey: nextApiKey,
      roundSize: Math.max(1, Math.min(5, Number(req.body?.roundSize ?? prev.roundSize ?? 5))),
      maxSide: Math.max(320, Math.min(2048, Number(req.body?.maxSide ?? prev.maxSide ?? 1024))),
      requestDelay: Math.max(0, Math.min(10, Number(req.body?.requestDelay ?? prev.requestDelay ?? 0.8)))
    };

    writeVlmConfig(nextCfg);
    res.json({
      success: true,
      data: {
        baseUrl: nextCfg.baseUrl,
        model: nextCfg.model,
        hasApiKey: Boolean(nextCfg.apiKey),
        apiKeyMasked: maskApiKey(nextCfg.apiKey),
        roundSize: nextCfg.roundSize,
        maxSide: nextCfg.maxSide,
        requestDelay: nextCfg.requestDelay
      },
      message: 'Agnes / VLM 底座配置已保存'
    });
  } catch (error) {
    console.error('[VLM] 保存配置失败:', error);
    res.status(500).json({ success: false, error: '保存 VLM 配置失败' });
  }
});

/**
 * POST /api/training/vlm/test - 测试 Agnes / OpenAI 兼容节点连通性
 */
router.post('/training/vlm/test', async (req, res) => {
  try {
    const saved = readVlmConfig();
    const baseUrl = String(req.body?.baseUrl || saved.baseUrl).trim();
    const model = String(req.body?.model || saved.model).trim();
    const rawKey = req.body?.apiKey !== undefined ? String(req.body.apiKey).trim() : '';
    const apiKey = rawKey && !rawKey.includes('****') ? rawKey : saved.apiKey;

    if (!apiKey && !isLocalVlmEndpoint(baseUrl)) {
      return res.status(400).json({ success: false, error: '请先填写并保存 Agnes API Key（本地节点可留空）' });
    }

    const tmpDir = path.join(__dirname, '../tmp');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const tmpCfgPath = path.join(tmpDir, `vlm_test_${Date.now()}.json`);
    fs.writeFileSync(tmpCfgPath, JSON.stringify({ base_url: baseUrl, api_key: apiKey, model }), 'utf-8');

    const result = await new Promise((resolve) => {
      const child = spawn(pythonCmd, ['-u', VLM_SCRIPT_PATH, '--config', tmpCfgPath, '--test'], {
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });
      trackProcess(child);
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        killProcessTree(child);
        resolve({ success: false, error: '连通性测试超时（>30s）' });
      }, 30000);
      child.stdout.on('data', d => { stdout += d.toString(); });
      child.stderr.on('data', d => { stderr += d.toString(); });
      child.on('close', () => {
        clearTimeout(timer);
        try { fs.unlinkSync(tmpCfgPath); } catch {}
        try {
          const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
          resolve(JSON.parse(lines[lines.length - 1] || '{}'));
        } catch {
          resolve({ success: false, error: stderr.slice(-240) || '测试脚本返回异常' });
        }
      });
    });

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error || '连通性测试失败', data: result });
    }
    res.json({ success: true, data: result, message: `连接成功（${result.model} · ${result.latency_ms}ms）` });
  } catch (error) {
    console.error('[VLM] 连通性测试失败:', error);
    res.status(500).json({ success: false, error: '连通性测试失败: ' + error.message });
  }
});

/**
 * POST /api/training/vlm/start - 启动复杂场景 Agnes 3.0 Flash 分轮自动标注（默认每 5 张一轮）
 */
router.post('/training/vlm/start', async (req, res) => {
  try {
    const batch = String(req.body?.batch || '').trim();
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(400).json({ success: false, error: '无效的数据批次' });
    }
    if (vlmJobs.has(batch)) {
      return res.status(409).json({ success: false, error: `批次 ${batch} 已有复杂场景标注任务正在运行` });
    }

    const saved = readVlmConfig();
    const baseUrl = String(req.body?.baseUrl || saved.baseUrl).trim();
    const model = String(req.body?.model || saved.model || 'agnes-3.0-flash').trim();
    const rawKey = req.body?.apiKey !== undefined ? String(req.body.apiKey).trim() : '';
    const apiKey = rawKey && !rawKey.includes('****') ? rawKey : saved.apiKey;
    const mockMode = Boolean(req.body?.mockMode);

    if (!mockMode && !apiKey && !isLocalVlmEndpoint(baseUrl)) {
      return res.status(400).json({ success: false, error: '请先在上方配置并保存 Agnes API Key 后再启动标注' });
    }

    const {parts,refs} = await resolveParts(req.app.locals.productionCatalog,req.body.workpieces,true,req.body.referenceMosaic === true);
    const classNames = parts.map(p=>p.label);
    const roundSize = Math.max(1, Math.min(5 - refs.length, Math.floor(Number(req.body?.roundSize ?? saved.roundSize) || 5)));
    const maxSide = Math.max(320, Math.min(2048, Number(req.body?.maxSide ?? saved.maxSide ?? 1024)));
    const requestDelay = Math.max(0, Math.min(10, Number(req.body?.requestDelay ?? saved.requestDelay ?? 0.8)));
    const nmsIou = Math.max(0.2, Math.min(0.95, Number(req.body?.nmsIou ?? 0.65)));
    const boxFormat = req.body?.boxFormat === 'obb' ? 'obb' : 'hbb';
    const useSamRefine = Boolean(req.body?.useSamRefine);
    const resume = req.body?.resume !== false;
    const sceneHint = String(req.body?.sceneHint || '').trim().slice(0, 400);

    let samWeightsPath = '';
    if (useSamRefine) {
      const resolvedSeg = await resolveSam3SegmentWeights();
      if (resolvedSeg.available) samWeightsPath = resolvedSeg.path;
    }

    if (vlmJobs.has(batch) || sam3Jobs.has(batch)) throw new PartError('该批次正在标注');
    const outDir = path.join(batchDir, '_vlm_auto');
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    if (!resume) {
      const cacheFile = path.join(outDir, 'cache.json');
      if (fs.existsSync(cacheFile)) {
        try { fs.unlinkSync(cacheFile); } catch {}
      }
    }

    const jobConfigPath = path.join(outDir, 'job_config.json');
    const jobCfg = {
      batch_dir: batchDir,
      base_url: baseUrl,
      api_key: apiKey,
      model,
      class_names: classNames,
      workpieces: parts, references: refs,
      scene_hint: sceneHint,
      round_size: roundSize,
      max_side: maxSide,
      request_delay: requestDelay,
      nms_iou: nmsIou,
      box_format: boxFormat,
      use_sam_refine: useSamRefine,
      sam_weights_path: samWeightsPath,
      resume,
      mock_mode: mockMode
    };
    fs.writeFileSync(jobConfigPath, JSON.stringify(jobCfg, null, 2), 'utf-8');

    const child = spawn(pythonCmd, ['-u', VLM_SCRIPT_PATH, '--config', jobConfigPath], {
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    trackProcess(child);
    vlmJobs.set(batch, { pid: child.pid, child, startedAt: Date.now() });

    let stderrTail = '';
    child.stderr.on('data', d => {
      stderrTail = (stderrTail + d.toString()).slice(-1500);
    });
    child.on('close', (code) => {
      vlmJobs.delete(batch);
      // 清理包含 API Key 的临时 job_config.json
      try { fs.unlinkSync(jobConfigPath); } catch {}
      if (code !== 0) {
        const progressPath = path.join(outDir, 'progress.json');
        const cur = readJsonSafe(progressPath);
        if (!cur || cur.status === 'running') {
          fs.writeFileSync(progressPath, JSON.stringify({
            status: 'failed',
            phase: 'error',
            message: `复杂场景标注进程异常退出 (code=${code})`,
            error: stderrTail || `exit code ${code}`
          }, null, 2), 'utf-8');
        }
      }
    });

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'training',
      level: 'info',
      message: `启动复杂场景自动标注 [${batch}]：模型 ${model}，每轮 ${roundSize} 张，类别 [${classNames.join(', ')}]`,
      operator: req.user?.username || '系统'
    });

    res.json({
      success: true,
      batch,
      model,
      roundSize,
      message: `已启动复杂场景分轮标注（${model} · 每轮 ${roundSize} 张）`
    });
  } catch (error) {
    if (error instanceof PartError) return res.status(400).json({success:false,error:error.message});
    console.error('[VLM] 启动标注失败:', error);
    res.status(500).json({ success: false, error: '启动复杂场景标注失败: ' + error.message });
  }
});

/**
 * GET /api/training/vlm/status/:batch - 查询复杂场景分轮标注进度与结果报告
 */
router.get('/training/vlm/status/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }
    const outDir = path.join(batchDir, '_vlm_auto');
    const activeJob = vlmJobs.get(batch);
    const running = Boolean(activeJob);
    let progress = readJsonSafe(path.join(outDir, 'progress.json'));
    const report = readJsonSafe(path.join(outDir, 'report.json'));
    const cache = readJsonSafe(path.join(outDir, 'cache.json'));
    const cacheCount = cache?.items ? Object.keys(cache.items).length : 0;

    if (running && progress) {
      progress = {
        ...progress,
        elapsed_sec: Math.round(((Date.now() - activeJob.startedAt) / 1000) * 10) / 10
      };
    } else if (!running && progress && progress.status === 'running') {
      progress = {
        ...progress,
        status: report ? 'completed' : 'stopped',
        message: report ? '复杂场景自动标注已完成' : '上次标注进程未正常结束，可开启断点续跑继续'
      };
    }

    res.json({
      success: true,
      batch,
      running,
      cacheCount,
      progress,
      report
    });
  } catch (error) {
    console.error('[VLM] 读取状态失败:', error);
    res.status(500).json({ success: false, error: '读取复杂场景标注状态失败' });
  }
});

/**
 * POST /api/training/vlm/stop/:batch - 停止正在运行的复杂场景标注任务
 */
router.post('/training/vlm/stop/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const job = vlmJobs.get(batch);
    if (!job) {
      return res.json({ success: true, message: '当前没有运行中的复杂场景标注任务' });
    }
    killProcessTree(job.child);
    vlmJobs.delete(batch);
    const batchDir = resolveBatchDir(batch);
    if (batchDir) {
      const progressPath = path.join(batchDir, '_vlm_auto', 'progress.json');
      const cur = readJsonSafe(progressPath) || {};
      fs.writeFileSync(progressPath, JSON.stringify({
        ...cur,
        status: 'stopped',
        message: '已人工停止（已完成轮次已自动缓存，下次可断点续跑）'
      }, null, 2), 'utf-8');
    }
    res.json({ success: true, message: '已停止复杂场景标注任务' });
  } catch (error) {
    console.error('[VLM] 停止任务失败:', error);
    res.status(500).json({ success: false, error: '停止任务失败' });
  }
});

/**
 * DELETE /api/training/vlm/cache/:batch - 清空该批次断点缓存
 */
router.delete('/training/vlm/cache/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }
    const cachePath = path.join(batchDir, '_vlm_auto', 'cache.json');
    if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
    res.json({ success: true, message: '已清空该批次断点缓存' });
  } catch (error) {
    res.status(500).json({ success: false, error: '清空缓存失败' });
  }
});

/**
 * POST /api/training/vlm/review/:batch - 人工复核：整图剔除/恢复，或按 box_id 删除/恢复单个目标框并实时重写 .txt
 */
router.post('/training/vlm/review/:batch', async (req, res) => {
  try {
    const { batch } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }
    const reportPath = path.join(batchDir, '_vlm_auto', 'report.json');
    const report = readJsonSafe(reportPath);
    if (!report || !Array.isArray(report.items)) {
      return res.status(404).json({ success: false, error: '尚未生成复杂场景标注报告' });
    }

    const relPath = String(req.body?.relPath || '').trim();
    const item = report.items.find(it => (it.rel_path || it.filename) === relPath);
    if (!item) {
      return res.status(404).json({ success: false, error: '未找到对应样本' });
    }

    if (typeof req.body?.excluded === 'boolean') {
      item.excluded = req.body.excluded;
    }
    if (req.body?.boxId !== undefined && typeof req.body?.removed === 'boolean') {
      const box = (item.boxes || []).find(b => b.box_id === Number(req.body.boxId));
      if (box) {
        box.removed = req.body.removed;
      }
    }

    const summary = exportVlmReportToDisk(batchDir, report);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');

    res.json({ success: true, summary, item });
  } catch (error) {
    console.error('[VLM] 人工复核更新失败:', error);
    res.status(500).json({ success: false, error: '复核更新失败: ' + error.message });
  }
});

/**
 * GET /api/training/vlm/debug/:batch/:filename - 获取复杂场景检测框调试预览图
 */
router.get('/training/vlm/debug/:batch/:filename', async (req, res) => {
  try {
    const { batch, filename } = req.params;
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !isSafePathSegment(filename)) {
      return res.status(400).json({ success: false, error: '非法路径参数' });
    }
    const filePath = path.join(batchDir, '_vlm_auto', 'debug', filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: '预览图不存在' });
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(filePath);
  } catch (error) {
    res.status(500).json({ success: false, error: '获取预览图失败' });
  }
});

/**
 * PATCH /api/training/batches/:folder/rename - 重命名原始图像批次文件夹
 */
router.patch('/training/batches/:folder/rename', async (req, res) => {
  try {
    const oldFolder = String(req.params.folder || '').trim();
    const oldDir = resolveBatchDir(oldFolder);
    if (!oldDir || !fs.existsSync(oldDir)) {
      return res.status(404).json({ success: false, error: '原批次不存在' });
    }
    if (sam3Jobs.has(oldFolder) || vlmJobs.has(oldFolder)) {
      return res.status(409).json({ success: false, error: '该批次正在执行自动标注，请先停止后再重命名' });
    }
    const rawNewName = String(req.body?.newName || '').trim();
    const cleaned = rawNewName
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60);
    if (!cleaned || cleaned.startsWith('_')) {
      return res.status(400).json({ success: false, error: '批次名称无效（不能为空或以下划线开头）' });
    }
    if (cleaned === oldFolder) {
      return res.json({ success: true, folder: oldFolder, message: '名称未变化' });
    }
    const newDir = path.join(TRAINING_DATA_DIR, cleaned);
    if (fs.existsSync(newDir)) {
      if (!batchHasAnyImages(newDir) && !sam3Jobs.has(cleaned) && !vlmJobs.has(cleaned)) {
        fs.rmSync(newDir, { recursive: true, force: true });
      } else {
        return res.status(409).json({ success: false, error: `批次名称「${cleaned}」已存在` });
      }
    }
    let renamed = false;
    let lastRenameErr = null;
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        fs.renameSync(oldDir, newDir);
        renamed = true;
        break;
      } catch (e) {
        lastRenameErr = e;
        if (e && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')) {
          await new Promise(r => setTimeout(r, 100 * attempt));
        } else {
          throw e;
        }
      }
    }
    if (!renamed) {
      // Windows 兜底：当目录句柄被短暂占用导致 rename EPERM 时，复制后清理原目录
      try {
        fs.cpSync(oldDir, newDir, { recursive: true });
        try {
          fs.rmSync(oldDir, { recursive: true, force: true });
          renamed = true;
        } catch (rmErr) {
          // 若原目录被外部程序死锁无法删除，回滚新目录并提示用户
          try { fs.rmSync(newDir, { recursive: true, force: true }); } catch {}
          return res.status(409).json({
            success: false,
            error: `批次目录「${oldFolder}」正被系统文件管理器或其他程序占用，请关闭对应窗口后再重命名`
          });
        }
      } catch {
        throw lastRenameErr;
      }
    }
    res.json({ success: true, oldFolder, folder: cleaned, message: `批次已重命名为「${cleaned}」` });
  } catch (error) {
    console.error('[训练] 重命名批次失败:', error);
    res.status(500).json({ success: false, error: '重命名批次失败: ' + error.message });
  }
});

/**
 * POST /api/training/batches/merge - 合并多个原始数据批次为一个新的原始批次（写入 training_data，可直接继续标注）
 * Body:
 *   batches: string[]                        // 至少 2 个源批次名
 *   targetName?: string                      // 新批次名称（可选，留空自动编号 image_fileN）
 *   mode?: 'flat' | 'by_class'               // flat=平铺到同一目录；by_class=按源批次拆分为多类别子组
 *   classNames?: Record<string, string>      // mode='by_class' 时每个源批次对应的类别名称
 *   deleteSources?: boolean                  // 合并完成后是否删除源批次（默认 false）
 */
router.post('/training/batches/merge', async (req, res) => {
  let createdTargetDir = null;
  try {
    const rawBatches = Array.isArray(req.body?.batches) ? req.body.batches : [];
    const sourceBatches = [...new Set(rawBatches.map(b => String(b || '').trim()).filter(Boolean))];
    if (sourceBatches.length < 2) {
      return res.status(400).json({ success: false, error: '请至少选择 2 个原始批次进行合并' });
    }

    const mode = req.body?.mode === 'by_class' ? 'by_class' : 'flat';
    const deleteSources = Boolean(req.body?.deleteSources);
    const customClassNames = req.body?.classNames && typeof req.body.classNames === 'object' ? req.body.classNames : {};

    // 校验所有源批次存在且未在执行自动标注
    const sourceInfos = [];
    for (const batchName of sourceBatches) {
      const dir = resolveBatchDir(batchName);
      if (!dir || !fs.existsSync(dir)) {
        return res.status(404).json({ success: false, error: `源批次「${batchName}」不存在` });
      }
      if (sam3Jobs.has(batchName) || vlmJobs.has(batchName)) {
        return res.status(409).json({ success: false, error: `批次「${batchName}」正在执行自动标注，请先停止后再合并` });
      }
      sourceInfos.push({ batchName, dir });
    }

    // 确定目标批次名
    const rawTarget = String(req.body?.targetName || '').trim();
    let targetFolder = '';
    if (rawTarget) {
      const cleaned = rawTarget
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/\.\.+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60);
      if (!cleaned || cleaned.startsWith('_')) {
        return res.status(400).json({ success: false, error: '目标批次名称无效（不能为空或以下划线开头）' });
      }
      targetFolder = cleaned;
    } else {
      let idx = 1;
      while (fs.existsSync(path.join(TRAINING_DATA_DIR, `image_file${idx}`))) {
        idx += 1;
      }
      targetFolder = `image_file${idx}`;
    }

    const targetDir = resolveBatchDir(targetFolder);
    if (!targetDir) {
      return res.status(400).json({ success: false, error: '目标批次名称不合法' });
    }
    if (fs.existsSync(targetDir)) {
      if (!batchHasAnyImages(targetDir) && !sam3Jobs.has(targetFolder) && !vlmJobs.has(targetFolder)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      } else {
        return res.status(409).json({ success: false, error: `批次名称「${targetFolder}」已存在，请更换名称` });
      }
    }

    fs.mkdirSync(targetDir, { recursive: true });
    createdTargetDir = targetDir;

    const allowedExts = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];
    const annExts = ['.txt', '.json', '.xml'];

    const listDirRawImages = (dirPath) => {
      if (!fs.existsSync(dirPath)) return [];
      return fs.readdirSync(dirPath).filter(f => {
        if (f.startsWith('_') || f.startsWith('.')) return false;
        if (/^mosaic_/i.test(f)) return false;
        const fp = path.join(dirPath, f);
        try {
          return fs.statSync(fp).isFile() && allowedExts.includes(path.extname(f).toLowerCase());
        } catch {
          return false;
        }
      });
    };

    const copyImageWithAnnotations = (srcDir, imgName, dstDir, usedNames, prefix) => {
      const parsed = path.parse(imgName);
      const ext = parsed.ext;
      let dstStem = parsed.name;
      let dstName = `${dstStem}${ext}`;
      if (usedNames.has(dstName.toLowerCase()) || fs.existsSync(path.join(dstDir, dstName))) {
        dstStem = `${prefix}_${parsed.name}`;
        dstName = `${dstStem}${ext}`;
        let suffix = 1;
        while (usedNames.has(dstName.toLowerCase()) || fs.existsSync(path.join(dstDir, dstName))) {
          dstStem = `${prefix}_${parsed.name}_${suffix}`;
          dstName = `${dstStem}${ext}`;
          suffix += 1;
        }
      }
      usedNames.add(dstName.toLowerCase());
      fs.copyFileSync(path.join(srcDir, imgName), path.join(dstDir, dstName));

      let copiedAnn = 0;
      for (const aExt of annExts) {
        const srcAnn = path.join(srcDir, `${parsed.name}${aExt}`);
        if (fs.existsSync(srcAnn)) {
          fs.copyFileSync(srcAnn, path.join(dstDir, `${dstStem}${aExt}`));
          copiedAnn += 1;
        }
      }
      return copiedAnn;
    };

    let totalImages = 0;
    let totalAnnotations = 0;
    const resultGroups = [];

    if (mode === 'flat') {
      const usedNames = new Set();
      for (const { batchName, dir } of sourceInfos) {
        const subgroups = getBatchSubgroups(dir);
        if (subgroups.length > 0) {
          for (const sg of subgroups) {
            const imgs = listDirRawImages(sg.dirPath);
            for (const imgName of imgs) {
              totalAnnotations += copyImageWithAnnotations(sg.dirPath, imgName, targetDir, usedNames, `${batchName}_${sg.className}`);
              totalImages += 1;
            }
          }
        } else {
          const imgs = listDirRawImages(dir);
          for (const imgName of imgs) {
            totalAnnotations += copyImageWithAnnotations(dir, imgName, targetDir, usedNames, batchName);
            totalImages += 1;
          }
        }
      }
    } else {
      // mode === 'by_class'：按源批次（或其内部子组）生成多类别子目录结构
      const groupMap = new Map(); // lowerClassName -> { classId, className, subDir, subgroup, usedNames, count }
      const ensureGroup = (rawClassName) => {
        const cleanName = String(rawClassName || '').trim().slice(0, 40) || `class_${groupMap.size}`;
        const key = cleanName.toLowerCase();
        if (groupMap.has(key)) return groupMap.get(key);
        const classId = groupMap.size;
        const subgroup = makeClassSubgroupDirName(classId, cleanName);
        const subDir = path.join(targetDir, subgroup);
        fs.mkdirSync(subDir, { recursive: true });
        writeJsonAtomic(path.join(subDir, '_class_meta.json'), { classId, className: cleanName });
        const entry = { classId, className: cleanName, subDir, subgroup, usedNames: new Set(), count: 0 };
        groupMap.set(key, entry);
        return entry;
      };

      for (const { batchName, dir } of sourceInfos) {
        const subgroups = getBatchSubgroups(dir);
        if (subgroups.length > 0) {
          for (const sg of subgroups) {
            const imgs = listDirRawImages(sg.dirPath);
            if (imgs.length === 0) continue;
            const grp = ensureGroup(sg.className);
            for (const imgName of imgs) {
              totalAnnotations += copyImageWithAnnotations(sg.dirPath, imgName, grp.subDir, grp.usedNames, batchName);
              grp.count += 1;
              totalImages += 1;
            }
          }
        } else {
          const imgs = listDirRawImages(dir);
          if (imgs.length === 0) continue;
          const desiredName = String(customClassNames[batchName] || '').trim();
          if (!desiredName) {
            try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch {}
            createdTargetDir = null;
            return res.status(400).json({ success: false, error: `请为批次「${batchName}」选择工件库中对应的目标工件` });
          }
          const grp = ensureGroup(desiredName);
          for (const imgName of imgs) {
            totalAnnotations += copyImageWithAnnotations(dir, imgName, grp.subDir, grp.usedNames, batchName);
            grp.count += 1;
            totalImages += 1;
          }
        }
      }

      syncBatchClassesTxt(targetDir);
      for (const grp of groupMap.values()) {
        resultGroups.push({ classId: grp.classId, className: grp.className, subgroup: grp.subgroup, imageCount: grp.count });
      }
    }

    if (totalImages === 0) {
      try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch {}
      createdTargetDir = null;
      return res.status(400).json({ success: false, error: '所选批次中未找到可合并的原始图像文件' });
    }

    createdTargetDir = null; // 已成功落盘，不再回滚

    const deletedSources = [];
    const failedDeletes = [];
    if (deleteSources) {
      for (const { batchName, dir } of sourceInfos) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
          deletedSources.push(batchName);
        } catch {
          failedDeletes.push(batchName);
        }
      }
    }

    const modeLabel = mode === 'by_class' ? `按类别拆分为 ${resultGroups.length} 个类别子组` : '平铺合并为单批次';
    const extraMsg = deleteSources
      ? (failedDeletes.length > 0 ? `；原批次已删除 ${deletedSources.length} 个（${failedDeletes.join('、')} 被占用未能删除）` : `；已删除 ${deletedSources.length} 个原批次`)
      : '';

    res.json({
      success: true,
      folder: targetFolder,
      mode,
      totalImages,
      totalAnnotations,
      classGroups: resultGroups,
      deletedSources,
      message: `已将 ${sourceBatches.length} 个批次合并为「${targetFolder}」（共 ${totalImages} 张图，${modeLabel}${extraMsg}）`
    });
  } catch (error) {
    if (createdTargetDir && fs.existsSync(createdTargetDir)) {
      try { fs.rmSync(createdTargetDir, { recursive: true, force: true }); } catch {}
    }
    console.error('[训练] 合并原始批次失败:', error);
    res.status(500).json({ success: false, error: '合并原始批次失败: ' + error.message });
  }
});

/**
 * DELETE /api/training/annotations/:batch - 删除指定批次的上一轮标注结果（保留原始图像）
 * query.scope: all (默认) | sam3 | vlm
 */
router.delete('/training/annotations/:batch', async (req, res) => {
  try {
    const batch = String(req.params.batch || '').trim();
    const scope = ['sam3', 'vlm', 'all'].includes(String(req.query.scope || '').toLowerCase())
      ? String(req.query.scope).toLowerCase()
      : 'all';
    const batchDir = resolveBatchDir(batch);
    if (!batchDir || !fs.existsSync(batchDir)) {
      return res.status(404).json({ success: false, error: '批次不存在' });
    }
    if (sam3Jobs.has(batch) || vlmJobs.has(batch)) {
      return res.status(409).json({ success: false, error: '该批次正在执行自动标注，请先停止后再删除标注结果' });
    }

    let removedLabels = 0;
    let removedMosaic = 0;

    // 1. 删除自动标注工作目录（_sam3_auto / _vlm_auto / _mosaic）
    if (scope === 'all' || scope === 'sam3') {
      const sam3Dir = path.join(batchDir, '_sam3_auto');
      if (fs.existsSync(sam3Dir)) fs.rmSync(sam3Dir, { recursive: true, force: true });
      const mosaicDir = path.join(batchDir, '_mosaic');
      if (fs.existsSync(mosaicDir)) fs.rmSync(mosaicDir, { recursive: true, force: true });
    }
    if (scope === 'all' || scope === 'vlm') {
      const vlmDir = path.join(batchDir, '_vlm_auto');
      if (fs.existsSync(vlmDir)) fs.rmSync(vlmDir, { recursive: true, force: true });
    }

    // 2. 删除批次根目录及 1 级类别子目录下的 .txt 标签、classes.txt 与合成增强图（严格保留原始图像）
    const cleanDirLabels = (dirPath, isRoot) => {
      if (!fs.existsSync(dirPath)) return;
      for (const entry of fs.readdirSync(dirPath)) {
        const full = path.join(dirPath, entry);
        let stat;
        try { stat = fs.statSync(full); } catch { continue; }
        if (stat.isDirectory()) {
          if (isRoot && !entry.startsWith('_')) {
            cleanDirLabels(full, false);
          }
          continue;
        }
        const lower = entry.toLowerCase();
        if (lower.endsWith('.txt')) {
          try { fs.unlinkSync(full); removedLabels += 1; } catch {}
        } else if (isRoot && (scope === 'all' || scope === 'sam3') && /^mosaic_/i.test(entry)) {
          try { fs.unlinkSync(full); removedMosaic += 1; } catch {}
        }
      }
    };
    cleanDirLabels(batchDir, true);

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'training',
      level: 'info',
      message: `清空批次 [${batch}] 上一轮标注结果 (scope=${scope})：删除 ${removedLabels} 个标签文件、${removedMosaic} 张合成图，原始图像已保留`,
      operator: req.user?.username || '系统'
    });

    res.json({
      success: true,
      batch,
      scope,
      removedLabels,
      removedMosaic,
      message: `已删除上一轮标注结果（清理 ${removedLabels} 个标签${removedMosaic > 0 ? `、${removedMosaic} 张合成图` : ''}，原始图像已完整保留）`
    });
  } catch (error) {
    console.error('[训练] 删除上一轮标注结果失败:', error);
    res.status(500).json({ success: false, error: '删除上一轮标注结果失败: ' + error.message });
  }
});

// ============================================================================
// 多批次数据集合成（将不同原始批次的已标注图像与 YOLO 标签统一合并为可独立训练的合成数据集）
// ============================================================================

function readBatchClassNamesForMerge(batchDir) {
  const classesPath = path.join(batchDir, 'classes.txt');
  if (fs.existsSync(classesPath)) {
    try {
      const names = fs.readFileSync(classesPath, 'utf-8')
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
      if (names.length > 0) return names;
    } catch {}
  }
  const vlmRep = readJsonSafe(path.join(batchDir, '_vlm_auto', 'report.json'));
  if (Array.isArray(vlmRep?.class_names) && vlmRep.class_names.length > 0) {
    return vlmRep.class_names.map(s => String(s).trim()).filter(Boolean);
  }
  const sam3Rep = readJsonSafe(path.join(batchDir, '_sam3_auto', 'report.json'));
  if (Array.isArray(sam3Rep?.stats?.per_class) && sam3Rep.stats.per_class.length > 0) {
    return sam3Rep.stats.per_class.map(pc => String(pc.class_name || '').trim()).filter(Boolean);
  }
  if (sam3Rep?.config?.class_name) {
    return [String(sam3Rep.config.class_name).trim()];
  }
  const subGroups = getBatchSubgroups(batchDir);
  if (subGroups.length > 0) {
    return subGroups.map(g => g.className);
  }
  return ['target'];
}

function normalizeYoloLineForMerge(line, localClassNames, globalClassIndex, targetFormat) {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 5) return null;
  const localId = parseInt(tokens[0], 10);
  if (!Number.isFinite(localId) || localId < 0) return null;
  const clsName = localClassNames[localId] || `class_${localId}`;
  if (!globalClassIndex.has(clsName)) {
    globalClassIndex.set(clsName, globalClassIndex.size);
  }
  const globalId = globalClassIndex.get(clsName);
  const nums = tokens.slice(1).map(Number);
  if (nums.some(n => !Number.isFinite(n))) return null;

  if (targetFormat === 'obb') {
    if (nums.length >= 8) {
      const coords = nums.slice(0, 8).map(n => Math.max(0, Math.min(1, n)).toFixed(6));
      return { line: `${globalId} ${coords.join(' ')}`, clsName };
    }
    // HBB (cx, cy, w, h) -> 轴对齐 8 点 OBB
    const [cx, cy, w, h] = nums;
    const x1 = Math.max(0, Math.min(1, cx - w / 2));
    const y1 = Math.max(0, Math.min(1, cy - h / 2));
    const x2 = Math.max(0, Math.min(1, cx + w / 2));
    const y2 = Math.max(0, Math.min(1, cy + h / 2));
    const coords = [x1, y1, x2, y1, x2, y2, x1, y2].map(n => n.toFixed(6));
    return { line: `${globalId} ${coords.join(' ')}`, clsName };
  } else {
    if (nums.length >= 8) {
      // OBB 8 点 -> 紧密外接 HBB (cx, cy, w, h)
      const xs = [nums[0], nums[2], nums[4], nums[6]];
      const ys = [nums[1], nums[3], nums[5], nums[7]];
      const x1 = Math.max(0, Math.min(1, Math.min(...xs)));
      const x2 = Math.max(0, Math.min(1, Math.max(...xs)));
      const y1 = Math.max(0, Math.min(1, Math.min(...ys)));
      const y2 = Math.max(0, Math.min(1, Math.max(...ys)));
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const w = Math.max(0.0001, x2 - x1);
      const h = Math.max(0.0001, y2 - y1);
      return { line: `${globalId} ${cx.toFixed(6)} ${cy.toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`, clsName };
    }
    const coords = nums.slice(0, 4).map(n => Math.max(0, Math.min(1, n)).toFixed(6));
    return { line: `${globalId} ${coords.join(' ')}`, clsName };
  }
}

/**
 * GET /api/training/datasets - 获取所有已合成的多批次数据集列表
 */
registerDatasetPreview(router, MERGED_DATASETS_DIR);
router.get('/training/datasets', async (_req, res) => {
  try {
    if (!fs.existsSync(MERGED_DATASETS_DIR)) {
      return res.json({ success: true, data: [] });
    }
    const entries = fs.readdirSync(MERGED_DATASETS_DIR).filter(f => {
      if (f.startsWith('_')) return false;
      try { return fs.statSync(path.join(MERGED_DATASETS_DIR, f)).isDirectory(); } catch { return false; }
    });
    const list = [];
    for (const name of entries) {
      const meta = readJsonSafe(path.join(MERGED_DATASETS_DIR, name, '_meta.json'));
      if (meta) {
        list.push(meta);
      } else {
        list.push({
          name,
          created_at: null,
          source_batches: [],
          box_format: 'obb',
          class_names: [],
          num_classes: 0,
          total_images: 0,
          annotated_images: 0,
          total_boxes: 0,
          class_counts: {}
        });
      }
    }
    list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    res.json({ success: true, data: list });
  } catch (error) {
    console.error('[数据集] 获取合成数据集列表失败:', error);
    res.status(500).json({ success: false, error: '获取合成数据集列表失败' });
  }
});

/**
 * POST /api/training/datasets/merge - 将选中的多个已标注原始批次合成为统一的合成数据集
 */
router.post('/training/datasets/merge', async (req, res) => {
  try {
    const rawName = String(req.body?.name || '').trim();
    const batches = Array.isArray(req.body?.batches)
      ? req.body.batches.map(b => String(b).trim()).filter(Boolean)
      : [];
    const boxFormat = req.body?.boxFormat === 'hbb' ? 'hbb' : 'obb';
    const onlyAnnotated = req.body?.onlyAnnotated !== false;
    const includeMosaic = req.body?.includeMosaic !== false;

    if (batches.length === 0) {
      return res.status(400).json({ success: false, error: '请至少选择 1 个原始数据批次进行合成' });
    }

    // 校验所有来源批次存在
    const resolvedBatches = [];
    for (const b of batches) {
      const dir = resolveBatchDir(b);
      if (!dir || !fs.existsSync(dir)) {
        return res.status(400).json({ success: false, error: `来源批次「${b}」不存在` });
      }
      resolvedBatches.push({ folder: b, dir });
    }

    // 生成安全的合成数据集目录名
    const defaultName = `merged_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
    const cleanedBase = (rawName || defaultName)
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || defaultName;

    if (!fs.existsSync(MERGED_DATASETS_DIR)) {
      fs.mkdirSync(MERGED_DATASETS_DIR, { recursive: true });
    }
    let datasetName = cleanedBase;
    let seq = 2;
    while (fs.existsSync(path.join(MERGED_DATASETS_DIR, datasetName))) {
      datasetName = `${cleanedBase}_${seq}`;
      seq += 1;
    }

    const outRoot = path.join(MERGED_DATASETS_DIR, datasetName);
    const outDataDir = path.join(outRoot, 'data');
    fs.mkdirSync(outDataDir, { recursive: true });

    // 1. 预先汇总全部来源批次的类别名（保证统一顺序）
    const globalClassIndex = new Map();
    const batchClassMap = new Map();
    for (const { folder, dir } of resolvedBatches) {
      const names = readBatchClassNamesForMerge(dir);
      batchClassMap.set(folder, names);
      for (const n of names) {
        if (!globalClassIndex.has(n)) globalClassIndex.set(n, globalClassIndex.size);
      }
    }

    // 2. 遍历每个来源批次（含 1 级类别子目录），复制图像并重映射标签
    let totalImages = 0;
    let annotatedImages = 0;
    let totalBoxes = 0;
    const classCounts = {};
    const perBatchStats = [];

    for (const { folder, dir } of resolvedBatches) {
      const localNames = batchClassMap.get(folder) || ['target'];
      const scanDirs = [{ sub: '', dirPath: dir }];
      for (const g of getBatchSubgroups(dir)) {
        scanDirs.push({ sub: g.subgroup, dirPath: g.dirPath });
      }

      let bImgs = 0;
      let bAnns = 0;
      let bBoxes = 0;

      for (const sd of scanDirs) {
        const files = fs.readdirSync(sd.dirPath).filter(f => {
          if (f.startsWith('_')) return false;
          try { return fs.statSync(path.join(sd.dirPath, f)).isFile(); } catch { return false; }
        });
        const imgFiles = files.filter(f => /\.(jpg|jpeg|png|bmp|webp)$/i.test(f));

        for (const imgFile of imgFiles) {
          if (!includeMosaic && /^mosaic_/i.test(imgFile)) continue;
          const imgPath = path.join(sd.dirPath, imgFile);
          const stem = path.parse(imgFile).name;
          const ext = path.extname(imgFile).toLowerCase();
          const txtPath = path.join(sd.dirPath, `${stem}.txt`);
          const hasTxt = fs.existsSync(txtPath);

          let remappedLines = [];
          if (hasTxt) {
            const rawLines = fs.readFileSync(txtPath, 'utf-8')
              .split(/\r?\n/)
              .map(l => l.trim())
              .filter(Boolean);
            for (const line of rawLines) {
              const norm = normalizeYoloLineForMerge(line, localNames, globalClassIndex, boxFormat);
              if (norm) {
                remappedLines.push(norm.line);
                classCounts[norm.clsName] = (classCounts[norm.clsName] || 0) + 1;
              }
            }
          }

          if (onlyAnnotated && remappedLines.length === 0) {
            continue;
          }

          const outStem = sd.sub ? `${folder}__${sd.sub}__${stem}` : `${folder}__${stem}`;
          fs.copyFileSync(imgPath, path.join(outDataDir, `${outStem}${ext}`));
          fs.writeFileSync(path.join(outDataDir, `${outStem}.txt`), remappedLines.length > 0 ? `${remappedLines.join('\n')}\n` : '', 'utf-8');

          totalImages += 1;
          bImgs += 1;
          if (remappedLines.length > 0) {
            annotatedImages += 1;
            bAnns += 1;
            totalBoxes += remappedLines.length;
            bBoxes += remappedLines.length;
          }
        }
      }

      perBatchStats.push({ folder, images: bImgs, annotated: bAnns, boxes: bBoxes });
    }

    if (totalImages === 0) {
      fs.rmSync(outRoot, { recursive: true, force: true });
      return res.status(400).json({
        success: false,
        error: '所选批次中没有找到有效的已标注图像（.txt 标签），请先完成自动标注后再合成'
      });
    }

    const unifiedClasses = Array.from(globalClassIndex.keys());
    fs.writeFileSync(path.join(outDataDir, 'classes.txt'), `${unifiedClasses.join('\n')}\n`, 'utf-8');

    const meta = {
      name: datasetName,
      created_at: new Date().toISOString(),
      source_batches: batches,
      per_batch: perBatchStats,
      box_format: boxFormat,
      class_names: unifiedClasses,
      num_classes: unifiedClasses.length,
      total_images: totalImages,
      annotated_images: annotatedImages,
      total_boxes: totalBoxes,
      class_counts: classCounts,
      only_annotated: onlyAnnotated,
      include_mosaic: includeMosaic
    };
    fs.writeFileSync(path.join(outRoot, '_meta.json'), JSON.stringify(meta, null, 2), 'utf-8');

    await logService.writeTyped({
      event_type: 'system',
      sub_type: 'training',
      level: 'info',
      message: `合成多批次数据集 [${datasetName}]：来源 [${batches.join(', ')}]，共 ${totalImages} 张图 / ${totalBoxes} 框 / ${unifiedClasses.length} 类 (${boxFormat.toUpperCase()})`,
      operator: req.user?.username || '系统'
    });

    res.json({
      success: true,
      data: meta,
      message: `已合成数据集「${datasetName}」：${totalImages} 张图像、${totalBoxes} 个目标框、${unifiedClasses.length} 个类别`
    });
  } catch (error) {
    console.error('[数据集] 合成多批次数据集失败:', error);
    res.status(500).json({ success: false, error: '合成数据集失败: ' + error.message });
  }
});

/**
 * DELETE /api/training/datasets/:name - 删除指定合成数据集
 */
router.delete('/training/datasets/:name', async (req, res) => {
  try {
    const name = String(req.params.name || '').trim();
    if (!isSafePathSegment(name)) {
      return res.status(400).json({ success: false, error: '无效的数据集名称' });
    }
    const targetDir = path.join(MERGED_DATASETS_DIR, name);
    if (!fs.existsSync(targetDir)) {
      return res.status(404).json({ success: false, error: '合成数据集不存在' });
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    res.json({ success: true, message: `已删除合成数据集「${name}」` });
  } catch (error) {
    console.error('[数据集] 删除合成数据集失败:', error);
    res.status(500).json({ success: false, error: '删除合成数据集失败: ' + error.message });
  }
});

/**
 * POST /api/training/hard-examples/import - 难例一键回流（D6：从溯源记录复制步骤结果图至训练批次）
 */
router.post('/training/hard-examples/import', async (req, res) => {
  try {
    const runId = String(req.body?.runId || '').trim();
    const stepId = Number(req.body?.stepId);
    const rawTarget = String(req.body?.targetBatch || 'hard_examples').trim();
    const targetBatch = rawTarget
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'hard_examples';

    if (!runId || !Number.isInteger(stepId) || stepId <= 0) {
      return res.status(400).json({ success: false, error: '缺少有效的 runId 或 stepId' });
    }

    const { createAlgorithmRunModel } = await import('../db/algorithmRunModel.js');
    const runs = createAlgorithmRunModel();
    const img = await runs.stepImage(runId, stepId);
    if (!img || !img.buffer) {
      return res.status(404).json({ success: false, error: '该步骤没有可回流的结果图像' });
    }

    const batchDir = resolveBatchDir(targetBatch);
    if (!batchDir) {
      return res.status(400).json({ success: false, error: '目标难例批次名称无效' });
    }
    fs.mkdirSync(batchDir, { recursive: true });

    const ext = img.mime && img.mime.includes('png') ? '.png' : '.jpg';
    const safeRun = runId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-12) || 'run';
    const filename = `hard_${safeRun}_s${stepId}_${Date.now()}${ext}`;
    fs.writeFileSync(path.join(batchDir, filename), img.buffer);

    res.json({
      success: true,
      batch: targetBatch,
      filename,
      message: `已回流难例样本至批次「${targetBatch}」（${filename}），可前往「模型训练」重新标注与再训练`
    });
  } catch (error) {
    console.error('[难例回流] 导入失败:', error);
    res.status(500).json({ success: false, error: '难例回流失败: ' + error.message });
  }
});

export function getActiveAnnotationBatches() {
  return new Set([...sam3Jobs.keys(), ...vlmJobs.keys()]);
}

export default router;
