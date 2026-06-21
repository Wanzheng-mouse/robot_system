import express from 'express';
import { fileURLToPath } from 'url';
import path from 'path';
import * as taskModel from '../db/taskModel.js';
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
 * 统一响应包装
 */
const ok = (res, data = {}) => res.json({ success: true, ...data });
const fail = (res, status, code, message, extra = {}) =>
  res.status(status).json({ success: false, code, message, ...extra });

/**
 * 从 session 取操作员（不可信任 req.body.operator）
 */
const getOperator = (req) => (req.user && req.user.username) || 'unknown';

// ============================================================================
// 任务基础接口
// ============================================================================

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
    ok(res, result);
  } catch (error) {
    console.error('获取任务列表失败:', error);
    fail(res, 500, 'INTERNAL', '获取任务列表失败');
  }
});

/**
 * GET /api/tasks/stats — 任务统计数据
 */
router.get('/tasks/stats', requireAuth, async (req, res) => {
  try {
    const stats = await taskModel.getTaskStats();
    ok(res, { data: stats });
  } catch (error) {
    console.error('获取任务统计失败:', error);
    fail(res, 500, 'INTERNAL', '获取任务统计失败');
  }
});

/**
 * GET /api/tasks/:id — 获取任务详情（含步骤）
 */
router.get('/tasks/:id', requireAuth, async (req, res) => {
  try {
    const task = await taskModel.getTaskById(req.params.id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');
    ok(res, { data: task });
  } catch (error) {
    console.error('获取任务详情失败:', error);
    fail(res, 500, 'INTERNAL', '获取任务详情失败');
  }
});

/**
 * POST /api/tasks — 创建新任务
 */
router.post('/tasks', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, type, target, priority, description } = req.body;
    if (!name || !name.trim()) {
      return fail(res, 400, 'INVALID', '任务名称不能为空');
    }

    const operator = getOperator(req);
    const result = await taskModel.createTask({
      name: name.trim(),
      type: type || 'grasp',
      target: target || 'Zone-A',
      priority: priority || 'normal',
      description: description || '',
      operator
    });

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `创建任务: ${name} (类型: ${type || 'grasp'}, 目标: ${target || 'Zone-A'})`,
      operator,
      event_data: { task_id: result.id, action: 'create' }
    });

    // 返回完整对象，客户端无需再次 GET
    const task = await taskModel.getTaskById(result.id);
    ok(res, { id: result.id, data: task });
  } catch (error) {
    console.error('创建任务失败:', error);
    fail(res, 500, 'INTERNAL', '创建任务失败');
  }
});

// ============================================================================
// 任务状态变更接口（带状态机校验）
// ============================================================================

/**
 * PUT /api/tasks/:id/start — 启动任务（带互斥检查）
 */
router.put('/tasks/:id/start', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.startTask(id);

    if (!result.ok) {
      if (result.reason === 'BUSY') {
        return fail(res, 409, 'TASK_BUSY',
          `当前已有任务正在执行: ${result.currentTaskName} (ID=${result.currentTaskId})，请等待完成后再启动新任务`,
          { currentTaskId: result.currentTaskId, currentTaskName: result.currentTaskName });
      }
      if (result.reason === 'INVALID') {
        return fail(res, 409, 'INVALID_TRANSITION', `任务状态无法从当前状态启动`);
      }
      if (result.reason === 'NOT_FOUND') {
        return fail(res, 404, 'NOT_FOUND', '任务不存在');
      }
      return fail(res, 500, 'INTERNAL', '启动任务失败');
    }

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `启动任务: ${task.name} (ID: ${id})`,
      operator,
      event_data: { task_id: id, action: 'start' }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('启动任务失败:', error);
    fail(res, 500, 'INTERNAL', '启动任务失败');
  }
});

/**
 * PUT /api/tasks/:id/pause — 暂停任务（running → paused）
 */
