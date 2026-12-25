import React, { useEffect, useRef, useState } from 'react';
import { useProductionLinks } from './Production/links';
import { ArrowLeft, ChevronLeft, ChevronRight, History, RefreshCw } from 'lucide-react';
import {
  RUN_MODES, RUN_MODE_LABELS, STAGE_LABELS, STATUS_LABELS, TRACE_RULE_VERSION, runsApi, runImage, runDay, runDateTime, runDuration, runInputLabel, traceUpgradeMessage,
  type RunDetail, type RunPage, type RunStatus, type RunSummary, type TracePage
} from '../hooks/algorithmRuns';
import AlgorithmResultMetrics, { AlgorithmResultNote } from './AlgorithmResultMetrics';

const button = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold text-[var(--text)] hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40';
const field = 'min-h-9 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]';
const box = 'rounded-xl border border-[var(--border)] bg-[var(--surface)]';
const tone: Record<RunStatus, string> = {
  running: 'text-indigo-700 bg-indigo-100', awaiting_selection: 'text-amber-900 bg-amber-100',
  cancelling: 'text-amber-900 bg-amber-100', succeeded: 'text-emerald-800 bg-emerald-100',
  skipped: 'text-amber-800 bg-amber-100', failed: 'text-red-800 bg-red-100',
  cancelled: 'text-slate-700 bg-slate-200', interrupted: 'text-amber-900 bg-amber-100',
  blocked: 'text-amber-900 bg-amber-100', unknown: 'text-amber-900 bg-amber-100'
};

