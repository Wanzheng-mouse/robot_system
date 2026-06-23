/**
 * configModel.js — 系统参数持久化模型
 *
 * 职责：
 *   - SQLite app_config.db 唯一运行时配置源
 *   - 内存缓存，读操作走缓存避免频繁 IO
 *   - 类型校验 + 合法范围校验
 *   - 默认值 fallback（DB 中不存在时使用）
 *
 * 设计原则：
 *   - 不写 manifest.json（避免双数据源不一致）
 *   - 所有配置项有明确的默认值、类型、范围
 *   - 标定状态（calibrated）标记是否经过实际标定
 */

import sqlite3 from 'sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = path.resolve(__dirname, '../../app_config.db');

let db = null;

// ============================================================
// 默认配置值（当 DB 中不存在时返回）
// ============================================================

const DEFAULTS = {
  camera_intrinsics: {
    fx: 615.0,
    fy: 615.0,
    cx: 320.0,
    cy: 240.0,
    distortion_coeffs: [0, 0, 0, 0, 0]
  },
  depth_params: {
    depth_scale: 1000.0,
    min_depth: 100,
    max_depth: 5000
  },
  hand_eye: {
    T_base_cam: [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1]
    ],
    calibrated: false,
    reprojection_error: null,
    sample_count: 0,
    updated_at: null
  },
  tcp_offset: {
    dx: 0, dy: 0, dz: 0,
    rx: 0, ry: 0, rz: 0,
    calibrated: false,
    error: null
  },
  motion_params: {
    max_speed: 30,
    approach_distance: 50,
    retract_distance: 50,
    gripper_force: 50,
    safe_z_min: 30
  }
};

// ============================================================
// 内存缓存
// ============================================================

let cache = {};
let cacheReady = false;

// ============================================================
// 初始化
// ============================================================

export const init = () => {
  return new Promise((resolve) => {
    db = new (sqlite3.verbose()).Database(DB_PATH, (err) => {
      if (err) {
        console.error(' [Config] 数据库连接失败:', err.message);
        resolve();
        return;
      }

      db.serialize(() => {
        db.run(`CREATE TABLE IF NOT EXISTS system_params (
          key       TEXT PRIMARY KEY,
          value     TEXT NOT NULL DEFAULT '{}',
          updated_at INTEGER NOT NULL DEFAULT 0
        )`);

        // 写入默认值（INSERT OR IGNORE，不覆盖已有配置）
        for (const [key, value] of Object.entries(DEFAULTS)) {
          db.run(
            "INSERT OR IGNORE INTO system_params (key, value, updated_at) VALUES (?, ?, ?)",
            [key, JSON.stringify(value), 0]
          );
        }

        // 加载缓存
        db.all("SELECT key, value FROM system_params", [], (err, rows) => {
          if (err) {
            console.error(' [Config] 加载缓存失败:', err.message);
          } else if (rows) {
            cache = {};
            for (const row of rows) {
              try {
                cache[row.key] = JSON.parse(row.value);
              } catch {
                cache[row.key] = DEFAULTS[row.key] || {};
              }
            }
          }
          cacheReady = true;
          console.log(' [Config] 配置中心初始化完成');
          resolve();
        });
      });
    });
  });
};

// ============================================================
// 读取配置
// ============================================================

/**
 * 获取单个配置项
 * @param {string} key - 配置键名
 * @returns {object} 配置值（DB 不存在时返回默认值）
 */
export const getConfig = (key) => {
  if (!cacheReady) return DEFAULTS[key] || {};
  if (cache[key] !== undefined) return cache[key];
  return DEFAULTS[key] || {};
};

/**
 * 获取所有配置项
 * @returns {object} 所有配置的键值对
 */
export const getAllConfigs = () => {
  if (!cacheReady) return { ...DEFAULTS };
  const result = {};
  for (const [key, value] of Object.entries(cache)) {
    result[key] = value;
  }
  // 补充默认值中缓存未包含的键
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (!(key in result)) result[key] = value;
  }
  return result;
};

// ============================================================
// 写入配置
// ============================================================

/**
 * 保存单个配置项
 * @param {string} key - 配置键名
 * @param {object} value - 配置值
 * @returns {Promise<boolean>} 是否成功
 */
export const setConfig = (key, value) => {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('配置数据库未初始化'));

    const now = Math.floor(Date.now() / 1000);
    const jsonValue = JSON.stringify(value);

    db.run(
      "INSERT OR REPLACE INTO system_params (key, value, updated_at) VALUES (?, ?, ?)",
      [key, jsonValue, now],
      function (err) {
        if (err) return reject(err);
        // 更新缓存
        cache[key] = value;
        console.log(` [Config] 已保存: ${key}`);
        resolve(true);
      }
    );
  });
};

