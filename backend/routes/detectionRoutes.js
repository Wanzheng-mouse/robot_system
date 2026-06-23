import express from 'express'
import { spawn } from 'child_process'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { createDatabase } from '../db/database.js'
import * as logModel from '../db/logModel.js'
import { logService } from '../services/logService.js'
import { requireAuth } from '../middleware/auth.js'
import { inferenceLimiter } from '../middleware/rateLimit.js'
import { processRegistry } from '../services/processRegistry.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const router = express.Router()

const pythonCmd = process.platform === 'win32' ? 'python' : 'python3'
const pythonEnv = {
  ...process.env,
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1'
}

function getRunEventData(req) {
  const runStartedAt = req.body?.run_started_at
  return typeof runStartedAt === 'string' && runStartedAt
    ? { run_started_at: runStartedAt }
    : {}
}

function escapeSvgText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function normalizeImageDataUrl(value, mime = 'image/jpeg') {
  const image = typeof value === 'string' ? value.trim() : ''
  if (!image) return ''
  if (image.startsWith('data:')) {
    const payload = image.split(',', 2)[1] || ''
    return payload.trim().length > 16 ? image : ''
  }
  if (
    image.startsWith('http') ||
    image.startsWith('/api/') ||
    image.startsWith('/assets/') ||
    image.startsWith('/images/')
  ) {
    return image
  }
  if (image.length <= 16) return ''
  return `data:${mime};base64,${image}`
}

function createDetectionFallbackImage(imagePath, detections = []) {
  if (!fs.existsSync(imagePath)) return ''
  const imageBase64 = fs.readFileSync(imagePath).toString('base64')
  const boxes = Array.isArray(detections)
    ? detections.map((det, index) => {
      const label = escapeSvgText(det.label || `#${index + 1}`)
      const polygon = Array.isArray(det.polygon)
        ? det.polygon
        : (Array.isArray(det.coords) && det.coords.length > 4 ? det.coords : null)
      if (polygon) {
        const points = polygon
          .map((point) => Array.isArray(point) ? point : null)
          .filter(Boolean)
          .map(([x, y]) => [Number(x), Number(y)])
          .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
        if (points.length >= 3) {
          const pointText = points.map(([x, y]) => `${x},${y}`).join(' ')
          const [labelX, labelY] = points[0]
          return `
            <polygon points="${pointText}" fill="none" stroke="#ef4444" stroke-width="3"/>
            <text x="${labelX}" y="${Math.max(18, labelY - 8)}" fill="#ef4444" font-family="Arial, sans-serif" font-size="18" font-weight="800">${label}</text>
          `
        }
      }
      const coords = Array.isArray(det.coords) ? det.coords : null
      if (!coords || coords.length < 4) return ''
      const [x1, y1, x2, y2] = coords.map(Number)
      if (![x1, y1, x2, y2].every(Number.isFinite)) return ''
      return `
        <rect x="${x1}" y="${y1}" width="${Math.max(1, x2 - x1)}" height="${Math.max(1, y2 - y1)}" fill="none" stroke="#ef4444" stroke-width="3"/>
        <text x="${x1}" y="${Math.max(18, y1 - 8)}" fill="#ef4444" font-family="Arial, sans-serif" font-size="18" font-weight="800">${label}</text>
      `
    }).join('')
    : ''
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
      <image href="data:image/png;base64,${imageBase64}" width="640" height="480" preserveAspectRatio="xMidYMid slice"/>
      ${boxes}
    </svg>
  `
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}

function createIkResultImage(ikResult = {}, duration = '') {
  const joints = Array.isArray(ikResult.joints) ? ikResult.joints : []
  const jointValues = joints.length > 0
    ? joints.map((joint) => Number(joint).toFixed(2))
    : ['--', '--', '--', '--', '--', '--']
  const jointLineA = jointValues.slice(0, 3).map((value, index) => `J${index + 1}: ${value}`).join('   ')
  const jointLineB = jointValues.slice(3, 6).map((value, index) => `J${index + 4}: ${value}`).join('   ')
  const posErr = Number.isFinite(Number(ikResult.pos_err)) ? Number(ikResult.pos_err).toFixed(4) : '--'
  const oriErr = Number.isFinite(Number(ikResult.ori_err)) ? Number(ikResult.ori_err).toFixed(4) : '--'
  const motion = Number.isFinite(Number(ikResult.motion)) ? Number(ikResult.motion).toFixed(2) : '--'
  const iterations = ikResult.iterations ?? '--'

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
      <defs>
        <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="55%" stop-color="#1e293b"/>
          <stop offset="100%" stop-color="#065f46"/>
        </linearGradient>
      </defs>
      <rect width="960" height="540" fill="url(#bg)"/>
      <rect x="48" y="40" width="864" height="460" rx="34" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
      <text x="82" y="98" fill="#a7f3d0" font-family="Arial, sans-serif" font-size="24" font-weight="700" letter-spacing="4">IK SOLVER RESULT</text>
      <text x="82" y="154" fill="#ffffff" font-family="Arial, sans-serif" font-size="42" font-weight="800">求逆解成功</text>
      <text x="82" y="218" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="21" font-weight="700">关节角 J1-J6</text>
      <text x="82" y="263" fill="#ffffff" font-family="Consolas, monospace" font-size="27" font-weight="700">${escapeSvgText(jointLineA)}</text>
      <text x="82" y="305" fill="#ffffff" font-family="Consolas, monospace" font-size="27" font-weight="700">${escapeSvgText(jointLineB)}</text>
      <rect x="82" y="344" width="360" height="50" rx="16" fill="rgba(255,255,255,0.08)"/>
      <rect x="500" y="344" width="330" height="50" rx="16" fill="rgba(255,255,255,0.08)"/>
      <rect x="82" y="414" width="360" height="50" rx="16" fill="rgba(255,255,255,0.08)"/>
      <rect x="500" y="414" width="330" height="50" rx="16" fill="rgba(255,255,255,0.08)"/>
      <text x="106" y="377" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="20">位置误差: ${escapeSvgText(posErr)} mm</text>
      <text x="524" y="377" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="20">姿态误差: ${escapeSvgText(oriErr)} deg</text>
      <text x="106" y="447" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="20">关节运动: ${escapeSvgText(motion)} deg</text>
      <text x="524" y="447" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="20">迭代: ${escapeSvgText(iterations)} | 耗时: ${escapeSvgText(duration)}</text>
    </svg>
  `

  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}

