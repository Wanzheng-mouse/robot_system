// P0.3：控制器能力确认。当前系统只确认软件侧可用能力；真机运动/轨迹/安全能力未核实，保持禁用。

import { robotService } from './robotService.js';

export async function probeControllerCapability() {
  const state = robotService.getState();
  const simulated = Boolean(state?.simulated);
  const connected = Boolean(state?.connected);
  const realApproved = process.env.IPRIS_REAL_MOTION_APPROVED === '1' && connected && !simulated;
  return {
    simulated,
    connected,
    motion: connected || simulated,
    trajectory: false,
    verifiedRealSafety: false,
    realMotionApproved: false && realApproved,
    feedback: {
      gripperDi: false,
      force: false,
      visionRecheck: false
    },
    note: 'P0.3 仅开放仿真闭环；真机运动与轨迹能力尚未核实，不批准自动执行。'
  };
}
