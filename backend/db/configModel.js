import { createDatabase } from './database.js';
import { getBeijingTimestamp } from './logModel.js';

/**
 * 系统配置中心
 *
 * - app_config: 当前生效配置（单行 id=1）+ 版本号
 * - config_history: 每次保存/回滚的完整快照，支持回滚
 * - 3 秒内存缓存，避免机器人轮询时频繁读库
 */
const db = createDatabase('config.db');

const CACHE_TTL_MS = 3000;
let cache = null;
let cacheAt = 0;
let initPromise = null;

export const DEFAULT_CONFIG = {
  robot: {
    ip: process.env.ROBOT_IP || '192.168.58.4',
    maxSpeedLevel: 1,
    gripForceN: 45,
    motionTimeoutSec: 60
  },
  vision: {
    detectionConf: 0.25,
    detectionIou: 0.45,
    samThreshold: 0.5,
    grabcutIterations: 5,
    cameraIndex: 0
  },
  safety: {
    collisionSensitivity: 1,
    emergencyStopEnabled: true,
    softLimitEnabled: true,
    jointLimitDeg: 175,
    workspaceXMin: 0,
    workspaceXMax: 1000,
    workspaceYMin: -600,
    workspaceYMax: 600,
    workspaceZMin: -200,
    workspaceZMax: 1000,
    watchdogSec: 10,
    disconnectPolicy: 'stop',
    collisionAction: 'stop'
  },
  comm: {
    logLevel: 'info',
    wsHeartbeatSec: 15
  }
};

export const CONFIG_SCHEMA = {
  robot: {
    ip: { label: '机械臂 IP', type: 'string', pattern: /^\d{1,3}(\.\d{1,3}){3}$/, hint: '例如 192.168.58.4' },
    maxSpeedLevel: { label: '最大运行速度', type: 'number', min: 0, max: 3, step: 1 },
    gripForceN: { label: '夹爪闭合力矩(N)', type: 'number', min: 10, max: 100, step: 1 },
    motionTimeoutSec: { label: '运动超时(s)', type: 'number', min: 5, max: 300, step: 1 }
  },
  vision: {
    detectionConf: { label: '检测置信度阈值', type: 'number', min: 0, max: 1, step: 0.01 },
    detectionIou: { label: '检测 IoU 阈值', type: 'number', min: 0, max: 1, step: 0.01 },
    samThreshold: { label: 'SAM 掩码阈值', type: 'number', min: 0, max: 1, step: 0.01 },
    grabcutIterations: { label: 'GrabCut 迭代次数', type: 'number', min: 1, max: 20, step: 1 },
    cameraIndex: { label: '默认相机索引', type: 'number', min: -1, max: 20, step: 1 }
  },
  safety: {
    collisionSensitivity: { label: '碰撞感应灵敏度', type: 'number', min: 0, max: 2, step: 1 },
    emergencyStopEnabled: { label: '启用后端急停', type: 'boolean' },
    softLimitEnabled: { label: '启用软限位', type: 'boolean' },
    jointLimitDeg: { label: '关节软限位(±°)', type: 'number', min: 90, max: 180, step: 1 },
    workspaceXMin: { label: '工作空间 X 最小(mm)', type: 'number', min: -1000, max: 2000, step: 10 },
    workspaceXMax: { label: '工作空间 X 最大(mm)', type: 'number', min: -1000, max: 2000, step: 10 },
    workspaceYMin: { label: '工作空间 Y 最小(mm)', type: 'number', min: -1000, max: 1000, step: 10 },
    workspaceYMax: { label: '工作空间 Y 最大(mm)', type: 'number', min: -1000, max: 1000, step: 10 },
    workspaceZMin: { label: '工作空间 Z 最小(mm)', type: 'number', min: -500, max: 1500, step: 10 },
    workspaceZMax: { label: '工作空间 Z 最大(mm)', type: 'number', min: -500, max: 1500, step: 10 },
    watchdogSec: { label: '状态看门狗(s)', type: 'number', min: 3, max: 60, step: 1 },
    disconnectPolicy: { label: '断连策略', type: 'string', options: ['none', 'stop', 'estop'] },
    collisionAction: { label: '碰撞动作', type: 'string', options: ['alarm', 'stop', 'estop'] }
  },
  comm: {
    logLevel: { label: '日志级别', type: 'string', options: ['debug', 'info', 'warn', 'error'] },
    wsHeartbeatSec: { label: 'WS 心跳间隔(s)', type: 'number', min: 5, max: 120, step: 1 }
  }
};

