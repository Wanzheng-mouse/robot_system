import express from 'express';
import * as configModel from '../db/configModel.js';
import * as logModel from '../db/logModel.js';
import { requireAdminRole } from '../middleware/permissions.js';

const router = express.Router();

function writeAudit(req, action, message, eventData) {
  logModel.write({
    event_type: 'system',
    level: 'info',
    category: '配置审计',
    message,
    operator: req.user?.username || 'system',
    event_data: {
      action,
      ...eventData
    }
  }).catch((err) => console.warn('[ConfigAudit] 写入审计日志失败:', err.message));
}

/**
 * GET /api/config — 当前配置 + 版本信息 + 字段 schema
 */
router.get('/config', async (req, res) => {
  try {
    const cfg = await configModel.getConfig();
    res.json({
      success: true,
      data: cfg.data,
      version: cfg.version,
      updated_at: cfg.updated_at,
      updated_by: cfg.updated_by,
      schema: configModel.CONFIG_SCHEMA,
      defaults: configModel.DEFAULT_CONFIG
    });
  } catch (err) {
    console.error('[Config] 读取失败:', err);
    res.status(500).json({ success: false, message: err.message || '读取配置失败' });
  }
});

/**
 * PUT /api/config — 完整配置兼容接口（仅管理员）
 * PUT /api/config/visible — 页面配置，服务端保留当前视觉默认值
 */
const updateConfig = (preserveVision = false) => async (req, res) => {
  try {
    const input = req.body?.data || req.body || {};
    const comment = typeof req.body?.comment === 'string' && req.body.comment.trim()
      ? req.body.comment : preserveVision ? '更新可见配置（保留视觉默认值）' : '';

    const before = await configModel.getConfig();
    const saved = await configModel.saveConfig(input, req.user.username, comment, { preserveVision });

    // 机器人 IP 变更时重启；否则实时下发安全参数（软限位/工作空间/断连与碰撞策略）
    if (before.data?.robot?.ip !== saved.data?.robot?.ip) {
      import('../services/robotService.js')
        .then(({ robotService }) => robotService.restart())
        .catch((err) => console.warn('[Config] 重启机器人服务失败:', err.message));
    } else {
      import('../services/robotService.js')
        .then(({ robotService }) => robotService.applySafetyConfig())
        .catch((err) => console.warn('[Config] 应用安全配置失败:', err.message));
    }

    writeAudit(req, 'config_update', `系统配置更新至 v${saved.version}`, {
      version: saved.version,
      comment,
      scope: preserveVision ? 'visible' : 'all',
      before: before.data,
      after: saved.data
    });

    res.json({
      success: true,
      data: saved.data,
      version: saved.version,
      updated_at: saved.updated_at,
      updated_by: saved.updated_by
    });
  } catch (err) {
    console.error('[Config] 保存失败:', err);
    res.status(err.code === 'CONFIG_VERSION_CONFLICT' ? 409 : 400).json({
      success: false,
      message: err.message || '保存配置失败',
      errors: err.errors || []
    });
  }
};
router.put('/config', requireAdminRole, updateConfig());
router.put('/config/visible', requireAdminRole, updateConfig(true));

/**
 * GET /api/config/history — 版本历史（仅管理员）
 */
router.get('/config/history', requireAdminRole, async (req, res) => {
  try {
    const rows = await configModel.getHistory(req.query.limit);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取配置历史失败' });
  }
});

/**
 * POST /api/config/rollback — 回滚完整配置（仅管理员）
 * POST /api/config/visible/rollback — 回滚页面配置，保留当前视觉默认值
 */
const rollbackConfig = (preserveVision = false) => async (req, res) => {
  try {
    const version = Number(req.body?.version);
    if (!Number.isFinite(version)) {
      return res.status(400).json({ success: false, message: '缺少有效的版本号' });
    }

    const before = await configModel.getConfig();
    const saved = await configModel.rollbackConfig(version, req.user.username, { preserveVision });

    if (before.data?.robot?.ip !== saved.data?.robot?.ip) {
      import('../services/robotService.js')
        .then(({ robotService }) => robotService.restart())
        .catch((err) => console.warn('[Config] 重启机器人服务失败:', err.message));
    } else {
      import('../services/robotService.js')
        .then(({ robotService }) => robotService.applySafetyConfig())
        .catch((err) => console.warn('[Config] 应用安全配置失败:', err.message));
    }

    writeAudit(req, 'config_rollback', `系统配置回滚到 v${version}（新版本 v${saved.version}）`, {
      targetVersion: version,
      newVersion: saved.version,
      scope: preserveVision ? 'visible' : 'all',
      before: before.data,
      after: saved.data
    });

    res.json({
      success: true,
      data: saved.data,
      version: saved.version,
      updated_at: saved.updated_at,
      updated_by: saved.updated_by
    });
  } catch (err) {
    console.error('[Config] 回滚失败:', err);
    res.status(err.code === 'CONFIG_VERSION_CONFLICT' ? 409 : 400).json({ success: false, message: err.message || '回滚失败' });
  }
};
router.post('/config/rollback', requireAdminRole, rollbackConfig());
router.post('/config/visible/rollback', requireAdminRole, rollbackConfig(true));

export default router;
