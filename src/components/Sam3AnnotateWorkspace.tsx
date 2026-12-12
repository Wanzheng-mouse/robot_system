import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Sparkles, Play, Square, CheckCircle2, XCircle, AlertTriangle,
  Loader2, SlidersHorizontal, Eye, RotateCcw, Ban, ArrowRight,
  Layers, Filter, FileText, X, RefreshCw, Info, Lock, Clock, Type, Crosshair, Trash2
} from 'lucide-react';
import {
  TrainingBatch,
  Sam3AutoConfig,
  Sam3Progress,
  Sam3Report,
  Sam3ReportItem,
  Sam3MosaicItem,
  Sam3StatusResponse
} from '../hooks/useTrainingLogic';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { PLACEHOLDER_IMAGE } from '../assets/placeholders';
import VlmComplexAnnotatePanel from './VlmComplexAnnotatePanel';

interface Sam3AnnotateWorkspaceProps {
  selectedBatch: TrainingBatch | null;
  onDataChanged: () => Promise<void>;
  onProceedToTrain: (recommendedBoxFormat?: 'obb' | 'hbb') => void;
}

type GalleryFilter = 'all' | 'passed' | 'rejected' | 'mosaic';

const PIPELINE_STEPS = [
  { id: 'segment', label: 'SAM3 分割', phases: ['load_model', 'loading_model', 'segment', 'segmenting'] },
  { id: 'extract', label: '边界框提取', phases: ['segmenting', 'extract_boxes'] },
  { id: 'iqr', label: 'IQR 异常过滤', phases: ['iqr_filter', 'filtering'] },
  { id: 'export', label: '标签生成', phases: ['export_labels', 'labeling'] },
  { id: 'mosaic', label: '同源合成增强', phases: ['mosaic'] }
] as const;

const PHASE_ORDER = [
  'load_model', 'loading_model', 'segment', 'segmenting', 'extract_boxes',
  'iqr_filter', 'filtering', 'export_labels', 'labeling', 'mosaic', 'completed'
];

const TEXT_PROMPT_SUGGESTIONS = ['workpiece', 'metal part', 'box', 'bottle', 'cylinder'];

async function safeJsonFetch<T = any>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T | null; rawError?: string }> {
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    try {
      const data = JSON.parse(text) as T;
      return { ok: res.ok, status: res.status, data };
    } catch {
      if (res.status === 404 || text.trim().startsWith('<')) {
        return {
          ok: false,
          status: res.status,
          data: null,
          rawError: '当前后端未加载 SAM3 自动标注接口，请重启后端服务（npm run dev:all）后重试。'
        };
      }
      return { ok: false, status: res.status, data: null, rawError: `接口返回异常 (${res.status})` };
    }
  } catch {
    return { ok: false, status: 0, data: null, rawError: '无法连接后端服务，请确认后端已启动。' };
  }
}

