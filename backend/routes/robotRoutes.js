import express from 'express';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { processRegistry } from '../services/processRegistry.js';

// 获取当前文件的目录 (backend/routes/)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 获取项目根目录 (robot_system/)
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const router = express.Router();
const ROBOT_IP = process.env.ROBOT_IP || '192.168.58.4';

// 获取 robot 模块路径
const getRobotPath = () => path.join(PROJECT_ROOT, 'robot');
// 获取 algorithm/template 模块路径
const getTemplatePath = () => path.join(PROJECT_ROOT, 'algorithm', 'template');

const runRobotScript = async (script, timeoutMs = 5000) => {

  return new Promise((resolve) => {
    const proc = processRegistry.spawn('robot', 'python', ['-c', script], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1'
      }
    });

    let output = '';
    let errorOutput = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    proc.stdout.on('data', (data) => { output += data.toString(); });
    proc.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.error('Python stderr:', text);
    });

    proc.on('close', (code) => {
      finish({ code, output: output.trim(), errorOutput: errorOutput.trim(), timeout: false });
    });

    proc.on('error', (error) => {
      finish({ code: -1, output: output.trim(), errorOutput: error.message, timeout: false });
    });

    setTimeout(() => {
      try { proc.kill(); } catch {}
      finish({ code: -1, output: output.trim(), errorOutput: errorOutput.trim(), timeout: true });
    }, timeoutMs);
  });
};

const resolveWorkspacePath = (inputPath) => {
  if (!inputPath || typeof inputPath !== 'string') return '';
  const resolved = path.isAbsolute(inputPath) ? inputPath : path.resolve(PROJECT_ROOT, inputPath);
  if (!resolved.startsWith(PROJECT_ROOT)) return '';
  return resolved;
};

// 校验构建路径只包含安全字符（防 Python f-string 注入）
const SAFE_PATH_RE = /^[a-zA-Z0-9_\-\.\/\\: ]+$/;
const validateBuildPath = (p, name) => {
  if (!p) return true;
  if (!SAFE_PATH_RE.test(p)) {
    throw new Error(`${name} 包含非法字符: ${p}`);
  }
  return true;
};

const toPythonBool = (value) => (value === true || value === 'true') ? 'True' : 'False';

// ==================== 输入校验辅助函数（防命令注入） ====================

const validateJoints = (joints) => {
  if (!Array.isArray(joints) || joints.length < 6) return null;
  const nums = joints.map(Number);
  if (!nums.every(n => Number.isFinite(n) && n >= -720 && n <= 720)) return null;
  return nums;
};

const validatePosition = (x, y, z, rx, ry, rz) => {
  const nums = [x, y, z, rx, ry, rz].map(Number);
  if (!nums.every(n => Number.isFinite(n))) return null;
  return nums;
};

const validateSpeed = (speed) => {
  const n = Number(speed);
  return (Number.isFinite(n) && n > 0 && n <= 100) ? n : 50;
};

const validateGripper = (pos) => {
  const n = Number(pos);
  return (Number.isFinite(n) && n >= 0 && n <= 100) ? n : 50;
};

const sanitizePyString = (s) => {
  if (typeof s !== 'string') return '';
  // 仅允许字母、数字、中文、下划线、短横线、点
  return s.replace(/[^a-zA-Z0-9\u4e00-\u9fff_\-.\s\/]/g, '');
};

const SAM_MODEL_TYPES = ['vit_h', 'vit_l', 'vit_b'];
const SAM_DEVICES = ['cuda', 'cpu'];
const SAM_SELECTS = ['largest', 'center', 'all'];

const runTemplateScriptWithPayload = async (scriptPath, payload, timeoutMs = 600000) => {
  return new Promise((resolve) => {
    // 采集和模板构建都属于可能长时间运行的机器人任务，统一注册到 processRegistry。
    // 用户点击“紧急中止”时，注册中心会杀掉该 Python 子进程，避免机械臂/相机任务失控。
    const proc = processRegistry.spawn('robot', 'python', [scriptPath, '--stdin'], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1'
      }
    });

    let output = '';
    let errorOutput = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    proc.stdout.on('data', (data) => { output += data.toString(); });
    proc.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.error('Template script stderr:', text);
    });
    proc.on('close', (code) => {
      finish({ code, output: output.trim(), errorOutput: errorOutput.trim(), timeout: false });
    });
    proc.on('error', (error) => {
      finish({ code: -1, output: output.trim(), errorOutput: error.message, timeout: false });
    });

    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();

    setTimeout(() => {
      try { proc.kill(); } catch {}
      finish({ code: -1, output: output.trim(), errorOutput: errorOutput.trim(), timeout: true });
    }, timeoutMs);
  });
};

