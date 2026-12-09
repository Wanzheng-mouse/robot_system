// P0.3：机器人运动前的软件安全准入。真机自动执行在 P0.3 不开放。
// 不替代控制器安全功能与硬件急停；仅约束软件侧能否下发运动。

import * as configModel from '../db/configModel.js';

export const SAFETY_ERRORS = Object.freeze([
  'SAFETY_VALIDATION_BLOCK', 'SAFETY_REAL_NOT_APPROVED', 'SAFETY_SIM_NOT_ACTIVE',
  'ROBOT_ESTOPPED', 'ROBOT_DISCONNECTED', 'ROBOT_BAD_POSE', 'ROBOT_OUT_OF_WORKSPACE'
]);

function safetyError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const finite = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function validateMotionPose(pose) {
  if (!Array.isArray(pose) || pose.length < 6 || pose.some(value => finite(value) === null)) {
    throw safetyError('ROBOT_BAD_POSE', '运动目标位姿无效');
  }
  return pose.map(Number);
}

export async function assertSafetyGate({ mode, state, pose, requirePose = false } = {}) {
  if (mode === 'validation') {
    throw safetyError('SAFETY_VALIDATION_BLOCK', '算法验证模式禁止机器人运动');
  }
  if (mode === 'real') {
    throw safetyError('SAFETY_REAL_NOT_APPROVED', 'P0.3 未开放真机自动执行');
  }
  if (mode === 'sim' && !state?.simulated) {
    throw safetyError('SAFETY_SIM_NOT_ACTIVE', '仿真执行需要仿真机器人适配器');
  }
  if (!state) throw safetyError('ROBOT_DISCONNECTED', '机器人状态不可用');
  if (state.estop) throw safetyError('ROBOT_ESTOPPED', '急停状态下禁止运动');
  if (!state.connected) throw safetyError('ROBOT_DISCONNECTED', '机械臂未连接');

  if (requirePose) {
    const position = validateMotionPose(pose);
    const cfg = await configModel.getConfig().catch(() => null);
    const safety = cfg?.data?.safety || {};
    const min = ['workspaceXMin', 'workspaceYMin', 'workspaceZMin'].map(key => finite(safety[key]));
    const max = ['workspaceXMax', 'workspaceYMax', 'workspaceZMax'].map(key => finite(safety[key]));
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) {
      const outside = position.slice(0, 3).some((value, index) => value < min[index] || value > max[index]);
      if (outside) throw safetyError('ROBOT_OUT_OF_WORKSPACE', '目标位姿超出工作空间');
    }
  }
  return { ok: true, mode, simulated: Boolean(state?.simulated) };
}