export function init() {
  if (initPromise) return initPromise;
  initPromise = new Promise((resolve, reject) => {
    db.serialize(() => {
      db.run(`
        CREATE TABLE IF NOT EXISTS app_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          data TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          updated_by TEXT NOT NULL DEFAULT 'system'
        )
      `);
      db.run(`
        CREATE TABLE IF NOT EXISTS config_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          version INTEGER NOT NULL,
          data TEXT NOT NULL,
          comment TEXT NOT NULL DEFAULT '',
          operator TEXT NOT NULL DEFAULT 'system',
          created_at TEXT NOT NULL
        )
      `, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
  return initPromise;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 用默认值补齐旧配置中新增的字段 */
function mergeWithDefaults(data) {
  const merged = clone(DEFAULT_CONFIG);
  for (const section of Object.keys(DEFAULT_CONFIG)) {
    merged[section] = { ...merged[section], ...((data && data[section]) || {}) };
  }
  return merged;
}

/** 校验并合并配置；不合法时抛出带 errors 数组的错误 */
export function validateConfig(input = {}) {
  const value = clone(DEFAULT_CONFIG);
  const errors = [];

  for (const section of Object.keys(CONFIG_SCHEMA)) {
    const inputSection = input?.[section] || {};
    for (const [key, rule] of Object.entries(CONFIG_SCHEMA[section])) {
      if (!(key in inputSection)) continue;
      const raw = inputSection[key];

      if (rule.type === 'number') {
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          errors.push(`${section}.${key} 必须是数字`);
        } else if ((rule.min != null && num < rule.min) || (rule.max != null && num > rule.max)) {
          errors.push(`${section}.${key} 超出范围 ${rule.min}~${rule.max}`);
        } else {
          value[section][key] = num;
        }
      } else if (rule.type === 'boolean') {
        value[section][key] = Boolean(raw);
      } else if (rule.options) {
        const str = String(raw);
        if (!rule.options.includes(str)) errors.push(`${section}.${key} 取值非法`);
        else value[section][key] = str;
      } else {
        const str = String(raw).trim();
        if (rule.pattern && !rule.pattern.test(str)) errors.push(`${section}.${key} 格式不正确`);
        else value[section][key] = str;
      }
    }
  }

  // 工作空间 min/max 交叉校验
  const axes = ['X', 'Y', 'Z'];
  for (const axis of axes) {
    const min = value.safety[`workspace${axis}Min`];
    const max = value.safety[`workspace${axis}Max`];
    if (Number.isFinite(min) && Number.isFinite(max) && min >= max) {
      errors.push(`工作空间 ${axis} 最小值必须小于最大值`);
    }
  }

  if (errors.length > 0) {
    const error = new Error(errors[0]);
    error.errors = errors;
    throw error;
  }
  return value;
}

export async function getConfig() {
  await init();
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_TTL_MS) return cache;

  const row = await new Promise((resolve, reject) => {
    db.get('SELECT data, version, updated_at, updated_by FROM app_config WHERE id = 1', (err, r) => {
      if (err) reject(err);
      else resolve(r);
    });
  });

  if (row) {
    cache = {
      data: mergeWithDefaults(JSON.parse(row.data)),
      version: row.version,
      updated_at: row.updated_at,
      updated_by: row.updated_by
    };
    cacheAt = now;
    return cache;
  }

  const ts = getBeijingTimestamp();
  const data = clone(DEFAULT_CONFIG);
  await new Promise((resolve, reject) => {
    db.run(
      'INSERT OR IGNORE INTO app_config (id, data, version, updated_at, updated_by) VALUES (1, ?, 1, ?, ?)',
      [JSON.stringify(data), ts, 'system'],
      (err) => (err ? reject(err) : resolve())
    );
  });
  // 初始版本也写入历史，保证随时可以回滚到 v1
  await insertHistory(1, data, 'system', '初始配置', ts);
  cache = { data, version: 1, updated_at: ts, updated_by: 'system' };
  cacheAt = now;
  return cache;
}

async function insertHistory(version, data, operator, comment, createdAt) {
  return new Promise((resolve, reject) => {
    db.run(
      'INSERT INTO config_history (version, data, comment, operator, created_at) VALUES (?, ?, ?, ?, ?)',
      [version, JSON.stringify(data), comment || '', operator || 'system', createdAt],
      function (err) {
        if (err) reject(err);
        else resolve({ id: this.lastID });
      }
    );
  });
}

export async function saveConfig(input, operator = 'system', comment = '', { preserveVision = false } = {}) {
  const current = await getConfig();
  let value;
  if (preserveVision) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置数据无效');
    const visible = {};
    for (const section of ['robot', 'safety', 'comm']) {
      const submitted = input[section];
      if (submitted != null && (typeof submitted !== 'object' || Array.isArray(submitted))) {
        throw new Error(`${section} 配置格式无效`);
      }
      visible[section] = { ...current.data[section], ...submitted };
    }
    value = validateConfig(visible);
    value.vision = { ...current.data.vision };
  } else {
    value = validateConfig(input);
  }
  const version = current.version + 1;
  const ts = getBeijingTimestamp();

  const changes = await new Promise((resolve, reject) => {
    db.run(
      'UPDATE app_config SET data = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = 1' + (preserveVision ? ' AND version = ?' : ''),
      [JSON.stringify(value), version, ts, operator, ...(preserveVision ? [current.version] : [])],
      function (err) { if (err) reject(err); else resolve(this.changes); }
    );
  });
  if (preserveVision && changes !== 1) {
    cache = null;
    const error = new Error('配置已更新，请重新加载后再保存或回滚。');
    error.code = 'CONFIG_VERSION_CONFLICT';
    throw error;
  }
  await insertHistory(version, value, operator, comment || '配置更新', ts);

  cache = { data: value, version, updated_at: ts, updated_by: operator };
  cacheAt = Date.now();
  return cache;
}

export async function getHistory(limit = 20) {
  await init();
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT id, version, comment, operator, created_at FROM config_history ORDER BY id DESC LIMIT ?',
      [Math.max(1, Math.min(100, Number(limit) || 20))],
      (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      }
    );
  });
}