// 默认测试图片路径（相对于 backend 目录）
const DEFAULT_TEST_IMAGE = path.join(__dirname, '../../algorithm/training_output/train_2026-03-27T07-47-10/images/test/img_006.png');
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const DEFAULT_SEGMENT_SCENE_PCD = path.join(PROJECT_ROOT, 'algorithm/segment/templates/lib_controller/lib-2/xy_0_cloud.ply');
const DEFAULT_SEGMENT_TEMPLATE_PCD = path.join(PROJECT_ROOT, 'algorithm/segment/templates/lib_controller/lib-2/xy_0_cloud.ply');
const DEFAULT_SEGMENT_TEMPLATE_DIR = path.join(PROJECT_ROOT, 'algorithm/segment/templates/lib_controller/lib-2');
const GENERATED_SCENE_PCD_DIR = path.join(PROJECT_ROOT, 'algorithm/segment/generated_scene');
const DEFAULT_SEGMENT_INTRINSIC = [
  [615.0, 0, 320.0],
  [0, 615.0, 240.0],
  [0, 0, 1]
];
const DEFAULT_SEGMENT_IMAGE_SHAPE = [480, 640];
const DEFAULT_POSE_TEMPLATE_DIR = path.join(PROJECT_ROOT, 'algorithm/pose/templates');
const DEFAULT_IK_SEED = [0, -90, 90, -90, -90, 0];

// 预置模型路径映射（兼容 fallback）
// 使用相对于 backend 目录的路径
const MODEL_PATHS = {
  "yolo26": path.join(__dirname, '../../algorithm/weights/YOLO/best.pt'),
  "XNet": path.join(__dirname, '../../algorithm/weights/YOLO/best.pt'),
  "SAM": path.join(__dirname, '../../algorithm/weights/SAM/sam3.pt')
}

router.get('/test-image', requireAuth, (req, res) => {
  if (!fs.existsSync(DEFAULT_TEST_IMAGE)) {
    return res.status(404).json({
      success: false,
      message: '默认测试图片不存在'
    })
  }

  res.sendFile(DEFAULT_TEST_IMAGE)
})