router.put('/tasks/:id/pause', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.pauseTask(id);
    if (result.invalid) {
      return fail(res, 409, 'INVALID_TRANSITION',
        `无法从 ${result.from} 暂停到 ${result.to}`,
        { from: result.from, to: result.to });
    }
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在或状态未变更');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'pause',
      level: 'info',
      message: `暂停任务: ${task.name} (ID: ${id})`,
      operator,
      event_data: { task_id: id, action: 'pause' }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('暂停任务失败:', error);
    fail(res, 500, 'INTERNAL', '暂停任务失败');
  }
});

/**
 * PUT /api/tasks/:id/resume — 恢复任务（paused → running）
 */
router.put('/tasks/:id/resume', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.resumeTask(id);
    if (result.invalid) {
      return fail(res, 409, 'INVALID_TRANSITION',
        `无法从 ${result.from} 恢复到 ${result.to}`,
        { from: result.from, to: result.to });
    }
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在或状态未变更');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'resume',
      level: 'info',
      message: `恢复任务: ${task.name} (ID: ${id})`,
      operator,
      event_data: { task_id: id, action: 'resume' }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('恢复任务失败:', error);
    fail(res, 500, 'INTERNAL', '恢复任务失败');
  }
});

/**
 * PUT /api/tasks/:id/cancel — 取消任务（pending/running/paused → cancelled）
 */
router.put('/tasks/:id/cancel', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.cancelTask(id, {
      reason: req.body.reason || '用户取消'
    });
    if (result.invalid) {
      return fail(res, 409, 'INVALID_TRANSITION',
        `任务状态 ${result.from} 不允许取消`,
        { from: result.from, to: result.to });
    }
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在或状态未变更');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'abort',
      level: 'warn',
      message: `取消任务: ${task.name} (ID: ${id}) — ${req.body.reason || '用户取消'}`,
      operator,
      event_data: { task_id: id, action: 'cancel', reason: req.body.reason || '用户取消' }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('取消任务失败:', error);
    fail(res, 500, 'INTERNAL', '取消任务失败');
  }
});

/**
 * PUT /api/tasks/:id/fail — 标记任务失败
 */
router.put('/tasks/:id/fail', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const errorMsg = req.body.error_msg || '任务失败';
    const result = await taskModel.failTask(id, errorMsg);
    if (result.invalid) {
      return fail(res, 409, 'INVALID_TRANSITION',
        `任务状态 ${result.from} 不允许标记失败`,
        { from: result.from, to: result.to });
    }
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在或状态未变更');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'error',
      message: `任务失败: ${task.name} (ID: ${id}) — ${errorMsg}`,
      operator,
      event_data: { task_id: id, action: 'fail', error_msg: errorMsg }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('标记任务失败失败:', error);
    fail(res, 500, 'INTERNAL', '操作失败');
  }
});

/**
 * PUT /api/tasks/:id/complete — 标记任务完成
 */
router.put('/tasks/:id/complete', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.completeTask(id, req.body.result_payload);
    if (result.invalid) {
      return fail(res, 409, 'INVALID_TRANSITION',
        `任务状态 ${result.from} 不允许标记完成`,
        { from: result.from, to: result.to });
    }
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在或状态未变更');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'success',
      message: `完成任务: ${task.name} (ID: ${id})`,
      operator,
      event_data: { task_id: id, action: 'complete' }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('完成任务失败:', error);
    fail(res, 500, 'INTERNAL', '完成任务失败');
  }
});

/**
 * POST /api/tasks/:id/retry — 重试任务（failed/cancelled → pending）
 */
router.post('/tasks/:id/retry', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.retryTask(id);
    if (!result.ok) {
      if (result.reason === 'INVALID') {
        return fail(res, 409, 'INVALID_TRANSITION',
          `任务状态 ${result.from} 不允许重试（仅 failed / cancelled 可重试）`,
          { from: result.from });
      }
      return fail(res, 404, 'NOT_FOUND', '任务不存在');
    }

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'info',
      message: `重试任务: ${task.name} (ID: ${id}, 第 ${task.retry_count + 1} 次)`,
      operator,
      event_data: { task_id: id, action: 'retry', retry_count: task.retry_count + 1 }
    });

    ok(res, { version: result.version });
  } catch (error) {
    console.error('重试任务失败:', error);
    fail(res, 500, 'INTERNAL', '重试任务失败');
  }
});

