// v0.3 §6：算子流 API（目录 / 版本化 CRUD / 编译 / 运行 / 单算子测试）。
// 运行复用既有 pipelineEngine + tracedStep 链路；flow 以独立 mode 落 algorithm_runs，不新增 RUN_PLANS 键。

import express from 'express';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../db/database.js';
import { createOperatorFlowModel, FlowError } from '../db/operatorFlowModel.js';
import { CatalogError } from '../db/productionModel.js';
import { RunError } from '../db/algorithmRunModel.js';
import { catalogSnapshot, FLOW_MODE, FLOW_MODES, getOperator, implOf, isRunnableInFlow } from '../services/operatorCatalog.js';
import { compileGraph, validateParams, implRunOptions } from '../services/flowCompiler.js';
import { getStageHandler, STAGE_LABELS } from '../services/stageRegistry.js';
import { requireRole } from '../middleware/permissions.js';
import { algorithmRuns, tracedStep } from './algorithmRunRoutes.js';
import { startRunOnce } from '../services/runOrchestrator.js';
import { normalizeExecutionMode, ExecutionModeError } from '../services/executionMode.js';
import { algorithmImageInputs } from '../services/algorithmImageInputs.js';
import { isAlgorithmRunId } from '../services/algorithmHistory.js';
import { listPresetScenes } from '../services/planningService.js';
import * as captureService from '../services/captureService.js';
import * as visionModel from '../db/visionModel.js';
import * as modelModel from '../db/modelModel.js';

const router = express.Router();
export const operatorFlows = createOperatorFlowModel(createDatabase(process.env.IPRIS_OPERATOR_FLOWS_DB || 'operator_flows.db'));
const flows = operatorFlows;
const roles = requireRole('admin', 'operator', 'engineer');
const authorRoles = requireRole('admin', 'engineer');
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

async function getAllowedDetectionModels() {
  const models = await modelModel.getModelsByType('detection').catch(() => []);
  const names = ['yolo26', 'OARS-net', 'XNet'];
  for (const m of models || []) {
    if (m?.name && !names.includes(m.name)) names.push(m.name);
  }
  return names;
}

const compileOf = async graph => {
  const allowedModels = await getAllowedDetectionModels();
  return compileGraph({
    nodes: graph.nodes,
    edges: graph.edges,
    modes: Array.isArray(graph.modes) ? graph.modes : ['validation']
  }, { allowedModels });
};

const idOf = req => {
  const id = req.params.id;
  if (typeof id !== 'string' || !/^[a-f\d-]{36}$/i.test(id)) throw new FlowError(400, '算子流编号无效');
  return id;
};

router.use(roles, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// 目录：目录 + 模式白名单（前端画布与表单的单一事实来源）。
router.get('/catalog', handle(async (_req, res) => ok(res, catalogSnapshot())));

// 动态枚举：真实场景、已注册检测模型（含可检测类别详情）、激活标定及最近可用 RGB-D 观测。
router.get('/options', handle(async (_req, res) => {
  const [models, simCalib, allCalibs] = await Promise.all([
    modelModel.getModelsByType('detection').catch(() => []),
    visionModel.getActiveCalibration('sim-camera-0').catch(() => null),
    visionModel.getVersions().catch(() => [])
  ]);
  const modelNames = ['yolo26', 'OARS-net'];
  const modelDetails = [];

  // 关联读取 training.db 补齐训练产出模型的类别列表
  const tDb = createDatabase('training.db');
  const parseArr = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { const arr = JSON.parse(raw); return Array.isArray(arr) ? arr : []; } catch { return []; }
  };

  try {
    for (const m of models || []) {
      if (!m?.name) continue;
      if (!modelNames.includes(m.name)) modelNames.push(m.name);
      let classNames = parseArr(m.class_names);
      let valMap = null;
      if (m.training_session_id != null) {
        const tm = await new Promise(r => tDb.get(
          'SELECT class_names FROM trained_models WHERE training_session_id = ? ORDER BY id DESC LIMIT 1',
          [m.training_session_id],
          (_e, row) => r(row || null)
        ));
        const ts = await new Promise(r => tDb.get(
          'SELECT class_names, val_map FROM training_sessions WHERE id = ? LIMIT 1',
          [m.training_session_id],
          (_e, row) => r(row || null)
        ));
        if (classNames.length === 0) {
          classNames = parseArr(tm?.class_names).length > 0 ? parseArr(tm?.class_names) : parseArr(ts?.class_names);
        }
        if (ts?.val_map != null) valMap = Number(ts.val_map);
      }
      const lowerText = `${m.model_variant || ''} ${m.name}`.toLowerCase();
      const boxFormat = (lowerText.includes('obb') || lowerText.includes('oars') || lowerText.includes('xnet')) ? 'OBB' : 'HBB';
      modelDetails.push({
        name: m.name,
        box_format: boxFormat,
        class_names: classNames,
        num_classes: classNames.length || Number(m.num_classes || 0),
        val_map: valMap,
        is_active: m.is_active === 1
      });
    }
  } finally {
    tDb.close();
  }

  ok(res, {
    models: modelNames,
    modelDetails,
    scenes: listPresetScenes(),
    simCalibrationActive: Boolean(simCalib),
    simCalibrationId: simCalib?.id ?? null,
    calibrations: (allCalibs || []).slice(0, 20).map(c => ({
      id: c.id,
      cameraKey: c.camera_key,
      version: c.version,
      active: Boolean(c.is_active)
    })),
    recentCaptures: captureService.listRecentCaptures(10)
  });
}));