// 从数据库获取当前激活模型的权重路径
async function getActiveModelWeightPath(type, modelName) {
  try {
    const db = createDatabase('models.db');
    const models = await new Promise((resolve, reject) => {
      db.all('SELECT * FROM models WHERE type = ? AND is_active = 1', [type], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
    db.close();

    // 优先匹配传入的模型名
    let active = models.find((m) => m.name === modelName);

    // 如果没有匹配，取第一个激活的模型
    if (!active && models.length > 0) {
      active = models[0];
    }

    // 如果没有任何激活模型，直接使用预置路径
    if (!active) {
      const fallbackPath = MODEL_PATHS[modelName];
      if (fallbackPath && fs.existsSync(fallbackPath)) {
        return { path: fallbackPath, error: null };
      }
      // 如果预置路径也不存在，返回 null 让调用方使用内置 fallback
      return { path: null, error: null };
    }

    // 检查模型是否通过验证
    if (active.is_valid === 0) {
      // 验证失败的模型也尝试使用预置路径
      const fallbackPath = MODEL_PATHS[active.name] || MODEL_PATHS[modelName];
      if (fallbackPath && fs.existsSync(fallbackPath)) {
        return { path: fallbackPath, error: null };
      }
      return { path: null, error: `模型 "${active.name}" 验证失败: ${active.validation_error || '未知错误'}` };
    }

    // 如果数据库路径不存在，尝试使用预置路径
    if (!active.file_path || !fs.existsSync(active.file_path)) {
      const fallbackPath = MODEL_PATHS[active.name] || MODEL_PATHS[modelName];
      if (fallbackPath && fs.existsSync(fallbackPath)) {
        return { path: fallbackPath, error: null };
      }
      // 如果预置路径也不存在，返回 null 让调用方使用内置 fallback
      return { path: null, error: null };
    }

    return { path: active.file_path, error: null };
  } catch {
    // 查询失败时，也尝试使用预置路径
    const fallbackPath = MODEL_PATHS[modelName];
    if (fallbackPath && fs.existsSync(fallbackPath)) {
      return { path: fallbackPath, error: null };
    }
    return { path: null, error: null };
  }
}

/* ===============================
   统一 Python 执行函数
================================ */
// Python 推理库有时会把进度、警告或超长 base64 前缀写到 stdout，
// 因此不能假设 stdout 一定是纯 JSON；这里优先直接解析，失败后再提取最后一个完整 JSON 对象。
function parsePythonJson(stdout) {
  const text = stdout.trim()
  if (!text) {
    throw new Error('Python 没有返回数据')
  }

  try {
    return JSON.parse(text)
  } catch {}

  let start = -1
  let depth = 0
  let inString = false
  let escaped = false
  let lastJson = null

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]

    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      if (depth === 0) {
        start = i
      }
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0 && start >= 0) {
        lastJson = text.slice(start, i + 1)
        start = -1
      }
    }
  }

  if (!lastJson) {
    throw new Error(`未找到 JSON 对象，stdout 末尾: ${text.slice(-200)}`)
  }

  return JSON.parse(lastJson)
}

function runPython(scriptPath, args = [], timeoutMs = 60000) {

  return new Promise((resolve, reject) => {

    const pythonProcess = processRegistry.spawn('detection', pythonCmd, ['-u', scriptPath, ...args], { env: pythonEnv })

    let stdout = ''
    let stderr = ''
    let settled = false // 防止超时后 close 事件又 resolve

    // 超时机制
    const timer = setTimeout(() => {
      settled = true
      pythonProcess.kill('SIGKILL')
      reject(new Error(`Python 脚本执行超时 (${timeoutMs / 1000}s)`))
    }, timeoutMs)

    pythonProcess.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    pythonProcess.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    pythonProcess.on('close', () => {

      clearTimeout(timer)

      if (settled) return // 防止超时后 close 事件又 resolve

      try {

        const result = parsePythonJson(stdout)

        resolve(result)

      } catch (err) {

        console.error('[Python Error] stderr:', stderr.slice(-500))
        console.error('[Python Error] stdout:', stdout.slice(-500))
        const stderrHint = stderr.trim() ? `；stderr: ${stderr.trim().slice(-300)}` : ''
        reject(new Error(`Python JSON 解析失败: ${err.message}${stderrHint}`))

      }

    })

  })

}

/* ===============================
   通过 stdin 传递数据的 Python 执行函数
   用于传递大量 JSON 数据（避免命令行参数长度限制）
================================ */
function runPythonWithStdin(scriptPath, args = [], stdinData = null, timeoutMs = 60000) {

  return new Promise((resolve, reject) => {

    const pythonProcess = processRegistry.spawn('detection', pythonCmd, ['-u', scriptPath, ...args], { env: pythonEnv })

    let stdout = ''
    let stderr = ''
    let settled = false // 防止超时后 close 事件又 resolve

    // 超时机制
    const timer = setTimeout(() => {
      settled = true
      pythonProcess.kill('SIGKILL')
      reject(new Error(`Python 脚本执行超时 (${timeoutMs / 1000}s)`))
    }, timeoutMs)

    // 通过 stdin 传递数据
    if (stdinData !== null) {
      pythonProcess.stdin.write(stdinData)
      pythonProcess.stdin.end()
    }

    pythonProcess.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    pythonProcess.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    pythonProcess.on('close', () => {

      clearTimeout(timer)

      if (settled) return // 防止超时后 close 事件又 resolve

      try {

        const result = parsePythonJson(stdout)

        resolve(result)

      } catch (err) {

        console.error('[Python Error] stderr:', stderr.slice(-500))
        console.error('[Python Error] stdout:', stdout.slice(-500))
        const stderrHint = stderr.trim() ? `；stderr: ${stderr.trim().slice(-300)}` : ''
        reject(new Error(`Python JSON 解析失败: ${err.message}${stderrHint}`))

      }

    })

  })

}

