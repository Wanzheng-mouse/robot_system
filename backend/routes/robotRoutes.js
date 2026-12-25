import express from 'express';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/permissions.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';
import * as configModel from '../db/configModel.js';
import { robotService } from '../services/robotService.js';
import { probeControllerCapability } from '../services/controllerCapability.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 项目根目录 (robot_system/)
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const ROBOT_PATH = path.join(PROJECT_ROOT, 'robot');
const TEMPLATE_PATH = path.join(PROJECT_ROOT, 'algorithm', 'template');
const ROBOT_IP = process.env.ROBOT_IP || '192.168.58.4';

const router = express.Router();

// 机器人控制属于高危接口，全部要求登录态
router.use(requireAuth);

// 运动/抓取/轨迹等会驱动物理设备的操作仅限管理员与技术工程师
const canControl = requireRole('admin', 'engineer');

/** 机器人 IP 以配置中心为准（读取失败回退环境变量/默认值） */
async function getRobotIp() {
  try {
    return await configModel.getRobotIp();
  } catch {
    return ROBOT_IP;
  }
}

/** 运动超时以配置中心为准 */
async function getMotionTimeout() {
  try {
    const cfg = await configModel.getConfig();
    const value = Number(cfg.data?.robot?.motionTimeoutSec);
    return Number.isFinite(value) && value > 0 ? value : 60;
  } catch {
    return 60;
  }
}

// B1：默认走常驻机器人服务；IPRIS_ROBOT_LEGACY=1 可回退到一次性 spawn
const USE_LEGACY = process.env.IPRIS_ROBOT_LEGACY === '1';

function useRobotService() {
  return !USE_LEGACY && robotService.isReady();
}

async function robotAction(action, params = {}, opts = {}) {
  if (useRobotService()) {
    return robotService.execute(action, params, opts);
  }
  return runPythonJson(
    ROBOT_PROGRAM,
    { action, ...params, ip: await getRobotIp() },
    { timeoutMs: opts.timeoutMs || 60000 }
  );
}