function Status({ status }: { status: RunStatus }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${tone[status]}`}>{STATUS_LABELS[status]}</span>;
}

function Evidence({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  return <div className="mt-2">
    <button aria-expanded={open} className={button} onClick={() => { setFailed(false); setOpen(value => !value); }}>{open ? '收起结果图' : '查看结果图'}</button>
    {open && (failed ? <p role="status" className="mt-2 text-sm">结果图不可用，仍可查看步骤文字记录。</p>
      : <img className="mt-3 max-h-96 w-full rounded-lg object-contain" src={url} alt="该步骤保存的结果图" onError={() => setFailed(true)} />)}
  </div>;
}

const sourceName = (source: RunSummary['source']) => source === 'task-monitor' ? '监控任务' : '监控手动发起';
const initialDay = () => runDay(Date.now());
const runName = (row: RunSummary) => RUN_MODE_LABELS[row.mode] ?? row.mode;

export default function AlgorithmRunsView({ recordKey, onSelect }: { recordKey: string | null; onSelect: (id: string | null) => void }) {
  const [from, setFrom] = useState(initialDay);
  const [to, setTo] = useState(initialDay);
  const [mode, setMode] = useState('');
  const [status, setStatus] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<RunPage<RunSummary>>({ rows: [], next: null });
  const [detail, setDetail] = useState<{ key: string; value: RunDetail } | null>(null);
  const [listError, setListError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const cursor = cursors.at(-1);
  const listPanel = useRef<HTMLDivElement>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const detailPanel = useRef<HTMLDivElement>(null);
  const openedRow = useRef<HTMLButtonElement | null>(null);
  const listScroll = useRef(0);
  const previousId = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setListError('');
    const filters = new URLSearchParams({ limit: '25' });
    if (from) filters.set('from', from);
    if (to) filters.set('to', to);
    if (mode) filters.set('mode', mode);
    if (status) filters.set('status', status);
    if (cursor) filters.set('cursor', cursor);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    runsApi<TracePage>(`/history?${filters}`, { signal }).then(result => {
      if (result.ruleVersion !== TRACE_RULE_VERSION) throw new Error(traceUpgradeMessage);
      if (!controller.signal.aborted) setPage(result);
    }).catch(error => {
      if (!controller.signal.aborted) { setListError(error.message); setPage({ rows: [], next: null }); }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [from, to, mode, status, cursor, refresh]);

  useEffect(() => {
    if (!recordKey) { setDetail(null); setDetailError(''); return; }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setDetailError('');
    const read = async () => {
      try {
        const result = await runsApi<RunDetail>(`/${recordKey}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) });
        if (controller.signal.aborted) return;
        if (result.rule_version !== TRACE_RULE_VERSION) throw new Error(traceUpgradeMessage);
        setDetail({ key: recordKey, value: result });
        if (['running', 'awaiting_selection', 'cancelling'].includes(result.status)) timer = setTimeout(read, 3000);
      } catch (error) {
        if (!controller.signal.aborted) setDetailError(error instanceof Error ? error.message : '无法读取执行详情');
      }
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [recordKey, detailRefresh]);

  useEffect(() => {
    if (recordKey) {
      detailPanel.current?.scrollTo(0, 0);
      detailTitle.current?.focus({ preventScroll: true });
    }
    else if (previousId.current) {
      if (listPanel.current) listPanel.current.scrollTop = listScroll.current;
      if (openedRow.current?.isConnected) openedRow.current.focus({ preventScroll: true });
      else listTitle.current?.focus({ preventScroll: true });
    }
    previousId.current = recordKey;
  }, [recordKey]);

  const resetPage = () => { setCursors([]); if (listPanel.current) listPanel.current.scrollTop = 0; };
  const setDays = (days: number) => { setFrom(runDay(Date.now() - (days - 1) * 86_400_000)); setTo(initialDay()); resetPage(); };
  const visible = detail?.key === recordKey ? detail.value : null;

  return <section aria-label="溯源记录" className="flex min-h-0 flex-1 flex-col gap-3 text-[var(--text)]">
    <div className={`${box} ${recordKey ? 'hidden xl:block' : ''} px-3 py-3 sm:px-4`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold"><History size={16} aria-hidden="true" />筛选记录</h3>
        <button className={`${button} ml-auto`} onClick={() => { resetPage(); setRefresh(value => value + 1); }}><RefreshCw size={15} />刷新</button>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs">开始日期<input className={field} aria-label="开始日期" type="date" value={from} onChange={e => { setFrom(e.target.value); resetPage(); }} /></label>
        <label className="flex flex-col gap-1 text-xs">结束日期<input className={field} aria-label="结束日期" type="date" value={to} onChange={e => { setTo(e.target.value); resetPage(); }} /></label>
        <button className={button} onClick={() => setDays(1)}>今天</button><button className={button} onClick={() => setDays(7)}>近 7 天</button>
        <label className="flex flex-col gap-1 text-xs">执行模式<select className={field} value={mode} onChange={e => { setMode(e.target.value); resetPage(); }}><option value="">全部模式</option>{RUN_MODES.map(item => <option key={item} value={item}>{RUN_MODE_LABELS[item]}</option>)}</select></label>
        <label className="flex flex-col gap-1 text-xs">执行状态<select className={field} value={status} onChange={e => { setStatus(e.target.value); resetPage(); }}><option value="">全部状态</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <p className="mt-2 text-xs text-[var(--text-muted)]">一次执行占一行 · 北京时间倒序 · 查看不会触发设备动作。</p>
    </div>

    <div className={`grid min-h-0 flex-1 gap-3 ${recordKey ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]' : 'grid-cols-1'}`}>
      <div className={`${box} min-h-0 flex-col overflow-hidden ${recordKey ? 'hidden xl:flex' : 'flex'}`}>
        <h3 ref={listTitle} tabIndex={-1} className="border-b border-[var(--border)] p-3 text-sm font-bold">记录列表</h3>
        <div ref={listPanel} tabIndex={0} aria-label="记录列表滚动区域" className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" aria-busy={loading}>
          {loading ? <p role="status">正在读取记录…</p> : listError ? <p role="alert">{listError}</p> : !page.rows.length ? <p role="status">没有符合筛选条件的新版执行记录。</p>
            : page.rows.map(row => {
              const key = row.id;
              return <button key={key} type="button" aria-current={key === recordKey ? 'true' : undefined}
                onClick={event => { openedRow.current = event.currentTarget; listScroll.current = listPanel.current?.scrollTop ?? 0; onSelect(key); }}
                className={`${box} block w-full min-w-0 p-3 text-left hover:border-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${key === recordKey ? 'border-indigo-500' : ''}`}>
                <span className="flex flex-wrap items-center justify-between gap-2"><strong>{runName(row)}</strong><Status status={row.status} /></span>
                <span className="mt-1 block break-words text-xs text-[var(--text-muted)]">{runDateTime(row.started_at)} · {runDuration(row.started_at, row.ended_at)} · {row.operator} · {sourceName(row.source)} · {row.id.slice(0, 8)}</span>
                <span className="mt-1 block break-all text-xs text-[var(--text-muted)]">{runInputLabel(row)}</span>
                <span className="mt-1 block text-xs">{row.completed_steps}/{row.plan.length} 步成功{row.issue_stage && ` · 异常位置：${STAGE_LABELS[row.issue_stage]}`}</span>
                {row.reason && <span className="mt-1 block truncate text-xs" title={row.reason}>{row.reason}</span>}
              </button>;
            })}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] p-2">
          <button disabled={!cursors.length || loading} className={button} onClick={() => { setCursors(values => values.slice(0, -1)); listPanel.current?.scrollTo(0, 0); }}><ChevronLeft size={16} />上一页</button>
          <span className="text-xs" aria-live="polite">第 {cursors.length + 1} 页</span>
          <button disabled={!page.next || loading} className={button} onClick={() => { if (page.next) setCursors(values => [...values, page.next!]); listPanel.current?.scrollTo(0, 0); }}>下一页<ChevronRight size={16} /></button>
        </div>
      </div>

      {recordKey && <div className={`${box} flex min-h-0 min-w-0 flex-col overflow-hidden`}>
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-3">
          <button className={button} onClick={() => onSelect(null)}><ArrowLeft size={15} />返回列表</button>
          <h3 ref={detailTitle} tabIndex={-1} className="text-sm font-bold">历史详情 · 只读</h3>
          <button className={`${button} ml-auto`} onClick={() => setDetailRefresh(value => value + 1)} aria-label="刷新记录详情"><RefreshCw size={15} /></button>
        </div>
        <div ref={detailPanel} tabIndex={0} aria-label="记录详情滚动区域" className="min-h-0 flex-1 space-y-3 overflow-y-auto break-words p-3">
          {detailError && <p role="alert">{detailError}</p>}
          {!visible && !detailError && <p role="status">正在读取详情…</p>}
          {visible && <RunDetails key={recordKey} visible={visible} />}
        </div>
      </div>}
    </div>
  </section>;
}