function resolveProjectPath(inputPath, fallbackPath) {
  const rawPath = typeof inputPath === 'string' && inputPath.trim()
    ? inputPath.trim()
    : fallbackPath
  const resolved = path.isAbsolute(rawPath)
    ? path.resolve(rawPath)
    : path.resolve(PROJECT_ROOT, rawPath)

  if (resolved !== PROJECT_ROOT && !resolved.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error(`文件路径必须位于项目目录内: ${rawPath}`)
  }

  return resolved
}

function normalizeIntrinsic(value) {
  if (!Array.isArray(value) || value.length !== 3) {
    return DEFAULT_SEGMENT_INTRINSIC
  }

  const valid = value.every((row) =>
    Array.isArray(row) &&
    row.length === 3 &&
    row.every((item) => Number.isFinite(Number(item)))
  )

  return valid ? value.map((row) => row.map(Number)) : DEFAULT_SEGMENT_INTRINSIC
}

function normalizeImageShape(value) {
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(Number(value[0])) &&
    Number.isFinite(Number(value[1])) &&
    Number(value[0]) > 0 &&
    Number(value[1]) > 0
  ) {
    return [Number(value[0]), Number(value[1])]
  }

  return DEFAULT_SEGMENT_IMAGE_SHAPE
}

function createScenePcdPath() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return path.join(GENERATED_SCENE_PCD_DIR, `scene_${stamp}.ply`)
}
/* ===============================
   目标检测接口
================================ */
router.post('/detect', requireAuth, inferenceLimiter, async (req, res) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const { model = 'yolo26' } = req.body

    const validModels = ['yolo26', 'XNet']
    const selectedModel = validModels.includes(model) ? model : 'yolo26'

    // 优先从数据库获取激活模型的自定义权重路径
    const weightResult = await getActiveModelWeightPath('detection', selectedModel);
    if (weightResult.error) {
      return res.status(400).json({ success: false, message: weightResult.error });
    }
    let weightPath = weightResult.path;
    if (!weightPath) {
      weightPath = MODEL_PATHS[selectedModel];
    }

    const localImagePath = DEFAULT_TEST_IMAGE

    const pythonScriptPath = path.join(
      __dirname,
      '../../algorithm/detection/YOLODetector.py'
    )

    if (!fs.existsSync(localImagePath)) {
      return res.status(404).json({
        success: false,
        message: '图片路径不存在'
      })
    }

    const result = await runPython(
      pythonScriptPath,
      [localImagePath, selectedModel, weightPath],
      120000 // CPU 推理较慢，超时设为 120 秒
    )

    if (!result.success) {
      return res.status(400).json(result)
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const count = result.results?.length || 0
    const base64Image = normalizeImageDataUrl(result.visual_summary) ||
      createDetectionFallbackImage(localImagePath, result.results || [])

    const metric =
      `目标数量: ${count} | 模型: ${selectedModel.toUpperCase()} | 耗时: ${duration}`

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'detect',
      category: '目标检测',
      algo_name: '目标检测',
      mode: '目标检测',
      result: '成功',
      metric,
      img_base64: base64Image,
      operator,
      event_data: runEventData
    })

    res.json({
      success: true,
      results: result.results || [],
      visual_summary: base64Image,
      img_base64: base64Image,
      duration,
      model: selectedModel
    })

  } catch (err) {

    console.error('检测接口异常:', err)

    // 记录失败日志
    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'detect',
      category: '目标检测',
      algo_name: '目标检测',
      mode: '目标检测',
      result: '失败',
      metric: err.message || '检测执行失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: '检测执行失败'
    })

  }

})

