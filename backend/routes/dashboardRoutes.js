import express from 'express';
import { createDatabase } from '../db/database.js';
import * as taskModel from '../db/taskModel.js';
import * as zoneModel from '../db/zoneModel.js';
import { requireRole } from '../middleware/permissions.js';
import { logService } from '../services/logService.js';

const router = express.Router();
const tasksDb = createDatabase('tasks.db');
const logsDb = createDatabase('system_logs_v2.db');

const allAsync = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
});

/**
 * GET /api/dashboard/oee?days=7 - 生产看板与 OEE 统计（C7）
 */
router.get('/dashboard/oee', async (req, res) => {
  try {
    const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);

    const rows = await allAsync(
      tasksDb,
      `SELECT *
       FROM tasks
       WHERE created_at >= ?
       ORDER BY created_at DESC`,
      [cutoffIso]
    );

    let total = rows.length;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    let active = 0;
    const cycleSecs = [];
    const failureReasons = new Map();
    const dailyMap = new Map();

    // 初始化最近 N 天桶
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      dailyMap.set(key, { date: key, total: 0, completed: 0, failed: 0 });
    }

    for (const r of rows) {
      const dateKey = String(r.created_at || '').slice(0, 10);
      if (dailyMap.has(dateKey)) {
        const b = dailyMap.get(dateKey);
        b.total += 1;
        if (r.status === 'completed') b.completed += 1;
        else if (r.status === 'failed') b.failed += 1;
      }

      if (r.status === 'completed') {
        completed += 1;
        if (r.started_at && r.completed_at) {
          const sec = (new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()) / 1000;
          if (Number.isFinite(sec) && sec > 0 && sec < 86400) cycleSecs.push(sec);
        }
      } else if (r.status === 'failed') {
        failed += 1;
        const reason = String(r.error_message || r.error_msg || '未知异常').trim().slice(0, 48) || '未知异常';
        failureReasons.set(reason, (failureReasons.get(reason) || 0) + 1);
      } else if (r.status === 'cancelled') {
        cancelled += 1;
      } else if (['queued', 'pending', 'running', 'paused', 'pausing', 'cancelling'].includes(r.status)) {
        active += 1;
      }
    }

    const finished = completed + failed;
    const yieldRate = finished > 0 ? Number(((completed / finished) * 100).toFixed(1)) : 100;
    const availabilityRate = total > 0 ? Number((((total - cancelled) / total) * 100).toFixed(1)) : 100;
    const avgCycleSec = cycleSecs.length > 0
      ? Number((cycleSecs.reduce((a, b) => a + b, 0) / cycleSecs.length).toFixed(2))
      : 0;
    // 理想节拍基准 10s，综合 OEE = 可用率 × 质量良率 × 性能率（上限 100%）
    const performanceRate = avgCycleSec > 0 ? Math.min(100, Number(((10 / Math.max(10, avgCycleSec)) * 100).toFixed(1))) : 100;
    const oee = finished > 0
      ? Number(((availabilityRate / 100) * (yieldRate / 100) * (performanceRate / 100) * 100).toFixed(1))
      : 0;

    const topFailures = [...failureReasons.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([reason, count]) => ({ reason, count }));

    res.json({
      success: true,
      data: {
        days,
        summary: {
          total,
          completed,
          failed,
          cancelled,
          active,
          yieldRate,
          availabilityRate,
          performanceRate,
          oee,
          avgCycleSec
        },
        daily: [...dailyMap.values()],
        topFailures
      }
    });
  } catch (error) {
    console.error('[Dashboard] OEE 统计失败:', error);
    res.status(500).json({ success: false, message: '读取生产看板 OEE 数据失败' });
  }
});

/**
 * GET /api/dashboard/trace - 单件追溯聚合档案（C8：关联任务与算法溯源模型/操作员/耗时）
 */
