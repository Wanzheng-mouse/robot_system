import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';

import * as taskModel from '../db/taskModel.js';
import * as logModel from '../db/logModel.js';
import { robotService } from './robotService.js';
import * as graspService from './graspService.js';
import { normalizeExecutionMode, beginRunMode, endRunMode } from './executionMode.js';
import { assertSafetyGate } from './safetyGate.js';
import { verifyMotion } from './motionVerification.js';
import { verifyPlanRefSnapshot, summarizePlanRef } from './planRefService.js';

const WORKER_ID = `worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const LOOP_MS = 800;

const now = () => new Date().toISOString().replace('T', ' ').split('.')[0];
const UNCONFIRMED_ERRORS = Object.freeze([
  'ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED', 'ROBOT_STATE_UNAVAILABLE', 'SAFETY_SIM_NOT_ACTIVE',
  'TASK_STEP_COMMIT_FAILED'
]);
const UNCONFIRMED_TASK_CODES = Object.freeze(['ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED', 'TASK_STEP_COMMIT_FAILED']);
const MOTION_STEP_TYPES = Object.freeze(['pre_grasp', 'approach', 'move_trajectory', 'close', 'lift', 'place_pre', 'place', 'open', 'retreat']);

function httpError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const parseJson = (text, fallback = {}) => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export class TaskEngine {
  constructor(deps = {}) {
    this.completeStepCommand = deps.completeStepCommand
      || ((...args) => taskModel.completeStepAndClearCommand(...args));
    this.executeStepImpl = deps.executeStep || null;
    this.wss = null;
    this.clients = new Set();
    this.timer = null;
    this.busy = false;
    this.running = false;
    this.currentTaskId = null;
  }

  async init(server, deps = {}) {
    if (this.running) return;
    this.running = true;
    const recover = deps.recoverInterrupted || (() => taskModel.recoverInterrupted());
    const checkUnconfirmed = deps.hasUnconfirmedCommands || (() => taskModel.hasUnconfirmedCommands());
    let safe = true;

    try {
      const recovered = await recover();
      if (recovered.length > 0) {
        console.warn(`[TaskEngine] ${recovered.length} 个运行中任务已标记为 interrupted`);
      }
    } catch (err) {
      safe = false;
      robotService.freezeQueue();
      console.error('[TaskEngine] 恢复中断任务失败，运动队列已冻结:', err.message);
    }

    try {
      if (await checkUnconfirmed()) {
        robotService.freezeQueue();
        console.warn('[TaskEngine] 检测到持久化未确认命令，已冻结机器人运动队列');
      }
    } catch (err) {
      safe = false;
      robotService.freezeQueue();
      console.error('[TaskEngine] 读取运动安全状态失败，运动队列已冻结:', err.message);
    }

    if (!safe) {
      this.running = false;
      console.error('[TaskEngine] 安全状态读取失败，调度器未启动');
      return;
    }

    if (server) this.attachWebSocket(server);
    this.timer = setInterval(() => this.tick(), LOOP_MS);
    console.log('[TaskEngine] 后端任务引擎已启动', WORKER_ID);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    if (this.wss) {
      try { this.wss.close(); } catch { /* ignore */ }
      this.wss = null;
    }
    this.clients.clear();
  }

  async tick() {
    if (this.busy || !this.running) return;
    this.busy = true;
    try {
      const task = await taskModel.claimNextTask(WORKER_ID);
      if (task) {
        this.currentTaskId = task.id;
        if (await taskModel.hasUnconfirmedCommands()) {
          await taskModel.updateTaskFields(task.id, {
            status: 'interrupted', error_code: 'ROBOT_UNCONFIRMED',
            error_msg: '设备存在未确认运动命令，禁止执行新任务',
            worker_id: '', heartbeat_at: now()
          });
          await this.emitEvent(task.id, 'status', { status: 'interrupted', reason: 'ROBOT_UNCONFIRMED' });
          return;
        }
        const payload = parseJson(task.config_snapshot, {}).payload ?? parseJson(task.payload, {});
        let mode;
        try {
          mode = this.resolveTaskMode(payload);
        } catch (err) {
          await this.handleFailure(task, err);
          return;
        }
        beginRunMode(`task:${task.id}`, mode);
        try {
          await this.runTask(task, mode);
        } finally {
          endRunMode(`task:${task.id}`);
        }
      }
    } catch (err) {
      console.error('[TaskEngine] worker 异常:', err);
    } finally {
      this.currentTaskId = null;
      this.busy = false;
    }
  }

  resolveTaskMode(payload) {
    if (payload.executionMode !== undefined) {
      try {
        return normalizeExecutionMode(payload.executionMode);
      } catch {
        throw httpError('TASK_REAL_NOT_APPROVED', 'P0.3 未开放真机自动执行');
      }
    }
    const state = robotService.getState();
    if (payload.simulate === true || process.env.IPRIS_TASK_SIM === '1'
      || process.env.IPRIS_SIM === '1' || Boolean(state?.simulated)) return 'sim';
    return 'validation';
  }

  async runTask(task, mode) {
    const live = parseJson(task.payload, {});
    const frozen = parseJson(task.config_snapshot, {});
    const payload = frozen.schema === 1 ? {...frozen.payload, completedCycles:live.completedCycles ?? 0} : live;
    const attempt = Number(task.attempts) || 1;

    await taskModel.updateTaskFields(task.id, {
      status: 'running',
      progress: 0,
      current_step: 0,
      heartbeat_at: now(),
      error_msg: '',
      error_code: ''
    });
    await this.emitEvent(task.id, 'status', { status: 'running', attempt });
    await this.broadcastTask(task.id);

    let plan;
    let planRefSnapshot = null;
    try {
      ({ pose: plan, planRefSnapshot } = await this.resolvePlan(task, payload));
    } catch (err) {
      // 断点续跑时同一次 attempt 可能已有规划步骤，复用而不是重复插入
      const existingPlan = (await taskModel.getTaskSteps(task.id, attempt).catch(() => []))
        .find((step) => Number(step.step_order) === 1);
      const planStep = existingPlan || await taskModel.createStep(task.id, {
        name: '规划抓取位姿',
        order: 1,
        type: 'plan',
        params: {},
        attempt
      });
      if (existingPlan) {
        await taskModel.updateStep(planStep.id, { status: 'running' });
      }
      await taskModel.updateStep(planStep.id, {
        status: 'failed',
        error_code: err.code || 'TASK_PLAN_FAILED',
        result_data: { message: err.message },
        duration_ms: 0
      });
      await this.handleFailure(task, err);
      return;
    }

    const steps = this.buildSteps(payload, plan, planRefSnapshot);
    const existingSteps = await taskModel.getTaskSteps(task.id, attempt).catch(() => []);
    const existingByOrder = new Map(existingSteps.map((step) => [Number(step.step_order), step]));
    let lastCommandResult = null;
    const stepResults = {};
    const stepCommandIds = {};

    try {
      for (let index = 0; index < steps.length; index += 1) {
        const def = steps[index];

        const state = await taskModel.getTaskById(task.id);
        if (!state) throw httpError('TASK_NOT_FOUND', '任务不存在');

        if (Number(state.cancel_requested) === 1) {
          throw httpError('TASK_CANCELLED', '任务已取消');
        }
        if (Number(state.paused) === 1) {
          await taskModel.updateTaskFields(task.id, {
            status: 'paused',
            heartbeat_at: now()
          });
          await this.emitEvent(task.id, 'status', { status: 'paused', currentStep: def.order });
          await this.broadcastTask(task.id);
          return;
        }

        const startedAt = state.started_at ? new Date(`${state.started_at}Z`).getTime() : null;
        const timeoutSec = Number(state.timeout_sec) || 180;
        if (startedAt && Date.now() - startedAt > timeoutSec * 1000) {
          throw httpError('TASK_TIMEOUT', `任务超时（${timeoutSec}s）`);
        }

        const completed = existingByOrder.get(def.order);
        if (completed && completed.status === 'completed') {
          // 断点续跑：把已完成步骤的结果与命令号恢复到本次运行上下文，
          // 否则后续校验步骤拿不到闭合/运动证据，会误判为未验证。
          const stored = parseJson(completed.result_data, {});
          if (MOTION_STEP_TYPES.includes(def.type)) {
            // 旧版本落库结果可能没有 commandId；命令号由任务/尝试/步骤确定，可无损重建。
            const restoredCommandId = (typeof stored?.commandId === 'string' && stored.commandId)
              ? stored.commandId
              : `${task.id}:${attempt}:${def.order}:${def.type}`;
            stored.commandId = restoredCommandId;
            stepCommandIds[def.type] = restoredCommandId;
          }
          stepResults[def.type] = stored;
          lastCommandResult = stored;
          await taskModel.updateTaskFields(task.id, {
            current_step: def.order,
            progress: Math.round((def.order / steps.length) * 100),
            heartbeat_at: now()
          });
          continue;
        }

        let stepId;
        if (completed) {
          stepId = completed.id;
          await taskModel.updateStep(stepId, { status: 'running' });
        } else {
          const created = await taskModel.createStep(task.id, {
            name: def.name,
            order: def.order,
            type: def.type,
            params: def.params,
            attempt
          });
          stepId = created.id;
          await taskModel.updateStep(stepId, { status: 'running' });
        }

        await taskModel.updateTaskFields(task.id, {
          current_step: def.order,
          progress: Math.round(((def.order - 1) / steps.length) * 100),
          heartbeat_at: now()
        });
        await this.broadcastTask(task.id);
        await this.emitEvent(task.id, 'step', {
          stepId,
          order: def.order,
          type: def.type,
          name: def.name,
          status: 'running',
          attempt
        });

        const startMs = Date.now();
        let commandId = null;
        try {
          commandId = `${task.id}:${attempt}:${def.order}:${def.type}`;
          stepCommandIds[def.type] = commandId;
          if (MOTION_STEP_TYPES.includes(def.type)) {
            // 命令一旦可能下发就持久化未知状态；成功确认后才清除。
            await taskModel.updateTaskFields(task.id, {
              unconfirmed_command_id: commandId, error_code: 'ROBOT_UNCONFIRMED'
            });
          }
          const stepContext = {
            mode, taskId: task.id, attempt, commandId, lastCommandResult, stepResults, stepCommandIds
          };
          const result = this.executeStepImpl
            ? await this.executeStepImpl(def, payload, stepContext)
            : await this.executeStep(def, payload, stepContext);
          // 无证据不得标成功：校验步骤必须显式 passed，任何处理器（含 dryRun）都不能绕过。
          if ((def.type === 'grasp_verify' || def.type === 'place_verify')
            && result?.verificationStatus !== 'passed') {
            const verifyError = httpError(
              def.type === 'grasp_verify' ? 'TASK_GRASP_UNVERIFIED' : 'TASK_PLACE_UNVERIFIED',
              `${def.name}未通过：${result?.verificationStatus ?? 'unverified'}`
            );
            verifyError.verification = result;
            throw verifyError;
          }
          lastCommandResult = result;
          stepResults[def.type] = { ...result, commandId };
          if (MOTION_STEP_TYPES.includes(def.type)) {
            // 动作段命令号必须随步骤落库，保证 run → task → command 可追溯。
            await this.completeStepCommand(
              task.id, stepId, { ...(result || {}), commandId }, Date.now() - startMs, { commandId }
            );
          } else {
            await taskModel.updateStep(stepId, {
              status: 'completed',
              result_data: result || {},
              duration_ms: Date.now() - startMs
            });
          }
          await this.emitEvent(task.id, 'step', {
            stepId,
            order: def.order,
            type: def.type,
            name: def.name,
            status: 'completed',
            attempt,
            durationMs: Date.now() - startMs
          });
          // 仿真/演示：可选步骤间隔，便于观察暂停/取消
          if (payload.stepDelayMs) {
            await new Promise((resolve) => setTimeout(resolve, num(payload.stepDelayMs, 0)));
          }
        } catch (err) {
          const unconfirmed = UNCONFIRMED_ERRORS.includes(err.code);
          if (unconfirmed && commandId && !err.commandId) err.commandId = commandId;
          if (unconfirmed && MOTION_STEP_TYPES.includes(def.type)) {
            // 命令可能已经执行，完成状态却无法可靠落库：冻结设备级运动队列。
            robotService.freezeQueue();
          }
          await taskModel.updateStep(stepId, {
            status: unconfirmed ? 'unknown' : 'failed',
            error_code: err.code || 'STEP_FAILED',
            result_data: {
              message: err.message,
              ...(err.verification ? { verification: err.verification } : {}),
              // 取消/急停等设备侧失败保留部分执行状态（关节/TCP/已执行路点）供追溯。
              ...(err.data && typeof err.data === 'object' ? { device: err.data } : {})
            },
            duration_ms: Date.now() - startMs
          });
          if (!unconfirmed) {
            await taskModel.updateTaskFields(task.id, { unconfirmed_command_id: '' });
          }
          await this.emitEvent(task.id, 'step', {
            stepId,
            order: def.order,
            type: def.type,
            name: def.name,
            status: 'failed',
            attempt,
            errorCode: err.code || 'STEP_FAILED',
            message: err.message
          });
          throw err;
        }
      }

      let completedPayload;
      // 循环执行支持（非 planRef 静态快照）：完成本轮抓放后检查是否继续下一轮
      if (payload.runMode === 'loop' && !planRefSnapshot) {
        const completedCycles = (Number(payload.completedCycles) || 0) + 1;
        const targetCycles = Math.max(0, Number(payload.loopCount) || 0);
        const nextPayload = { ...payload, completedCycles };
        if (targetCycles === 0 || completedCycles < targetCycles) {
          const latestState = await taskModel.getTaskById(task.id);
          const blocked = await taskModel.hasUnconfirmedCommands().catch(() => true);
          const nextStatus = latestState.cancel_requested ? 'cancelled' :
            (latestState.paused || blocked) ? 'paused' : 'queued';
          const cycleProgress = targetCycles > 0
            ? Math.min(99, Math.round((completedCycles / targetCycles) * 100))
            : 0;
          await taskModel.updateTaskFields(task.id, {
            status: nextStatus,
            progress: cycleProgress,
            current_step: 0,
            resume_pending: 0,
            worker_id: '',
            payload: JSON.stringify(nextPayload),
            heartbeat_at: now(),
            error_msg: '',
            error_code: ''
          });
          await this.emitEvent(task.id, 'status', {
            status: nextStatus,
            reason: 'next_cycle',
            completedCycles,
            loopCount: targetCycles
          });
          await this.broadcastTask(task.id);
          return;
        }
        completedPayload = JSON.stringify(nextPayload);
      }

      await taskModel.updateTaskFields(task.id, {
        status: 'completed',
        ...(completedPayload ? {payload:completedPayload} : {}),
        progress: 100,
        completed_at: now(),
        heartbeat_at: now(),
        error_msg: '',
        error_code: ''
      });
      await this.emitEvent(task.id, 'status', { status: 'completed' });
      await this.broadcastTask(task.id);
      logModel.write({
        event_type: 'task',
        level: 'success',
        category: '任务',
        message: `任务完成: ${task.name} (ID: ${task.id})`,
        operator: 'task-engine',
        event_data: { taskId: task.id, attempt }
      }).catch(() => {});
    } catch (err) {
      await this.handleFailure(task, err);
    }
  }

  /** 统一失败出口：先看取消，再看重试预算，最后落 failed */
  async handleFailure(task, err) {
    const state = await taskModel.getTaskById(task.id).catch(() => null);
    const cancelled = err.code === 'TASK_CANCELLED'
      || err.code === 'ROBOT_CANCELLED'
      || Number(state?.cancel_requested) === 1;

    if (cancelled) {
      await taskModel.updateTaskFields(task.id, {
        status: 'cancelled',
        error_code: 'TASK_CANCELLED',
        error_msg: '任务已取消',
        completed_at: now(),
        heartbeat_at: now()
      });
      await this.emitEvent(task.id, 'status', { status: 'cancelled' });
      await this.broadcastTask(task.id);
      logModel.write({
        event_type: 'task',
        level: 'warn',
        category: '任务',
        message: `任务取消: ${task.name} (ID: ${task.id})`,
        operator: 'task-engine',
        event_data: { taskId: task.id }
      }).catch(() => {});
      return;
    }

    if (UNCONFIRMED_ERRORS.includes(err.code)) {
      await taskModel.updateTaskFields(task.id, {
        status: 'interrupted',
        error_code: err.code,
        error_msg: `${err.message}；设备实际状态未确认，禁止续跑或自动重试`,
        unconfirmed_command_id: UNCONFIRMED_TASK_CODES.includes(err.code) ? err.commandId || '' : '',
        completed_at: now(),
        heartbeat_at: now()
      });
      await this.emitEvent(task.id, 'status', { status: 'interrupted', reason: 'unconfirmed', errorCode: err.code });
      await this.broadcastTask(task.id);
      return;
    }

    const attempts = Number(state?.attempts || task.attempts || 1);
    const maxRetries = Number(state?.max_retries || 0);
    if (maxRetries > 0 && (await taskModel.retriesInCycle(task.id)) < maxRetries) {
      await taskModel.updateTaskFields(task.id, {
        status: 'queued',
        progress: 0,
        current_step: 0,
        error_msg: err.message,
        error_code: err.code || 'STEP_FAILED',
        heartbeat_at: now(),
        worker_id: ''
      });
      await this.emitEvent(task.id, 'status', {
        status: 'queued',
        reason: 'retry',
        attempt: attempts,
        maxRetries,
        error: err.message
      });
      await this.broadcastTask(task.id);
    } else {
      await this.failTask(task, err);
    }
  }

  async failTask(task, err) {
    await taskModel.updateTaskFields(task.id, {
      status: 'failed',
      error_msg: err.message,
      error_code: err.code || 'STEP_FAILED',
      completed_at: now(),
      heartbeat_at: now()
    });
    await this.emitEvent(task.id, 'status', {
      status: 'failed',
      errorCode: err.code || 'STEP_FAILED',
      message: err.message
    });
    await this.broadcastTask(task.id);
    logModel.write({
      event_type: 'task',
      level: 'error',
      category: '任务',
      message: `任务失败: ${task.name} (ID: ${task.id}) — ${err.message}`,
      operator: 'task-engine',
      event_data: { taskId: task.id, code: err.code || 'STEP_FAILED' }
    }).catch(() => {});
  }

  async resolvePlan(task, payload) {
    // 阶段 E：计划引用任务只消费创建时快照、执行前复验的已验证轨迹。
    if (task?.plan_ref_json) {
      let snapshot;
      try {
        snapshot = JSON.parse(task.plan_ref_json);
      } catch {
        throw httpError('PLAN_REF_INVALID', '计划快照无法解析');
      }
      let verified;
      try {
        verified = await verifyPlanRefSnapshot(snapshot);
      } catch (error) {
        throw httpError(error?.code || 'PLAN_REF_INVALID', error?.message || '计划引用复验失败');
      }
      return {
        pose: this.normalizePose({
          positionBaseMm: verified.target.position,
          orientationDeg: verified.orientationDeg,
          graspWidthMm: payload.graspWidthMm,
          score: 1,
          source: {
            planRef: true,
            runId: verified.runId,
            trajectoryHash: verified.trajectory.hash,
            targetVersion: verified.target.version,
            objectRef: verified.objectRef
          }
        }),
        planRefSnapshot: verified
      };
    }

    if (payload.graspPose) {
      return { pose: this.normalizePose(payload.graspPose), planRefSnapshot: null };
    }

    if (payload.captureId) {
      const result = await graspService.planGrasp({
        captureId: payload.captureId,
        maskBase64: payload.maskBase64,
        params: payload.graspParams || {},
        cameraKey: payload.cameraKey,
        operator: task.operator
      });
      const candidate = (result.candidates || [])[0];
      if (!candidate) {
        throw httpError('TASK_NO_CANDIDATE', result.message || '未生成抓取候选');
      }
      return { pose: candidate, planRefSnapshot: null };
    }

    const state = robotService.getState();
    const simulated = payload.simulate === true
      || process.env.IPRIS_TASK_SIM === '1'
      || process.env.IPRIS_SIM === '1'
      || Boolean(state?.simulated);

    if (simulated) {
      return {
        pose: this.normalizePose({
          positionBaseMm: [500, 0, 70],
          orientationDeg: { rx: 180, ry: 0, rz: 90 },
          graspWidthMm: 60,
          score: 1,
          source: { simulated: true }
        }),
        planRefSnapshot: null
      };
    }

    throw httpError('TASK_NO_VISION_INPUT', '缺少抓取位姿或视觉输入：请提供 graspPose/captureId，或在仿真模式运行');
  }

  normalizePose(pose) {
    const position = pose.positionBaseMm || pose.position || [500, 0, 70];
    const orientation = pose.orientationDeg || pose.orientation || { rx: 180, ry: 0, rz: 0 };
    if (!Array.isArray(position) || position.length < 3) {
      throw httpError('TASK_BAD_POSE', '抓取位姿 positionBaseMm 无效');
    }
    return {
      ...pose,
      positionBaseMm: [num(position[0], 500), num(position[1], 0), num(position[2], 70)],
      orientationDeg: {
        rx: num(orientation.rx, 180),
        ry: num(orientation.ry, 0),
        rz: num(orientation.rz, 0)
      }
    };
  }

  buildSteps(payload, plan, planRefSnapshot = null) {
    if (planRefSnapshot) return this.buildPlanRefSteps(payload, plan, planRefSnapshot);
    const pos = plan.positionBaseMm;
    const ori = plan.orientationDeg;
    const approach = num(payload.approachDistanceMm, 80);
    const retreat = num(payload.retreatDistanceMm, 100);
    const liftHeight = num(payload.liftHeightMm, 100);
    const speed = num(payload.speed, 30);
    const approachSpeed = num(payload.approachSpeed, 15);
    const liftSpeed = num(payload.liftSpeed, 20);
    const gripperPosition = num(payload.gripperPosition, 50);

    const placePosition = payload.placePose?.positionBaseMm
      || [pos[0], pos[1] + num(payload.placeOffsetY, 120), pos[2]];
    const placeOrientation = payload.placePose?.orientationDeg || ori;

    const tcp = (position, orientation = ori) => [
      num(position[0], pos[0]),
      num(position[1], pos[1]),
      num(position[2], pos[2]),
      num(orientation.rx, 180),
      num(orientation.ry, 0),
      num(orientation.rz, 0)
    ];

    return [
      { order: 1, name: '规划抓取位姿', type: 'plan', params: {}, result: plan },
      {
        order: 2,
        name: '移动到预抓取点',
        type: 'pre_grasp',
        params: { pose: tcp([pos[0], pos[1], pos[2] + approach]), speed }
      },
      {
        order: 3,
        name: '接近目标',
        type: 'approach',
        params: { pose: tcp(pos), speed: approachSpeed }
      },
      {
        order: 4,
        name: '闭合夹爪',
        type: 'close',
        params: { action: 'close', position: gripperPosition }
      },
      {
        order: 5,
        name: '提升',
        type: 'lift',
        params: { pose: tcp([pos[0], pos[1], pos[2] + liftHeight]), speed: liftSpeed }
      },
      { order: 6, name: '抓取校验', type: 'grasp_verify', params: {} },
      {
        order: 7,
        name: '移动到放置预位',
        type: 'place_pre',
        params: { pose: tcp([placePosition[0], placePosition[1], placePosition[2] + approach], placeOrientation), speed }
      },
      {
        order: 8,
        name: '放置',
        type: 'place',
        params: { pose: tcp(placePosition, placeOrientation), speed: approachSpeed }
      },
      { order: 9, name: '打开夹爪', type: 'open', params: { action: 'open', position: 0 } },
      { order: 10, name: '放置校验', type: 'place_verify', params: {} },
      {
        order: 11,
        name: '撤退',
        type: 'retreat',
        params: { pose: tcp([placePosition[0], placePosition[1], placePosition[2] + retreat], placeOrientation), speed: liftSpeed }
      }
    ];
  }

  /**
   * 阶段 E：计划引用任务的步骤序列。
   * 抓取接近段由「已验证关节轨迹」原样执行（move_trajectory），不再拆成 move_tcp 直线点位；
   * 抓取/放置校验携带同一 objectRef，仿真适配器必须给出附着/释放证据。
   */
  buildPlanRefSteps(payload, plan, snapshot) {
    const pos = plan.positionBaseMm;
    const ori = plan.orientationDeg;
    const approach = num(payload.approachDistanceMm, 80);
    const retreat = num(payload.retreatDistanceMm, 100);
    const liftHeight = num(payload.liftHeightMm, 100);
    const speed = num(payload.speed, 30);
    const approachSpeed = num(payload.approachSpeed, 15);
    const liftSpeed = num(payload.liftSpeed, 20);
    const gripperPosition = num(payload.gripperPosition, 50);
    const objectRef = snapshot.objectRef;
    const planRunId = snapshot.runId;

    const placePosition = payload.placePose?.positionBaseMm
      || [pos[0], pos[1] + num(payload.placeOffsetY, 120), pos[2]];
    const placeOrientation = payload.placePose?.orientationDeg || ori;
    const placeToleranceMm = num(payload.placeToleranceMm, 20);
    const graspToleranceMm = num(payload.graspToleranceMm, 10);

    const tcp = (position, orientation = ori) => [
      num(position[0], pos[0]),
      num(position[1], pos[1]),
      num(position[2], pos[2]),
      num(orientation.rx, 180),
      num(orientation.ry, 0),
      num(orientation.rz, 0)
    ];
    const planSummary = summarizePlanRef(snapshot);

    return [
      {
        order: 1,
        name: '消费已验证计划',
        type: 'plan',
        params: { planRunId, objectRef, trajectoryHash: planSummary.trajectoryHash },
        result: { planRef: planSummary, pose: plan }
      },
      {
        order: 2,
        name: '按计划执行关节轨迹',
        type: 'move_trajectory',
        params: {
          trajectory: snapshot.trajectory,
          speed,
          planRunId,
          objectRef,
          // 轨迹终点 TCP（供仿真适配器更新状态与夹持接近判定）。
          endTcp: tcp(pos),
          // 仿真场景从已验证计划的抓取目标初始化；未登记对象不得产生附着/释放证据。
          simScene: {
            objects: [{ id: objectRef, positionBaseMm: pos.map(value => num(value, 0)) }],
            placementZone: {
              centerMm: [
                num(placePosition[0], pos[0]),
                num(placePosition[1], pos[1]),
                num(placePosition[2], pos[2])
              ],
              toleranceMm: placeToleranceMm
            },
            graspToleranceMm
          }
        }
      },
      {
        order: 3,
        name: '闭合夹爪',
        type: 'close',
        params: { action: 'close', position: gripperPosition, objectId: objectRef, planRunId }
      },
      {
        order: 4,
        name: '提升',
        type: 'lift',
        params: { pose: tcp([pos[0], pos[1], pos[2] + liftHeight]), speed: liftSpeed, planRunId }
      },
      { order: 5, name: '抓取校验', type: 'grasp_verify', params: { objectRef, planRunId } },
      {
        order: 6,
        name: '移动到放置预位',
        type: 'place_pre',
        params: { pose: tcp([placePosition[0], placePosition[1], placePosition[2] + approach], placeOrientation), speed, planRunId }
      },
      {
        order: 7,
        name: '放置',
        type: 'place',
        params: { pose: tcp(placePosition, placeOrientation), speed: approachSpeed, planRunId }
      },
      {
        order: 8,
        name: '打开夹爪',
        type: 'open',
        params: { action: 'open', position: 0, objectId: objectRef, planRunId }
      },
      { order: 9, name: '放置校验', type: 'place_verify', params: { objectRef, planRunId } },
      {
        order: 10,
        name: '撤退',
        type: 'retreat',
        params: { pose: tcp([placePosition[0], placePosition[1], placePosition[2] + retreat], placeOrientation), speed: liftSpeed, planRunId }
      }
    ];
  }

  async executeStep(def, payload, context = {}) {
    const mode = context.mode || 'validation';
    const commandId = context.commandId;

    if (payload.dryRun) {
      if (def.type === 'plan') return def.result;
      if (def.type === 'grasp_verify' || def.type === 'place_verify') {
        // dryRun 没有执行任何动作，也就不存在可执行证据：不得返回 unverified 后仍标步骤成功。
        const err = httpError(
          def.type === 'grasp_verify' ? 'TASK_GRASP_UNVERIFIED' : 'TASK_PLACE_UNVERIFIED',
          `${def.name}在 dryRun 下没有可执行证据，不得判成功`
        );
        err.verification = {
          verificationStatus: 'unverified', reason: 'dryRun_no_evidence',
          evidence: [{ source: 'sim', kind: 'dryRun' }]
        };
        throw err;
      }
      return { dryRun: true, type: def.type, params: def.params };
    }

    if (def.type === 'plan') return def.result;

    if (def.type === 'grasp_verify' || def.type === 'place_verify') {
      const verification = verifyMotion({
        stage: def.type,
        commandResult: def.type === 'grasp_verify'
          ? context.stepResults?.lift : context.stepResults?.place,
        evidence: {
          gripperResult: def.type === 'grasp_verify'
            ? context.stepResults?.close : context.stepResults?.open,
          motionResult: def.type === 'grasp_verify'
            ? context.stepResults?.lift : context.stepResults?.place
        },
        state: robotService.getState(),
        mode,
        commandId: context.commandId,
        expectedCommandIds: {
          motion: def.type === 'grasp_verify' ? context.stepCommandIds?.lift : context.stepCommandIds?.place,
          gripper: def.type === 'grasp_verify' ? context.stepCommandIds?.close : context.stepCommandIds?.open
        },
        expectedObject: def.params?.objectRef ?? null
      });
      if (verification.verificationStatus !== 'passed') {
        const code = def.type === 'grasp_verify'
          ? 'TASK_GRASP_UNVERIFIED' : 'TASK_PLACE_UNVERIFIED';
        const err = httpError(code, `${def.name}未通过：${verification.verificationStatus}`);
        err.verification = verification;
        throw err;
      }
      return verification;
    }

    const state = robotService.getState();
    if (def.type === 'move_trajectory') {
      const trajectory = def.params?.trajectory;
      if (!trajectory || !Array.isArray(trajectory.waypoints) || trajectory.waypoints.length < 2) {
        throw httpError('TASK_PLAN_TRAJECTORY_INVALID', '计划轨迹无效，禁止执行');
      }
      // 规划模型使用弧度，机器人接口/软限位/示教使用角度：在适配层显式转换后下发；
      // 执行形式仍是关节路点轨迹（不转 TCP 直线点位）。
      const waypointsDeg = trajectory.waypoints.map(waypoint => {
        if (!Array.isArray(waypoint) || waypoint.length !== 6
          || waypoint.some(value => !Number.isFinite(Number(value)))) {
          throw httpError('TASK_PLAN_TRAJECTORY_INVALID', '计划轨迹路点无效，禁止执行');
        }
        return waypoint.map(value => Number(value) * 180 / Math.PI);
      });
      await assertSafetyGate({ mode, state, pose: null, requirePose: false });
      // 发送前核对当前起点（机器人状态为角度，与转换后的首路点比较）。
      const currentJoints = state?.joints;
      if (!Array.isArray(currentJoints) || currentJoints.length !== 6) {
        throw httpError('TASK_TRAJECTORY_START_UNKNOWN', '当前关节状态不可用，禁止执行轨迹');
      }
      const startToleranceDeg = num(payload.trajectoryStartToleranceDeg, 1.0);
      const startDelta = Math.max(...waypointsDeg[0].map((value, index) =>
        Math.abs(Number(currentJoints[index]) - value)));
      if (!Number.isFinite(startDelta) || startDelta > startToleranceDeg) {
        throw httpError('TASK_TRAJECTORY_START_MISMATCH',
          `当前关节与轨迹起点偏差 ${startDelta.toFixed(3)}° 超过容差 ${startToleranceDeg}°，禁止执行`);
      }
      const endTcp = def.params?.endTcp;
      if (!Array.isArray(endTcp) || endTcp.length !== 6
        || endTcp.some(value => !Number.isFinite(Number(value)))) {
        throw httpError('TASK_PLAN_TRAJECTORY_INVALID', '计划轨迹终点 TCP 无效，禁止执行');
      }
      if (def.params?.simScene) {
        if (mode !== 'sim') {
          throw httpError('TASK_SIM_SCENE_INVALID', '仿真场景初始化只允许在仿真模式执行');
        }
        let scene;
        try {
          scene = await robotService.execute('sim_scene', def.params.simScene, {
            timeoutMs: 10000, priority: 'query', executionMode: mode,
            runId: context.taskId ? `task:${context.taskId}` : undefined,
            commandId: `${context.commandId}:scene`
          });
        } catch (error) {
          throw httpError('TASK_SIM_SCENE_INVALID', error?.message || '仿真场景初始化失败');
        }
        if (scene?.success !== true) {
          throw httpError('TASK_SIM_SCENE_INVALID', scene?.message || '仿真场景初始化失败');
        }
      }
      const timeoutSec = num(payload.motionTimeoutSec, 60);
      return robotService.execute('execute_joint_trajectory', {
        waypoints: waypointsDeg,
        // endTcp 仅作交叉校验：适配器必须按执行后的关节正解得到 TCP。
        endTcp: endTcp.map(Number),
        endTcpToleranceMm: num(payload.endTcpToleranceMm, 2.0),
        samplesPerSegment: trajectory.samplesPerSegment ?? 24,
        motion_timeout: timeoutSec
      }, {
        timeoutMs: timeoutSec * 1000 + 10000, priority: 'motion', executionMode: mode,
        runId: context.taskId ? `task:${context.taskId}` : undefined, commandId
      });
    }

    const isGripper = def.type === 'close' || def.type === 'open';
    await assertSafetyGate({
      mode,
      state,
      pose: isGripper ? null : def.params.pose,
      requirePose: !isGripper
    });

    if (isGripper) {
      return robotService.execute('gripper', {
        action: def.params.action,
        position: def.params.position,
        objectId: def.params.objectId
      }, {
        timeoutMs: 15000, priority: 'io', executionMode: mode,
        runId: context.taskId ? `task:${context.taskId}` : undefined, commandId
      });
    }

    const timeoutSec = num(payload.motionTimeoutSec, 60);
    return robotService.execute('move_tcp', {
      pose: def.params.pose,
      speed: def.params.speed,
      motion_timeout: timeoutSec
    }, {
      timeoutMs: timeoutSec * 1000 + 10000, priority: 'motion',
      executionMode: mode, runId: context.taskId ? `task:${context.taskId}` : undefined, commandId
    });
  }

  async broadcastTask(taskId) {
    try {
      const task = await taskModel.getTaskById(taskId);
      if (!task) return;
      this.broadcast({
        type: 'task_updated',
        ts: new Date().toISOString(),
        payload: {
          id: task.id,
          name: task.name,
          status: task.status,
          progress: task.progress,
          currentStep: task.current_step,
          attempts: task.attempts,
          maxRetries: task.max_retries,
          errorCode: task.error_code,
          errorMsg: task.error_msg
        }
      });
    } catch {
      /* ignore */
    }
  }

  async emitEvent(taskId, type, payload) {
    try {
      await taskModel.addEvent(taskId, type, payload);
    } catch (err) {
      console.warn('[TaskEngine] 写任务事件失败:', err.message);
    }
    this.broadcast({
      type: type === 'step' ? 'step_updated' : 'task_updated',
      ts: new Date().toISOString(),
      payload: { taskId, type, ...payload }
    });
  }

  attachWebSocket(server) {
    this.wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.pathname !== '/ws/task') return;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });
    this.wss.on('connection', (ws) => {
      this.clients.add(ws);
      ws.send(JSON.stringify({ type: 'hello', payload: { worker: WORKER_ID } }));
      ws.on('close', () => this.clients.delete(ws));
      ws.on('error', () => this.clients.delete(ws));
    });
  }

  broadcast(message) {
    const text = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(text); } catch { /* ignore */ }
      }
    }
  }
}

export const taskEngine = new TaskEngine();