/* ===============================
   目标选择接口
================================ */
router.post('/select', requireAuth, inferenceLimiter, async (req, res) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const { model = 'yolo26', detections } = req.body

    const validModels = ['yolo26', 'XNet']
    const selectedModel = validModels.includes(model) ? model : 'yolo26'

    const localImagePath = DEFAULT_TEST_IMAGE

    const selectScript = path.join(
      __dirname,
      '../../algorithm/selection/TargetSelection.py'
    )

    let detectionsToUse = detections

    // 如果前端没有传递检测结果，则执行检测
    if (!detectionsToUse) {
      const detectScript = path.join(
        __dirname,
        '../../algorithm/detection/YOLODetector.py'
      )

      let weightResult = await getActiveModelWeightPath('detection', selectedModel);
      if (weightResult.error) {
        throw new Error(weightResult.error);
      }
      let weightPath = weightResult.path;
      if (!weightPath) {
        weightPath = MODEL_PATHS[selectedModel];
      }

      const detectResult = await runPython(
        detectScript,
        [localImagePath, selectedModel, weightPath],
        120000 // CPU 推理较慢，超时设为 120 秒
      )

      if (!detectResult.success) {
        throw new Error('前置检测失败')
      }

      detectionsToUse = detectResult.results
    }

    const stdinPayload = JSON.stringify({
      detections: detectionsToUse,
      model: selectedModel
    })

    const selectResult = await runPythonWithStdin(
      selectScript,
      [localImagePath, '--stdin'],
      stdinPayload,
      120000 // CPU 推理较慢，超时设为 120 秒
    )


    if (!selectResult.success) {
      return res.status(400).json(selectResult)
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const selected = selectResult.selected_target
    const selectResultImage = normalizeImageDataUrl(selectResult.visual_summary)

    const metric =
      `选中目标类别: ${selected.label} | 模型: ${selectedModel.toUpperCase()} | 耗时: ${duration}`

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '成功',
      metric,
      img_base64: selectResultImage,
      operator,
      event_data: runEventData
    })

    res.json({
      ...selectResult,
      visual_summary: selectResultImage,
      img_base64: selectResultImage,
      duration,
      model: selectedModel
    })

  } catch (err) {

    console.error('选择接口异常:', err)

    // 记录失败日志
    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '失败',
      metric: err.message || '目标选择失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: err.message || '目标选择失败'
    })

  }

})

/* ===============================
   手动选择目标接口
   ================================ */
router.post('/select-manual', requireAuth, async (req, res) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const { model = 'yolo26', detections, selectedIndex } = req.body

    if (detections === undefined || detections === null) {
      return res.status(400).json({
        success: false,
        message: '缺少检测结果参数'
      })
    }

    if (selectedIndex === undefined || selectedIndex === null || selectedIndex < 0) {
      return res.status(400).json({
        success: false,
        message: '缺少有效的目标索引'
      })
    }

    const validModels = ['yolo26', 'XNet']
    const selectedModel = validModels.includes(model) ? model : 'yolo26'

    const localImagePath = DEFAULT_TEST_IMAGE

    const selectScript = path.join(
      __dirname,
      '../../algorithm/selection/TargetSelection.py'
    )

    // 构建传递给Python的数据（通过stdin，避免命令行参数长度限制）
    const stdinPayload = JSON.stringify({
      detections,
      model: selectedModel,
      manual_index: selectedIndex
    })

    const selectResult = await runPythonWithStdin(
      selectScript,
      [localImagePath, '--stdin'],
      stdinPayload,
      120000 // CPU 推理较慢，超时设为 120 秒
    )


    if (!selectResult.success) {
      return res.status(400).json(selectResult)
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const selected = selectResult.selected_target
    const selectResultImage = normalizeImageDataUrl(selectResult.visual_summary)

    const metric =
      `手动选中: #${selectedIndex + 1} ${selected.label} | 模型: ${selectedModel.toUpperCase()} | 耗时: ${duration}`

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '成功(手动)',
      metric,
      img_base64: selectResultImage,
      operator,
      event_data: runEventData
    })

    res.json({
      ...selectResult,
      visual_summary: selectResultImage,
      img_base64: selectResultImage,
      duration,
      model: selectedModel
    })

  } catch (err) {

    console.error('手动选择接口异常:', err)

    // 记录失败日志
    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '失败(手动)',
      metric: err.message || '手动目标选择失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: '手动目标选择失败'
    })

  }

})

/* ===============================
   目标分割接口
   ================================ */
