import React from 'react';
import { parseAlgorithmMetrics } from '../../config/algorithmResultMetrics';

export function AlgorithmResultNote({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'error' }) {
  const copy = text.trim();
  if (!copy) return null;
  const flat = copy.replace(/\s+/gu, ' ');
  const preview = Array.from(flat);
  const color = tone === 'error' ? 'text-rose-700 dark:text-rose-300' : 'text-[var(--text-muted)]';
  const classes = `result-copy text-sm leading-relaxed ${color}`;
  if (preview.length <= 140 && copy.split(/\r?\n/u).length <= 3) return <p className={`${classes} whitespace-pre-wrap`}>{copy}</p>;
  return <details className={`${classes} result-note`}>
    <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
      <span className="result-note-preview">{preview.slice(0, 96).join('')}{preview.length > 96 ? '… ' : ' '}</span>
      <span className="result-note-preview font-semibold underline">{tone === 'error' ? '展开完整错误' : '展开完整说明'}</span>
      <span className="result-note-collapse font-semibold underline">{tone === 'error' ? '收起错误详情' : '收起说明'}</span>
    </summary>
    <p className="mt-2 whitespace-pre-wrap">{copy}</p>
  </details>;
}

export default function AlgorithmResultMetrics({ text }: { text: string }) {
  const parsed = parseAlgorithmMetrics(text);
  const metrics = parsed.filter(item => item.kind === 'metric');
  const notes = parsed.filter(item => item.kind === 'note');
  return <div className="min-w-0 space-y-2">
    {!!metrics.length && <dl className="result-metrics" aria-label="运行指标">
      {metrics.map((metric, index) => <div className="result-metric" key={`${metric.label}-${index}`}>
        <dt className="result-copy text-xs leading-snug text-[var(--text-muted)]">{metric.label}</dt>
        <dd className="result-copy mt-1 font-semibold leading-snug text-[var(--text)]">
          <span className={metric.atomic ? 'result-metric-token' : undefined}>{metric.value}</span>
          {metric.progress !== undefined && <div className="mt-2 h-1 rounded-full bg-emerald-500/15" aria-hidden="true">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${metric.progress}%` }} />
          </div>}
        </dd>
      </div>)}
    </dl>}
    {!!notes.length && <AlgorithmResultNote text={notes.map(note => note.value).join('\n')} />}
    {!parsed.length && <AlgorithmResultNote text="暂无指标" />}
  </div>;
}
