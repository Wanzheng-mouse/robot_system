// v0.2.1 §二.8：per-run 执行模式门禁。
// P0.1 的算法 run 一律 validation/sim；本模块只约束显式传入 executionMode 的运行，
// 未标注模式的既有手动示教/调试入口保持原有权限与安全检查，不回归已验证行为。

import { EXECUTION_MODES } from './stageRegistry.js';

// 按 run 维护模式上下文：并发 run 中任一 validation 都会阻断运动；
// 同一个 run 被重复登记时必须引用计数，避免一次提前退出就解除门禁。
const activeRuns = new Map();

export function beginRunMode(runId, mode) {
  const previous = activeRuns.get(runId);
  activeRuns.set(runId, { mode: previous?.mode ?? mode, count: (previous?.count ?? 0) + 1 });
}

export function endRunMode(runId) {
  const previous = activeRuns.get(runId);
  if (!previous) return;
  if (previous.count <= 1) activeRuns.delete(runId);
  else activeRuns.set(runId, { ...previous, count: previous.count - 1 });
}

export function activeRunModes() {
  return [...activeRuns.values()].map(entry => entry.mode);
}

export function activeRunMode() {
  return activeRunModes()[0];
}

export const MOTION_ACTIONS = Object.freeze([
  'move_joints', 'move_tcp', 'jog', 'gripper', 'grasp', 'place', 'execute_trajectory',
  'execute_joint_trajectory', 'set_waypoint'
]);

export class ExecutionModeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function normalizeExecutionMode(value, { allowReal = false } = {}) {
  if (value === undefined || value === null || value === '') return 'validation';
  if (!EXECUTION_MODES.includes(value)) throw new ExecutionModeError('EXECUTION_MODE_INVALID', '执行模式无效');
  if (value === 'real' && !allowReal) {
    throw new ExecutionModeError('EXECUTION_MODE_REAL_LOCKED', 'P0.1 未开放真机自动执行，请使用算法验证或仿真模式');
  }
  return value;
}

export function assertMotionAllowed(action, { executionMode, executionModes, simulated = false } = {}) {
  // 未关联 run 的旧入口：维持既有行为，不擅自锁死示教与手动操作。
  const modes = Array.isArray(executionModes)
    ? executionModes
    : (executionMode === undefined || executionMode === null ? activeRunModes() : [executionMode]);
  if (modes.length === 0 || !MOTION_ACTIONS.includes(action)) return;
  for (const mode of modes) {
    if (!EXECUTION_MODES.includes(mode)) {
      throw new ExecutionModeError('EXECUTION_MODE_UNKNOWN', '执行模式未知，禁止下发机器人运动指令');
    }
    if (mode === 'validation') {
      throw new ExecutionModeError('EXECUTION_MODE_BLOCKED', '算法验证模式禁止机器人运动');
    }
    if (mode === 'sim' && !simulated) {
      throw new ExecutionModeError('EXECUTION_SIM_NOT_ACTIVE', '仿真模式未激活真实运动适配层，禁止下发运动指令');
    }
    if (mode === 'real' && simulated) {
      throw new ExecutionModeError('EXECUTION_REAL_MISMATCH', '真机模式不能连接仿真适配器');
    }
  }
}