router.post('/segment', requireAuth, inferenceLimiter, async (req, res) => {

  const startTime = Date.now()

  // 从请求体获取 operator，定义在 try 外面以便 catch 块使用
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const {
      box,
      method = 'SAM',
      scenePcdPath,
      templatePcdPath,
      scene_pcd,
      template_pcd,
      templateDir,
      template_dir,
      intrinsic,
      imageShape,
      image_shape,
      imagePath,
      image_path,
      depthPath,
      depth_path,
      params
    } = req.body

    const validMethods = ['SAM', 'GrabCut', 'Registration']
    const selectedMethod = validMethods.includes(method) ? method : 'SAM'

    const localImagePath = DEFAULT_TEST_IMAGE
    let segmentResult

    if (selectedMethod === 'Registration') {
      // 点云配准分割运行环境：
      // 1. 这里调用的是后端进程可访问的 Python（Windows 下通常是 python）。
      // 2. 需要在同一个 Python 环境安装核心依赖：
      //    python -m pip install open3d scipy opencv-python numpy
      // 3. 默认点云文件使用整理后的 algorithm/segment/templates 模板库内的 .ply 文件。
      const registrationScript = path.join(
        __dirname,
        '../../algorithm/segment/RegistrationSegmentCLI.py'
      )
      const scenePointCloudScript = path.join(
        __dirname,
        '../../algorithm/segment/ScenePointCloud.py'
      )

      const explicitScenePcd = scene_pcd || scenePcdPath
      const normalizedIntrinsic = normalizeIntrinsic(intrinsic)
      const normalizedImageShape = normalizeImageShape(image_shape || imageShape)
      const resolvedImagePath = resolveProjectPath(image_path || imagePath, localImagePath)
      let resolvedScenePcd = explicitScenePcd
        ? resolveProjectPath(explicitScenePcd, DEFAULT_SEGMENT_SCENE_PCD)
        : ''
      let scenePointCloudInfo = null

      if (!resolvedScenePcd) {
        if (!fs.existsSync(scenePointCloudScript)) {
          return res.status(404).json({
            success: false,
            message: '场景点云生成算法文件不存在'
          })
        }

        const generatedScenePayload = {
          image_path: resolvedImagePath,
          depth_path: depth_path || depthPath
            ? resolveProjectPath(depth_path || depthPath, '')
            : '',
          output_pcd: createScenePcdPath(),
          box,
          intrinsic: normalizedIntrinsic,
          image_shape: normalizedImageShape
        }

        const generatedScene = await runPythonWithStdin(
          scenePointCloudScript,
          ['--stdin'],
          JSON.stringify(generatedScenePayload),
          120000
        )

        if (!generatedScene.success) {
          return res.status(400).json({
            ...generatedScene,
            message: generatedScene.message || generatedScene.error || '场景点云生成失败'
          })
        }

        resolvedScenePcd = generatedScene.scene_pcd
        scenePointCloudInfo = {
          scene_pcd: generatedScene.scene_pcd,
          points: generatedScene.points,
          source: generatedScene.source,
          bounds: generatedScene.bounds
        }
      }

      const payload = {
        scene_pcd: resolvedScenePcd,
        template_pcd: template_pcd || templatePcdPath
          ? resolveProjectPath(template_pcd || templatePcdPath, DEFAULT_SEGMENT_TEMPLATE_PCD)
          : '',
        template_dir: resolveProjectPath(template_dir || templateDir, DEFAULT_SEGMENT_TEMPLATE_DIR),
        image_path: resolvedImagePath,
        intrinsic: normalizedIntrinsic,
        image_shape: normalizedImageShape,
        params: params || {}
      }

      if (!fs.existsSync(payload.scene_pcd)) {
        return res.status(400).json({
          success: false,
          message: `点云场景文件不存在: ${payload.scene_pcd}`
        })
      }

      if (payload.template_pcd && !fs.existsSync(payload.template_pcd)) {
        return res.status(400).json({
          success: false,
          message: `点云模板文件不存在: ${payload.template_pcd}`
        })
      }

      if (!payload.template_pcd && !fs.existsSync(payload.template_dir)) {
        return res.status(400).json({
          success: false,
          message: `点云模板库目录不存在: ${payload.template_dir}`
        })
      }

      segmentResult = await runPythonWithStdin(
        registrationScript,
        ['--stdin'],
        JSON.stringify(payload),
        300000 // 点云配准较慢，超时设为 5 分钟
      )

      if (!segmentResult.success && /No module named ['"]open3d['"]/.test(segmentResult.error || '')) {
        segmentResult.message = '点云配准分割缺少 Python 依赖 open3d，请在后端 Python 环境执行: python -m pip install open3d scipy opencv-python numpy'
      }

      if (scenePointCloudInfo) {
        segmentResult.scene_pcd = scenePointCloudInfo.scene_pcd
        segmentResult.scene_pcd_points = scenePointCloudInfo.points
        segmentResult.scene_pcd_source = scenePointCloudInfo.source
      }
    } else {
      if (!box || !Array.isArray(box)) {
        return res.status(400).json({
          success: false,
          message: '缺少有效的分割区域(box)'
        })
      }

      // 从数据库获取激活分割模型的权重路径
      const samWeightResult = await getActiveModelWeightPath('segment', 'SAM');
      if (samWeightResult.error) {
        return res.status(400).json({ success: false, message: samWeightResult.error });
      }
      let samWeightPath = samWeightResult.path;
      // fallback 到预置 SAM 权重
      if (!samWeightPath) {
        samWeightPath = path.join(__dirname, '../../algorithm/weights/SAM/sam3.pt');
      }

      const segmentScript = path.join(
        __dirname,
        '../../algorithm/segment/TargetSegment.py'
      )

      segmentResult = await runPython(
        segmentScript,
        [
          localImagePath,
          JSON.stringify(box),
          selectedMethod,
          samWeightPath
        ],
        300000 // 分割操作较慢，超时设为 5 分钟
      )
    }

    if (!segmentResult.success) {
      return res.status(400).json({
        ...segmentResult,
        message: segmentResult.message || segmentResult.error || '目标分割失败'
      })
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'
    const segmentResultImage = normalizeImageDataUrl(segmentResult.visual_summary)

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'segment',
      category: '目标分割',
      algo_name: '目标分割',
      mode: '目标分割',
      result: '成功',
      metric:
        segmentResult.metric
          ? `${segmentResult.metric} | 耗时: ${duration}`
          : `Mask面积: ${segmentResult.mask_area || 0} px | 耗时: ${duration}`,
      img_base64: segmentResultImage,
      operator,
      event_data: {
        ...runEventData,
        scene_pcd: segmentResult.scene_pcd || null,
        scene_pcd_points: segmentResult.scene_pcd_points || null,
        scene_pcd_source: segmentResult.scene_pcd_source || null,
        template_dir: segmentResult.template_dir || null,
        best_template: segmentResult.best_template || null,
        templates_evaluated: segmentResult.templates_evaluated || null
      }
    })

    res.json({
      ...segmentResult,
      visual_summary: segmentResultImage,
      img_base64: segmentResultImage,
      duration,
      method: selectedMethod
    })

  } catch (err) {

    console.error('分割接口异常:', err)

    // 记录失败日志
    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'segment',
      category: '目标分割',
      algo_name: '目标分割',
      mode: '目标分割',
      result: '失败',
      metric: err.message || '目标分割失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: err.message || '目标分割失败'
    })

  }

})

