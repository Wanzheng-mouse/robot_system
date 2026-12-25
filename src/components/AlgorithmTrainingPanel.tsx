import DatasetPreview from './DatasetPreview';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Upload, Play, Square, Trash2, RefreshCw, Image, FileJson,
  Layers, CheckCircle2, XCircle, AlertCircle, Loader2,
  X, FolderOpen, TrendingUp, Clock, HardDrive,
  ChevronLeft, ChevronRight, Brain, ToggleRight, Cpu,
  AlertTriangle, SlidersHorizontal, Download, Sparkles, Eye, FileText, ArrowRight,
  Pencil, Check, StickyNote, Plus, Database, GitMerge
} from 'lucide-react';
import {
  TrainingSession, TrainedModel, TrainingBatch,
  TrainingImageList, TrainingProgress, MergedDatasetMeta, TrainingStartDatasetSource
} from '../hooks/useTrainingLogic';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { PLACEHOLDER_IMAGE } from '../assets/placeholders';
import { BatchTargets, TrainingParts, binding, type Choice } from './Production/TrainingParts';
import { request as requestCatalog, type Entry as CatalogEntry, type Part as CatalogPart } from './Production/catalog';
import Sam3AnnotateWorkspace from './Sam3AnnotateWorkspace';

interface AlgorithmTrainingPanelProps {
  userName: string;
  // 训练图片
  imageList: TrainingImageList;
  isLoadingImages: boolean;
  fetchImages: () => Promise<void>;
  uploadImages: (files: FileList | File[], onProgress?: (loaded: number, total: number) => void, batchName?: string) => Promise<{ success: boolean; error?: string; data?: any }>;
  uploadAnnotations: (files: FileList | File[], folder: string, onProgress?: (loaded: number, total: number) => void) => Promise<{ success: boolean; error?: string; data?: any }>;
  deleteImages: (folders?: string[], filenames?: string[]) => Promise<any>;
  clearAllImages: () => Promise<any>;
  // 训练历史
  sessions: TrainingSession[];
  sessionTotal: number;
  sessionTotalPages: number;
  isLoadingSessions: boolean;
  fetchSessions: (page?: number, pageSize?: number, status?: string) => Promise<void>;
  sessionStats: { total: number; preparing: number; running: number; completed: number; failed: number; stopped: number };
  fetchSessionStats: () => Promise<void>;
  // 训练出的模型
  trainedModels: TrainedModel[];
  fetchTrainedModels: () => Promise<void>;
  activateModel: (id: number) => Promise<boolean | { refreshModels?: boolean }>;
  deactivateModel: (id: number) => Promise<boolean | { refreshModels?: boolean }>;
  removeModel: (id: number) => Promise<boolean>;
  downloadWeights: (sessionId: number, filename?: string) => void;
  // 训练参数
  epochs: number;
  setEpochs: (v: number) => void;
  batchSize: number;
  setBatchSize: (v: number) => void;
  model: 'OARS-net' | 'YOLO11-OBB' | 'YOLO11';
  setModel: (v: 'OARS-net' | 'YOLO11-OBB' | 'YOLO11') => void;
  // 训练状态
  isTraining: boolean;
  trainingProgress: TrainingProgress | null;
  lastTrainingResult: any;
  startTraining: (datasetSource?: TrainingStartDatasetSource) => Promise<any>;
  stopTraining: () => Promise<void>;
  subscribeToProgress: (outputDir: string) => void;
  unsubscribe: () => void;
  resetTraining: () => void;
  // 错误
  error: string | null;
  clearError: () => void;
  // 训练可视化
  visualizationImages: {
    train_batch: string[];
    val_result: string[];
    predict_result: string[];
  };
  fetchTrainingVisualizations: (sessionId: number) => Promise<void>;
  getVisualizationImageUrl: (sessionId: number, imageType: 'train_batch' | 'val_result' | 'predict_result', index?: number, ts?: number) => string;
  // 回调：当激活/取消激活训练模型时，通知父组件刷新模型管理列表
  onRefreshModels?: () => void;
}

type WorkspaceStage = 'data_annotate' | 'train_models';

function formatModelDisplayName(name?: string | null): string {
  if (!name) return 'OARS-net';
  return name.replace(/\bXNet\b/gi, 'OARS-net');
}

function safeFixed(val: unknown, digits: number, fallback = '--'): string {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(digits) : fallback;
}

function safePercent(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

// JSON / TXT 标注文本预览组件
const TextFilePreview: React.FC<{ url: string }> = ({ url }) => {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(url)
      .then(r => r.text())
      .then(text => { if (active) { setContent(text); setLoading(false); } })
      .catch(() => { if (active) { setContent('加载失败'); setLoading(false); } });
    return () => { active = false; };
  }, [url]);

  return (
    <div className="bg-[#1e1e1e] rounded-xl shadow-2xl w-[85vw] max-w-[900px] max-h-[82vh] flex flex-col overflow-hidden border border-white/10">
      <div className="flex items-center gap-2 px-4 py-2 bg-[#2d2d2d] border-b border-white/10 shrink-0">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-red-500" />
          <div className="w-3 h-3 rounded-full bg-yellow-500" />
          <div className="w-3 h-3 rounded-full bg-green-500" />
        </div>
        <span className="text-[11px] text-white/60 font-mono ml-2 truncate">{url.split('/').pop()}</span>
      </div>
      {loading ? (
        <div className="flex items-center justify-center flex-1 p-8">
          <Loader2 size={20} className="animate-spin text-white/40" />
        </div>
      ) : (
        <pre className="text-[11px] text-emerald-300 font-mono overflow-auto p-4 leading-relaxed whitespace-pre-wrap break-all flex-1">
          {content}
        </pre>
      )}
    </div>
  );
};

// 训练可视化图片组件
function batchPhoto(folder: string, image: TrainingBatch['images'][number]) {
  const name = image.subgroup ? image.subgroup + '/' + image.name : image.name;
  const src = '/api/training/image/' + [folder, image.subgroup, image.name]
    .filter(Boolean).map(part => encodeURIComponent(part!)).join('/');
  return { folder, name, src };
}

const TrainingPreviewImage: React.FC<{
  src: string;
  label: string;
  onOpen: (src: string) => void;
}> = ({ src, label, onOpen }) => {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');

  useEffect(() => {
    setStatus('loading');
  }, [src]);

  return (
    <div
      className="relative w-full h-full flex items-center justify-center cursor-pointer group"
      onClick={() => status === 'loaded' && onOpen(src)}
    >
      {status === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-50">
          <Loader2 size={18} className="animate-spin text-slate-300" />
          <span className="text-[11px] text-slate-400">加载 {label}...</span>
        </div>
      )}
      {status === 'error' && (
        <div className="flex flex-col items-center justify-center gap-1 text-center px-4">
          <Image size={20} className="text-slate-300" />
          <span className="text-[11px] text-slate-400">暂无 {label} 图像</span>
        </div>
      )}
      <img
        src={src}
        alt={label}
        onLoad={() => setStatus('loaded')}
        onError={() => setStatus('error')}
        className={`max-w-full max-h-full object-contain transition-opacity ${status === 'loaded' ? 'opacity-100' : 'opacity-0'}`}
      />
      {status === 'loaded' && (
        <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/55 text-white text-[10px] font-medium opacity-0 group-hover:opacity-100 transition-opacity">
          点击放大 · {label}
        </div>
      )}
    </div>
  );
};

const SESSION_STATUS_MAP: Record<string, { label: string; bg: string; color: string; dot: string }> = {
  preparing: { label: '准备中', bg: 'bg-slate-100 text-slate-600', color: 'text-slate-500', dot: 'bg-slate-400' },
  running:   { label: '训练中', bg: 'bg-blue-100 text-blue-700',  color: 'text-blue-600', dot: 'bg-blue-500 animate-pulse' },
  completed: { label: '已完成', bg: 'bg-emerald-100 text-emerald-700', color: 'text-emerald-600', dot: 'bg-emerald-500' },
  failed:    { label: '失败',   bg: 'bg-rose-100 text-rose-700',   color: 'text-rose-600', dot: 'bg-rose-500' },
  stopped:   { label: '已中断', bg: 'bg-amber-100 text-amber-700', color: 'text-amber-600', dot: 'bg-amber-500' }
};

