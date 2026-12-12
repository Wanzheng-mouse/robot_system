import React from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Clock, Crosshair, SkipForward, X, XCircle } from 'lucide-react';
import { stepImageUrl, type FlowRunSnapshot, type FlowRunStep } from '../../hooks/operatorFlow';
import AlgorithmResultMetrics, { AlgorithmResultNote } from '../AlgorithmResultMetrics';
import { useDialogFocus } from '../../hooks/useDialogFocus';

const fmtDuration = (step: FlowRunStep) => {
  if (!step.started_at || !step.ended_at) return null;
  const ms = Math.max(0, step.ended_at - step.started_at);
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
};

const fmtNum = (value: unknown, digits = 2) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
};

const fmtConfidence = (value: unknown) => {
  if (value === undefined || value === null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const pct = n > 1 && n <= 100 ? n : n * 100;
  return `${pct.toFixed(1)}%`;
};

function StructuredOutput({ stage, output }: { stage: string; output: unknown }) {
  if (!output || typeof output !== 'object') return null;

  if (stage === 'detect' && Array.isArray(output)) {
    if (output.length === 0) return <p className="text-xs text-[var(--text-muted)]">未检测到目标。</p>;
    return (
      <div className="space-y-1">
        <p className="text-[11px] font-semibold text-[var(--text-secondary)]">检出目标（{output.length}）</p>
        <div className="max-h-36 space-y-1 overflow-y-auto">
          {output.slice(0, 12).map((item: Record<string, unknown>, idx) => (
            <div key={idx} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs">
              <span className="truncate font-semibold text-[var(--text)]">
                #{idx + 1} · 类别 {String(item.label ?? item.class ?? '目标')}
              </span>
              <span className="shrink-0 rounded bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[11px] text-indigo-600 dark:text-indigo-300">
                置信度 {fmtConfidence(item.confidence)}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const data = output as Record<string, unknown>;

  if (stage === 'grasp_plan' && Array.isArray(data.candidates)) {
    const candidates = data.candidates as Record<string, unknown>[];
    return (
      <div className="space-y-1.5">
        <p className="text-[11px] font-semibold text-[var(--text-secondary)]">抓取候选（{candidates.length}）</p>
        {candidates.slice(0, 5).map((cand, idx) => {
          const pos = Array.isArray(cand.positionBaseMm) ? cand.positionBaseMm : null;
          return (
            <div key={idx} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[11px]">
              <div className="flex items-center justify-between font-semibold text-[var(--text)]">
                <span>候选 #{idx + 1}</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-300">评分 {fmtNum(cand.score, 3)}</span>
              </div>
              {pos && (
                <div className="mt-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  XYZ(mm): {fmtNum(pos[0], 1)}, {fmtNum(pos[1], 1)}, {fmtNum(pos[2], 1)}
                  {cand.gripperWidthMm !== undefined ? ` · 宽度 ${fmtNum(cand.gripperWidthMm, 1)}mm` : ''}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (stage === 'ik' && Array.isArray(data.joints)) {
    const joints = data.joints as number[];
    return (
      <div className="space-y-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-[11px]">
        <p className="font-semibold text-[var(--text-secondary)]">6 轴关节解（rad / deg）</p>
        <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
          {joints.map((rad, idx) => (
            <div key={idx} className="flex justify-between rounded bg-indigo-500/5 px-1.5 py-0.5">
              <span className="text-[var(--text-muted)]">J{idx + 1}</span>
              <span className="text-[var(--text)]">{rad.toFixed(3)} ({(rad * 180 / Math.PI).toFixed(1)}°)</span>
            </div>
          ))}
        </div>
        <div className="pt-1 text-[10px] text-[var(--text-muted)]">
          位置误差 {fmtNum(data.positionErrorMm, 3)} mm · 姿态误差 {fmtNum(data.orientationErrorRad, 5)} rad · 迭代 {String(data.iterations ?? '—')}
        </div>
      </div>
    );
  }

  if (stage === 'path_plan' && data.trajectory && typeof data.trajectory === 'object') {
    const traj = data.trajectory as Record<string, unknown>;
    const waypoints = Array.isArray(traj.waypoints) ? traj.waypoints.length : 0;
    const consumable = Boolean(data.trajectoryConsumable);
    return (
      <div className="space-y-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-[11px]">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[var(--text-secondary)]">规划轨迹摘要</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            consumable ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          }`}>
            {consumable ? 'PlanRef 可消费' : '仅只读'}
          </span>
        </div>
        <div className="font-mono text-[10px] text-[var(--text-muted)]">
          路点: {waypoints} · 规划器: {String(traj.planner ?? '—')} · 最小间隙: {traj.minClearanceMm != null ? `${fmtNum(traj.minClearanceMm, 1)} mm` : '无碰撞体'}
        </div>
        {traj.hash && (
          <div className="truncate font-mono text-[10px] text-[var(--text-muted)]" title={String(traj.hash)}>
            哈希: {String(traj.hash).slice(0, 16)}…
          </div>
        )}
      </div>
    );
  }

  return null;
}

export function NodeResultPanel({ run, stage, label }: {
  run: FlowRunSnapshot | null;
  stage: string | null;
  label: string;
}) {
  if (!run) return <p className="text-xs text-[var(--text-muted)]">发起运行后，在此直接查看选中节点的输出图、候选、关节解与轨迹指标。</p>;
  if (!stage) return <p className="text-xs text-[var(--text-muted)]">点击画布上的任意节点查看该步详细结果。</p>;

  const attempts = (run.steps ?? []).filter(step => step.stage === stage);
  const latest = attempts.at(-1);
  if (!latest) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
        <Clock size={13} /> 「{label}」尚未执行或正在排队中…
      </div>
    );
  }

  const duration = fmtDuration(latest);
  const ok = latest.status === 'succeeded';
  const skipped = latest.status === 'skipped';

  return (
    <div className="space-y-2">
      <div className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
        ok
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : skipped
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
      }`}>
        <span className="flex items-center gap-1.5">
          {ok ? <CheckCircle2 size={14} /> : skipped ? <SkipForward size={14} /> : <XCircle size={14} />}
          {label} · {latest.status}
        </span>
        {duration && <span className="font-mono text-[11px] opacity-80">{duration}</span>}
      </div>

      {latest.has_image && (
        <a href={stepImageUrl(run.id, latest.id)} target="_blank" rel="noreferrer" title="新窗口查看大图">
          <img
            src={stepImageUrl(run.id, latest.id)}
            alt={`${label} 输出结果图`}
            className="max-h-48 w-full rounded-lg border border-[var(--border)] bg-black/20 object-contain"
          />
        </a>
      )}

      {latest.summary && latest.summary !== latest.error && (
        <AlgorithmResultMetrics text={latest.summary} />
      )}

      {latest.error && (
        <AlgorithmResultNote tone="error" text={`${latest.error_code ?? latest.errorCode ? `[${latest.error_code ?? latest.errorCode}] ` : ''}${latest.error}`} />
      )}

      <StructuredOutput stage={stage} output={latest.output} />

      {latest.effective && Object.keys(latest.effective).length > 0 && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[10px] text-[var(--text-muted)]">
          <span className="font-semibold text-[var(--text-secondary)]">生效参数：</span>
          {Object.entries(latest.effective).map(([k, v]) => `${k}=${String(v)}`).join(' · ')}
        </div>
      )}
    </div>
  );
}

export function ManualSelectModal({ run, busy, onSelect, onClose }: {
  run: FlowRunSnapshot;
  busy: boolean;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  const detectStep = [...(run.steps ?? [])].reverse().find(step => step.stage === 'detect' && step.status === 'succeeded');
  const detections = Array.isArray(detectStep?.output) ? (detectStep.output as Record<string, unknown>[]) : [];

  return createPortal(
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="人工选择目标"
        className="w-[620px] max-w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] p-5 shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center gap-2">
          <Crosshair size={16} className="text-indigo-500" />
          <h3 className="text-base font-bold text-[var(--text)]">等待人工选择目标</h3>
          <button type="button" data-dialog-close aria-label="关闭" onClick={onClose}
            className="ml-auto rounded-lg p-1 text-[var(--text-muted)] hover:bg-indigo-500/10">
            <X size={16} />
          </button>
        </div>

        {detectStep?.has_image && (
          <img
            src={stepImageUrl(run.id, detectStep.id)}
            alt="检测结果参考图"
            className="mb-3 max-h-64 w-full rounded-xl border border-[var(--border)] bg-black/20 object-contain"
          />
        )}

        {detections.length === 0 ? (
          <p className="text-sm text-red-600 dark:text-red-300">未找到可选检测目标，请停止运行并调整检测参数。</p>
        ) : (
          <div className="max-h-56 space-y-1.5 overflow-y-auto">
            {detections.map((item, idx) => (
              <button
                key={idx}
                type="button"
                disabled={busy}
                onClick={() => onSelect(idx)}
                className="flex w-full items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left text-sm transition-colors hover:border-indigo-400 hover:bg-indigo-500/10 disabled:opacity-40"
              >
                <span className="font-semibold text-[var(--text)]">
                  目标 #{idx + 1} · 类别 {String(item.label ?? item.class ?? '未知')}
                </span>
                <span className="shrink-0 font-mono text-xs text-indigo-600 dark:text-indigo-300">
                  置信度 {fmtConfidence(item.confidence)} · 点击选中续跑
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