// GET /api/robot/status
router.get('/robot/status', requireAuth, async (req, res) => {
  try {
    const checkScript = `
import sys
import json
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient

robot = RobotClient(ip='${ROBOT_IP}')
success, msg = robot.connect()
print(json.dumps({
    'connected': success,
    'message': msg,
    'ip': robot.ip,
    'status': robot.get_status()
}, ensure_ascii=False))
`;

    const result = await runRobotScript(checkScript, 5000);

    if (result.timeout) {
      return res.json({
        success: false,
        connected: false,
        ip: ROBOT_IP,
        message: `连接 ${ROBOT_IP} 超时，请检查机械臂电源、网线和控制器 IP`
      });
    }

    let status;
    try {
      const jsonStart = result.output.indexOf('{');
      const jsonEnd = result.output.lastIndexOf('}');
      if (jsonStart === -1 || jsonEnd === -1) {
        throw new Error('Python 未返回 JSON');
      }
      status = JSON.parse(result.output.slice(jsonStart, jsonEnd + 1));
    } catch (parseError) {
      return res.json({
        success: false,
        connected: false,
        ip: ROBOT_IP,
        message: result.errorOutput || result.output || parseError.message || '机械臂状态解析失败'
      });
    }

    res.json({
      success: true,
      connected: Boolean(status.connected),
      ip: status.ip || ROBOT_IP,
      message: status.message || (status.connected ? '机械臂已连接' : '机械臂未连接'),
      detail: status.status
    });
  } catch (error) {
    console.error('Robot status check error:', error.message);
    res.json({
      success: false,
      connected: false,
      error: error.message
    });
  }
});

