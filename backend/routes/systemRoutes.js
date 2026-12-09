import express from 'express';
import si from 'systeminformation';

import { requireRole } from '../middleware/permissions.js';
import { runSelfCheck, getStatusSummary } from '../services/systemCheckService.js';
import { logService } from '../services/logService.js';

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

export default router;
