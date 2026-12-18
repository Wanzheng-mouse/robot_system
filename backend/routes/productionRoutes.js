import { startAutomaticPlan } from '../services/automaticPlan.js';
import express from 'express';
import { CatalogError } from '../db/productionModel.js';
import { requireRole, requireControlRole } from '../middleware/permissions.js';
import { bindPlanRef, DEFAULT_PLAN_REF_MAX_AGE_MS, PLAN_REF_PLAN_MODES, PlanRefError, summarizePlanRef } from '../services/planRefService.js';

const route = action => async (req, res, next) => {
  try {
    res.json({ success: true, data: await action(req) });
  } catch (error) {
    if (error instanceof CatalogError || error instanceof PlanRefError) {
      return res.status(error.status || 422).json({ success: false, message: error.message, code: error.code });
    }
    next(error);
  }
};
function planInfo(detail) {
  const steps = detail?.steps || [];
  const path = steps.filter(s => s.stage === 'path_plan' && s.status === 'succeeded').at(-1);
  const t = path?.output?.trajectory;
  const observation = steps.find(s => s.stage === 'grasp_plan' && s.status === 'succeeded')?.output?.observation;
  if (!t || !path.output.trajectoryConsumable || !(observation?.targetId || observation?.captureId)
    || detail.execution_mode !== 'validation' || detail.status !== 'succeeded') return null;
  // Match bindPlanRef's fallback for captures without a separate object identifier.
  const target = observation.targetId || 'plan:' + detail.id + ':' + t.targetVersion;
  return {
    captureId: observation.captureId, hasTarget: Boolean(observation.targetId),
    production: detail.parameters?.production,
    runId: detail.id, objectId: target, trajectoryHash: t.hash, targetVersion: t.targetVersion,
    scene: { id: t.sceneId, version: String(t.sceneVersion), hash: t.sceneHash },
    robotModel: { id: t.robotModelId, version: String(t.robotModelVersion), hash: t.robotModelHash },
    endedAt: path.ended_at ?? detail.ended_at
  };
}

