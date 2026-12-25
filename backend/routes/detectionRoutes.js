import express from 'express'
import { spawn } from 'child_process'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { createDatabase } from '../db/database.js'
import * as modelModel from '../db/modelModel.js'
import { logService } from '../services/logService.js'
import * as captureService from '../services/captureService.js'
import * as configModel from '../db/configModel.js'
import { PYTHON_CMD } from '../utils/pythonEnv.js'
import { trackProcess, killProcessTree } from '../utils/processRegistry.js'
import { withAlgorithmSlot } from '../utils/algorithmQueue.js'
import { tracedStep, tagAlgorithmLog } from './algorithmRunRoutes.js'
import { registerStageHandler } from '../services/stageRegistry.js'
import { maskArtifactFromBase64 } from '../services/artifactService.js'
import { resolveWeightPaths, resolveWeightForStage } from '../services/weightPaths.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const router = express.Router()
const writeResult = (req, data) => logService.writeAlgorithmResult(tagAlgorithmLog(req, data))

const pythonCmd = PYTHON_CMD

// 与启动配置校验共用同一路径解析：环境变量优先，其次为仓库内相对路径。
const WEIGHT_PATHS = resolveWeightPaths()
const MODEL_PATHS = {
  "yolo26": WEIGHT_PATHS.YOLO,
  "OARS-net": WEIGHT_PATHS.YOLO,
  "XNet": WEIGHT_PATHS.YOLO,
  "SAM": WEIGHT_PATHS.SAM
}

