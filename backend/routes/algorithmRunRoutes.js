import express from 'express';
import { setInterval } from 'node:timers';
import { createDatabase } from '../db/database.js';
import { CatalogError } from '../db/productionModel.js';
import { resolveScene } from '../services/planningService.js';
import { createAlgorithmRunModel, RunError, RUN_PLANS, RUN_STATUSES, TRACE_RULE_VERSION, selectedRegion, stageCandidates } from '../db/algorithmRunModel.js';
import { requireRole } from '../middleware/permissions.js';
import { isAlgorithmRunId as isId, listAlgorithmHistory } from '../services/algorithmHistory.js';
import { algorithmImageInputs, ALGORITHM_IMAGE_INPUT_VERSION, IMAGE_UPLOAD_LIMIT, UPLOAD_MIMES } from '../services/algorithmImageInputs.js';
import { capabilities, STAGE_LABELS } from '../services/stageRegistry.js';
import { startRunOnce } from '../services/runOrchestrator.js';
import { normalizeExecutionMode, ExecutionModeError } from '../services/executionMode.js';
import { GRASP_INPUT_ERRORS } from '../services/graspService.js';
import { allStageAvailability } from '../services/stageAvailability.js';
import * as modelModel from '../db/modelModel.js';

const router = express.Router();
export const algorithmRuns = createAlgorithmRunModel(createDatabase(process.env.IPRIS_ALGORITHM_RUNS_DB || 'algorithm_runs.db'));
const roles = requireRole('admin', 'operator', 'engineer');
const owner = req => String(req.user.id);
let cleanupTimer;
export async function initAlgorithmRuns() {
  await algorithmRuns.sweep(true);
  cleanupTimer ??= setInterval(() => {
    algorithmImageInputs.prune();
    algorithmRuns.sweep().catch(error => console.error('[溯源] 中断检查失败', error));
  }, 60_000).unref();
}

const handle = handler => async (req, res) => {
  try { await handler(req, res); }
  catch (error) {
    if (!(error instanceof RunError)) console.error('[溯源]', error);
    if (!res.headersSent) res.status(error instanceof RunError ? error.status : 500).json({
      success: false, message: error instanceof RunError ? error.message : '无法读取或保存执行记录，请稍后重试'
    });
  }
};
const ok = (res, data) => res.json({ success: true, data });
const limitOf = value => {
  if (value === undefined) return 25;
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value) || +value < 1 || +value > 50) throw new RunError(400, '分页大小无效');
  return +value;
};
const idOf = req => {
  if (!isId(req.params.id)) throw new RunError(400, '执行编号无效');
  return req.params.id;
};
const integerId = value => {
  if (typeof value !== 'string' || !/^\d{1,16}$/.test(value) || !Number.isSafeInteger(+value) || +value < 1) throw new RunError(400, '记录编号无效');
  return +value;
};