function HardExampleButton({ runId, stepId }: { runId: string; stepId: number }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'err'>('idle');
  const [msg, setMsg] = useState('');
  const importHard = async () => {
    if (state === 'busy') return;
    setState('busy');
    setMsg('');
    try {
      const res = await fetch('/api/training/hard-examples/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, stepId, targetBatch: 'hard_examples' })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || '回流失败');
      setState('done');
      setMsg(json.message || '已回流至 hard_examples');
    } catch (e: any) {
      setState('err');
      setMsg(e?.message || '回流失败');
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" className={button} disabled={state === 'busy'} onClick={() => void importHard()}>
        {state === 'busy' ? '回流中…' : state === 'done' ? '已回流至难例批次' : '回流为难例（再标注）'}
      </button>
      {msg && <span className={`text-xs ${state === 'err' ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-300'}`}>{msg}</span>}
    </div>
  );
}

function RunDetails({ visible }: { visible: RunDetail }) {
  const { go } = useProductionLinks();
  const production = visible.parameters.production;
  const auto = (production as {automatic?:{observation:{captureId:string},method:string,mask?:{area:number},selected?:{confidence:number}}})?.automatic;
  return <>
    {production && <section className="production-section space-y-2 text-sm">
      <p className="font-bold">{production.recipeName} · {production.recipeCode} v{production.recipeVersion}</p>
      {auto && <p className="break-all">自动验证 · {auto.observation.captureId} · {auto.method}
        {auto.mask && ' · '+auto.mask.area+' px'}{auto.selected && ' · 置信度 '+(auto.selected.confidence*100).toFixed(1)+'%'}</p>}
      {production.partId ? <p>{production.partName} · {production.partCode} · {production.label} · {production.source} → {production.destination}</p> : <p>尚未匹配工件</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={() => go({tab:'recipes',id:production.recipeId, partId:production.partId,
          runId: visible.status === 'succeeded' && visible.plan.includes('path_plan') ? visible.id : undefined})}>查看来源配方</button>
        <button disabled={!production.partId} className={button} onClick={() => go({tab:'workpieces', id:production.partId})}>查看工件档案</button>
      </div>
    </section>}
    <div className="flex flex-wrap items-center gap-2"><h4 className="font-bold">{runName(visible)}</h4><Status status={visible.status} /></div>
    {visible.mode === '全流程自动' && <p className="text-xs text-[var(--text-muted)]">当前记录的是视觉算法流程，不代表机械臂抓取已执行。</p>}
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      <dt>执行编号</dt><dd className="break-all font-mono text-xs">{visible.id}</dd>
      <dt>开始 / 结束</dt><dd>{runDateTime(visible.started_at)} / {visible.ended_at === null ? '—' : runDateTime(visible.ended_at)}</dd>
      <dt>步骤 / 耗时</dt><dd>{visible.completed_steps}/{visible.plan.length} 步成功 · {runDuration(visible.started_at, visible.ended_at)}</dd>
      <dt>来源 / 操作者</dt><dd>{sourceName(visible.source)} / {visible.operator}</dd>
      <dt>输入 / 模型</dt><dd>{runInputLabel(visible)} / {visible.model}</dd>
      {visible.flowId && <><dt>算子流快照</dt><dd className="break-all font-mono text-xs">{visible.flowId} · v{visible.flowVersion ?? '?'}</dd></>}
      {visible.image_input && visible.image_input.kind !== 'live' && <><dt>输入尺寸</dt><dd>{visible.image_input.width} × {visible.image_input.height} 像素</dd></>}
      {visible.image_input?.kind === 'upload' && <><dt>上传时间</dt><dd>{runDateTime(visible.image_input.uploadedAt)}（原图仅临时保留）</dd></>}
      {visible.issue_stage && <><dt>异常位置</dt><dd>{STAGE_LABELS[visible.issue_stage]}</dd></>}
      {visible.reason && <><dt>结束原因</dt><dd>{visible.reason}</dd></>}
    </dl>
    <details className={`${box} p-2 text-sm`}><summary className="cursor-pointer font-semibold">发起时的参数快照</summary><pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(visible.parameters, null, 2)}</pre></details>
    <h4 className="font-semibold">执行步骤</h4>
    {visible.plan.map((stage, index) => {
      const attempts = visible.steps.filter(step => step.stage === stage);
      const latest = attempts.at(-1);
      const flagged = visible.issue_stage === stage;
      const pending = ['running', 'awaiting_selection'].includes(visible.status);
      return <details open={flagged} key={stage} className={`${box} p-3 text-sm ${flagged ? 'border-red-400' : ''}`}>
        <summary className="cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
          <span className="ml-1 inline-flex flex-wrap items-center gap-2 font-semibold">
            {String(index + 1).padStart(2, '0')} · {STAGE_LABELS[stage]}
            {latest ? <Status status={latest.status} /> : flagged ? <span>未执行 · 流程在此处阻断</span> : <span>{pending ? '尚未执行' : '未执行'}</span>}
          </span>
        </summary>
        {flagged && visible.reason && <p className="mt-2">{visible.reason}</p>}
        {attempts.map(step => <div key={step.id} className="mt-2 border-t border-[var(--border)] pt-2">
          <div className="flex flex-wrap items-center gap-2 text-xs"><Status status={step.status} /><span>第 {step.attempt} 次 · {runDateTime(step.started_at)} · {runDuration(step.started_at, step.ended_at)}</span></div>
          {step.summary && step.summary !== step.error && <div className="mt-2"><AlgorithmResultMetrics text={step.summary} /></div>}
          {step.error_code && <p className="result-copy mt-1 text-xs text-[var(--text-muted)]">错误码：{step.error_code}</p>}
          {step.error && <div className="mt-2"><AlgorithmResultNote tone="error" text={step.error} /></div>}
          {step.effective && <p className="result-copy mt-1 text-xs text-[var(--text-muted)]">实际参数：{Object.entries(step.effective).map(([key, value]) => `${key}=${value}`).join(' · ')}</p>}
          {stage === 'grasp_plan' && (step.output as { algorithmVersion?: string; maskArtifactId?: string } | null)?.algorithmVersion && (
            <p className="result-copy mt-1 text-xs text-[var(--text-muted)]">
              算法版本：{(step.output as { algorithmVersion: string }).algorithmVersion} · 掩膜引用：{(step.output as { maskArtifactId?: string }).maskArtifactId || '自动掩膜'}
            </p>
          )}
          {stage === 'grasp_plan' && ((step.output as { candidates?: unknown[] } | null)?.candidates?.length ?? 0) > 0 && (
            <details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold">抓取候选</summary>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap">{(step.output as { candidates: unknown[] }).candidates.map((candidate, i) => `${i + 1}. ${JSON.stringify(candidate)}`).join('\n')}</pre>
            </details>
          )}
          {step.has_image ? <>
            <Evidence url={runImage(visible.id, step.id)} />
            <HardExampleButton runId={visible.id} stepId={step.id} />
          </> : step.status !== 'running' && <p className="mt-1 text-xs text-[var(--text-muted)]">没有保存结果图</p>}
        </div>)}
      </details>;
    })}
  </>;
}
