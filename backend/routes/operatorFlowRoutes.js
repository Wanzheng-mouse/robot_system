// v0.3 §6：算子流 API（目录 / 版本化 CRUD / 编译 / 运行 / 单算子测试）。
// 运行复用既有 pipelineEngine + tracedStep 链路；flow 以独立 mode 落 algorithm_runs，不新增 RUN_PLANS 键。

import express from 'express';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../db/database.js';
import { createOperatorFlowModel, FlowError } from '../db/operatorFlowModel.js';
import { RunError } from '../db/algorithmRunModel.js';
import { catalogSnapshot, FLOW_MODE, FLOW_MODES, getOperator, implOf, isRunnableInFlow } from '../services/operatorCatalog.js';
import { compileGraph, validateParams, implRunOptions } from '../services/flowCompiler.js';
import { getStageHandler, STAGE_LABELS } from '../services/stageRegistry.js';
import { requireRole } from '../middleware/permissions.js';
import { algorithmRuns, tracedStep } from './algorithmRunRoutes.js';
import { startRunOnce } from '../services/runOrchestrator.js';
import { normalizeExecutionMode, ExecutionModeError } from '../services/executionMode.js';
import { algorithmImageInputs } from '../services/algorithmImageInputs.js';

const router = express.Router();
const flows = createOperatorFlowModel(createDatabase(process.env.IPRIS_OPERATOR_FLOWS_DB || 'operator_flows.db'));
const roles = requireRole('admin', 'operator', 'engineer');
const owner = req => String(req.user.id);

const handle = handler => async (req, res) => {
  try { await handler(req, res); }
  catch (error) {
    if (!(error instanceof FlowError) && !(error instanceof RunError)) console.error('[算子流]', error);
    const status = error instanceof FlowError ? error.status : error instanceof RunError ? error.status : 500;
    const message = error instanceof FlowError || error instanceof RunError ? error.message : '算子流操作失败，请稍后重试';
    if (!res.headersSent) res.status(status).json({ success: false, message });
  }
};
const ok = (res, data) => res.json({ success: true, data });
const MAX_GRAPH_BYTES = 256 * 1024;

const graphOf = req => {
  const graph = req.body?.graph;
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) throw new FlowError(400, '算子图数据无效');
  if (JSON.stringify(graph).length > MAX_GRAPH_BYTES) throw new FlowError(400, '算子图数据过大');
  return graph;
};

const compileOf = graph => compileGraph({
  nodes: graph.nodes,
  edges: graph.edges,
  modes: Array.isArray(graph.modes) ? graph.modes : ['validation']
});

const idOf = req => {
  const id = req.params.id;
  if (typeof id !== 'string' || !/^[a-f\d-]{36}$/i.test(id)) throw new FlowError(400, '算子流编号无效');
  return id;
};