const serveImage = (res, image) => {
  if (!image) throw new RunError(404, '结果图不可用');
  res.set({ 'Content-Type': image.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }).send(image.bytes);
};
router.use(roles, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/inputs/samples', (_req, res) => ok(res, { inputVersion: ALGORITHM_IMAGE_INPUT_VERSION, samples: algorithmImageInputs.samples() }));
router.get('/inputs/samples/:id', handle((req, res) => {
  serveImage(res, { mime: 'image/png', bytes: algorithmImageInputs.previewSample(req.params.id) });
}));
router.get('/inputs/uploads/:id', handle((req, res) => {
  serveImage(res, { mime: 'image/png', bytes: algorithmImageInputs.previewUpload(owner(req), req.params.id) });
}));
let pendingUploads = 0;
const uploadBody = express.raw({ type: Object.keys(UPLOAD_MIMES), limit: IMAGE_UPLOAD_LIMIT, inflate: false });
router.post('/inputs/upload', (req, res, next) => {
  if (!Object.hasOwn(UPLOAD_MIMES, req.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '')) {
    return res.status(415).json({ success: false, message: '请上传 JPEG 或 PNG 图片' });
  }
  if (pendingUploads >= 4) return res.status(429).json({ success: false, message: '图片上传繁忙，请稍后重试' });
  pendingUploads += 1;
  res.once('close', () => { pendingUploads -= 1; });
  uploadBody(req, res, error => {
    if (!error) return next();
    const status = error.status === 413 ? 413 : 400;
    res.status(status).json({ success: false, message: status === 413 ? '上传图片不能超过 10 MiB' : '无法读取上传图片' });
  });
}, handle(async (req, res) => {
  const name = typeof req.query.name === 'string' ? req.query.name : '';
  const mime = req.get('content-type').split(';')[0].trim().toLowerCase();
  ok(res, await algorithmImageInputs.upload(owner(req), req.body, mime, name));
}));

router.post('/', handle(async (req, res) => {
  const { requestId, mode, model, camera, input, parameters, source, captureId } = req.body ?? {};
  if (!isId(requestId) || typeof mode !== 'string' || !Object.hasOwn(RUN_PLANS, mode) || !(await modelModel.isValidDetectionModel(model))
    || !['monitor', 'task-monitor'].includes(source) || !parameters || typeof parameters !== 'object' || Array.isArray(parameters)
    || JSON.stringify(parameters).length > 16_384) throw new RunError(400, '执行参数无效');
  const locked = algorithmImageInputs.lockInput(owner(req), input, camera, source);
  const started = await algorithmRuns.start(owner(req), req.user.username, { requestId, mode, model, ...locked, parameters, source, captureId });
  ok(res, { ...started, inputVersion: ALGORITHM_IMAGE_INPUT_VERSION });
}));

router.get('/', handle(async (req, res) => {
  const { from, to, status, mode, cursor } = req.query;
  if ((status !== undefined && !RUN_STATUSES.includes(status)) || (mode !== undefined && (typeof mode !== 'string' || !Object.hasOwn(RUN_PLANS, mode)))) {
    throw new RunError(400, '执行筛选项无效');
  }
  let decoded;
  if (cursor !== undefined) {
    const [time, id, extra] = typeof cursor === 'string' ? cursor.split(':') : [];
    if (!/^\d{1,15}$/.test(time ?? '') || !isId(id) || extra !== undefined) throw new RunError(400, '分页游标无效');
    decoded = { time: +time, id };
  }
  ok(res, await algorithmRuns.list({ from, to, status, mode, cursor: decoded, limit: limitOf(req.query.limit) }));
}));

router.get(['/legacy', '/legacy/:id', '/legacy/:id/image'], (_req, res) => {
  res.status(410).json({ success: false, message: '旧版溯源查询已停用，请查看新版执行记录。' });
});
router.get('/history', handle(async (req, res) => {
  const { from, to, status, mode, cursor } = req.query;
  if ((status !== undefined && !RUN_STATUSES.includes(status)) || (mode !== undefined && (typeof mode !== 'string' || !Object.hasOwn(RUN_PLANS, mode)))) {
    throw new RunError(400, '执行筛选项无效');
  }
  ok(res, await listAlgorithmHistory(algorithmRuns, { from, to, status, mode, cursor, limit: limitOf(req.query.limit) }));
}));
router.get('/capabilities', handle(async (req, res) => {
  const context = {
    captureId: typeof req.query.captureId === 'string' ? req.query.captureId : undefined,
    cameraKey: typeof req.query.cameraKey === 'string' ? req.query.cameraKey : undefined
  };
  ok(res, { ...capabilities(), availability: await allStageAvailability(context) });
}));

// v0.2.1 §二.2/§二.8：后端创建 run 时固化 executionMode，并驱动同一批 stage 处理器。
const startAndRun = async (req, res, { automatic }) => {
  const { requestId, mode, model, camera, input, parameters, source, captureId, selectionMode, executionMode, segmentMethod, maskBase64, maskArtifactId } = req.body ?? {};
  if (!isId(requestId) || typeof mode !== 'string' || !Object.hasOwn(RUN_PLANS, mode) || !(await modelModel.isValidDetectionModel(model))
    || !['monitor', 'task-monitor'].includes(source) || !parameters || typeof parameters !== 'object' || Array.isArray(parameters)
    || JSON.stringify(parameters).length > 16_384) throw new RunError(400, '执行参数无效');
  if (selectionMode !== undefined && !['auto', 'manual'].includes(selectionMode)) throw new RunError(400, '选择模式无效');
  let resolvedMode;
  try { resolvedMode = normalizeExecutionMode(executionMode); }
  catch (error) {
    if (error instanceof ExecutionModeError) throw new RunError(400, error.message);
    throw error;
  }
  const captureOnly = ['抓取规划', '单视角计划验证', '多视角计划验证'].includes(mode)
    && typeof captureId === 'string' && captureId.trim().length > 0;
  const ref = req.body.productionRef;
  let production;
  if (ref !== undefined) {
    if (!automatic || resolvedMode !== 'validation' || selectionMode === 'manual' || !ref ||
        !Number.isSafeInteger(ref.recipeId) || !Number.isSafeInteger(ref.partId)) {
      throw new RunError(400, '配方仅支持自动选点的视觉测试或计划验证');
    }
    try {
      const resolved = await req.app.locals.productionCatalog.resolveRule(ref.recipeId, ref.partId);
      if (mode !== resolved.recipe.spec.mode || !captureOnly) {
        throw new RunError(409, '验证方式与配方不符，或尚未锁定 RGB-D 观测');
      }
      production = resolved.production;
    } catch (error) {
      if (error instanceof CatalogError) throw new RunError(error.status, error.message);
      throw error;
    }
  }
  const locked = captureOnly
    ? { camera: null, imageInput: null }
    : algorithmImageInputs.lockInput(owner(req), input, camera, source);
  const runParameters = {
    ...parameters,
    ...(maskBase64 !== undefined ? { maskBase64 } : {}),
    ...(maskArtifactId !== undefined ? { maskArtifactId } : {})
  };
  if (production && captureOnly) {
    const scene = resolveScene(production.scene);
    if (!scene) throw new RunError(409, '配方场景不存在，请重新发布');
    runParameters.scene = scene;
    runParameters.steps = { ...parameters.steps,
      ...(mode === '多视角计划验证' ? { '视角对齐': { ...parameters.steps?.['视角对齐'], gripperMaxWidthMm: production.gripperMaxWidthMm } } : {}),
      '路径规划': { ...parameters.steps?.['路径规划'], scene },
      '抓取规划': { ...parameters.steps?.['抓取规划'],
        gripperMaxWidthMm: production.gripperMaxWidthMm,
        ...(production.minScore == null ? {} : { minScore: production.minScore }) } };
  }
  const started = await algorithmRuns.start(owner(req), req.user.username, {
    requestId, mode, model, ...locked, production, parameters: runParameters, source, captureId, executionMode: resolvedMode,
    orchestrated: automatic
  });
  let persistedMode = resolvedMode;
  if (automatic) {
    const persisted = await algorithmRuns.detail(started.id);
    const saved = persisted?.parameters?.production;
    if (saved?.recipeId !== production?.recipeId || saved?.partId !== production?.partId) {
      throw new RunError(409, '请求编号已绑定其他配方或工件，请重新发起');
    }
    persistedMode = persisted?.execution_mode ?? resolvedMode;
    startRunOnce({
      algorithmRuns, tracedStep, runId: started.id, persistedMode,
      owner: owner(req), user: req.user, selectionMode, segmentMethod
    });
  }
  ok(res, { ...started, inputVersion: ALGORITHM_IMAGE_INPUT_VERSION, executionMode: persistedMode });
};

router.post('/execute', handle((req, res) => startAndRun(req, res, { automatic: true })));

router.get('/:id', handle(async (req, res) => {
  const run = await algorithmRuns.detail(idOf(req));
  if (!run) throw new RunError(404, '执行记录不存在');
  ok(res, run);
}));
router.get('/:id/steps/:stepId/image', handle(async (req, res) => {
  serveImage(res, await algorithmRuns.evidence(idOf(req), integerId(req.params.stepId)));
}));
router.post('/:id/state', handle(async (req, res) => {
  const { status, reason, stage } = req.body ?? {};
  if (!['awaiting_selection', 'cancelled', 'failed', 'interrupted'].includes(status)) throw new RunError(400, '执行状态无效');
  ok(res, await algorithmRuns.transition(idOf(req), owner(req), status, typeof reason === 'string' ? reason.slice(0, 500) : null, stage));
}));
// 人工选点完成后，由后端从当前 Run Plan 断点继续，前端不再逐段调用算法端点。
router.post('/:id/continue', handle(async (req, res) => {
  const id = idOf(req);
  const detail = await algorithmRuns.detail(id);
  if (!detail) throw new RunError(404, '执行记录不存在');
  if (detail.parameters?.production?.automatic) throw new RunError(409,'自动验证不能手动续跑');
  if (detail.owner !== owner(req)) throw new RunError(403, '无权继续执行该记录');
  if (!['running', 'awaiting_selection'].includes(detail.status)) throw new RunError(409, '该执行已结束，无法续跑');
  const mode = detail.execution_mode ?? 'validation';
  const launched = startRunOnce({
    algorithmRuns, tracedStep, runId: id, persistedMode: mode,
    owner: owner(req), user: req.user, selectionMode: 'manual',
    segmentMethod: detail.parameters?.segmentMethod
  });
  ok(res, { id, status: detail.status, executionMode: mode, accepted: launched.started });
}));

// Keep legacy algorithm callers working without a trace id. A traced call always finishes its step
// before replying, even if the browser cancelled its fetch while the server was still working.
export const tracedStep = (stage, handler, manual = false) => handle(async (req, res) => {
  req.body ??= {};
  const { run_id, step_request_id } = req.body;
  let step;
  if (run_id !== undefined) {
    if (!req.user || !['admin', 'operator', 'engineer'].includes(req.user.role)) throw new RunError(403, '无权执行此操作');
    if (!isId(run_id) || !isId(step_request_id)) throw new RunError(400, '执行或步骤编号无效');
    step = await algorithmRuns.beginStep(run_id, owner(req), stage, step_request_id, manual, req.internalPlan===true);
    // Neither the frame nor intermediate results can be substituted by a different run.
    const mode = STAGE_LABELS[stage];
    const params = step.parameters.steps?.[mode] ?? {};
    req.body = { ...req.body, operator: req.user.username, model: step.model,
      params, method: step.parameters.segmentMethod,
      capture_id: stage === 'detect'
        ? (!step.camera && !step.imageInput && step.captureId ? step.captureId : undefined)
        : step.captureId ?? undefined,
      camera: stage === 'detect' ? step.camera ?? undefined : undefined };
    if (stage === 'select') {
      req.body.detections = stageCandidates(step.input, step.parameters);
    }
    if (stage === 'segment') req.body.box = selectedRegion(step.input);
    if (stage === 'grasp_plan' || stage === 'pose') {
      req.body.maskArtifactId = req.body.maskArtifactId ?? step.parameters.maskArtifactId ?? step.input?.maskArtifactId ?? null;
      req.body.maskBase64 = req.body.maskBase64 ?? step.parameters.maskBase64;
      req.body.cameraKey = req.body.cameraKey ?? step.camera?.key ?? undefined;
    }
    if (['view_align', 'view_match', 'pose_refine', 'ik', 'path_plan'].includes(stage)) req.body.planInput = step.input ?? null;
    if (stage === 'path_plan') {
      req.body.scene = step.parameters.scene ?? step.parameters.steps?.[mode]?.scene ?? null;
    }
  }
  const send = async (status, body) => {
    if (step) {
      const failed = status >= 400 || body.success === false;
      const code = failed ? body.errorCode ?? body.code ?? null : null;
      await algorithmRuns.finishStep(run_id, step.stepId, {
      ok: !failed, autoPatch: req.autoPatch,
      status: failed && stage === 'grasp_plan' && GRASP_INPUT_ERRORS.includes(code) ? 'blocked' : undefined,
      error: failed ? String(body.message ?? '步骤执行失败').slice(0, 800) : null,
      errorCode: code,
      summary: req.algorithmMetric?.slice(0, 4000), image: req.algorithmImage,
      captureId: body.capture_id, effective: req.algorithmEffective,
      output: stage === 'detect' ? (Array.isArray(body.results) ? body.results : [])
        : stage === 'select' ? (body.selected_target ?? null)
          : stage === 'segment' ? {
            maskArtifactId: body.maskArtifactId ?? body.mask_artifact_id ?? null,
            maskArea: body.mask_area ?? null,
            captureId: body.capture_id ?? null
          }
          : stage === 'grasp_plan' ? (() => {
            const plan = body.data ?? body;
            return {
              candidates: plan.candidates ?? [], maskArtifactId: plan.maskArtifactId ?? null,
              algorithmVersion: plan.algorithmVersion ?? null, observation: plan.observation ?? null,
              calibration: plan.calibration ?? null
            };
          })()
            : ['pose', 'ik', 'path_plan', 'view_align', 'view_match', 'pose_refine'].includes(stage) ? (body.data ?? body) : null
      });
    }
    return res.status(status).json(body);
  };
  try {
    if (step?.imageInput?.kind === 'sample' || step?.imageInput?.kind === 'upload') {
      await algorithmImageInputs.withOfflineInput(owner(req), step.imageInput, async resolved => {
        req.algorithmOfflineImage = resolved;
        await handler(req, res, send);
      });
    } else {
      if (step && stage !== 'detect' && !step.captureId) throw new RunError(409, '本次执行没有可复用的相机帧，请重新发起执行');
      await handler(req, res, send);
    }
  }
  catch (error) {
    if (step) {
      const code = error instanceof RunError ? error.status : error?.code;
      const invalidInput = stage === 'grasp_plan' && GRASP_INPUT_ERRORS.includes(code);
      await algorithmRuns.finishStep(run_id, step.stepId, {
        ok: false,
        status: invalidInput ? 'blocked' : undefined,
        error: error instanceof Error ? error.message : '步骤未能正常返回',
        errorCode: error instanceof RunError ? error.status : error?.code ?? null
      });
    }
    throw error;
  }
});

export { tagAlgorithmLog } from '../services/algorithmHistory.js';
export default router;