/* ===============================
   通用 Python 执行
   - 参数只通过 argv 的 JSON 传递，杜绝代码注入
   - Robot.py 会向 stdout 打印调试信息，因此用 RESULT: 标记提取结果
================================ */
function extractResult(stdout) {
  const marker = 'RESULT:';
  const idx = stdout.lastIndexOf(marker);
  if (idx < 0) return null;
  const line = stdout.slice(idx + marker.length).split(/\r?\n/)[0].trim();
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function runPythonJson(code, params = {}, { timeoutMs = 15000, cwd = PROJECT_ROOT } = {}) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', '-c', code, JSON.stringify(params)], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });
      trackProcess(proc);
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`));
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(reject, new Error(`操作超时 (${timeoutMs / 1000}s)`));
    }, timeoutMs);

    proc.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });
    proc.on('error', (err) => finish(reject, new Error(`Python 启动失败: ${err.message}`)));
    proc.on('close', (exitCode) => {
      const result = extractResult(stdout);
      if (result) return finish(resolve, result);
      console.error('[Robot] stderr:', stderr.slice(-500));
      finish(reject, new Error(stderr.trim().slice(-300) || `Python 未返回结果 (exit ${exitCode})`));
    });
  });
}

// 一次连接完成一个动作；动作名由服务端代码固定，参数全部走 JSON
const ROBOT_PROGRAM = `
import sys, json
sys.path.insert(0, ${JSON.stringify(ROBOT_PATH)})
from robot_client import RobotClient

params = json.loads(sys.argv[1])
robot = RobotClient(ip=params.get('ip', ${JSON.stringify(ROBOT_IP)}))

def emit(obj):
    print('RESULT:' + json.dumps(obj, ensure_ascii=False))
    sys.exit(0)

try:
    ok, msg = robot.connect()
except Exception as e:
    ok, msg = False, str(e)

if not ok:
    emit({'success': False, 'connected': False, 'message': msg})

action = params.get('action', 'status')
try:
    if action == 'status':
        result = {'success': True, 'connected': bool(robot.is_connected())}
    elif action == 'emergency_stop':
        success, message = robot.emergency_stop()
        result = {'success': bool(success), 'message': message}
    elif action == 'joints':
        success, joints, message = robot.get_joint_positions()
        result = {'success': bool(success), 'joints': joints, 'message': message}
    elif action == 'tcp':
        success, pose, message = robot.get_tcp_position()
        result = {'success': bool(success), 'pose': pose, 'message': message}
    elif action == 'move_joints':
        success, message = robot.move_joints(*params['joints'], params.get('speed', 50), timeout=params.get('motion_timeout', 60))
        result = {'success': bool(success), 'message': message}
    elif action == 'move_tcp':
        success, message = robot.move_to_position(*params['pose'], params.get('speed', 50), timeout=params.get('motion_timeout', 60))
        result = {'success': bool(success), 'message': message}
    elif action == 'waypoints':
        success, waypoints, message = robot.load_waypoints()
        result = {'success': bool(success), 'waypoints': waypoints, 'message': message}
    elif action == 'save_waypoint':
        if params.get('joints'):
            robot.move_joints(*params['joints'], 30, timeout=params.get('motion_timeout', 60))
        success, message = robot.save_waypoint(params['name'])
        result = {'success': bool(success), 'message': message}
    elif action == 'execute_trajectory':
        waypoint_ids = [str(w) for w in params['waypoint_ids']]
        success, message = robot.execute_trajectory(waypoint_ids, params.get('speed', 30), timeout=params.get('motion_timeout', 60))
        result = {'success': bool(success), 'message': message}
    elif action == 'grasp':
        success, message = robot.grasp_at_position(*params['pose'], params.get('gripper_position', 50), params.get('speed', 30), timeout=params.get('motion_timeout', 60))
        result = {'success': bool(success), 'message': message}
    elif action == 'place':
        success, message = robot.place_at_position(*params['pose'], params.get('speed', 30), timeout=params.get('motion_timeout', 60))
        result = {'success': bool(success), 'message': message}
    else:
        result = {'success': False, 'message': '未知动作: ' + action}
except Exception as e:
    result = {'success': False, 'message': str(e)}

emit(result)
`;

/* ===============================
   参数校验
================================ */
function toNumber(value, name) {
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error(`${name} 必须是有效数字`);
  return num;
}

function toNumberArray(value, name, expectedLength) {
  if (!Array.isArray(value)) throw new Error(`${name} 必须是数组`);
  if (expectedLength && value.length !== expectedLength) {
    throw new Error(`${name} 需要 ${expectedLength} 个数值`);
  }
  return value.map((item, i) => toNumber(item, `${name}[${i}]`));
}

function sendError(res, err, fallbackMessage) {
  res.status(500).json({
    success: false,
    message: err?.message || fallbackMessage
  });
}

/* ===============================
   状态（带 5 秒缓存 + 单飞，避免多客户端重复 spawn）
================================ */
let statusCache = { at: 0, value: null };
let statusInFlight = null;

router.get('/robot/capabilities', async (_req, res) => {
  res.json({ success: true, data: await probeControllerCapability() });
});

router.get('/robot/command-stats', canControl, (_req, res) => {
  res.json({ success: true, data: robotService.commandStats() });
});

router.get('/robot/status', async (req, res) => {
  if (useRobotService()) {
    return res.json(await robotService.getStatus());
  }

  const now = Date.now();
  if (statusCache.value && now - statusCache.at < 5000) {
    return res.json(statusCache.value);
  }

  if (!statusInFlight) {
    statusInFlight = runPythonJson(
      ROBOT_PROGRAM,
      { action: 'status', ip: await getRobotIp() },
      { timeoutMs: 10000 }
    )
      .then((result) => {
        const value = {
          success: result.success !== false,
          connected: Boolean(result.connected),
          message: result.connected ? 'Robot is connected' : (result.message || 'Robot is not connected')
        };
        statusCache = { at: Date.now(), value };
        return value;
      })
      .catch((err) => {
        const value = { success: false, connected: false, message: err.message };
        statusCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        statusInFlight = null;
      });
  }

  const value = await statusInFlight;
  res.json(value);
});

/* ===============================
   连接管理（参数配置页「机械臂连接」）
   - /robot/connect:   可选写入新 IP（版本化）+ 重启守护 + 轮询至连接/超时
   - /robot/diagnose:  主动对当前/指定 IP 做 connect()，不触发动作
   - /robot/reconnect: 用配置当前 IP 重启守护并等待
================================ */

async function waitForRobotConnected(retries = 6, intervalMs = 1500) {
  let last = null
  for (let i = 0; i < retries; i += 1) {
    last = await robotService.getStatus()
    if (last.connected) return { connected: true, ...last }
    if (!useRobotService()) return { connected: false, ...last, message: '机器人常驻服务未就绪' }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return { connected: false, ...(last || { success: false, connected: false }), message: last?.message || '等待连接超时' }
}

router.post('/robot/connect', canControl, async (req, res) => {
  const operator = req.body.operator || '未知用户'
  const newIp = typeof req.body.ip === 'string' && req.body.ip.trim() ? req.body.ip.trim() : null

  try {
    // 1) 若传入 IP 且与配置不同：写入配置中心（整体版本化，留审计），再重启守护使新 IP 生效
    if (newIp) {
      const current = await configModel.getConfig()
      if (current.data?.robot?.ip !== newIp) {
        const next = JSON.parse(JSON.stringify(current.data))
        next.robot = { ...next.robot, ip: newIp }
        await configModel.saveConfig(next, operator, `机器人 IP 变更为 ${newIp}`)
      }
      // 重启守护以加载新 IP
      await robotService.restart()
      const result = await waitForRobotConnected()
      res.json({
        success: result.connected,
        connected: result.connected,
        ip: newIp,
        message: result.connected ? `已应用 IP ${newIp} 并连接成功` : `已应用 IP ${newIp}，${result.message || '连接尚未成功'}`
      })
      return
    }

    // 2) 未传 IP：对当前配置 IP 做一次主动连接
    const data = await robotService.requestConnect()
    res.json({
      success: data.success,
      connected: data.connected,
      ip: await getRobotIp(),
      message: data.message
    })
  } catch (err) {
    console.error('Robot connect error:', err.message)
    sendError(res, err, '连接机械臂失败')
  }
})

router.post('/robot/diagnose', canControl, async (req, res) => {
  try {
    if (!useRobotService()) {
      // legacy 模式：仅读状态，不主动重连
      const status = await robotService.getStatus()
      return res.json({
        success: status.connected,
        connected: status.connected,
        estop: Boolean(status.estop),
        simulated: Boolean(status.simulated),
        message: status.message || '',
        ip: await getRobotIp()
      })
    }
    const data = await robotService.requestConnect()
    const status = await robotService.getStatus()
    res.json({
      success: data.success,
      connected: data.connected,
      estop: Boolean(status.estop),
      simulated: Boolean(status.simulated),
      message: data.message || status.message || '',
      ip: await getRobotIp()
    })
  } catch (err) {
    console.error('Robot diagnose error:', err.message)
    sendError(res, err, '连接诊断失败')
  }
})

router.post('/robot/simulation-mode', canControl, async (req, res) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'enabled 必须是布尔值' });
    }
    const operator = req.user?.username || req.body?.operator || 'system';
    const result = await robotService.setSimulated(req.body.enabled, operator);
    res.json(result);
  } catch (err) {
    res.status(409).json({ success: false, message: err?.message || '切换仿真模式失败' });
  }
});

router.post('/robot/reconnect', canControl, async (req, res) => {
  try {
    if (!useRobotService()) {
      return res.json({ success: false, connected: false, message: '机器人常驻服务未就绪，无法重连' })
    }
    await robotService.restart()
    const result = await waitForRobotConnected()
    res.json({
      success: result.connected,
      connected: result.connected,
      ip: await getRobotIp(),
      message: result.connected ? '守护进程已重连' : `重连未完成：${result.message || '等待连接超时'}`
    })
  } catch (err) {
    console.error('Robot reconnect error:', err.message)
    sendError(res, err, '重连失败')
  }
})

/* ===============================
   急停（连接握手本身要 ~1.5s+，超时放宽到 15s）
================================ */
router.post('/robot/emergency-stop', async (req, res) => {
  try {
    if (useRobotService()) {
      const data = await robotService.emergencyStop();
      return res.json({
        success: data.success !== false,
        message: data.message || '急停已触发'
      });
    }

    const result = await runPythonJson(
      ROBOT_PROGRAM,
      { action: 'emergency_stop', ip: await getRobotIp() },
      { timeoutMs: 15000 }
    );
    res.json({
      success: result.success === true,
      message: result.message || (result.success ? '急停已触发' : '急停执行失败')
    });
  } catch (err) {
    console.error('Emergency stop error:', err.message);
    sendError(res, err, '急停执行失败');
  }
});

/** 实时状态快照（B1） */
router.get('/robot/state', async (req, res) => {
  const state = robotService.getState();
  if (!state) {
    const status = await robotService.getStatus().catch(() => null);
    return res.json({ success: Boolean(status?.connected), data: null, status });
  }
  res.json({ success: true, data: state });
});

/** 取消当前运动（B1） */
router.post('/robot/cancel', async (req, res) => {
  if (!useRobotService()) {
    return res.status(503).json({ success: false, message: '常驻机器人服务未启用' });
  }
  try {
    const result = await robotService.cancelCurrent();
    res.json(result);
  } catch (err) {
    sendError(res, err, '取消失败');
  }
});

/** 复位软件急停标志（B1；硬件急停需物理复位） */
router.post('/robot/reset-estop', canControl, async (req, res) => {
  if (!useRobotService()) {
    return res.status(503).json({ success: false, message: '常驻机器人服务未启用' });
  }
  try {
    const data = await robotService.resetEstop();
    res.json({ success: data.success !== false, message: data.message || '急停标志已复位' });
  } catch (err) {
    sendError(res, err, '复位急停失败');
  }
});

/* ===============================
   示教器：关节 / TCP
================================ */
router.get('/robot/joints', async (req, res) => {
  try {
    if (useRobotService()) {
      return res.json(await robotService.getJoints());
    }
    const result = await runPythonJson(ROBOT_PROGRAM, { action: 'joints', ip: await getRobotIp() }, { timeoutMs: 12000 });
    if (!result.success) {
      return res.json({ success: false, joints: [], message: result.message || '获取关节角度失败' });
    }
    res.json({ success: true, joints: result.joints || [], message: result.message || '' });
  } catch (err) {
    res.json({ success: false, joints: [], message: err.message });
  }
});

router.get('/robot/tcp', async (req, res) => {
  try {
    if (useRobotService()) {
      return res.json(await robotService.getTcp());
    }
    const result = await runPythonJson(ROBOT_PROGRAM, { action: 'tcp', ip: await getRobotIp() }, { timeoutMs: 12000 });
    if (!result.success) {
      return res.json({ success: false, pose: [], message: result.message || '获取TCP位置失败' });
    }
    res.json({ success: true, pose: result.pose || [], message: result.message || '' });
  } catch (err) {
    res.json({ success: false, pose: [], message: err.message });
  }
});

/* ===============================
   B3：点动 / 速度倍率
================================ */
router.post('/robot/jog', canControl, async (req, res) => {
  try {
    if (!useRobotService()) {
      return res.status(503).json({ success: false, message: '点动需要常驻机器人服务' });
    }
    const mode = req.body.mode === 'cartesian' ? 'cartesian' : 'joint';
    const axis = Number(req.body.axis);
    if (!Number.isInteger(axis) || axis < 0 || axis > 5) {
      return res.status(400).json({ success: false, message: 'axis 必须是 0-5' });
    }
    const direction = Number(req.body.direction) >= 0 ? 1 : -1;
    const step = toNumber(req.body.step ?? 1, '步长');
    if (step <= 0) {
      return res.status(400).json({ success: false, message: '步长必须大于 0' });
    }
    const speed = toNumber(req.body.speed ?? 20, '速度');

    const result = await robotAction('jog', {
      mode,
      axis,
      direction,
      step,
      speed,
      motion_timeout: 30
    }, { timeoutMs: 30000, priority: 'motion' });

    res.json({
      success: result.success === true,
      message: result.message || (result.success ? '点动完成' : '点动失败'),
      data: result
    });
  } catch (err) {
    sendError(res, err, '点动失败');
  }
});

router.post('/robot/speed', canControl, async (req, res) => {
  try {
    if (!useRobotService()) {
      return res.status(503).json({ success: false, message: '速度倍率需要常驻机器人服务' });
    }
    const percent = toNumber(req.body.percent, '速度倍率');
    if (percent < 1 || percent > 100) {
      return res.status(400).json({ success: false, message: '速度倍率范围 1-100' });
    }
    const data = await robotService.execute('set_speed', { percent }, { timeoutMs: 10000, priority: 'query' });
    res.json({ success: true, speedPercent: data.speedPercent ?? percent });
  } catch (err) {
    sendError(res, err, '设置速度倍率失败');
  }
});

router.get('/robot/speed', (req, res) => {
  const state = robotService.getState();
  res.json({ success: true, speedPercent: state?.speedPercent ?? 100 });
});

router.post('/robot/jog/stop', canControl, async (req, res) => {
  if (!useRobotService()) {
    return res.status(503).json({ success: false, message: '常驻机器人服务未启用' });
  }
  try {
    res.json(await robotService.cancelCurrent());
  } catch (err) {
    sendError(res, err, '停止点动失败');
  }
});

/* ===============================
   夹爪 / IO
================================ */
router.post('/robot/gripper', canControl, async (req, res) => {
  try {
    const action = req.body.action === 'open' ? 'open' : req.body.action === 'close' ? 'close' : 'position';
    const position = toNumber(req.body.position ?? 50, '夹爪位置');
    const objectId = typeof req.body.objectId === 'string' && req.body.objectId.trim()
      ? req.body.objectId : undefined;
    const result = await robotAction(
      'gripper',
      { action, position, ...(objectId ? { objectId } : {}) },
      { timeoutMs: 15000, priority: 'io' }
    );
    res.json({
      success: result.success === true,
      message: result.message || '夹爪指令已发送',
      data: result
    });
  } catch (err) {
    sendError(res, err, '夹爪控制失败');
  }
});

/* ===============================
   运动控制
================================ */
router.post('/robot/move_joints', canControl, async (req, res) => {
  try {
    const joints = toNumberArray([req.body.j1, req.body.j2, req.body.j3, req.body.j4, req.body.j5, req.body.j6], '关节角度', 6);
    const speed = toNumber(req.body.speed ?? 50, '速度');
    const motionTimeout = await getMotionTimeout();
    const result = await robotAction(
      'move_joints',
      { joints, speed, motion_timeout: motionTimeout },
      { timeoutMs: motionTimeout * 1000 + 15000, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '运动指令已发送' : '运动失败') });
  } catch (err) {
    sendError(res, err, '运动失败');
  }
});

router.post('/robot/move_tcp', canControl, async (req, res) => {
  try {
    const pose = toNumberArray([req.body.x, req.body.y, req.body.z, req.body.rx, req.body.ry, req.body.rz], 'TCP 位姿', 6);
    const speed = toNumber(req.body.speed ?? 50, '速度');
    const motionTimeout = await getMotionTimeout();
    const result = await robotAction(
      'move_tcp',
      { pose, speed, motion_timeout: motionTimeout },
      { timeoutMs: motionTimeout * 1000 + 15000, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '运动指令已发送' : '运动失败') });
  } catch (err) {
    sendError(res, err, '运动失败');
  }
});

/* ===============================
   路点
================================ */
function readOfflineWaypointsFallback() {
  const candidates = [
    path.join(PROJECT_ROOT, 'robot', 'waypoints_sim.dat'),
    path.join(PROJECT_ROOT, 'robot', 'waypoints.dat'),
    path.join(PROJECT_ROOT, 'waypoints_sim.dat'),
    path.join(PROJECT_ROOT, 'waypoints.dat')
  ];
  try {
    for (const dir of [path.join(PROJECT_ROOT, 'robot'), PROJECT_ROOT]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (/^waypoints_.*\.dat$/i.test(f)) {
          const full = path.join(dir, f);
          if (!candidates.includes(full)) candidates.push(full);
        }
      }
    }
  } catch {}

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, 'utf-8').trim();
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.waypoints) ? parsed.waypoints : Object.values(parsed || {}));
      if (Array.isArray(list) && list.length > 0) {
        return { waypoints: list, source: path.basename(filePath) };
      }
    } catch {
      // 忽略损坏或非 JSON 格式的路点文件
    }
  }
  return { waypoints: [], source: null };
}

router.get('/robot/waypoints', async (req, res) => {
  try {
    const result = await robotAction('waypoints', {}, { timeoutMs: 12000, priority: 'query' });
    if (result.success) {
      return res.json({ success: true, waypoints: result.waypoints || [], message: result.message || '' });
    }
    const fallback = readOfflineWaypointsFallback();
    if (fallback.waypoints.length > 0) {
      return res.json({
        success: true,
        waypoints: fallback.waypoints,
        offlineReadOnly: true,
        message: `离线只读路点（来源 ${fallback.source}）`
      });
    }
    return res.json({ success: false, waypoints: [], message: result.message || '获取路点失败' });
  } catch (err) {
    const fallback = readOfflineWaypointsFallback();
    if (fallback.waypoints.length > 0) {
      return res.json({
        success: true,
        waypoints: fallback.waypoints,
        offlineReadOnly: true,
        message: `离线只读路点（来源 ${fallback.source}）`
      });
    }
    res.json({ success: false, waypoints: [], message: err.message });
  }
});

router.post('/robot/waypoints', canControl, async (req, res) => {
  try {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 64 || /[\/\\|:\r\n]/.test(name)) {
      return res.status(400).json({ success: false, message: '路点名称无效（1-64 字符，不能包含路径分隔符）' });
    }
    const joints = req.body.joints ? toNumberArray(req.body.joints, '关节角度', 6) : undefined;
    const motionTimeout = await getMotionTimeout();
    const result = await robotAction(
      'save_waypoint',
      { name, joints, motion_timeout: motionTimeout },
      { timeoutMs: motionTimeout * 1000 + 15000, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '保存成功' : '保存失败') });
  } catch (err) {
    sendError(res, err, '保存失败');
  }
});

router.delete('/robot/waypoints/:id', canControl, async (req, res) => {
  try {
    const waypointId = String(req.params.id || '').trim();
    if (!waypointId || waypointId.length > 64) {
      return res.status(400).json({ success: false, message: '路点 ID 无效' });
    }
    const result = await robotAction(
      'delete_waypoint',
      { waypoint_id: waypointId },
      { timeoutMs: 12000, priority: 'query' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '删除成功' : '删除失败') });
  } catch (err) {
    sendError(res, err, '删除失败');
  }
});

router.put('/robot/waypoints/:id', canControl, async (req, res) => {
  try {
    const waypointId = String(req.params.id || '').trim();
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!waypointId || waypointId.length > 64) {
      return res.status(400).json({ success: false, message: '路点 ID 无效' });
    }
    if (!name || name.length > 64 || /[\/\\|:\r\n]/.test(name)) {
      return res.status(400).json({ success: false, message: '路点名称无效（1-64 字符，不能包含路径分隔符）' });
    }
    const result = await robotAction(
      'rename_waypoint',
      { waypoint_id: waypointId, name },
      { timeoutMs: 12000, priority: 'query' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '重命名成功' : '重命名失败') });
  } catch (err) {
    sendError(res, err, '重命名失败');
  }
});

router.post('/robot/execute_trajectory', canControl, async (req, res) => {
  try {
    const rawIds = req.body.waypointIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ success: false, message: '路点列表不能为空' });
    }
    const waypointIds = rawIds.map((item) => String(item ?? '').trim());
    if (waypointIds.some((id) => !id || id.length > 64)) {
      return res.status(400).json({ success: false, message: '路点列表中存在无效 ID' });
    }
    const speed = toNumber(req.body.speed ?? 30, '速度');
    const motionTimeout = await getMotionTimeout();
    const routeTimeout = Math.min(600000, motionTimeout * 1000 * Math.max(1, waypointIds.length) + 15000);
    const result = await robotAction(
      'execute_trajectory',
      { waypoint_ids: waypointIds, speed, motion_timeout: motionTimeout },
      { timeoutMs: routeTimeout, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '轨迹执行完成' : '执行失败') });
  } catch (err) {
    sendError(res, err, '执行失败');
  }
});

/* ===============================
   抓取 / 放置
================================ */
router.post('/robot/grasp', canControl, async (req, res) => {
  try {
    const pose = toNumberArray([req.body.x, req.body.y, req.body.z, req.body.rx ?? 180, req.body.ry ?? 0, req.body.rz ?? 0], '目标位姿', 6);
    const gripperPosition = toNumber(req.body.gripper_position ?? 50, '夹爪位置');
    const speed = toNumber(req.body.speed ?? 30, '速度');
    const motionTimeout = await getMotionTimeout();
    const result = await robotAction(
      'grasp',
      { pose, gripper_position: gripperPosition, speed, motion_timeout: motionTimeout },
      { timeoutMs: motionTimeout * 1000 + 20000, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '抓取完成' : '抓取失败') });
  } catch (err) {
    sendError(res, err, '抓取失败');
  }
});

router.post('/robot/place', canControl, async (req, res) => {
  try {
    const pose = toNumberArray([req.body.x, req.body.y, req.body.z, req.body.rx ?? 180, req.body.ry ?? 0, req.body.rz ?? 0], '目标位姿', 6);
    const speed = toNumber(req.body.speed ?? 30, '速度');
    const motionTimeout = await getMotionTimeout();
    const result = await robotAction(
      'place',
      { pose, speed, motion_timeout: motionTimeout },
      { timeoutMs: motionTimeout * 1000 + 20000, priority: 'motion' }
    );
    res.json({ success: result.success === true, message: result.message || (result.success ? '放置完成' : '放置失败') });
  } catch (err) {
    sendError(res, err, '放置失败');
  }
});

/* ===============================
   图像聚类（模板库）
================================ */
const CLUSTER_PROGRAM = `
import sys, json
sys.path.insert(0, ${JSON.stringify(TEMPLATE_PATH)})
from cluster import cluster_images

params = json.loads(sys.argv[1])
cluster_images(params['folder'], params['t1'], params['t2'], params['t3'], params['t4'])
print('RESULT:' + json.dumps({'success': True}))
`;

const TEMPLATE_COLLECT_SIM_PROGRAM = `
import json, math, os, sys
import cv2
import numpy as np

params = json.loads(sys.argv[1])
out_dir = params['folder']
count = max(1, min(36, int(params.get('count', 12))))
os.makedirs(out_dir, exist_ok=True)

files = []
w, h = 480, 360
for idx in range(count):
    angle = (360.0 * idx) / count
    rad = math.radians(angle)
    img = np.full((h, w, 3), (235, 238, 242), dtype=np.uint8)
    # 绘制轻微光照渐变背景
    grad = np.linspace(0, 18, w, dtype=np.uint8)
    img[:, :, 0] = np.clip(img[:, :, 0].astype(np.int16) - grad, 0, 255).astype(np.uint8)
    cx = int(w * 0.5 + math.cos(rad) * 28)
    cy = int(h * 0.5 + math.sin(rad) * 20)
    rect = ((cx, cy), (120, 68), angle)
    box = cv2.boxPoints(rect).astype(np.int32)
    cv2.fillPoly(img, [box], (60, 110, 210))
    cv2.polylines(img, [box], True, (30, 50, 120), 2)
    cv2.circle(img, (cx, cy), 8, (240, 200, 70), -1)
    fname = f"tpl_{idx + 1:04d}.jpg"
    fpath = os.path.join(out_dir, fname)
    ok, buf = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if ok:
        buf.tofile(fpath)
        files.append(fname)

print('RESULT:' + json.dumps({'success': True, 'files': files, 'count': len(files)}))
`;

router.post('/template/collect', canControl, async (req, res) => {
  try {
    const rawName = typeof req.body?.templateName === 'string' ? req.body.templateName.trim() : '';
    const safeName = rawName
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || `template_${Date.now()}`;
    const batchFolder = safeName.startsWith('tpl_') ? safeName : `tpl_${safeName}`;
    const relativePath = `algorithm/training_data/${batchFolder}`;
    const resolvedFolder = path.resolve(PROJECT_ROOT, relativePath);
    const rootWithSep = PROJECT_ROOT.endsWith(path.sep) ? PROJECT_ROOT : `${PROJECT_ROOT}${path.sep}`;
    if (!resolvedFolder.startsWith(rootWithSep)) {
      return res.status(400).json({ success: false, message: '采集目录超出项目根目录' });
    }

    const requestedCount = Math.round(Number(req.body?.poseCount) || 12);
    // 仿真采集生成代表性多视角样本（最多 24 张，兼顾聚类与 SAM3 标注速度）
    const sampleCount = Math.max(4, Math.min(24, requestedCount));
    const result = await runPythonJson(TEMPLATE_COLLECT_SIM_PROGRAM, {
      folder: resolvedFolder,
      count: sampleCount
    }, { timeoutMs: 60000 });

    if (!result.success) {
      return res.status(500).json({ success: false, message: result.message || '模板采集失败' });
    }

    res.json({
      success: true,
      simulated: true,
      batchFolder,
      relativePath,
      collectedCount: result.count || (result.files || []).length,
      images: result.files || [],
      message: `已完成 ${result.count || 0} 张仿真多视角模板图像采集（已存入 ${relativePath}，同步可见于「模型训练」）`
    });
  } catch (err) {
    sendError(res, err, '模板采集失败');
  }
});

router.post('/template/cluster', canControl, async (req, res) => {
  try {
    const batchFolder = typeof req.body.batchFolder === 'string' ? req.body.batchFolder.trim() : '';
    const rawFolder = typeof req.body.folder === 'string' ? req.body.folder.trim() : '';
    const folder = batchFolder
      ? `algorithm/training_data/${batchFolder.replace(/[\\/]/g, '')}`
      : rawFolder;
    if (!folder) {
      return res.status(400).json({ success: false, message: '缺少文件夹或批次参数' });
    }

    const resolvedFolder = path.resolve(PROJECT_ROOT, folder);
    const rootWithSep = PROJECT_ROOT.endsWith(path.sep) ? PROJECT_ROOT : `${PROJECT_ROOT}${path.sep}`;
    if (resolvedFolder !== PROJECT_ROOT && !resolvedFolder.startsWith(rootWithSep)) {
      return res.status(400).json({ success: false, message: '目录必须位于项目根目录内' });
    }
    if (!fs.existsSync(resolvedFolder)) {
      return res.status(404).json({ success: false, message: `采集目录不存在：${folder}` });
    }

    const params = {
      folder: resolvedFolder,
      t1: toNumber(req.body.t1 ?? 0.6, 't1'),
      t2: toNumber(req.body.t2 ?? 0.95, 't2'),
      t3: toNumber(req.body.t3 ?? 0.90, 't3'),
      t4: toNumber(req.body.t4 ?? 0.60, 't4')
    };

    const result = await runPythonJson(CLUSTER_PROGRAM, params, { timeoutMs: 120000 });
    if (!result.success) {
      return res.json({ success: false, message: result.message || '聚类失败' });
    }

    const centerDir = path.join(resolvedFolder, 'center');
    const simDir = path.join(resolvedFolder, 'sim');
    const centerCount = fs.existsSync(centerDir) ? fs.readdirSync(centerDir).length : 0;
    const simGroups = fs.existsSync(simDir)
      ? fs.readdirSync(simDir).filter((f) => fs.statSync(path.join(simDir, f)).isDirectory()).length
      : 0;

    res.json({ success: true, message: '聚类完成', centerCount, simGroups, relativePath: folder });
  } catch (err) {
    sendError(res, err, '聚类失败');
  }
});

export default router;
