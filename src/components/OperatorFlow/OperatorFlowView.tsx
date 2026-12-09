import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ExternalLink, FlaskConical, History, Lock, Play, Plus,
  Redo2, RefreshCw, Save, Search, Trash2, Undo2, Workflow, X, XCircle
} from 'lucide-react';
import FlowCanvas, { type CanvasEdge, type CanvasNode } from './FlowCanvas';
import {
  archiveFlow, compilePreview, fetchCatalog, fetchFlow, fetchFlows, fetchFlowVersions,
  fetchRunSnapshot, fetchSamples, runFlow, saveFlow, stepImageUrl, testOperator,
  type CatalogParam, type CatalogSnapshot, type CompileReport, type FlowDetail,
  type FlowRunSnapshot, type FlowSummary, type SampleInfo, type TestResult
} from '../../hooks/operatorFlow';
import { useDialogFocus } from '../../hooks/useDialogFocus';

const button = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs xl:text-sm font-semibold text-[var(--text)] hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40';
const primary = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-indigo-600 px-3 py-1.5 text-xs xl:text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40';
const dangerBtn = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs xl:text-sm font-semibold text-red-600 dark:text-red-300 hover:bg-red-500/20 disabled:opacity-40';
const field = 'min-h-9 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]';
const box = 'rounded-xl border border-[var(--border)] bg-[var(--surface)]';

interface Snapshot { nodes: CanvasNode[]; edges: CanvasEdge[] }
type TemplateKey = 'visual-3step' | 'rgbd-grasp' | 'full-plan' | 'blank';

const TEMPLATES: { key: TemplateKey; label: string; name: string }[] = [
  { key: 'visual-3step', label: '视觉三步', name: '视觉三步算子流' },
  { key: 'rgbd-grasp', label: 'RGB-D 抓取规划', name: 'RGB-D 抓取规划流' },
  { key: 'full-plan', label: '完整规划链', name: '感知到路径规划流' },
  { key: 'blank', label: '空白画布', name: '未命名算子流' }
];

const cloneSnapshot = (s: Snapshot): Snapshot => ({
  nodes: s.nodes.map(n => ({ ...n, params: { ...n.params } })),
  edges: s.edges.map(e => ({ id: e.id, from: { ...e.from }, to: { ...e.to } }))
});