router.post('/robot/emergency-stop', requireAuth, requireAdmin, async (req, res) => {
  try {
    // 1. 杀掉所有正在运行的算法子进程
    const killResult = await processRegistry.killAll();
    console.log(`[EmergencyStop] 已终止 ${killResult.totalKilled} 个算法进程`);

    // 2. V1: 取消所有 running / paused 任务，让 tasks.db 状态与实际硬件同步
    let cancelledTasks = [];
    try {
      const taskModel = await import('../db/taskModel.js');
      const activeTasks = await taskModel.getTasksByStatuses(['running', 'paused']);
      const operator = (req.user && req.user.username) || 'system';
      for (const task of activeTasks) {
        const result = await taskModel.cancelTask(task.id, { reason: '急停中止' });
        if (result.updated) {
          cancelledTasks.push({ id: task.id, name: task.name, prevStatus: task.status });
        }
      }
      console.log(`[EmergencyStop] 已取消 ${cancelledTasks.length} 个 running/paused 任务`);
    } catch (e) {
      console.error('[EmergencyStop] 任务取消失败（非致命）:', e.message);
    }

    // 3. 通过 WebSocket 广播紧急中止通知
    try {
      const { logService } = await import('../services/logService.js');

      // 广播 emergency_stop 主通知
      logService.broadcast(JSON.stringify({
        type: 'emergency_stop',
        message: '系统紧急中止：所有算法进程已终止',
        killedProcesses: killResult.totalKilled,
        cancelledTasks: cancelledTasks.length,
        timestamp: Date.now()
      }));

      // 广播每个被取消的任务（让 TaskView 自动刷新）
      for (const t of cancelledTasks) {
        await logService.writeTyped({
          event_type: 'task',
          sub_type: 'abort',
          level: 'error',
          message: `任务被急停中止: ${t.name} (ID: ${t.id})`,
          operator: (req.user && req.user.username) || 'system',
          event_data: {
            task_id: t.id,
            source: 'emergency_stop',
            prev_status: t.prevStatus
          }
        });
      }
    } catch (e) {
      console.log('[EmergencyStop] WebSocket 广播失败（非致命）:', e.message);
    }

    // 4. 停止机械臂
    const stopScript = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient

robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, message = robot.emergency_stop()
print(f'RESULT:{success}:{message}')
`;

    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', stopScript], {
        cwd: PROJECT_ROOT,
        timeout: 5000
      });

      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });

      proc.on('close', (code) => {
        resolve(output.trim());
      });

      setTimeout(() => {
        try { proc.kill(); } catch {}
        resolve('TIMEOUT');
      }, 5000);
    });

    // 5. 解析机械臂停止结果
    const match = result.match(/RESULT:(True|False):(.+)/);
    const robotSuccess = match ? match[1] === 'True' : false;
    const robotMessage = match ? match[2] : '急停执行失败';

    res.json({
      success: true,
      message: `已终止 ${killResult.totalKilled} 个算法进程，取消 ${cancelledTasks.length} 个任务，机械臂${robotSuccess ? '已停止' : '停止失败'}`,
      details: {
        processesKilled: killResult.totalKilled,
        killDetails: killResult.details,
        robotStopped: robotSuccess,
        robotMessage: robotMessage,
        cancelledTasks
      }
    });
  } catch (error) {
    console.error('Emergency stop error:', error.message);
    res.json({ success: false, message: error.message });
  }
});

router.post('/template/dataset-status', requireAuth, async (req, res) => {
  try {
    const fs = await import('fs');
    const { dataset_root = '' } = req.body;
    const datasetRoot = resolveWorkspacePath(dataset_root);
    if (!datasetRoot) {
      return res.status(400).json({ success: false, message: '缺少 dataset_root 参数' });
    }
    if (!fs.existsSync(datasetRoot)) {
      return res.json({
        success: true,
        exists: false,
        datasetRoot,
        rgbCount: 0,
        depthCount: 0,
        message: `数据集目录不存在: ${datasetRoot}`
      });
    }

    const imageExts = new Set(['.jpg', '.jpeg', '.png', '.bmp']);
    const depthExts = new Set(['.png', '.tif', '.tiff']);
    let rgbCount = 0;
    let depthCount = 0;

    const scan = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scan(fullPath);
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        const parent = path.basename(dir).toLowerCase();
        if (parent === 'depth' && depthExts.has(ext)) {
          depthCount += 1;
        } else if ((parent === 'color' || parent === 'rgb' || dir === datasetRoot) && imageExts.has(ext)) {
          rgbCount += 1;
        }
      }
    };

    scan(datasetRoot);
    res.json({
      success: true,
      exists: true,
      datasetRoot,
      rgbCount,
      depthCount,
      message: rgbCount > 0 && depthCount > 0
        ? '检测到 RGB + Depth 采集数据'
        : rgbCount > 0
          ? '检测到 RGB 图像，但未检测到 Depth 深度图'
          : '数据集目录存在，但未检测到 RGB 图像'
    });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

/**
 * POST /api/template/collect
 *
 * 完整闭环采集入口：
 *   前端生成位姿 -> 后端启动 Python 采集脚本 -> 机械臂逐点运动 ->
 *   RealSense 同步采集 RGB + Depth -> 按实际 TCP 位姿命名保存。
 *
 * 保存结构：
 *   dataset_root/dist_280/color/*.png
 *   dataset_root/dist_280/depth/*.png
 */
router.post('/template/collect', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      dataset_root = '',
      poses = [],
      speed = 30,
      settle_ms = 1200,
      camera_serial = '',
      width = 640,
      height = 480,
      fps = 30,
      warmup_frames = 30,
      discard_frames = 3,
    } = req.body;

    const datasetRoot = resolveWorkspacePath(dataset_root);
    if (!datasetRoot) {
      return res.status(400).json({ success: false, message: '缺少 dataset_root 参数' });
    }
    validateBuildPath(datasetRoot, 'datasetRoot');
    if (!Array.isArray(poses) || poses.length === 0) {
      return res.status(400).json({ success: false, message: '缺少采集位姿列表' });
    }

    const scriptPath = path.join(getTemplatePath(), 'collect_rgbd_dataset.py');
    // 每个位姿包含机械臂运动、稳定等待和 RGB-D 采集，按位姿数量给超时时间留余量。
    const timeoutMs = Math.max(120000, poses.length * 20000);
    const result = await runTemplateScriptWithPayload(scriptPath, {
      dataset_root: datasetRoot,
      poses,
      robot_ip: ROBOT_IP,
      speed,
      settle_ms,
      camera_serial,
      width,
      height,
      fps,
      warmup_frames,
      discard_frames,
    }, timeoutMs);

    if (result.timeout) {
      return res.json({
        success: false,
        message: '采集任务超时，已终止采集子进程',
        detail: result.errorOutput.slice(-500)
      });
    }

    let data = null;
    try {
      const jsonStart = result.output.indexOf('{');
      const jsonEnd = result.output.lastIndexOf('}');
      if (jsonStart === -1 || jsonEnd === -1) throw new Error('Python 未返回 JSON');
      data = JSON.parse(result.output.slice(jsonStart, jsonEnd + 1));
    } catch (parseError) {
      return res.json({
        success: false,
        message: '采集结果解析失败',
        detail: result.errorOutput || result.output.slice(-800) || parseError.message
      });
    }

    if (!data.success) {
      return res.json({
        success: false,
        message: data.message || '采集失败',
        detail: data.trace || result.errorOutput
      });
    }

    res.json({
      success: true,
      message: `采集完成：RGB ${data.rgbCount} 张，Depth ${data.depthCount} 张`,
      datasetRoot: data.datasetRoot,
      rgbCount: data.rgbCount,
      depthCount: data.depthCount,
      skippedCount: data.skippedCount,
      manifest: data.manifest,
      skipped: data.skipped?.slice?.(0, 10) || [],
    });
  } catch (error) {
    console.error('[TemplateCollect] 错误:', error.message);
    res.json({ success: false, message: error.message });
  }
});

/**
 * POST /api/template/build — 构建模板库（细分流程）
 *
 * 完整流程将采集数据按聚类分组，构建 RGB 模板库和点云模板库：
 *
 *   步骤 1/3 — 图像聚类（RGB聚类）：
 *     对 dataset_root 下的 RGB 图像进行形状曲线聚类，
 *     将相似视角的图像分到同一组。
 *     支持可选 SAM 预处理（背景黑化 + 裁剪）。
 *
 *   步骤 2/3 — 构建RGB模板库：
 *     将聚类结果按组复制到 output_dir/rgb/cluster_N/，
 *     每组对应一个视角模板。
 *
 *   步骤 3/3 — 深度转点云（D2P）：
 *     为每组 RGB 图像查找对应的深度图，
 *     根据 HSV 目标 mask 将深度图直接转为目标点云(.ply)，保存到 output_dir/target_pcd/cluster_N/。
 *
 * 请求参数：
 *   dataset_root         - 数据集根目录（包含 dist_ 子目录下的 color 和 depth）
 *   output_dir           - 输出目录（将创建 rgb、target_pcd 和 masks 子目录）
 *   聚类参数:
 *     t1, t2, t3, t4     - 聚类阈值（可选，默认 0.6/0.95/0.90/0.60）
 *     sam_checkpoint     - SAM 权重路径（可选，传入则启用预处理）
 *     sam_*              - 其他 SAM 参数（参见 /template/cluster 接口）
 *   D2P参数:
 *     fx, fy, cx, cy     - 相机内参（默认 615, 615, 320, 240）
 *     depth_scale        - 深度缩放（默认 1000，mm→m）
 *     depth_trunc        - 深度截断距离 mm（默认 3000）
 *     sample_step        - 点云采样步长（默认 1，全分辨率）
 *
 * 返回：
 *   {
 *     success: true,
 *     cluster: { centerCount, simGroups, preprocessedFolder },
 *     build: { clusters, total_rgb, total_target_pcd, cluster_stats, output }
 *   }
 */
router.post('/template/build', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      // 路径参数
      dataset_root = '',
      output_dir = '',
      cluster_result_dir = '',
      // 聚类参数
      t1 = 0.6, t2 = 0.95, t3 = 0.90, t4 = 0.60,
      sam_checkpoint = '',
      sam_model_type = 'vit_h',
      sam_device = 'cuda',
      sam_select = 'largest',
      sam_crop = true,
      sam_crop_padding = 10,
      keep_preprocessed = true,
      // D2P 参数
      fx = 615.0, fy = 615.0, cx = 320.0, cy = 240.0,
      depth_scale = 1000.0,
      depth_trunc = 3000.0,
      sample_step = 1,
      // 前端目标颜色阈值，用于 D2P 阶段生成目标 mask 和 target_pcd。
      color_lower = null,
      color_upper = null,
      // 相机坐标系 -> 机械臂坐标系的手眼标定矩阵，写入 manifest 供姿态估计使用。
      hand_eye_matrix = null,
    } = req.body;

    const datasetRoot = resolveWorkspacePath(dataset_root);
    const outputDir = resolveWorkspacePath(output_dir);
    const requestedClusterResultDir = resolveWorkspacePath(cluster_result_dir);

    // 校验路径字符安全性（防 Python f-string 注入）
    validateBuildPath(datasetRoot, 'datasetRoot');
    validateBuildPath(outputDir, 'outputDir');
    if (requestedClusterResultDir) validateBuildPath(requestedClusterResultDir, 'clusterResultDir');

    if (!datasetRoot) {
      return res.status(400).json({ success: false, message: '缺少 dataset_root 参数' });
    }
    if (!outputDir) {
      return res.status(400).json({ success: false, message: '缺少 output_dir 参数' });
    }

    const fs = await import('fs');
    const { spawn } = await import('child_process');

    // 白名单校验 SAM 参数
    const safeSamModelType = SAM_MODEL_TYPES.includes(sam_model_type) ? sam_model_type : 'vit_h';
    const safeSamDevice = SAM_DEVICES.includes(sam_device) ? sam_device : 'cuda';
    const safeSamSelect = SAM_SELECTS.includes(sam_select) ? sam_select : 'largest';
    const safeSamCheckpoint = sanitizePyString(sam_checkpoint);

    // 校验 D2P 数字参数
    const safeFx = Number(fx) || 615.0;
    const safeFy = Number(fy) || 615.0;
    const safeCx = Number(cx) || 320.0;
    const safeCy = Number(cy) || 240.0;
    const safeDepthScale = Number(depth_scale) || 1000.0;
    const safeDepthTrunc = Number(depth_trunc) || 3000.0;
    const safeSampleStep = Math.max(1, Math.floor(Number(sample_step) || 1));
    // 校验 JSON 参数（确保可安全序列化）
    const safeColorLower = (color_lower && Array.isArray(color_lower)) ? color_lower : null;
    const safeColorUpper = (color_upper && Array.isArray(color_upper)) ? color_upper : null;
    const safeHandEyeMatrix = (hand_eye_matrix && Array.isArray(hand_eye_matrix)) ? hand_eye_matrix : null;

    const useSam = safeSamCheckpoint && safeSamCheckpoint.length > 0;
    const defaultClusterResultDir = requestedClusterResultDir || path.join(path.dirname(datasetRoot), 'clusters');
    let clusterBaseDir = defaultClusterResultDir;
    let clusterStats = {
      centerCount: 0,
      simGroups: 0,
      preprocessedFolder: null,
      clusterResultDir: clusterBaseDir,
    };

    if (!fs.existsSync(datasetRoot)) {
      return res.status(400).json({
        success: false,
        message: `数据集目录不存在: ${datasetRoot}`
      });
    }

    if (!fs.existsSync(path.join(clusterBaseDir, 'sim'))) {
      // ========== 步骤 1/3：图像聚类 ==========
      console.log('[TemplateBuild] 步骤 1/3: 未发现聚类结果，开始图像聚类');

      const clusterScript = useSam
        ? `
import sys
sys.path.insert(0, r'${getTemplatePath()}')
from cluster import cluster_with_sam_preprocess
cluster_with_sam_preprocess(
    input_folder=r'${datasetRoot}',
    t1=${t1}, t2=${t2}, t3=${t3}, t4=${t4},
    sam_checkpoint=r'${safeSamCheckpoint}',
    sam_model_type='${safeSamModelType}',
    sam_device='${safeSamDevice}',
    sam_select='${safeSamSelect}',
    sam_crop=${toPythonBool(sam_crop)},
    sam_crop_padding=${sam_crop_padding},
    keep_preprocessed=${toPythonBool(keep_preprocessed)},
    output_folder=r'${clusterBaseDir}',
)
print('CLUSTER_DONE')
`
        : `
import sys
sys.path.insert(0, r'${getTemplatePath()}')
from cluster import cluster_images
cluster_images(r'${datasetRoot}', ${t1}, ${t2}, ${t3}, ${t4}, output_folder=r'${clusterBaseDir}')
print('CLUSTER_DONE')
`;

      const clusterTimeoutMs = useSam ? 600000 : 120000;

      const clusterResult = await new Promise((resolve) => {
        const proc = processRegistry.spawn('robot', 'python', ['-c', clusterScript], {
          cwd: PROJECT_ROOT,
          timeout: clusterTimeoutMs
        });
        let output = '';
        proc.stdout.on('data', (data) => { output += data.toString(); });
        proc.stderr.on('data', (data) => { console.error('Cluster stderr:', data.toString()); });
        proc.on('close', () => resolve(output.trim()));
        setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, clusterTimeoutMs);
      });

      if (!clusterResult.includes('CLUSTER_DONE') && !clusterResult.includes('聚类任务圆满完成')) {
        return res.json({
          success: false,
          message: '聚类失败',
          clusterOutput: clusterResult.slice(-500)
        });
      }

      console.log('[TemplateBuild] 步骤 1/3 完成: 聚类成功');
    } else {
      console.log('[TemplateBuild] 步骤 1/3: 复用已有聚类结果');
    }

    clusterStats = {
      centerCount: fs.existsSync(`${clusterBaseDir}/center`) ? fs.readdirSync(`${clusterBaseDir}/center`).length : 0,
      simGroups: fs.existsSync(`${clusterBaseDir}/sim`) ? fs.readdirSync(`${clusterBaseDir}/sim`).filter(f => fs.statSync(`${clusterBaseDir}/sim/${f}`).isDirectory()).length : 0,
      preprocessedFolder: useSam ? `${datasetRoot}_preprocessed` : null,
      clusterResultDir: clusterBaseDir,
    };

    // ========== 步骤 2+3：构建 RGB 库 + 深度转点云 ==========
    console.log('[TemplateBuild] 步骤 2+3: 构建模板库（RGB + D2P）');

    const buildScript = `
import sys, json
sys.path.insert(0, r'${getTemplatePath()}')
from depth2cloud import build_template_library

result = build_template_library(
    dataset_root=r'${datasetRoot}',
    cluster_result_dir=r'${clusterBaseDir}',
    output_dir=r'${outputDir}',
    fx=${safeFx}, fy=${safeFy}, cx=${safeCx}, cy=${safeCy},
    depth_scale=${safeDepthScale},
    depth_trunc=${safeDepthTrunc},
    sample_step=${safeSampleStep},
    color_lower=json.loads(r'''${JSON.stringify(safeColorLower)}'''),
    color_upper=json.loads(r'''${JSON.stringify(safeColorUpper)}'''),
    hand_eye_matrix=json.loads(r'''${JSON.stringify(safeHandEyeMatrix)}'''),
)
print('BUILD_RESULT:' + json.dumps(result, ensure_ascii=False))
`;

    // D2P 处理较慢（逐像素反投影），超时延长到 15 分钟
    const buildTimeoutMs = 900000;
    const buildOutput = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', buildScript], {
        cwd: PROJECT_ROOT,
        timeout: buildTimeoutMs
      });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('D2P stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, buildTimeoutMs);
    });

    // 解析 build 结果
    const buildMatch = buildOutput.match(/BUILD_RESULT:(.+)/s);
    let buildData = null;
    if (buildMatch) {
      try {
        buildData = JSON.parse(buildMatch[1]);
      } catch (e) {
        console.error('D2P JSON解析失败:', e.message);
      }
    }

    if (!buildData || !buildData.success) {
      return res.json({
        success: false,
        message: '模板库构建失败（D2P阶段）',
        cluster: clusterStats,
        buildError: buildData?.error || buildOutput.slice(-500)
      });
    }

    console.log('[TemplateBuild] 全部步骤完成');
    console.log(
      `  RGB: ${buildData.total_rgb} 张, ` +
      `TargetPCD: ${buildData.total_target_pcd || 0} 个, 聚类: ${buildData.clusters} 组`
    );

    res.json({
      success: true,
      message: '模板库构建完成',
      cluster: clusterStats,
      build: {
        clusters: buildData.clusters,
        clusterNames: buildData.cluster_names,
        totalRgb: buildData.total_rgb,
        totalTargetPcd: buildData.total_target_pcd || 0,
        totalSkippedDepth: buildData.total_skipped_depth,
        totalMaskFail: buildData.total_mask_fail || 0,
        clusterStats: buildData.cluster_stats,
        output: buildData.output,
      }
    });

  } catch (error) {
    console.error('[TemplateBuild] 错误:', error.message);
    res.json({ success: false, message: error.message });
  }
});

export default router;

// ==================== 示教器 API 端点 ====================

// GET /api/robot/joints - 获取关节角度
router.get('/robot/joints', requireAuth, async (req, res) => {
  try {
    const script = `
import sys
import json
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, joints, msg = robot.get_joint_positions()
print(json.dumps({
    'success': success,
    'joints': joints,
    'message': msg
}, ensure_ascii=False))
`;

    const result = await runRobotScript(script, 5000);
    if (result.timeout) {
      return res.json({
        success: false,
        joints: [],
        message: `读取 ${ROBOT_IP} 关节角度超时`
      });
    }

    const jsonStart = result.output.indexOf('{');
    const jsonEnd = result.output.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) {
      return res.json({
        success: false,
        joints: [],
        message: result.errorOutput || result.output || '获取关节角度失败'
      });
    }

    const data = JSON.parse(result.output.slice(jsonStart, jsonEnd + 1));
    const joints = Array.isArray(data.joints) ? data.joints.map(Number).slice(0, 6) : [];
    res.json({
      success: Boolean(data.success) && joints.length === 6 && joints.every(Number.isFinite),
      joints,
      message: data.message || '获取成功'
    });
  } catch (error) {
    res.json({ success: false, joints: [], error: error.message });
  }
});

// GET /api/robot/tcp - 获取 TCP 位姿
router.get('/robot/tcp', requireAuth, async (req, res) => {
  try {
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, pose, msg = robot.get_tcp_position()
print(f'RESULT:{success}:{pose}:{msg}' if success else f'ERROR:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):\[(.+)\]:(.+)/);
    if (match) {
      const pose = match[2].split(',').map(Number);
      res.json({ success: true, pose, message: match[3] });
    } else {
      res.json({ success: false, pose: [], message: '获取TCP位置失败' });
    }
  } catch (error) {
    res.json({ success: false, pose: [], error: error.message });
  }
});

// POST /api/robot/move_joints - 关节运动
router.post('/robot/move_joints', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { j1, j2, j3, j4, j5, j6, speed = 50 } = req.body;
    const joints = validateJoints([j1, j2, j3, j4, j5, j6]);
    if (!joints) return res.status(400).json({ success: false, message: '关节角度参数无效（需要6个数字，范围-720~720）' });
    const validatedSpeed = validateSpeed(speed);
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.move_joints(${joints.join(',')},${validatedSpeed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '运动失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/move_tcp - TCP 运动
router.post('/robot/move_tcp', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { x, y, z, rx, ry, rz, speed = 50 } = req.body;
    const pos = validatePosition(x, y, z, rx, ry, rz);
    if (!pos) return res.status(400).json({ success: false, message: '位置参数无效（需要6个数字）' });
    const validatedSpeed = validateSpeed(speed);
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.move_to_position(${pos.join(',')},${validatedSpeed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '运动失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// GET /api/robot/waypoints - 获取路点列表
router.get('/robot/waypoints', requireAuth, async (req, res) => {
  try {
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
import json
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, waypoints, msg = robot.load_waypoints()
print(f'RESULT:{success}:{json.dumps(waypoints)}:{msg}' if success else f'ERROR:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(\[.*\]):(.+)/);
    if (match) {
      const waypoints = JSON.parse(match[2]);
      res.json({ success: true, waypoints, message: match[3] });
    } else {
      res.json({ success: false, waypoints: [], message: '获取路点失败' });
    }
  } catch (error) {
    res.json({ success: false, waypoints: [], error: error.message });
  }
});

// POST /api/robot/waypoints - 保存路点
router.post('/robot/waypoints', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, joints, tcp } = req.body;
    const safeName = sanitizePyString(name);
    if (!safeName) return res.status(400).json({ success: false, message: '路点名称无效（仅支持字母、数字、中文、下划线、短横线）' });
    const validatedJoints = validateJoints(joints) || [0, 0, 0, 0, 0, 0];
    const { spawn } = await import('child_process');
    const jointsStr = validatedJoints.join(',');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
if joints:
    robot.move_joints(${jointsStr}, 30)
import time; time.sleep(2)
success, msg = robot.save_waypoint('${safeName}')
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 10000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 10000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '保存失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/execute_trajectory - 执行轨迹
router.post('/robot/execute_trajectory', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { waypointIds, speed = 30 } = req.body;
    if (!Array.isArray(waypointIds) || waypointIds.length === 0) {
      return res.status(400).json({ success: false, message: '路点列表无效' });
    }
    const validatedSpeed = validateSpeed(speed);
    const { spawn } = await import('child_process');
    const idsStr = JSON.stringify(waypointIds.map(id => Number(id)).filter(id => Number.isFinite(id)));
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
import json
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.execute_trajectory(${idsStr}, ${validatedSpeed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 60000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 60000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '执行失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/grasp - 移动到目标位置并抓取
router.post('/robot/grasp', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { x, y, z, rx = 180, ry = 0, rz = 0, gripper_position = 50, speed = 30 } = req.body;
    const pos = validatePosition(x, y, z, rx, ry, rz);
    if (!pos) return res.status(400).json({ success: false, message: '位置参数无效' });
    const gripper = validateGripper(gripper_position);
    const validatedSpeed = validateSpeed(speed);
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.grasp_at_position(${pos.join(',')},${gripper},${validatedSpeed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 30000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 30000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '抓取失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/place - 移动到目标位置并放置
router.post('/robot/place', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { x, y, z, rx = 180, ry = 0, rz = 0, speed = 30 } = req.body;
    const pos = validatePosition(x, y, z, rx, ry, rz);
    if (!pos) return res.status(400).json({ success: false, message: '位置参数无效' });
    const validatedSpeed = validateSpeed(speed);
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.place_at_position(${pos.join(',')},${validatedSpeed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 30000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 30000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '放置失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

/**
 * POST /api/template/cluster — 图像聚类
 *
 * 对采集的多视角图像按形状相似度自动分组。
 * 支持两种工作模式：
 *
 *   模式 A（直接聚类）：
 *     不传 sam_checkpoint 参数，直接对原始图像做形状曲线聚类。
 *     适用于背景简单、目标突出的场景。
 *
 *   模式 B（SAM 预处理聚类）：
 *     传入 sam_checkpoint 参数，先调用 SAM 对每张图像做目标分割
 *     （背景填充黑色 + 裁剪到目标区域），再对预处理后的图像聚类。
 *     适用于背景复杂、存在干扰物的场景，准确率更高。
 *
 * 请求参数：
 *   folder               - 原始图像文件夹路径（必填）
 *   t1, t2, t3, t4       - 聚类阈值（可选，默认 0.6/0.95/0.90/0.60）
 *   sam_checkpoint       - SAM 权重 .pth 文件路径（可选，不传=模式A，传入=模式B）
 *   sam_model_type       - SAM 模型类型：vit_h / vit_l / vit_b（默认 vit_h）
 *   sam_device           - 推理设备：cuda / cpu（默认 cuda）
 *   sam_select           - 目标选择策略：largest / center / all（默认 largest）
 *   sam_crop             - 是否裁剪到目标包围盒（默认 true）
 *   sam_crop_padding     - 裁剪边距像素数（默认 10）
 *   keep_preprocessed    - 是否保留预处理图像（默认 true）
 *
 * 返回：
 *   success / message / centerCount（类心数）/ simGroups（聚类组数）/
 *   preprocessedFolder（SAM预处理后的图像目录，仅模式B时返回）
 */
router.post('/template/cluster', requireAuth, requireAdmin, async (req, res) => {
  try {
    const {
      folder,
      output_folder = '',
      t1 = 0.6, t2 = 0.95, t3 = 0.90, t4 = 0.60,
      // ===== SAM 预处理参数（均为可选，仅在需要预处理时传入） =====
      sam_checkpoint = '',          // SAM 模型权重文件路径（.pth）
      sam_model_type = 'vit_h',     // SAM 模型规格：vit_h(最强) / vit_l / vit_b(最快)
      sam_device = 'cuda',          // 推理设备：cuda(GPU推荐) / cpu
      sam_select = 'largest',       // 目标选择策略：largest(最大物体) / center(靠中心) / all(全部)
      sam_crop = true,              // 是否裁剪图像到目标物体区域
      sam_crop_padding = 10,        // 裁剪时向外扩展的像素边距
      keep_preprocessed = true      // 是否保留预处理后的图像（存到 {folder}_preprocessed）
    } = req.body;
    const { spawn } = await import('child_process');
    const fs = await import('fs');

    // 白名单校验 SAM 参数
    const safeSamModelType = SAM_MODEL_TYPES.includes(sam_model_type) ? sam_model_type : 'vit_h';
    const safeSamDevice = SAM_DEVICES.includes(sam_device) ? sam_device : 'cuda';
    const safeSamSelect = SAM_SELECTS.includes(sam_select) ? sam_select : 'largest';
    const safeSamCheckpoint = sanitizePyString(sam_checkpoint);

    const sourceFolder = resolveWorkspacePath(folder);
    const outputFolder = resolveWorkspacePath(output_folder) || path.join(path.dirname(sourceFolder), 'clusters');

    validateBuildPath(sourceFolder, 'sourceFolder');
    validateBuildPath(outputFolder, 'outputFolder');

    if (!sourceFolder) {
      return res.status(400).json({ success: false, message: '缺少 folder 参数' });
    }
    if (!fs.existsSync(sourceFolder)) {
      return res.status(400).json({ success: false, message: `数据目录不存在: ${sourceFolder}` });
    }

    // 判断是否走 SAM 预处理模式：sam_checkpoint 非空且路径存在
    const useSam = safeSamCheckpoint && safeSamCheckpoint.length > 0;

    // 根据模式生成不同的 Python 执行脚本
    const script = useSam
      // ========== 模式 B：SAM 预处理 + 聚类 ==========
      ? `
import sys
sys.path.insert(0, r'${getTemplatePath()}')
from cluster import cluster_with_sam_preprocess
cluster_with_sam_preprocess(
    input_folder=r'${sourceFolder}',
    t1=${t1}, t2=${t2}, t3=${t3}, t4=${t4},
    sam_checkpoint=r'${safeSamCheckpoint}',
    sam_model_type='${safeSamModelType}',
    sam_device='${safeSamDevice}',
    sam_select='${safeSamSelect}',
    sam_crop=${toPythonBool(sam_crop)},
    sam_crop_padding=${sam_crop_padding},
    keep_preprocessed=${toPythonBool(keep_preprocessed)},
    output_folder=r'${outputFolder}',
)
print('CLUSTER_DONE')
`
      // ========== 模式 A：直接对原始图像聚类 ==========
      : `
import sys
sys.path.insert(0, r'${getTemplatePath()}')
from cluster import cluster_images
cluster_images(r'${sourceFolder}', ${t1}, ${t2}, ${t3}, ${t4}, output_folder=r'${outputFolder}')
print('CLUSTER_DONE')
`;

    // SAM 推理（GPU）单张约 1-3 秒，大批量时超时设为 10 分钟
    // 直接聚类超时保持原有的 2 分钟
    const timeoutMs = useSam ? 600000 : 120000;
    const result = await new Promise((resolve) => {
      const proc = processRegistry.spawn('robot', 'python', ['-c', script], {
        cwd: PROJECT_ROOT,
        timeout: timeoutMs
      });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, timeoutMs);
    });

    // 检查 Python 脚本是否正常完成
    if (result.includes('CLUSTER_DONE') || result.includes('聚类任务圆满完成')) {
      const baseFolder = outputFolder;
      const centerDir = `${baseFolder}/center`;
      const simDir = `${baseFolder}/sim`;
      // 统计类心数量
      const centerCount = fs.existsSync(centerDir) ? fs.readdirSync(centerDir).length : 0;
      // 统计聚类分组数量（每个子目录 = 一个聚类）
      const simGroups = fs.existsSync(simDir) ? fs.readdirSync(simDir).filter(f => fs.statSync(`${simDir}/${f}`).isDirectory()).length : 0;

      res.json({
        success: true,
        message: '聚类完成',
        centerCount,         // 聚类中心数（= 最终聚类数）
        simGroups,            // 分组数（应与 centerCount 一致）
        clusterResultDir: baseFolder,
        preprocessedFolder: useSam ? `${sourceFolder}_preprocessed` : null   // 预处理图像目录（模式B时返回给前端参考）
      });
    } else {
      res.json({ success: false, message: '聚类失败' });
    }
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});