// 从数据库获取指定或当前激活模型的权重路径
async function getActiveModelWeightPath(type, modelName) {
  try {
    const db = createDatabase('models.db');
    const allTypeModels = await new Promise((resolve, reject) => {
      db.all('SELECT * FROM models WHERE type = ?', [type], (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });
    db.close();

    // 1. 优先精确匹配传入的具体已注册模型名（支持在算子流中直接指定某个训练/上传模型）
    let active = allTypeModels.find((m) => m.name === modelName);

    // 2. 若未指定具体已注册名（如内置 yolo26 / OARS-net），则使用模型管理中当前激活的权重
    if (!active) {
      active = allTypeModels.find((m) => m.is_active === 1);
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

// 环境变量 overrides 数据库模型状态：显式配置后不再读取可能失效的激活模型记录。
async function resolveConfiguredWeight(type, modelName, envKey, fallbackName = modelName) {
  return resolveWeightForStage({
    envKey,
    fallbackPath: MODEL_PATHS[fallbackName],
    lookup: () => getActiveModelWeightPath(type, modelName)
  });
}

/* ===============================
   统一 Python 执行函数
================================ */
/**
 * 解析 Python stdout 中的 JSON
 * 算法脚本（ultralytics / Python 运行时）可能先打印 WARNING 等日志，
 * 因此不能假设整个 stdout 就是 JSON。
 */
function parsePythonJson(stdout) {
  const text = String(stdout || '').trim()
  if (!text) throw new Error('Python 没有返回数据')

  try {
    return JSON.parse(text)
  } catch { /* 继续尝试提取 JSON 片段 */ }

  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    const candidate = text.slice(start, end + 1)
    try {
      return JSON.parse(candidate)
    } catch { /* 继续抛出下面的错误 */ }
  }

  throw new Error(`Python 输出不是有效 JSON: ${text.slice(0, 200)}`)
}

function runPythonUnlimited(scriptPath, args = [], timeoutMs = 60000) {

  return new Promise((resolve, reject) => {

    let pythonProcess
    try {
      pythonProcess = spawn(pythonCmd, ['-u', scriptPath, ...args], {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      })
      trackProcess(pythonProcess)
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`))
    }

    let stdout = ''
    let stderr = ''
    let settled = false // 防止超时后 close 事件又 resolve

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }

    // 超时机制
    const timer = setTimeout(() => {
      killProcessTree(pythonProcess)
      finish(reject, new Error(`Python 脚本执行超时 (${timeoutMs / 1000}s)`))
    }, timeoutMs)

    pythonProcess.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    pythonProcess.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    pythonProcess.on('error', (err) => {
      finish(reject, new Error(`Python 启动失败: ${err.message}`))
    })

    pythonProcess.on('close', (code) => {
      if (settled) return

      try {

        if (!stdout) {
          throw new Error(stderr.trim().slice(-300) || `Python 没有返回数据 (exit ${code})`)
        }

        finish(resolve, parsePythonJson(stdout))

      } catch (err) {

        console.error('[Python Error] stderr:', stderr.slice(-500))
        console.error('[Python Error] stdout:', stdout.slice(-500))
        finish(reject, new Error(`Python 执行失败: ${err.message}`))

      }

    })

  })

}

/** 带并发闸门的算法执行（默认最多 2 个 Python 同时运行） */
function runPython(scriptPath, args = [], timeoutMs = 60000) {
  return withAlgorithmSlot(() => runPythonUnlimited(scriptPath, args, timeoutMs))
}

/**
 * 解析本次算法请求使用的图像：
 *   - 携带 capture_id → 复用上次抓帧（保证检测/选择/分割同一张图）
 *   - 携带 camera → 现场抓一帧
 *   - 离线图只由服务端关联执行提供，不从请求体读取文件路径。
 */
async function resolveImageForRequest(body = {}, offlineImage) {
  if (offlineImage) return offlineImage;
  if (body.capture_id) {
    const cached = captureService.getCapture(body.capture_id)
    if (!cached) throw new Error('取帧记录已过期，请重新执行目标检测')
    return { imagePath: cached.path, captureId: body.capture_id, source: 'camera' }
  }

  const camera = body.camera
  const hasCamera = camera && typeof camera === 'object'
    && ((Number.isFinite(Number(camera.index)) && Number(camera.index) >= 0) || camera.type === 'realsense')

  if (hasCamera) {
    const captured = await captureService.captureFrame({
      index: Number(camera.index),
      type: camera.type === 'realsense' ? 'realsense' : 'webcam',
      serial: camera.serial,
      streamType: 'color'
    })
    return { imagePath: captured.path, captureId: captured.id, source: 'camera' }
  }

  throw new Error('未指定可用的实时相机；离线测试请从算法监控显式选择图片')
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function clampInt(value, min, max, fallback) {
  return Math.round(clampNumber(value, min, max, fallback))
}

/* ===============================
   通过 stdin 传递数据的 Python 执行函数
   用于传递大量 JSON 数据（避免命令行参数长度限制）
================================ */
function runPythonWithStdinUnlimited(scriptPath, args = [], stdinData = null, timeoutMs = 60000) {

  return new Promise((resolve, reject) => {

    let pythonProcess
    try {
      pythonProcess = spawn(pythonCmd, ['-u', scriptPath, ...args], {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      })
      trackProcess(pythonProcess)
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`))
    }

    let stdout = ''
    let stderr = ''
    let settled = false // 防止超时后 close 事件又 resolve

    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }

    // 超时机制
    const timer = setTimeout(() => {
      killProcessTree(pythonProcess)
      finish(reject, new Error(`Python 脚本执行超时 (${timeoutMs / 1000}s)`))
    }, timeoutMs)

    // 通过 stdin 传递数据
    if (stdinData !== null) {
      pythonProcess.stdin.on('error', () => { /* 子进程提前退出时忽略 */ })
      pythonProcess.stdin.write(stdinData)
      pythonProcess.stdin.end()
    }

    pythonProcess.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    pythonProcess.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    pythonProcess.on('error', (err) => {
      finish(reject, new Error(`Python 启动失败: ${err.message}`))
    })

    pythonProcess.on('close', (code) => {
      if (settled) return

      try {

        if (!stdout) {
          throw new Error(stderr.trim().slice(-300) || `Python 没有返回数据 (exit ${code})`)
        }

        finish(resolve, parsePythonJson(stdout))

      } catch (err) {

        console.error('[Python Error] stderr:', stderr.slice(-500))
        console.error('[Python Error] stdout:', stdout.slice(-500))
        finish(reject, new Error(`Python 执行失败: ${err.message}`))

      }

    })

  })

}
function runPythonWithStdin(scriptPath, args = [], stdinData = null, timeoutMs = 60000) {
  return withAlgorithmSlot(() => runPythonWithStdinUnlimited(scriptPath, args, stdinData, timeoutMs))
}

/* ===============================
   目标检测接口
================================ */
const detectHandler = async (req, _res, send) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'

  try {

    const { model = 'yolo26' } = req.body

    // 节点参数（来自「参数设置」窗口），缺省值来自配置中心
    const params = req.body.params || {}
    const visionCfg = await configModel.getVisionConfig()
    const conf = clampNumber(params.conf, 0, 1, visionCfg.detectionConf ?? 0.25)
    const iou = clampNumber(params.iou, 0, 1, visionCfg.detectionIou ?? 0.45)
    const maxDet = clampInt(params.max_det, 1, 1000, 300)
    const allowedImgsz = [320, 480, 640, 960, 1280]
    const imgsz = allowedImgsz.includes(Number(params.imgsz)) ? Number(params.imgsz) : 640

    const isKnownModel = await modelModel.isValidDetectionModel(model)
    const selectedModel = isKnownModel ? model : 'yolo26'
    req.algorithmEffective = { model: selectedModel, conf, iou, max_det: maxDet, imgsz }

    const weightResult = req.pinnedWeights?.detect ? {path:req.pinnedWeights.detect} : await resolveConfiguredWeight(
      'detection', selectedModel,
      (selectedModel === 'OARS-net' || selectedModel === 'XNet') ? 'IPRIS_WEIGHT_XNET' : 'IPRIS_WEIGHT_YOLO'
    );
    if (weightResult.error) {
      return send(400, { success: false, message: weightResult.error });
    }
    const weightPath = weightResult.path

    const image = await resolveImageForRequest(req.body, req.algorithmOfflineImage)
    const localImagePath = image.imagePath

    const pythonScriptPath = path.join(
      __dirname,
      '../../algorithm/detection/YOLODetector.py'
    )

    if (!fs.existsSync(localImagePath)) {
      throw new Error('图片路径不存在')
    }

    const result = await runPython(
      pythonScriptPath,
      [
        localImagePath,
        selectedModel,
        weightPath,
        '--conf', String(conf),
        '--iou', String(iou),
        '--max-det', String(maxDet),
        '--imgsz', String(imgsz)
      ],
      120000 // CPU 推理较慢，超时设为 120 秒
    )

    if (!result.success) {
      throw new Error(result.message || '目标检测失败')
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const visual = result.visual_summary || ''
    const base64Image = visual
      ? (visual.startsWith('data:') ? visual : `data:image/jpeg;base64,${visual}`)
      : ''
    const count = result.results?.length || 0

    const metric =
      `目标数量: ${count} | 模型: ${selectedModel.toUpperCase()} | 耗时: ${duration} | 图像: ${image.source === 'camera' ? '实时相机' : image.source === 'sample' ? '内置样例' : '上传图片'}`

    await writeResult(req, {
      level: 'success',
      sub_type: 'detect',
      category: '目标检测',
      algo_name: '目标检测',
      mode: '目标检测',
      result: '成功',
      metric,
      img_base64: base64Image,
      operator
    })

    return send(200, {
      success: true,
      results: result.results || [],
      visual_summary: base64Image,
      duration,
      model: selectedModel,
      capture_id: image.captureId,
      image_source: image.source
    })

  } catch (err) {

    console.error('检测接口异常:', err)

    // 记录失败日志
    await writeResult(req, {
      level: 'error',
      sub_type: 'detect',
      category: '目标检测',
      algo_name: '目标检测',
      mode: '目标检测',
      result: '失败',
      metric: err.message || '检测执行失败',
      operator
    })

    return send(500, {
      success: false,
      message: err.message || '检测执行失败'
    })

  }

}

router.post('/detect', tracedStep('detect', detectHandler))
registerStageHandler('detect', detectHandler)

/* ===============================
   目标选择接口
================================ */
const selectHandler = async (req, _res, send) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'

  try {

    const { model = 'yolo26', detections } = req.body

    // 节点参数
    const params = req.body.params || {}
    const validStrategies = ['gray_centroid', 'center', 'largest', 'confidence', 'top_clear', 'nearest_origin']
    const strategy = validStrategies.includes(params.strategy) ? params.strategy : 'gray_centroid'
    const minConfidence = clampNumber(params.min_confidence, 0, 1, 0)
    const showOtherBoxes = params.show_other_boxes === undefined ? true : Boolean(params.show_other_boxes)
    const showTargetIndex = params.show_target_index === undefined ? true : Boolean(params.show_target_index)

    const isKnownModel = await modelModel.isValidDetectionModel(model)
    const selectedModel = isKnownModel ? model : 'yolo26'
    req.algorithmEffective = { model: selectedModel, strategy, min_confidence: minConfidence, show_other_boxes: showOtherBoxes, show_target_index: showTargetIndex }

    const image = await resolveImageForRequest(req.body, req.algorithmOfflineImage)
    const localImagePath = image.imagePath

    const selectScript = path.join(
      __dirname,
      '../../algorithm/selection/TargetSelection.py'
    )

    const filterByConfidence = (items) => (Array.isArray(items) ? items : [])
      .filter((item) => Number(item?.confidence ?? 1) >= minConfidence)

    let detectionsToUse = Array.isArray(detections) ? filterByConfidence(detections) : detections

    // 如果前端没有传递检测结果，则执行检测
    if (!detectionsToUse) {
      if (req.body.run_id) return send(400, { success: false, message: '缺少本次执行的检测结果' })
      const detectScript = path.join(
        __dirname,
        '../../algorithm/detection/YOLODetector.py'
      )

      const weightResult = await resolveConfiguredWeight(
        'detection', selectedModel,
        (selectedModel === 'OARS-net' || selectedModel === 'XNet') ? 'IPRIS_WEIGHT_XNET' : 'IPRIS_WEIGHT_YOLO'
      );
      if (weightResult.error) {
        throw new Error(weightResult.error);
      }
      const weightPath = weightResult.path

      const detectResult = await runPython(
        detectScript,
        [localImagePath, selectedModel, weightPath],
        120000 // CPU 推理较慢，超时设为 120 秒
      )

      if (!detectResult.success) {
        throw new Error(detectResult.message || '前置检测失败')
      }

      detectionsToUse = filterByConfidence(detectResult.results)
    }

    if (!Array.isArray(detectionsToUse) || detectionsToUse.length === 0) {
      throw new Error(`没有满足最低置信度(${minConfidence})的目标`)
    }

    // 通过 stdin 传递检测结果与选择策略（避免命令行长度/转义问题）
    const stdinPayload = JSON.stringify({
      detections: detectionsToUse,
      model: selectedModel,
      strategy,
      show_other_boxes: showOtherBoxes,
      show_target_index: showTargetIndex
    })

    const selectResult = await runPythonWithStdin(
      selectScript,
      [localImagePath, '--stdin'],
      stdinPayload,
      120000 // CPU 推理较慢，超时设为 120 秒
    )


    if (!selectResult.success) {
      throw new Error(selectResult.message || selectResult.error || '目标选择失败')
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const selected = selectResult.selected_target

    const strategyLabels = {
      gray_centroid: '灰度重心离群',
      center: '画面中心优先',
      largest: '最大目标优先',
      confidence: '最高置信度优先',
      top_clear: '无遮挡优先(混装)',
      nearest_origin: '最近邻顺序优先'
    }
    const metric =
      `选中目标类别: ${selected.label} | 检测模型: ${selectedModel.toUpperCase()} | 耗时: ${duration} | 选择模式: 全自动 | 选择策略: ${strategyLabels[strategy]}`

    await writeResult(req, {
      level: 'success',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '成功',
      metric,
      img_base64: selectResult.visual_summary,
      operator
    })

    return send(200, {
      ...selectResult,
      duration,
      model: selectedModel,
      capture_id: image.captureId,
      image_source: image.source
    })

  } catch (err) {

    console.error('选择接口异常:', err)

    // 记录失败日志
    await writeResult(req, {
      level: 'error',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '失败',
      metric: err.message || '目标选择失败',
      operator
    })

    return send(500, {
      success: false,
      message: err.message || '目标选择失败'
    })

  }

}

router.post('/select', tracedStep('select', selectHandler))
registerStageHandler('select', selectHandler)

/* ===============================
   手动选择目标接口
   ================================ */
router.post('/select-manual', tracedStep('select', async (req, _res, send) => {

  const startTime = Date.now()
  const operator = req.body.operator || '未知用户'

  try {

    const { model = 'yolo26', detections, selectedIndex } = req.body

    if (detections === undefined || detections === null) {
      return send(400, {
        success: false,
        message: '缺少检测结果参数'
      })
    }

    if (selectedIndex === undefined || selectedIndex === null || selectedIndex < 0) {
      return send(400, {
        success: false,
        message: '缺少有效的目标索引'
      })
    }

    const isKnownModel = await modelModel.isValidDetectionModel(model)
    const selectedModel = isKnownModel ? model : 'yolo26'

    const image = await resolveImageForRequest(req.body, req.algorithmOfflineImage)
    const localImagePath = image.imagePath

    const selectScript = path.join(
      __dirname,
      '../../algorithm/selection/TargetSelection.py'
    )

    // 构建传递给Python的数据（通过stdin，避免命令行参数长度限制）
    const params = req.body.params || {}
    const showOtherBoxes = params.show_other_boxes === undefined ? true : Boolean(params.show_other_boxes)
    const showTargetIndex = params.show_target_index === undefined ? true : Boolean(params.show_target_index)
    req.algorithmEffective = { model: selectedModel, strategy: 'manual', selectedIndex, min_confidence: clampNumber(params.min_confidence, 0, 1, 0), show_other_boxes: showOtherBoxes, show_target_index: showTargetIndex }
    const stdinPayload = JSON.stringify({
      detections,
      model: selectedModel,
      manual_index: selectedIndex,
      min_confidence: clampNumber(params.min_confidence, 0, 1, 0),
      strategy: 'manual',
      show_other_boxes: showOtherBoxes,
      show_target_index: showTargetIndex
    })

    const selectResult = await runPythonWithStdin(
      selectScript,
      [localImagePath, '--stdin'],
      stdinPayload,
      120000 // CPU 推理较慢，超时设为 120 秒
    )


    if (!selectResult.success) {
      throw new Error(selectResult.message || '手动目标选择失败')
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    const selected = selectResult.selected_target

    const metric =
      `手动选中: #${selectedIndex + 1} ${selected.label} | 检测模型: ${selectedModel.toUpperCase()} | 耗时: ${duration} | 选择模式: 手动`

    await writeResult(req, {
      level: 'success',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '成功(手动)',
      metric,
      img_base64: selectResult.visual_summary,
      operator
    })

    return send(200, {
      ...selectResult,
      duration,
      model: selectedModel,
      capture_id: image.captureId,
      image_source: image.source
    })

  } catch (err) {

    console.error('手动选择接口异常:', err)

    // 记录失败日志
    await writeResult(req, {
      level: 'error',
      sub_type: 'select',
      category: '算法模块',
      algo_name: '目标选择',
      mode: '目标选择',
      result: '失败(手动)',
      metric: err.message || '手动目标选择失败',
      operator
    })

    return send(500, {
      success: false,
      message: err.message || '手动目标选择失败'
    })

  }

}, true))

/* ===============================
   目标分割接口
   ================================ */
const segmentHandler = async (req, _res, send) => {

  const startTime = Date.now()

  // 从请求体获取 operator，定义在 try 外面以便 catch 块使用
  const operator = req.body.operator || '未知用户'

  try {

    const { box, method = 'SAM' } = req.body

    if (!box || !Array.isArray(box)) {
      return send(400, {
        success: false,
        message: '缺少有效的分割区域(box)'
      })
    }

    const params = req.body.params || {}
    const visionCfg = await configModel.getVisionConfig()
    const samThreshold = clampNumber(params.sam_threshold, 0, 1, visionCfg.samThreshold ?? 0.5)
    const grabcutIterations = clampInt(params.grabcut_iterations, 1, 20, visionCfg.grabcutIterations ?? 5)

    const validMethods = ['SAM', 'GrabCut']
    const selectedMethod = validMethods.includes(method) ? method : 'SAM'
    req.algorithmEffective = { method: selectedMethod, sam_threshold: samThreshold, grabcut_iterations: grabcutIterations }

    const samWeightResult = req.pinnedWeights ? {path:req.pinnedWeights.segment || ''} : await resolveConfiguredWeight('segment', 'SAM', 'IPRIS_WEIGHT_SAM', 'SAM');
    if (samWeightResult.error) {
      return send(400, { success: false, message: samWeightResult.error });
    }
    const samWeightPath = samWeightResult.path

    const image = await resolveImageForRequest(req.body, req.algorithmOfflineImage)
    const localImagePath = image.imagePath

    const segmentScript = path.join(
      __dirname,
      '../../algorithm/segment/TargetSegment.py'
    )

    const segmentResult = await runPython(
      segmentScript,
      [
        localImagePath,
        JSON.stringify(box),
        selectedMethod,
        samWeightPath,
        '--sam-threshold', String(samThreshold),
        '--grabcut-iterations', String(grabcutIterations)
      ],
      300000 // 分割操作较慢，超时设为 5 分钟
    )

    if (!segmentResult.success) {
      throw new Error(segmentResult.message || segmentResult.error || '目标分割失败')
    }

    const duration =
      ((Date.now() - startTime) / 1000).toFixed(2) + 's'

    if (req.internalPlan && segmentResult.applied_method !== selectedMethod) {
      throw new Error('指定的分割方法未成功，自动验证已停止，请核对分割模型')
    }
    const maskArtifact = segmentResult.mask_base64
      ? maskArtifactFromBase64(segmentResult.mask_base64, {
        captureId: image.captureId,
        producer: `segment:${selectedMethod}`,
        meta: { maskArea: segmentResult.mask_area ?? 0, method: selectedMethod }
      })
      : null

    await writeResult(req, {
      level: 'success',
      sub_type: 'segment',
      category: '目标分割',
      algo_name: '目标分割',
      mode: '目标分割',
      result: '成功',
      metric:
        `Mask面积: ${segmentResult.mask_area || 0} px | 耗时: ${duration} | 分割方法: ${selectedMethod}`,
      img_base64: segmentResult.visual_summary,
      operator
    })

    return send(200, {
      ...segmentResult,
      duration,
      method: selectedMethod,
      capture_id: image.captureId,
      image_source: image.source,
      maskArtifactId: maskArtifact?.artifactId ?? null,
      mask_artifact_id: maskArtifact?.artifactId ?? null,
      mask_artifact: maskArtifact ?? null
    })

  } catch (err) {

    console.error('分割接口异常:', err)

    // 记录失败日志
    await writeResult(req, {
      level: 'error',
      sub_type: 'segment',
      category: '目标分割',
      algo_name: '目标分割',
      mode: '目标分割',
      result: '失败',
      metric: err.message || '目标分割失败',
      operator
    })

    return send(500, {
      success: false,
      message: err.message || '目标分割失败'
    })

  }

}

router.post('/segment', tracedStep('segment', segmentHandler))
registerStageHandler('segment', segmentHandler)

// These legacy endpoints cannot represent a complete execution.
router.get(['/results', '/results/dates'], (_req, res) => {
  res.status(410).json({ success: false, message: '旧版算法结果接口已停用，请使用溯源记录。' })
})

export default router