router.use(roles, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// 目录：目录 + 模式白名单（前端画布与表单的单一事实来源）。
router.get('/catalog', handle(async (_req, res) => ok(res, catalogSnapshot())));

// 草稿预编译：不落库，返回实时校验报告，供画布高亮报错节点与连线。
router.post('/compile-preview', handle(async (req, res) => {
  const graph = graphOf(req);
  const compiled = compileOf(graph);
  ok(res, { valid: compiled.valid, report: compiled.report, recipe: compiled.recipe });
}));

// 列表：每个名称的最新版本。
router.get('/', handle(async (req, res) => ok(res, await flows.list(owner(req)))));

// 保存：服务端自动编译，报告与配方随版本固化；编译失败也保存（便于回读问题图），但 recipe_valid=0。
router.post('/', handle(async (req, res) => {
  const name = req.body?.name;
  const graph = graphOf(req);
  const compiled = compileOf(graph);
  const saved = await flows.save(owner(req), {
    name, graph,
    recipe: compiled.recipe, report: compiled.report, recipeValid: compiled.valid
  });
  ok(res, { ...saved, report: compiled.report });
}));

router.get('/:id/versions', handle(async (req, res) => {
  const flow = await flows.getOwned(idOf(req), owner(req));
  const versions = await flows.versions(owner(req), flow.name);
  ok(res, versions.map(item => ({
    id: item.id, name: item.name, version: item.version,
    recipeValid: item.recipeValid, status: item.status,
    createdAt: item.createdAt, updatedAt: item.updatedAt
  })));
}));

router.get('/:id', handle(async (req, res) => {
  const flow = await flows.getOwned(idOf(req), owner(req));
  ok(res, flow);
}));

// 重新编译（改图未保存时的即时校验）。
router.post('/:id/compile', handle(async (req, res) => {
  const flow = await flows.getOwned(idOf(req), owner(req));
  const compiled = compileOf(flow.graph);
  const updated = await flows.updateCompile(flow.id, owner(req), {
    recipe: compiled.recipe, report: compiled.report, recipeValid: compiled.valid
  });
  ok(res, { ...updated, report: compiled.report });
}));

router.delete('/:id', handle(async (req, res) => {
  ok(res, await flows.archive(idOf(req), owner(req)));
}));

// 发起运行：recipe_valid 才允许；模式必须在配方白名单内；real 由 normalizeExecutionMode + 白名单双拒。
router.post('/:id/run', handle(async (req, res) => {
  const flow = await flows.getOwned(idOf(req), owner(req));
  if (!flow.recipeValid || !flow.recipe) throw new FlowError(409, '算子流尚未通过编译校验，不能发起运行');
  const { requestId, executionMode, input, camera, captureId, maskBase64, maskArtifactId } = req.body ?? {};
  if (typeof requestId !== 'string' || !/^[a-z\d-]{8,64}$/i.test(requestId)) throw new FlowError(400, '请求编号无效');
  let mode;
  try { mode = normalizeExecutionMode(executionMode); }
  catch (error) {
    if (error instanceof ExecutionModeError) throw new FlowError(400, error.message);
    throw error;
  }
  const allowedModes = flow.recipe.modes ?? FLOW_MODES;
  if (!allowedModes.includes(mode)) throw new FlowError(400, `该算子流不允许 ${mode} 模式运行`);
  const model = flow.recipe.runOptions?.model ?? 'yolo26';
  if (!['yolo26', 'XNet'].includes(model)) throw new FlowError(400, '算子流检测模型无效');

  const captureOnly = typeof captureId === 'string' && captureId.trim().length > 0;
  const locked = captureOnly
    ? { camera: null, imageInput: null }
    : algorithmImageInputs.lockInput(owner(req), input, camera, 'monitor');

  const steps = {};
  for (const step of flow.recipe.steps) {
    steps[STAGE_LABELS[step.stage]] = step.params ?? {};
  }
  const parameters = {
    steps,
    ...(flow.recipe.runOptions?.segmentMethod ? { segmentMethod: flow.recipe.runOptions.segmentMethod } : {}),
    ...(maskBase64 !== undefined ? { maskBase64 } : {}),
    ...(maskArtifactId !== undefined ? { maskArtifactId } : {})
  };
  const started = await algorithmRuns.start(owner(req), req.user.username, {
    requestId, mode: FLOW_MODE, model, ...locked, parameters,
    source: 'monitor', captureId: captureOnly ? captureId : undefined,
    executionMode: mode, orchestrated: true,
    flowId: flow.id, flowVersion: flow.version, recipe: flow.recipe,
    planStages: flow.recipe.steps.map(step => step.stage)
  });
  const persisted = await algorithmRuns.detail(started.id);
  startRunOnce({
    algorithmRuns, tracedStep, runId: started.id, persistedMode: persisted?.execution_mode ?? mode,
    owner: owner(req), user: req.user,
    selectionMode: flow.recipe.runOptions?.selectionMode ?? 'auto',
    segmentMethod: flow.recipe.runOptions?.segmentMethod
  });
  ok(res, { id: started.id, status: started.status, executionMode: mode, flowId: flow.id, flowVersion: flow.version });
}));

// 单算子测试：仅计算层，source='flow-test' 与正式 run 隔离；结果走既有 evidence 链路。
// 一期支持 detect / select / segment（离线样例输入）与 grasp_plan（需已有 captureId）。
router.post('/:id/test/:op', handle(async (req, res) => {
  const flow = await flows.getOwned(idOf(req), owner(req));
  const opId = req.params.op;
  const op = getOperator(opId);
  if (!op || !isRunnableInFlow(opId)) throw new FlowError(400, '该算子不支持单算子测试');
  const implId = req.body?.impl;
  const implDef = implOf(opId, implId);
  if (!implDef) throw new FlowError(400, '算法实现无效');
  const { params, errors } = validateParams(opId, implId, req.body?.params);
  if (errors.length) throw new FlowError(400, errors[0].message);
  const handler = getStageHandler(opId);
  if (!handler) throw new FlowError(400, '该算子暂无执行处理器');

  const imageStages = ['detect']; // 一期：仅检测可用离线样例独立测试；其余算子依赖上游产物
  const { input, camera, captureId, maskBase64, maskArtifactId } = req.body ?? {};
  if (imageStages.includes(opId) && !input) throw new FlowError(400, '该算子测试需要样例或上传图像输入');
  if (opId === 'grasp_plan' && !(typeof captureId === 'string' && captureId)) throw new FlowError(400, '抓取点规划测试需要已有 captureId');
  if (!imageStages.includes(opId) && opId !== 'grasp_plan') {
    throw new FlowError(400, '该算子的单算子测试需要上游产物（检测框/选定目标/掩码/候选/关节解），一期暂不支持，请运行整条算子流验证');
  }

  const locked = imageStages.includes(opId)
    ? algorithmImageInputs.lockInput(owner(req), input, camera, 'monitor')
    : { camera: null, imageInput: null };
  const runOptions = implRunOptions(opId, implId, params);
  const requestId = randomUUID();
  const started = await algorithmRuns.start(owner(req), req.user.username, {
    requestId, mode: FLOW_MODE, model: runOptions.model ?? 'yolo26', ...locked,
    parameters: {
      steps: { [STAGE_LABELS[opId]]: params },
      ...(runOptions.segmentMethod ? { segmentMethod: runOptions.segmentMethod } : {}),
      ...(maskBase64 !== undefined ? { maskBase64 } : {}),
      ...(maskArtifactId !== undefined ? { maskArtifactId } : {})
    },
    source: 'flow-test', captureId: typeof captureId === 'string' ? captureId : undefined,
    executionMode: 'validation', orchestrated: true,
    flowId: flow.id, flowVersion: flow.version, planStages: [opId]
  });

  // 复用正式 stage 入口（beginStep → handler → finishStep），行为与整条 run 完全一致。
  const stepReq = { user: req.user, body: { run_id: started.id, step_request_id: randomUUID() } };
  const stepRes = {
    headersSent: false, statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.headersSent = true; return this; },
    set() { return this; }, send() { this.headersSent = true; return this; }
  };
  const t0 = Date.now();
  await tracedStep(opId, handler)(stepReq, stepRes);
  const detail = await algorithmRuns.detail(started.id);
  const step = detail?.steps?.at(-1) ?? null;
  ok(res, {
    runId: started.id,
    source: 'flow-test',
    status: detail?.status ?? 'unknown',
    step: step ? { id: step.id, stage: step.stage, status: step.status, error: step.error, errorCode: step.error_code, hasImage: Boolean(step.has_image) } : null,
    metrics: step?.effective ?? null,
    durationMs: Date.now() - t0
  });
}));

export default router;
