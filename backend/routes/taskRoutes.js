
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import * as taskModel from '../db/taskModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

/**
 * 初始化任务表
 */
taskModel.init();

/**
 * GET /api/tasks — 分页获取任务列表
 */
router.get('/tasks', requireAuth, async (req, res) => {
  try {
    const { page = 1, pageSize = 20, status = '', keyword = '' } = req.query;
    const result = await taskModel.getTasks({
      page: parseInt(page),
      pageSize: parseInt(pageSize),
      status,
      keyword
    });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('获取任务列表失败:', error);
    res.status(500).json({ success: false, error: '获取任务列表失败' });
  }
});

/**
 * GET /api/tasks/stats — 任务统计数据
 */
router.get('/tasks/stats', requireAuth, async (req, res) => {
  try {
    const stats = await taskModel.getTaskStats();
    res.json({ success: true, data: stats });
  } catch (error) {
    console.error('获取任务统计失败:', error);
    res.status(500).json({ success: false, error: '获取任务统计失败' });
  }
});

/**
 * GET /api/tasks/:id — 获取任务详情
 */
router.get('/tasks/:id', requireAuth, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }
    res.json({ success: true, data: task });
  } catch (error) {
    console.error('获取任务详情失败:', error);
    res.status(500).json({ success: false, error: '获取任务详情失败' });
  }
});

/**
 * POST /api/tasks — 创建新任务
 */
router.post('/tasks', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, type, target, priority, description, operator } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: '任务名称不能为空' });
    }

    const result = await taskModel.createTask({
      name,
      type: type || 'grasp',
      target: target || 'Zone-A',
      priority: priority || 'normal',
      description: description || '',
      operator: operator || req.body.operator || '未知'
    });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `创建任务: ${name} (类型: ${type || 'grasp'}, 目标: ${target || 'Zone-A'})`,
      operator: operator || req.body.operator || '未知'
    });

    res.json({ success: true, id: result.id });
  } catch (error) {
    console.error('创建任务失败:', error);
    res.status(500).json({ success: false, error: '创建任务失败' });
  }
});

/**
 * PUT /api/tasks/:id/start — 启动任务
 */
router.put('/tasks/:id/start', requireAuth, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }
    if (task.status === 'running') {
      return res.status(400).json({ success: false, error: '任务已在运行中' });
    }

    await taskModel.updateTaskStatus(req.params.id, { status: 'running', progress: 0 });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `启动任务: ${task.name} (ID: ${req.params.id})`,
      operator: req.body.operator || '未知'
    });

    res.json({ success: true });
  } catch (error) {
    console.error('启动任务失败:', error);
    res.status(500).json({ success: false, error: '启动任务失败' });
  }
});

/**
 * PUT /api/tasks/:id/progress — 更新任务进度
 */
router.put('/tasks/:id/progress', requireAuth, async (req, res) => {
  try {
    const { progress, status } = req.body;
    await taskModel.updateTaskStatus(req.params.id, { progress, status });
    res.json({ success: true });
  } catch (error) {
    console.error('更新任务进度失败:', error);
    res.status(500).json({ success: false, error: '更新任务进度失败' });
  }
});

/**
 * PUT /api/tasks/:id/complete — 完成任务
 */
router.put('/tasks/:id/complete', requireAuth, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    await taskModel.updateTaskStatus(req.params.id, {
      status: 'completed',
      progress: 100
    });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'success',
      message: `完成任务: ${task.name} (ID: ${req.params.id})`,
      operator: req.body.operator || '未知'
    });

    res.json({ success: true });
  } catch (error) {
    console.error('完成任务失败:', error);
    res.status(500).json({ success: false, error: '完成任务失败' });
  }
});

/**
 * PUT /api/tasks/:id/fail — 标记任务失败
 */
router.put('/tasks/:id/fail', requireAuth, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    await taskModel.updateTaskStatus(req.params.id, {
      status: 'failed',
      error_msg: req.body.error_msg || '未知错误'
    });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'error',
      message: `任务失败: ${task.name} (ID: ${req.params.id}) — ${req.body.error_msg || '未知错误'}`,
      operator: req.body.operator || '未知'
    });

    res.json({ success: true });
  } catch (error) {
    console.error('标记任务失败失败:', error);
    res.status(500).json({ success: false, error: '操作失败' });
  }
});

/**
 * DELETE /api/tasks/:id — 删除任务
 */
router.delete('/tasks/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }

    const result = await taskModel.deleteTask(req.params.id);

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'warn',
      message: `删除任务: ${task.name} (ID: ${req.params.id})`,
      operator: req.body.operator || '未知'
    });

    res.json({ success: true, ...result });
  } catch (error) {
    console.error('删除任务失败:', error);
    res.status(500).json({ success: false, error: '删除任务失败' });
  }
});

export default router;
