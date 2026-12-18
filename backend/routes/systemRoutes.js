import express from 'express';
import si from 'systeminformation';

import { requireRole } from '../middleware/permissions.js';
import { runSelfCheck, getStatusSummary } from '../services/systemCheckService.js';
import { logService } from '../services/logService.js';
import { scanCacheUsage, updateCachePolicy, runCacheCleanup } from '../services/cacheLifecycleService.js';
import { getActiveAnnotationBatches } from './trainingRoutes.js';

const router = express.Router();

router.get('/system/metrics', async (req, res) => {
  try {
    const [cpu, mem, graphics, tempInfo] = await Promise.all([
      si.currentLoad(),
      si.mem(),
      si.graphics(),
      si.cpuTemperature()
    ]);

    // 不伪造指标：驱动不提供 GPU 利用率/温度时返回 0，由前端标记为未知
    let gpuLoad = 0;
    if (graphics.controllers.length > 0) {
      const controller = graphics.controllers[0];
      gpuLoad = Number(controller.utilizationGpu) || 0;
    }

    res.json({
      cpu: Math.round(cpu.currentLoad),
      memory: Math.round((mem.active / mem.total) * 100),
      gpu: Math.min(100, Math.round(gpuLoad)),
      temp: Math.round(tempInfo.main || 0),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching system metrics:', error);
    res.status(500).json({ error: 'Failed to fetch metrics' });
  }
});

/** 顶部状态栏摘要：后端 / 机械臂 / 相机 / 最近 24h 告警 */
router.get('/system/status', async (req, res) => {
  try {
    const data = await getStatusSummary();
    res.json({ success: true, data });
  } catch (error) {
    console.error('[SystemRoutes] 状态摘要失败:', error);
    res.status(500).json({ success: false, message: '状态摘要失败' });
  }
});

/** F3：系统自检（deep=1 时额外枚举相机） */
router.get('/system/self-check', requireRole('admin', 'engineer'), async (req, res) => {
  const deep = String(req.query.deep || '') === '1' || req.query.deep === 'true';
  try {
    const data = await runSelfCheck({ deep });
    await logService.writeSystem(
      data.overall === 'error' ? 'warn' : 'info',
      '系统',
      `系统自检完成：${data.overall.toUpperCase()}${deep ? '（深度）' : '（浅检）'}`,
      {
        overall: data.overall,
        deep,
        items: data.items.map((entry) => ({ key: entry.key, status: entry.status, detail: entry.detail }))
      },
      'system'
    ).catch(() => {});
    res.json({ success: true, data });
  } catch (error) {
    console.error('[SystemRoutes] 系统自检失败:', error);
    res.status(500).json({ success: false, message: error.message || '系统自检失败' });
  }
});

/** 缓存生命周期：查询当前各类缓存空间占用、过期统计与保留策略 */
router.get('/system/cache', requireRole('admin', 'engineer'), (_req, res) => {
  try {
    const data = scanCacheUsage(getActiveAnnotationBatches());
    res.json({ success: true, data });
  } catch (error) {
    console.error('[SystemRoutes] 扫描缓存失败:', error);
    res.status(500).json({ success: false, message: error.message || '扫描缓存失败' });
  }
});

/** 缓存生命周期：更新分级保留天数、自动清理开关与产物上限（仅管理员） */
router.put('/system/cache/policy', requireRole('admin'), async (req, res) => {
  try {
    const policy = updateCachePolicy(req.body || {});
    await logService.writeSystem(
      'info',
      '系统',
      `已更新缓存保留策略（调试图 ${policy.debugCacheDays} 天 / 断点 ${policy.vlmResumeCacheDays} 天 / 溯源图 ${policy.artifactRetentionDays} 天 / 临时 ${policy.tmpRetentionDays} 天）`,
      policy,
      req.user?.username || 'system'
    ).catch(() => {});
    res.json({ success: true, data: scanCacheUsage(getActiveAnnotationBatches()) });
  } catch (error) {
    console.error('[SystemRoutes] 更新缓存策略失败:', error);
    res.status(500).json({ success: false, message: error.message || '更新缓存策略失败' });
  }
});

/** 缓存生命周期：立即清理过期缓存（或指定类别） */
router.post('/system/cache/cleanup', requireRole('admin', 'engineer'), async (req, res) => {
  try {
    const categories = Array.isArray(req.body?.categories) ? req.body.categories : null;
    const includeNonExpired = Boolean(req.body?.includeNonExpired);
    const result = runCacheCleanup({
      activeBatches: getActiveAnnotationBatches(),
      categories,
      includeNonExpired
    });
    await logService.writeSystem(
      'info',
      '系统',
      `手动清理缓存完成：删除 ${result.deletedFiles} 个文件，释放 ${(result.freedBytes / (1024 * 1024)).toFixed(2)} MB`,
      result,
      req.user?.username || 'system'
    ).catch(() => {});
    res.json({
      success: true,
      result,
      data: scanCacheUsage(getActiveAnnotationBatches())
    });
  } catch (error) {
    console.error('[SystemRoutes] 清理缓存失败:', error);
    res.status(500).json({ success: false, message: error.message || '清理缓存失败' });
  }
});

export default router;
