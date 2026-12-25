// v0.3 算子流：目录与编译器纯逻辑测试（不依赖 sqlite，可在任意环境运行）。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compileGraph, validateParams, FLOW_ERRORS } from '../services/flowCompiler.js';
import {
  OPERATOR_CATALOG, catalogStageIds, knownStages, getOperator, defaultParams, catalogSnapshot
} from '../services/operatorCatalog.js';
import { listPresetScenes, resolveScene, solveIK, planJointPath } from '../services/planningService.js';

const edge = (id, from, fromHandle, to, toHandle, type = 'flow') => ({
  edgeId: id, type, from: { nodeId: from, handle: fromHandle }, to: { nodeId: to, handle: toHandle }
});
const node = (nodeId, op, impl, params = {}) => ({ nodeId, op, impl, params });

const chainGraph = () => ({
  contract: 'operator-graph/v0',
  modes: ['validation'],
  nodes: [
    node('n1', 'detect', 'yolo'),
    node('n2', 'select', 'auto'),
    node('n3', 'segment', 'sam'),
    node('n4', 'grasp_plan', 'cand')
  ],
  edges: [
    edge('e1', 'n1', 'boxes', 'n2', 'boxes'),
    edge('e2', 'n2', 'target', 'n3', 'target'),
    edge('e3', 'n3', 'mask', 'n4', 'mask')
  ]
});

const codesOf = report => report.errors.map(item => item.code);

test('目录：M1+M4 可编排算子与 stageRegistry 对齐，动作类算子不入画布', () => {
  const canvas = OPERATOR_CATALOG.filter(op => op.canvas);
  assert.equal(canvas.length, 10);
  const runnable = catalogStageIds();
  assert.deepEqual(
    runnable.sort(),
    ['detect', 'grasp_plan', 'ik', 'path_plan', 'pose', 'pose_refine', 'segment', 'select', 'view_align', 'view_match']
  );
  for (const stage of runnable) assert.ok(knownStages().includes(stage), stage);
  assert.equal(getOperator('grasp').action, true);
  assert.equal(getOperator('place').canvas, false);
  const grasp = defaultParams('grasp_plan', 'cand');
  assert.equal(grasp.gripperMinWidthMm, 10);
  assert.equal(grasp.gripperMaxWidthMm, 80);
  assert.equal(grasp.approachDistanceMm, 80);
  assert.equal(grasp.minAreaPx, 800);
  const detect = defaultParams('detect', 'yolo');
  assert.equal(detect.conf, 0.25);
  assert.equal(detect.iou, 0.45);
  assert.equal(detect.max_det, 300);
});

test('目录快照：不泄露内部实现标记，real 不出现在模式白名单', () => {
  const snapshot = catalogSnapshot();
  assert.deepEqual(snapshot.modes, ['validation', 'sim']);
  assert.equal(snapshot.flowMode, '算子流');
  for (const op of snapshot.operators) {
    for (const impl of op.impls) {
      assert.equal(impl.segmentMethod, undefined);
      assert.equal(impl.selectionMode, undefined);
    }
  }
});

test('编译：合法链路生成有序配方（含运行级选项）', () => {
  const { valid, recipe, report } = compileGraph(chainGraph());
  assert.equal(valid, true, JSON.stringify(report));
  assert.deepEqual(recipe.steps.map(step => step.stage), ['detect', 'select', 'segment', 'grasp_plan']);
  assert.equal(recipe.runOptions.segmentMethod, 'SAM');
  assert.equal(recipe.runOptions.selectionMode, 'auto');
  assert.equal(recipe.runOptions.model, 'yolo26');
  assert.equal(recipe.replan, null);
});

test('编译：非法图逐类拒绝', () => {
  const typed = chainGraph();
  typed.edges[1] = edge('e2', 'n1', 'boxes', 'n3', 'target');
  assert.ok(codesOf(compileGraph(typed).report).includes(FLOW_ERRORS.PORT_TYPE_MISMATCH));

  const missing = chainGraph();
  missing.edges = missing.edges.filter(item => item.edgeId !== 'e2');
  assert.ok(codesOf(compileGraph(missing).report).includes(FLOW_ERRORS.REQUIRED_INPUT_MISSING));

  const unknownParam = chainGraph();
  unknownParam.nodes[0].params = { nope: 1 };
  assert.ok(codesOf(compileGraph(unknownParam).report).includes(FLOW_ERRORS.UNKNOWN_PARAM));

  const outOfRange = chainGraph();
  outOfRange.nodes[0].params = { conf: 2 };
  assert.ok(codesOf(compileGraph(outOfRange).report).includes(FLOW_ERRORS.PARAM_OUT_OF_RANGE));

  const real = chainGraph();
  real.modes = ['real'];
  assert.ok(codesOf(compileGraph(real).report).includes(FLOW_ERRORS.MODE_NOT_ALLOWED));

  const replan = chainGraph();
  replan.edges.push(edge('e9', 'n4', 'candidates', 'n3', 'mask', 'replan'));
  assert.ok(codesOf(compileGraph(replan).report).includes(FLOW_ERRORS.REPLAN_OVERFLOW));

  const dup = chainGraph();
  dup.nodes.push(node('n5', 'detect', 'yolo'));
  assert.ok(codesOf(compileGraph(dup).report).includes(FLOW_ERRORS.DUPLICATE_STAGE));

  const m4Graph = {
    contract: 'operator-graph/v0',
    modes: ['validation'],
    nodes: [
      node('g1', 'grasp_plan', 'cand'),
      node('va', 'view_align', 'align'),
      node('vm', 'view_match', 'match'),
      node('pr', 'pose_refine', 'refine', { replanBudget: 2 }),
      node('ik', 'ik', 'jac'),
      node('pp', 'path_plan', 'interp')
    ],
    edges: [
      edge('e1', 'g1', 'candidates', 'pr', 'candidates'),
      edge('e2', 'va', 'viewPlan', 'vm', 'viewPlan'),
      edge('e3', 'vm', 'viewMatch', 'pr', 'viewMatch'),
      edge('e4', 'pr', 'candidates', 'ik', 'cands'),
      edge('e5', 'ik', 'joints', 'pp', 'joints')
    ]
  };
  assert.equal(compileGraph(m4Graph).valid, true);

  const action = chainGraph();
  action.nodes.push(node('n7', 'grasp', 'x'));
  action.edges.push(edge('e8', 'n4', 'candidates', 'n7', 'planRef'));
  assert.ok(codesOf(compileGraph(action).report).includes(FLOW_ERRORS.ACTION_NOT_ALLOWED));

  const cyc = chainGraph();
  cyc.nodes.push(node('n8', 'ik', 'jac'), node('n9', 'path_plan', 'interp'));
  cyc.edges.push(edge('e6', 'n4', 'candidates', 'n8', 'cands'));
  cyc.edges.push(edge('e7', 'n8', 'joints', 'n9', 'joints'));
  cyc.edges.push(edge('e10', 'n9', 'traj', 'n8', 'cands'));
  assert.ok(codesOf(compileGraph(cyc).report).includes(FLOW_ERRORS.CYCLE_DETECTED));
});