/**
 * PUT /api/tasks/:id/progress — 更新任务进度（仅修改 progress，不变更 status）
 */
router.put('/tasks/:id/progress', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { progress, status } = req.body;

    if (progress === undefined) {
      return fail(res, 400, 'INVALID', '缺少 progress 字段');
    }

    if (status !== undefined) {
      // 带 status 走状态机校验
      const result = await taskModel.updateTaskStatus(id, { status, progress });
      if (result.invalid) {
        return fail(res, 409, 'INVALID_TRANSITION',
          `任务状态 ${result.from} 不允许变更为 ${result.to}`,
          { from: result.from, to: result.to });
      }
      return ok(res, { version: result.version });
    }

    // 仅更新 progress
    const result = await taskModel.updateProgress(id, Math.max(0, Math.min(100, progress)));
    if (!result.updated) return fail(res, 404, 'NOT_FOUND', '任务不存在');
    ok(res);
  } catch (error) {
    console.error('更新任务进度失败:', error);
    fail(res, 500, 'INTERNAL', '更新任务进度失败');
  }
});

/**
 * DELETE /api/tasks/:id — 删除任务
 */
router.delete('/tasks/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const operator = getOperator(req);

    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.deleteTask(id);
    if (!result.deleted) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    await logService.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level: 'warn',
      message: `删除任务: ${task.name} (ID: ${id})`,
      operator,
      event_data: { task_id: id, action: 'delete' }
    });

    ok(res, { deleted: true });
  } catch (error) {
    console.error('删除任务失败:', error);
    fail(res, 500, 'INTERNAL', '删除任务失败');
  }
});

// ============================================================================
// 任务步骤接口（V1 新增，让 task_steps 表真正被使用）
// ============================================================================

/**
 * GET /api/tasks/:id/steps — 查询任务的所有步骤
 */
router.get('/tasks/:id/steps', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const task = await taskModel.getTaskById(id);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');
    ok(res, { data: task.steps || [] });
  } catch (error) {
    console.error('查询任务步骤失败:', error);
    fail(res, 500, 'INTERNAL', '查询任务步骤失败');
  }
});

/**
 * POST /api/tasks/:id/steps — 创建任务步骤
 * body: { step_name, step_order, pid? }
 */
router.post('/tasks/:id/steps', requireAuth, async (req, res) => {
  try {
    const taskId = parseInt(req.params.id, 10);
    const { step_name, step_order, pid } = req.body;

    if (!step_name) return fail(res, 400, 'INVALID', '缺少 step_name 字段');

    const task = await taskModel.getTaskById(taskId);
    if (!task) return fail(res, 404, 'NOT_FOUND', '任务不存在');

    const result = await taskModel.addTaskStep(taskId, {
      name: step_name,
      order: step_order,
      pid,
      status: 'running'
    });

    ok(res, { id: result.id });
  } catch (error) {
    console.error('创建任务步骤失败:', error);
    fail(res, 500, 'INTERNAL', '创建任务步骤失败');
  }
});

/**
 * PATCH /api/tasks/:id/steps/:stepId — 更新任务步骤
 * body: { status?, progress?, result?, result_payload?, error_msg?, pid? }
 */
router.patch('/tasks/:id/steps/:stepId', requireAuth, async (req, res) => {
  try {
    const stepId = parseInt(req.params.stepId, 10);
    const result = await taskModel.updateTaskStep(stepId, req.body);
    if (!result.changes) return fail(res, 404, 'NOT_FOUND', '步骤不存在或无变更');
    ok(res, { id: stepId });
  } catch (error) {
    console.error('更新任务步骤失败:', error);
    fail(res, 500, 'INTERNAL', '更新任务步骤失败');
  }
});

export default router;