import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, Camera, CheckCircle2, ChevronDown, Crosshair, ExternalLink, FlaskConical, History,
  Image as ImageIcon, Loader2, Lock, Play, Plus, Redo2, RefreshCw, Rocket, Save, Search, SlidersHorizontal,
  Square, Trash2, Undo2, Upload, Workflow, X, XCircle
} from 'lucide-react';
import FlowCanvas, { type CanvasEdge, type CanvasNode, type NodeTestState } from './FlowCanvas';
import { ManualSelectModal, NodeResultPanel } from './NodeResultPanel';
import {
  archiveFlow, cancelFlowRun, compilePreview, fetchCameras, fetchCatalog, fetchFlow,
  fetchFlowOptions, fetchFlows, fetchFlowVersions, fetchRunSnapshot, fetchSamples, publishFlow,
  runFlow, saveFlow, stepImageUrl, submitManualSelection, submitManualTestSelection, testOperator,
  triggerSimCapture, unpublishFlow, uploadFlowImage,
  type CameraDeviceOption, type CatalogParam, type CatalogSnapshot, type CompileReport,
  type FlowDetail, type FlowOptionsSnapshot, type FlowRunSnapshot, type FlowSummary,
  type SampleInfo, type TestResult, type UploadedAsset
} from '../../hooks/operatorFlow';
import { useDialogFocus } from '../../hooks/useDialogFocus';

const button = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs xl:text-sm font-semibold text-[var(--text)] hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-40';
const primary = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-indigo-600 px-3 py-1.5 text-xs xl:text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-40';
const dangerBtn = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs xl:text-sm font-semibold text-red-600 dark:text-red-300 hover:bg-red-500/20 disabled:opacity-40';
const field = 'min-h-9 min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-[var(--text)]';
const box = 'rounded-xl border border-[var(--border)] bg-[var(--surface)]';

interface Snapshot { nodes: CanvasNode[]; edges: CanvasEdge[] }
type TemplateKey = 'visual-3step' | 'rgbd-grasp' | 'full-plan' | 'multiview-m4' | 'blank';
type InputKind = 'sample' | 'upload' | 'live' | 'rgbd';
type RightTab = 'params' | 'result';

const TEMPLATES: { key: TemplateKey; label: string; name: string; desc: string }[] = [
  { key: 'visual-3step', label: '视觉三步', name: '视觉三步算子流', desc: '检测 → 选择 → 分割' },
  { key: 'rgbd-grasp', label: 'RGB-D 抓取规划', name: 'RGB-D 抓取规划流', desc: '视觉三步 + 抓取规划' },
  { key: 'full-plan', label: '完整规划链', name: '感知到路径规划流', desc: '视觉 → 抓取 → IK → 路径' },
  { key: 'multiview-m4', label: '多视角规划 (M4)', name: '多视角位姿微调规划流', desc: '抓取规划 → 视角对齐 → 匹配 → 微调 → IK → 路径' },
  { key: 'blank', label: '空白画布', name: '未命名算子流', desc: '从空画布自由拖入算子' }
];

const OPTION_LABELS: Record<string, string> = {
  home: '默认零位 (home)',
  low_elbow: '低肘姿态 (low_elbow)',
  high_elbow: '高肘姿态 (high_elbow)',
  gray_centroid: '灰度质心 (gray_centroid)',
  center: '中心优先 (center)',
  largest: '最大面积 (largest)',
  confidence: '最高置信度 (confidence)',
  top_clear: '无遮挡优先·混装 (top_clear)',
  nearest_origin: '最近邻顺序 (nearest_origin)'
};

const cloneSnapshot = (s: Snapshot): Snapshot => ({
  nodes: s.nodes.map(n => ({ ...n, params: { ...n.params } })),
  edges: s.edges.map(e => ({ id: e.id, from: { ...e.from }, to: { ...e.to } }))
});

