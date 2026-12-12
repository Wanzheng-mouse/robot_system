import React, { useMemo, useState } from 'react';
import { Trello } from 'lucide-react';
import { runDateTime, runInputLabel, STATUS_LABELS, type RunDetail } from '../hooks/algorithmRuns';
import { runPreviewSteps, shortPreview, type RunPreviewStep } from '../hooks/algorithmRunPreview';
import AlgorithmResultCard, { AlgorithmResultDialog } from './AlgorithmResultCard';

const action = 'rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500';

function RunResults({ run, host, onParameters }: {
  run: RunDetail; host: HTMLElement | null; onParameters?: (label: RunPreviewStep['label']) => void;
}) {
  const [details, setDetails] = useState<RunPreviewStep | null>(null);
  const steps = useMemo(() => runPreviewSteps(run), [run]);

  if (!steps.length) return <p className="result-copy p-3 text-sm text-[var(--text-muted)]">
    {run.reason ? shortPreview(run.reason) : '本次执行尚无步骤。'}
  </p>;
  return <>
    <div role="region" aria-label="横向滚动查看本次执行结果" tabIndex={0} className="algorithm-result-rail">
      <ol aria-label="本次执行步骤" className="algorithm-result-row">
        {steps.map((step, index) => {
          const hasDetails = Boolean(step.imageUrl || step.summary || step.error || step.effective);
          return <li key={step.stage}>
            <AlgorithmResultCard step={step} index={index} onParameters={onParameters ? () => onParameters(step.label) : undefined}
              onDetails={hasDetails && host ? () => setDetails(step) : undefined} />
          </li>;
        })}
      </ol>
    </div>
    {host && details && <AlgorithmResultDialog step={details} parameters={run.parameters} host={host} onClose={() => setDetails(null)} />}
  </>;
}

export default function AlgorithmResultsPanel({ run, active, error, host, onOpenTrace, onParameters }: {
  run: RunDetail | null; active: boolean; error: string | null; host: HTMLElement | null;
  onOpenTrace: (id?: string) => void; onParameters?: (label: RunPreviewStep['label']) => void;
}) {
  const source = run ? runInputLabel(run) : '';
  const runTone = run && (run.status === 'failed' || run.status === 'interrupted') ? 'text-[var(--danger)]' : '';
  return <section aria-labelledby="algorithm-results-heading" className="algorithm-results-shell min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[var(--border)] px-3 py-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <h2 id="algorithm-results-heading" className="flex items-center gap-2 text-sm font-bold">
            <Trello size={17} className="shrink-0 text-indigo-500" aria-hidden="true" />算法执行结果
          </h2>
          <p role="status" className="result-copy flex flex-wrap items-center gap-x-1.5 text-xs text-[var(--text-muted)]">
            {run ? <>{active ? '当前执行' : '最近一次执行'} · {run.mode} · <strong className={runTone}>{STATUS_LABELS[run.status]}</strong>
              · {run.completed_steps}/{run.plan.length} 步成功</> : active ? '正在建立执行记录…' : '暂无执行记录'}
          </p>
        </div>
        {run && <p title={`${runDateTime(run.started_at)} · ${source}`} className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
          {runDateTime(run.started_at)} · {source}
        </p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a href="#algorithm-device-overview" className={`algorithm-overview-link ${action}`}>查看设备</a>
        <button type="button" onClick={() => onOpenTrace(run?.id)} className={action}>
          {run ? '查看本次溯源' : '查看溯源记录'}
        </button>
      </div>
      {error && <p role="alert" className="result-copy w-full text-xs text-[var(--danger)]">{error}</p>}
    </div>
    {run ? <RunResults key={run.id} run={run} host={host} onParameters={onParameters} />
      : <p className="p-3 text-sm text-[var(--text-muted)]">{active ? '执行记录就绪后将在这里显示步骤。' : '发起一次测试后，即可按步骤查看结果。'}</p>}
  </section>;
}