/**
 * 批量保存配置
 * @param {object} configs - { key: value } 映射
 * @returns {Promise<object>} 结果 { success: number, failed: number }
 */
export const setBatchConfig = (configs) => {
  const results = { success: 0, failed: 0 };
  const promises = Object.entries(configs).map(([key, value]) =>
    setConfig(key, value)
      .then(() => { results.success++; })
      .catch(() => { results.failed++; })
  );
  return Promise.all(promises).then(() => results);
};

// ============================================================
// 类型校验
// ============================================================

/**
 * 校验相机内参
 */
export const validateCameraIntrinsics = (config) => {
  const errors = [];
  if (typeof config.fx !== 'number' || config.fx <= 0) errors.push('fx 必须 > 0');
  if (typeof config.fy !== 'number' || config.fy <= 0) errors.push('fy 必须 > 0');
  if (typeof config.cx !== 'number' || config.cx < 0) errors.push('cx 必须 >= 0');
  if (typeof config.cy !== 'number' || config.cy < 0) errors.push('cy 必须 >= 0');
  if (!Array.isArray(config.distortion_coeffs) || config.distortion_coeffs.length !== 5) {
    errors.push('distortion_coeffs 必须是长度为 5 的数组');
  }
  return errors;
};

/**
 * 校验深度参数
 */
export const validateDepthParams = (config) => {
  const errors = [];
  if (typeof config.depth_scale !== 'number' || config.depth_scale <= 0) errors.push('depth_scale 必须 > 0');
  if (typeof config.min_depth !== 'number' || config.min_depth < 0) errors.push('min_depth 必须 >= 0');
  if (typeof config.max_depth !== 'number' || config.max_depth <= 0) errors.push('max_depth 必须 > 0');
  if (config.min_depth >= config.max_depth) errors.push('min_depth 必须 < max_depth');
  return errors;
};

/**
 * 校验手眼矩阵
 */
export const validateHandEye = (config) => {
  const errors = [];
  const mat = config.T_base_cam;
  if (!Array.isArray(mat) || mat.length !== 4) {
    errors.push('T_base_cam 必须是 4 行矩阵');
    return errors;
  }
  for (let i = 0; i < 4; i++) {
    if (!Array.isArray(mat[i]) || mat[i].length !== 4) {
      errors.push(`T_base_cam[${i}] 必须是 4 列`);
    }
  }
  return errors;
};

/**
 * 校验运动参数
 */
export const validateMotionParams = (config) => {
  const errors = [];
  if (typeof config.max_speed !== 'number' || config.max_speed <= 0 || config.max_speed > 100) {
    errors.push('max_speed 必须在 1-100 之间');
  }
  if (typeof config.approach_distance !== 'number' || config.approach_distance < 10 || config.approach_distance > 150) {
    errors.push('approach_distance 建议在 10-150mm 之间');
  }
  if (typeof config.retract_distance !== 'number' || config.retract_distance < 10 || config.retract_distance > 150) {
    errors.push('retract_distance 建议在 10-150mm 之间');
  }
  if (typeof config.safe_z_min !== 'number' || config.safe_z_min < 0) {
    errors.push('safe_z_min 必须 >= 0');
  }
  return errors;
};

/**
 * 校验 TCP 偏移
 */
export const validateTcpOffset = (config) => {
  const errors = [];
  const fields = ['dx', 'dy', 'dz', 'rx', 'ry', 'rz'];
  for (const field of fields) {
    if (typeof config[field] !== 'number') {
      errors.push(`${field} 必须是数字`);
    }
  }
  return errors;
};

/**
 * 校验所有配置项
 * @returns {{ valid: boolean, errors: string[] }}
 */
export const validateAllConfigs = (configs) => {
  const allErrors = [];

  if (configs.camera_intrinsics) {
    allErrors.push(...validateCameraIntrinsics(configs.camera_intrinsics));
  }
  if (configs.depth_params) {
    allErrors.push(...validateDepthParams(configs.depth_params));
  }
  if (configs.hand_eye) {
    allErrors.push(...validateHandEye(configs.hand_eye));
  }
  if (configs.motion_params) {
    allErrors.push(...validateMotionParams(configs.motion_params));
  }
  if (configs.tcp_offset) {
    allErrors.push(...validateTcpOffset(configs.tcp_offset));
  }

  return { valid: allErrors.length === 0, errors: allErrors };
};

// ============================================================
// 导出
// ============================================================

export default db;