function ParamField({ param, value, disabled, options, onChange }: {
  param: CatalogParam; value: unknown; disabled?: boolean;
  options?: FlowOptionsSnapshot | null; onChange: (value: unknown) => void;
}) {
  if (param.type === 'select') {
    const items: { value: string; label: string }[] = param.source === 'scenes' && options?.scenes?.length
      ? options.scenes.map(s => ({ value: s.id, label: `${s.label} (${s.obstacleCount} 障碍)` }))
      : param.source === 'models' && options?.models?.length
        ? options.models.map(m => ({ value: m, label: OPTION_LABELS[m] ?? m.replace(/XNet/gi, 'OARS-net') }))
        : (param.options ?? []).map(opt => ({ value: opt, label: OPTION_LABELS[opt] ?? opt }));
    const currentStr = String(value ?? '');
    const withCurrent = currentStr && !items.some(i => i.value === currentStr)
      ? [{ value: currentStr, label: `${currentStr.replace(/XNet/gi, 'OARS-net')}（当前）` }, ...items]
      : items;
    const matchedModel = param.source === 'models' && options?.modelDetails?.length
      ? (options.modelDetails.find(m => m.name === currentStr)
        || (['yolo26', 'OARS-net', 'XNet'].includes(currentStr)
          ? options.modelDetails.find(m => m.is_active)
          : null))
      : null;
    return (
      <div className="space-y-1.5">
        <select aria-label={param.label} disabled={disabled} className={`${field} w-full text-xs`} value={currentStr}
          onChange={event => onChange(event.target.value)}>
          {withCurrent.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {param.source === 'models' && matchedModel && (
          <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 px-2.5 py-1.5 text-[11px] text-slate-700">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-indigo-800">
                可检测类别 ({matchedModel.class_names?.length || matchedModel.num_classes || 0} 类)
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {matchedModel.box_format}
                {matchedModel.val_map != null ? ` · mAP ${(matchedModel.val_map <= 1.0001 ? matchedModel.val_map * 100 : matchedModel.val_map).toFixed(1)}%` : ''}
              </span>
            </div>
            {matchedModel.class_names && matchedModel.class_names.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {matchedModel.class_names.slice(0, 8).map((cls, idx) => (
                  <span key={`${matchedModel.name}-cls-${idx}`} className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 border border-indigo-200/70">
                    <span className="font-mono text-indigo-400">{idx}:</span>{cls}
                  </span>
                ))}
                {matchedModel.class_names.length > 8 && (
                  <span className="text-[10px] text-slate-500">+{matchedModel.class_names.length - 8} 类</span>
                )}
              </div>
            ) : (
              <p className="mt-0.5 text-[10px] text-amber-700">
                暂未解析类别，可在「模型管理」点击「读取权重类别」自动识别。
              </p>
            )}
          </div>
        )}
      </div>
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
  if (key === 'multiview-m4') {
    const g = make('grasp_plan', 80, 80);
    const va = make('view_align', 390, 80);
    const vm = make('view_match', 700, 80);
    const pr = make('pose_refine', 80, 360);
    return {
      nodes: [g, va, vm, pr, ik, path],
      edges: [
        edge(g, 'candidates', pr, 'candidates'),
        edge(va, 'viewPlan', vm, 'viewPlan'),
        edge(vm, 'viewMatch', pr, 'viewMatch'),
        edge(pr, 'candidates', ik, 'cands'),
        edge(ik, 'joints', path, 'joints')
      ]
    };
  }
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

const STAGE_NATURAL_ORDER = ['detect', 'select', 'segment', 'grasp_plan', 'ik', 'path_plan'] as const;
const INTRINSIC_PREREQ: Partial<Record<string, string>> = {
  select: 'detect',
  segment: 'select',
  ik: 'grasp_plan',
  path_plan: 'ik'
};

function computePlanStages(nodes: CanvasNode[], edges: CanvasEdge[]): string[] {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const indeg = new Map<string, number>(nodes.map(n => [n.id, 0]));
  const next = new Map<string, string[]>(nodes.map(n => [n.id, []]));
  for (const e of edges) {
    if (!byId.has(e.from.nodeId) || !byId.has(e.to.nodeId)) continue;
    next.get(e.from.nodeId)!.push(e.to.nodeId);
    indeg.set(e.to.nodeId, (indeg.get(e.to.nodeId) ?? 0) + 1);
  }
  const orderOf = (op: string) => {
    const idx = STAGE_NATURAL_ORDER.indexOf(op as typeof STAGE_NATURAL_ORDER[number]);
    return idx >= 0 ? idx : 99;
  };
  const queue = nodes.filter(n => (indeg.get(n.id) ?? 0) === 0).sort((a, b) => orderOf(a.op) - orderOf(b.op));
  const ordered: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    if (!ordered.includes(cur.op)) ordered.push(cur.op);
    for (const toId of next.get(cur.id) ?? []) {
      const deg = (indeg.get(toId) ?? 1) - 1;
      indeg.set(toId, deg);
      if (deg === 0) {
        const target = byId.get(toId);
        if (target) {
          queue.push(target);
          queue.sort((a, b) => orderOf(a.op) - orderOf(b.op));
        }
      }
    }
  }
  for (const n of [...nodes].sort((a, b) => orderOf(a.op) - orderOf(b.op))) {
    if (!ordered.includes(n.op)) ordered.push(n.op);
  }
  return ordered;
}

function TestModal({ title, result, nextHint, onClose }: { title: string; result: TestResult; nextHint?: string; onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onClose);
  const step = result.step;
  const ok = step?.status === 'succeeded';
  return createPortal(
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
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
          <button type="button" data-dialog-close className="ml-auto rounded-lg p-1 text-[var(--text-muted)] hover:bg-indigo-500/10" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className={`mb-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
          ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
        }`}>
          {ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
          {ok ? `测试通过 · 耗时 ${(result.durationMs / 1000).toFixed(2)}s` : `测试失败：${step?.error ?? '步骤未完成'}`}
        </div>
        {step?.summary && (
          <p className="mb-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            {step.summary}
          </p>
        )}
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
        {ok && nextHint && (
          <p className="mt-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            {nextHint}
          </p>
        )}
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          测试记录以独立来源（flow-test）保存，不进入溯源列表、不占用任务引擎。按 Esc 关闭。
        </p>
      </div>
    </div>,
    document.body
  );
}

function ConfirmModal({ title, message, confirmText, danger, onConfirm, onCancel }: {
  title: string; message: string; confirmText: string; danger?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(true, onCancel);
  return createPortal(
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onCancel}>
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
    </div>,
    document.body
  );
}

export default function OperatorFlowView({
  onOpenTrace,
  initialFlowId,
  userRole,
  onCreateTaskFromFlow
}: {
  onOpenTrace?: (runId?: string) => void;
  initialFlowId?: string | null;
  userRole?: string;
  onCreateTaskFromFlow?: (flowId: string) => void;
}) {
  const canPublish = userRole !== 'operator';
  const [catalog, setCatalog] = useState<CatalogSnapshot | null>(null);
  const [flowOptions, setFlowOptions] = useState<FlowOptionsSnapshot | null>(null);
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [versions, setVersions] = useState<FlowSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<FlowDetail | null>(null);
  const [name, setName] = useState('');
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<CanvasEdge[]>([]);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<RightTab>('params');
  const [leftTab, setLeftTab] = useState<'ops' | 'flows'>('ops');
  const [flowDrawerOpen, setFlowDrawerOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [testSession, setTestSession] = useState<{ runId: string; passedStages: string[] } | null>(null);
  const [manualTestRun, setManualTestRun] = useState<FlowRunSnapshot | null>(null);

  const [history, setHistory] = useState<{ past: Snapshot[]; future: Snapshot[] }>({ past: [], future: [] });
  const dragStartRef = useRef<Snapshot | null>(null);

  // 多源运行输入状态
  const [inputKind, setInputKind] = useState<InputKind>('sample');
  const [samples, setSamples] = useState<SampleInfo[]>([]);
  const [sampleId, setSampleId] = useState('');
  const [uploadedAsset, setUploadedAsset] = useState<UploadedAsset | null>(null);
  const [cameras, setCameras] = useState<CameraDeviceOption[]>([]);
  const [camerasLoaded, setCamerasLoaded] = useState(false);
  const [cameraIndex, setCameraIndex] = useState<number>(0);
  const [captureId, setCaptureId] = useState('');
  const [initialLoading, setInitialLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [report, setReport] = useState<CompileReport | null>(null);
  const [busy, setBusy] = useState('');
  const [testingElapsedSec, setTestingElapsedSec] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<{ title: string; result: TestResult; nextHint?: string } | null>(null);
  const [activeRun, setActiveRun] = useState<FlowRunSnapshot | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string; message: string; confirmText: string; danger?: boolean; action: () => void;
  } | null>(null);

  const opMeta = useMemo(() => new Map((catalog?.operators ?? []).map(op => [op.id, op])), [catalog]);
  const selected = useMemo(() => nodes.find(node => node.id === selectedNode) ?? null, [nodes, selectedNode]);
  const latestVersion = useMemo(() => versions.reduce((max, item) => Math.max(max, item.version), detail?.version ?? 0), [versions, detail]);
  const isOldVersion = Boolean(detail && latestVersion > 0 && detail.version < latestVersion);
  const isFullRun = Boolean(activeRun && activeRun.id !== testSession?.runId);
  const runActive = Boolean(isFullRun && activeRun && ['pending', 'running', 'awaiting_selection'].includes(activeRun.status));
  const needsRgbd = useMemo(() => nodes.some(n => n.op === 'grasp_plan' || n.op === 'pose'), [nodes]);

  const stageStatuses = useMemo(() => {
    if (!activeRun) return undefined;
    const map: Record<string, string> = {};
    for (const step of activeRun.steps ?? []) map[step.stage] = step.status;
    if (isFullRun) {
      const current = activeRun.current_stage ?? activeRun.currentStage;
      if (activeRun.status === 'running' && current && !map[current]) {
        map[current] = 'running';
      }
      if (activeRun.status === 'awaiting_selection') map.select = 'awaiting_selection';
    }
    return map;
  }, [activeRun, isFullRun]);

  const testStates = useMemo(() => {
    const passed = new Set(testSession?.passedStages ?? []);
    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const result: Record<string, NodeTestState> = {};
    for (const node of nodes) {
      const opPassed = passed.has(node.op);
      if (node.op === 'detect') {
        result[node.id] = {
          enabled: true,
          passed: opPassed,
          hint: opPassed ? '重新测试「目标检测」（会重置下游测试状态）' : '使用当前运行输入测试「目标检测」'
        };
        continue;
      }
      const upstreamOps = new Set<string>();
      for (const e of edges) {
        if (e.to.nodeId !== node.id) continue;
        const src = nodeById.get(e.from.nodeId);
        if (src) upstreamOps.add(src.op);
      }
      const intrinsic = INTRINSIC_PREREQ[node.op];
      if (intrinsic) upstreamOps.add(intrinsic);
      if (node.op === 'grasp_plan' && upstreamOps.size === 0) {
        result[node.id] = {
          enabled: true,
          passed: opPassed,
          hint: opPassed ? '重新测试「抓取规划」' : '使用 RGB-D captureId 独立测试「抓取规划」'
        };
        continue;
      }
      const missing = [...upstreamOps].filter(op => !passed.has(op));
      if (missing.length === 0) {
        result[node.id] = {
          enabled: true,
          passed: opPassed,
          hint: opPassed ? `重新测试「${opMeta.get(node.op)?.label ?? node.op}」` : `上游已通过，点击复用结果测试「${opMeta.get(node.op)?.label ?? node.op}」`
        };
      } else {
        const names = missing.map(op => opMeta.get(op)?.label ?? op).join('、');
        result[node.id] = {
          enabled: false,
          passed: false,
          hint: `请先测试通过上游「${names}」`
        };
      }
    }
    return result;
  }, [nodes, edges, testSession, opMeta]);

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

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  // 轮询活动全流运行状态（单步测试会话不轮询）；进入 awaiting_selection 时提示人工选点。
  useEffect(() => {
    if (!activeRun || !isFullRun || !['pending', 'running', 'awaiting_selection'].includes(activeRun.status)) return;
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const snapshot = await fetchRunSnapshot(activeRun.id);
        if (!alive) return;
        setActiveRun(snapshot);
        if (snapshot.status === 'awaiting_selection' && activeRun.status !== 'awaiting_selection') {
          setManualModalOpen(true);
        }
      } catch {
        /* 保持上次快照 */
      }
    }, 1200);
    return () => { alive = false; window.clearInterval(timer); };
  }, [activeRun]);

  const refreshOptions = async () => {
    try {
      const opts = await fetchFlowOptions();
      setFlowOptions(opts);
      if (!captureId && opts.recentCaptures.length > 0) {
        setCaptureId(opts.recentCaptures[0].id);
      }
      return opts;
    } catch {
      return null;
    }
  };

  const loadFlows = async () => {
    const list = await fetchFlows();
    setFlows(list);
    return list;
  };

  const selectNode = useCallback((id: string | null) => {
    setSelectedNode(id);
    if (id !== null) setFlowDrawerOpen(false);
  }, []);

  const openFlowDrawer = useCallback(() => {
    setSelectedNode(null);
    setFlowDrawerOpen(true);
  }, []);

  const toggleFlowDrawer = useCallback(() => {
    setFlowDrawerOpen(open => {
      if (!open) setSelectedNode(null);
      return !open;
    });
  }, []);

  const closeRightPanel = useCallback(() => {
    setSelectedNode(null);
    setFlowDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (selectedNode === null && !flowDrawerOpen) return;
    if (test || manualModalOpen || manualTestRun || confirmDialog || templateMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      closeRightPanel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNode, flowDrawerOpen, test, manualModalOpen, manualTestRun, confirmDialog, templateMenuOpen, closeRightPanel]);

  const applyFlowDetail = (snapshot: CatalogSnapshot, flow: FlowDetail) => {
    const canvas = canvasFromDetail(snapshot, flow);
    setSelectedId(flow.id);
    setDetail(flow);
    setName(flow.name);
    setReport(flow.report ?? null);
    setNodes(canvas.nodes);
    setEdges(canvas.edges);
    setSelectedNode(null);
    setFlowDrawerOpen(false);
    setDirty(false);
    setHistory({ past: [], future: [] });
    setActiveRun(null);
    setTestSession(null);
    setManualTestRun(null);
    setManualModalOpen(false);
    // 版本历史异步拉取，不阻塞当前流程图渲染。
    fetchFlowVersions(flow.id)
      .then(list => setVersions(list))
      .catch(() => setVersions([]));
  };

  // 模板下拉菜单：点击外部或按 Esc 自动关闭。
  useEffect(() => {
    if (!templateMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(event.target as Node)) {
        setTemplateMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTemplateMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [templateMenuOpen]);

  const ensureCatalog = async (): Promise<CatalogSnapshot | null> => {
    if (catalog) return catalog;
    try {
      const snapshot = await fetchCatalog();
      setCatalog(snapshot);
      return snapshot;
    } catch (err) {
      setError(err instanceof Error ? `算子目录加载失败：${err.message}` : '算子目录加载失败，请确认后端已启动后点击「刷新」');
      return null;
    }
  };

  const loadCameraList = useCallback(async () => {
    const camList = await fetchCameras().catch(() => [] as CameraDeviceOption[]);
    setCameras(camList);
    setCamerasLoaded(true);
    if (camList.length > 0) setCameraIndex(prev => (camList.some(c => (c.index ?? 0) === prev) ? prev : (camList[0].index ?? 0)));
  }, []);

  // 仅当用户切换到「相机」输入时按需枚举摄像头，避免进入页面时 spawn Python 扫描 10 个端口阻塞 2 秒。
  useEffect(() => {
    if (inputKind === 'live' && !camerasLoaded) {
      void loadCameraList();
    }
  }, [inputKind, camerasLoaded, loadCameraList]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // 关键路径：仅并行拉取毫秒级的目录与算子流列表，立即渲染首帧流程图；不等待慢速设备枚举。
        const [snapshot, list] = await Promise.all([
          fetchCatalog(),
          fetchFlows().catch(() => [] as FlowDetail[])
        ]);
        if (!alive) return;
        setCatalog(snapshot);
        setFlows(list);
        if (list.length) {
          const preferred = initialFlowId ? list.find(item => item.id === initialFlowId) : null;
          if (preferred) {
            applyFlowDetail(snapshot, preferred);
          } else if (initialFlowId) {
            const fetched = await fetchFlow(initialFlowId).catch(() => null);
            applyFlowDetail(snapshot, fetched ?? list[0]);
          } else {
            // 列表接口已返回完整 graph/recipe/report，直接渲染，省去二次串行请求。
            applyFlowDetail(snapshot, list[0]);
          }
        } else {
          const starter = buildTemplate(snapshot, 'rgbd-grasp');
          setName('RGB-D 抓取规划流');
          setNodes(starter.nodes);
          setEdges(starter.edges);
          setSelectedNode(null);
        }
      } catch (loadError) {
        if (alive) setError(loadError instanceof Error ? loadError.message : '加载算子流失败，请点击「刷新」重试');
      } finally {
        if (alive) setInitialLoading(false);
      }
    })();

    // 非阻塞后台预热：样例与动态选项独立更新，不阻塞画布渲染。
    fetchSamples()
      .then(sampleData => {
        if (!alive) return;
        setSamples(sampleData.samples ?? []);
        setSampleId(prev => prev || sampleData.samples?.[0]?.sampleId || '');
      })
      .catch(() => {});
    fetchFlowOptions()
      .then(opts => {
        if (!alive || !opts) return;
        setFlowOptions(opts);
        if (opts.recentCaptures.length > 0) setCaptureId(prev => prev || opts.recentCaptures[0].id);
      })
      .catch(() => {});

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
      const snap = await ensureCatalog();
      if (!snap) return;
      setBusy('open'); setError(''); setNotice('');
      try {
        const flow = await fetchFlow(id);
        await applyFlowDetail(snap, flow);
      } catch (openError) {
        setError(openError instanceof Error ? openError.message : '打开算子流失败');
      } finally { setBusy(''); }
    });
  };

  const newFromTemplate = (key: TemplateKey) => {
    setTemplateMenuOpen(false);
    guardUnsaved(async () => {
      const snap = await ensureCatalog();
      if (!snap) return;
      const tpl = TEMPLATES.find(item => item.key === key) ?? TEMPLATES[1];
      const starter = buildTemplate(snap, key);
      setSelectedId(null);
      setDetail(null);
      setVersions([]);
      setName(tpl.name);
      setNodes(starter.nodes);
      setEdges(starter.edges);
      setSelectedNode(null);
      setFlowDrawerOpen(false);
      setReport(null);
      setActiveRun(null);
      setTestSession(null);
      setManualTestRun(null);
      setManualModalOpen(false);
      setHistory({ past: [], future: [] });
      setDirty(true);
      if (key === 'rgbd-grasp' || key === 'full-plan') setInputKind('rgbd');
      else if (key === 'visual-3step') setInputKind('sample');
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
    setNotice(`已添加「${op.label}」，点击画布节点可调整参数`);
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
      if (!saved.recipeValid) openFlowDrawer();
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
      if (!result.valid) openFlowDrawer();
      setNotice(result.valid ? '校验通过（尚未保存新版本）' : `发现 ${result.report.errors.length} 处编译错误，已在画布高亮`);
    } catch (compileError) {
      setError(compileError instanceof Error ? compileError.message : '编译校验失败');
    } finally { setBusy(''); }
  };

  const handleSimCapture = async () => {
    setBusy('capture'); setError(''); setNotice('');
    try {
      const captured = await triggerSimCapture();
      setCaptureId(captured.id);
      setInputKind('rgbd');
      await refreshOptions();
      setNotice(
        captured.calibrationId
          ? `仿真 RGB-D 抓帧成功（已绑定标定 #${captured.calibrationId}），captureId 已自动填入`
          : '仿真 RGB-D 抓帧成功（未绑定激活标定：如需执行抓取规划，请先在「标定中心」激活仿真标定）'
      );
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : '仿真抓帧失败');
    } finally { setBusy(''); }
  };

  const handleUploadFile = async (file: File | null) => {
    if (!file) return;
    setBusy('upload'); setError(''); setNotice('');
    try {
      const asset = await uploadFlowImage(file);
      setUploadedAsset(asset);
      setInputKind('upload');
      setNotice(`已上传图像 ${asset.name}（${asset.width}×${asset.height}）`);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : '上传图像失败');
    } finally { setBusy(''); }
  };

  const handleTogglePublish = async () => {
    if (!detail || !catalog) return;
    if (!detail.published && (dirty || !detail.recipeValid)) {
      setError('请先保存并通过编译校验后再发布到算法监控');
      return;
    }
    setBusy('publish'); setError(''); setNotice('');
    try {
      const updated = detail.published ? await unpublishFlow(detail.id) : await publishFlow(detail.id);
      await loadFlows();
      applyFlowDetail(catalog, updated);
      setNotice(updated.published
        ? `已发布「${updated.name} v${updated.version}」到算法监控，现在可在监控页直接运行`
        : `已取消发布「${updated.name} v${updated.version}」`);
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : '更新发布状态失败');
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
      const base = { requestId: crypto.randomUUID(), executionMode: 'validation' };
      let payload: Parameters<typeof runFlow>[1];
      if (inputKind === 'rgbd') {
        if (!captureId.trim()) { openFlowDrawer(); throw new Error('请先点击「一键仿真抓帧」或选择/填写已有 RGB-D captureId'); }
        payload = { ...base, captureId: captureId.trim() };
      } else if (inputKind === 'upload') {
        if (!uploadedAsset) { openFlowDrawer(); throw new Error('请先上传一张 JPEG / PNG 图像'); }
        payload = { ...base, input: { kind: 'upload', assetId: uploadedAsset.assetId } };
      } else if (inputKind === 'live') {
        const cam = cameras.find(c => (c.index ?? 0) === cameraIndex) ?? { index: cameraIndex, type: 'webcam' as const };
        payload = { ...base, input: { kind: 'live', camera: { index: cam.index ?? 0, type: cam.type ?? 'webcam', serial: cam.serial } } };
      } else {
        if (!sampleId) { openFlowDrawer(); throw new Error('请选择样例图像'); }
        payload = { ...base, input: { kind: 'sample', sampleId } };
      }
      const started = await runFlow(selectedId, payload);
      setActiveRun({ id: started.id, status: started.status, flowId: started.flowId, flowVersion: started.flowVersion, steps: [] });
      setRightTab('result');
      setNotice(`已发起运行 ${started.id.slice(0, 8)}（v${started.flowVersion}），点击任意节点可直接在右侧查看结果图与指标`);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : '发起运行失败');
    } finally { setBusy(''); }
  };

  const handleCancelRun = async () => {
    if (!activeRun) return;
    setBusy('cancel'); setError('');
    try {
      await cancelFlowRun(activeRun.id);
      const snapshot = await fetchRunSnapshot(activeRun.id);
      setActiveRun(snapshot);
      setManualModalOpen(false);
      setNotice('已请求停止当前运行');
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : '停止运行失败');
    } finally { setBusy(''); }
  };

  const handleManualPick = async (index: number) => {
    if (!activeRun) return;
    setBusy('manual'); setError('');
    try {
      await submitManualSelection(activeRun.id, index);
      setManualModalOpen(false);
      const snapshot = await fetchRunSnapshot(activeRun.id);
      setActiveRun(snapshot);
      setNotice(`已选中目标 #${index + 1}，正在续跑后续算子…`);
    } catch (pickError) {
      setError(pickError instanceof Error ? pickError.message : '提交人工选点失败');
    } finally { setBusy(''); }
  };

  const handleManualTestPick = async (index: number) => {
    if (!manualTestRun) return;
    const runId = manualTestRun.id;
    const t0 = Date.now();
    setBusy('manual-test'); setError('');
    try {
      await submitManualTestSelection(runId, index);
      setManualTestRun(null);
      const snapshot = await fetchRunSnapshot(runId);
      setActiveRun(snapshot);
      const passedStages = [...new Set((snapshot.steps ?? []).filter(s => s.status === 'succeeded').map(s => s.stage))];
      setTestSession({ runId, passedStages });
      const selectStep = (snapshot.steps ?? []).filter(s => s.stage === 'select').at(-1) ?? null;
      const downstream = nodes.filter(n => edges.some(e => e.from.nodeId === nodes.find(x => x.op === 'select')?.id && e.to.nodeId === n.id));
      const nextHint = downstream.length
        ? `已解锁下游「${downstream.map(n => opMeta.get(n.op)?.label ?? n.op).join('、')}」，可直接点击其「测试」按钮继续验证。`
        : undefined;
      setTest({
        title: opMeta.get('select')?.label ?? '目标选择',
        nextHint,
        result: {
          runId,
          source: 'flow-test',
          status: snapshot.status,
          passedStages,
          step: selectStep ? {
            id: selectStep.id, stage: selectStep.stage, status: selectStep.status,
            summary: selectStep.summary ?? null, error: selectStep.error ?? null,
            errorCode: selectStep.error_code ?? selectStep.errorCode ?? null,
            hasImage: Boolean(selectStep.has_image)
          } : null,
          metrics: selectStep?.effective ?? null,
          durationMs: Date.now() - t0
        }
      });
    } catch (pickError) {
      setError(pickError instanceof Error ? pickError.message : '提交人工选点测试失败');
    } finally { setBusy(''); }
  };

  const handleTest = async (node: CanvasNode) => {
    setBusy(`test:${node.id}`); setError('');
    try {
      const planStages = computePlanStages(nodes, edges);
      const payload: Parameters<typeof testOperator>[2] = {
        impl: node.impl,
        params: node.params,
        planStages
      };
      const isChained = node.op !== 'detect' && Boolean(testSession?.runId) && (
        node.op !== 'grasp_plan' || edges.some(e => e.to.nodeId === node.id)
      );
      if (isChained && testSession?.runId) {
        payload.runId = testSession.runId;
        if (node.op === 'grasp_plan' && captureId.trim()) payload.captureId = captureId.trim();
      } else if (node.op === 'grasp_plan') {
        if (!captureId.trim()) {
          openFlowDrawer();
          throw new Error('抓取点规划测试需要已有 RGB-D captureId（可在「流程设置」点击一键仿真抓帧）');
        }
        payload.captureId = captureId.trim();
      } else if (node.op === 'detect') {
        if (inputKind === 'rgbd') {
          if (!captureId.trim()) {
            openFlowDrawer();
            throw new Error('RGB-D 模式测试需先获取 captureId（可在「流程设置」点击一键仿真抓帧）');
          }
          payload.captureId = captureId.trim();
        } else if (inputKind === 'upload') {
          if (!uploadedAsset) {
            openFlowDrawer();
            throw new Error('请先在「流程设置」上传一张 JPEG / PNG 图片');
          }
          payload.input = { kind: 'upload', assetId: uploadedAsset.assetId };
        } else if (inputKind === 'live') {
          const cam = cameras.find(c => (c.index ?? 0) === cameraIndex) ?? { index: cameraIndex, type: 'webcam' as const };
          payload.input = { kind: 'live', camera: { index: cam.index ?? 0, type: cam.type ?? 'webcam', serial: cam.serial } };
        } else {
          if (!sampleId) throw new Error('缺少样例图像');
          payload.input = { kind: 'sample', sampleId };
        }
      } else {
        throw new Error('请先测试通过上游算子，再测试当前算子');
      }

      const result = await testOperator(selectedId ?? 'draft', node.op, payload);
      const snapshot = await fetchRunSnapshot(result.runId).catch(() => null);
      if (snapshot) setActiveRun(snapshot);

      if (result.awaitingSelection && snapshot) {
        setTestSession({ runId: result.runId, passedStages: result.passedStages ?? ['detect'] });
        setManualTestRun(snapshot);
        return;
      }

      const passedStages: string[] = result.passedStages
        ?? Array.from(new Set<string>((snapshot?.steps ?? []).filter(s => s.status === 'succeeded').map(s => s.stage)));
      setTestSession({ runId: result.runId, passedStages });

      const downstream = nodes.filter(n => edges.some(e => e.from.nodeId === node.id && e.to.nodeId === n.id));
      const nextHint = result.step?.status === 'succeeded' && downstream.length > 0
        ? `上游已通过，已解锁下游「${downstream.map(n => opMeta.get(n.op)?.label ?? n.op).join('、')}」，关闭窗口后可直接点击其「测试」按钮继续验证。`
        : undefined;
      setTest({ title: opMeta.get(node.op)?.label ?? node.op, result, nextHint });
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : '测试失败');
    } finally { setBusy(''); }
  };

  const testingNodeId = busy.startsWith('test:') ? busy.slice(5) : null;
  const testingNode = useMemo(
    () => (testingNodeId ? nodes.find(n => n.id === testingNodeId) ?? null : null),
    [testingNodeId, nodes]
  );

  // 单算子测试进行中每秒刷新计时，提供明确运行反馈，避免模型推理耗时期间给用户「无响应/失败」错觉。
  useEffect(() => {
    if (!testingNodeId) {
      setTestingElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setTestingElapsedSec(0);
    const timer = window.setInterval(() => {
      setTestingElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [testingNodeId]);

  // 切换运行输入源时清空单步测试会话，避免下游复用旧输入帧。
  useEffect(() => {
    setTestSession(null);
  }, [inputKind, sampleId, uploadedAsset?.assetId, captureId]);

  const implDef = selected ? opMeta.get(selected.op)?.impls.find(item => item.id === selected.impl) : null;
  const compileErrorCount = report?.errors.length ?? 0;
  const compilePassed = Boolean(detail?.recipeValid || (report && report.errors.length === 0));
  const inputSummary = inputKind === 'rgbd'
    ? (captureId.trim() ? `RGB-D · ${captureId.trim().slice(0, 6)}` : 'RGB-D · 待抓帧')
    : inputKind === 'upload'
      ? (uploadedAsset ? `上传 · ${uploadedAsset.name.slice(0, 10)}` : '上传 · 未选图')
      : inputKind === 'live'
        ? `相机 #${cameraIndex}`
        : '样例';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* 单层紧凑工作区顶栏：流程名称 + 状态设置入口 + 分组核心操作 */}
      <header className={`${box} relative z-20 flex flex-wrap items-center gap-2 px-3 py-1.5`}>
        <div className="flex min-w-0 items-center gap-1.5">
          <Workflow size={16} className="shrink-0 text-indigo-500" />
          <label htmlFor="operator-flow-name" className="sr-only">算子流名称</label>
          <input
            id="operator-flow-name"
            className="min-h-8 w-36 xl:w-48 min-w-0 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-bold text-[var(--text)] transition-colors hover:border-[var(--border)] focus:border-indigo-400 focus:bg-[var(--surface)] focus:outline-none disabled:opacity-70"
            value={name}
            maxLength={60}
            disabled={initialLoading || isOldVersion}
            onChange={event => { setName(event.target.value); setDirty(true); }}
            placeholder={initialLoading ? '正在加载…' : '未命名算子流'}
          />
          {detail && (
            <span className="shrink-0 rounded-md bg-slate-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-muted)]">
              v{detail.version}
            </span>
          )}
          {dirty ? (
            <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              未保存
            </span>
          ) : detail?.published ? (
            <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              已发布
            </span>
          ) : isOldVersion ? (
            <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              只读
            </span>
          ) : null}
        </div>

        <button
          type="button"
          aria-expanded={flowDrawerOpen}
          onClick={toggleFlowDrawer}
          className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
            compileErrorCount > 0
              ? 'border-red-500/40 bg-red-500/10 text-red-700 hover:bg-red-500/20 dark:text-red-300'
              : needsRgbd && (inputKind !== 'rgbd' || !captureId.trim())
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300'
                : flowDrawerOpen
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-indigo-500/10'
          }`}
          title="展开流程设置（运行输入 / 编译报告 / 版本管理）"
        >
          <SlidersHorizontal size={13} />
          <span>{inputSummary}</span>
          <span className="opacity-40">·</span>
          {compileErrorCount > 0 ? (
            <span className="inline-flex items-center gap-1"><XCircle size={12} /> {compileErrorCount} 错误</span>
          ) : compilePassed ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={12} /> 已编译</span>
          ) : (
            <span>未校验</span>
          )}
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
            <button type="button" className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-indigo-500/10 disabled:opacity-35" onClick={undo} disabled={Boolean(busy) || isOldVersion || history.past.length === 0} title="撤销 (Ctrl+Z)" aria-label="撤销">
              <Undo2 size={14} />
            </button>
            <button type="button" className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-indigo-500/10 disabled:opacity-35" onClick={redo} disabled={Boolean(busy) || isOldVersion || history.future.length === 0} title="重做 (Ctrl+Y)" aria-label="重做">
              <Redo2 size={14} />
            </button>
            <button type="button" className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-indigo-500/10 disabled:opacity-35" onClick={() => {
              Promise.all([ensureCatalog(), loadFlows(), refreshOptions()]).catch(loadError => setError(loadError instanceof Error ? loadError.message : '刷新失败'));
            }} disabled={Boolean(busy)} title="刷新目录与列表" aria-label="刷新">
              <RefreshCw size={14} />
            </button>
          </div>

          <div ref={templateMenuRef} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={templateMenuOpen}
              className={`${button} min-h-8 px-2.5 py-1 text-xs`}
              disabled={Boolean(busy)}
              onClick={() => setTemplateMenuOpen(open => !open)}
            >
              <Plus size={13} /> 模板 <ChevronDown size={12} />
            </button>
            {templateMenuOpen && (
              <div
                role="menu"
                aria-label="按模板新建"
                className="absolute right-0 top-full z-[var(--z-dropdown)] mt-1.5 w-56 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))] p-1.5 shadow-xl"
              >
                {TEMPLATES.map(tpl => (
                  <button
                    key={tpl.key}
                    type="button"
                    role="menuitem"
                    onClick={() => newFromTemplate(tpl.key)}
                    className="flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-indigo-500/10"
                  >
                    <span className="text-xs font-semibold text-[var(--text)]">{tpl.label}</span>
                    <span className="text-[11px] text-[var(--text-muted)]">{tpl.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button type="button" className={`${button} min-h-8 px-2.5 py-1 text-xs`} onClick={handleSave} disabled={Boolean(busy)}>
            {busy === 'save' ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            {busy === 'save' ? '保存中…' : isOldVersion ? '另存新版' : '保存并编译'}
          </button>

          {canPublish && detail && detail.status !== 'archived' && (
            <button
              type="button"
              className={detail.published ? `${button} min-h-8 px-2.5 py-1 text-xs` : 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40'}
              onClick={handleTogglePublish}
              disabled={Boolean(busy) || (!detail.published && (!detail.recipeValid || dirty))}
              title={!detail.recipeValid ? '需先通过编译校验' : dirty ? '请先保存修改' : detail.published ? '从算法监控下线该版本' : '发布到算法监控供现场运行'}
            >
              {busy === 'publish' ? <Loader2 size={13} className="animate-spin" /> : <Rocket size={13} />}
              {busy === 'publish' ? '处理中…' : detail.published ? '取消发布' : '发布到监控'}
            </button>
          )}

          {canPublish && detail?.published && onCreateTaskFromFlow && (
            <button
              type="button"
              onClick={() => onCreateTaskFromFlow(detail.id)}
              disabled={Boolean(busy) || dirty}
              title={dirty ? '请先保存修改后再下发抓取任务' : '携带该已发布算子流跳转到任务管理下发抓取工单'}
              className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-500/10 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/20 disabled:opacity-40"
            >
              <Play size={12} />
              下发抓取任务
            </button>
          )}

          {runActive ? (
            <button type="button" className={`${dangerBtn} min-h-8 px-3 py-1 text-xs`} onClick={handleCancelRun} disabled={Boolean(busy)}>
              <Square size={12} /> 停止运行
            </button>
          ) : (
            <button
              type="button"
              className={`${primary} min-h-8 px-3 py-1 text-xs`}
              onClick={handleRun}
              disabled={Boolean(busy) || !selectedId || !detail?.recipeValid || dirty}
              title={dirty ? '请先保存修改后再运行' : undefined}
            >
              {busy === 'run' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              {busy === 'run' ? '启动中…' : '发起运行'}
            </button>
          )}
        </div>
      </header>

      {testingNode && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-900 dark:text-sky-200"
        >
          <Loader2 size={14} className="shrink-0 animate-spin text-sky-600 dark:text-sky-300" />
          <span className="font-semibold">
            正在测试「{opMeta.get(testingNode.op)?.label ?? testingNode.op}」
            （{opMeta.get(testingNode.op)?.impls.find(item => item.id === testingNode.impl)?.name ?? testingNode.impl}）
          </span>
          <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 font-mono font-bold tabular-nums">
            已耗时 {testingElapsedSec}s
          </span>
          <span className="text-[var(--text-muted)]">
            模型推理计算中（首次加载 YOLO/SAM 可能需要 5–25 秒），完成后将自动展示结果…
          </span>
        </div>
      )}

      {(notice || error) && (
        <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs ${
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

      {isFullRun && activeRun && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs text-[var(--text)]">
          <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300">Run {activeRun.id.slice(0, 8)}</span>
          <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-semibold">
            状态：{activeRun.status}
          </span>
          <span className="text-[var(--text-muted)]">
            已完成 {(activeRun.steps ?? []).filter(s => s.status === 'succeeded' || s.status === 'skipped').length}/{nodes.length} 步
          </span>
          {(activeRun.reason || activeRun.error) && (
            <span className="text-red-600 dark:text-red-300">{activeRun.reason || activeRun.error}</span>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {activeRun.status === 'awaiting_selection' && (
              <button type="button" className={`${primary} min-h-7 py-1 text-xs`} onClick={() => setManualModalOpen(true)}>
                <Crosshair size={12} /> 立即人工选点
              </button>
            )}
            <button
              type="button"
              className={`${button} min-h-7 py-1 text-xs`}
              onClick={() => {
                setRightTab('result');
                selectNode(selectedNode ?? nodes[0]?.id ?? null);
              }}
            >
              查看节点结果
            </button>
            {onOpenTrace && (
              <button type="button" className={`${button} min-h-7 py-1 text-xs`} onClick={() => onOpenTrace(activeRun.id)}>
                <ExternalLink size={12} /> 完整溯源
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2 overflow-hidden">
        {/* 单卡片双 Tab 左侧栏：算子库 | 我的流程 */}
        <aside className={`${box} flex w-52 xl:w-56 shrink-0 flex-col overflow-hidden p-2`}>
          <div className="mb-2 flex shrink-0 rounded-lg border border-[var(--border)] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setLeftTab('ops')}
              className={`flex-1 rounded-md py-1 transition-colors ${leftTab === 'ops' ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)] hover:bg-indigo-500/10'}`}
            >
              算子库
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('flows')}
              className={`flex-1 rounded-md py-1 transition-colors ${leftTab === 'flows' ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)] hover:bg-indigo-500/10'}`}
            >
              我的流程{flows.length ? ` (${flows.length})` : ''}
            </button>
          </div>

          {leftTab === 'ops' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
              <div className="relative shrink-0">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input className={`${field} min-h-8 w-full pl-7 text-xs`} value={search} onChange={event => setSearch(event.target.value)} placeholder="筛选算子…" />
              </div>

              <div className="mt-2 space-y-1.5">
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

              {(lockedOps.length > 0 || actionOps.length > 0) && (
                <details className="mt-3 rounded-lg border border-dashed border-[var(--border)] px-2 py-1.5 text-xs text-[var(--text-muted)]">
                  <summary className="cursor-pointer select-none font-semibold">
                    未开放与动作算子 ({lockedOps.length + actionOps.length})
                  </summary>
                  <div className="mt-1.5 space-y-1">
                    {lockedOps.map(op => (
                      <div key={op.id} className="flex items-center gap-1.5 py-0.5 opacity-75">
                        <Lock size={11} className="shrink-0" />
                        <span className="truncate">{op.label}（M4 待开放）</span>
                      </div>
                    ))}
                    {actionOps.map(op => (
                      <div key={op.id} className="flex items-center gap-1.5 py-0.5 opacity-65">
                        <Lock size={11} className="shrink-0" />
                        <span className="truncate">{op.label}（任务引擎）</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {initialLoading ? (
                <p className="px-2 py-3 text-xs text-[var(--text-muted)]">正在加载算子流…</p>
              ) : flows.length === 0 ? (
                <p className="px-2 py-3 text-xs text-[var(--text-muted)]">还没有算子流，点击上方「+ 模板」新建。</p>
              ) : flows.map(flow => (
                <button
                  type="button"
                  key={flow.id}
                  onClick={() => openFlow(flow.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-indigo-500/10 ${
                    detail?.name === flow.name ? 'bg-indigo-500/15 ring-1 ring-indigo-500/30' : ''
                  }`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${flow.recipeValid ? 'bg-emerald-500' : 'bg-red-400'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text)]">{flow.name}</span>
                      {flow.published && (
                        <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">已发布</span>
                      )}
                    </span>
                    <span className="block text-[11px] text-[var(--text-muted)]">v{flow.version} · {flow.recipeValid ? '已编译' : '未通过编译'}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>

        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            {initialLoading ? (
              <div className="flex min-h-0 flex-1 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm text-[var(--text-muted)]">
                正在加载算子流画布…
              </div>
            ) : catalog && (
              <FlowCanvas
                catalog={catalog}
                nodes={nodes}
                edges={edges}
                selected={selectedNode}
                busy={Boolean(busy)}
                readOnly={isOldVersion}
                report={report}
                stageStatuses={stageStatuses}
                testStates={testStates}
                testingNodeId={testingNodeId}
                testingElapsedSec={testingElapsedSec}
                onSelect={selectNode}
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

            {selected && (
              <aside
                aria-label="节点参数与运行结果"
                className="absolute inset-y-2 right-2 z-20 flex w-72 xl:w-80 max-w-[calc(100%-16px)] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))]/95 shadow-2xl backdrop-blur-md"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-extrabold text-white ${opMeta.get(selected.op)?.category === 'planning' ? 'bg-amber-500' : 'bg-sky-500'}`}>
                        {(opMeta.get(selected.op)?.label ?? selected.op).slice(0, 1)}
                      </span>
                      <span className="truncate text-sm font-bold text-[var(--text)]">{opMeta.get(selected.op)?.label ?? selected.op}</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">点击空白画布或按 Esc 收起</p>
                  </div>
                  <button
                    type="button"
                    aria-label="关闭节点面板"
                    onClick={() => setSelectedNode(null)}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-indigo-500/10 hover:text-[var(--text)]"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="shrink-0 px-3 pt-2.5">
                  <div className="flex rounded-lg border border-[var(--border)] p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      className={`flex-1 rounded-md py-1 transition-colors ${rightTab === 'params' ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)] hover:bg-indigo-500/10'}`}
                      onClick={() => setRightTab('params')}
                    >
                      节点参数
                    </button>
                    <button
                      type="button"
                      className={`flex-1 rounded-md py-1 transition-colors ${rightTab === 'result' ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)] hover:bg-indigo-500/10'}`}
                      onClick={() => setRightTab('result')}
                    >
                      运行结果{activeRun ? ` (${(activeRun.steps ?? []).length})` : ''}
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
                  {rightTab === 'params' ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-secondary)]">算法实现</span>
                        <select
                          aria-label="算法实现"
                          disabled={isOldVersion}
                          className={`${field} max-w-[160px] text-xs`}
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
                          <ParamField
                            param={param}
                            value={selected.params[param.key] ?? param.default}
                            disabled={isOldVersion}
                            options={flowOptions}
                            onChange={value => updateParam(param.key, value)}
                          />
                        </div>
                      ))}
                      <button type="button" className={`${button} w-full`} disabled={isOldVersion} onClick={resetParams}>恢复默认值</button>
                    </div>
                  ) : (
                    <NodeResultPanel
                      run={activeRun}
                      stage={selected.op}
                      label={opMeta.get(selected.op)?.label ?? selected.op}
                    />
                  )}
                </div>
              </aside>
            )}

            {flowDrawerOpen && !selected && (
              <aside
                aria-label="流程设置"
                className="absolute inset-y-2 right-2 z-20 flex w-72 xl:w-80 max-w-[calc(100%-16px)] flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated,var(--surface))]/95 shadow-2xl backdrop-blur-md"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-[var(--text)]">
                      <SlidersHorizontal size={14} className="text-indigo-500" />
                      <span>流程设置</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">运行输入 · 编译报告 · 版本管理</p>
                  </div>
                  <button
                    type="button"
                    aria-label="关闭流程设置"
                    onClick={() => setFlowDrawerOpen(false)}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-indigo-500/10 hover:text-[var(--text)]"
                  >
                    <X size={15} />
                  </button>
                </div>

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
                  <section className={`${box} p-3`}>
                    <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">运行输入</h2>
                    <div className="mb-2 grid grid-cols-4 gap-1 rounded-lg border border-[var(--border)] p-0.5 text-[11px] font-semibold">
                      {([
                        ['sample', '样例'],
                        ['upload', '上传'],
                        ['live', '相机'],
                        ['rgbd', 'RGB-D']
                      ] as [InputKind, string][]).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setInputKind(k)}
                          className={`rounded-md py-1 transition-colors ${inputKind === k ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)] hover:bg-indigo-500/10'}`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {needsRgbd && inputKind !== 'rgbd' && (
                      <p className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                        当前流程包含抓取规划，需切换到「RGB-D」并选择或抓帧获取 captureId。
                      </p>
                    )}

                    {inputKind === 'sample' && (
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)]">内置样例图像</label>
                        <select className={`${field} mt-1 w-full text-xs`} value={sampleId} onChange={event => setSampleId(event.target.value)}>
                          {samples.map(sample => <option key={sample.sampleId} value={sample.sampleId}>{sample.name}（{sample.width}×{sample.height}）</option>)}
                        </select>
                      </div>
                    )}

                    {inputKind === 'upload' && (
                      <div className="space-y-1.5">
                        <label className={`${button} w-full cursor-pointer`}>
                          <Upload size={13} /> 选择本地 JPEG / PNG
                          <input type="file" accept="image/jpeg,image/png" className="hidden"
                            onChange={event => { void handleUploadFile(event.target.files?.[0] ?? null); event.target.value = ''; }} />
                        </label>
                        {uploadedAsset ? (
                          <p className="flex items-center gap-1.5 truncate text-xs text-emerald-700 dark:text-emerald-300">
                            <ImageIcon size={13} className="shrink-0" /> {uploadedAsset.name}（{uploadedAsset.width}×{uploadedAsset.height}）
                          </p>
                        ) : (
                          <p className="text-[11px] text-[var(--text-muted)]">上传后仅本次会话可用，不用于生产任务。</p>
                        )}
                      </div>
                    )}

                    {inputKind === 'live' && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-[var(--text-secondary)]">实时相机通道</label>
                          <button type="button" className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-300" onClick={() => { void loadCameraList(); }}>
                            重新检测
                          </button>
                        </div>
                        {!camerasLoaded ? (
                          <p className="text-xs text-[var(--text-muted)]">正在检测可用相机…</p>
                        ) : cameras.length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">未检测到可用本地相机，请使用「样例 / 上传 / RGB-D 仿真抓帧」。</p>
                        ) : (
                          <select className={`${field} w-full text-xs`} value={cameraIndex} onChange={event => setCameraIndex(Number(event.target.value))}>
                            {cameras.map((cam, idx) => (
                              <option key={`${cam.index}-${idx}`} value={cam.index ?? idx}>
                                {cam.name || cam.label || `相机 #${cam.index ?? idx}`}（{cam.type || 'webcam'}）
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}

                    {inputKind === 'rgbd' && (
                      <div className="space-y-2">
                        <button type="button" className={`${button} w-full`} disabled={Boolean(busy)} onClick={handleSimCapture}>
                          <Camera size={13} /> 一键仿真抓帧（生成 RGB-D）
                        </button>
                        {(flowOptions?.recentCaptures?.length ?? 0) > 0 && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">最近可用观测</label>
                            <select className={`${field} mt-1 w-full text-xs`} value={captureId} onChange={event => setCaptureId(event.target.value)}>
                              <option value="">-- 选择或下方手动输入 --</option>
                              {flowOptions!.recentCaptures.map(c => (
                                <option key={c.id} value={c.id}>
                                  {c.id.slice(0, 8)} · {c.simulated ? '仿真' : c.cameraKey}{c.calibrationId ? ` · 标定#${c.calibrationId}` : ' · 无标定'}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <input
                          className={`${field} w-full font-mono text-xs`}
                          value={captureId}
                          onChange={event => setCaptureId(event.target.value)}
                          placeholder="captureId（点击上方一键生成或粘贴）"
                        />
                        {flowOptions && !flowOptions.simCalibrationActive && (
                          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                            提示：当前 `sim-camera-0` 尚未激活标定，抓取规划将被安全阻断；可前往「系统配置 → 标定中心」一键完成仿真标定。
                          </p>
                        )}
                      </div>
                    )}

                    <p className="mt-2 text-[11px] leading-5 text-[var(--text-muted)]">
                      执行模式固定 validation（仅计算）；真机动作由任务引擎确认流执行，不在此编排。
                    </p>
                  </section>

                  <section className={`${box} p-3`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">编译报告</h2>
                      <button
                        type="button"
                        onClick={handleCompilePreview}
                        disabled={Boolean(busy) || nodes.length === 0}
                        className="rounded-md border border-[var(--border)] px-2 py-0.5 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-500/10 disabled:opacity-40 dark:text-indigo-300"
                      >
                        立即校验
                      </button>
                    </div>
                    <ReportView report={report} />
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
                          <select aria-label="切换历史版本" className={`${field} w-full text-xs`} value={detail.id} onChange={event => openFlow(event.target.value)}>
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
                </div>
              </aside>
            )}
          </div>
      </div>

      {test && <TestModal title={test.title} result={test.result} nextHint={test.nextHint} onClose={() => setTest(null)} />}
      {manualModalOpen && activeRun && activeRun.status === 'awaiting_selection' && (
        <ManualSelectModal
          run={activeRun}
          busy={Boolean(busy)}
          onSelect={index => { void handleManualPick(index); }}
          onClose={() => setManualModalOpen(false)}
        />
      )}
      {manualTestRun && (
        <ManualSelectModal
          run={manualTestRun}
          busy={Boolean(busy)}
          onSelect={index => { void handleManualTestPick(index); }}
          onClose={() => setManualTestRun(null)}
        />
      )}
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