function ParamField({ param, value, disabled, onChange }: {
  param: CatalogParam; value: unknown; disabled?: boolean; onChange: (value: unknown) => void;
}) {
  if (param.type === 'select') {
    return (
      <select aria-label={param.label} disabled={disabled} className={`${field} w-full`} value={String(value)}
        onChange={event => onChange(event.target.value)}>
        {(param.options ?? []).map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    );
  }
  if (param.type === 'toggle') {
    return (
      <label className="flex min-h-9 items-center gap-2 text-sm text-[var(--text)]">
        <input type="checkbox" disabled={disabled} checked={Boolean(value)} onChange={event => onChange(event.target.checked)} />
        {param.label}
      </label>
    );
  }
  if (param.type === 'range') {
    return (
      <div className="flex items-center gap-2">
        <input className="min-w-0 flex-1 accent-indigo-600" type="range" disabled={disabled} aria-label={param.label}
          min={param.min} max={param.max} step={param.step} value={Number(value)}
          onChange={event => onChange(Number(event.target.value))} />
        <output className="w-14 shrink-0 text-right font-mono text-xs text-indigo-600 dark:text-indigo-300">{String(value)}</output>
      </div>
    );
  }
  return (
    <input className={`${field} w-full`} type="number" disabled={disabled} aria-label={param.label}
      min={param.min} max={param.max} step={param.step} value={Number(value)}
      onChange={event => onChange(event.target.value === '' ? '' : Number(event.target.value))} />
  );
}

function paramDefaults(catalog: CatalogSnapshot, opId: string, implId?: string): { impl: string; params: Record<string, unknown> } {
  const op = catalog.operators.find(item => item.id === opId);
  const impl = op?.impls.find(item => item.id === implId) ?? op?.impls[0];
  if (!impl) return { impl: '', params: {} };
  return { impl: impl.id, params: Object.fromEntries(impl.params.map(param => [param.key, param.default])) };
}

function buildTemplate(catalog: CatalogSnapshot, key: TemplateKey): Snapshot {
  if (key === 'blank') return { nodes: [], edges: [] };
  const make = (opId: string, x: number, y: number): CanvasNode => {
    const defaults = paramDefaults(catalog, opId);
    return { id: `n-${opId}-${Math.random().toString(36).slice(2, 7)}`, op: opId, impl: defaults.impl, params: defaults.params, x, y };
  };
  const edge = (from: CanvasNode, fh: string, to: CanvasNode, th: string): CanvasEdge => ({
    id: `e-${Math.random().toString(36).slice(2, 7)}`,
    from: { nodeId: from.id, handle: fh },
    to: { nodeId: to.id, handle: th }
  });
  const detect = make('detect', 80, 80);
  const select = make('select', 390, 80);
  const segment = make('segment', 700, 80);
  if (key === 'visual-3step') {
    return { nodes: [detect, select, segment], edges: [edge(detect, 'boxes', select, 'boxes'), edge(select, 'target', segment, 'target')] };
  }
  const grasp = make('grasp_plan', 80, 360);
  if (key === 'rgbd-grasp') {
    return {
      nodes: [detect, select, segment, grasp],
      edges: [edge(detect, 'boxes', select, 'boxes'), edge(select, 'target', segment, 'target'), edge(segment, 'mask', grasp, 'mask')]
    };
  }
  const ik = make('ik', 390, 360);
  const path = make('path_plan', 700, 360);
  return {
    nodes: [detect, select, segment, grasp, ik, path],
    edges: [
      edge(detect, 'boxes', select, 'boxes'),
      edge(select, 'target', segment, 'target'),
      edge(segment, 'mask', grasp, 'mask'),
      edge(grasp, 'candidates', ik, 'cands'),
      edge(ik, 'joints', path, 'joints')
    ]
  };
}

function canvasFromDetail(catalog: CatalogSnapshot, detail: FlowDetail): Snapshot {
  const nodes: CanvasNode[] = (detail.graph?.nodes ?? []).map((node, index) => {
    const defaults = paramDefaults(catalog, node.op, node.impl);
    return {
      id: node.nodeId,
      op: node.op,
      impl: node.impl ?? defaults.impl,
      params: { ...defaults.params, ...(node.params ?? {}) },
      x: node.pos?.x ?? 80 + (index % 3) * 310,
      y: node.pos?.y ?? 80 + Math.floor(index / 3) * 280
    };
  });
  const edges: CanvasEdge[] = (detail.graph?.edges ?? []).map((edge, index) => ({
    id: edge.edgeId ?? `e${index + 1}`,
    from: { nodeId: edge.from.nodeId, handle: edge.from.handle },
    to: { nodeId: edge.to.nodeId, handle: edge.to.handle }
  }));
  return { nodes, edges };
}

function ReportView({ report }: { report: CompileReport | null | undefined }) {
  if (!report) return <p className="text-xs text-[var(--text-muted)]">尚未校验。点击「编译校验」或「保存并编译」生成报告。</p>;
  if (report.valid && !report.warnings.length) {
    return <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={14} /> 编译通过，可发起运行。</p>;
  }
  return (
    <div className="space-y-2">
      {report.valid && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={14} /> 编译通过（含告警）</p>
      )}
      {report.errors.map((item, index) => (
        <div key={`e${index}`} className="flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-2 text-xs text-red-700 dark:text-red-300">
          <XCircle size={14} className="mt-0.5 shrink-0" />
          <span><b className="font-mono">{item.code}</b> · {item.message}</span>
        </div>
      ))}
      {report.warnings.map((item, index) => (
        <div key={`w${index}`} className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{item.message}</span>
        </div>
      ))}
    </div>
  );
}