export async function rollbackConfig(version, operator = 'system', { preserveVision = false } = {}) {
  await init();
  const row = await new Promise((resolve, reject) => {
    db.get(
      'SELECT data FROM config_history WHERE version = ? ORDER BY id DESC LIMIT 1',
      [version],
      (err, r) => (err ? reject(err) : resolve(r))
    );
  });
  if (!row) throw new Error(`未找到版本 v${version}`);
  const data = JSON.parse(row.data);
  if (preserveVision) {
    return saveConfig(mergeWithDefaults(data), operator, `回滚可见配置到 v${version}（保留视觉默认值）`, { preserveVision });
  }
  return saveConfig(data, operator, `回滚到版本 v${version}`);
}

/** 机器人路由使用：取配置中的机器人 IP（失败时回退默认值） */
export async function getRobotIp() {
  try {
    const cfg = await getConfig();
    return cfg.data?.robot?.ip || DEFAULT_CONFIG.robot.ip;
  } catch {
    return DEFAULT_CONFIG.robot.ip;
  }
}

/** 视觉接口使用：取配置中的视觉默认值 */
export async function getVisionConfig() {
  try {
    const cfg = await getConfig();
    return { ...DEFAULT_CONFIG.vision, ...(cfg.data?.vision || {}) };
  } catch {
    return { ...DEFAULT_CONFIG.vision };
  }
}
