import path from 'path';
import { fileURLToPath } from 'url';

import { runPythonJsonFile } from '../utils/pythonRunner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const PLANNING_DIR = path.join(PROJECT_ROOT, 'algorithm/planning');
const IK_SCRIPT = path.join(PLANNING_DIR, 'inverse_kinematics.py');
const FK_SCRIPT = path.join(PLANNING_DIR, 'forward_kinematics.py');
const PATH_SCRIPT = path.join(PLANNING_DIR, 'path_planning.py');

async function run(script, payload) {
  const response = await runPythonJsonFile(script, payload, { timeoutMs: 30000 });
  return response.result ?? response;
}

export const solveIK = (target, { seed } = {}) => run(IK_SCRIPT, { target, seed });
export const forwardKinematics = joints => run(FK_SCRIPT, { joints });
export const planJointPath = (start, goal, { scene, samples, requestTarget, targetVersion } = {}) =>
  run(PATH_SCRIPT, { mode: 'plan', start, goal, scene, samples, requestTarget, targetVersion });
export const checkJointPath = (start, goal, { scene, samples } = {}) =>
  run(PATH_SCRIPT, { mode: 'check', start, goal, scene, samples });
export const replayTrajectory = (trajectory, scene, { expectedTarget, targetToleranceMm } = {}) =>
  run(PATH_SCRIPT, { mode: 'replay', trajectory, scene, expectedTarget, targetToleranceMm })
    .then(result => result.replay);
export const trajectoryHash = trajectory => run(PATH_SCRIPT, { mode: 'hash', trajectory })
  .then(result => result.hash);
export const trajectoryFresh = (trajectory, target, toleranceMm = 2.0) =>
  run(PATH_SCRIPT, { mode: 'fresh', trajectory, target, toleranceMm });
// 消费侧 fail-closed 门控：currentTarget 为 { position, poseDeg?, version? } 或裸位置三元组；
// 数值非有限 / 缺目标 / 版本不一致 / 位置或姿态偏离当前目标即拒绝。
export const consumeTrajectory = (trajectory, scene, currentTarget, { targetToleranceMm = 2.0, orientationToleranceDeg = 2.0 } = {}) =>
  run(PATH_SCRIPT, { mode: 'consume', trajectory, scene, currentTarget, targetToleranceMm, orientationToleranceDeg });
