// v0.2.1 §二.2/§二.4：taskEngine 内的轻量 stage 编排模块。
// 不另建微服务、不做第二套任务调度；只按 Run Plan 顺序驱动已注册的 stage 处理器。
// 依赖通过参数注入，便于隔离数据库与假处理器做自动测试。

import { getStageHandler, getStage, STAGE_LABELS } from './stageRegistry.js';

const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const responseSink = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

export async function executePlan({ algorithmRuns, tracedStep, runId, owner, user, model, selectionMode = 'auto', segmentMethod, onStage }) {
  const ownerId = owner ?? String(user?.id ?? '');
  let detail = await algorithmRuns.detail(runId);
  if (!detail) throw new Error('执行记录不存在');

  if (detail.execution_mode === 'real') {
    await algorithmRuns.transition(runId, ownerId, 'failed', 'P0.1 未开放真机自动执行', detail.plan[0]);
    return algorithmRuns.detail(runId);
  }

  for (const stage of detail.plan) {
    detail = await algorithmRuns.detail(runId);
    if (!detail || !['running', 'awaiting_selection'].includes(detail.status)) return detail;

    const done = detail.steps.find(step => step.stage === stage && step.status === 'succeeded');
    if (done) continue;

    // v0.3 算子流：显式 joins 前置校验（上游依赖均须完成或合规跳过，否则阻断，不引入通用 DAG）。
    const recipeStep = detail.recipe?.steps?.find(item => item.stage === stage);
    if (Array.isArray(recipeStep?.joins) && recipeStep.joins.length > 0) {
      const stepById = new Map((detail.recipe.steps ?? []).map(item => [item.stepId, item]));
      const unmet = recipeStep.joins.filter(depId => {
        const depStage = stepById.get(depId)?.stage;
        if (!depStage) return true;
        return !detail.steps.some(step => step.stage === depStage && ['succeeded', 'skipped'].includes(step.status));
      });
      if (unmet.length > 0) {
        await algorithmRuns.transition(runId, ownerId, 'failed', `前置汇聚依赖未就绪：${unmet.join(', ')}`, stage);
        return algorithmRuns.detail(runId);
      }
    }

    // v0.3 算子流：配方显式声明跳过（可选输入未连接）→ 落 skipped 步骤并记录原因，绝不伪装成功。
    const alreadySkipped = detail.steps.some(step => step.stage === stage && step.status === 'skipped');
    if (recipeStep?.skipIf && !alreadySkipped) {
      await algorithmRuns.skipStage(runId, ownerId, stage, recipeStep.skipIf.reason ?? 'optional-input-missing');
      onStage?.(stage);
      detail = await algorithmRuns.detail(runId);
      if (!detail || !['running', 'awaiting_selection'].includes(detail.status)) return detail;
      continue;
    }

    if (stage === 'select' && selectionMode === 'manual') {
      await algorithmRuns.transition(runId, ownerId, 'awaiting_selection', '等待人工选择目标', 'select');
      onStage?.('detect');
      return algorithmRuns.detail(runId);
    }

    const definition = getStage(stage);
    if (!definition) {
      await algorithmRuns.transition(runId, ownerId, 'failed', `节点 ${stage} 未注册`, stage);
      return algorithmRuns.detail(runId);
    }

    // 配方显式 skip：仅可选节点可合规跳过，并如实记录 skipped 与原因；
    // 未声明 skippable 或必选节点要求跳过时直接失败，不能静默跳过后仍报成功。
    const stageParams = detail.parameters?.steps?.[STAGE_LABELS[stage]] ?? {};
    if (stageParams.skip === true) {
      if (!definition.skippable || definition.required === true) {
        await algorithmRuns.transition(runId, ownerId, 'failed', `节点 ${stage} 不允许按配方跳过`, stage);
        return algorithmRuns.detail(runId);
      }
      onStage?.(stage);
      await algorithmRuns.skipStage(runId, ownerId, stage, 'RECIPE_SKIPPED: 配方显式跳过可选节点');
      continue;
    }

    const handler = getStageHandler(stage);
    if (!handler) {
      await algorithmRuns.transition(runId, ownerId, 'failed', `节点 ${stage} 未注册处理器`, stage);
      return algorithmRuns.detail(runId);
    }

    onStage?.(stage);
    const req = {
      user,
      body: {
        run_id: runId,
        step_request_id: newRequestId(),
        operator: user?.username ?? '未知用户',
        model: model ?? detail.model,
        ...(segmentMethod ? { method: segmentMethod } : {})
      }
    };
    const res = responseSink();
    try {
      await tracedStep(stage, handler)(req, res);
    } catch (error) {
      await algorithmRuns.transition(runId, ownerId, 'failed', error?.message ?? 'stage 执行异常', stage);
      return algorithmRuns.detail(runId);
    }
    detail = await algorithmRuns.detail(runId);
    if (!detail || detail.status !== 'running' || res.statusCode >= 400 || res.body?.success === false) {
      return detail ?? algorithmRuns.detail(runId);
    }
  }
  return algorithmRuns.detail(runId);
}
