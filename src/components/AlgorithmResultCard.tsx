import React, { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info, Settings2, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { previewMetrics, shortPreview, type RunPreviewStep } from '../hooks/algorithmRunPreview';
import AlgorithmResultMetrics from './AlgorithmResultMetrics';

const button = 'inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500';

function ResultStatus({ step }: { step: RunPreviewStep }) {
  const tone = step.blocked || step.status === 'failed' ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
    : step.status === 'succeeded' ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
    : step.status === 'running' || step.status === 'interrupted' ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
    : 'bg-slate-500/10 text-[var(--text-muted)]';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{step.statusLabel}</span>;
}

function ResultImage({ src, label, expanded = false }: { src: string; label: string; expanded?: boolean }) {
  const [broken, setBroken] = useState(false);
  return broken
    ? <p className={`text-xs text-[var(--text-muted)] ${expanded ? '' : 'px-3 pt-3'}`}>结果图暂时无法读取。</p>
    : <img className={`block w-full bg-slate-950 object-contain ${expanded ? 'max-h-[52vh] rounded-lg' : 'algorithm-card-image rounded-t-[calc(1rem-1px)]'}`}
      alt={label} src={src} loading={expanded ? 'eager' : 'lazy'} onError={() => setBroken(true)} />;
}

export default function AlgorithmResultCard({ step, index, onParameters, onDetails }: {
  step: RunPreviewStep; index: number; onParameters?: () => void; onDetails?: () => void;
}) {
  const metrics = previewMetrics(step);
  return <article aria-label={`${step.label}结果`} className="min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]">
    {step.imageUrl && <ResultImage key={step.imageUrl} src={step.imageUrl} label={`${step.label}结果图`} />}
    <div className="space-y-2 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden="true" className="rounded-md bg-[var(--primary-bg)] px-1.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--primary)]">{String(index + 1).padStart(2, '0')}</span>
        <h3 className="result-copy text-sm font-bold">{step.label}</h3>
        <ResultStatus step={step} />
      </div>
      {metrics.length > 0 && <dl className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {metrics.map(metric => <div key={metric.label} className="flex flex-wrap items-baseline gap-x-1">
            <dt className="text-[var(--text-muted)]">{metric.label}</dt>
            <dd className="result-copy font-semibold tabular-nums">{metric.value}</dd>
          </div>)}
      </dl>}
      {step.error && <p className="result-copy text-xs text-rose-700 dark:text-rose-300">{shortPreview(step.error)}</p>}
      {!step.imageUrl && !step.error && <p className="text-xs text-[var(--text-muted)]">
        {step.status === 'not_started' ? '本步骤尚未执行。' : step.status === 'running' ? '结果将在步骤结束后显示。' : '本步骤未保存结果图。'}
      </p>}
      <div className="flex flex-wrap items-center gap-2">
        {onParameters && <button className={button} type="button" aria-label={`配置${step.label}参数`} aria-haspopup="dialog"
          onClick={event => { event.currentTarget.focus({ preventScroll: true }); onParameters(); }}>
          <Settings2 size={14} aria-hidden="true" />参数
        </button>}
        {onDetails && <button className={button} type="button" aria-label={`查看${step.label}${step.error ? '错误详情' : '详情'}`} aria-haspopup="dialog"
          onClick={event => { event.currentTarget.focus({ preventScroll: true }); onDetails(); }}>
          <Info size={14} aria-hidden="true" />{step.error ? '查看错误' : '查看详情'}
        </button>}
      </div>
    </div>
  </article>;
}

// Mount outside the monitor's scroll area so the preview never covers safety controls.
export function AlgorithmResultDialog({ step, parameters, onClose, host }: {
  step: RunPreviewStep; parameters: Record<string, unknown>; onClose: () => void; host: HTMLElement;
}) {
  const title = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  return createPortal(<div className="absolute inset-0 z-modal flex items-center justify-center bg-slate-950/65 p-2 sm:p-5" onClick={onClose}>
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1}
      className="relative flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl"
      onClick={event => event.stopPropagation()}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] p-3 sm:p-4">
        <h3 id={title} className="result-copy min-w-0 font-bold">{step.label} · 结果详情</h3>
        <button type="button" className={button} data-dialog-close aria-label="关闭结果详情" onClick={onClose}><X size={16} aria-hidden="true" />关闭</button>
      </div>
      <div tabIndex={0} aria-label="结果详情滚动区域" className="min-h-0 min-w-0 space-y-3 overflow-y-auto p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <ResultStatus step={step} />
          {step.time && <span className="text-xs tabular-nums text-[var(--text-muted)]">北京时间 {step.time}</span>}
        </div>
        {step.error && <p className="result-copy whitespace-pre-wrap text-sm text-rose-700 dark:text-rose-300">{step.error}</p>}
        {step.summary && step.summary !== step.error && <AlgorithmResultMetrics text={step.summary} />}
        {step.imageUrl && <ResultImage src={step.imageUrl} label={`${step.label}完整结果图`} expanded />}
        {(step.effective || Object.keys(parameters).length > 0) && <details className="rounded-lg border border-[var(--border)] p-2 text-sm">
          <summary className="cursor-pointer font-semibold">参数快照</summary>
          <pre className="result-copy mt-2 whitespace-pre-wrap text-xs">{JSON.stringify(
            { 发起参数: parameters, ...(step.effective ? { 本步骤实际参数: step.effective } : {}) }, null, 2
          )}</pre>
        </details>}
      </div>
    </div>
  </div>, host);
}
