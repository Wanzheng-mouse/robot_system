import VlmRoundPreview, { type RoundImage } from './VlmRoundPreview';
import { useBatchTargets, TrainingParts, binding, labels, type Choice } from './Production/TrainingParts';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Sparkles, Play, Square, CheckCircle2, XCircle, AlertTriangle,
  Loader2, Settings2, Eye, RotateCcw, Ban, ArrowRight,
  Layers, X, RefreshCw, Key, Wifi, Trash2, ChevronDown, ChevronUp, Tag
} from 'lucide-react';
import { TrainingBatch } from '../hooks/useTrainingLogic';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { PLACEHOLDER_IMAGE } from '../assets/placeholders';

interface VlmComplexAnnotatePanelProps {
  selectedBatch: TrainingBatch | null;
  onDataChanged: () => Promise<void>;
  onProceedToTrain: (recommendedBoxFormat?: 'obb' | 'hbb', targets?: Choice[]) => void;
}

interface VlmConfigState {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  roundSize: number;
  maxSide: number;
  requestDelay: number;
}

interface VlmBoxItem {
  box_id: number;
  class_id: number;
  class_name: string;
  box: [number, number, number, number];
  yolo_hbb: string;
  yolo_obb?: string | null;
  removed?: boolean;
}

interface VlmReportItem {
  rel_path: string;
  filename: string;
  status: 'passed' | 'empty' | 'failed';
  error?: string;
  boxes: VlmBoxItem[];
  box_count: number;
  excluded?: boolean;
  debug_file?: string;
}

interface VlmReport {
  mode: string;
  model: string;
  base_url: string;
  box_format: 'hbb' | 'obb';
  use_sam_refine: boolean;
  round_size: number;
  class_names: string[];
  summary: {
    total: number;
    passed: number;
    empty: number;
    failed: number;
    exported_files: number;
    exported_boxes: number;
    class_counts: Record<string, number>;
    elapsed_sec: number;
  };
  items: VlmReportItem[];
}

interface VlmProgress {
  completed_rounds?: RoundImage[][];
  preview_run?: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  phase: string;
  current: number;
  total: number;
  percent: number;
  current_round: number;
  total_rounds: number;
  round_size: number;
  detected_boxes: number;
  message: string;
  model?: string;
  elapsed_sec?: number;
  error?: string;
}

const ENDPOINT_PRESETS = [
  { label: 'Agnes 国内节点 (推荐)', url: 'https://apihub.agnes-ai.cn/v1', model: 'agnes-3.0-flash' },
  { label: 'Agnes 国内备用', url: 'https://api.agnes-ai.cn/v1', model: 'agnes-3.0-flash' },
  { label: 'Agnes 国际节点', url: 'https://apihub.agnes-ai.com/v1', model: 'agnes-3.0-flash' },
  { label: '本地自托管 (vLLM / llama.cpp)', url: 'http://localhost:30001/v1', model: 'Agnes-3.0-Flash' }
];

const VLM_PIPELINE_STEPS = [
  { id: 'packing', label: '分轮打包', phases: ['init', 'packing'] },
  { id: 'vlm_infer', label: 'Agnes 3.0 推理', phases: ['vlm_infer'] },
  { id: 'postprocess', label: '框解析与去重', phases: ['postprocess'] },
  { id: 'refine', label: '调试图/精修', phases: ['refine'] },
  { id: 'export', label: 'YOLO 标签生成', phases: ['export', 'completed'] }
] as const;

const VLM_PHASE_ORDER = ['init', 'packing', 'vlm_infer', 'postprocess', 'refine', 'export', 'completed'];

async function safeJsonFetch<T = any>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T | null; rawError?: string }> {
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    try {
      const data = JSON.parse(text) as T;
      return { ok: res.ok, status: res.status, data };
    } catch {
      return {
        ok: false,
        status: res.status,
        data: null,
        rawError: res.status === 404 ? '后端尚未加载复杂场景标注接口，请重启服务后重试' : `接口返回异常 (${res.status})`
      };
    }
  } catch {
    return { ok: false, status: 0, data: null, rawError: '无法连接后端服务' };
  }
}