router.get('/dashboard/trace', async (req, res) => {
  try {
    const keyword = String(req.query.keyword || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const limit = Math.min(300, Math.max(10, parseInt(String(req.query.limit || '100'), 10) || 100));

    const where = [];
    const params = [];
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const tasks = await allAsync(
      tasksDb,
      `SELECT *
       FROM tasks ${whereSql}
       ORDER BY id DESC LIMIT ?`,
      [...params, limit]
    );

    const runIds = [...new Set(tasks.map(t => t.plan_run_id).filter(Boolean))];
    const runMap = new Map();
    if (runIds.length > 0) {
      try {
        const placeholders = runIds.map(() => '?').join(',');
        const runs = await allAsync(
          logsDb,
          `SELECT id, model, status, operator, started_at, ended_at FROM algorithm_runs WHERE id IN (${placeholders})`,
          runIds
        );
        for (const r of runs) runMap.set(r.id, r);
      } catch {
        // algorithm_runs 表尚未初始化时忽略联查
      }
    }

    let items = tasks.map(t => {
      const run = t.plan_run_id ? runMap.get(t.plan_run_id) : null;
      let durationSec = null;
      if (t.started_at && t.completed_at) {
        const s = (new Date(t.completed_at).getTime() - new Date(t.started_at).getTime()) / 1000;
        if (Number.isFinite(s) && s >= 0) durationSec = Number(s.toFixed(2));
      }
      return {
        taskId: t.id,
        name: t.name,
        status: t.status,
        target: t.target || '—',
        objectRef: t.object_ref || null,
        planRunId: t.plan_run_id || null,
        flowId: t.flow_id || null,
        model: run?.model || '—',
        operator: t.operator || run?.operator || '系统',
        executionMode: t.execution_mode || t.mode || 'sim',
        sceneType: t.scene_type || 'simple',
        runMode: t.run_mode || 'single',
        loopCount: t.loop_count || 1,
        durationSec,
        errorMessage: t.error_message || t.error_msg || null,
        createdAt: t.created_at,
        completedAt: t.completed_at
      };
    });

    if (keyword) {
      items = items.filter(it =>
        String(it.taskId).includes(keyword)
        || (it.name || '').toLowerCase().includes(keyword)
        || (it.target || '').toLowerCase().includes(keyword)
        || (it.operator || '').toLowerCase().includes(keyword)
        || (it.model || '').toLowerCase().includes(keyword)
        || (it.planRunId || '').toLowerCase().includes(keyword)
      );
    }

    res.json({ success: true, data: items, total: items.length });
  } catch (error) {
    console.error('[Dashboard] 单件追溯查询失败:', error);
    res.status(500).json({ success: false, message: '查询单件追溯记录失败' });
  }
});

/**
 * POST /api/dashboard/batch-orders - 批量生产订单导入与排程（C5）
 */
router.post('/dashboard/batch-orders', requireRole('admin', 'engineer'), async (req, res) => {
  try {
    const rawOrders = Array.isArray(req.body?.orders) ? req.body.orders : [];
    if (rawOrders.length === 0 || rawOrders.length > 50) {
      return res.status(400).json({ success: false, message: '单次批量导入需包含 1–50 条有效订单' });
    }
    const operator = req.user?.username || 'admin';
    const created = [];

    for (let i = 0; i < rawOrders.length; i++) {
      const o = rawOrders[i] || {};
      const name = String(o.name || '').trim() || `批量订单 #${i + 1}`;
      const target = String(o.target || 'ZONE_A').trim() || 'ZONE_A';
      const priority = ['high', 'normal', 'low'].includes(o.priority) ? o.priority : 'normal';
      const sceneType = o.scene_type === 'complex' ? 'complex' : 'simple';
      const loopCount = Math.min(100, Math.max(1, Math.round(Number(o.loop_count) || 1)));
      const runMode = loopCount > 1 || o.run_mode === 'loop' ? 'loop' : 'single';
      const flowId = typeof o.flow_id === 'string' && o.flow_id.trim() ? o.flow_id.trim() : null;

      const task = await taskModel.createTask({
        name,
        type: 'grasp',
        target,
        priority,
        operator,
        execution_mode: 'sim',
        scene_type: sceneType,
        run_mode: runMode,
        loop_count: loopCount,
        flow_id: flowId,
        description: String(o.description || '批量订单排程导入').trim()
      });
      created.push(task);
    }

    await logService.writeSystem(
      'info',
      '生产',
      `批量导入 ${created.length} 条生产排程订单`,
      { count: created.length, ids: created.map(t => t.id) },
      operator
    ).catch(() => {});

    res.status(201).json({
      success: true,
      createdCount: created.length,
      tasks: created,
      message: `已成功导入 ${created.length} 条排程任务到任务队列`
    });
  } catch (error) {
    console.error('[Dashboard] 批量导入订单失败:', error);
    res.status(500).json({ success: false, message: error.message || '批量导入订单失败' });
  }
});

/**
 * 料框 / 区域库存管理（C9）
 */
router.get('/dashboard/zones', async (_req, res) => {
  try {
    const zones = await zoneModel.listZones();
    res.json({ success: true, data: zones });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || '读取区域料框失败' });
  }
});

router.post('/dashboard/zones', requireRole('admin', 'engineer'), async (req, res) => {
  try {
    const zone = await zoneModel.createZone(req.body || {});
    res.status(201).json({ success: true, data: zone, message: `已新增区域料框「${zone.name}」` });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || '新增区域料框失败' });
  }
});

router.patch('/dashboard/zones/:id', requireRole('admin', 'engineer'), async (req, res) => {
  try {
    const zone = await zoneModel.updateZone(req.params.id, req.body || {});
    res.json({ success: true, data: zone });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || '更新区域料框失败' });
  }
});

router.delete('/dashboard/zones/:id', requireRole('admin'), async (req, res) => {
  try {
    const result = await zoneModel.deleteZone(req.params.id);
    if (!result.deleted) return res.status(404).json({ success: false, message: '区域料框不存在' });
    res.json({ success: true, message: '已删除区域料框' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message || '删除区域料框失败' });
  }
});

export default router;