const AlgorithmTrainingPanel: React.FC<AlgorithmTrainingPanelProps> = ({
  imageList,
  isLoadingImages,
  fetchImages,
  uploadImages,
  uploadAnnotations,
  deleteImages,
  clearAllImages,
  sessions,
  sessionTotal,
  sessionTotalPages,
  isLoadingSessions,
  fetchSessions,
  sessionStats,
  fetchSessionStats,
  trainedModels,
  fetchTrainedModels,
  activateModel,
  deactivateModel,
  removeModel,
  downloadWeights,
  epochs,
  setEpochs,
  batchSize,
  setBatchSize,
  model,
  setModel,
  isTraining,
  trainingProgress,
  lastTrainingResult,
  startTraining,
  stopTraining,
  resetTraining,
  error,
  clearError,
  visualizationImages,
  fetchTrainingVisualizations,
  getVisualizationImageUrl,
  onRefreshModels
}) => {
  // 两阶段工作区 Tab：默认进入「① 数据与自动标注」
  const [activeStage, setActiveStage] = useState<WorkspaceStage>('data_annotate');
  const [stageNotice, setStageNotice] = useState<string | null>(null);

  // 阶段一：左侧批次管理状态
  const fileInputRef = useRef<HTMLInputElement>(null);
  const annotationInputRef = useRef<HTMLInputElement>(null);
  const [selectedBatchFolder, setSelectedBatchFolder] = useState<string | null>(null);
  const [expandedBatches, setExpandedBatches] = useState<Set<string>>(new Set());
  const [isUploading, setIsUploading] = useState(false);
  const [newBatchName, setNewBatchName] = useState('');
  const [renamingBatch, setRenamingBatch] = useState<string | null>(null);
  const [renamingBatchValue, setRenamingBatchValue] = useState('');
  const [savingBatchRename, setSavingBatchRename] = useState(false);

  // 多批次合成数据集管理与训练数据源选择
  const [previewName,setPreviewName]=useState('');
  const [mergedDatasets, setMergedDatasets] = useState<MergedDatasetMeta[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [selectedDatasetSource, setSelectedDatasetSource] = useState<string>('all'); // 'all' 或 'merged:<name>'
  const [mergeModalOpen, setMergeModalOpen] = useState(false);
  const [mergeSelectedBatches, setMergeSelectedBatches] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('');
  const [mergeBoxFormat, setMergeBoxFormat] = useState<'obb' | 'hbb'>('obb');
  const [mergeOnlyAnnotated, setMergeOnlyAnnotated] = useState(true);
  const [mergeIncludeMosaic, setMergeIncludeMosaic] = useState(true);
  const [mergingDataset, setMergingDataset] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const closeMergeModal = useCallback(() => {
    if (!mergingDataset) setMergeModalOpen(false);
  }, [mergingDataset]);
  const mergeDialogRef = useDialogFocus<HTMLDivElement>(mergeModalOpen, closeMergeModal);

  // 原始数据批次合并（将多个原始批次合并为一个新原始批次，可直接进入自动标注）
  const [batchMergeOpen, setBatchMergeOpen] = useState(false);
  const [batchMergeSelected, setBatchMergeSelected] = useState<string[]>([]);
  const [batchMergeMode, setBatchMergeMode] = useState<'by_class' | 'flat'>('by_class');
  const [batchMergeTargetName, setBatchMergeTargetName] = useState('');
  const [batchMergeClassNames, setBatchMergeClassNames] = useState<Record<string, string>>({});
  const [batchMergeDeleteSources, setBatchMergeDeleteSources] = useState(false);
  const [mergingRawBatches, setMergingRawBatches] = useState(false);
  const [batchMergeError, setBatchMergeError] = useState<string | null>(null);
  const [publishedParts, setPublishedParts] = useState<CatalogPart[]>([]);
  const [loadingPublishedParts, setLoadingPublishedParts] = useState(false);

  const closeBatchMergeModal = useCallback(() => {
    if (!mergingRawBatches) setBatchMergeOpen(false);
  }, [mergingRawBatches]);
  const batchMergeDialogRef = useDialogFocus<HTMLDivElement>(batchMergeOpen, closeBatchMergeModal);

  const openBatchMergeModal = () => {
    const allBatches = imageList.batches || [];
    const allNames = allBatches.map(b => b.folder);
    setBatchMergeSelected(allNames);
    // 若批次此前已绑定单一已发布工件，自动回填其工件标签；否则留空让用户从工件库选择（不再用文件名当类别）
    const initialMap: Record<string, string> = {};
    for (const b of allBatches) {
      if (b.targetParts && b.targetParts.length === 1 && !b.missingTargets) {
        initialMap[b.folder] = b.targetParts[0].spec.label;
      } else {
        initialMap[b.folder] = '';
      }
    }
    setBatchMergeClassNames(initialMap);
    setBatchMergeTargetName('');
    setBatchMergeMode('by_class');
    setBatchMergeDeleteSources(false);
    setBatchMergeError(null);
    setBatchMergeOpen(true);
    setLoadingPublishedParts(true);
    requestCatalog<CatalogEntry[]>('')
      .then(items => setPublishedParts(items.filter((p): p is CatalogPart => p.kind === 'workpieces' && p.status === 'published')))
      .catch(() => setPublishedParts([]))
      .finally(() => setLoadingPublishedParts(false));
  };

  const missingWorkpieceBatches = useMemo(() => {
    if (batchMergeMode !== 'by_class') return [];
    const byFolder = new Map((imageList.batches || []).map(b => [b.folder, b]));
    return batchMergeSelected.filter(folder => {
      const b = byFolder.get(folder);
      const hasSubgroups = Array.isArray(b?.classGroups) && b!.classGroups!.length > 0;
      if (hasSubgroups) return false;
      return !String(batchMergeClassNames[folder] || '').trim();
    });
  }, [batchMergeMode, batchMergeSelected, batchMergeClassNames, imageList.batches]);

  const handleMergeRawBatches = async () => {
    if (batchMergeSelected.length < 2) {
      setBatchMergeError('请至少勾选 2 个原始批次进行合并');
      return;
    }
    if (batchMergeMode === 'by_class' && missingWorkpieceBatches.length > 0) {
      setBatchMergeError(`请先为以下批次选择工件库中的目标工件：${missingWorkpieceBatches.join('、')}`);
      return;
    }
    setMergingRawBatches(true);
    setBatchMergeError(null);
    try {
      const res = await fetch('/api/training/batches/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batches: batchMergeSelected,
          targetName: batchMergeTargetName.trim() || undefined,
          mode: batchMergeMode,
          classNames: batchMergeMode === 'by_class' ? batchMergeClassNames : undefined,
          deleteSources: batchMergeDeleteSources
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setBatchMergeError(json.error || '合并批次失败');
        return;
      }
      setBatchMergeOpen(false);
      await fetchImages();
      if (json.folder) {
        setSelectedBatchFolder(json.folder);
      }
      setStageNotice(json.message || '原始批次合并完成，已自动选中新批次');
    } catch {
      setBatchMergeError('合并批次失败，请检查后端服务');
    } finally {
      setMergingRawBatches(false);
    }
  };

  const fetchMergedDatasets = useCallback(async () => {
    setLoadingDatasets(true);
    try {
      const res = await fetch('/api/training/datasets');
      const json = await res.json();
      if (res.ok && json.success && Array.isArray(json.data)) {
        setMergedDatasets(json.data);
      }
    } catch {
      // 忽略瞬断
    } finally {
      setLoadingDatasets(false);
    }
  }, []);

  useEffect(() => {
    void fetchMergedDatasets();
  }, [fetchMergedDatasets]);

  const openMergeModal = () => {
    const annotatedBatches = (imageList.batches || [])
      .filter(b => b.totalAnnotations > 0)
      .map(b => b.folder);
    const allFolders = (imageList.batches || []).map(b => b.folder);
    setMergeSelectedBatches(annotatedBatches.length > 0 ? annotatedBatches : allFolders);
    setMergeName('');
    setMergeError(null);
    setMergeModalOpen(true);
  };

  const handleMergeDatasets = async () => {
    if (mergeSelectedBatches.length === 0) {
      setMergeError('请至少勾选 1 个原始数据批次');
      return;
    }
    setMergingDataset(true);
    setMergeError(null);
    try {
      const res = await fetch('/api/training/datasets/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: mergeName.trim() || undefined,
          batches: mergeSelectedBatches,
          boxFormat: mergeBoxFormat,
          onlyAnnotated: mergeOnlyAnnotated,
          includeMosaic: mergeIncludeMosaic
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setMergeError(json.error || '合成数据集失败');
        return;
      }
      await fetchMergedDatasets();
      setMergeModalOpen(false);
      if (json.data?.name) {
        setSelectedDatasetSource(`merged:${json.data.name}`);
        if (json.data.box_format === 'hbb') setModel('YOLO11');
        else if (model === 'YOLO11') setModel('OARS-net');
      }
      setStageNotice(json.message || '多批次数据集已合成，可在「步骤 2：模型训练与模型库」中选择该数据集开训');
    } catch {
      setMergeError('合成数据集失败，请检查后端服务');
    } finally {
      setMergingDataset(false);
    }
  };

  const handleDeleteMergedDataset = async (dsName: string) => {
    try {
      const res = await fetch(`/api/training/datasets/${encodeURIComponent(dsName)}`, { method: 'DELETE' });
      const json = await res.json();
      if (res.ok && json.success) {
        if (selectedDatasetSource === `merged:${dsName}`) {
          setSelectedDatasetSource('all');
        }
        await fetchMergedDatasets();
      }
    } catch {
      // ignore
    }
  };

  const [trainingParts,setTrainingParts] = useState<Choice[]>([]);
  const activeMergedDataset = useMemo(() => {
    if (!selectedDatasetSource.startsWith('merged:')) return null;
    const name = selectedDatasetSource.slice('merged:'.length);
    return mergedDatasets.find(d => d.name === name) || null;
  }, [selectedDatasetSource, mergedDatasets]);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [isUploadingAnn, setIsUploadingAnn] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  // 形态一：同批次追加类别子组状态
  const [addingClassForBatch, setAddingClassForBatch] = useState<string | null>(null);
  const [classUploadMsg, setClassUploadMsg] = useState<string | null>(null);


  // 阶段二：训练进度、历史会话可视化与模型管理状态
  const [activeRightTab, setActiveRightTab] = useState<'history' | 'models'>('history');
  const [sessionPage, setSessionPage] = useState(1);
  const [selectedHistorySession, setSelectedHistorySession] = useState<TrainingSession | null>(null);
  const [activeVisType, setActiveVisType] = useState<'train_batch' | 'val_result' | 'predict_result'>('train_batch');
  const [activeVisIndex, setActiveVisIndex] = useState(0);
  const [imageRefreshKey, setImageRefreshKey] = useState(0);
  const [modelDeleteConfirm, setModelDeleteConfirm] = useState<number | null>(null);

  // 训练历史：备注编辑、删除确认与长报错折叠
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editingNoteText, setEditingNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<number | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<number | null>(null);
  const [showCleanFailedConfirm, setShowCleanFailedConfirm] = useState(false);
  const [cleaningFailed, setCleaningFailed] = useState(false);
  const [expandedErrors, setExpandedErrors] = useState<Set<number>>(new Set());
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [registeringSessionId, setRegisteringSessionId] = useState<number | null>(null);

  // 已训练模型：备注行内编辑状态
  const [editingModelNoteId, setEditingModelNoteId] = useState<number | null>(null);
  const [editingModelNoteText, setEditingModelNoteText] = useState('');
  const [savingModelNote, setSavingModelNote] = useState(false);
  const [modelNotice, setModelNotice] = useState<string | null>(null);

  const registeredSessionIds = useMemo(
    () => new Set(trainedModels.map(m => m.training_session_id).filter((id): id is number => id != null)),
    [trainedModels]
  );

  // 预览弹窗（支持图片、JSON/TXT、可视化大图）
  const [previewImage, setPreviewImage] = useState<{
    src: string;
    folder: string;
    name: string;
    photos?: TrainingBatch['images'];
    visType?: 'train_batch' | 'val_result' | 'predict_result';
    index?: number;
    sessionId?: number;
  } | null>(null);

  // 外部权重加载弹窗
  const [showLoadModal, setShowLoadModal] = useState(false);
  const [loadFilePath, setLoadFilePath] = useState('');
  const [loadModelName, setLoadModelName] = useState('');
  const [loadNumClasses, setLoadNumClasses] = useState('');
  const [loadClasses, setLoadClasses] = useState('');
  const [isLoadingWeights, setIsLoadingWeights] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadSuccess, setLoadSuccess] = useState<string | null>(null);

  // 对话框焦点与 Esc 键盘管理
  const closeClearModal = useCallback(() => setShowClearConfirm(false), []);
  const closePreviewModal = useCallback(() => setPreviewImage(null), []);
  const closeLoadModal = useCallback(() => {
    setShowLoadModal(false);
    setLoadError(null);
    setLoadSuccess(null);
  }, []);

  const clearDialogRef = useDialogFocus<HTMLDivElement>(showClearConfirm, closeClearModal);
  const previewDialogRef = useDialogFocus<HTMLDivElement>(Boolean(previewImage), closePreviewModal);
  const loadDialogRef = useDialogFocus<HTMLDivElement>(showLoadModal, closeLoadModal);

  // 默认选中第一个批次
  useEffect(() => {
    const batches = imageList.batches || [];
    if (batches.length === 0) {
      setSelectedBatchFolder(null);
      return;
    }
    if (!selectedBatchFolder || !batches.some(b => b.folder === selectedBatchFolder)) {
      setSelectedBatchFolder(batches[0].folder);
    }
  }, [imageList.batches, selectedBatchFolder]);

  const selectedBatch = useMemo<TrainingBatch | null>(() => {
    if (!selectedBatchFolder) return null;
    return (imageList.batches || []).find(b => b.folder === selectedBatchFolder) || null;
  }, [imageList.batches, selectedBatchFolder]);

  // 当前用于可视化的会话 ID（优先当前运行/刚完成训练，否则为点击选中的历史会话）
  const activeVisSessionId: number | null = useMemo(() => {
    if (isTraining && lastTrainingResult?.session_id) {
      return lastTrainingResult.session_id;
    }
    if (selectedHistorySession?.id) {
      return selectedHistorySession.id;
    }
    if (lastTrainingResult?.session_id) {
      return lastTrainingResult.session_id;
    }
    return null;
  }, [isTraining, lastTrainingResult?.session_id, selectedHistorySession?.id]);

  // 训练进行中轮询可视化图像
  useEffect(() => {
    if (!lastTrainingResult?.session_id) return;
    if (trainingProgress?.status !== 'running' && trainingProgress?.status !== 'completed') return;

    fetchTrainingVisualizations(lastTrainingResult.session_id);
    if (trainingProgress?.status === 'running') {
      const timer = setInterval(() => {
        fetchTrainingVisualizations(lastTrainingResult.session_id);
        setImageRefreshKey(k => k + 1);
      }, 5000);
      return () => clearInterval(timer);
    }
  }, [lastTrainingResult?.session_id, trainingProgress?.status, fetchTrainingVisualizations]);

  // 点击历史会话加载可视化
  const handleSelectHistorySession = async (session: TrainingSession) => {
    setSelectedHistorySession(session);
    setActiveVisType('train_batch');
    setActiveVisIndex(0);
    setImageRefreshKey(Date.now());
    await fetchTrainingVisualizations(session.id);
  };

  // 若当前可视化标签无图而其他标签有图，自动切换至首个有图标签
  useEffect(() => {
    if (!activeVisSessionId) return;
    if ((visualizationImages[activeVisType]?.length ?? 0) > 0) return;
    const fallbackType = (['train_batch', 'val_result', 'predict_result'] as const).find(
      t => (visualizationImages[t]?.length ?? 0) > 0
    );
    if (fallbackType && fallbackType !== activeVisType) {
      setActiveVisType(fallbackType);
      setActiveVisIndex(0);
    }
  }, [activeVisSessionId, activeVisType, visualizationImages]);

  // 保存训练历史备注
  const handleSaveSessionNote = async (sessionId: number) => {
    setSavingNote(true);
    setHistoryNotice(null);
    try {
      const res = await fetch(`/api/training/sessions/${sessionId}/note`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: editingNoteText.trim() })
      });
      const json = await res.json();
      if (json.success) {
        setEditingNoteId(null);
        setHistoryNotice(`会话 #${sessionId} 备注已保存`);
        await fetchSessions(sessionPage);
        await fetchTrainedModels();
        if (selectedHistorySession?.id === sessionId) {
          setSelectedHistorySession(prev => (prev ? { ...prev, note: json.note } : prev));
        }
      } else {
        setHistoryNotice(json.error || '保存备注失败');
      }
    } catch {
      setHistoryNotice('保存备注失败，请检查后端服务');
    } finally {
      setSavingNote(false);
    }
  };

  // 删除单条训练历史
  const handleDeleteSession = async (sessionId: number) => {
    setDeletingSessionId(sessionId);
    setHistoryNotice(null);
    try {
      const res = await fetch(`/api/training/sessions/${sessionId}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        setConfirmDeleteSessionId(null);
        if (selectedHistorySession?.id === sessionId) {
          setSelectedHistorySession(null);
        }
        setHistoryNotice(json.message || `已删除训练记录 #${sessionId}`);
        const targetPage = sessions.length === 1 && sessionPage > 1 ? sessionPage - 1 : sessionPage;
        setSessionPage(targetPage);
        await fetchSessions(targetPage);
        await fetchSessionStats();
      } else {
        setHistoryNotice(json.error || '删除失败');
      }
    } catch {
      setHistoryNotice('删除失败，请检查后端服务');
    } finally {
      setDeletingSessionId(null);
    }
  };

  // 保存已训练模型备注（并同步回训练历史）
  const handleSaveModelNote = async (modelId: number) => {
    setSavingModelNote(true);
    setModelNotice(null);
    try {
      const res = await fetch(`/api/training/models/${modelId}/note`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: editingModelNoteText.trim() })
      });
      const json = await res.json();
      if (json.success) {
        setEditingModelNoteId(null);
        setModelNotice('模型备注已保存并同步至训练历史');
        await fetchTrainedModels();
        await fetchSessions(sessionPage);
      } else {
        setModelNotice(json.error || '保存模型备注失败');
      }
    } catch {
      setModelNotice('保存模型备注失败，请检查后端服务');
    } finally {
      setSavingModelNote(false);
    }
  };

  // 将已完成的历史训练会话加入/恢复至「已训练模型」列表
  const handleRegisterSessionModel = async (sessionId: number) => {
    setRegisteringSessionId(sessionId);
    setHistoryNotice(null);
    try {
      const res = await fetch(`/api/training/sessions/${sessionId}/register-model`, { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        setHistoryNotice(json.message || `会话 #${sessionId} 已加入已训练模型列表`);
        await fetchTrainedModels();
        onRefreshModels?.();
      } else {
        setHistoryNotice(json.error || '加入已训练模型失败');
      }
    } catch {
      setHistoryNotice('加入已训练模型失败，请检查后端服务');
    } finally {
      setRegisteringSessionId(null);
    }
  };

  // 一键清理所有失败与中断记录
  const handleCleanFailedSessions = async () => {
    setCleaningFailed(true);
    setHistoryNotice(null);
    try {
      const res = await fetch('/api/training/sessions?scope=failed_stopped', { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        setShowCleanFailedConfirm(false);
        if (selectedHistorySession && (selectedHistorySession.status === 'failed' || selectedHistorySession.status === 'stopped')) {
          setSelectedHistorySession(null);
        }
        setHistoryNotice(json.message || `已清理 ${json.deleted || 0} 条记录`);
        setSessionPage(1);
        await fetchSessions(1);
        await fetchSessionStats();
      } else {
        setHistoryNotice(json.error || '批量清理失败');
      }
    } catch {
      setHistoryNotice('批量清理失败，请检查后端服务');
    } finally {
      setCleaningFailed(false);
    }
  };

  // 上传图片（支持自定义新批次名称）
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsUploading(true);
    setUploadProgress({ loaded: 0, total: 1 });
    try {
      const result = await uploadImages(files, (loaded, total) => setUploadProgress({ loaded, total }), newBatchName);
      if (result.success && result.data?.folder) {
        setSelectedBatchFolder(result.data.folder);
        setAddingClassForBatch(result.data.folder);
        setNewBatchName('');
      }
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // 重命名已有数据批次
  const handleRenameBatch = async (oldFolder: string) => {
    const nextName = renamingBatchValue.trim();
    if (!nextName || nextName === oldFolder) {
      setRenamingBatch(null);
      return;
    }
    setSavingBatchRename(true);
    try {
      const res = await fetch(`/api/training/batches/${encodeURIComponent(oldFolder)}/rename`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName: nextName })
      });
      const json = await res.json();
      if (res.ok && json.success && json.folder) {
        setRenamingBatch(null);
        setClassUploadMsg(json.message || `批次已重命名为「${json.folder}」`);
        if (selectedBatchFolder === oldFolder) {
          setSelectedBatchFolder(json.folder);
        }
        await fetchImages();
      } else {
        setClassUploadMsg(json.error || '重命名批次失败');
      }
    } catch {
      setClassUploadMsg('重命名批次失败，请检查后端服务');
    } finally {
      setSavingBatchRename(false);
    }
  };

  // 上传手动 JSON 标注
  const handleAnnotationSelect = async (e: React.ChangeEvent<HTMLInputElement>, folder: string) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsUploadingAnn(folder);
    try {
      await uploadAnnotations(files, folder);
    } finally {
      setIsUploadingAnn(null);
      if (annotationInputRef.current) annotationInputRef.current.value = '';
    }
  };

  // 删除批次内单个类别子组
  const handleDeleteClassGroup = async (folder: string, subgroup: string) => {
    setClassUploadMsg(null);
    try {
      const res = await fetch(
        `/api/training/class/${encodeURIComponent(folder)}/${encodeURIComponent(subgroup)}`,
        { method: 'DELETE' }
      );
      const json = await res.json();
      if (json.success) {
        setClassUploadMsg(json.message || '已删除类别子组');
        await fetchImages();
      } else {
        setClassUploadMsg(json.error || '删除类别子组失败');
      }
    } catch {
      setClassUploadMsg('删除类别子组失败，请检查后端服务');
    }
  };

  const toggleExpandBatch = (folder: string) => {
    setExpandedBatches(prev => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  // 从 SAM3 工作区“送入模型训练”
  const handleProceedToTrain = (recommendedBoxFormat?: 'obb' | 'hbb', targets?: Choice[]) => {
    setTrainingParts((targets ?? []).map(({part})=>({part,images:[]})));
    if (targets?.length) setSelectedDatasetSource('all');
    setActiveStage('train_models');
    if (recommendedBoxFormat === 'hbb' && model !== 'YOLO11') {
      setModel('YOLO11');
      setStageNotice('已根据 SAM3 的 HBB 水平框标注自动切换为 YOLOv11 模型，可直接启动训练。');
    } else if (recommendedBoxFormat === 'obb' && model === 'YOLO11') {
      setModel('OARS-net');
      setStageNotice('已根据 SAM3 的 OBB 旋转框标注自动切换为 OARS-net 旋转框模型，可直接启动训练。');
    } else {
      setStageNotice('标注数据已就绪，请确认训练轮数与模型架构后启动训练。');
    }
  };

  // 加载外部权重
  const handleLoadWeights = async () => {
    if (!loadFilePath.trim()) {
      setLoadError('请输入权重文件路径');
      return;
    }
    setIsLoadingWeights(true);
    setLoadError(null);
    setLoadSuccess(null);
    try {
      const res = await fetch('/api/training/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: loadFilePath.trim(),
          modelName: loadModelName.trim() || undefined,
          numClasses: loadNumClasses ? parseInt(loadNumClasses, 10) : undefined,
          classNames: loadClasses.trim() ? loadClasses.split(',').map(s => s.trim()).filter(Boolean) : undefined
        })
      });
      const json = await res.json();
      if (json.success) {
        setLoadSuccess(json.message || '外部权重加载成功');
        await fetchTrainedModels();
        setTimeout(() => {
          closeLoadModal();
          setLoadFilePath('');
          setLoadModelName('');
          setLoadNumClasses('');
          setLoadClasses('');
        }, 900);
      } else {
        setLoadError(json.error || '加载失败');
      }
    } catch {
      setLoadError('加载失败，请检查后端服务');
    } finally {
      setIsLoadingWeights(false);
    }
  };

  // 全局统计
  const totalBatches = imageList.batches?.length || 0;
  const totalImages = imageList.total || 0;
  const totalAnnotations = useMemo(
    () => (imageList.batches || []).reduce((acc, b) => acc + (b.totalAnnotations || 0), 0),
    [imageList.batches]
  );

  const photoIndex = previewImage?.index ?? 0;
  const photoCount = previewImage?.photos?.length ?? 0;
  function turnPhoto(delta: number) {
    setPreviewImage(current => {
      if (!current?.photos) return current;
      const index = (current.index ?? 0) + delta;
      const image = current.photos[index];
      return image ? { ...current, ...batchPhoto(current.folder, image), index } : current;
    });
  }

  // 渲染大图弹窗内容
  const renderPreviewContent = () => {
    if (!previewImage) return null;
    const isText = /\.(json|txt)$/i.test(previewImage.name);
    if (isText) {
      return <TextFilePreview url={previewImage.src} />;
    }
    return (
      <img
        key={previewImage.src}
        src={previewImage.src}
        alt={previewImage.name}
        className="max-w-[90vw] max-h-[82vh] rounded-xl shadow-2xl object-contain"
        style={photoCount ? {maxHeight:'calc(100dvh - 152px)'} : undefined}
        onError={e => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
      />
    );
  };

  return (
    <div className="flex flex-col gap-3 min-w-0 w-full">
      {/* 顶部两阶段工作区切换栏 + 紧凑统计胶囊 */}
      <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* 两阶段 Tab */}
        <div role="tablist" aria-label="模型训练阶段" className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            role="tab"
            aria-selected={activeStage === 'data_annotate'}
            onClick={() => setActiveStage('data_annotate')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeStage === 'data_annotate'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-800'
            }`}
          >
            <span className={`w-4 h-4 rounded-full text-[10px] flex items-center justify-center font-extrabold ${
              activeStage === 'data_annotate' ? 'bg-indigo-600 text-white' : 'bg-slate-300 text-white'
            }`}>1</span>
            <Sparkles size={13} />
            数据与自动标注
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeStage === 'train_models'}
            onClick={() => setActiveStage('train_models')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              activeStage === 'train_models'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-800'
            }`}
          >
            <span className={`w-4 h-4 rounded-full text-[10px] flex items-center justify-center font-extrabold ${
              activeStage === 'train_models' ? 'bg-indigo-600 text-white' : 'bg-slate-300 text-white'
            }`}>2</span>
            <Cpu size={13} />
            模型训练与模型库
            {isTraining && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-blue-100 text-blue-700 animate-pulse">训练中</span>
            )}
          </button>
        </div>

        {/* 紧凑数据统计胶囊 */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 whitespace-nowrap">
            <Layers size={12} className="text-indigo-500" />
            批次 <strong className="text-slate-800">{totalBatches}</strong>
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 whitespace-nowrap">
            <Image size={12} className="text-sky-500" />
            图片 <strong className="text-slate-800">{totalImages}</strong>
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 whitespace-nowrap">
            <FileText size={12} className="text-emerald-500" />
            标注 <strong className="text-slate-800">{totalAnnotations}</strong>
          </span>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 whitespace-nowrap">
            <Brain size={12} className="text-violet-500" />
            已训模型 <strong className="text-slate-800">{trainedModels.length}</strong>
          </span>
        </div>
      </div>

      {/* 全局错误或阶段引导提示 */}
      {error && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle size={14} className="shrink-0" />
            <span className="break-words">{error}</span>
          </div>
          <button type="button" onClick={clearError} className="p-1 rounded hover:bg-rose-100 shrink-0" aria-label="关闭错误提示">
            <X size={13} />
          </button>
        </div>
      )}

      {stageNotice && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-800">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 size={14} className="text-indigo-600 shrink-0" />
            <span>{stageNotice}</span>
          </div>
          <button type="button" onClick={() => setStageNotice(null)} className="p-1 rounded hover:bg-indigo-100 shrink-0" aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      {/* ==================== 阶段一：数据与自动标注 ==================== */}
      {activeStage === 'data_annotate' && (
        <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] gap-3 items-start min-w-0">
          {/* 左栏：原始图像上传与批次管理 */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm flex flex-col min-w-0 overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60">
              <div className="flex items-center gap-1.5 min-w-0">
                <FolderOpen size={14} className="text-indigo-500 shrink-0" />
                <span className="text-xs font-bold text-slate-800 truncate">原始数据批次</span>
                <span className="text-[11px] bg-slate-200/70 text-slate-600 px-1.5 py-0.2 rounded-full font-semibold">
                  {totalBatches}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => { void fetchImages(); void fetchMergedDatasets(); }}
                  title="刷新批次列表"
                  className="p-1 rounded-md hover:bg-slate-200/60 text-slate-500 transition-colors"
                >
                  <RefreshCw size={12} className={isLoadingImages ? 'animate-spin' : ''} />
                </button>
                {totalBatches > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowClearConfirm(true)}
                    title="清空所有训练数据"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-rose-600 hover:bg-rose-50 transition-colors"
                  >
                    <Trash2 size={11} />
                    清空
                  </button>
                )}
              </div>
            </div>

            {/* 批次合并与数据集合成快捷操作条 */}
            <div className="px-3 py-2 border-b border-slate-100 bg-slate-50/30 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={openBatchMergeModal}
                disabled={totalBatches < 2}
                title="将多个原始批次合并为一个新原始批次（可直接继续 SAM3 / Agnes 标注）"
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-40 transition-colors"
              >
                <GitMerge size={12} />
                合并批次
              </button>
              <button
                type="button"
                onClick={openMergeModal}
                disabled={(imageList.batches || []).length === 0}
                title="将多个已标注的原始批次合成为统一训练数据集"
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-40 transition-colors"
              >
                <Layers size={12} />
                合成数据集
              </button>
            </div>

            {/* 上传图片入口（支持自定义新批次名称） */}
            <div className="p-3 border-b border-slate-100 space-y-2">
              <input
                type="text"
                value={newBatchName}
                onChange={e => setNewBatchName(e.target.value)}
                disabled={isUploading}
                maxLength={60}
                placeholder="新批次名称（可选，留空自动编号）"
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:bg-white"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/bmp,image/webp"
                multiple
                onChange={handleFileSelect}
                className="hidden"
              />
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2.5 px-3 rounded-xl border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/30 hover:bg-indigo-50/60 transition-colors flex flex-col items-center justify-center gap-1 text-center disabled:opacity-60"
              >
                {isUploading ? (
                  <>
                    <Loader2 size={16} className="animate-spin text-indigo-600" />
                    <span className="text-xs font-semibold text-indigo-700">
                      上传中 {uploadProgress ? Math.round((uploadProgress.loaded / Math.max(1, uploadProgress.total)) * 100) : 0}%
                    </span>
                  </>
                ) : (
                  <>
                    <Upload size={16} className="text-indigo-500" />
                    <span className="text-xs font-bold text-slate-700">上传原始图像（新建批次）</span>
                    <span className="text-[10px] text-slate-400">支持 JPG / PNG / BMP / WebP 多选上传</span>
                  </>
                )}
              </button>
            </div>

            {/* 批次卡片列表 */}
            <div className="p-2.5 space-y-2 max-h-[600px] overflow-y-auto">
              {classUploadMsg && (
                <div className="px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-700 flex items-center justify-between gap-1.5">
                  <span className="truncate">{classUploadMsg}</span>
                  <button type="button" onClick={() => setClassUploadMsg(null)} className="p-0.5 hover:bg-indigo-100 rounded shrink-0">
                    <X size={11} />
                  </button>
                </div>
              )}
              {isLoadingImages && totalBatches === 0 ? (
                <div className="py-10 flex items-center justify-center gap-1.5 text-xs text-slate-400">
                  <Loader2 size={15} className="animate-spin" />加载批次中...
                </div>
              ) : totalBatches === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  暂无训练数据批次，请先点击上方上传图片
                </div>
              ) : (
                (imageList.batches || []).map(batch => {
                  const isSelected = batch.folder === selectedBatchFolder;
                  const isExpanded = expandedBatches.has(batch.folder);
                  const rawCount = batch.rawImages ?? batch.totalImages;
                  const mosaicCount = batch.mosaicCount ?? 0;
                  const hasTxt = batch.annotations?.some(a => a.format === 'txt');
                  const hasJson = batch.annotations?.some(a => a.format === 'json' || !a.format);

                  return (
                    <div
                      key={batch.folder}
                      className={`rounded-xl border transition-all overflow-hidden ${
                        isSelected
                          ? 'border-indigo-400 bg-indigo-50/40 ring-2 ring-indigo-100'
                          : 'border-slate-200/80 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedBatchFolder(batch.folder)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedBatchFolder(batch.folder); } }}
                        className="p-2.5 cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {renamingBatch === batch.folder ? (
                                <div className="flex items-center gap-1 w-full" onClick={e => e.stopPropagation()}>
                                  <input
                                    type="text"
                                    autoFocus
                                    maxLength={60}
                                    value={renamingBatchValue}
                                    onChange={e => setRenamingBatchValue(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter') { e.preventDefault(); void handleRenameBatch(batch.folder); }
                                      if (e.key === 'Escape') { e.preventDefault(); setRenamingBatch(null); }
                                    }}
                                    disabled={savingBatchRename}
                                    className="flex-1 min-w-0 px-1.5 py-0.5 text-xs font-bold bg-white border border-indigo-300 rounded focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingBatchRename}
                                    onClick={() => void handleRenameBatch(batch.folder)}
                                    className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold shrink-0"
                                  >
                                    保存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRenamingBatch(null)}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold shrink-0"
                                  >
                                    取消
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs font-bold text-slate-800 truncate">{batch.folder}</span>
                              )}
                              {isSelected && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-indigo-600 text-white">
                                  当前选中
                                </span>
                              )}
                              {batch.sam3Running && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-blue-700 animate-pulse">
                                  SAM3 运行中
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-slate-500">
                              <span>原图 <strong className="text-slate-700">{rawCount}</strong></span>
                              {mosaicCount > 0 && <span>Mosaic <strong className="text-indigo-600">+{mosaicCount}</strong></span>}
                              <span>标注 <strong className={batch.totalAnnotations > 0 ? 'text-emerald-600' : 'text-amber-600'}>{batch.totalAnnotations}</strong></span>
                            </div>
                            <div className="mt-1 flex items-center gap-1 flex-wrap">
                              {batch.hasSam3Report && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                                  SAM3 · {(batch.sam3Summary?.boxFormat || 'obb').toUpperCase()}
                                </span>
                              )}
                              {hasTxt && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-slate-100 text-slate-600">.txt</span>
                              )}
                              {hasJson && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-mono bg-amber-50 text-amber-700">.json</span>
                              )}
                            </div>

                            {/* 形态一：多类别子组标签列表 */}
                            {batch.classGroups && batch.classGroups.length > 0 && (
                              <div className="mt-1.5 flex items-center gap-1 flex-wrap" onClick={e => e.stopPropagation()}>
                                {batch.classGroups.map(cg => (
                                  <span
                                    key={cg.subgroup}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-violet-50 text-violet-700 border border-violet-200/80"
                                  >
                                    <span>{cg.classId}: {cg.className} ({cg.totalImages}张)</span>
                                    <button
                                      type="button"
                                      title={`删除类别 ${cg.className}`}
                                      onClick={() => handleDeleteClassGroup(batch.folder, cg.subgroup)}
                                      className="hover:text-rose-600"
                                    >
                                      <X size={10} />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setRenamingBatch(batch.folder);
                                setRenamingBatchValue(batch.folder);
                              }}
                              title={`重命名批次 ${batch.folder}`}
                              className="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                deleteImages([batch.folder]);
                              }}
                              title={`删除批次 ${batch.folder}`}
                              className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 批次底部辅助操作：展开原图 / 添加类别图片 / 手动上传 JSON */}
                      <div className="px-2.5 py-1.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-1.5 text-[11px] flex-wrap">
                        <button
                          type="button"
                          onClick={() => toggleExpandBatch(batch.folder)}
                          className="text-slate-500 hover:text-indigo-600 font-medium inline-flex items-center gap-1"
                        >
                          <Eye size={11} />
                          {isExpanded ? '收起原图' : `原图 (${batch.totalImages})`}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBatchFolder(batch.folder);
                            setAddingClassForBatch(prev => prev === batch.folder ? null : batch.folder);
                          }}
                          className="text-indigo-600 hover:text-indigo-700 font-semibold inline-flex items-center gap-0.5"
                        >
                          <Plus size={11} />
                          添加类别
                        </button>

                        <label className="inline-flex items-center gap-1 text-slate-500 hover:text-indigo-600 font-medium cursor-pointer">
                          {isUploadingAnn === batch.folder ? (
                            <><Loader2 size={11} className="animate-spin" />上传中...</>
                          ) : (
                            <>
                              <FileJson size={11} />
                              JSON
                              <input
                                ref={annotationInputRef}
                                type="file"
                                accept=".json"
                                multiple
                                onChange={e => handleAnnotationSelect(e, batch.folder)}
                                className="hidden"
                              />
                            </>
                          )}
                        </label>
                      </div>

                      {addingClassForBatch === batch.folder ? (
                        <BatchTargets batch={batch} saved={async msg=>{
                          setClassUploadMsg(msg);
                          setAddingClassForBatch(prev=>prev===batch.folder ? null : prev);
                          await fetchImages();
                        }}/>
                      ) : !batch.classGroups?.length && (!!batch.targetParts?.length || batch.missingTargets) && (
                        <div className="px-2.5 pb-2 text-xs break-words text-indigo-700">
                          {batch.targetParts?.map(part=>part.name).join('、')}
                          {batch.missingTargets && <p role="alert">有类别已失效，请重新选择</p>}
                        </div>
                      )}

                      {/* 展开的图片缩略图 */}
                      {isExpanded && (
                        <div className="p-2 border-t border-slate-100 bg-white grid grid-cols-4 gap-1.5 max-h-40 overflow-y-auto">
                          {batch.images.slice(0, 24).map((img,index) => {
                            const photo = batchPhoto(batch.folder, img);
                            return (
                              <button
                                key={img.subgroup ? `${img.subgroup}/${img.name}` : img.name}
                                type="button"
                                onClick={() => setPreviewImage({ ...photo, photos:batch.images, index })}
                                className="aspect-square rounded-md overflow-hidden border border-slate-200 hover:border-indigo-400 bg-slate-100"
                                title={img.className ? `[${img.classId}:${img.className}] ${img.name}` : img.name}
                              >
                                <img
                                  src={photo.src}
                                  alt={img.name}
                                  className="w-full h-full object-cover"
                                  onError={e => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                                />
                              </button>
                            );
                          })}
                          {batch.images.length > 24 && (
                            <div className="col-span-4 text-center text-[10px] text-slate-400 pt-1">
                              放大后可翻阅全部 {batch.images.length} 张
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* 已合成的多批次数据集列表 */}
            {mergedDatasets.length > 0 && (
              <div className="p-2.5 border-t border-slate-100 bg-indigo-50/25 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-indigo-800 px-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Database size={12} className="text-indigo-600" />
                    已合成数据集 ({mergedDatasets.length})
                  </span>
                </div>
                <div className="space-y-1.5 max-h-[190px] overflow-y-auto pr-0.5">
                  {previewName && <DatasetPreview name={previewName} close={()=>setPreviewName('')}/>}
                  {mergedDatasets.map(ds => (
                    <div
                      key={ds.name}
                      className="rounded-lg border border-indigo-200/80 bg-white px-2.5 py-2 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <button type="button" className="text-xs font-bold text-indigo-700 truncate hover:underline" title={ds.name} onClick={()=>setPreviewName(ds.name)}>{ds.name}</button>
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0 uppercase">
                          {ds.box_format}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span>{ds.total_images} 图</span>
                        <span>·</span>
                        <span>{ds.total_boxes} 框</span>
                        <span>·</span>
                        <span>{ds.num_classes} 类 ({ds.class_names.slice(0, 3).join(', ')}{ds.class_names.length > 3 ? '…' : ''})</span>
                      </div>
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-[10px] text-slate-400 truncate" title={`来源：${ds.source_batches.join(', ')}`}>
                          来源：{ds.source_batches.join(' + ')}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button type="button" className="rounded bg-indigo-50 px-2 py-1 text-xs text-indigo-700 font-semibold" onClick={()=>setPreviewName(ds.name)}>详情</button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDatasetSource(`merged:${ds.name}`);
                              if (ds.box_format === 'hbb') setModel('YOLO11');
                              else if (model === 'YOLO11') setModel('OARS-net');
                              setActiveStage('train_models');
                              setStageNotice(`已选中合成数据集「${ds.name}」（${ds.total_images} 图 / ${ds.num_classes} 类），可直接启动训练`);
                            }}
                            className="px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold"
                          >
                            去训练
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteMergedDataset(ds.name)}
                            title={`删除合成数据集 ${ds.name}`}
                            className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 右栏：SAM3 自动分割与 IQR 复核工作区 */}
          <Sam3AnnotateWorkspace
            selectedBatch={selectedBatch}
            onDataChanged={fetchImages}
            onProceedToTrain={handleProceedToTrain}
          />
        </div>
      )}

      {/* ==================== 阶段二：模型训练与模型库 ==================== */}
      {activeStage === 'train_models' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,46%)_minmax(0,54%)] gap-3 items-start min-w-0">
          {/* 左栏：训练参数配置 + 实时/历史可视化进度 */}
          <div className="flex flex-col gap-3 min-w-0">
            {/* 训练参数卡片 */}
            <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={14} className="text-indigo-600" />
                  <h3 className="text-xs font-bold text-slate-800">训练参数与模型配置</h3>
                </div>
                <span className="text-[11px] text-slate-500">
                  就绪标注：<strong className={totalAnnotations > 0 ? 'text-emerald-600' : 'text-amber-600'}>{totalAnnotations}</strong> / {totalImages} 张
                </span>
              </div>

              <TrainingParts training disabled={isTraining} value={trainingParts} change={setTrainingParts} />
              {/* 训练数据来源选择（支持全部原始批次 / 指定多批次合成数据集） */}
              <div className="rounded-lg border border-indigo-200/70 bg-indigo-50/35 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold text-indigo-900 flex items-center gap-1">
                    <Database size={12} className="text-indigo-600" />
                    训练数据来源
                  </label>
                  <button
                    type="button"
                    onClick={openMergeModal}
                    disabled={isTraining || (imageList.batches || []).length === 0}
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:underline disabled:opacity-40"
                  >
                    + 新建多批次合成数据集
                  </button>
                </div>
                <select
                  value={selectedDatasetSource}
                  disabled={isTraining || loadingDatasets}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setSelectedDatasetSource(nextVal);
                    if (nextVal.startsWith('merged:')) {
                      const ds = mergedDatasets.find(d => d.name === nextVal.slice('merged:'.length));
                      if (ds) {
                        if (ds.box_format === 'hbb') setModel('YOLO11');
                        else if (model === 'YOLO11') setModel('OARS-net');
                      }
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-indigo-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200"
                >
                  <option value="all">
                    全部原始批次（默认 · {totalAnnotations} 标注 / {totalImages} 图）
                  </option>
                  {mergedDatasets.map(ds => (
                    <option key={ds.name} value={`merged:${ds.name}`}>
                      合成数据集：{ds.name}（{ds.total_images} 图 · {ds.total_boxes} 框 · {ds.box_format.toUpperCase()}）
                    </option>
                  ))}
                </select>
                {activeMergedDataset && (
                  <div className="text-[11px] text-slate-600 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-500">来源批次：</span>
                      {activeMergedDataset.source_batches.map(b => (
                        <span key={b} className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-[10px] font-semibold">
                          {b}
                        </span>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-slate-500">统一类别 ({activeMergedDataset.num_classes})：</span>
                      {activeMergedDataset.class_names.map((cls, idx) => (
                        <span key={cls} className="px-1.5 py-0.2 rounded bg-indigo-100/70 text-indigo-800 text-[10px] font-semibold">
                          {idx}: {cls} ({activeMergedDataset.class_counts?.[cls] ?? 0}框)
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 模型架构选择 */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">检测模型架构</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 'OARS-net', title: 'OARS-net (OBB)', desc: '旋转框 · 推荐' },
                    { id: 'YOLO11-OBB', title: 'YOLO11-OBB', desc: '旋转框 · 轻量' },
                    { id: 'YOLO11', title: 'YOLOv11', desc: '水平框 · HBB' }
                  ] as const).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isTraining}
                      onClick={() => setModel(opt.id)}
                      className={`px-2 py-2 rounded-lg border text-left transition-all ${
                        model === opt.id
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                          : 'bg-slate-50/70 border-slate-200 text-slate-600 hover:border-slate-300'
                      } disabled:opacity-60`}
                    >
                      <div className="text-xs font-bold truncate">{opt.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Epochs / Batch Size + 预设（保持 FIX-013 不重叠 3 列网格） */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">训练轮数 (Epochs)</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    disabled={isTraining}
                    value={epochs}
                    onChange={e => setEpochs(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">批次大小 (Batch Size)</label>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    disabled={isTraining}
                    value={batchSize}
                    onChange={e => setBatchSize(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-500 mb-1">快捷训练预设</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: '快速验证', e: 20, b: 8 },
                    { label: '标准训练', e: 50, b: 8 },
                    { label: '高精度', e: 120, b: 16 }
                  ].map(preset => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={isTraining}
                      onClick={() => { setEpochs(preset.e); setBatchSize(preset.b); }}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                        epochs === preset.e && batchSize === preset.b
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      } disabled:opacity-50`}
                    >
                      {preset.label} ({preset.e}轮)
                    </button>
                  ))}
                </div>
              </div>

              {/* 启动 / 停止训练按钮 */}
              <div className="pt-1 flex items-center gap-2">
                {isTraining ? (
                  <button
                    type="button"
                    onClick={stopTraining}
                    className="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                  >
                    <Square size={13} />
                    停止当前训练
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!trainingParts.length || (activeMergedDataset ? activeMergedDataset.total_images === 0 : totalAnnotations === 0)}
                    onClick={async () => {
                      setSelectedHistorySession(null);
                      const source: TrainingStartDatasetSource | undefined = activeMergedDataset
                        ? { type: 'merged', name: activeMergedDataset.name }
                        : { type: 'all' };
                      await startTraining({...source, workpieces:binding(trainingParts)});
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                  >
                    <Play size={13} />
                    开始训练 {model}{activeMergedDataset ? `（${activeMergedDataset.name}）` : ''}
                  </button>
                )}
                {totalAnnotations === 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveStage('data_annotate')}
                    className="px-3 py-2.5 rounded-xl text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 whitespace-nowrap inline-flex items-center gap-1"
                  >
                    去标注 <ArrowRight size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* 训练进度与可视化预览卡片（支持实时训练 & 历史会话点击回看） */}
            <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <TrendingUp size={14} className="text-indigo-600 shrink-0" />
                  <h3 className="text-xs font-bold text-slate-800 truncate">
                    {selectedHistorySession && !isTraining
                      ? `历史会话 #${selectedHistorySession.id}（${formatModelDisplayName(selectedHistorySession.model_type)}）可视化`
                      : '训练进度与实时可视化'}
                  </h3>
                </div>
                {selectedHistorySession && !isTraining && (
                  <button
                    type="button"
                    onClick={() => setSelectedHistorySession(null)}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline shrink-0"
                  >
                    返回当前
                  </button>
                )}
              </div>

              {/* 实时训练指标 */}
              {trainingProgress && (!selectedHistorySession || isTraining) && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'preparing', label: '准备数据集' },
                      { id: 'training', label: '模型训练' },
                      {
                        id: 'result',
                        label: trainingProgress.status === 'completed' ? '已完成'
                          : trainingProgress.status === 'failed' ? '失败'
                          : trainingProgress.status === 'stopped' ? '已中断' : '等待结果'
                      }
                    ].map(({ id, label }) => {
                      const terminal = trainingProgress.status !== 'running';
                      const active = terminal ? id === 'result' : trainingProgress.phase === id;
                      const done = (id === 'preparing' && trainingProgress.phase === 'training')
                        || (terminal && trainingProgress.status === 'completed');
                      return (
                        <div
                          key={id}
                          className={`rounded-lg px-2 py-1 text-center text-[11px] font-semibold border ${
                            active && (trainingProgress.status === 'failed' || trainingProgress.status === 'stopped')
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : done ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : active ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : 'bg-slate-50 text-slate-500 border-slate-200'
                          }`}
                        >
                          {label}
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                      <div className="text-[10px] text-slate-400 font-bold">EPOCH</div>
                      <div className="text-xs font-extrabold text-slate-700">
                        {trainingProgress.current_epoch ?? 0}/{trainingProgress.total_epochs ?? epochs}
                      </div>
                    </div>
                    <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                      <div className="text-[10px] text-slate-400 font-bold">LOSS</div>
                      <div className="text-xs font-extrabold text-slate-700">
                        {safeFixed(trainingProgress.current_loss, 4)}
                      </div>
                    </div>
                    <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                      <div className="text-[10px] text-slate-400 font-bold">mAP@0.5</div>
                      <div className="text-xs font-extrabold text-emerald-700">
                        {trainingProgress.val_map != null && Number.isFinite(Number(trainingProgress.val_map))
                          ? `${(Number(trainingProgress.val_map) * 100).toFixed(2)}%`
                          : '--'}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-slate-500 truncate">{trainingProgress.message || '训练进行中...'}</span>
                      <span className="font-bold text-indigo-600 shrink-0 ml-2">{safePercent(trainingProgress.progress_percent).toFixed(1)}%</span>
                    </div>
                    <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                      <div className="h-full bg-indigo-600 rounded-full transition-all duration-500" style={{ width: `${safePercent(trainingProgress.progress_percent)}%` }} />
                    </div>
                  </div>

                  {(trainingProgress.status === 'completed' || trainingProgress.status === 'failed' || trainingProgress.status === 'stopped') && (
                    <button
                      type="button"
                      onClick={resetTraining}
                      className="w-full py-1.5 text-xs font-semibold text-indigo-600 border border-indigo-200 rounded-lg hover:bg-indigo-50 inline-flex items-center justify-center gap-1"
                    >
                      <RefreshCw size={12} />重置进度，准备新一轮训练
                    </button>
                  )}
                </div>
              )}

              {/* 选中历史会话的指标条 */}
              {selectedHistorySession && !isTraining && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                    <div className="text-[10px] text-slate-400 font-bold">轮数 / 图像</div>
                    <div className="text-xs font-bold text-slate-700">
                      {selectedHistorySession.epochs} 轮 · {selectedHistorySession.total_images} 图
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                    <div className="text-[10px] text-slate-400 font-bold">LOSS</div>
                    <div className="text-xs font-bold text-slate-700">
                      {safeFixed(selectedHistorySession.current_loss, 4)}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg px-2 py-1.5 text-center border border-slate-100">
                    <div className="text-[10px] text-slate-400 font-bold">mAP@0.5</div>
                    <div className="text-xs font-bold text-emerald-700">
                      {selectedHistorySession.val_map != null && Number.isFinite(Number(selectedHistorySession.val_map))
                        ? `${(Number(selectedHistorySession.val_map) * 100).toFixed(2)}%`
                        : '--'}
                    </div>
                  </div>
                </div>
              )}

              {/* 可视化图集（训练批 / 验证结果 / 预测结果） */}
              {activeVisSessionId ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1">
                      {(['train_batch', 'val_result', 'predict_result'] as const).map(type => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => { setActiveVisType(type); setActiveVisIndex(0); }}
                          className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                            activeVisType === type
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          {type === 'train_batch' ? '训练批' : type === 'val_result' ? '验证结果' : '预测结果'}
                          {visualizationImages[type]?.length > 0 && (
                            <span className="ml-1 opacity-75">({visualizationImages[type].length})</span>
                          )}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        fetchTrainingVisualizations(activeVisSessionId);
                        setImageRefreshKey(Date.now());
                      }}
                      title="刷新可视化图片"
                      className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600"
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>

                  <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 h-[210px]">
                    {visualizationImages[activeVisType]?.length > 0 ? (
                      <>
                        <TrainingPreviewImage
                          key={`${activeVisSessionId}-${activeVisType}-${activeVisIndex}`}
                          src={getVisualizationImageUrl(activeVisSessionId, activeVisType, activeVisIndex, imageRefreshKey)}
                          label={`${activeVisType === 'train_batch' ? '训练批' : activeVisType === 'val_result' ? '验证结果' : '预测结果'} ${activeVisIndex + 1}/${visualizationImages[activeVisType].length}`}
                          onOpen={src => setPreviewImage({
                            src,
                            folder: 'training',
                            name: `会话 #${activeVisSessionId} · ${activeVisType === 'train_batch' ? '训练批' : activeVisType === 'val_result' ? '验证结果' : '预测结果'} ${activeVisIndex + 1}/${visualizationImages[activeVisType].length}`,
                            visType: activeVisType,
                            index: activeVisIndex,
                            sessionId: activeVisSessionId
                          })}
                        />
                        {visualizationImages[activeVisType].length > 1 && (
                          <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/60 rounded-full px-2.5 py-0.5 text-white text-[11px]">
                            <button
                              type="button"
                              onClick={() => setActiveVisIndex(i => Math.max(0, i - 1))}
                              disabled={activeVisIndex === 0}
                              className="disabled:opacity-30"
                            >‹</button>
                            <span className="font-mono">{activeVisIndex + 1}/{visualizationImages[activeVisType].length}</span>
                            <button
                              type="button"
                              onClick={() => setActiveVisIndex(i => Math.min(visualizationImages[activeVisType].length - 1, i + 1))}
                              disabled={activeVisIndex >= visualizationImages[activeVisType].length - 1}
                              className="disabled:opacity-30"
                            >›</button>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center h-full text-center px-4 text-xs text-slate-400 gap-1">
                        <Image size={20} className="text-slate-300" />
                        <span>该会话暂无此类可视化图像</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-10 px-4 text-center">
                  <p className="text-xs font-semibold text-slate-600">启动训练后将在此实时展示 Epoch 进度与可视化图</p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    也可以直接点击右侧「训练历史」中的已完成记录，回看历史训练批、验证与预测可视化结果。
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* 右栏：训练历史 + 已训练模型 */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm flex flex-col min-w-0 overflow-hidden">
            {/* 右栏顶部 Tab 与加载外部权重入口 */}
            <div className="px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                {([
                  { key: 'history', label: `训练历史 (${sessionTotal})`, icon: Clock },
                  { key: 'models', label: `已训练模型 (${trainedModels.length})`, icon: Brain }
                ] as const).map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveRightTab(tab.key)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors whitespace-nowrap ${
                      activeRightTab === tab.key
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <tab.icon size={12} />
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                {activeRightTab === 'history' && (sessionStats.failed + sessionStats.stopped > 0) && (
                  <button
                    type="button"
                    onClick={() => setShowCleanFailedConfirm(v => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors whitespace-nowrap"
                  >
                    <Trash2 size={11} />
                    清理失败/中断 ({sessionStats.failed + sessionStats.stopped})
                  </button>
                )}
                {activeRightTab === 'models' && (
                  <button
                    type="button"
                    onClick={() => setShowLoadModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition-colors whitespace-nowrap"
                  >
                    <Download size={12} />
                    加载外部权重
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (activeRightTab === 'history') {
                      fetchSessions(sessionPage);
                      fetchSessionStats();
                    } else {
                      fetchTrainedModels();
                    }
                  }}
                  title="刷新列表"
                  className="p-1.5 rounded-lg hover:bg-slate-200/60 text-slate-500 transition-colors"
                >
                  <RefreshCw size={12} className={isLoadingSessions ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {/* 训练历史列表 */}
            {activeRightTab === 'history' && (
              <div className="flex flex-col">
                <div className="flex items-center gap-3 px-4 py-2 border-b border-slate-100 bg-slate-50/40 text-[11px] flex-wrap">
                  {[
                    { label: '总计', value: sessionStats.total, color: 'text-slate-800' },
                    { label: '训练中', value: sessionStats.running, color: 'text-blue-600' },
                    { label: '完成', value: sessionStats.completed, color: 'text-emerald-600' },
                    { label: '失败', value: sessionStats.failed, color: 'text-rose-600' },
                    { label: '中断', value: sessionStats.stopped, color: 'text-amber-600' }
                  ].map(s => (
                    <span key={s.label} className="text-slate-500">
                      {s.label} <strong className={s.color}>{s.value}</strong>
                    </span>
                  ))}
                </div>

                {/* 一键清理失败/中断二次确认条 */}
                {showCleanFailedConfirm && (
                  <div className="px-4 py-2 border-b border-rose-200 bg-rose-50/80 flex items-center justify-between gap-2 text-xs">
                    <span className="text-rose-700 font-semibold">
                      确认批量删除全部 {sessionStats.failed + sessionStats.stopped} 条失败/中断记录？（已完成记录与已注册模型不受影响）
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowCleanFailedConfirm(false)}
                        className="px-2.5 py-1 rounded-md text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50"
                      >取消</button>
                      <button
                        type="button"
                        disabled={cleaningFailed}
                        onClick={handleCleanFailedSessions}
                        className="px-2.5 py-1 rounded-md text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                      >{cleaningFailed ? '清理中...' : '确认清理'}</button>
                    </div>
                  </div>
                )}

                {historyNotice && (
                  <div className="px-4 py-1.5 border-b border-indigo-100 bg-indigo-50/60 flex items-center justify-between gap-2 text-[11px] text-indigo-700">
                    <span>{historyNotice}</span>
                    <button type="button" onClick={() => setHistoryNotice(null)} className="p-0.5 hover:bg-indigo-100 rounded">
                      <X size={11} />
                    </button>
                  </div>
                )}

                <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                  {isLoadingSessions ? (
                    <div className="py-12 flex items-center justify-center gap-1.5 text-xs text-slate-400">
                      <Loader2 size={15} className="animate-spin" />加载训练历史...
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400">暂无训练历史记录</div>
                  ) : (
                    sessions.map(s => {
                      const statusInfo = SESSION_STATUS_MAP[s.status] || SESSION_STATUS_MAP.preparing;
                      const isPicked = selectedHistorySession?.id === s.id;
                      const isEditingNote = editingNoteId === s.id;
                      const isConfirmDelete = confirmDeleteSessionId === s.id;
                      const isRunningSession = s.status === 'running' || s.status === 'preparing';
                      const isErrExpanded = expandedErrors.has(s.id);
                      const isLongErr = Boolean(s.error_msg && s.error_msg.length > 100);
                      return (
                        <div
                          key={s.id}
                          onClick={() => handleSelectHistorySession(s)}
                          className={`px-4 py-3 cursor-pointer transition-colors ${
                            isPicked ? 'bg-indigo-50/60 border-l-2 border-l-indigo-600' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-800">#{s.id} · {formatModelDisplayName(s.model_type)}</span>
                                <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${statusInfo.bg}`}>
                                  {statusInfo.label}
                                </span>
                                {s.status === 'completed' && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-indigo-600 font-semibold">
                                    <Eye size={10} />查看可视化
                                  </span>
                                )}
                                {s.status === 'completed' && registeredSessionIds.has(s.id) && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                                    已在模型库
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 flex-wrap">
                                <span>{s.created_at || '--'}</span>
                                <span>·</span>
                                <span>{s.epochs} 轮</span>
                                <span>·</span>
                                <span>Batch {s.batch_size}</span>
                                <span>·</span>
                                <span>{s.total_images} 张图</span>
                                {s.num_classes > 0 && <><span>·</span><span>{s.num_classes} 类</span></>}
                                {s.operator && <><span>·</span><span>{s.operator}</span></>}
                              </div>

                              {/* 可检测类别标签（训练历史） */}
                              {Array.isArray(s.class_names) && s.class_names.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                  <span className="text-[10px] font-semibold text-slate-500 mr-0.5">可检测类别:</span>
                                  {s.class_names.slice(0, 8).map((cls, idx) => (
                                    <span
                                      key={`hist-${s.id}-cls-${idx}`}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50/80 border border-indigo-200/70 text-[10px] font-medium text-indigo-800"
                                    >
                                      <span className="font-mono text-indigo-400">{idx}:</span>
                                      <span>{cls}</span>
                                    </span>
                                  ))}
                                  {s.class_names.length > 8 && (
                                    <span className="text-[10px] text-slate-400">+{s.class_names.length - 8}</span>
                                  )}
                                </div>
                              )}

                              {/* 备注展示 / 行内编辑 */}
                              {isEditingNote ? (
                                <div
                                  className="mt-1.5 flex items-center gap-1.5"
                                  onClick={e => e.stopPropagation()}
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    maxLength={200}
                                    value={editingNoteText}
                                    onChange={e => setEditingNoteText(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter') handleSaveSessionNote(s.id);
                                      if (e.key === 'Escape') setEditingNoteId(null);
                                    }}
                                    placeholder="输入本次训练备注（如：SAM3 提示词+同源合成 72图）"
                                    className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-white border border-indigo-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingNote}
                                    onClick={() => handleSaveSessionNote(s.id)}
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded-md text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 shrink-0"
                                  >
                                    <Check size={11} />保存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 shrink-0"
                                  >取消</button>
                                </div>
                              ) : s.note ? (
                                <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 max-w-full">
                                  <StickyNote size={11} className="shrink-0 text-amber-600" />
                                  <span className="truncate">{s.note}</span>
                                </div>
                              ) : null}

                              {/* 报错信息（长堆栈默认折叠为 2 行，可展开查看） */}
                              {s.error_msg && (
                                <div className="mt-1" onClick={e => e.stopPropagation()}>
                                  <div className="text-[11px] text-rose-500 flex items-start gap-1 break-all">
                                    <AlertCircle size={11} className="shrink-0 mt-0.5" />
                                    <span className={isLongErr && !isErrExpanded ? 'line-clamp-2' : ''}>{s.error_msg}</span>
                                  </div>
                                  {isLongErr && (
                                    <button
                                      type="button"
                                      onClick={() => setExpandedErrors(prev => {
                                        const next = new Set(prev);
                                        if (next.has(s.id)) next.delete(s.id);
                                        else next.add(s.id);
                                        return next;
                                      })}
                                      className="text-[10px] font-semibold text-slate-500 hover:text-indigo-600 mt-0.5"
                                    >
                                      {isErrExpanded ? '收起报错堆栈' : '展开完整报错'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* 右侧指标与入库/备注/删除操作 */}
                            <div className="flex flex-col items-end gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                              <div className="flex items-center gap-1 flex-wrap justify-end">
                                {s.status === 'completed' && !registeredSessionIds.has(s.id) && (
                                  <button
                                    type="button"
                                    disabled={registeringSessionId === s.id}
                                    title="将该次训练的最佳权重加入「已训练模型」列表"
                                    onClick={() => handleRegisterSessionModel(s.id)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 disabled:opacity-50 transition-colors"
                                  >
                                    {registeringSessionId === s.id ? <Loader2 size={10} className="animate-spin" /> : <Brain size={10} />}
                                    加入模型库
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title={s.note ? '编辑备注' : '添加备注'}
                                  onClick={() => {
                                    setConfirmDeleteSessionId(null);
                                    setEditingNoteId(s.id);
                                    setEditingNoteText(s.note || '');
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
                                >
                                  <Pencil size={10} />
                                  {s.note ? '改备注' : '备注'}
                                </button>
                                {!isRunningSession && (
                                  <button
                                    type="button"
                                    title={`删除训练记录 #${s.id}`}
                                    onClick={() => {
                                      setEditingNoteId(null);
                                      setConfirmDeleteSessionId(isConfirmDelete ? null : s.id);
                                    }}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                  >
                                    <Trash2 size={10} />删除
                                  </button>
                                )}
                              </div>
                              {s.val_map != null && Number.isFinite(Number(s.val_map)) && (
                                <div className="text-xs font-bold text-emerald-600">mAP {(Number(s.val_map) * 100).toFixed(1)}%</div>
                              )}
                              {s.current_loss != null && Number.isFinite(Number(s.current_loss)) && (
                                <div className="text-[11px] text-slate-400">Loss {Number(s.current_loss).toFixed(3)}</div>
                              )}
                            </div>
                          </div>

                          {/* 单条删除确认条 */}
                          {isConfirmDelete && (
                            <div
                              className="mt-2 pt-2 border-t border-rose-100 flex items-center justify-between gap-2 text-[11px]"
                              onClick={e => e.stopPropagation()}
                            >
                              <span className="text-rose-600 font-semibold">确认删除训练记录 #{s.id}？（不影响已注册模型）</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteSessionId(null)}
                                  className="px-2 py-0.5 rounded text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50"
                                >取消</button>
                                <button
                                  type="button"
                                  disabled={deletingSessionId === s.id}
                                  onClick={() => handleDeleteSession(s.id)}
                                  className="px-2 py-0.5 rounded text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50"
                                >{deletingSessionId === s.id ? '删除中...' : '确认删除'}</button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* 分页 */}
                {sessionTotalPages > 1 && (
                  <div className="px-4 py-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                    <span>第 {sessionPage} / {sessionTotalPages} 页</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={sessionPage <= 1}
                        onClick={() => { const p = sessionPage - 1; setSessionPage(p); fetchSessions(p); }}
                        className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                      >
                        <ChevronLeft size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={sessionPage >= sessionTotalPages}
                        onClick={() => { const p = sessionPage + 1; setSessionPage(p); fetchSessions(p); }}
                        className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                      >
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 已训练模型库 */}
            {activeRightTab === 'models' && (
              <div className="flex flex-col">
                {modelNotice && (
                  <div className="px-4 py-1.5 border-b border-indigo-100 bg-indigo-50/60 flex items-center justify-between gap-2 text-[11px] text-indigo-700">
                    <span>{modelNotice}</span>
                    <button type="button" onClick={() => setModelNotice(null)} className="p-0.5 hover:bg-indigo-100 rounded">
                      <X size={11} />
                    </button>
                  </div>
                )}
                <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                  {trainedModels.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-400">
                      暂无已训练模型，完成训练或点击右上角「加载外部权重」注册模型
                    </div>
                  ) : (
                    trainedModels.map(m => {
                      const isEditingMNote = editingModelNoteId === m.id;
                      return (
                        <div key={m.id} className="px-4 py-3 hover:bg-slate-50/70 transition-colors">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-800 truncate">{formatModelDisplayName(m.model_name)}</span>
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">
                                  {formatModelDisplayName(m.model_type)}
                                </span>
                                {m.training_session_id != null && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-600">
                                    会话 #{m.training_session_id}
                                  </span>
                                )}
                                {m.is_active === 1 && (
                                  <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700">
                                    已激活
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                                <span>{m.num_classes || 0} 类别</span>
                                <span>·</span>
                                <span>输入 {m.input_size || 640}</span>
                                {m.weights_path && (
                                  <span className="font-mono truncate max-w-[200px]" title={m.weights_path}>
                                    · {m.weights_path.split(/[/\\]/).slice(-2).join('/')}
                                  </span>
                                )}
                              </div>

                              {/* 可检测类别标签（已训练模型） */}
                              {Array.isArray(m.class_names) && m.class_names.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                  <span className="text-[10px] font-semibold text-slate-500 mr-0.5">可检测类别 ({m.class_names.length}):</span>
                                  {m.class_names.slice(0, 8).map((cls, idx) => (
                                    <span
                                      key={`tm-${m.id}-cls-${idx}`}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200/80 text-[10px] font-semibold text-indigo-800"
                                    >
                                      <span className="font-mono text-indigo-400">{idx}:</span>
                                      <span>{cls}</span>
                                    </span>
                                  ))}
                                  {m.class_names.length > 8 && (
                                    <span className="text-[10px] text-slate-500">+{m.class_names.length - 8}</span>
                                  )}
                                </div>
                              )}

                              {/* 关联训练历史备注展示 / 行内编辑 */}
                              {isEditingMNote ? (
                                <div className="mt-1.5 flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    maxLength={200}
                                    value={editingModelNoteText}
                                    onChange={e => setEditingModelNoteText(e.target.value)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter') handleSaveModelNote(m.id);
                                      if (e.key === 'Escape') setEditingModelNoteId(null);
                                    }}
                                    placeholder="输入模型备注（与对应训练历史同步）"
                                    className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-white border border-indigo-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200"
                                  />
                                  <button
                                    type="button"
                                    disabled={savingModelNote}
                                    onClick={() => handleSaveModelNote(m.id)}
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded-md text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 shrink-0"
                                  >
                                    <Check size={11} />保存
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingModelNoteId(null)}
                                    className="px-2 py-1 rounded-md text-[11px] font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 shrink-0"
                                  >取消</button>
                                </div>
                              ) : m.note ? (
                                <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800 max-w-full">
                                  <StickyNote size={11} className="shrink-0 text-amber-600" />
                                  <span className="truncate">{m.note}</span>
                                </div>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                              <button
                                type="button"
                                title={m.note ? '编辑备注' : '添加备注'}
                                onClick={() => {
                                  setEditingModelNoteId(m.id);
                                  setEditingModelNoteText(m.note || '');
                                }}
                                className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-md"
                              >
                                <Pencil size={11} />{m.note ? '改备注' : '备注'}
                              </button>
                              {m.is_active !== 1 ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const result = await activateModel(m.id);
                                  if (result && typeof result === 'object' && result.refreshModels) {
                                    onRefreshModels?.();
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md"
                              >
                                <ToggleRight size={11} />激活
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const result = await deactivateModel(m.id);
                                  if (result && typeof result === 'object' && result.refreshModels) {
                                    onRefreshModels?.();
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 rounded-md"
                              >
                                <X size={11} />停用
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                if (m.weights_path) {
                                  const filename = m.weights_path.split(/[/\\]/).pop() || 'model.pt';
                                  downloadWeights(m.training_session_id || m.id, filename);
                                }
                              }}
                              className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md"
                            >
                              <Download size={11} />下载
                            </button>
                            <button
                              type="button"
                              onClick={() => setModelDeleteConfirm(m.id)}
                              className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-md"
                            >
                              <Trash2 size={11} />删除
                            </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {modelDeleteConfirm !== null && (
                  <div className="border-t border-rose-200 bg-rose-50/70 px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-rose-700">确认删除此模型记录？此操作不可恢复。</span>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setModelDeleteConfirm(null)}
                        className="px-2.5 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
                      >取消</button>
                      <button
                        type="button"
                        onClick={async () => { await removeModel(modelDeleteConfirm); setModelDeleteConfirm(null); }}
                        className="px-2.5 py-1 text-xs font-bold text-white bg-rose-600 rounded-md hover:bg-rose-700"
                      >确认删除</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== 清空全部训练数据确认弹窗 ==================== */}
      {showClearConfirm && createPortal(
        <div
          className="fixed inset-0 z-modal bg-black/40 flex items-center justify-center p-4"
          onClick={closeClearModal}
        >
          <div
            ref={clearDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="确认清空全部训练数据"
            onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 border border-slate-200"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={18} />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800">确认清空全部训练数据？</h3>
                <p className="text-xs text-slate-500 mt-1">
                  将删除当前全部 {totalBatches} 个批次（共 {totalImages} 张图片及关联的 SAM3/JSON 标注），此操作不可恢复。
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={closeClearModal}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
              >取消</button>
              <button
                type="button"
                onClick={async () => {
                  await clearAllImages();
                  closeClearModal();
                }}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >确认清空</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ==================== 图片/标注/训练可视化放大弹窗 ==================== */}
      {previewImage && createPortal(
        <div
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/80 p-4"
          onClick={closePreviewModal}
          onKeyDown={e => {
            if (photoCount && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
              e.preventDefault();
              turnPhoto(e.key === 'ArrowLeft' ? -1 : 1);
              return;
            }
            if (!previewImage.visType || !previewImage.sessionId) return;
            const vt = previewImage.visType;
            const list = visualizationImages[vt] || [];
            if (e.key === 'ArrowLeft') {
              const idx = Math.max(0, (previewImage.index || 0) - 1);
              setPreviewImage({
                ...previewImage,
                index: idx,
                src: getVisualizationImageUrl(previewImage.sessionId, vt, idx, imageRefreshKey),
                name: `会话 #${previewImage.sessionId} · ${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${idx + 1}/${list.length}`
              });
            }
            if (e.key === 'ArrowRight') {
              const idx = Math.min(Math.max(0, list.length - 1), (previewImage.index || 0) + 1);
              setPreviewImage({
                ...previewImage,
                index: idx,
                src: getVisualizationImageUrl(previewImage.sessionId, vt, idx, imageRefreshKey),
                name: `会话 #${previewImage.sessionId} · ${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${idx + 1}/${list.length}`
              });
            }
          }}
        >
          <div
            ref={previewDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={previewImage.name}
            onClick={e => e.stopPropagation()}
            className="relative flex flex-col items-center justify-center max-w-[92vw]"
          >
            <div className="mb-3 flex max-w-full items-center gap-3 bg-white/10 backdrop-blur-sm px-4 py-1.5 rounded-full text-white text-xs">
              <span className="truncate" title={previewImage.name}>{previewImage.name}</span>
              <button
                type="button"
                onClick={closePreviewModal}
                aria-label="关闭预览"
                className="p-1 rounded-full hover:bg-white/20"
              >
                <X size={15} />
              </button>
            </div>
            {renderPreviewContent()}
            {photoCount > 0 && (
              <div className="mt-3 flex items-center gap-3 text-white text-sm">
                <button type="button" aria-disabled={photoIndex === 0}
                  className="inline-flex items-center rounded-full py-2 px-3 bg-white/15 hover:bg-white/25 aria-disabled:opacity-40"
                  onClick={()=>turnPhoto(-1)}><ChevronLeft size={18}/>上一张</button>
                <span aria-live="polite" className="tabular-nums">{photoIndex+1} / {photoCount}</span>
                <button type="button" aria-disabled={photoIndex === photoCount-1}
                  className="inline-flex items-center rounded-full py-2 px-3 bg-white/15 hover:bg-white/25 aria-disabled:opacity-40"
                  onClick={()=>turnPhoto(1)}>下一张<ChevronRight size={18}/></button>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* ==================== 加载外部权重弹窗 ==================== */}
      {showLoadModal && createPortal(
        <div
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/40 p-4"
          onClick={closeLoadModal}
        >
          <div
            ref={loadDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="加载外部权重文件"
            onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-[420px] overflow-hidden border border-slate-200"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center">
                  <HardDrive size={15} className="text-indigo-600" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-sm">加载外部权重文件</h3>
                  <p className="text-[11px] text-slate-400">将本地 .pt / .pth / .onnx 注册为已训练模型</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeLoadModal}
                aria-label="关闭弹窗"
                className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  权重文件路径 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={loadFilePath}
                  onChange={e => setLoadFilePath(e.target.value)}
                  placeholder="例如：E:\models\my_model.pt"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">模型名称</label>
                <input
                  type="text"
                  value={loadModelName}
                  onChange={e => setLoadModelName(e.target.value)}
                  placeholder="留空则使用文件名"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">类别数量</label>
                  <input
                    type="number"
                    min={1}
                    value={loadNumClasses}
                    onChange={e => setLoadNumClasses(e.target.value)}
                    placeholder="自动检测"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">类别名称</label>
                  <input
                    type="text"
                    value={loadClasses}
                    onChange={e => setLoadClasses(e.target.value)}
                    placeholder="逗号分隔"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                </div>
              </div>

              {loadError && (
                <div className="flex items-center gap-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-600">
                  <AlertCircle size={13} className="shrink-0" />{loadError}
                </div>
              )}
              {loadSuccess && (
                <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700">
                  <CheckCircle2 size={13} className="shrink-0" />{loadSuccess}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50">
              <button
                type="button"
                onClick={closeLoadModal}
                className="px-4 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-100"
              >取消</button>
              <button
                type="button"
                onClick={handleLoadWeights}
                disabled={isLoadingWeights || !!loadSuccess}
                className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5"
              >
                {isLoadingWeights ? <><Loader2 size={13} className="animate-spin" />加载中...</> : <><Download size={13} />确认加载</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 原始批次文件合并弹窗（Portal + Esc 关闭） */}
      {batchMergeOpen && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeBatchMergeModal(); }}
        >
          <div
            ref={batchMergeDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="batch-merge-modal-title"
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <GitMerge size={16} className="text-emerald-600" />
                <h3 id="batch-merge-modal-title" className="text-sm font-bold text-slate-800">
                  合并原始批次文件
                </h3>
              </div>
              <button
                type="button"
                onClick={closeBatchMergeModal}
                disabled={mergingRawBatches}
                className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500"
                aria-label="关闭合并批次弹窗"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-slate-600 leading-relaxed">
                将多个原始批次的图片合并为<span className="font-semibold text-slate-800">一个新的原始批次</span>，合并后自动出现在「原始数据批次」中，可直接执行 SAM3 自动分割或 Agnes 多目标标注。
              </p>

              {batchMergeError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                  {batchMergeError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">合并方式</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBatchMergeMode('by_class')}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      batchMergeMode === 'by_class'
                        ? 'border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-200'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-800">按批次作为独立类别</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      每个源批次转为独立类别子组，适合简单场景多目标 SAM3 标注与同源合成
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchMergeMode('flat')}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      batchMergeMode === 'flat'
                        ? 'border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-200'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-800">平铺合并为单批次</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      所有原图直接合并到同一目录（自动防重名），适合同类或复杂场景统一标注
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">新批次名称（可选）</label>
                <input
                  type="text"
                  value={batchMergeTargetName}
                  onChange={e => setBatchMergeTargetName(e.target.value)}
                  maxLength={60}
                  placeholder="例如：multi_parts_batch（留空自动编号 image_fileN）"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-200"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    勾选要合并的原始批次（已选 {batchMergeSelected.length} / {(imageList.batches || []).length}）
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const all = (imageList.batches || []).map(b => b.folder);
                      setBatchMergeSelected(batchMergeSelected.length === all.length ? [] : all);
                    }}
                    className="text-[11px] font-semibold text-emerald-600 hover:underline"
                  >
                    {batchMergeSelected.length === (imageList.batches || []).length ? '取消全选' : '全选全部'}
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1.5 border border-slate-200 rounded-xl p-2 bg-slate-50/50">
                  {(imageList.batches || []).map(batch => {
                    const checked = batchMergeSelected.includes(batch.folder);
                    const hasSubgroups = Array.isArray(batch.classGroups) && batch.classGroups.length > 0;
                    return (
                      <div
                        key={batch.folder}
                        className={`px-2.5 py-2 rounded-lg border transition-colors ${
                          checked ? 'bg-emerald-50/70 border-emerald-300' : 'bg-white border-slate-200/80 hover:border-slate-300'
                        }`}
                      >
                        <label className="flex items-center justify-between gap-2 cursor-pointer">
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={e => {
                                if (e.target.checked) {
                                  setBatchMergeSelected(prev => [...prev, batch.folder]);
                                } else {
                                  setBatchMergeSelected(prev => prev.filter(f => f !== batch.folder));
                                }
                              }}
                              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-300"
                            />
                            <span className="text-xs font-bold text-slate-800 truncate">{batch.folder}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">
                            {batch.totalImages} 图 · {batch.totalAnnotations} 标
                          </span>
                        </label>
                        {checked && batchMergeMode === 'by_class' && !hasSubgroups && (
                          <div className="mt-1.5 pl-6 flex items-center gap-2">
                            <span className="text-[11px] text-slate-500 shrink-0">对应工件：</span>
                            <select
                              value={batchMergeClassNames[batch.folder] ?? ''}
                              onChange={e => setBatchMergeClassNames(prev => ({ ...prev, [batch.folder]: e.target.value }))}
                              disabled={loadingPublishedParts}
                              className="flex-1 px-2 py-1 text-[11px] bg-white border border-emerald-200 rounded-md focus:outline-none focus:ring-1 focus:ring-emerald-300"
                            >
                              <option value="">
                                {loadingPublishedParts
                                  ? '正在读取工件库...'
                                  : publishedParts.length === 0
                                    ? '工件库暂无已发布工件（请先在工件库发布）'
                                    : '请选择已发布工件（SAM3 将按其识别标签分割）'}
                              </option>
                              {publishedParts.map(p => (
                                <option key={p.id} value={p.spec.label}>
                                  {p.name} · {p.spec.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {checked && batchMergeMode === 'by_class' && hasSubgroups && (
                          <div className="mt-1 pl-6 text-[10px] text-emerald-700">
                            已含 {batch.classGroups!.length} 个类别子组，将自动保留原类别拆分
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={batchMergeDeleteSources}
                  onChange={e => setBatchMergeDeleteSources(e.target.checked)}
                  className="rounded border-slate-300 text-rose-600 focus:ring-rose-300"
                />
                <span>合并完成后删除原批次（默认关闭，保留原批次更安全）</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeBatchMergeModal}
                disabled={mergingRawBatches}
                className="px-4 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleMergeRawBatches()}
                disabled={mergingRawBatches || batchMergeSelected.length < 2 || missingWorkpieceBatches.length > 0}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5"
              >
                {mergingRawBatches ? <><Loader2 size={13} className="animate-spin" />合并中...</> : <><GitMerge size={13} />确认合并批次</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* 多批次数据集合成弹窗（Portal + Esc 关闭） */}
      {mergeModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeMergeModal(); }}
        >
          <div
            ref={mergeDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="merge-dataset-modal-title"
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
          >
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers size={16} className="text-indigo-600" />
                <h4 id="merge-dataset-modal-title" className="text-sm font-bold text-slate-800">
                  合成多批次训练数据集
                </h4>
              </div>
              <button
                type="button"
                onClick={closeMergeModal}
                disabled={mergingDataset}
                className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500"
                aria-label="关闭合成数据集弹窗"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <p className="text-xs text-slate-500 leading-relaxed">
                将多个不同原始批次的已标注数据合并为独立训练数据集：自动合并去重各类别、统一重映射 YOLO 标签中的 <code className="font-mono">class_id</code>，并支持 HBB ↔ OBB 框格式自动兼容转换。
              </p>

              {mergeError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-1.5">
                  <AlertCircle size={13} className="shrink-0" />
                  <span>{mergeError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">合成数据集名称（可选）</label>
                <input
                  type="text"
                  value={mergeName}
                  onChange={e => setMergeName(e.target.value)}
                  disabled={mergingDataset}
                  maxLength={60}
                  placeholder="例如：mixed_scene_v1（留空自动按时间命名）"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    选择来源批次（已选 {mergeSelectedBatches.length} / {(imageList.batches || []).length}）
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const all = (imageList.batches || []).map(b => b.folder);
                      setMergeSelectedBatches(mergeSelectedBatches.length === all.length ? [] : all);
                    }}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline"
                  >
                    {mergeSelectedBatches.length === (imageList.batches || []).length ? '取消全选' : '全选'}
                  </button>
                </div>
                <div className="space-y-1.5 max-h-[180px] overflow-y-auto border border-slate-200 rounded-xl p-2 bg-slate-50/50">
                  {(imageList.batches || []).map(b => {
                    const checked = mergeSelectedBatches.includes(b.folder);
                    return (
                      <label
                        key={b.folder}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors text-xs ${
                          checked ? 'bg-indigo-50/80 border-indigo-300' : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setMergeSelectedBatches(prev =>
                                prev.includes(b.folder) ? prev.filter(x => x !== b.folder) : [...prev, b.folder]
                              );
                            }}
                            className="rounded border-slate-300 text-indigo-600"
                          />
                          <span className="font-bold text-slate-800 truncate">{b.folder}</span>
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">
                          原图 {b.rawImages ?? b.totalImages} · 标注 <strong className={b.totalAnnotations > 0 ? 'text-emerald-600' : 'text-amber-600'}>{b.totalAnnotations}</strong>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">统一目标框格式</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMergeBoxFormat('obb')}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                      mergeBoxFormat === 'obb'
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    OBB 旋转框（适配 OARS-net / YOLO11-OBB）
                  </button>
                  <button
                    type="button"
                    onClick={() => setMergeBoxFormat('hbb')}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                      mergeBoxFormat === 'hbb'
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    HBB 水平框（适配 YOLOv11）
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mergeOnlyAnnotated}
                    onChange={e => setMergeOnlyAnnotated(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>仅合并已有标签的图像</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mergeIncludeMosaic}
                    onChange={e => setMergeIncludeMosaic(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>包含 Mosaic / 同源合成增强图</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closeMergeModal}
                disabled={mergingDataset}
                className="px-4 py-1.5 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleMergeDatasets()}
                disabled={mergingDataset || mergeSelectedBatches.length === 0}
                className="px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl inline-flex items-center gap-1.5"
              >
                {mergingDataset ? <><Loader2 size={13} className="animate-spin" />合成中...</> : <><Layers size={13} />确认合成数据集</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default AlgorithmTrainingPanel;
