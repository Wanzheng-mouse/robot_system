import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import si from 'systeminformation';

import { createDatabase } from '../db/database.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree, activeProcessCount } from '../utils/processRegistry.js';
import { getAlgorithmQueueStats } from '../utils/algorithmQueue.js';
import * as configModel from '../db/configModel.js';
import * as visionModel from '../db/visionModel.js';
import * as logModel from '../db/logModel.js';
import { robotService } from './robotService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CAMERA_SCRIPT = path.resolve(__dirname, '../../algorithm/camera/RealTimeCamera.py');
const DB_FILES = ['users.db', 'config.db', 'system_logs_v2.db', 'tasks.db', 'vision.db', 'models.db', 'training.db'];

let pythonCache = null; // { at, item }

const item = (key, label, status, detail, remedy = '') => ({ key, label, status, detail, remedy });

const overallOf = (items) => {
  if (items.some((entry) => entry.status === 'error')) return 'error';
  if (items.some((entry) => entry.status === 'warn')) return 'warn';
  return 'ok';
};

const runCommand = (cmd, args, { timeoutMs = 15000 } = {}) => new Promise((resolve, reject) => {
  let stdout = '';
  let stderr = '';
  let settled = false;
  let proc;
  try {
    proc = spawn(cmd, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    trackProcess(proc);
  } catch (err) {
    reject(err);
    return;
  }

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    killProcessTree(proc);
    reject(new Error(`命令超时（${timeoutMs}ms）`));
  }, timeoutMs);

  proc.stdout.on('data', (data) => { stdout += data.toString(); });
  proc.stderr.on('data', (data) => { stderr += data.toString(); });
  proc.once('error', (err) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    reject(err);
  });
  proc.once('close', (code) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (code === 0) resolve(stdout);
    else reject(new Error((stderr || stdout).trim().slice(-500) || `退出码 ${code}`));
  });
});

const extractJson = (text, marker = '{') => {
  const start = text.indexOf(marker);
  if (start < 0) throw new Error('未找到 JSON 输出');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(start, i + 1));
    }
  }
  throw new Error('JSON 输出不完整');
};

async function checkBackend() {
  try {
    const uptimeSec = Math.round(process.uptime());
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const hours = Math.floor(uptimeSec / 3600);
    const minutes = Math.floor((uptimeSec % 3600) / 60);
    return item('backend', '后端服务', 'ok', `已运行 ${hours}h ${minutes}m · 内存 ${rssMb}MB · Node ${process.version}`);
  } catch (err) {
    return item('backend', '后端服务', 'error', err.message, '重启后端服务');
  }
}

function quickCheckFile(file) {
  return new Promise((resolve) => {
    let db;
    try {
      db = createDatabase(file);
    } catch (err) {
      return resolve({ file, ok: false, detail: err.message });
    }

    const finish = (result) => {
      try { db.close(); } catch { /* ignore */ }
      resolve({ file, ...result });
    };

    db.serialize(() => {
      db.get('PRAGMA quick_check', (err, row) => {
        if (err) return finish({ ok: false, detail: err.message });
        const value = Object.values(row || {})[0];
        if (String(value).toLowerCase() !== 'ok') {
          return finish({ ok: false, detail: `quick_check=${value}` });
        }
        db.get("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table'", (err2, row2) => {
          if (err2) return finish({ ok: false, detail: err2.message });
          const count = Number(row2?.count) || 0;
          finish({ ok: count > 0, detail: count > 0 ? `${count} 张表` : '无可读表', tables: count });
        });
      });
    });
  });
}

async function checkDatabases() {
  const results = await Promise.all(DB_FILES.map((file) => quickCheckFile(file).catch((err) => ({
    file,
    ok: false,
    detail: err.message
  }))));
  const failed = results.filter((entry) => !entry.ok);
  const detail = results.map((entry) => `${entry.file.replace('.db', '')}:${entry.ok ? 'ok' : 'FAIL'}`).join(' · ');
  if (failed.length === 0) {
    return item('db', '数据库', 'ok', `${results.length}/${results.length} 个库可读写 · ${detail}`);
  }
  return item(
    'db',
    '数据库',
    'error',
    `${failed.length}/${results.length} 个库异常 · ${failed.map((entry) => `${entry.file}(${entry.detail})`).join('; ')}`,
    '检查数据库文件占用/磁盘空间，必要时从备份恢复'
  );
}