export function productionRoutes({ automatic, catalog, algorithmRuns, taskModel, logService, recentCaptures = async () => [], planning = undefined }) {
  const router = express.Router();
  router.get('/images/:id', async (req, res, next) => {
    try {
      const bytes = await catalog.image(req.params.id);
      if (!bytes) return res.sendStatus(404);
      res.set('Cache-Control', 'private, max-age=3600').type('png').send(bytes);
    } catch (error) { next(error); }
  });
  router.get('/', route(() => catalog.list()));
  router.get('/captures', requireControlRole, route(() => recentCaptures()));
  router.post('/recipes/:id/auto-plan', requireControlRole, route(async req => {
    const run = await startAutomaticPlan({ ...automatic, catalog, algorithmRuns }, req.user, Number(req.params.id), req.body);
    return { runId:run.id };
  }));
  router.get('/auto-plans/:runId', requireControlRole, route(async req => {
    const detail = await algorithmRuns.detail(req.params.runId);
    const production = detail?.parameters?.production;
    if (!production?.automatic || production.automatic.parentRunId || detail.owner!==String(req.user.id))
      throw new CatalogError('自动验证记录不可用',404);
    const result = { status:detail.status, stage:detail.steps.at(-1)?.stage, reason:detail.reason,
      partId:production.partId, part:production.partName, destination:production.destination, confidence:production.automatic.selected?.confidence };
    if (detail.status!=='succeeded') return result;
    const ref = planInfo(detail);
    if (!ref) throw new CatalogError('没有可用的验证计划',422);
    await catalog.resolveRule(production.recipeId,production.partId);
    return {...result, planRef:summarizePlanRef(await bindPlanRef({ algorithmRuns, planRef:ref, planning }))};
  }));
  router.post('/:kind/drafts', requireControlRole, route(req => catalog.save(req.params.kind, req.body, req.user.username)));
  for (const action of ['publish', 'archive']) {
    router.post('/versions/:id/' + action, requireControlRole, route(req =>
      catalog.transition(Number(req.params.id), action, req.user.username, req.user.role==='admin' && req.body?.allowOperator===true)));
  }
  const recipeAccess = requireRole('admin','operator');
  const checkAccess = async (req,id) => {
    if (req.user.role!=='operator') return;
    const recipe=(await catalog.list()).find(r=>r.id===id && r.kind==='recipes');
    if (!recipe?.spec.allowOperator || recipe.status!=='published') throw new CatalogError('该配方未授权操作员使用',403);
  };
  router.get('/plans', recipeAccess, route(async req => {
    await checkAccess(req, Number(req.query.recipeId));
    const mode = req.query.mode;
    if (!PLAN_REF_PLAN_MODES.includes(mode)) throw new CatalogError('计划类型无效');
    const { rows } = req.query.runId
      ? { rows: [{ id: String(req.query.runId) }] }
      : await algorithmRuns.list({ mode, status: 'succeeded', limit: 30 });
    const cutoff = Date.now() - DEFAULT_PLAN_REF_MAX_AGE_MS;
    const plans = [];
    for (const row of rows) {
      if (row.ended_at < cutoff || (row.execution_mode && row.execution_mode !== 'validation')) continue;
      const detail = await algorithmRuns.detail(row.id);
      if (detail?.mode !== mode) continue;
      const ref = planInfo(detail);
      if (req.query.recipeId ? Number(req.query.recipeId) !== ref?.production?.recipeId : ref?.production) continue;
      if (ref && ref.endedAt >= cutoff) plans.push(ref);
    }
    return plans;
  }));
  router.post('/recipes/:id/tasks', recipeAccess, route(async req => {
    const id = Number(req.params.id);
    await checkAccess(req,id);
    const { partId, runId, objectId, confirmed } = req.body ?? {};
    if (confirmed !== true || typeof runId !== 'string' || !runId || !objectId) throw new CatalogError('请核对观测目标与工件');
    if (Object.keys(req.body).some(k => !['partId','runId','objectId','confirmed'].includes(k))) throw new CatalogError('配方任务不允许覆盖执行参数');
    const { recipe, part, rule } = await catalog.resolveRule(id, partId);
    const detail = await algorithmRuns.detail(runId);
    const ref = planInfo(detail);
    if (!ref || detail.mode !== recipe.spec.mode || ref.objectId !== objectId) throw new CatalogError('计划无效、验证方式或观测目标不匹配', 422);
    if (ref.production?.recipeId !== id || ref.production.partId !== partId || ref.scene.id !== recipe.spec.scene) {
      throw new CatalogError('计划未绑定当前配方版本、工件或场景，请从当前规则重新验证', 409);
    }
    const plan = await bindPlanRef({ algorithmRuns, planRef: ref, planning });
    const visual = recipe.spec.visualFlow;
    const flow = visual && await catalog.getFlow(visual.id);
    if (visual && (!flow?.published || !flow.recipeValid || flow.version!==visual.version))
      throw new CatalogError('绑定的算子流已变更，请重新验证配方',409);
    const configuration = ref.production.automatic
      ? {...ref.production.automatic.configuration,workpieceId:part.code}
      : await catalog.configuration(flow,part);
    // Recheck after the asynchronous plan verification, immediately before enqueueing a pending task.
    await catalog.resolveRule(id, partId);
    const name = recipe.name + ' · ' + part.name + ' → ' + rule.destination;
    const operator = req.user.username;
    const result = await taskModel.createTask({
      configuration:{...configuration, captureId:ref.captureId, parameters:detail.parameters, scene:ref.scene, robotModel:ref.robotModel},
      name, operator, type: 'grasp', target: rule.destination, max_retries: 0, timeout_sec: recipe.spec.timeoutSec,
      description: recipe.code + ' v' + recipe.version + ' / ' + part.code + ' · 仿真',
      payload: {
        executionMode: 'sim', planRef: summarizePlanRef(plan), runMode: 'single',
        sceneType: recipe.spec.sceneType || 'complex', targetClass: part.spec.label, sourceZone: recipe.spec.source,
        recipeSnapshot: { recipe, part, rule, confirmedBy: operator, confirmedAt: Date.now() },
        placePose: { positionBaseMm: rule.position }, placeToleranceMm: rule.placeToleranceMm,
        graspToleranceMm: part.spec.graspToleranceMm
      },
      plan_ref_json: JSON.stringify(plan), plan_run_id: plan.runId, object_ref: plan.objectRef
    });
    // A log write failure must not make the user retry an already persisted task.
    if (logService) {
      try {
        await logService.writeTyped({ event_type: 'task', sub_type: 'manage', level: 'info', operator,
          message: '创建配方仿真任务 #' + result.id + ' · ' + name + ' · ' + runId });
      } catch (error) { console.error('配方任务日志写入失败', error); }
    }
    return result;
  }));
  return router;
}
