/**
 * configRoutes.js — 系统参数配置 CRUD API
 *
 * 路由：
 *   GET  /api/config              — 获取所有配置
 *   GET  /api/config/:key         — 获取单个配置项
 *   PUT  /api/config/:key         — 保存单个配置项（需认证）
 *   PUT  /api/config/batch        — 批量保存配置（需管理员）
 *
 * 校验：
 *   - 每个 key 有对应的 validator
 *   - 返回详细的校验错误信息
 */

import express from 'express';
import * as configModel from '../db/configModel.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

// ============================================================
// 配置项校验器映射
// ============================================================

const validators = {
  camera_intrinsics: configModel.validateCameraIntrinsics,
  depth_params: configModel.validateDepthParams,
  hand_eye: configModel.validateHandEye,
  tcp_offset: configModel.validateTcpOffset,
  motion_params: configModel.validateMotionParams
};

// ============================================================
// GET /api/config — 获取所有配置
// ============================================================

router.get('/config', requireAuth, (req, res) => {
  try {
    const configs = configModel.getAllConfigs();
    res.json({
      success: true,
      data: configs
    });
  } catch (err) {
    console.error(' [Config] 获取所有配置失败:', err.message);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

// ============================================================
// GET /api/config/:key — 获取单个配置
// ============================================================

router.get('/config/:key', requireAuth, (req, res) => {
  const { key } = req.params;
  const value = configModel.getConfig(key);

  if (value === null || value === undefined) {
    return res.status(404).json({
      success: false,
      code: 'CONFIG_NOT_FOUND',
      message: `配置项 "${key}" 不存在`
    });
  }

  res.json({
    success: true,
    data: { key, value }
  });
});

// ============================================================
// PUT /api/config/:key — 保存单个配置
// ============================================================

router.put('/config/:key', requireAuth, async (req, res) => {
  const { key } = req.params;
  const newValue = req.body.value;

  if (newValue === undefined || newValue === null) {
    return res.status(400).json({
      success: false,
      code: 'MISSING_VALUE',
      message: '请提供配置值'
    });
  }

  // 1) 校验
  const validator = validators[key];
  if (validator) {
    const errors = validator(newValue);
    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: '配置校验失败',
        errors
      });
    }
  }

  try {
    await configModel.setConfig(key, newValue);
    res.json({
      success: true,
      message: `配置 "${key}" 已保存`
    });
  } catch (err) {
    console.error(' [Config] 保存配置失败:', err.message);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

// ============================================================
// PUT /api/config/batch — 批量保存配置
// ============================================================

router.put('/config/batch', requireAuth, requireAdmin, async (req, res) => {
  const configs = req.body.configs;

  if (!configs || typeof configs !== 'object') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_BODY',
      message: '请提供 configs 对象'
    });
  }

  // 批量校验
  const allErrors = [];
  for (const [key, value] of Object.entries(configs)) {
    const validator = validators[key];
    if (validator) {
      const errors = validator(value);
      if (errors.length > 0) {
        allErrors.push({ key, errors });
      }
    }
  }

  if (allErrors.length > 0) {
    return res.status(400).json({
      success: false,
      code: 'BATCH_VALIDATION_ERROR',
      message: '批量校验失败',
      errors: allErrors
    });
  }

  // 批量保存
  try {
    for (const [key, value] of Object.entries(configs)) {
      await configModel.setConfig(key, value);
    }
    res.json({
      success: true,
      message: `已保存 ${Object.keys(configs).length} 项配置`
    });
  } catch (err) {
    console.error(' [Config] 批量保存失败:', err.message);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

export default router;