// 一键仿真 RGB-D 抓帧（纯仿真验证输入，不触碰真实设备、不篡改标定库）。
router.post('/sim-capture', handle(async (req, res) => {
  const seed = Number.isFinite(Number(req.body?.seed)) ? Number(req.body.seed) : Math.floor(Date.now() % 10000);
  const captured = await captureService.captureColorDepth({
    camera: { index: 0, type: 'webcam' },
    simulate: true,
    operator: req.user?.username || '',
    seed
  });
  ok(res, {
    id: captured.id,
    cameraKey: captured.cameraKey,
    simulated: true,
    calibrationId: captured.calibrationId ?? null,
    quality: captured.quality ?? null,
    sampledAt: captured.sampledAt ?? null
  });
}));

// 草稿预编译：不落库，返回实时校验报告，供画布高亮报错节点与连线。
router.post('/compile-preview', handle(async (req, res) => {
  const graph = graphOf(req);
  const compiled = await compileOf(graph);
  ok(res, { valid: compiled.valid, report: compiled.report, recipe: compiled.recipe });
}));

// 已发布算子流列表：供算法监控（含操作员）选择并运行。
router.get('/published', handle(async (_req, res) => ok(res, await flows.listPublished())));

// 列表：每个名称的最新版本。
router.get('/', handle(async (req, res) => ok(res, await flows.list(owner(req)))));

// 保存：服务端自动编译，报告与配方随版本固化；编译失败也保存（便于回读问题图），但 recipe_valid=0。
router.post('/', handle(async (req, res) => {
  const name = req.body?.name;
  const graph = graphOf(req);
  const compiled = await compileOf(graph);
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
  const compiled = await compileOf(flow.graph);
  const updated = await flows.updateCompile(flow.id, owner(req), {
    recipe: compiled.recipe, report: compiled.report, recipeValid: compiled.valid
  });
  ok(res, { ...updated, report: compiled.report });
}));

router.delete('/:id', handle(async (req, res) => {
  ok(res, await flows.archive(idOf(req), owner(req)));
}));

router.post('/:id/publish', authorRoles, handle(async (req, res) => {
  ok(res, await flows.publish(idOf(req), owner(req)));
}));

router.post('/:id/unpublish', authorRoles, handle(async (req, res) => {
  ok(res, await flows.unpublish(idOf(req), owner(req)));
}));

