
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import * as taskModel from '../db/taskModel.js';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireRole } from '../middleware/permissions.js';
import { robotService } from '../services/robotService.js';
import { bindPlanRef, PlanRefError, summarizePlanRef } from '../services/planRefService.js';
import { algorithmRuns } from './algorithmRunRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
const UNCONFIRMED_TASK_CODES = new Set([
  'ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED', 'TASK_UNKNOWN_CONFIRMED_SUCCEEDED'
]);
const hasUnconfirmedCommand = task => Boolean(
  task?.unconfirmed_command_id || UNCONFIRMED_TASK_CODES.has(task?.error_code)
);
const queueBlocked = async task => hasUnconfirmedCommand(task) || await taskModel.hasUnconfirmedCommands();

/**
 * 初始化任务表
 */
taskModel.init();

/**
 * GET /api/tasks — 分页获取任务列表
 */
router.get('/tasks', async (req, res) => {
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
router.get('/tasks/stats', async (req, res) => {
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
router.get('/tasks/:id', async (req, res) => {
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
router.post('/tasks', requireRole('admin'), async (req, res) => {
  try {
    const { name, type, target, priority, description, operator, payload, max_retries, timeout_sec } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: '任务名称不能为空' });
    }

    const taskPayload = payload || {};
    // 执行 API 不接受客户端自行提交的轨迹来替换已验证引用；轨迹只能来自计划验证 run。
    if (taskPayload.trajectory !== undefined || taskPayload.trajectoryOverride !== undefined
      || taskPayload.validatedTrajectory !== undefined) {
      return res.status(400).json({
        success: false, code: 'TASK_TRAJECTORY_NOT_ACCEPTED',
        error: '不接受客户端直接提交轨迹，请使用已验证计划引用（planRef）'
      });
    }

    let planRefColumns = {};
    let storedPayload = taskPayload;
    if (taskPayload.planRef) {
      if (taskPayload.executionMode !== 'sim') {
        return res.status(400).json({
          success: false, code: 'TASK_PLAN_REF_MODE_INVALID',
          error: '计划引用任务只允许在仿真模式执行（真机执行保持关闭）'
        });
      }
      let snapshot;
      try {
        snapshot = await bindPlanRef({ algorithmRuns, planRef: taskPayload.planRef });
      } catch (error) {
        if (error instanceof PlanRefError) {
          return res.status(422).json({
            success: false, code: error.code, error: error.message, message: error.message
          });
        }
        throw error;
      }
      storedPayload = { ...taskPayload, planRef: summarizePlanRef(snapshot) };
      planRefColumns = {
        plan_ref_json: JSON.stringify(snapshot),
        plan_run_id: snapshot.runId,
        object_ref: snapshot.objectRef
      };
    }

    const result = await taskModel.createTask({
      name,
      type: type || 'grasp',
      target: target || 'Zone-A',
      priority: priority || 'normal',
      description: description || '',
      operator: operator || req.body.operator || '未知',
      payload: storedPayload,
      max_retries,
      timeout_sec,
      ...planRefColumns
    });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `创建任务: ${name} (类型: ${type || 'grasp'}, 目标: ${target || 'Zone-A'})`,
      operator: operator || req.body.operator || '未知'
    });

    res.json({
      success: true,
      id: result.id,
      ...(planRefColumns.plan_run_id ? { planRunId: planRefColumns.plan_run_id, objectRef: planRefColumns.object_ref } : {})
    });
  } catch (error) {
    console.error('创建任务失败:', error);
    res.status(500).json({ success: false, error: '创建任务失败' });
  }
});

/**
 * PUT /api/tasks/:id/start — 启动任务
 */
router.put('/tasks/:id/start', async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) {
      return res.status(404).json({ success: false, error: '任务不存在' });
    }
    if (await queueBlocked(task)) {
      return res.status(409).json({ success: false, error: '设备实际状态未确认，禁止入队；请先确认未确认命令' });
    }
    if (task.status === 'running' || task.status === 'queued') {
      return res.status(400).json({ success: false, error: '任务已在运行或排队中' });
    }

    await taskModel.updateTaskFields(task.id, {
      status: 'queued',
      progress: 0,
      error_msg: '',
      error_code: '',
      paused: 0,
      cancel_requested: 0,
      resume_pending: task.status === 'interrupted' ? 1 : 0,
      worker_id: ''
    });
    await taskModel.addEvent(task.id, 'status', { status: 'queued' });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `任务入队: ${task.name} (ID: ${req.params.id})`,
      operator: req.body.operator || req.user?.username || '未知'
    });

    res.json({ success: true, status: 'queued' });
  } catch (error) {
    console.error('启动任务失败:', error);
    res.status(500).json({ success: false, error: '启动任务失败' });
  }
});

/** POST /api/tasks/:id/pause — 暂停（步骤边界生效） */
router.post('/tasks/:id/pause', async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
    if (['completed', 'failed', 'cancelled'].includes(task.status)) {
      return res.status(400).json({ success: false, error: '任务已结束，无法暂停' });
    }
    if (task.status === 'queued' || task.status === 'pending') {
      await taskModel.updateTaskFields(task.id, { status: 'paused', paused: 1 });
    } else {
      await taskModel.updateTaskFields(task.id, { paused: 1 });
    }
    await taskModel.addEvent(task.id, 'status', { status: 'pausing' });
    res.json({ success: true, status: 'pausing' });
  } catch (error) {
    res.status(500).json({ success: false, error: '暂停任务失败' });
  }
});