function TestModal({ title, result, onClose }: { title: string; result: TestResult; onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  const step = result.step;
  const ok = result.status === 'succeeded' && step?.status === 'succeeded';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${title} 单算子测试`}
        className="w-[560px] max-w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] p-5 shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center gap-2">
          <FlaskConical size={16} className="text-indigo-500" />
          <h3 className="text-base font-bold text-[var(--text)]">{title} · 单算子测试</h3>
          <button
            type="button"
            data-dialog-close
            className="ml-auto rounded-lg p-1 text-[var(--text-muted)] hover:bg-indigo-500/10"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className={`mb-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
          ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
        }`}>
          {ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
          {ok ? `测试通过 · 耗时 ${(result.durationMs / 1000).toFixed(2)}s` : `测试失败：${step?.error ?? '步骤未完成'}`}
        </div>
        {step?.hasImage && (
          <img className="mb-3 max-h-80 w-full rounded-xl border border-[var(--border)] bg-black/20 object-contain"
            src={stepImageUrl(result.runId, step.id)} alt="单算子测试结果图" />
        )}
        {result.metrics && (
          <div className="grid grid-cols-3 gap-2">
            {Object.entries(result.metrics).slice(0, 6).map(([key, value]) => (
              <div key={key} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2">
                <div className="truncate font-mono text-sm font-bold text-indigo-600 dark:text-indigo-300">{String(value)}</div>
                <div className="mt-0.5 truncate text-[10px] font-semibold text-[var(--text-muted)]">{key}</div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          测试记录以独立来源（flow-test）保存，不进入溯源列表、不占用任务引擎。按 Esc 关闭。
        </p>
      </div>
    </div>
  );
}

function ConfirmModal({ title, message, confirmText, danger, onConfirm, onCancel }: {
  title: string; message: string; confirmText: string; danger?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onCancel}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-[420px] max-w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] p-5 shadow-2xl"
        onClick={event => event.stopPropagation()}
      >
        <h3 className="text-base font-bold text-[var(--text)]">{title}</h3>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">{message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" data-dialog-close className={button} onClick={onCancel}>取消</button>
          <button type="button" className={danger ? dangerBtn : primary} onClick={onConfirm}>{confirmText}</button>
        </div>
      </div>
    </div>
  );
}

export default function OperatorFlowView({ onOpenTrace }: { onOpenTrace?: (runId?: string) => void }) {
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [versions, setVersions] = useState<FlowSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<FlowDetail | null>(null);
  const [name, setName] = useState('RGB-D 抓取规划流');
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<CanvasEdge[]>([]);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [history, setHistory] = useState<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] });
  const dragStartRef = useRef<Snapshot | null>(null);

  const [samples, setSamples] = useState<SampleInfo[]>([]);
  const [sampleId, setSampleId] = useState('');
  const [captureId, setCaptureId] = useState('');
  const [search, setSearch] = useState('');
  const [report, setReport] = useState<CompileReport | null>(null);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<{ title: string; result: TestResult } | null>(null);
  const [activeRun, setActiveRun] = useState<FlowRunSnapshot | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string; message: string; confirmText: string; danger?: boolean; action: () => void;
  } | null>(null);

  const opMeta = useMemo(() => new Map((catalog?.operators ?? []).map(op => [op.id, op])), [catalog]);
  const selected = useMemo(() => nodes.find(node => node.id === selectedNode) ?? null, [nodes, selectedNode]);
  const latestVersion = useMemo(() => versions.reduce((max, item) => Math.max(max, item.version), detail?.version ?? 0), [versions, detail]);
  const isOldVersion = Boolean(detail && latestVersion > 0 && detail.version < latestVersion);

  const stageStatuses = useMemo(() => {
    if (!activeRun) return undefined;
    const map: Record<string, string> = {};
    for (const step of activeRun.steps ?? []) map[step.stage] = step.status;
    const current = activeRun.current_stage ?? activeRun.currentStage;
    if (activeRun.status === 'running' && current && !map[current]) {
      map[current] = 'running';
    }
    if (activeRun.status === 'awaiting_selection') map.select = 'awaiting_selection';
    return map;
  }, [activeRun]);

  const filteredOps = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = catalog?.operators ?? [];
    if (!q) return list;
    return list.filter(op => op.label.toLowerCase().includes(q) || op.id.toLowerCase().includes(q));
  }, [catalog, search]);
  const paletteOps = useMemo(() => filteredOps.filter(op => op.canvas && !op.locked), [filteredOps]);
  const lockedOps = useMemo(() => filteredOps.filter(op => op.canvas && op.locked), [filteredOps]);
  const actionOps = useMemo(() => filteredOps.filter(op => op.action), [filteredOps]);

  const commitChange = useCallback((next: Snapshot, markDirty = true) => {
    setHistory(prev => ({
      past: [...prev.past.slice(-39), cloneSnapshot({ nodes, edges })],
      future: []
    }));
    setNodes(next.nodes);
    setEdges(next.edges);
    if (markDirty) setDirty(true);
  }, [nodes, edges]);

  const undo = useCallback(() => {
    if (isOldVersion) return;
    setHistory(prev => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      setNodes(previous.nodes);
      setEdges(previous.edges);
      setDirty(true);
      return { past: prev.past.slice(0, -1), future: [cloneSnapshot({ nodes, edges }), ...prev.future.slice(0, 39)] };
    });
  }, [isOldVersion, nodes, edges]);

  const redo = useCallback(() => {
    if (isOldVersion) return;
    setHistory(prev => {
      if (prev.future.length === 0) return prev;
      const [next, ...rest] = prev.future;
      setNodes(next.nodes);
      setEdges(next.edges);
      setDirty(true);
      return { past: [...prev.past.slice(-39), cloneSnapshot({ nodes, edges })], future: rest };
    });
  }, [isOldVersion, nodes, edges]);

  // 键盘快捷键：Ctrl+Z 撤销，Ctrl+Y / Ctrl+Shift+Z 重做。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  // 未保存草稿离开页面提醒。
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // 轮询活动运行状态并回显到画布节点。
  useEffect(() => {
    if (!activeRun || !['pending', 'running', 'awaiting_selection'].includes(activeRun.status)) return;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const snapshot = await fetchRunSnapshot(activeRun.id);
        if (alive) setActiveRun(snapshot);
      } catch {
        /* 保持上次快照 */
      }
    }, 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [activeRun]);

  const loadFlows = async () => {
    const list = await fetchFlows();
    setFlows(list);
    return list;
  };

  const applyFlowDetail = async (snapshot: CatalogSnapshot, flow: FlowDetail) => {
    const canvas = canvasFromDetail(snapshot, flow);
    setSelectedId(flow.id);
    setDetail(flow);
    setName(flow.name);
    setReport(flow.report ?? null);
    setNodes(canvas.nodes);
    setEdges(canvas.edges);
    setSelectedNode(null);
    setDirty(false);
    setHistory({ past: [], future: [] });
    setActiveRun(null);
    try {
      setVersions(await fetchFlowVersions(flow.id));
    } catch {
      setVersions([]);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [snapshot, list, sampleData] = await Promise.all([fetchCatalog(), fetchFlows(), fetchSamples()]);
        if (!alive) return;
        setCatalog(snapshot);
        setFlows(list);
        setSamples(sampleData.samples ?? []);
        setSampleId(prev => prev || sampleData.samples?.[0]?.sampleId || '');
        if (list.length) {
          const first = await fetchFlow(list[0].id);
          if (!alive) return;
          await applyFlowDetail(snapshot, first);
        } else {
          const starter = buildTemplate(snapshot, 'rgbd-grasp');
          setNodes(starter.nodes);
          setEdges(starter.edges);
        }
      } catch (loadError) {
        if (alive) setError(loadError instanceof Error ? loadError.message : '加载算子流失败');
      }
    })();
    return () => { alive = false; };
  }, []);

  const guardUnsaved = (action: () => void) => {
    if (!dirty) { action(); return; }
    setConfirmDialog({
      title: '存在未保存修改',
      message: '当前画布有尚未保存的更改，继续操作将丢弃这些修改，是否继续？',
      confirmText: '放弃修改并继续',
      danger: true,
      action: () => { setConfirmDialog(null); action(); }
    });
  };

  const openFlow = (id: string) => {
    guardUnsaved(async () => {
      if (!catalog) return;
      setBusy('open'); setError(''); setNotice('');
      try {
        const flow = await fetchFlow(id);
        await applyFlowDetail(catalog, flow);
      } catch (openError) {
        setError(openError instanceof Error ? openError.message : '打开算子流失败');
      } finally { setBusy(''); }
    });
  };

  const newFromTemplate = (key: TemplateKey) => {
    guardUnsaved(() => {
      if (!catalog) return;
      const tpl = TEMPLATES.find(item => item.key === key) ?? TEMPLATES[1];
      const starter = buildTemplate(catalog, key);
      setSelectedId(null);
      setDetail(null);
      setVersions([]);
      setName(tpl.name);
      setNodes(starter.nodes);
      setEdges(starter.edges);
      setSelectedNode(null);
      setReport(null);
      setActiveRun(null);
      setHistory({ past: [], future: [] });
      setDirty(true);
      setNotice(`已按「${tpl.label}」模板新建草稿，调整后点击「保存并编译」`);
      setError('');
    });
  };

  const addOperator = (opId: string, x: number, y: number) => {
    if (!catalog || isOldVersion) return;
    const op = opMeta.get(opId);
    if (!op || op.locked || !op.canvas) return;
    if (nodes.some(node => node.op === opId)) {
      setError(`「${op.label}」在一条流程中只能出现一次`);
      return;
    }
    const defaults = paramDefaults(catalog, opId);
    const node: CanvasNode = { id: `n-${opId}-${Math.random().toString(36).slice(2, 7)}`, op: opId, impl: defaults.impl, params: defaults.params, x, y };
    commitChange({ nodes: [...nodes, node], edges });
    setSelectedNode(node.id);
    setNotice(`已添加「${op.label}」`);
    setError('');
  };

  const moveNode = (id: string, x: number, y: number) => {
    if (!dragStartRef.current) dragStartRef.current = cloneSnapshot({ nodes, edges });
    setNodes(current => current.map(node => node.id === id ? { ...node, x, y } : node));
    setDirty(true);
  };

  const finishNodeMove = () => {
    if (!dragStartRef.current) return;
    const before = dragStartRef.current;
    dragStartRef.current = null;
    setHistory(prev => ({ past: [...prev.past.slice(-39), before], future: [] }));
  };

  const removeNode = useCallback((id: string) => {
    if (isOldVersion) return;
    commitChange({
      nodes: nodes.filter(node => node.id !== id),
      edges: edges.filter(edge => edge.from.nodeId !== id && edge.to.nodeId !== id)
    });
    if (selectedNode === id) setSelectedNode(null);
  }, [isOldVersion, commitChange, nodes, edges, selectedNode]);

  const connect = (from: { nodeId: string; handle: string }, to: { nodeId: string; handle: string }) => {
    if (isOldVersion) return;
    const filtered = edges.filter(edge => !(edge.to.nodeId === to.nodeId && edge.to.handle === to.handle));
    commitChange({ nodes, edges: [...filtered, { id: `e-${Math.random().toString(36).slice(2, 7)}`, from, to }] });
    setNotice(`已连线：${from.handle} → ${to.handle}`);
    setError('');
  };

  const removeEdge = (id: string) => {
    if (isOldVersion) return;
    commitChange({ nodes, edges: edges.filter(edge => edge.id !== id) });
  };

  const changeImpl = (nodeId: string, implId: string) => {
    if (!catalog || isOldVersion) return;
    const target = nodes.find(node => node.id === nodeId);
    if (!target) return;
    const defaults = paramDefaults(catalog, target.op, implId);
    commitChange({
      nodes: nodes.map(node => node.id === nodeId ? { ...node, impl: defaults.impl, params: defaults.params } : node),
      edges
    });
  };

  const cycleImpl = (nodeId: string) => {
    const target = nodes.find(node => node.id === nodeId);
    if (!target) return;
    const impls = opMeta.get(target.op)?.impls ?? [];
    if (impls.length <= 1) return;
    const idx = impls.findIndex(item => item.id === target.impl);
    const next = impls[(idx + 1) % impls.length];
    changeImpl(nodeId, next.id);
    setSelectedNode(nodeId);
  };

  const updateParam = (key: string, value: unknown) => {
    if (!selected || isOldVersion) return;
    commitChange({
      nodes: nodes.map(node => node.id === selected.id ? { ...node, params: { ...node.params, [key]: value } } : node),
      edges
    });
  };

  const resetParams = () => {
    if (!catalog || !selected || isOldVersion) return;
    const defaults = paramDefaults(catalog, selected.op, selected.impl);
    commitChange({
      nodes: nodes.map(node => node.id === selected.id ? { ...node, params: defaults.params } : node),
      edges
    });
  };

  const toGraph = () => ({
    contract: 'operator-graph/v0',
    modes: ['validation', 'sim'],
    nodes: nodes.map(node => ({ nodeId: node.id, op: node.op, impl: node.impl, params: node.params, pos: { x: node.x, y: node.y } })),
    edges: edges.map(edge => ({ edgeId: edge.id, type: 'flow' as const, from: edge.from, to: edge.to }))
  });

  const handleSave = async () => {
    if (!catalog) return;
    setBusy('save'); setError(''); setNotice('');
    try {
      const saved = await saveFlow({ name, graph: toGraph() });
      await loadFlows();
      const flow = await fetchFlow(saved.id);
      await applyFlowDetail(catalog, flow);
      setNotice(saved.recipeValid ? `已保存 v${saved.version}，编译通过` : `已保存 v${saved.version}，但编译未通过（画布已高亮错误）`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存失败');
    } finally { setBusy(''); }
  };

  const handleCompilePreview = async () => {
    setBusy('compile'); setError(''); setNotice('');
    try {
      const result = await compilePreview(toGraph());
      setReport(result.report);
      setNotice(result.valid ? '校验通过（尚未保存新版本）' : `发现 ${result.report.errors.length} 处编译错误，已在画布高亮`);
    } catch (compileError) {
      setError(compileError instanceof Error ? compileError.message : '编译校验失败');
    } finally { setBusy(''); }
  };

  const handleArchive = () => {
    if (!detail) return;
    setConfirmDialog({
      title: '归档算子流版本',
      message: `确认归档「${detail.name} v${detail.version}」？归档后不再出现在主列表，历史运行记录仍可追溯。`,
      confirmText: '确认归档',
      danger: true,
      action: async () => {
        setConfirmDialog(null);
        setBusy('archive'); setError(''); setNotice('');
        try {
          await archiveFlow(detail.id);
          const list = await loadFlows();
          if (catalog && list.length) {
            const next = await fetchFlow(list[0].id);
            await applyFlowDetail(catalog, next);
          } else if (catalog) {
            const starter = buildTemplate(catalog, 'rgbd-grasp');
            setSelectedId(null); setDetail(null); setVersions([]);
            setNodes(starter.nodes); setEdges(starter.edges); setDirty(false); setReport(null);
          }
          setNotice(`已归档「${detail.name} v${detail.version}」`);
        } catch (archiveError) {
          setError(archiveError instanceof Error ? archiveError.message : '归档失败');
        } finally { setBusy(''); }
      }
    });
  };

  const handleRun = async () => {
    if (!selectedId || !detail?.recipeValid) { setError('请先保存并通过编译校验'); return; }
    if (dirty) { setError('当前画布有未保存修改，请先点击「保存并编译」再发起运行'); return; }
    setBusy('run'); setError(''); setNotice('');
    try {
      const payload = captureId.trim()
        ? { requestId: crypto.randomUUID(), executionMode: 'validation', captureId: captureId.trim() }
        : { requestId: crypto.randomUUID(), executionMode: 'validation', input: { kind: 'sample' as const, sampleId } };
      if (!captureId.trim() && !sampleId) throw new Error('请选择样例图像或填写 captureId');
      const started = await runFlow(selectedId, payload);
      setActiveRun({ id: started.id, status: started.status, flowId: started.flowId, flowVersion: started.flowVersion, steps: [] });
      setNotice(`已发起运行 ${started.id.slice(0, 8)}（v${started.flowVersion}），正在追踪各节点状态…`);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '发起运行失败');
    } finally { setBusy(''); }
  };

  const handleTest = async (node: CanvasNode) => {
    if (!selectedId) { setError('请先保存算子流后再做单算子测试'); return; }
    setBusy(`test:${node.id}`); setError('');
    try {
      const payload: Parameters<typeof testOperator>[2] = { impl: node.impl, params: node.params };
      if (node.op === 'grasp_plan') {
        if (!captureId.trim()) throw new Error('抓取点规划测试需要已有 captureId');
        payload.captureId = captureId.trim();
      } else {
        if (!sampleId) throw new Error('缺少样例图像');
        payload.input = { kind: 'sample', sampleId };
      }
      const result = await testOperator(selectedId, node.op, payload);
      setTest({ title: opMeta.get(node.op)?.label ?? node.op, result });
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : '测试失败');
    } finally { setBusy(''); }
  };

  const implDef = selected ? opMeta.get(selected.op)?.impls.find(item => item.id === selected.impl) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      <header className="flex flex-wrap items-center gap-2">
        <Workflow size={18} className="text-indigo-500" />
        <h1 className="text-base xl:text-lg font-bold text-[var(--text)]">算子流编排</h1>
        <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
          感知 + 规划层 · 拖拽画布
        </span>
        {dirty && (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
            未保存修改
          </span>
        )}
        {isOldVersion && (
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
            只读历史版本 v{detail?.version}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" className={button} onClick={undo} disabled={Boolean(busy) || isOldVersion || history.past.length === 0} title="撤销 (Ctrl+Z)">
            <Undo2 size={14} />
          </button>
          <button type="button" className={button} onClick={redo} disabled={Boolean(busy) || isOldVersion || history.future.length === 0} title="重做 (Ctrl+Y)">
            <Redo2 size={14} />
          </button>
          <button type="button" className={button} onClick={() => {
            loadFlows().catch(loadError => setError(loadError instanceof Error ? loadError.message : '刷新失败'));
          }} disabled={Boolean(busy)}><RefreshCw size={14} /> 刷新</button>
          <select
            aria-label="按模板新建"
            className={`${field} max-w-[132px] text-xs font-semibold`}
            value=""
            disabled={Boolean(busy)}
            onChange={event => { if (event.target.value) newFromTemplate(event.target.value as TemplateKey); }}
          >
            <option value="">+ 新建模板…</option>
            {TEMPLATES.map(tpl => <option key={tpl.key} value={tpl.key}>{tpl.label}</option>)}
          </select>
          <button type="button" className={button} onClick={handleCompilePreview} disabled={Boolean(busy) || nodes.length === 0}>
            编译校验
          </button>
          <button type="button" className={button} onClick={handleSave} disabled={Boolean(busy)}>
            <Save size={14} /> {isOldVersion ? '另存为新版本' : '保存并编译'}
          </button>
          <button
            type="button"
            className={primary}
            onClick={handleRun}
            disabled={Boolean(busy) || !selectedId || !detail?.recipeValid || dirty}
            title={dirty ? '请先保存修改后再运行' : undefined}
          >
            <Play size={14} /> 发起运行
          </button>
        </div>
      </header>

      {(notice || error) && (
        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs xl:text-sm ${
          error
            ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        }`}>
          <span>{error || notice}</span>
          <button type="button" className="shrink-0 opacity-70 hover:opacity-100" aria-label="关闭提示" onClick={() => { setError(''); setNotice(''); }}>
            <X size={14} />
          </button>
        </div>
      )}

      {activeRun && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-[var(--text)]">
          <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">Run {activeRun.id.slice(0, 8)}</span>
          <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-semibold">
            状态：{activeRun.status}
          </span>
          {(activeRun.reason || activeRun.error) && <span className="text-red-600 dark:text-red-300">{activeRun.reason || activeRun.error}</span>}
          {onOpenTrace && (
            <button type="button" className={`${button} ml-auto min-h-7 py-1 text-xs`} onClick={() => onOpenTrace(activeRun.id)}>
              <ExternalLink size={12} /> 在溯源中查看
            </button>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2.5 overflow-hidden">
        <aside className="flex w-52 xl:w-60 shrink-0 flex-col gap-2.5 overflow-y-auto">
          <section className={`${box} p-2`}>
            <h2 className="px-2 py-1 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">我的算子流</h2>
            {flows.length === 0 && <p className="px-2 py-3 text-xs text-[var(--text-muted)]">还没有算子流，选择上方模板开始编排。</p>}
            {flows.map(flow => (
              <button
                type="button"
                key={flow.id}
                onClick={() => openFlow(flow.id)}
                className={`mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-indigo-500/10 ${
                  detail?.name === flow.name ? 'bg-indigo-500/15 ring-1 ring-indigo-500/30' : ''
                }`}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${flow.recipeValid ? 'bg-emerald-500' : 'bg-red-400'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs xl:text-sm font-semibold text-[var(--text)]">{flow.name}</span>
                  <span className="block text-[11px] text-[var(--text-muted)]">v{flow.version} · {flow.recipeValid ? '已编译' : '未通过编译'}</span>
                </span>
              </button>
            ))}
          </section>

          <section className={`${box} flex-1 p-2`}>
            <h2 className="px-2 py-1 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">算子库</h2>
            <div className="relative mt-1 px-1">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                className={`${field} min-h-8 w-full pl-7 text-xs`}
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="筛选算子…"
              />
            </div>

            <div className="mt-2 space-y-1">
              {paletteOps.map(op => {
                const used = nodes.some(node => node.op === op.id);
                return (
                  <div
                    key={op.id}
                    draggable={!isOldVersion && !used}
                    onDragStart={event => { event.dataTransfer.setData('application/ipris-op', op.id); event.dataTransfer.effectAllowed = 'move'; }}
                    className={`flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] px-2 py-1.5 transition-colors hover:border-indigo-400 ${
                      used || isOldVersion ? 'opacity-45' : 'cursor-grab'
                    }`}
                    title={used ? '已在画布中' : '拖入画布或点击右侧 + 添加'}
                  >
                    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-extrabold text-white ${op.category === 'planning' ? 'bg-amber-500' : 'bg-sky-500'}`}>
                      {op.label.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-[var(--text)]">{op.label}</span>
                      <span className="block text-[10px] text-[var(--text-muted)]">{op.impls.length} 种算法</span>
                    </span>
                    {!used && !isOldVersion && (
                      <button
                        type="button"
                        aria-label={`添加 ${op.label}`}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-indigo-500/10 hover:text-indigo-500"
                        onClick={() => addOperator(op.id, 120 + (nodes.length % 3) * 280, 100 + Math.floor(nodes.length / 3) * 240)}
                      >
                        <Plus size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {lockedOps.length > 0 && (
              <div className="mt-3">
                <p className="px-1 text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">三期开放（锁定）</p>
                {lockedOps.map(op => (
                  <div key={op.id} className="mt-1 flex items-center gap-2 rounded-lg border border-dashed border-[var(--border)] px-2 py-1.5 opacity-60">
                    <Lock size={12} className="shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate text-xs text-[var(--text-secondary)]">{op.label}</span>
                  </div>
                ))}
              </div>
            )}

            {actionOps.length > 0 && (
              <div className="mt-3">
                <p className="px-1 text-[10px] font-bold uppercase tracking-wide text-[var(--text-muted)]">任务引擎动作（不入画布）</p>
                {actionOps.map(op => (
                  <div key={op.id} className="mt-1 flex items-center gap-2 rounded-lg border border-dashed border-[var(--border)] px-2 py-1.5 opacity-55">
                    <Lock size={12} className="shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate text-xs text-[var(--text-secondary)]">{op.label}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className={`${box} flex flex-wrap items-center gap-2 px-3 py-2`}>
            <label className="shrink-0 text-xs font-semibold text-[var(--text-muted)]">名称</label>
            <input
              className={`${field} min-w-[140px] flex-1`}
              value={name}
              maxLength={60}
              disabled={isOldVersion}
              onChange={event => { setName(event.target.value); setDirty(true); }}
              placeholder="例如：混装料抓取 A"
            />
            <span className="hidden 2xl:inline shrink-0 text-[11px] text-[var(--text-muted)]">
              拖动节点 · 橙色→蓝色端口连线 · 点击连线删除 · Ctrl+滚轮缩放 · Ctrl+Z/Y 撤销重做
            </span>
          </div>
          {catalog && (
            <FlowCanvas
              catalog={catalog}
              nodes={nodes}
              edges={edges}
              selected={selectedNode}
              busy={Boolean(busy)}
              readOnly={isOldVersion}
              report={report}
              stageStatuses={stageStatuses}
              onSelect={id => setSelectedNode(id)}
              onMove={moveNode}
              onMoveEnd={finishNodeMove}
              onConnect={connect}
              onRemoveNode={removeNode}
              onRemoveEdge={removeEdge}
              onDropOperator={addOperator}
              onCycleImpl={cycleImpl}
              onTest={node => { void handleTest(node); }}
              onWarn={message => { setError(message); }}
            />
          )}
        </div>

        <aside className="flex min-h-0 w-64 xl:w-80 shrink-0 flex-col gap-2.5 overflow-y-auto">
          <section className={`${box} p-3`}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">节点参数</h2>
            {!selected && <p className="text-xs text-[var(--text-muted)]">点击画布节点切换算法实现并调整参数。</p>}
            {selected && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold text-[var(--text)]">{opMeta.get(selected.op)?.label}</span>
                  <select
                    aria-label="算法实现"
                    disabled={isOldVersion}
                    className={`${field} max-w-[140px] text-xs`}
                    value={selected.impl}
                    onChange={event => changeImpl(selected.id, event.target.value)}
                  >
                    {(opMeta.get(selected.op)?.impls ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </div>
                {(implDef?.params ?? []).map(param => (
                  <div key={param.key}>
                    <div className="mb-1 flex items-baseline justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[var(--text-secondary)]">{param.label}</span>
                      <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">{param.key}</span>
                    </div>
                    <ParamField param={param} value={selected.params[param.key]} disabled={isOldVersion} onChange={value => updateParam(param.key, value)} />
                  </div>
                ))}
                <button type="button" className={`${button} w-full`} disabled={isOldVersion} onClick={resetParams}>恢复默认值</button>
              </div>
            )}
          </section>

          <section className={`${box} p-3`}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">编译报告</h2>
            <ReportView report={report} />
          </section>

          <section className={`${box} p-3`}>
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">运行输入</h2>
            <label className="block text-xs font-semibold text-[var(--text-secondary)]">样例图像</label>
            <select className={`${field} mt-1 w-full text-xs`} value={sampleId} onChange={event => setSampleId(event.target.value)}>
              {samples.map(sample => <option key={sample.sampleId} value={sample.sampleId}>{sample.name}（{sample.width}×{sample.height}）</option>)}
            </select>
            <label className="mt-2 block text-xs font-semibold text-[var(--text-secondary)]">或使用已有 captureId（RGB-D）</label>
            <input className={`${field} mt-1 w-full text-xs`} value={captureId} onChange={event => setCaptureId(event.target.value)} placeholder="留空则用样例图像" />
            <p className="mt-2 text-[11px] leading-5 text-[var(--text-muted)]">
              执行模式固定 validation（仅计算）；真机动作由任务引擎确认流执行，不在此编排。
            </p>
          </section>

          <section className={`${box} p-3`}>
            <div className="mb-2 flex items-center gap-1.5">
              <History size={13} className="text-[var(--text-muted)]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">版本与管理</h2>
            </div>
            {detail ? (
              <div className="space-y-2">
                <p className="text-xs text-[var(--text)]">
                  <b>{detail.name}</b> · v{detail.version}
                  <span className={`ml-2 font-semibold ${detail.recipeValid ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>
                    {detail.recipeValid ? '配方有效' : '运行已锁定'}
                  </span>
                </p>
                {versions.length > 1 && (
                  <select
                    aria-label="切换历史版本"
                    className={`${field} w-full text-xs`}
                    value={detail.id}
                    onChange={event => openFlow(event.target.value)}
                  >
                    {versions.map(v => (
                      <option key={v.id} value={v.id}>
                        v{v.version} · {v.recipeValid ? '已编译' : '未通过'}{v.status === 'archived' ? '（已归档）' : v.version === latestVersion ? '（最新）' : ''}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" className={`${dangerBtn} w-full`} disabled={Boolean(busy) || detail.status === 'archived'} onClick={handleArchive}>
                  <Trash2 size={13} /> {detail.status === 'archived' ? '已归档' : '归档此版本'}
                </button>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">尚未保存的草稿</p>
            )}
          </section>
        </aside>
      </div>

      {test && <TestModal title={test.title} result={test.result} onClose={() => setTest(null)} />}
      {confirmDialog && (
        <ConfirmModal
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          danger={confirmDialog.danger}
          onConfirm={confirmDialog.action}
          onCancel={() => setConfirmDialog(null)}
        />
      )}
    </div>
  );
}