// 发起运行：recipe_valid 才允许；已发布算子流允许所有授权角色运行，个人草稿仅创建者可运行。
router.post('/:id/run', handle(async (req, res) => {
  const flow = await flows.get(idOf(req));
  if (!flow || (flow.owner !== owner(req) && !flow.published)) throw new FlowError(404, '算子流不存在');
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
  if (!(await modelModel.isValidDetectionModel(model))) throw new FlowError(400, `算子流检测模型无效: ${model}`);

  const captureOnly = typeof captureId === 'string' && captureId.trim().length > 0;
  const ref = req.body.productionRef;
  let production;
  if (ref !== undefined) {
    if (!ref || !Number.isSafeInteger(ref.recipeId) || !Number.isSafeInteger(ref.partId) ||
        !flow.published || mode !== 'validation' || captureOnly) throw new FlowError(400, '工艺配方视觉测试需使用已发布的视觉流和图像输入');
    try {
      const resolved = await req.app.locals.productionCatalog.resolveRule(ref.recipeId, ref.partId);
      const visual = resolved.recipe.spec.visualFlow;
      if (visual?.id !== flow.id || visual?.version !== flow.version) throw new FlowError(409, '视觉算子流与配方绑定版本不一致，请更新配方');
      production = resolved.production;
    } catch (error) {
      if (error instanceof CatalogError) throw new FlowError(error.status, error.message);
      throw error;
    }
  }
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
    requestId, mode: FLOW_MODE, model, ...locked, parameters, production,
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

// 链式单算子测试：仅计算层，source='flow-test' 与正式 run 隔离；结果走既有 evidence 链路。
// 支持全部 6 个 M1 算子（detect / select / segment / grasp_plan / ik / path_plan）：
// 上游算子测试通过后，下游携带同一 runId 接力执行，并复用上游产物与锁定的输入帧。
router.post('/:id/test/:op', handle(async (req, res) => {
  const isDraft = req.params.id === 'draft';
  const flow = isDraft ? null : await flows.getOwned(idOf(req), owner(req));
  const opId = req.params.op;
  const op = getOperator(opId);
  if (!op || !isRunnableInFlow(opId)) throw new FlowError(400, '该算子不支持单算子测试');
  const implId = req.body?.impl;
  const implDef = implOf(opId, implId);
  if (!implDef) throw new FlowError(400, '算法实现无效');
  const allowedModels = await getAllowedDetectionModels();
  const { params, errors } = validateParams(opId, implId, req.body?.params, { allowedModels });
  if (errors.length) throw new FlowError(400, errors[0].message);
  const handler = getStageHandler(opId);
  if (!handler) throw new FlowError(400, '该算子暂无执行处理器');

  const { input, camera, captureId, maskBase64, maskArtifactId, runId: incomingRunId, planStages: rawPlanStages } = req.body ?? {};
  const cleanCaptureId = typeof captureId === 'string' && captureId.trim() ? captureId.trim() : undefined;
  const runOptions = implRunOptions(opId, implId, params);
  const parametersPatch = {
    steps: { [STAGE_LABELS[opId]]: params },
    ...(runOptions.segmentMethod ? { segmentMethod: runOptions.segmentMethod } : {}),
    ...(maskBase64 !== undefined ? { maskBase64 } : {}),
    ...(maskArtifactId !== undefined ? { maskArtifactId } : {})
  };

  const downstreamOps = ['select', 'segment', 'ik', 'path_plan'];
  const useExistingSession = typeof incomingRunId === 'string' && incomingRunId.trim().length > 0 && opId !== 'detect';
  if (downstreamOps.includes(opId) && !useExistingSession) {
    throw new FlowError(400, '请先测试通过上游算子，再测试当前算子');
  }

  let runId;
  if (useExistingSession) {
    if (!isAlgorithmRunId(incomingRunId)) throw new FlowError(400, '测试会话编号无效');
    runId = incomingRunId;
    await algorithmRuns.prepareFlowTestStep(runId, owner(req), opId, {
      parametersPatch,
      ...(cleanCaptureId ? { captureId: cleanCaptureId } : {})
    });
    // 人工选择模式：切入 awaiting_selection，由前端弹出选点窗口后提交 /api/select-manual 完成该步。
    if (opId === 'select' && implId === 'manual') {
      await algorithmRuns.transition(runId, owner(req), 'awaiting_selection');
      return ok(res, {
        runId,
        source: 'flow-test',
        status: 'awaiting_selection',
        awaitingSelection: true,
        step: null,
        metrics: null,
        durationMs: 0,
        passedStages: ['detect']
      });
    }
  } else {
    const captureOnlyDetect = opId === 'detect' && Boolean(cleanCaptureId) && !input;
    if (opId === 'detect' && !input && !cleanCaptureId) {
      throw new FlowError(400, '目标检测测试需要样例、上传图像、实时相机或 RGB-D 观测');
    }
    if (opId === 'grasp_plan' && !cleanCaptureId) {
      throw new FlowError(400, '抓取点规划测试需要已有 RGB-D captureId');
    }
    const locked = (opId === 'detect' && !captureOnlyDetect)
      ? algorithmImageInputs.lockInput(owner(req), input, camera, 'monitor')
      : { camera: null, imageInput: null };
    const validatedPlan = Array.isArray(rawPlanStages)
      ? [...new Set(rawPlanStages.filter(stage => typeof stage === 'string' && isRunnableInFlow(stage)))]
      : [];
    const planStages = validatedPlan.includes(opId) ? validatedPlan : [opId];
    const requestId = randomUUID();
    const started = await algorithmRuns.start(owner(req), req.user.username, {
      requestId, mode: FLOW_MODE, model: runOptions.model ?? 'yolo26', ...locked,
      parameters: parametersPatch,
      source: 'flow-test', captureId: cleanCaptureId,
      executionMode: 'validation', orchestrated: false,
      flowId: flow?.id ?? 'draft', flowVersion: flow?.version ?? 1, planStages
    });
    runId = started.id;
  }

  // 复用正式 stage 入口（beginStep → handler → finishStep），行为与整条 run 完全一致。
  const stepReq = { user: req.user, body: { run_id: runId, step_request_id: randomUUID() } };
  const stepRes = {
    headersSent: false, statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.headersSent = true; return this; },
    set() { return this; }, send() { this.headersSent = true; return this; }
  };
  const t0 = Date.now();
  await tracedStep(opId, handler)(stepReq, stepRes);
  const detail = await algorithmRuns.detail(runId);
  const step = detail?.steps?.filter(item => item.stage === opId).at(-1) ?? detail?.steps?.at(-1) ?? null;
  const passedStages = [...new Set((detail?.steps ?? []).filter(item => item.status === 'succeeded').map(item => item.stage))];
  ok(res, {
    runId,
    source: 'flow-test',
    status: detail?.status ?? 'unknown',
    step: step ? { id: step.id, stage: step.stage, status: step.status, summary: step.summary ?? null, error: step.error, errorCode: step.error_code, hasImage: Boolean(step.has_image) } : null,
    metrics: step?.effective ?? null,
    durationMs: Date.now() - t0,
    passedStages
  });
}));

export default router;