/** POST /api/tasks/:id/resume — 从暂停/中断处继续 */
router.post('/tasks/:id/resume', async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
    if (await queueBlocked(task)) {
      return res.status(409).json({ success: false, error: '设备实际状态未确认，请先确认未确认命令，禁止续跑' });
    }
    if (!['paused', 'pausing', 'interrupted'].includes(task.status) && !task.paused) {
      return res.status(400).json({ success: false, error: '任务当前状态无法继续' });
    }
    await taskModel.updateTaskFields(task.id, {
      status: 'queued',
      paused: 0,
      resume_pending: 1,
      error_msg: '',
      error_code: ''
    });
    await taskModel.addEvent(task.id, 'status', { status: 'queued', reason: 'resume' });
    res.json({ success: true, status: 'queued' });
  } catch (error) {
    res.status(500).json({ success: false, error: '继续任务失败' });
  }
});

/** POST /api/tasks/:id/cancel — 取消（运行中会中止当前机器人命令） */
router.post('/tasks/:id/cancel', async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
    if (['completed', 'failed', 'cancelled'].includes(task.status)) {
      return res.json({ success: true, status: task.status });
    }

    if (task.status === 'queued' || task.status === 'pending' || task.status === 'paused') {
      await taskModel.updateTaskFields(task.id, {
        status: 'cancelled',
        cancel_requested: 1,
        error_code: 'TASK_CANCELLED',
        error_msg: '任务已取消',
        completed_at: new Date().toISOString().replace('T', ' ').split('.')[0]
      });
    } else {
      await taskModel.updateTaskFields(task.id, { cancel_requested: 1 });
      robotService.cancelCurrent().catch(() => {});
    }
    await taskModel.addEvent(task.id, 'status', { status: 'cancelling' });
    res.json({ success: true, status: 'cancelling' });
  } catch (error) {
    res.status(500).json({ success: false, error: '取消任务失败' });
  }
});

/** POST /api/tasks/:id/retry — 失败/中断/取消后重新入队 */
router.post('/tasks/:id/retry', async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
    if (await queueBlocked(task)) {
      return res.status(409).json({ success: false, error: '设备实际状态未确认，请先确认未确认命令，禁止重试' });
    }
    if (!['failed', 'interrupted', 'cancelled'].includes(task.status)) {
      return res.status(400).json({ success: false, error: '只有失败/中断/取消的任务可以重试' });
    }
    await taskModel.resetTaskForRetry(task.id);
    await taskModel.addEvent(task.id, 'status', { status: 'queued', reason: 'retry' });
    res.json({ success: true, status: 'queued' });
  } catch (error) {
    res.status(500).json({ success: false, error: '重试任务失败' });
  }
});

/** POST /api/tasks/:id/confirm-unknown — 人工确认未确认命令后的安全处置 */
router.post('/tasks/:id/confirm-unknown', requireRole('admin', 'engineer'), async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: '任务不存在' });
    if (!hasUnconfirmedCommand(task)) {
      return res.status(400).json({ success: false, error: '任务没有未确认命令' });
    }
    const decision = String(req.body?.decision || '');
    if (!['succeeded', 'failed'].includes(decision)) {
      return res.status(400).json({ success: false, error: '确认结果必须为 succeeded 或 failed' });
    }
    const code = decision === 'succeeded'
      ? 'TASK_UNKNOWN_CONFIRMED_SUCCEEDED' : 'TASK_UNKNOWN_CONFIRMED_FAILED';
    const message = decision === 'succeeded'
      ? '设备已确认动作执行，禁止重试以免重复动作；如需继续请人工制定新任务'
      : '设备已确认动作未执行；经人工检查后可重新下发任务';
    await taskModel.updateTaskFields(task.id, {
      status: 'failed',
      error_code: code,
      error_msg: message,
      unconfirmed_command_id: '',
      completed_at: new Date().toISOString().replace('T', ' ').split('.')[0]
    });
    await taskModel.addEvent(task.id, 'status', { status: 'failed', reason: 'unknown_confirmed', decision, code });
    if (task.unconfirmed_command_id) robotService.confirmCommand(task.unconfirmed_command_id, decision);
    // 只有持久化状态里已无未知命令，且进程内状态也确认安全时才解冻。
    if (!await taskModel.hasUnconfirmedCommands()) robotService.unfreezeIfSafe();
    res.json({ success: true, status: 'failed', decision, code, retryAllowed: decision === 'failed' });
  } catch (error) {
    res.status(500).json({ success: false, error: '确认未确认命令失败' });
  }
});

/** GET /api/tasks/:id/events — 任务事件时间线增量 */
router.get('/tasks/:id/events', async (req, res) => {
  try {
    const events = await taskModel.getEvents(req.params.id, req.query.after, req.query.limit);
    res.json({ success: true, data: events });
  } catch (error) {
    res.status(500).json({ success: false, error: '读取任务事件失败' });
  }
});

/**
 * PUT /api/tasks/:id/progress — 更新任务进度
 */
router.put('/tasks/:id/progress', async (req, res) => {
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
router.put('/tasks/:id/complete', async (req, res) => {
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
router.put('/tasks/:id/fail', async (req, res) => {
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
router.delete('/tasks/:id', requireRole('admin'), async (req, res) => {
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