const VlmComplexAnnotatePanel: React.FC<VlmComplexAnnotatePanelProps> = ({
  selectedBatch,
  onDataChanged,
  onProceedToTrain
}) => {
  // 底座配置状态
  const [vlmConfig, setVlmConfig] = useState<VlmConfigState>({
    baseUrl: 'https://apihub.agnes-ai.cn/v1',
    model: 'agnes-3.0-flash',
    hasApiKey: false,
    apiKeyMasked: '',
    roundSize: 5,
    maxSide: 1024,
    requestDelay: 0.8
  });
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [connBanner, setConnBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 标注参数状态
  const [choices,setChoices] = useBatchTargets(selectedBatch);
  const classNamesInput = labels(choices);
  const [mosaic,setMosaic] = useState(false);
  useEffect(()=>setMosaic(false),[selectedBatch?.folder]);
  const selectedRefs = choices.reduce((n,c)=>n+c.images.length,0);
  const refCount = mosaic && selectedRefs ? 1 : selectedRefs;
  const capacity = 5 - refCount;
  const [sceneHint, setSceneHint] = useState('');
  const [roundSize, setRoundSize] = useState(5);
  const [boxFormat, setBoxFormat] = useState<'hbb' | 'obb'>('hbb');
  const [useSamRefine, setUseSamRefine] = useState(false);
  const [resume, setResume] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [maxSide, setMaxSide] = useState(1024);
  const [requestDelay, setRequestDelay] = useState(0.8);
  const [nmsIou, setNmsIou] = useState(0.65);

  // 运行与报告状态
  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cacheCount, setCacheCount] = useState(0);
  const [progress, setProgress] = useState<VlmProgress | null>(null);
  const [report, setReport] = useState<VlmReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [galleryFilter, setGalleryFilter] = useState<'all' | 'passed' | 'empty' | 'excluded' | 'failed'>('all');
  const [reviewingItem, setReviewingItem] = useState<VlmReportItem | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [clearingAnnotations, setClearingAnnotations] = useState(false);
  const [confirmClearAnnotations, setConfirmClearAnnotations] = useState(false);
  const [cacheBust, setCacheBust] = useState(() => Date.now());

  const activeFolder=useRef(selectedBatch?.folder);
  activeFolder.current=selectedBatch?.folder;
  const pollTimerRef = useRef<number | null>(null);
  const closeReviewModal = useCallback(() => {
    if (!reviewBusy) setReviewingItem(null);
  }, [reviewBusy]);
  const reviewDialogRef = useDialogFocus<HTMLDivElement>(Boolean(reviewingItem), closeReviewModal);

  const rawImageCount = selectedBatch ? (selectedBatch.rawImages ?? selectedBatch.totalImages) : 0;
  const estimatedRounds = rawImageCount > 0 ? Math.ceil(rawImageCount / Math.max(1, Math.min(capacity, roundSize))) : 0;

  // 加载底座配置
  const loadVlmConfig = useCallback(async () => {
    const res = await safeJsonFetch<{ success: boolean; data?: VlmConfigState }>('/api/training/vlm/config');
    if (res.ok && res.data?.success && res.data.data) {
      const d = res.data.data;
      setVlmConfig(d);
      setRoundSize(d.roundSize || 5);
      setMaxSide(d.maxSide || 1024);
      setRequestDelay(d.requestDelay ?? 0.8);
      if (!d.hasApiKey && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(d.baseUrl)) {
        setConfigOpen(true);
      }
    }
  }, []);

  useEffect(() => {
    void loadVlmConfig();
  }, [loadVlmConfig]);


  // 查询当前批次复杂场景状态
  const fetchStatus = useCallback(async (batch: string) => {
    const res = await safeJsonFetch<{
      success: boolean;
      running: boolean;
      cacheCount: number;
      progress: VlmProgress | null;
      report: VlmReport | null;
      error?: string;
    }>(`/api/training/vlm/status/${encodeURIComponent(batch)}`);
    if (activeFolder.current!==batch) return;
    if (!res.ok || !res.data?.success) {
      if (res.rawError) setErrorMsg(res.rawError);
      return;
    }
    setRunning(res.data.running);
    setCacheCount(res.data.cacheCount || 0);
    setProgress(res.data.progress);
    if (res.data.report) {
      setReport(res.data.report);
      if (reviewingItem) {
        const updated = res.data.report.items.find(it => it.rel_path === reviewingItem.rel_path);
        if (updated) setReviewingItem(updated);
      }
    } else {
      setReport(null);
    }
  }, [reviewingItem]);

  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (!selectedBatch) {
      setProgress(null);
      setReport(null);
      setRunning(false);
      return;
    }
    setProgress(null);
    setReport(null);
    setReviewingItem(null);
    setRunning(false);
    void fetchStatus(selectedBatch.folder);
  }, [selectedBatch?.folder]);

  useEffect(() => {
    if (!running || !selectedBatch) {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }
    const batchFolder = selectedBatch.folder;
    let cancelled=false, pending=false;
    pollTimerRef.current = window.setInterval(async () => {
      if(pending) return;
      pending=true;
      const res = await safeJsonFetch<any>(`/api/training/vlm/status/${encodeURIComponent(batchFolder)}`);
      pending=false;
      if (cancelled || !res.ok || !res.data?.success) return;
      setRunning(res.data.running);
      setCacheCount(res.data.cacheCount || 0);
      setProgress(res.data.progress);
      if (res.data.report) {
        setReport(res.data.report);
        setCacheBust(Date.now());
      }
      if (!res.data.running) {
        if (pollTimerRef.current) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        await onDataChanged();
      }
    }, 1500);
    return () => {
      cancelled=true;
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [running, selectedBatch?.folder, onDataChanged]);

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    setConnBanner(null);
    const res = await safeJsonFetch<{ success: boolean; data?: VlmConfigState; message?: string; error?: string }>(
      '/api/training/vlm/config',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: vlmConfig.baseUrl,
          model: vlmConfig.model,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
          roundSize,
          maxSide,
          requestDelay
        })
      }
    );
    setSavingConfig(false);
    if (res.ok && res.data?.success && res.data.data) {
      setVlmConfig(res.data.data);
      setApiKeyInput('');
      setConnBanner({ type: 'success', text: res.data.message || 'Agnes 底座配置已保存' });
    } else {
      setConnBanner({ type: 'error', text: res.data?.error || res.rawError || '保存配置失败' });
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConnBanner(null);
    const res = await safeJsonFetch<{ success: boolean; message?: string; error?: string }>(
      '/api/training/vlm/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: vlmConfig.baseUrl,
          model: vlmConfig.model,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
        })
      }
    );
    setTestingConn(false);
    if (res.ok && res.data?.success) {
      setConnBanner({ type: 'success', text: res.data.message || '连通性测试通过' });
    } else {
      setConnBanner({ type: 'error', text: res.data?.error || res.rawError || '连通性测试失败' });
    }
  };

  const handleStart = async () => {
    if (!selectedBatch) return;
    setStarting(true);
    setErrorMsg(null);
    const res = await safeJsonFetch<{ success: boolean; error?: string; message?: string }>(
      '/api/training/vlm/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch: selectedBatch.folder,
          baseUrl: vlmConfig.baseUrl,
          model: vlmConfig.model,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
          classNames: classNamesInput,
          workpieces: binding(choices),
          referenceMosaic: mosaic,
          sceneHint,
          roundSize: Math.min(roundSize,capacity),
          maxSide,
          requestDelay,
          nmsIou,
          boxFormat,
          useSamRefine,
          resume
        })
      }
    );
    setStarting(false);
    if (!res.ok || !res.data?.success) {
      setErrorMsg(res.data?.error || res.rawError || '启动复杂场景标注失败');
      return;
    }
    if (activeFolder.current!==selectedBatch.folder) return;
    setProgress(null);
    setReport(null);
    setRunning(true);
    await fetchStatus(selectedBatch.folder);
  };

  const handleStop = async () => {
    if (!selectedBatch) return;
    await safeJsonFetch(`/api/training/vlm/stop/${encodeURIComponent(selectedBatch.folder)}`, { method: 'POST' });
    setRunning(false);
    await fetchStatus(selectedBatch.folder);
  };

  const handleClearCache = async () => {
    if (!selectedBatch) return;
    const res = await safeJsonFetch(`/api/training/vlm/cache/${encodeURIComponent(selectedBatch.folder)}`, { method: 'DELETE' });
    if (res.ok) {
      setCacheCount(0);
    }
  };

  const handleClearPreviousAnnotations = async () => {
    if (!selectedBatch || running) return;
    setClearingAnnotations(true);
    setErrorMsg(null);
    const res = await safeJsonFetch<{ success: boolean; message?: string; error?: string }>(
      `/api/training/annotations/${encodeURIComponent(selectedBatch.folder)}?scope=vlm`,
      { method: 'DELETE' }
    );
    setClearingAnnotations(false);
    setConfirmClearAnnotations(false);
    if (!res.ok || !res.data?.success) {
      setErrorMsg(res.data?.error || res.rawError || '删除上一轮标注结果失败');
      return;
    }
    setReport(null);
    setProgress(null);
    setCacheCount(0);
    await onDataChanged();
  };

  const handleReviewUpdate = async (relPath: string, patch: { excluded?: boolean; boxId?: number; removed?: boolean }) => {
    if (!selectedBatch) return;
    setReviewBusy(true);
    const res = await safeJsonFetch<{ success: boolean; summary?: VlmReport['summary']; item?: VlmReportItem; error?: string }>(
      `/api/training/vlm/review/${encodeURIComponent(selectedBatch.folder)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relPath, ...patch })
      }
    );
    setReviewBusy(false);
    if (res.ok && res.data?.success && res.data.item) {
      const updatedItem = res.data.item;
      const updatedSummary = res.data.summary;
      setReport(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          summary: updatedSummary || prev.summary,
          items: prev.items.map(it => it.rel_path === updatedItem.rel_path ? updatedItem : it)
        };
      });
      if (reviewingItem && reviewingItem.rel_path === updatedItem.rel_path) {
        setReviewingItem(updatedItem);
      }
      await onDataChanged();
    } else {
      setErrorMsg(res.data?.error || res.rawError || '更新复核状态失败');
    }
  };

  const currentPhaseIdx = useMemo(() => {
    if (!progress) return -1;
    if (progress.status === 'completed') return VLM_PHASE_ORDER.length - 1;
    return VLM_PHASE_ORDER.indexOf(progress.phase);
  }, [progress]);

  const filteredItems = useMemo(() => {
    const list = report?.items || [];
    switch (galleryFilter) {
      case 'passed': return list.filter(it => it.status === 'passed' && !it.excluded);
      case 'empty': return list.filter(it => it.status === 'empty' && !it.excluded);
      case 'excluded': return list.filter(it => Boolean(it.excluded));
      case 'failed': return list.filter(it => it.status === 'failed');
      default: return list;
    }
  }, [report, galleryFilter]);

  const isLocalUrl = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(vlmConfig.baseUrl);
  const keyReady = vlmConfig.hasApiKey || Boolean(apiKeyInput.trim()) || isLocalUrl;

  return (
    <div className="flex flex-col min-w-0">
      {/* 5 步流水线状态条 */}
      <div className="px-4 py-2.5 border-b border-slate-100 bg-white">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
          {VLM_PIPELINE_STEPS.map((step, idx) => {
            const stepPhaseIdx = VLM_PHASE_ORDER.indexOf(step.phases[step.phases.length - 1]);
            const isActive = running && progress && (step.phases as readonly string[]).includes(progress.phase);
            const isDone = !isActive && currentPhaseIdx >= stepPhaseIdx && (running || Boolean(report));
            return (
              <div
                key={step.id}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors min-w-0 ${
                  isActive
                    ? 'bg-violet-50 border-violet-300 text-violet-700'
                    : isDone
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                    : 'bg-slate-50 border-slate-200/70 text-slate-500'
                }`}
              >
                <span className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                  isActive
                    ? 'bg-violet-600 text-white'
                    : isDone
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}>
                  {isActive ? <Loader2 size={10} className="animate-spin" /> : isDone ? '✓' : idx + 1}
                </span>
                <span className="truncate">{step.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 主体内容区 */}
      <div className="p-4 space-y-3.5 min-w-0">
        {/* 折叠式 Agnes 3.0 Flash 底座配置条 */}
        <div className="rounded-xl border border-violet-200/80 bg-violet-50/40 overflow-hidden">
          <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
              <span className="inline-flex items-center gap-1 font-bold text-violet-800">
                <Sparkles size={13} className="text-violet-600" />
                底座模型：<span className="font-mono">{vlmConfig.model}</span>
              </span>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                keyReady
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}>
                {isLocalUrl ? '本地节点免 Key' : (vlmConfig.hasApiKey ? `Key 已配置 (${vlmConfig.apiKeyMasked})` : '待配置 API Key')}
              </span>
              <span className="text-[11px] text-slate-500 font-mono truncate max-w-[220px]" title={vlmConfig.baseUrl}>
                {vlmConfig.baseUrl}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testingConn}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-violet-200 bg-white text-[11px] font-bold text-violet-700 hover:bg-violet-50 disabled:opacity-50"
              >
                {testingConn ? <Loader2 size={11} className="animate-spin" /> : <Wifi size={11} />}
                测试连通性
              </button>
              <button
                type="button"
                onClick={() => setConfigOpen(v => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                <Settings2 size={11} />
                {configOpen ? '收起配置' : '配置 API'}
                {configOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>
            </div>
          </div>

          {connBanner && (
            <div className={`mx-3.5 mb-2.5 px-3 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 border ${
              connBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}>
              <span className="break-all">{connBanner.text}</span>
              <button type="button" onClick={() => setConnBanner(null)} className="shrink-0">
                <X size={12} />
              </button>
            </div>
          )}

          {configOpen && (
            <div className="px-3.5 pb-3.5 pt-2 border-t border-violet-100 bg-white/80 space-y-3">
              {/* 快捷节点预设 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500">快捷预设：</span>
                {ENDPOINT_PRESETS.map(p => (
                  <button
                    key={p.url}
                    type="button"
                    onClick={() => setVlmConfig(prev => ({ ...prev, baseUrl: p.url, model: p.model }))}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                      vlmConfig.baseUrl === p.url
                        ? 'bg-violet-600 text-white border-violet-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-violet-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">API Base URL（OpenAI 兼容）</label>
                  <input
                    type="text"
                    value={vlmConfig.baseUrl}
                    onChange={e => setVlmConfig(prev => ({ ...prev, baseUrl: e.target.value }))}
                    placeholder="https://apihub.agnes-ai.cn/v1"
                    className="ds-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">模型名称</label>
                  <input
                    type="text"
                    value={vlmConfig.model}
                    onChange={e => setVlmConfig(prev => ({ ...prev, model: e.target.value }))}
                    placeholder="agnes-3.0-flash"
                    className="ds-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1">
                    <Key size={11} /> API Key（仅存于后端本地）
                  </label>
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={e => setApiKeyInput(e.target.value)}
                    placeholder={vlmConfig.hasApiKey ? `已保存 (${vlmConfig.apiKeyMasked})，留空则不变` : '输入 Agnes API Key'}
                    className="ds-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  disabled={savingConfig}
                  className="ds-btn ds-btn-primary ds-btn-xs"
                >
                  {savingConfig ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                  保存配置
                </button>
              </div>
            </div>
          )}
        </div>

        {!selectedBatch ? (
          <div className="flex flex-col items-center justify-center py-14 px-6 text-center rounded-xl border border-dashed border-slate-200">
            <div className="w-11 h-11 rounded-2xl bg-violet-50 text-violet-500 flex items-center justify-center mb-2.5">
              <Layers size={22} />
            </div>
            <p className="text-sm font-semibold text-slate-700">请先在左侧上传或选择一个复杂场景数据批次</p>
            <p className="text-xs text-slate-400 mt-1 max-w-md">
              选中批次后，系统将按每轮最多 5 张（含参考图）打包送入 Agnes 3.0 Flash，直接输出每张图所有目标的检测框并自动导出 YOLO 标签。
            </p>
          </div>
        ) : (
          <>
            {/* 报错提示 */}
            {errorMsg && (
              <div className="flex items-start justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                <span className="flex items-start gap-1.5 break-all">
                  <XCircle size={14} className="shrink-0 mt-0.5" />
                  {errorMsg}
                </span>
                <button type="button" onClick={() => setErrorMsg(null)} className="shrink-0">
                  <X size={13} />
                </button>
              </div>
            )}

            <TrainingParts references mosaic={mosaic} setMosaic={setMosaic} value={choices} change={setChoices} disabled={running || starting} />
            {/* 参数配置表单 */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    输出框格式
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => { setBoxFormat('hbb'); setUseSamRefine(false); }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                        boxFormat === 'hbb'
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      HBB 水平框（直出）
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => setBoxFormat('obb')}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                        boxFormat === 'obb'
                          ? 'bg-violet-600 text-white border-violet-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      OBB 旋转框
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    场景外观补充提示（可选，帮助区分相似工件）
                  </label>
                  <input
                    type="text"
                    value={sceneHint}
                    onChange={e => setSceneHint(e.target.value)}
                    disabled={running}
                    placeholder="例如：只标注托盘内的白色蘑菇和蓝色鲸鱼，忽略背景机械臂与阴影"
                    className="ds-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    每轮待标注图 · 参考 {refCount} 张 · 合计 ≤5
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={Math.min(roundSize,capacity)}
                      onChange={e => setRoundSize(Number(e.target.value))}
                      disabled={running}
                      className="ds-input px-2.5 py-1.5 text-xs font-bold w-24"
                    >
                      {[5, 4, 3, 2, 1].filter(n=>n<=capacity).map(n => (
                        <option key={n} value={n}>{n} 张/轮</option>
                      ))}
                    </select>
                    <span className="text-[11px] text-slate-500">
                      预计 <span className="font-bold text-violet-700">{estimatedRounds}</span> 轮
                    </span>
                  </div>
                </div>
              </div>

              {/* 选项行与操作按钮 */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200/70">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={resume}
                      onChange={e => setResume(e.target.checked)}
                      disabled={running}
                      className="rounded border-slate-300 text-violet-600"
                    />
                    <span>断点续跑{!choices.length && cacheCount > 0 ? `（已缓存 ${cacheCount} 张）` : ''}</span>
                  </label>

                  {cacheCount > 0 && !running && (
                    <button
                      type="button"
                      onClick={() => void handleClearCache()}
                      className="text-[11px] text-rose-600 hover:underline font-semibold"
                    >
                      清空缓存
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={useSamRefine}
                      onChange={e => {
                        setUseSamRefine(e.target.checked);
                        if (e.target.checked) setBoxFormat('obb');
                      }}
                      disabled={running}
                      className="rounded border-slate-300 text-violet-600"
                    />
                    <span>本地 SAM 精修 OBB</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowAdvanced(v => !v)}
                    className="text-[11px] text-slate-500 hover:text-slate-700 underline"
                  >
                    {showAdvanced ? '隐藏高级参数' : '高级参数'}
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {running ? (
                    <button
                      type="button"
                      onClick={() => void handleStop()}
                      className="ds-btn ds-btn-sm bg-rose-600 hover:bg-rose-700 text-white"
                    >
                      <Square size={13} />
                      停止标注
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStart()}
                      disabled={starting || rawImageCount === 0 || !classNamesInput.trim()}
                      className="ds-btn ds-btn-sm bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50"
                    >
                      {starting ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                      开始 Agnes 3.0 分轮标注
                    </button>
                  )}
                </div>
              </div>

              {showAdvanced && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200/70">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">编码缩放长边 (px)</label>
                    <input
                      type="number"
                      min={320}
                      max={2048}
                      step={64}
                      value={maxSide}
                      onChange={e => setMaxSide(Number(e.target.value) || 1024)}
                      className="ds-input w-full px-2.5 py-1 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">轮次间隔 (秒，防限流)</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={0.2}
                      value={requestDelay}
                      onChange={e => setRequestDelay(Number(e.target.value) || 0)}
                      className="ds-input w-full px-2.5 py-1 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">同类框 NMS IoU 阈值</label>
                    <input
                      type="number"
                      min={0.2}
                      max={0.95}
                      step={0.05}
                      value={nmsIou}
                      onChange={e => setNmsIou(Number(e.target.value) || 0.65)}
                      className="ds-input w-full px-2.5 py-1 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 实时轮次进度条 */}
            {progress && (running || progress.status === 'failed' || progress.status === 'stopped') && (
              <div className={`rounded-xl border p-3 space-y-2 ${
                progress.status === 'failed'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : progress.status === 'stopped'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-violet-50/70 border-violet-200 text-violet-900'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                  <span className="flex items-center gap-1.5">
                    {running && <Loader2 size={13} className="animate-spin text-violet-600" />}
                    {progress.status === 'failed' && <AlertTriangle size={13} className="text-rose-600" />}
                    {progress.message}
                  </span>
                  <span className="font-mono text-[11px]">
                    轮次 {progress.current_round || 0}/{progress.total_rounds || 0} · {progress.current || 0}/{progress.total || 0} 张 · 检出 {progress.detected_boxes || 0} 框 · {progress.elapsed_sec || 0}s
                  </span>
                </div>
                <div className="w-full h-2 bg-white/80 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      progress.status === 'failed' ? 'bg-rose-500' : 'bg-violet-600'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, Number(progress.percent) || 0))}%` }}
                  />
                </div>
              </div>
            )}

            {progress && <VlmRoundPreview key={selectedBatch.folder+'-'+(progress.preview_run || 'legacy')}
              batch={selectedBatch} progress={progress}/>}

            {/* 标注结果汇总与复核画廊 */}
            {!running && !starting && report ? (
              <div className="space-y-3">
                {/* 汇总统计条 */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 font-bold text-emerald-800">
                      <CheckCircle2 size={14} className="text-emerald-600" />
                      已完成复杂场景标注（{report.model} · {report.box_format.toUpperCase()}）
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-700">
                      有目标 {report.summary.passed} 张
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[11px] font-semibold text-slate-600">
                      导出 {report.summary.exported_boxes} 个框
                    </span>
                    {report.summary.empty > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-white border border-amber-200 text-[11px] text-amber-700">
                        无目标 {report.summary.empty} 张
                      </span>
                    )}
                    {report.summary.failed > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-white border border-rose-200 text-[11px] text-rose-700">
                        失败 {report.summary.failed} 张
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!running && (
                      confirmClearAnnotations ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 text-[11px]">
                          <span className="font-semibold text-rose-700">清空上一轮标注（保留原图）？</span>
                          <button
                            type="button"
                            disabled={clearingAnnotations}
                            onClick={() => void handleClearPreviousAnnotations()}
                            className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold hover:bg-rose-700 disabled:opacity-50"
                          >
                            {clearingAnnotations ? '清理中...' : '确定'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearAnnotations(false)}
                            className="px-1.5 py-0.5 rounded text-slate-600 hover:text-slate-800 font-semibold"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearAnnotations(true)}
                          title="删除上一轮复杂场景标注结果与缓存（完整保留原始图像）"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 text-xs font-bold"
                        >
                          <Trash2 size={12} />
                          删除上一轮标注
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => onProceedToTrain(report.box_format, choices)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0"
                    >
                      下一步：进入模型训练
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </div>

                {/* 各类别检出统计 + 筛选条 */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag size={12} className="text-slate-400" />
                    {Object.entries(report.summary.class_counts || {}).map(([cls, cnt]) => (
                      <span key={cls} className="px-2 py-0.5 rounded-md bg-violet-50 border border-violet-200 text-[11px] font-semibold text-violet-800">
                        {cls}: {cnt} 框
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {([
                      { k: 'all', label: `全部 (${report.items.length})` },
                      { k: 'passed', label: `有目标 (${report.summary.passed})` },
                      { k: 'empty', label: `无目标 (${report.summary.empty})` },
                      { k: 'excluded', label: `已剔除 (${report.items.filter(i => i.excluded).length})` },
                      { k: 'failed', label: `失败 (${report.summary.failed})` }
                    ] as const).map(tab => (
                      <button
                        key={tab.k}
                        type="button"
                        onClick={() => setGalleryFilter(tab.k)}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                          galleryFilter === tab.k
                            ? 'bg-violet-600 text-white border-violet-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 调试图网格 */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {filteredItems.map(item => {
                    const activeBoxes = (item.boxes || []).filter(b => !b.removed);
                    const imgSrc = item.debug_file
                      ? `/api/training/vlm/debug/${encodeURIComponent(selectedBatch.folder)}/${encodeURIComponent(item.debug_file)}?t=${cacheBust}`
                      : PLACEHOLDER_IMAGE;
                    return (
                      <div
                        key={item.rel_path}
                        className={`rounded-xl border overflow-hidden bg-white flex flex-col ${
                          item.excluded
                            ? 'border-slate-200 opacity-60'
                            : item.status === 'failed'
                            ? 'border-rose-200'
                            : 'border-slate-200 hover:border-violet-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setReviewingItem(item)}
                          className="relative aspect-4/3 bg-slate-100 overflow-hidden group text-left"
                        >
                          <img
                            src={imgSrc}
                            alt={item.filename}
                            loading="lazy"
                            onError={e => { (e.currentTarget as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-bold">
                            {item.excluded ? '已剔除' : item.status === 'failed' ? '失败' : `${activeBoxes.length} 框`}
                          </span>
                          <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/20 flex items-center justify-center transition-colors">
                            <Eye size={18} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                          </span>
                        </button>
                        <div className="p-2 flex items-center justify-between gap-1 text-[11px]">
                          <span className="truncate font-medium text-slate-700" title={item.rel_path}>{item.filename}</span>
                          <button
                            type="button"
                            disabled={reviewBusy}
                            onClick={() => void handleReviewUpdate(item.rel_path, { excluded: !item.excluded })}
                            className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              item.excluded
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-600 border-rose-200'
                            }`}
                          >
                            {item.excluded ? '恢复' : '剔除'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : !running && (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white/70 p-8 text-center text-xs text-slate-400">
                配置上方 Agnes 3.0 Flash API Key 与目标类别列表后，点击「开始 Agnes 3.0 分轮标注」即可按每轮最多 5 张（含参考图）自动识别并生成 YOLO 标签。
              </div>
            )}
          </>
        )}
      </div>

      {/* 单图放大与逐框精细复核弹窗（Portal + Esc 关闭） */}
      {reviewingItem && selectedBatch && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeReviewModal(); }}
        >
          <div
            ref={reviewDialogRef}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-4xl max-h-[88vh] rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-800 truncate">{reviewingItem.rel_path}</h4>
                <p className="text-[11px] text-slate-500">可在此逐框删除误检目标，修改将实时重写该图对应的 YOLO .txt 标签</p>
              </div>
              <button
                type="button"
                onClick={closeReviewModal}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
                aria-label="关闭复核弹窗"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 overflow-y-auto flex-1">
              <div className="md:col-span-2 rounded-xl bg-slate-900/95 flex items-center justify-center overflow-hidden min-h-[260px]">
                <img
                  src={
                    reviewingItem.debug_file
                      ? `/api/training/vlm/debug/${encodeURIComponent(selectedBatch.folder)}/${encodeURIComponent(reviewingItem.debug_file)}?t=${cacheBust}`
                      : PLACEHOLDER_IMAGE
                  }
                  alt={reviewingItem.filename}
                  className="max-h-[62vh] w-auto object-contain"
                />
              </div>

              <div className="flex flex-col gap-2.5 min-w-0">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    检出目标框 ({(reviewingItem.boxes || []).filter(b => !b.removed).length} / {(reviewingItem.boxes || []).length})
                  </span>
                  <button
                    type="button"
                    disabled={reviewBusy}
                    onClick={() => void handleReviewUpdate(reviewingItem.rel_path, { excluded: !reviewingItem.excluded })}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border ${
                      reviewingItem.excluded
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200'
                    }`}
                  >
                    {reviewingItem.excluded ? <RotateCcw size={11} /> : <Ban size={11} />}
                    {reviewingItem.excluded ? '恢复整图' : '剔除整图'}
                  </button>
                </div>

                {reviewingItem.error && (
                  <p className="text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-lg p-2 break-all">
                    {reviewingItem.error}
                  </p>
                )}

                <div className="space-y-1.5 overflow-y-auto max-h-[48vh] pr-0.5">
                  {(reviewingItem.boxes || []).length === 0 ? (
                    <p className="text-xs text-slate-400 py-6 text-center">该图未检出目标框</p>
                  ) : (
                    reviewingItem.boxes.map(b => (
                      <div
                        key={b.box_id}
                        className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                          b.removed ? 'bg-slate-50 border-slate-200 opacity-60 line-through' : 'bg-white border-violet-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-violet-700">#{b.box_id + 1} {b.class_name}</span>
                          <p className="text-[10px] font-mono text-slate-400 truncate">
                            [{b.box.map(v => Math.round(v * 1000)).join(', ')}]
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={reviewBusy}
                          onClick={() => void handleReviewUpdate(reviewingItem.rel_path, { boxId: b.box_id, removed: !b.removed })}
                          className={`shrink-0 p-1 rounded-md border ${
                            b.removed
                              ? 'text-emerald-600 border-emerald-200 hover:bg-emerald-50'
                              : 'text-rose-600 border-rose-200 hover:bg-rose-50'
                          }`}
                          title={b.removed ? '恢复该框' : '删除该误检框'}
                        >
                          {b.removed ? <RotateCcw size={12} /> : <Trash2 size={12} />}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default VlmComplexAnnotatePanel;