async function checkPython() {
  if (pythonCache && Date.now() - pythonCache.at < 60_000) {
    return item('python', 'Python 环境', pythonCache.item.status, pythonCache.item.detail, pythonCache.item.remedy);
  }

  const code = [
    'import sys, json',
    'mods = {}',
    'for name in ("torch", "cv2", "ultralytics"):',
    '    try:',
    '        m = __import__(name)',
    '        mods[name] = getattr(m, "__version__", "unknown")',
    '    except Exception as e:',
    '        mods[name] = "ERR: " + str(e)',
    'print(json.dumps({"python": sys.version.split()[0], "modules": mods}))'
  ].join('\n');

  try {
    const stdout = await runCommand(PYTHON_CMD, ['-c', code], { timeoutMs: 20000 });
    const data = extractJson(stdout);
    const missing = Object.entries(data.modules || {}).filter(([, version]) => String(version).startsWith('ERR:'));
    const detail = `${path.basename(PYTHON_CMD)} · Python ${data.python} · ` +
      Object.entries(data.modules || {}).map(([name, version]) => `${name} ${String(version).slice(0, 32)}`).join(' / ');
    const result = missing.length
      ? item('python', 'Python 环境', 'error', detail, `安装缺失依赖：${missing.map(([name]) => name).join(', ')}`)
      : item('python', 'Python 环境', 'ok', detail);
    pythonCache = { at: Date.now(), item: result };
    return result;
  } catch (err) {
    const result = item('python', 'Python 环境', 'error', `${PYTHON_CMD} · ${err.message}`, '检查 IPRIS_PYTHON 环境变量与算法依赖');
    pythonCache = { at: Date.now(), item: result };
    return result;
  }
}

async function checkGpu() {
  try {
    const graphics = await si.graphics();
    const controllers = graphics.controllers || [];
    const gpu = controllers.find((entry) => /nvidia|amd|radeon|intel/i.test(`${entry.vendor || ''} ${entry.model || ''}`)) || controllers[0];
    if (!gpu) return item('gpu', 'GPU', 'warn', '未检测到独立显卡/显卡信息', '确认驱动安装；纯 CPU 推理会显著变慢');
    const util = Number(gpu.utilizationGpu);
    const memUsed = Number(gpu.memoryUsed);
    const memTotal = Number(gpu.memoryTotal);
    const detail = [
      gpu.model || gpu.vendor || 'GPU',
      Number.isFinite(util) ? `利用率 ${util}%` : null,
      Number.isFinite(memUsed) && Number.isFinite(memTotal) && memTotal > 0
        ? `显存 ${Math.round((memUsed / memTotal) * 100)}%`
        : null
    ].filter(Boolean).join(' · ');
    return item('gpu', 'GPU', 'ok', detail);
  } catch (err) {
    return item('gpu', 'GPU', 'warn', err.message, '检查 nvidia-smi / 显卡驱动');
  }
}

async function getCameraServiceStatus() {
  try {
    const { cameraService } = await import('./cameraService.ts');
    return cameraService.getStatus();
  } catch (err) {
    return { streams: 0, clients: 0, error: err.message };
  }
}

async function listCameras() {
  const stdout = await runCommand(PYTHON_CMD, ['-u', CAMERA_SCRIPT, '--list'], { timeoutMs: 12000 });
  const data = extractJson(stdout, '{"cameras"');
  return Array.isArray(data.cameras) ? data.cameras : [];
}

async function checkCamera(deep) {
  const status = await getCameraServiceStatus();
  if (deep) {
    try {
      const cameras = await listCameras();
      const detail = `枚举到 ${cameras.length} 台相机 · 活动视频流 ${status.streams || 0} 路`;
      if (cameras.length === 0) {
        return item('camera', '相机', 'error', detail, '检查 USB/网线与相机驱动，确认相机未被其他程序占用');
      }
      return item('camera', '相机', status.streams > 0 ? 'ok' : 'warn', detail, status.streams > 0 ? '' : '在监控页选择相机并打开视频流');
    } catch (err) {
      return item('camera', '相机', 'error', `枚举失败：${err.message}`, '检查相机连接与 OpenCV/RealSense 驱动');
    }
  }

  if (status.streams > 0) {
    return item('camera', '相机', 'ok', `活动视频流 ${status.streams} 路 · 客户端 ${status.clients || 0} 个`);
  }
  return item('camera', '相机', 'warn', status.error ? `状态读取失败：${status.error}` : '当前无活动视频流', '在监控页选择相机并打开视频流；深度检查请使用深度自检');
}

async function checkRobot() {
  try {
    const state = robotService.getState();
    if (!state) {
      if (robotService.isReady()) {
        return item('robot', '机械臂', 'warn', '守护进程已启动，尚未收到状态帧', '等待 2~3 秒后重试');
      }
      return item('robot', '机械臂', 'error', '机器人服务未启动', '检查机器人守护进程与后端日志');
    }
    if (state.estop) {
      return item('robot', '机械臂', 'error', '急停状态，运动被锁定', '确认现场安全后复位急停');
    }
    if (!state.connected) {
      return item(
        'robot',
        '机械臂',
        'error',
        state.simulated ? '仿真模式，未连接真实机械臂' : '机械臂未连接',
        state.simulated ? '切换 IPRIS_ROBOT_SIM 关闭仿真并检查网络' : '检查网线、机械臂 IP 与配置中心'
      );
    }
    return item(
      'robot',
      '机械臂',
      state.simulated ? 'warn' : 'ok',
      `${state.simulated ? '仿真连接' : '已连接'} · ${state.ip || '—'} · 状态帧 ${state.ts ? new Date(state.ts).toLocaleTimeString('zh-CN') : '—'}`,
      state.simulated ? '当前为仿真数据，未验证真实硬件' : ''
    );
  } catch (err) {
    return item('robot', '机械臂', 'error', err.message, '检查机器人服务');
  }
}