function getItemStatusMeta(status: Sam3ReportItem['status']) {
  switch (status) {
    case 'passed':
      return { label: '已通过', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'rejected_iqr':
      return { label: 'IQR 剔除', badge: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'rejected_area':
      return { label: '面积异常', badge: 'bg-rose-50 text-rose-700 border-rose-200' };
    case 'rejected_manual':
      return { label: '人工剔除', badge: 'bg-slate-100 text-slate-600 border-slate-200' };
    case 'failed':
    default:
      return { label: '分割失败', badge: 'bg-rose-100 text-rose-700 border-rose-300' };
  }
}

const Sam3AnnotateWorkspace: React.FC<Sam3AnnotateWorkspaceProps> = ({
  selectedBatch,
  onDataChanged,
  onProceedToTrain
}) => {
  const [sceneMode, setSceneMode] = useState<'simple' | 'complex'>('simple');
  // 参数表单状态
  const [config, setConfig] = useState<Sam3AutoConfig>({
    className: 'target',
    classId: 0,
    boxFormat: 'obb',
    promptType: 'text',
    promptMode: 'center',
    textPrompts: 'workpiece',
    textConf: 0.25,
    minArea: 0.01,
    maxArea: 0.85,
    iqrMultiplier: 1.5,
    enableMosaic: true,
    augmentMode: 'copy_paste',
    mosaicCount: 8,
    kMin: 1,
    kMax: 4,
    scaleMin: 0.5,
    scaleMax: 1.2,
    rotationDeg: 30,
    exportPngAssets: false
  });
  const [showAdvanced, setShowAdvanced] = useState(false);

  // 运行状态与报告
  const [running, setRunning] = useState(false);
  const [clearingAnnotations, setClearingAnnotations] = useState(false);
  const [confirmClearAnnotations, setConfirmClearAnnotations] = useState(false);
  const [weightsAvailable, setWeightsAvailable] = useState(true);
  const [weightsName, setWeightsName] = useState<string>('');
  const [weightsSource, setWeightsSource] = useState<'model_management' | 'default'>('default');
  const [progress, setProgress] = useState<Sam3Progress | null>(null);
  const [report, setReport] = useState<Sam3Report | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isSavingClassNames, setIsSavingClassNames] = useState(false);
  const [reviewingFile, setReviewingFile] = useState<string | null>(null);
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const [localElapsed, setLocalElapsed] = useState(0);

  // 画廊筛选 & 放大复核弹窗
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all');
  const [inspectItem, setInspectItem] = useState<{
    kind: 'debug' | 'mosaic';
    title: string;
    imageUrl: string;
    item?: Sam3ReportItem;
    mosaic?: Sam3MosaicItem;
  } | null>(null);
  const [inspectLabelText, setInspectLabelText] = useState<string>('');
  const [inspectLabelExists, setInspectLabelExists] = useState<boolean>(false);
  const [inspectLabelLoading, setInspectLabelLoading] = useState(false);

  const closeInspect = useCallback(() => setInspectItem(null), []);
  const inspectDialogRef = useDialogFocus<HTMLDivElement>(Boolean(inspectItem), closeInspect);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasRunningRef = useRef(false);

  const batchName = selectedBatch?.folder || '';

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  // 查询状态与报告
  const fetchStatus = useCallback(async (targetBatch: string, syncConfig = false) => {
    if (!targetBatch) return;
    const res = await safeJsonFetch<Sam3StatusResponse>(
      `/api/training/auto-annotate/status/${encodeURIComponent(targetBatch)}`
    );
    if (!res.ok || !res.data?.success) {
      setStatusError(res.rawError || res.data?.error || '读取 SAM3 状态失败');
      return;
    }
    setStatusError(null);
    setWeightsAvailable(res.data.weightsAvailable);
    if (res.data.weightsName) setWeightsName(res.data.weightsName);
    if (res.data.weightsSource) setWeightsSource(res.data.weightsSource);
    setProgress(res.data.progress);
    setReport(res.data.report);
    setRunning(res.data.running);

    if (res.data.progress?.elapsed_sec != null) {
      setLocalElapsed(Math.floor(res.data.progress.elapsed_sec));
    }

    if (syncConfig && res.data.report?.config) {
      const rc = res.data.report.config;
      setConfig({
        className: rc.class_name || 'target',
        classId: rc.class_id ?? 0,
        boxFormat: rc.box_format === 'hbb' ? 'hbb' : 'obb',
        promptType: rc.prompt_type === 'text' ? 'text' : 'point',
        promptMode: rc.prompt_mode === 'cross5' ? 'cross5' : 'center',
        textPrompts: Array.isArray(rc.text_prompts) && rc.text_prompts.length > 0 ? rc.text_prompts.join(', ') : 'workpiece',
        textConf: rc.text_conf ?? 0.25,
        minArea: rc.min_area ?? 0.01,
        maxArea: rc.max_area ?? 0.85,
        iqrMultiplier: rc.iqr_multiplier ?? 1.5,
        enableMosaic: Boolean(rc.enable_mosaic),
        augmentMode: rc.augment_mode === 'grid4' ? 'grid4' : 'copy_paste',
        mosaicCount: rc.mosaic_count ?? 8,
        kMin: rc.k_min ?? 1,
        kMax: rc.k_max ?? 4,
        scaleMin: rc.scale_min ?? 0.5,
        scaleMax: rc.scale_max ?? 1.2,
        rotationDeg: rc.rotation_deg ?? 30,
        exportPngAssets: Boolean(rc.export_png_assets)
      });
    }

    // 刚从未结束过渡到结束时，自动刷新批次统计和预览图时间戳
    if (wasRunningRef.current && !res.data.running) {
      setPreviewRefreshKey(Date.now());
      await onDataChanged();
    }
    wasRunningRef.current = res.data.running;
  }, [onDataChanged]);

  // 切换批次时重置并拉取该批次报告
  useEffect(() => {
    stopPolling();
    wasRunningRef.current = false;
    setStatusError(null);
    setActionNotice(null);
    setInspectItem(null);
    setGalleryFilter('all');

    if (!batchName) {
      setRunning(false);
      setProgress(null);
      setReport(null);
      return;
    }

    fetchStatus(batchName, true);
  }, [batchName, fetchStatus, stopPolling]);

  // 形态一：当选中批次包含多类别子组时，自动将「目标类别名称」同步为逗号分隔列表（按 0, 1, 2... 顺序）
  const classGroupsSignature = useMemo(
    () => (selectedBatch?.classGroups || []).map(g => `${g.classId}:${g.className}`).join('|'),
    [selectedBatch?.classGroups]
  );

  useEffect(() => {
    const groups = selectedBatch?.classGroups;
    if (groups && groups.length > 0) {
      const joined = groups.map(g => g.className).join(', ');
      setConfig(prev => (prev.className === joined ? prev : { ...prev, className: joined }));
    }
  }, [batchName, classGroupsSignature]);

  // 保存多类别名称修改（同步更新各子组 _class_meta.json、classes.txt 与左侧卡片）
  const handleSaveClassNames = async () => {
    if (!batchName || !selectedBatch?.classGroups?.length) return;
    setIsSavingClassNames(true);
    setStatusError(null);
    try {
      const res = await safeJsonFetch<{ success: boolean; message?: string; error?: string }>(
        `/api/training/classes/${encodeURIComponent(batchName)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ classNames: config.className })
        }
      );
      if (!res.ok || !res.data?.success) {
        setStatusError(res.rawError || res.data?.error || '保存类别名称失败');
        return;
      }
      setActionNotice(res.data.message || '类别名称已更新');
      await onDataChanged();
      await fetchStatus(batchName, false);
    } finally {
      setIsSavingClassNames(false);
    }
  };

  // 运行中轮询 + 实时计时器
  useEffect(() => {
    if (!running || !batchName) {
      stopPolling();
      return;
    }
    pollTimerRef.current = setInterval(() => {
      fetchStatus(batchName, false);
    }, 1200);
    const clock = setInterval(() => {
      setLocalElapsed(sec => sec + 1);
    }, 1000);
    return () => {
      stopPolling();
      clearInterval(clock);
    };
  }, [running, batchName, fetchStatus, stopPolling]);

  // 启动 SAM3 自动标注
  const handleStart = async () => {
    if (!batchName) return;
    setStatusError(null);
    setActionNotice(null);
    setIsStarting(true);
    setLocalElapsed(0);
    try {
      const res = await safeJsonFetch<{ success: boolean; error?: string; message?: string }>(
        '/api/training/auto-annotate/sam3',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batch: batchName,
            ...config,
            classNames: selectedBatch?.classGroups?.length ? config.className : undefined
          })
        }
      );
      if (!res.ok || !res.data?.success) {
        setStatusError(res.rawError || res.data?.error || '启动 SAM3 自动标注失败');
        return;
      }
      wasRunningRef.current = true;
      setRunning(true);
      setProgress({
        status: 'running',
        phase: 'load_model',
        current: 0,
        total: selectedBatch?.rawImages ?? selectedBatch?.totalImages ?? 0,
        percent: 2,
        message: '正在启动 SAM3 自动分割进程并加载权重...',
        elapsed_sec: 0
      });
      await fetchStatus(batchName, false);
    } finally {
      setIsStarting(false);
    }
  };

  // 停止任务
  const handleStop = async () => {
    if (!batchName) return;
    setIsStopping(true);
    try {
      const res = await safeJsonFetch<{ success: boolean; error?: string }>(
        `/api/training/auto-annotate/stop/${encodeURIComponent(batchName)}`,
        { method: 'POST' }
      );
      if (!res.ok || !res.data?.success) {
        setStatusError(res.rawError || res.data?.error || '停止任务失败');
      } else {
        setActionNotice('已停止当前 SAM3 自动标注任务');
      }
      await fetchStatus(batchName, false);
    } finally {
      setIsStopping(false);
    }
  };

  // 单张复核：恢复保留 / 剔除
  const handleReview = async (filename: string, action: 'restore' | 'reject', subgroup?: string | null) => {
    if (!batchName) return;
    const itemKey = subgroup ? `${subgroup}/${filename}` : filename;
    setReviewingFile(itemKey);
    setStatusError(null);
    try {
      const res = await safeJsonFetch<{ success: boolean; item?: Sam3ReportItem; stats?: Sam3Report['stats']; message?: string; error?: string }>(
        `/api/training/auto-annotate/review/${encodeURIComponent(batchName)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename, subgroup: subgroup || undefined, action })
        }
      );
      if (!res.ok || !res.data?.success) {
        setStatusError(res.rawError || res.data?.error || '复核操作失败');
        return;
      }
      setReport(prev => {
        if (!prev || !res.data?.item) return prev;
        return {
          ...prev,
          stats: res.data.stats || prev.stats,
          items: prev.items.map(it =>
            (it.filename === filename && (it.subgroup || null) === (subgroup || null)) ? res.data!.item! : it
          )
        };
      });
      if (inspectItem?.item?.filename === filename && (inspectItem.item.subgroup || null) === (subgroup || null) && res.data.item) {
        setInspectItem(prev => (prev ? { ...prev, item: res.data!.item } : prev));
        setInspectLabelExists(action === 'restore');
      }
      setActionNotice(res.data.message || (action === 'restore' ? '已恢复保留' : '已剔除样本'));
      await onDataChanged();
    } finally {
      setReviewingFile(null);
    }
  };

  // 打开放大详情并拉取 .txt 标签内容
  const openInspectSample = async (item: Sam3ReportItem) => {
    if (!batchName) return;
    const debugFile = item.debug_file || item.debug_image;
    const rawImgUrl = item.subgroup
      ? `/api/training/image/${encodeURIComponent(batchName)}/${encodeURIComponent(item.subgroup)}/${encodeURIComponent(item.filename)}`
      : `/api/training/image/${encodeURIComponent(batchName)}/${encodeURIComponent(item.filename)}`;
    const imgUrl = debugFile
      ? `/api/training/auto-annotate/preview/${encodeURIComponent(batchName)}/debug/${encodeURIComponent(debugFile)}?t=${previewRefreshKey}`
      : rawImgUrl;
    setInspectItem({
      kind: 'debug',
      title: item.rel_path || item.filename,
      imageUrl: imgUrl,
      item
    });
    setInspectLabelLoading(true);
    setInspectLabelText('');
    setInspectLabelExists(false);
    const subQuery = item.subgroup ? `?subgroup=${encodeURIComponent(item.subgroup)}` : '';
    const res = await safeJsonFetch<{ success: boolean; content: string; existsOnDisk: boolean }>(
      `/api/training/auto-annotate/label/${encodeURIComponent(batchName)}/${encodeURIComponent(item.stem)}${subQuery}`
    );
    setInspectLabelLoading(false);
    if (res.ok && res.data?.success) {
      setInspectLabelText(res.data.content || '');
      setInspectLabelExists(Boolean(res.data.existsOnDisk));
    }
  };

  const openInspectMosaic = async (mosaic: Sam3MosaicItem) => {
    if (!batchName) return;
    const stem = mosaic.stem || mosaic.filename.replace(/\.[^.]+$/, '');
    const debugFile = mosaic.debug_file || mosaic.debug_image || mosaic.filename;
    const imgUrl = `/api/training/auto-annotate/preview/${encodeURIComponent(batchName)}/mosaic/${encodeURIComponent(debugFile)}?t=${previewRefreshKey}`;
    setInspectItem({
      kind: 'mosaic',
      title: mosaic.filename,
      imageUrl: imgUrl,
      mosaic
    });
    setInspectLabelLoading(true);
    setInspectLabelText('');
    setInspectLabelExists(true);
    const res = await safeJsonFetch<{ success: boolean; content: string; existsOnDisk: boolean }>(
      `/api/training/auto-annotate/label/${encodeURIComponent(batchName)}/${encodeURIComponent(stem)}`
    );
    setInspectLabelLoading(false);
    if (res.ok && res.data?.success) {
      setInspectLabelText(res.data.content || '');
      setInspectLabelExists(Boolean(res.data.existsOnDisk));
    }
  };

  // 统计数字
  const rejectedTotal = useMemo(() => {
    if (!report?.stats) return 0;
    return (
      (report.stats.rejected_area || 0) +
      (report.stats.rejected_iqr || 0) +
      (report.stats.rejected_manual || 0) +
      (report.stats.failed || 0)
    );
  }, [report]);

  const filteredItems = useMemo(() => {
    if (!report?.items) return [];
    if (galleryFilter === 'passed') return report.items.filter(i => i.status === 'passed');
    if (galleryFilter === 'rejected') return report.items.filter(i => i.status !== 'passed');
    return report.items;
  }, [report, galleryFilter]);

  const currentPhaseIdx = useMemo(() => {
    const phase = progress?.phase || (report ? 'completed' : '');
    return PHASE_ORDER.indexOf(phase);
  }, [progress, report]);

  const handleClearPreviousAnnotations = async () => {
    if (!selectedBatch || running) return;
    setClearingAnnotations(true);
    setStatusError(null);
    const res = await safeJsonFetch<{ success: boolean; message?: string; error?: string }>(
      `/api/training/annotations/${encodeURIComponent(selectedBatch.folder)}?scope=sam3`,
      { method: 'DELETE' }
    );
    setClearingAnnotations(false);
    setConfirmClearAnnotations(false);
    if (!res.ok || !res.data?.success) {
      setStatusError(res.data?.error || res.rawError || '删除上一轮标注结果失败');
      return;
    }
    setReport(null);
    setProgress(null);
    await onDataChanged();
  };

  const rawImageCount = selectedBatch ? (selectedBatch.rawImages ?? selectedBatch.totalImages) : 0;

  return (
    <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm flex flex-col min-w-0 overflow-hidden">
      {/* 顶栏：场景划分与目标批次 */}
      <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center shrink-0">
            <Sparkles size={15} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-bold text-slate-800">自动分割与智能标注工作区</h3>
              {selectedBatch && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                  当前批次：{selectedBatch.folder}（{rawImageCount} 张原始图）
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">按场景复杂度分流：简单场景用本地 SAM3 自动提取掩码与 IQR 质检，复杂场景用 Agnes 3.0 Flash 每 5 张一轮直出多目标框</p>
          </div>
        </div>

        {/* 场景分流切换：简单场景 SAM3 / 复杂场景 Agnes 3.0 Flash */}
        <div className="flex items-center gap-1.5 bg-white p-1 rounded-lg border border-slate-200 shrink-0">
          <button
            type="button"
            onClick={() => setSceneMode('simple')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
              sceneMode === 'simple'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Sparkles size={12} />
            简单场景 · SAM3 分割
          </button>
          <button
            type="button"
            onClick={() => setSceneMode('complex')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
              sceneMode === 'complex'
                ? 'bg-violet-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-violet-50'
            }`}
          >
            <Sparkles size={12} />
            复杂场景 · Agnes 3.0 Flash
            <span className={`text-[10px] px-1 py-0.2 rounded ${
              sceneMode === 'complex' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-700'
            }`}>
              5图/轮
            </span>
          </button>
        </div>
      </div>

      {sceneMode === 'complex' ? (
        <VlmComplexAnnotatePanel
          selectedBatch={selectedBatch}
          onDataChanged={onDataChanged}
          onProceedToTrain={onProceedToTrain}
        />
      ) : (
        <>
      {/* 5 步流水线状态条 */}
      <div className="px-4 py-2.5 border-b border-slate-100 bg-white">
        <div className="grid grid-cols-5 gap-1.5">
          {PIPELINE_STEPS.map((step, idx) => {
            const stepPhaseIdx = PHASE_ORDER.indexOf(step.phases[step.phases.length - 1]);
            const isActive = running && progress && (step.phases as readonly string[]).includes(progress.phase);
            const isDone = !isActive && currentPhaseIdx > stepPhaseIdx && (running || Boolean(report));
            return (
              <div
                key={step.id}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors min-w-0 ${
                  isActive
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : isDone
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                    : 'bg-slate-50 border-slate-200/70 text-slate-500'
                }`}
              >
                <span className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                  isActive
                    ? 'bg-indigo-600 text-white'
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
      {!selectedBatch ? (
        <div className="flex-1 flex flex-col items-center justify-center py-16 px-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-400 flex items-center justify-center mb-3">
            <Layers size={24} />
          </div>
          <p className="text-sm font-semibold text-slate-700">请先在左侧上传或选择一个数据批次</p>
          <p className="text-xs text-slate-400 mt-1 max-w-sm">
            选中批次后，即可一键执行 SAM3 自动分割、边界框提取、IQR 异常过滤、YOLO 标签生成与 Mosaic 4 图拼接增强。
          </p>
        </div>
      ) : (
        <div className="p-4 space-y-3.5 min-w-0">
          {/* 权重来源或缺失提示 */}
          {weightsAvailable && weightsName && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50/70 border border-emerald-200/80 text-[11px] text-emerald-800">
              <span>
                当前分割权重：<span className="font-mono font-bold">{weightsName}</span>
                {weightsSource === 'model_management' ? '（联动自「模型管理」已激活分割模型）' : '（默认内置权重）'}
              </span>
            </div>
          )}
          {!weightsAvailable && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-600" />
              <span>未检测到 SAM3 权重文件 <code className="font-mono text-[11px]">algorithm/weights/SAM/sam3.pt</code>，请确认权重部署后再启动标注。</span>
            </div>
          )}

          {statusError && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <div className="flex items-center gap-1.5 min-w-0">
                <XCircle size={14} className="shrink-0" />
                <span className="break-words">{statusError}</span>
              </div>
              <button type="button" onClick={() => setStatusError(null)} className="p-0.5 hover:bg-rose-100 rounded shrink-0">
                <X size={13} />
              </button>
            </div>
          )}

          {actionNotice && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 size={13} className="shrink-0" />
                <span>{actionNotice}</span>
              </div>
              <button type="button" onClick={() => setActionNotice(null)} className="p-0.5 hover:bg-emerald-100 rounded">
                <X size={12} />
              </button>
            </div>
          )}

          {/* 形态一：多类别简单场景提示条 */}
          {selectedBatch.classGroups && selectedBatch.classGroups.length > 0 && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-violet-50 border border-violet-200/80 text-xs text-violet-800">
              <Layers size={14} className="shrink-0 mt-0.5 text-violet-600" />
              <div className="min-w-0">
                <span className="font-bold">多类别简单场景模式（共 {selectedBatch.classGroups.length} 类）：</span>
                <span>
                  {selectedBatch.classGroups.map(cg => `${cg.classId}: ${cg.className} (${cg.totalImages}张)`).join(' · ')}
                </span>
                <span className="text-violet-600"> — 将按类别独立计算 IQR 安全区间，并在同源合成阶段自动混合全部类别透明素材。</span>
              </div>
            </div>
          )}

          {/* SAM3 参数配置区 */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2.5">
            {/* 引导方式切换：SAM3 提示词分割（文本概念） vs 提示点分割（几何点） */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/60">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-[11px] font-bold text-slate-700 whitespace-nowrap">SAM3 引导方式</span>
                <div className="inline-flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 max-w-full">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setConfig(prev => ({ ...prev, promptType: 'text' }))}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                      config.promptType === 'text'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    } disabled:opacity-60`}
                  >
                    <Type size={11} />
                    提示词分割（文本概念）
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setConfig(prev => ({ ...prev, promptType: 'point' }))}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                      config.promptType === 'point'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    } disabled:opacity-60`}
                  >
                    <Crosshair size={11} />
                    提示点分割（几何点）
                  </button>
                </div>
              </div>
              <span className="text-[11px] text-slate-400">
                {config.promptType === 'text'
                  ? '支持开放词汇英文短语与单图多目标/多类别分割'
                  : '适合单目标居中拍摄的快速自动抠图'}
              </span>
            </div>

            {/* 提示词模式专属：英文概念提示词输入 + 快捷短语 */}
            {config.promptType === 'text' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-slate-600">
                    分割提示词（英文短语，多个类别用英文逗号分隔）
                  </label>
                  <span className="text-[10px] text-slate-400">按顺序映射为类别 0, 1, 2… 并写入 classes.txt</span>
                </div>
                <input
                  type="text"
                  value={config.textPrompts}
                  disabled={running}
                  onChange={e => setConfig(prev => ({ ...prev, textPrompts: e.target.value }))}
                  placeholder="例如：metal gear, screw, workpiece"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 disabled:opacity-60"
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] text-slate-400">常用示例：</span>
                  {TEXT_PROMPT_SUGGESTIONS.map(s => (
                    <button
                      key={s}
                      type="button"
                      disabled={running}
                      onClick={() => setConfig(prev => {
                        const existing = prev.textPrompts.split(',').map(v => v.trim()).filter(Boolean);
                        if (existing.includes(s)) return prev;
                        return { ...prev, textPrompts: existing.length ? `${existing.join(', ')}, ${s}` : s };
                      })}
                      className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-white border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50"
                    >
                      + {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-4 gap-2.5">
              {/* 提示词模式显示置信度；提示点模式显示目标类别名称（多类别时逗号分隔并支持保存同步） */}
              {config.promptType === 'text' ? (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">文本匹配置信度 (0.05–0.95)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.05}
                    max={0.95}
                    disabled={running}
                    value={config.textConf}
                    onChange={e => setConfig(prev => ({ ...prev, textConf: Number(e.target.value) || 0.25 }))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-60"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {selectedBatch.classGroups && selectedBatch.classGroups.length > 0
                      ? `目标类别名称（${selectedBatch.classGroups.length} 类，逗号分隔）`
                      : '目标类别名称'}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={config.className}
                      disabled={running}
                      onChange={e => setConfig(prev => ({ ...prev, className: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && selectedBatch.classGroups && selectedBatch.classGroups.length > 0) {
                          handleSaveClassNames();
                        }
                      }}
                      placeholder={selectedBatch.classGroups && selectedBatch.classGroups.length > 0 ? '例如：mushroom, whale' : '例如：workpiece'}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 disabled:opacity-60"
                    />
                    {selectedBatch.classGroups && selectedBatch.classGroups.length > 0 && (
                      <button
                        type="button"
                        disabled={running || isSavingClassNames}
                        onClick={handleSaveClassNames}
                        title="保存并同步各类别名称"
                        className="px-2 py-1.5 rounded-lg text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 shrink-0 whitespace-nowrap"
                      >
                        {isSavingClassNames ? '保存中' : '应用'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* 标注框格式 */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">标注框格式</label>
                <div className="grid grid-cols-2 gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  {([
                    { value: 'obb', label: 'OBB 旋转框' },
                    { value: 'hbb', label: 'HBB 水平框' }
                  ] as const).map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={running}
                      onClick={() => setConfig(prev => ({ ...prev, boxFormat: opt.value }))}
                      className={`py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        config.boxFormat === opt.value
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      } disabled:opacity-60`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 提示点策略（仅提示点模式；提示词模式展示单类自定义标签别名） */}
              {config.promptType === 'point' ? (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">SAM3 提示点策略</label>
                  <div className="grid grid-cols-2 gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                    {([
                      { value: 'center', label: '中心单点' },
                      { value: 'cross5', label: '十字 5 点' }
                    ] as const).map(opt => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={running}
                        onClick={() => setConfig(prev => ({ ...prev, promptMode: opt.value }))}
                        className={`py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          config.promptMode === opt.value
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        } disabled:opacity-60`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {selectedBatch.classGroups && selectedBatch.classGroups.length > 0
                      ? `目标类别名称（${selectedBatch.classGroups.length} 类，逗号分隔）`
                      : '单类别别名（可选）'}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={config.className}
                      disabled={running}
                      onChange={e => setConfig(prev => ({ ...prev, className: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && selectedBatch.classGroups && selectedBatch.classGroups.length > 0) {
                          handleSaveClassNames();
                        }
                      }}
                      placeholder={selectedBatch.classGroups && selectedBatch.classGroups.length > 0 ? '例如：mushroom, whale' : '默认直接使用提示词'}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-60"
                    />
                    {selectedBatch.classGroups && selectedBatch.classGroups.length > 0 && (
                      <button
                        type="button"
                        disabled={running || isSavingClassNames}
                        onClick={handleSaveClassNames}
                        title="保存并同步各类别名称"
                        className="px-2 py-1.5 rounded-lg text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 shrink-0 whitespace-nowrap"
                      >
                        {isSavingClassNames ? '保存中' : '应用'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* IQR 系数 */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  IQR 异常过滤系数
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step={0.1}
                    min={0.5}
                    max={5}
                    disabled={running}
                    value={config.iqrMultiplier}
                    onChange={e => setConfig(prev => ({ ...prev, iqrMultiplier: Number(e.target.value) || 1.5 }))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-60"
                  />
                  <span className="text-[11px] text-slate-400 shrink-0">× IQR</span>
                </div>
              </div>
            </div>

            {/* 第二行：Mosaic 开关 + 高级阈值折叠 + 启动按钮 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/60">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.enableMosaic}
                    disabled={running}
                    onChange={e => setConfig(prev => ({ ...prev, enableMosaic: e.target.checked }))}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="font-medium">数据增强</span>
                </label>
                {config.enableMosaic && (
                  <>
                    <select
                      disabled={running}
                      value={config.augmentMode}
                      onChange={e => setConfig(prev => ({ ...prev, augmentMode: e.target.value === 'grid4' ? 'grid4' : 'copy_paste' }))}
                      className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-200 rounded-md text-slate-700"
                    >
                      <option value="copy_paste">同源透明素材合成（推荐）</option>
                      <option value="grid4">4 图网格 Mosaic 拼接</option>
                    </select>
                    <div className="inline-flex items-center gap-1 text-xs text-slate-600">
                      <span>生成</span>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        disabled={running}
                        value={config.mosaicCount}
                        onChange={e => setConfig(prev => ({ ...prev, mosaicCount: Math.max(1, parseInt(e.target.value, 10) || 1) }))}
                        className="w-14 px-1.5 py-0.5 text-xs text-center bg-white border border-slate-200 rounded-md"
                      />
                      <span>张</span>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setShowAdvanced(v => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 transition-colors"
                >
                  <SlidersHorizontal size={12} />
                  {showAdvanced ? '收起高级参数' : '合成参数 / 面积阈值'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    disabled={isStopping}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 transition-colors shadow-xs whitespace-nowrap"
                  >
                    {isStopping ? <Loader2 size={13} className="animate-spin" /> : <Square size={12} />}
                    停止标注
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={
                      isStarting ||
                      !weightsAvailable ||
                      rawImageCount === 0 ||
                      (config.promptType === 'text' && !config.textPrompts.trim())
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors shadow-xs whitespace-nowrap"
                  >
                    {isStarting ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                    {report ? '重新运行 SAM3 自动标注' : '开始 SAM3 自动分割标注'}
                  </button>
                )}
              </div>
            </div>

            {showAdvanced && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200/60">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">最小面积占比 (0.001–0.9)</label>
                    <input
                      type="number"
                      step={0.01}
                      min={0.001}
                      max={0.9}
                      disabled={running}
                      value={config.minArea}
                      onChange={e => setConfig(prev => ({ ...prev, minArea: Number(e.target.value) || 0.01 }))}
                      className="w-full px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">最大面积占比 (0.05–0.99)</label>
                    <input
                      type="number"
                      step={0.01}
                      min={0.05}
                      max={0.99}
                      disabled={running}
                      value={config.maxArea}
                      onChange={e => setConfig(prev => ({ ...prev, maxArea: Number(e.target.value) || 0.85 }))}
                      className="w-full px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={config.exportPngAssets}
                        disabled={running}
                        onChange={e => setConfig(prev => ({ ...prev, exportPngAssets: e.target.checked }))}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span>落盘保存透明 PNG 抠图素材</span>
                    </label>
                  </div>
                </div>

                {config.enableMosaic && config.augmentMode === 'copy_paste' && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">最少贴图数 K_min</label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        disabled={running}
                        value={config.kMin}
                        onChange={e => setConfig(prev => ({ ...prev, kMin: Math.max(1, parseInt(e.target.value, 10) || 1) }))}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">最多贴图数 K_max</label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        disabled={running}
                        value={config.kMax}
                        onChange={e => setConfig(prev => ({ ...prev, kMax: Math.max(prev.kMin, parseInt(e.target.value, 10) || 4) }))}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">最小缩放 s_min</label>
                      <input
                        type="number"
                        step={0.1}
                        min={0.2}
                        max={1.5}
                        disabled={running}
                        value={config.scaleMin}
                        onChange={e => setConfig(prev => ({ ...prev, scaleMin: Number(e.target.value) || 0.5 }))}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">最大缩放 s_max</label>
                      <input
                        type="number"
                        step={0.1}
                        min={0.3}
                        max={2.0}
                        disabled={running}
                        value={config.scaleMax}
                        onChange={e => setConfig(prev => ({ ...prev, scaleMax: Number(e.target.value) || 1.2 }))}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">旋转角度 (±°)</label>
                      <input
                        type="number"
                        min={0}
                        max={180}
                        disabled={running}
                        value={config.rotationDeg}
                        onChange={e => setConfig(prev => ({ ...prev, rotationDeg: Number(e.target.value) || 0 }))}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 实时运行进度条 */}
          {(running || (progress && (progress.status === 'error' || progress.status === 'stopped'))) && progress && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-xl border px-3.5 py-2.5 space-y-1.5 ${
                progress.status === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : progress.status === 'stopped'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-indigo-50/70 border-indigo-200 text-indigo-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {running ? (
                    <Loader2 size={14} className="animate-spin text-indigo-600 shrink-0" />
                  ) : progress.status === 'error' ? (
                    <XCircle size={14} className="text-rose-600 shrink-0" />
                  ) : (
                    <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                  )}
                  <span className="font-semibold truncate">{progress.message}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono">
                  {progress.total > 0 && (
                    <span>{progress.current}/{progress.total}</span>
                  )}
                  <span className="inline-flex items-center gap-0.5">
                    <Clock size={11} />
                    {running ? localElapsed : Math.round(progress.elapsed_sec || 0)}s
                  </span>
                  <span className="font-bold">{progress.percent}%</span>
                </div>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    progress.status === 'error' ? 'bg-rose-500' : progress.status === 'stopped' ? 'bg-amber-500' : 'bg-indigo-600'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(2, progress.percent || 0))}%` }}
                />
              </div>
              {progress.error && (
                <pre className="text-[11px] font-mono text-rose-700 bg-white/80 rounded-md p-2 overflow-x-auto whitespace-pre-wrap">
                  {progress.error}
                </pre>
              )}
            </div>
          )}

          {/* IQR 统计摘要与样本复核画廊 */}
          {report ? (
            <div className="space-y-3">
              {/* 统计概览条 */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2">
                  <div className="text-[10px] text-slate-500 font-semibold">原始样本</div>
                  <div className="text-base font-extrabold text-slate-800">{report.stats.total}</div>
                </div>
                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-2.5 py-2">
                  <div className="text-[10px] text-emerald-700 font-semibold">通过保留</div>
                  <div className="text-base font-extrabold text-emerald-700">{report.stats.passed}</div>
                </div>
                <div className="rounded-lg border border-amber-200/80 bg-amber-50/60 px-2.5 py-2">
                  <div className="text-[10px] text-amber-700 font-semibold">IQR / 异常剔除</div>
                  <div className="text-base font-extrabold text-amber-700">{rejectedTotal}</div>
                </div>
                <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-2.5 py-2">
                  <div className="text-[10px] text-indigo-700 font-semibold">Mosaic 增强</div>
                  <div className="text-base font-extrabold text-indigo-700">{report.stats.mosaic_generated}</div>
                </div>
                <div className="col-span-2 sm:col-span-1 rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2">
                  <div className="text-[10px] text-slate-500 font-semibold">IQR 安全面积 / 均框</div>
                  <div className="text-[11px] font-bold text-slate-700 mt-0.5 font-mono">
                    {((Number(report.stats?.area_lower) || 0) * 100).toFixed(1)}%–{((Number(report.stats?.area_upper) || 0) * 100).toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {report.stats.avg_box_w != null && report.stats.avg_box_h != null
                      ? `均框 ${Math.round(report.stats.avg_box_w)}×${Math.round(report.stats.avg_box_h)}px`
                      : report.stats.median_area != null ? `中位 ${(report.stats.median_area * 100).toFixed(1)}%` : '--'}
                  </div>
                </div>
              </div>

              {/* 多类别独立 IQR 分组统计条 */}
              {report.stats.per_class && report.stats.per_class.length > 1 && (
                <div className="rounded-lg border border-violet-200/80 bg-violet-50/40 px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-bold text-violet-700 shrink-0">按类独立 IQR：</span>
                  {report.stats.per_class.map(pc => (
                    <span
                      key={pc.class_id}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-violet-200/70 text-slate-700"
                    >
                      <strong className="text-violet-700">{pc.class_id}: {pc.class_name}</strong>
                      <span className="text-emerald-700 font-semibold">{pc.passed}/{pc.total}</span>
                      <span className="font-mono text-[10px] text-slate-500">
                        [{(pc.area_lower * 100).toFixed(1)}%–{(pc.area_upper * 100).toFixed(1)}%]
                      </span>
                      {pc.avg_box_w != null && pc.avg_box_h != null && (
                        <span className="text-[10px] text-slate-400">
                          {Math.round(pc.avg_box_w)}×{Math.round(pc.avg_box_h)}px
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {/* 筛选栏 + 刷新 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  <Filter size={12} className="text-slate-400 mr-0.5" />
                  {([
                    { key: 'all', label: `全部 (${report.items.length})` },
                    { key: 'passed', label: `已通过 (${report.stats.passed})` },
                    { key: 'rejected', label: `IQR/异常复核 (${rejectedTotal})` },
                    { key: 'mosaic', label: `Mosaic 增强 (${report.mosaic_items?.length || 0})` }
                  ] as const).map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setGalleryFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        galleryFilter === tab.key
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="font-mono uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {report.config.box_format}
                  </span>
                  <span className="hidden sm:inline">{report.engine || report.backend || 'sam3'} · {report.device}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewRefreshKey(Date.now());
                      fetchStatus(batchName, false);
                    }}
                    title="刷新标注报告"
                    className="p-1 rounded hover:bg-slate-100 text-slate-500"
                  >
                    <RefreshCw size={12} />
                  </button>
                  {!running && (
                    confirmClearAnnotations ? (
                      <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5 text-[11px]">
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
                        title="删除上一轮标注结果与合成图（完整保留原始图像）"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 hover:bg-rose-100 font-semibold text-[11px]"
                      >
                        <Trash2 size={11} />
                        删除上一轮标注
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* 缩略图质检画廊 */}
              {galleryFilter === 'mosaic' ? (
                report.mosaic_items && report.mosaic_items.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                    {report.mosaic_items.map(m => {
                      const debugFile = m.debug_file || m.debug_image || m.filename;
                      const boxCount = m.label_lines?.length ?? m.label_count ?? 0;
                      const thumbUrl = `/api/training/auto-annotate/preview/${encodeURIComponent(batchName)}/mosaic/${encodeURIComponent(debugFile)}?t=${previewRefreshKey}`;
                      return (
                        <div
                          key={m.filename}
                          className="rounded-lg border border-indigo-200/80 bg-white overflow-hidden flex flex-col hover:border-indigo-400 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => openInspectMosaic(m)}
                            className="relative aspect-[4/3] bg-slate-100 overflow-hidden group text-left"
                          >
                            <img
                              src={thumbUrl}
                              alt={m.filename}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              onError={e => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                            />
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-600/90 text-white">
                              Mosaic · {boxCount} 框
                            </span>
                          </button>
                          <div className="px-2 py-1.5 flex items-center justify-between gap-1 text-[11px]">
                            <span className="font-mono text-slate-700 truncate">{m.filename}</span>
                            <button
                              type="button"
                              onClick={() => openInspectMosaic(m)}
                              className="text-indigo-600 hover:text-indigo-700 font-semibold shrink-0 inline-flex items-center gap-0.5"
                            >
                              <Eye size={11} />查看
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
                    本次运行未开启或未生成 Mosaic 增强样本。勾选「Mosaic 4 图增强」后重新运行即可生成。
                  </div>
                )
              ) : filteredItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
                  当前筛选条件下暂无样本
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {filteredItems.map(item => {
                    const meta = getItemStatusMeta(item.status);
                    const debugFile = item.debug_file || item.debug_image;
                    const areaRatio = item.norm_area ?? item.area_ratio ?? null;
                    const itemKey = item.subgroup ? `${item.subgroup}/${item.filename}` : item.filename;
                    const rawImgUrl = item.subgroup
                      ? `/api/training/image/${encodeURIComponent(batchName)}/${encodeURIComponent(item.subgroup)}/${encodeURIComponent(item.filename)}`
                      : `/api/training/image/${encodeURIComponent(batchName)}/${encodeURIComponent(item.filename)}`;
                    const thumbUrl = debugFile
                      ? `/api/training/auto-annotate/preview/${encodeURIComponent(batchName)}/debug/${encodeURIComponent(debugFile)}?t=${previewRefreshKey}`
                      : rawImgUrl;
                    const isBusy = reviewingFile === itemKey;
                    return (
                      <div
                        key={itemKey}
                        className={`rounded-lg border bg-white overflow-hidden flex flex-col transition-colors ${
                          item.status === 'passed'
                            ? 'border-slate-200 hover:border-emerald-400'
                            : 'border-amber-200/90 hover:border-amber-400'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openInspectSample(item)}
                          className="relative aspect-[4/3] bg-slate-100 overflow-hidden group text-left"
                        >
                          <img
                            src={thumbUrl}
                            alt={item.filename}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                            onError={e => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                          />
                          <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded border text-[10px] font-bold ${meta.badge}`}>
                            {meta.label}
                            {item.instance_count && item.instance_count > 1 ? ` · ${item.instance_count}框` : ''}
                          </span>
                          {item.class_name && item.subgroup && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-violet-600/85 text-white text-[10px] font-semibold">
                              {item.class_id}: {item.class_name}
                            </span>
                          )}
                          {areaRatio != null && (
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-mono">
                              {(areaRatio * 100).toFixed(1)}%
                            </span>
                          )}
                        </button>
                        <div className="px-2 py-1.5 flex items-center justify-between gap-1 text-[11px] border-t border-slate-100">
                          <span className="truncate text-slate-700 font-medium" title={item.rel_path || item.filename}>
                            {item.filename}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {item.status === 'passed' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReview(item.filename, 'reject', item.subgroup)}
                                title="人工剔除此标注"
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                              >
                                {isBusy ? <Loader2 size={10} className="animate-spin" /> : '剔除'}
                              </button>
                            ) : item.label_line ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReview(item.filename, 'restore', item.subgroup)}
                                title="人工复核后恢复保留该标注"
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50"
                              >
                                {isBusy ? <Loader2 size={10} className="animate-spin" /> : '恢复保留'}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 底部直达训练引导栏 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Info size={14} className="text-indigo-500 shrink-0" />
                  <span>
                    本批次已就绪 <strong className="text-slate-800">{report.stats.passed + (report.stats.mosaic_generated || 0)}</strong> 份有效 YOLO{' '}
                    <code className="font-mono text-[11px] uppercase">{report.config.box_format}</code> 标签，可直接进入模型训练。
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onProceedToTrain(report.config.box_format)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors shadow-xs whitespace-nowrap"
                >
                  送入模型训练
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-4 py-8 text-center">
              <p className="text-xs font-semibold text-slate-600">该批次尚未执行 SAM3 自动分割标注</p>
              <p className="text-[11px] text-slate-400 mt-1">
                配置上方类别名、标注框格式（OBB / HBB）及 Mosaic 选项后，点击「开始 SAM3 自动分割标注」，系统将自动完成掩码分割、IQR 异常过滤并生成可直接训练的 YOLO 标签。
              </p>
            </div>
          )}
        </div>
      )}

      {/* 放大与标签预览复核弹窗（Portal + Esc 关闭） */}
      {inspectItem && createPortal(
        <div
          className="fixed inset-0 z-modal bg-black/70 flex items-center justify-center p-4"
          onClick={closeInspect}
        >
          <div
            ref={inspectDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={`标注复核 ${inspectItem.title}`}
            onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden border border-slate-200"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 bg-slate-50 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={15} className="text-indigo-600 shrink-0" />
                <span className="text-sm font-bold text-slate-800 truncate">{inspectItem.title}</span>
                {inspectItem.item && (
                  <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold shrink-0 ${getItemStatusMeta(inspectItem.item.status).badge}`}>
                    {getItemStatusMeta(inspectItem.item.status).label}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeInspect}
                aria-label="关闭复核弹窗"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-950/90 flex items-center justify-center overflow-hidden max-h-[48vh]">
                <img
                  src={inspectItem.imageUrl}
                  alt={inspectItem.title}
                  className="max-h-[48vh] w-auto object-contain"
                  onError={e => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                />
              </div>

              {inspectItem.item && (() => {
                const areaRatio = inspectItem.item.norm_area ?? inspectItem.item.area_ratio ?? null;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-3 py-2 border border-slate-200/80">
                    <div className="space-x-3 text-slate-600">
                      <span>面积占比：<strong>{areaRatio != null ? `${(areaRatio * 100).toFixed(2)}%` : '--'}</strong></span>
                      <span>判定说明：<strong>{inspectItem.item.reason || 'IQR 安全区间内通过'}</strong></span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {inspectItem.item.status === 'passed' ? (
                        <button
                          type="button"
                          disabled={reviewingFile === (inspectItem.item.subgroup ? `${inspectItem.item.subgroup}/${inspectItem.item.filename}` : inspectItem.item.filename)}
                          onClick={() => handleReview(inspectItem.item!.filename, 'reject', inspectItem.item!.subgroup)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200"
                        >
                          <Ban size={12} />
                          剔除此样本
                        </button>
                      ) : inspectItem.item.label_line ? (
                        <button
                          type="button"
                          disabled={reviewingFile === (inspectItem.item.subgroup ? `${inspectItem.item.subgroup}/${inspectItem.item.filename}` : inspectItem.item.filename)}
                          onClick={() => handleReview(inspectItem.item!.filename, 'restore', inspectItem.item!.subgroup)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200"
                        >
                          <RotateCcw size={12} />
                          恢复保留并写入 .txt
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })()}

              {inspectItem.mosaic && (() => {
                const sources = inspectItem.mosaic.source_files || inspectItem.mosaic.sources || [];
                const boxCount = inspectItem.mosaic.label_lines?.length ?? inspectItem.mosaic.label_count ?? 0;
                return (
                  <div className="text-xs bg-indigo-50/60 rounded-lg px-3 py-2 border border-indigo-200/80 text-indigo-800">
                    来源拼接图像：{sources.join(' + ')}（包含 {boxCount} 个目标框）
                  </div>
                );
              })()}

              {/* YOLO .txt 标签预览 */}
              <div className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>YOLO 标签内容（.txt）</span>
                  <span className={inspectLabelExists ? 'text-emerald-600' : 'text-amber-600'}>
                    {inspectLabelExists ? '已写入训练目录' : '未写入磁盘（仅候选坐标预览）'}
                  </span>
                </div>
                {inspectLabelLoading ? (
                  <div className="p-4 flex items-center justify-center text-xs text-slate-400 gap-1.5">
                    <Loader2 size={13} className="animate-spin" />正在读取标签...
                  </div>
                ) : (
                  <pre className="p-3 bg-slate-900 text-emerald-300 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all">
                    {inspectLabelText || '(无有效标签内容)'}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
        </>
      )}
    </div>
  );
};

export default Sam3AnnotateWorkspace;