test('编译：自环被 CYCLE_DETECTED 拒绝（环检测先于端口校验）', () => {
  const self = {
    modes: ['validation'],
    nodes: [node('n1', 'detect', 'yolo'), node('n2', 'select', 'auto')],
    edges: [
      edge('e1', 'n1', 'boxes', 'n2', 'boxes'),
      edge('e2', 'n1', 'boxes', 'n1', 'image')
    ]
  };
  assert.ok(codesOf(compileGraph(self).report).includes(FLOW_ERRORS.CYCLE_DETECTED));
});

test('单算子参数校验与编译共用规则', () => {
  assert.equal(validateParams('detect', 'yolo', { conf: 0.3 }).errors.length, 0);
  assert.ok(validateParams('detect', 'yolo', { conf: 9 }).errors.length > 0);
  assert.equal(validateParams('pose', 'fit', {}).errors.length, 0);
  assert.equal(validateParams('pose_refine', 'refine', { replanBudget: 2 }).errors.length, 0);
  assert.equal(validateParams('detect', 'nope', {}).errors[0].code, FLOW_ERRORS.UNKNOWN_IMPL);
});

test('编译：生成显式 joins 上游依赖（按拓扑顺序）', () => {
  const { valid, recipe } = compileGraph(chainGraph());
  assert.equal(valid, true);
  assert.deepEqual(recipe.steps.map(step => step.joins), [[], ['s1'], ['s2'], ['s3']]);
});

test('编译：六节点完整感知到路径规划链路产出有序配方与 joins', () => {
  const full = chainGraph();
  full.nodes.push(node('n5', 'ik', 'jac'), node('n6', 'path_plan', 'interp'));
  full.edges.push(
    edge('e4', 'n4', 'candidates', 'n5', 'cands'),
    edge('e5', 'n5', 'joints', 'n6', 'joints')
  );
  const { valid, recipe } = compileGraph(full);
  assert.equal(valid, true);
  assert.deepEqual(recipe.steps.map(step => step.stage), ['detect', 'select', 'segment', 'grasp_plan', 'ik', 'path_plan']);
  assert.deepEqual(recipe.steps[4].joins, ['s4']);
  assert.deepEqual(recipe.steps[5].joins, ['s5']);
});

test('M1：目录 path_plan 预设场景与 planningService 真实几何一致且可规划', async () => {
  const pathOp = getOperator('path_plan');
  const sceneParam = pathOp.impls[0].params.find(p => p.key === 'scene');
  const presetIds = listPresetScenes().map(s => s.id);
  assert.deepEqual(sceneParam.options, presetIds);
  assert.equal(pathOp.impls[0].params.some(p => p.key === 'coll'), false);
  const scene = resolveScene('empty_workspace');
  assert.equal(scene.id, 'empty_workspace');
  assert.ok(Array.isArray(scene.boxes));
  const planned = await planJointPath([0, 0, 0, 0, 0, 0], [0.2, -0.2, 0.3, 0, 0.2, 0], { scene, samples: 12 });
  assert.equal(planned.success, true);
  assert.equal(planned.trajectory.sceneId, 'empty_workspace');
  assert.ok(planned.trajectory.waypoints.length >= 2);
});

test('M1：IK 参数 maxIterations / positionTolMm / seed 真实透传到 Python 求解器', async () => {
  const res = await solveIK(
    { positionBaseMm: [320, 0, 260], orientationDeg: { rx: 180, ry: 0, rz: 0 } },
    { seed: 'low_elbow', maxIterations: 180, positionTolMm: 1.5 }
  );
  assert.equal(res.success, true);
  assert.equal(res.maxIterations, 180);
  assert.equal(res.positionTolMm, 1.5);
  assert.equal(res.joints.length, 6);
});
