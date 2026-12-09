import { parseAlgorithmMetrics } from '../../config/algorithmResultMetrics';
import { STAGE_LABELS, runImage, runTime, type RunDetail, type RunStage, type RunStep } from './algorithmRuns';

export interface RunPreviewStep {
  stage: RunStage;
  label: typeof STAGE_LABELS[RunStage];
  status: RunStep['status'] | 'not_started';
  blocked: boolean;
  statusLabel: string;
  summary?: string;
  error?: string;
  time?: string;
  imageUrl?: string;
  effective?: RunStep['effective'];
}

const stepLabels = {
  succeeded: '成功', running: '运行中', failed: '失败', interrupted: '已中断', not_started: '未执行'
};

export function runPreviewSteps(run: RunDetail): RunPreviewStep[] {
  const latest = new Map<RunStage, RunStep>();
  for (const record of run.steps) {
    const previous = latest.get(record.stage);
    if (!previous || record.attempt > previous.attempt || (record.attempt === previous.attempt && record.id > previous.id)) {
      latest.set(record.stage, record);
    }
  }
  return run.plan.map(stage => {
    const record = latest.get(stage);
    const status = record?.status ?? 'not_started';
    const blocked = stage === (run.issue_stage ?? run.blocked_stage) && ['failed', 'interrupted'].includes(run.status);
    return {
      stage, label: STAGE_LABELS[stage], status, blocked,
      statusLabel: blocked && status === 'not_started' ? '未执行 · 阻断' : stepLabels[status],
      summary: record?.summary ?? undefined,
      error: record?.error || (blocked ? run.reason ?? undefined : undefined),
      time: record ? runTime(record.ended_at ?? record.started_at) : undefined,
      imageUrl: record?.has_image ? runImage(run.id, record.id) : undefined,
      effective: record?.effective
    };
  });
}

const keyMetrics: Record<RunStage, string[][]> = {
  detect: [['目标数量'], ['耗时']],
  select: [['选中目标类别', '手动选中', '选中目标'], ['耗时']],
  segment: [['掩膜面积'], ['耗时']],
  pose: [['位置'], ['耗时']],
  ik: [], view_align: [], view_match: [], path_plan: [],
  grasp_plan: [['候选'], ['最高分'], ['深度'], ['算法'], ['标定']],
  pose_refine: [], grasp: [], place: []
};

export function previewMetrics(step: Pick<RunPreviewStep, 'stage' | 'status' | 'summary'>) {
  if (step.status !== 'succeeded' || !step.summary) return [];
  const metrics = parseAlgorithmMetrics(step.summary).filter(item => item.kind === 'metric');
  return keyMetrics[step.stage].flatMap(labels => {
    const metric = labels.map(label => metrics.find(m => m.label === label)).find(Boolean);
    return metric ? [{ label: metric.label, value: shortPreview(metric.value, 24) }] : [];
  });
}

export function shortPreview(text: string, limit = 56) {
  const normalized = text.trim().replace(/[^\S\u00a0]+/gu, ' ');
  const characters = Array.from(normalized);
  return characters.length > limit ? characters.slice(0, limit - 1).join('') + '…' : normalized;
}