async function checkDisk() {
  try {
    const disks = await si.fsSize();
    const cwd = process.cwd().toLowerCase();
    const disk = disks.find((entry) => {
      const mount = String(entry.mount || '').toLowerCase().replace(/\\$/, '');
      return mount && cwd.startsWith(mount);
    }) || disks.sort((a, b) => Number(b.size) - Number(a.size))[0];
    if (!disk) return item('disk', '磁盘', 'warn', '未读取到磁盘信息', '检查系统信息采集权限');
    const freeGb = Number(disk.available) / 1024 / 1024 / 1024;
    const totalGb = Number(disk.size) / 1024 / 1024 / 1024;
    const detail = `剩余 ${freeGb.toFixed(1)}GB / 共 ${totalGb.toFixed(0)}GB · ${disk.mount}`;
    if (freeGb < 1) return item('disk', '磁盘', 'error', detail, '立即清理磁盘或迁移数据/模型');
    if (freeGb < 5) return item('disk', '磁盘', 'warn', detail, '清理日志、抓帧缓存或旧模型');
    return item('disk', '磁盘', 'ok', detail);
  } catch (err) {
    return item('disk', '磁盘', 'warn', err.message, '检查系统信息采集权限');
  }
}

async function checkCalibration() {
  try {
    const versions = await visionModel.getVersions();
    const active = versions.find((entry) => entry.is_active);
    if (!active) {
      return item('calibration', '标定', 'warn', '无激活标定', '前往标定中心完成手眼标定并激活');
    }
    return item(
      'calibration',
      '标定',
      'ok',
      `${active.camera_key || 'default'} · ${active.rig_type || 'eye_to_hand'} · v${active.version || 1}`
    );
  } catch (err) {
    return item('calibration', '标定', 'warn', err.message, '检查 vision.db 与标定中心');
  }
}

async function checkConfig() {
  try {
    const current = await configModel.getConfig();
    configModel.validateConfig(current.data);
    return item('config', '系统配置', 'ok', `v${current.version} · 机器人 ${current.data.robot?.ip || '未配置'} · 校验通过`);
  } catch (err) {
    return item('config', '系统配置', 'error', err.message, '在参数配置页修正非法字段后保存');
  }
}

async function checkProcesses() {
  try {
    const active = activeProcessCount();
    const queue = getAlgorithmQueueStats();
    const detail = `活跃子进程 ${active} 个 · 算法槽位 ${queue.active}/${queue.max} · 排队 ${queue.queued}`;
    if (queue.queued > 5) return item('processes', '进程与队列', 'warn', detail, '算法并发排队过多，检查是否存在卡死任务');
    return item('processes', '进程与队列', 'ok', detail);
  } catch (err) {
    return item('processes', '进程与队列', 'warn', err.message);
  }
}

async function checkAlerts() {
  try {
    const rows = await logModel.getStatsByGranularity({ days: 1, granularity: 'day' });
    const errorCount = rows.reduce((sum, row) => sum + (Number(row.errorCount) || 0), 0);
    const warnCount = rows.reduce((sum, row) => sum + (Number(row.warnCount) || 0), 0);
    const detail = `最近 24h：错误 ${errorCount} 条 · 警告 ${warnCount} 条`;
    if (errorCount > 20) return item('alerts', '告警与日志', 'warn', detail, '前往诊断日志查看错误详情');
    return item('alerts', '告警与日志', 'ok', detail);
  } catch (err) {
    return item('alerts', '告警与日志', 'warn', err.message);
  }
}

export async function runSelfCheck({ deep = false } = {}) {
  const checks = await Promise.all([
    checkBackend(),
    checkDatabases(),
    checkPython(),
    checkGpu(),
    checkCamera(deep),
    checkRobot(),
    checkDisk(),
    checkCalibration(),
    checkConfig(),
    checkProcesses(),
    checkAlerts()
  ]);

  const items = checks.filter(Boolean);
  return {
    overall: overallOf(items),
    checkedAt: new Date().toISOString(),
    deep: Boolean(deep),
    items
  };
}

export async function getStatusSummary() {
  const [backend, camera, alerts] = await Promise.all([
    checkBackend(),
    getCameraServiceStatus(),
    checkAlerts()
  ]);

  const state = robotService.getState();
  let alertCount = 0;
  const alertMatch = /错误 (\d+) 条/.exec(alerts?.detail || '');
  if (alertMatch) alertCount = Number(alertMatch[1]) || 0;

  return {
    backend: {
      ok: backend.status !== 'error',
      uptimeSec: Math.round(process.uptime()),
      version: process.version
    },
    robot: {
      connected: Boolean(state?.connected),
      simulated: Boolean(state?.simulated),
      estop: Boolean(state?.estop)
    },
    camera: {
      ok: Boolean(camera.streams > 0),
      streams: camera.streams || 0,
      clients: camera.clients || 0
    },
    alerts: {
      level: alerts.status,
      count24h: alertCount
    }
  };
}
