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

// 内置仿真预设场景（真实版本化几何定义，供算子流与规划验证按 ID 解析）
export const PRESET_SCENES = Object.freeze({
  empty_workspace: Object.freeze({
    id: 'empty_workspace',
    version: '1',
    label: '空工作区（无障碍）',
    boxes: []
  }),
  single_obstacle: Object.freeze({
    id: 'single_obstacle',
    version: '1',
    label: '中央低矮障碍',
    boxes: [{ id: 'obs_center', min: [0.18, -0.06, 0.0], max: [0.30, 0.06, 0.22] }]
  }),
  side_barrier: Object.freeze({
    id: 'side_barrier',
    version: '1',
    label: '侧方料框隔板',
    boxes: [{ id: 'obs_side', min: [0.22, 0.14, 0.0], max: [0.55, 0.22, 0.36] }]
  })
});

export const IK_SEED_PRESETS = Object.freeze({
  home: [0, 0, 0, 0, 0, 0],
  low_elbow: [0, -0.4, 0.8, 0, 1.0, 0],
  high_elbow: [0, 0.4, -0.8, 0, 1.0, 0]
});

export function listPresetScenes() {
  return Object.values(PRESET_SCENES).map(({ id, version, label, boxes }) => ({
    id, version, label, obstacleCount: boxes.length
  }));
}

export function resolveScene(sceneOrId) {
  if (!sceneOrId) return null;
  if (typeof sceneOrId === 'string') {
    const preset = PRESET_SCENES[sceneOrId];
    return preset ? { id: preset.id, version: preset.version, boxes: preset.boxes } : null;
  }
  return typeof sceneOrId === 'object' ? sceneOrId : null;
}

export const solveIK = (target, { seed, maxIterations, positionTolMm } = {}) => {
  const resolvedSeed = typeof seed === 'string' ? IK_SEED_PRESETS[seed] : seed;
  return run(IK_SCRIPT, { target, seed: resolvedSeed, maxIterations, positionTolMm });
};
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
