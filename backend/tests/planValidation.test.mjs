import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  forwardKinematics, solveIK, planJointPath, replayTrajectory, checkJointPath, trajectoryHash
} from '../services/planningService.js';

const scene = (id = 'sim-cell', version = '1', boxes = []) => ({ id, version, boxes });

test('阶段 C：正运动学与逆解对已知关节可逆', async () => {
  const joints = [0, -0.4, 0.8, 0, 1.0, 0];
  const frame = await forwardKinematics(joints);
  const result = await solveIK({
    positionBaseMm: frame.position,
    orientationDeg: frame.orientationDeg
  }, { seed: joints });
  assert.equal(result.success, true);
  assert.ok(result.positionErrorMm < 0.01);
  assert.ok(result.orientationErrorRad < 0.001);
});

test('阶段 C：奇异逆解不得返回成功', async () => {
  const frame = await forwardKinematics([0, 0, 0, 0, 0, 0]);
  const result = await solveIK({
    positionBaseMm: frame.position,
    orientationDeg: frame.orientationDeg
  }, { seed: [0, 0, 0, 0, 0, 0] });
  assert.equal(result.success, false);
  assert.equal(result.reason, 'IK_SINGULAR');
});

test('阶段 C：确定性轨迹同版本可回放，篡改或换场景失败', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  assert.equal(goal.success, true);
  const planned = await planJointPath(undefined, goal.joints, { scene: scene() });
  assert.equal(planned.success, true);
  assert.equal(await replayTrajectory(planned.trajectory, scene()), true);
  const tampered = { ...planned.trajectory, minClearanceMm: 999 };
  assert.equal(await replayTrajectory(tampered, scene()), false);
  assert.equal(await replayTrajectory(planned.trajectory, scene('sim-other', '2')), false);

  const changedModel = { ...planned.trajectory, robotModelId: 'other-model' };
  changedModel.hash = await trajectoryHash(changedModel);
  assert.equal(await replayTrajectory(changedModel, scene()), false);
});

test('阶段 C：缺少显式场景不得输出轨迹', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  const planned = await planJointPath(undefined, goal.joints, { scene: null });
  assert.equal(planned.success, false);
  assert.equal(planned.reason, 'SCENE_REQUIRED');
});

test('阶段 C：路径关节越限必须阻断', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  const outOfLimit = goal.joints.slice();
  outOfLimit[0] = 171 * Math.PI / 180;
  const planned = await planJointPath(undefined, outOfLimit, { scene: scene() });
  assert.equal(planned.success, false);
  assert.match(planned.reason, /JOINT_LIMIT_j1/);
});

test('阶段 C：中间障碍可生成确定性绕障轨迹', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  const startFrame = await forwardKinematics([0, -20 * Math.PI / 180, 35 * Math.PI / 180, 0, 55 * Math.PI / 180, 0]);
  const goalFrame = await forwardKinematics(goal.joints);
  const middle = startFrame.position.map((value, index) => (value + goalFrame.position[index]) / 2);
  const blockedScene = scene('sim-middle', '1', [{
    id: 'middle', min: middle.map(value => value - 60), max: middle.map(value => value + 60)
  }]);
  const planned = await planJointPath(undefined, goal.joints, { scene: blockedScene });
  assert.equal(planned.success, true);
  assert.equal(planned.trajectory.planner, 'sampled-via-v1');
  assert.equal(planned.trajectory.waypoints.length, 3);
  assert.equal(await replayTrajectory(planned.trajectory, blockedScene), true);
});

test('阶段 C：起终点无碰撞但中途完全堵塞时不输出轨迹', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  const startJoints = [0, -20 * Math.PI / 180, 35 * Math.PI / 180, 0, 55 * Math.PI / 180, 0];
  const startFrame = await forwardKinematics(startJoints);
  const goalFrame = await forwardKinematics(goal.joints);
  const boxes = [0.2, 0.35, 0.5].map((t, index) => {
    const center = startFrame.position.map((value, axis) => value + (goalFrame.position[axis] - value) * t);
    return { id: `wall-${index}`, min: center.map(value => value - 70), max: center.map(value => value + 70) };
  });
  const barrier = scene('sim-fully-blocked', '1', boxes);
  assert.equal((await checkJointPath(startJoints, startJoints, { scene: barrier })).safe, true);
  assert.equal((await checkJointPath(goal.joints, goal.joints, { scene: barrier })).safe, true);
  assert.equal((await checkJointPath(startJoints, goal.joints, { scene: barrier })).safe, false);
  const planned = await planJointPath(startJoints, goal.joints, { scene: barrier });
  assert.equal(planned.success, false);
  assert.equal(planned.reason, 'PATH_BLOCKED');
});

test('阶段 C：端点可达但起始关节碰撞时不输出可执行轨迹', async () => {
  const goal = await solveIK({ positionBaseMm: [520, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } });
  const startFrame = await forwardKinematics([0, -20 * Math.PI / 180, 35 * Math.PI / 180, 0, 55 * Math.PI / 180, 0]);
  const tip = startFrame.position;
  const blockedScene = scene('sim-blocked', '1', [{
    id: 'guard', min: tip.map(v => v - 20), max: tip.map(v => v + 20)
  }]);
  const planned = await planJointPath(undefined, goal.joints, { scene: blockedScene });
  assert.equal(planned.success, false);
  assert.equal(planned.reason, 'PATH_BLOCKED');
});