/* ===============================
   姿态估计接口
   ================================ */
router.post('/pose', requireAuth, inferenceLimiter, async (req, res) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const {
      target,
      box,
      selectedTarget,
      imagePath,
      image_path,
      templateDir,
      template_dir,
      maskSuffix,
      mask_suffix,
      method,
      segmentation,
      segmentResult,
      segment_result
    } = req.body

    const localImagePath = resolveProjectPath(image_path || imagePath, DEFAULT_TEST_IMAGE)
    const poseScript = path.join(
      __dirname,
      '../../algorithm/pose/PoseEstimator.py'
    )

    if (!fs.existsSync(poseScript)) {
      return res.status(404).json({
        success: false,
        message: '姿态估计算法文件不存在'
      })
    }

    if (!fs.existsSync(localImagePath)) {
      return res.status(404).json({
        success: false,
        message: `图片路径不存在: ${localImagePath}`
      })
    }

    const payload = {
      image_path: localImagePath,
      template_dir: resolveProjectPath(template_dir || templateDir, DEFAULT_POSE_TEMPLATE_DIR),
      mask_suffix: mask_suffix || maskSuffix || '_mask.png',
      method: method || 'ImageSimilarity',
      target: target || selectedTarget || box || null,
      segmentation: segmentation || segment_result || segmentResult || null
    }

    const poseResult = await runPythonWithStdin(
      poseScript,
      ['--stdin'],
      JSON.stringify(payload),
      120000
    )

    if (!poseResult.success) {
      return res.status(400).json({
        ...poseResult,
        message: poseResult.message || poseResult.error || '姿态估计失败'
      })
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const metric =
      poseResult.metric
        ? `${poseResult.metric} | 耗时: ${duration}`
        : `相似度: ${poseResult.similarity || 0} | 耗时: ${duration}`
    const poseResultImage = normalizeImageDataUrl(poseResult.visual_summary)

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'pose',
      category: '姿态估计',
      algo_name: '姿态估计',
      mode: '姿态估计',
      result: '成功',
      metric,
      img_base64: poseResultImage,
      operator,
      event_data: {
        ...runEventData,
        pose: poseResult.pose || null,
        method: poseResult.method || method || 'ImageSimilarity',
        best_template: poseResult.best_template || null,
        match_box: poseResult.match_box || null
      }
    })

    res.json({
      ...poseResult,
      visual_summary: poseResultImage,
      img_base64: poseResultImage,
      duration
    })

  } catch (err) {

    console.error('姿态估计接口异常:', err)

    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'pose',
      category: '姿态估计',
      algo_name: '姿态估计',
      mode: '姿态估计',
      result: '失败',
      metric: err.message || '姿态估计失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: err.message || '姿态估计失败'
    })

  }

})

