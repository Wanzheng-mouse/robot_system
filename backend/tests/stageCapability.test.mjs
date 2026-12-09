import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  STAGES, RUN_PLANS, PLAN_LABELS, STAGE_LABELS, capabilities,
  getStage, getStageHandler, referencedStageIds
} from '../services/stageRegistry.js';
import { stageAvailability } from '../services/stageAvailability.js';

test('A 阶段：12 节点能力目录与历史运行计划分离', () => {
  assert.equal(Object.keys(STAGES).length, 12);
  assert.equal(Object.keys(STAGE_LABELS).length, 12);
  assert.deepEqual(Object.keys(RUN_PLANS), ['目标检测', '目标选择', '目标分割', '全流程自动', '抓取规划', '单视角计划验证', '多视角计划验证']);
  assert.deepEqual(referencedStageIds(), ['detect', 'select', 'segment', 'grasp_plan', 'pose', 'ik', 'path_plan', 'view_align', 'view_match', 'pose_refine']);
  assert.equal(PLAN_LABELS['全流程自动'], '视觉三步');
  assert.equal(PLAN_LABELS['多视角计划验证'], '多视角计划验证');
  assert.equal(STAGE_LABELS.grasp_plan, '抓取规划');
  assert.deepEqual(getStage('grasp_plan').aliases, ['抓取点选择']);
});

test('A/D 阶段：多视角节点已声明实现，仅在组合内运行', async () => {
  for (const id of ['view_align', 'view_match', 'pose_refine']) {
    assert.equal(getStage(id).implemented, true, id);
    assert.equal(getStage(id).availability, 'plan-only', id);
    // 处理器在导入路由后注册；隔离进程内尚为 null，能力门控仍成立。
    const availability = await stageAvailability(id);
    assert.equal(availability.implemented, true, id);
    assert.equal(availability.available, false, id);
    assert.match(availability.reason, /组合|计划验证/);
  }
  for (const id of ['pose', 'ik', 'path_plan']) {
    assert.equal(getStage(id).implemented, true, id);
  }
  assert.equal(getStage('grasp').availability, 'task-engine');
  assert.equal(getStage('place').availability, 'task-engine');
  const grasp = await stageAvailability('grasp');
  assert.equal(grasp.implemented, true);
  assert.equal(grasp.available, false);
  assert.match(grasp.reason, /任务引擎/);
});

test('A 阶段：能力接口返回 12 节点、计划标签和处理器状态', () => {
  const snapshot = capabilities();
  assert.equal(snapshot.stages.length, 12);
  assert.equal(snapshot.planLabels['全流程自动'], '视觉三步');
  assert.equal(typeof snapshot.stages.find(stage => stage.id === 'detect').hasHandler, 'boolean');
  assert.equal(snapshot.stages.find(stage => stage.id === 'pose').hasHandler, false);
});