/* ===============================
   求逆解接口
   ================================ */
router.post('/ik-solve', requireAuth, inferenceLimiter, async (req, res) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'
  const runEventData = getRunEventData(req)

  try {

    const {
      target_pose,
      targetPose,
      pose,
      poseResult,
      pose_result,
      seed,
      current_joints,
      lambda_eff,
      lambda,
      joint_limits,
      maxiter
    } = req.body

    const sourcePose = target_pose || targetPose || pose || pose_result?.pose || poseResult?.pose
    const ikScript = path.join(
      __dirname,
      '../../algorithm/ik_solver/FairinoIKSolver.py'
    )

    if (!fs.existsSync(ikScript)) {
      return res.status(404).json({
        success: false,
        message: '求逆解算法文件不存在'
      })
    }

    const payload = {
      target_pose: sourcePose,
      seed: seed || current_joints || DEFAULT_IK_SEED,
      lambda_eff: lambda_eff ?? lambda ?? 0,
      joint_limits,
      maxiter
    }

    const ikResult = await runPythonWithStdin(
      ikScript,
      ['--stdin'],
      JSON.stringify(payload),
      30000
    )

    if (!ikResult.success) {
      const missingDependency = /No module named ['"]?scipy['"]?|缺少 Python 依赖: scipy/.test(ikResult.error || ikResult.message || '')
      return res.status(400).json({
        ...ikResult,
        message: missingDependency
          ? '求逆解缺少 Python 依赖 scipy，请在后端 Python 环境执行: python -m pip install numpy scipy'
          : (ikResult.message || ikResult.error || '求逆解失败')
      })
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const metric =
      ikResult.metric
        ? `${ikResult.metric} | 耗时: ${duration}`
        : `关节角: ${(ikResult.joints || []).join(', ')} | 耗时: ${duration}`
    const ikResultImage = createIkResultImage(ikResult, duration)

    await logService.writeAlgorithmResult({
      level: 'success',
      sub_type: 'ik',
      category: '求逆解',
      algo_name: '求逆解',
      mode: '求逆解',
      result: '成功',
      metric,
      img_base64: ikResultImage,
      operator,
      event_data: {
        ...runEventData,
        test_result: ikResult.result || '求逆解成功',
        test_result_image: ikResultImage,
        target_pose: ikResult.target_pose || sourcePose || null,
        seed: ikResult.seed || payload.seed,
        joints: ikResult.joints || null,
        pos_err: ikResult.pos_err ?? null,
        ori_err: ikResult.ori_err ?? null,
        lambda_eff: ikResult.lambda_eff ?? payload.lambda_eff
      }
    })

    res.json({
      ...ikResult,
      duration,
      visual_summary: ikResultImage,
      img_base64: ikResultImage
    })

  } catch (err) {

    console.error('求逆解接口异常:', err)

    await logService.writeAlgorithmResult({
      level: 'error',
      sub_type: 'ik',
      category: '求逆解',
      algo_name: '求逆解',
      mode: '求逆解',
      result: '失败',
      metric: err.message || '求逆解失败',
      operator,
      event_data: runEventData
    })

    res.status(500).json({
      success: false,
      message: err.message || '求逆解失败'
    })

  }

})

/* ===============================
   获取历史结果
================================ */
router.get('/results', requireAuth, async (req, res) => {

  const { date, includeImages, runStartedAt } = req.query

  try {

    const rows = await logModel.getResultsByDate(date, {
      includeImages: includeImages !== '0',
      runStartedAt
    })

    res.json({
      success: true,
      data: rows
    })

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message
    })

  }

})

/* ===============================
   获取历史日期
================================ */
router.get('/results/dates', requireAuth, async (req, res) => {

  try {

    const dates = await logModel.getDatesWithResults()

    res.json({
      success: true,
      data: dates
    })

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message
    })

  }

})

export default router
