import React, { useState, useRef, useEffect } from 'react';
import {
  Upload, Play, Square, Trash2, RefreshCw, Image, FileJson,
  Layers, Activity, CheckCircle2, XCircle, AlertCircle, Loader2,
  X, FolderOpen, TrendingUp, Clock, Target, HardDrive, Zap,
  ChevronLeft, ChevronRight, Star, ShieldCheck, Database,
  Brain, Eye, ToggleLeft, ToggleRight, Cpu, Settings, Save,
  RotateCcw, AlertTriangle, PlusCircle, SlidersHorizontal,
  FileCheck, CheckCircle, Trash, Check, Settings2, ZoomIn, Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  TrainingSession, TrainedModel, TrainingBatch,
  TrainingImageList, TrainingProgress
} from '../hooks/useTrainingLogic';
import { PLACEHOLDER_IMAGE } from '../assets/placeholders';

interface AlgorithmTrainingPanelProps {
  userName: string;
  // 训练图片
  imageList: TrainingImageList;
  isLoadingImages: boolean;
  fetchImages: () => Promise<void>;
  uploadImages: (files: FileList | File[], onProgress?: (loaded: number, total: number) => void) => Promise<{ success: boolean; error?: string; data?: any }>;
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
  model: 'XNet' | 'YOLO11-OBB' | 'YOLO11';
  setModel: (v: 'XNet' | 'YOLO11-OBB' | 'YOLO11') => void;
  // 训练状态
  isTraining: boolean;
  trainingProgress: TrainingProgress | null;
  lastTrainingResult: any;
  startTraining: () => Promise<any>;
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

// JSON 文件预览组件
const JsonPreview: React.FC<{ url: string }> = ({ url }) => {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(url)
      .then(r => r.text())
      .then(text => { setContent(text); setLoading(false); })
      .catch(() => { setContent('加载失败'); setLoading(false); });
  }, [url]);

  return (
    <motion.div
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0.8, opacity: 0 }}
      className="bg-[#1e1e1e] rounded-xl shadow-2xl w-[85vw] max-w-[900px] max-h-[85vh] flex flex-col overflow-hidden border border-white/10"
    >
      <div className="flex items-center gap-2 px-4 py-2 bg-[#2d2d2d] border-b border-white/10 shrink-0">
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-red-500" />
          <div className="w-3 h-3 rounded-full bg-yellow-500" />
          <div className="w-3 h-3 rounded-full bg-green-500" />
        </div>
        <span className="text-[10px] text-white/40 font-mono ml-2">{url.split('/').pop()}</span>
      </div>
      {loading ? (
        <div className="flex items-center justify-center flex-1 p-8">
          <Loader2 size={20} className="animate-spin text-white/40" />
        </div>
      ) : (
        <pre className="text-[11px] text-green-400 font-mono overflow-auto p-4 leading-relaxed whitespace-pre-wrap break-all flex-1">
          {content}
        </pre>
      )}
    </motion.div>
  );
};

const SESSION_STATUS_MAP: Record<string, { label: string; bg: string; color: string; dot: string }> = {
  preparing: { label: '准备中', bg: 'bg-slate-100 text-slate-600', color: 'text-slate-500', dot: 'bg-slate-400' },
  running:   { label: '训练中', bg: 'bg-blue-100 text-blue-700',  color: 'text-blue-600', dot: 'bg-blue-500 animate-pulse' },
  completed: { label: '已完成', bg: 'bg-emerald-100 text-emerald-700', color: 'text-emerald-600', dot: 'bg-emerald-500' },
  failed:    { label: '失败',   bg: 'bg-rose-100 text-rose-700',   color: 'text-rose-600', dot: 'bg-rose-500' },
  stopped:   { label: '已中断', bg: 'bg-amber-100 text-amber-700', color: 'text-amber-600', dot: 'bg-amber-500' }
};

function TrainingPreviewImage({ src, label, onOpen }: {
  src: string;
  label: string;
  onOpen: (src: string) => void;
}) {
  const [displaySrc, setDisplaySrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    const next = new window.Image();
    next.onload = () => {
      if (current) {
        setDisplaySrc(src);
        setFailed(false);
      }
    };
    next.onerror = () => { if (current) setFailed(true); };
    next.src = src;
    return () => { current = false; };
  }, [src]);

  return displaySrc ? (
    <button type="button" aria-label={`放大${label}`} className="block w-full h-full cursor-zoom-in"
      onClick={() => onOpen(displaySrc)}>
      <img src={displaySrc} alt={label} className="w-full h-full object-contain" />
      {failed && <span role="status" className="absolute top-1 right-1 px-2 rounded bg-slate-900 text-white text-xs">显示上次加载的图像</span>}
    </button>
  ) : (
    <div role="status" className="h-full flex items-center justify-center text-sm text-[var(--text-muted)]">
      {failed ? '训练图像暂不可用' : '正在加载训练图像…'}
    </div>
  );
}

const AlgorithmTrainingPanel: React.FC<AlgorithmTrainingPanelProps> = ({
  userName,
  imageList, isLoadingImages, fetchImages,
  uploadImages, uploadAnnotations, deleteImages, clearAllImages,
  sessions, sessionTotal, sessionTotalPages, isLoadingSessions,
  fetchSessions, sessionStats, fetchSessionStats,
  trainedModels, fetchTrainedModels, activateModel, deactivateModel, removeModel, downloadWeights,
  epochs, setEpochs, batchSize, setBatchSize, model, setModel,
  isTraining, trainingProgress, lastTrainingResult,
  startTraining, stopTraining, subscribeToProgress, unsubscribe, resetTraining,
  error, clearError,
  visualizationImages, fetchTrainingVisualizations, getVisualizationImageUrl,
  onRefreshModels
}) => {
  const [sessionPage, setSessionPage] = useState(1);
  const [isDraggingImages, setIsDraggingImages] = useState(false);
  const [activeRightTab, setActiveRightTab] = useState<'history' | 'models'>('history');
  const [modelDeleteConfirm, setModelDeleteConfirm] = useState<number | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [previewImage, setPreviewImage] = useState<{ src: string; folder: string; name: string; visType: string; index: number } | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [isUploadingImages, setIsUploadingImages] = useState(false);
  const [annotationLoading, setAnnotationLoading] = useState(false);
  const [annotationUploadProgress, setAnnotationUploadProgress] = useState(0);
  const [isUploadingAnnotation, setIsUploadingAnnotation] = useState(false);
  const [annotationTargetFolder, setAnnotationTargetFolder] = useState<string>('');
  // 加载外部权重
  const [showLoadModal, setShowLoadModal] = useState(false);
  const [loadFilePath, setLoadFilePath] = useState('');
  const [loadModelName, setLoadModelName] = useState('');
  const [loadNumClasses, setLoadNumClasses] = useState('');
  const [loadClasses, setLoadClasses] = useState('');
  const [isLoadingWeights, setIsLoadingWeights] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadSuccess, setLoadSuccess] = useState<string | null>(null);
  // 每个批次独立的文件选择 ref
  const annotationInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const loadWeightsInputRef = useRef<HTMLInputElement>(null);
  // 可视化图片刷新 key（用于打破浏览器缓存）
  const [imageRefreshKey, setImageRefreshKey] = useState(0);
  // 当前选中的可视化图片类型
  const [activeVisType, setActiveVisType] = useState<'train_batch' | 'val_result' | 'predict_result'>('train_batch');
  // 当前选中图片在数组中的索引
  const [activeVisIndex, setActiveVisIndex] = useState(0);

  const imageInputRef = useRef<HTMLInputElement>(null);

  // 训练后订阅 SSE 进度
  useEffect(() => {
    if (lastTrainingResult?.output_dir && trainingProgress?.status === 'running') {
      subscribeToProgress(lastTrainingResult.output_dir);
    }
    // 训练结束后刷新历史和统计
    if (trainingProgress?.status === 'completed' || trainingProgress?.status === 'failed') {
      fetchSessions();
      fetchSessionStats();
      fetchTrainedModels();
    }
  }, [lastTrainingResult?.output_dir, trainingProgress?.status]);

  // 训练过程中定时刷新可视化图片
  useEffect(() => {
    if (!lastTrainingResult?.session_id || trainingProgress?.status !== 'running') return;
    fetchTrainingVisualizations(lastTrainingResult.session_id);
    const interval = setInterval(() => {
      setImageRefreshKey(k => k + 1);
      fetchTrainingVisualizations(lastTrainingResult.session_id);
    }, 5000);
    return () => clearInterval(interval);
  }, [lastTrainingResult?.session_id, trainingProgress?.status]);

  // 计算图片与标注文件的名称匹配情况
  const computeAnnotationMatch = (images: { name: string }[], annotations: { name: string }[]) => {
    if (!images.length) return [];
    const imageBases = new Set(images.map(img => img.name.replace(/\.[^.]+$/, '')));
    return annotations.map(ann => {
      const base = ann.name.replace(/\.json$/i, '');
      return {
        ...ann,
        matched: imageBases.has(base)
      };
    });
  };

  // 拖放上传
  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDraggingImages(true); };
  const handleDragLeave = () => setIsDraggingImages(false);
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setIsDraggingImages(false);
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      setIsUploadingImages(true);
      setUploadTotal(files.length);
      setUploadProgress(0);
      const res = await uploadImages(files, (loaded, total) => setUploadProgress(Math.round((loaded / total) * 100)));
      setIsUploadingImages(false);
    }
  };
  const handleBatchUpload = async () => {
    const files = imageInputRef.current?.files;
    if (!files || files.length === 0) return;
    setIsUploadingImages(true);
    setUploadTotal(files.length);
    setUploadProgress(0);
    const res = await uploadImages(files, (loaded, total) => setUploadProgress(Math.round((loaded / total) * 100)));
    setIsUploadingImages(false);
    if (res.success) imageInputRef.current!.value = '';
  };
  const handleAnnotationUpload = async (folder: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setAnnotationLoading(true);
    setAnnotationUploadProgress(0);
    setAnnotationTargetFolder(folder);
    setIsUploadingAnnotation(true);
    const res = await uploadAnnotations(files, folder, (loaded, total) => setAnnotationUploadProgress(Math.round((loaded / total) * 100)));
    setAnnotationLoading(false);
    setIsUploadingAnnotation(false);
    if (res.success) {
      await fetchImages();
    }
    // 清理 input
    if (annotationInputRefs.current[folder]) {
      annotationInputRefs.current[folder]!.value = '';
    }
  };
  const handleDeleteBatch = async (folder: string) => {
    await deleteImages([folder]);
    await fetchImages();
  };

  const getOverallProgress = (p: TrainingProgress | null): number => {
    if (!p) return 0;
    if (p.phase === 'preparing') return Math.min(p.progress_percent * 0.05, 5);
    if (p.phase === 'training') return 5 + (p.progress_percent * 0.95);
    if (p.phase === 'completed') return 100;
    return 0;
  };

  const canTrain = imageList.total > 0 && !isTraining;
  const totalAnnotations = imageList.batches.reduce((s, b) => s + b.totalAnnotations, 0);

  const handleStartTraining = async () => {
    clearError();
    const res = await startTraining();
    if (!res.success) { /* 错误已在 hook 中设置 */ }
  };

  // 加载外部权重文件
  const handleLoadWeights = async () => {
    if (!loadFilePath.trim()) {
      setLoadError('请输入权重文件路径');
      return;
    }
    setLoadError(null);
    setLoadSuccess(null);
    setIsLoadingWeights(true);
    try {
      const classNames = loadClasses.trim() ? loadClasses.split(',').map(s => s.trim()).filter(Boolean) : [];
      const res = await fetch('/api/training/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weightsPath: loadFilePath.trim(),
          modelName: loadModelName.trim() || undefined,
          numClasses: loadNumClasses ? parseInt(loadNumClasses) : undefined,
          classNames: classNames.length > 0 ? classNames : undefined
        })
      });
      const json = await res.json();
      if (json.success) {
        setLoadSuccess('权重加载成功，已添加到已训练模型列表');
        await fetchTrainedModels();
        setTimeout(() => {
          setShowLoadModal(false);
          setLoadFilePath('');
          setLoadModelName('');
          setLoadNumClasses('');
          setLoadClasses('');
          setLoadSuccess(null);
        }, 1500);
      } else {
        setLoadError(json.error || '加载失败');
      }
    } catch {
      setLoadError('加载失败，请检查后端服务');
    } finally {
      setIsLoadingWeights(false);
    }
  };

  const renderPreview = () => {
    if (!previewImage) return null;
    if (previewImage.name.toLowerCase().endsWith('.json')) {
      return <JsonPreview url={`/api/training/annotation/${previewImage.folder}/${previewImage.name}`} />;
    }
    return (
      <motion.img
        initial={{ scale: 0.8 }}
        animate={{ scale: 1 }}
        exit={{ scale: 0.8 }}
        src={previewImage.src}
        alt={previewImage.name}
        className="max-w-[90vw] max-h-[85vh] object-contain rounded-xl shadow-2xl cursor-zoom-out"
        onClick={() => setPreviewImage(null)}
        onError={(e) => {
          (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE;
        }}
      />
    );
  };

  return (
    <div className="flex gap-4 h-[calc(100vh-200px)]">
      {/* ===== 左栏：数据管理 ===== */}
      <div className="flex flex-col gap-2.5 w-[40%] min-w-0 h-full overflow-hidden">
        {/* 统计卡片 */}
        <div className="grid grid-cols-4 gap-1.5 shrink-0">
          {[
            { label: '数据批次', value: imageList.batches.length, icon: FolderOpen, color: 'text-indigo-600 bg-indigo-50' },
            { label: '图片总数', value: imageList.total, icon: Image, color: 'text-blue-600 bg-blue-50' },
            { label: '标注文件', value: totalAnnotations, icon: FileJson, color: 'text-violet-600 bg-violet-50' },
            { label: '训练会话', value: sessionStats.total, icon: Brain, color: 'text-emerald-600 bg-emerald-50' }
          ].map((s, i) => (
            <div key={i} className="bg-white rounded-lg border border-slate-100 p-2 flex items-center gap-1.5 shadow-sm">
              <div className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${s.color}`}><s.icon size={13} /></div>
              <div><div className="text-[10px] text-slate-400 font-medium">{s.label}</div><div className="text-sm font-bold text-slate-800 leading-tight">{s.value}</div></div>
            </div>
          ))}
        </div>

        {/* 上传区域 */}
        <div className={`relative rounded-lg border-2 border-dashed transition-all shrink-0 ${isDraggingImages ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-slate-50 hover:border-slate-300'}`} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
          <input ref={imageInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleBatchUpload} />
          <div className="flex flex-col items-center justify-center py-3.5 px-3">
            <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center mb-1.5">
              <Upload size={14} className="text-indigo-500" />
            </div>
            {isUploadingImages ? (
              <>
                <p className="text-[11px] font-semibold text-slate-700 mb-0.5">正在上传图片...</p>
                <p className="text-[10px] text-slate-400 mb-1.5">{uploadProgress}%</p>
                <div className="w-32 h-1.5 bg-slate-200 rounded-full overflow-hidden mb-1.5">
                  <motion.div
                    className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${uploadProgress}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <p className="text-[10px] text-slate-400">{uploadTotal} 个文件</p>
              </>
            ) : (
              <>
                <p className="text-[11px] font-semibold text-slate-600 mb-0.5">拖放图片上传</p>
                <p className="text-[10px] text-slate-400 mb-1.5">JPG、PNG、BMP、WebP</p>
                <div className="flex gap-1.5">
                  <button onClick={() => imageInputRef.current?.click()} disabled={isLoadingImages} className="px-2.5 py-1 bg-indigo-600 text-white text-[10px] font-semibold rounded-md hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1">
                    <Upload size={9} />选择图片
                  </button>
                  <button onClick={fetchImages} disabled={isLoadingImages} className="px-2.5 py-1 bg-white border border-slate-200 text-slate-600 text-[10px] font-semibold rounded-md hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1">
                    <RefreshCw size={9} className={isLoadingImages ? 'animate-spin' : ''} />刷新
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 错误提示 */}
        <AnimatePresence>
          {error && (
            <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className="flex items-center gap-2 px-2.5 py-1.5 bg-red-50 border border-red-200 rounded-md text-[11px] text-red-600 shrink-0">
              <AlertCircle size={11} className="shrink-0" /><span className="flex-1">{error}</span>
              <button onClick={clearError} className="hover:text-red-800"><X size={10} /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 数据批次列表 */}
        <div className="flex-1 min-h-0 bg-white rounded-lg border border-slate-100 shadow-sm flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-100 shrink-0">
            <div className="flex items-center gap-1.5">
              <Layers size={12} className="text-slate-400" />
              <span className="text-[11px] font-semibold text-slate-700">数据批次</span>
              <span className="text-[10px] bg-slate-100 text-slate-500 px-1 py-0.5 rounded-full">{imageList.batches.length}</span>
            </div>
            {imageList.total > 0 && !isTraining && (
              <button onClick={() => setShowClearConfirm(true)} className="text-[10px] text-red-500 hover:text-red-700 flex items-center gap-0.5">
                <Trash2 size={9} />清空全部
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto">
          {isLoadingImages ? (
            <div className="flex items-center justify-center py-8"><Loader2 size={18} className="animate-spin text-slate-300" /></div>
          ) : imageList.batches.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center px-3">
              <div className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center mb-1.5"><Image size={16} className="text-slate-300" /></div>
              <p className="text-[11px] font-medium text-slate-500 mb-0.5">暂无训练数据</p>
              <p className="text-[10px] text-slate-400">上传图片和标注文件以开始训练</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {imageList.batches.map((batch) => {
                const complete = batch.totalImages === batch.totalAnnotations;
                const allFiles = [
                  ...batch.images.map(img => ({ type: 'image' as const, name: img.name, item: img })),
                  ...batch.annotations.map(ann => ({ type: 'annotation' as const, name: ann.name, item: ann }))
                ];
                return (
                  <div key={batch.folder} className="px-3 py-3 hover:bg-slate-50/60 transition-colors space-y-2.5">
                    {/* 批次头部信息 */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FolderOpen size={12} className="text-indigo-400 shrink-0" />
                        <span className="text-[12px] font-bold text-slate-700 truncate">{batch.folder}</span>
                        {complete ? (
                          <span className="flex items-center gap-0.5 text-[10px] text-green-600 font-bold bg-green-50 px-1 py-0.5 rounded-full shrink-0">
                            <CheckCircle2 size={7} />完整
                          </span>
                        ) : batch.totalAnnotations > 0 ? (
                          <span className="flex items-center gap-0.5 text-[10px] text-amber-600 font-bold bg-amber-50 px-1 py-0.5 rounded-full shrink-0">
                            <AlertCircle size={7} />不完整
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-slate-400">{batch.totalImages} 图 · {batch.totalAnnotations} 标</span>
                        {!isTraining && (
                          <button onClick={() => handleDeleteBatch(batch.folder)} className="p-0.5 text-slate-300 hover:text-red-500 transition-colors">
                            <Trash2 size={10} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* 上传标注 + 待标提示 */}
                    {!complete && !isTraining && (
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={el => { annotationInputRefs.current[batch.folder] = el; }}
                          type="file"
                          accept=".json"
                          multiple
                          className="hidden"
                          onChange={(e) => handleAnnotationUpload(batch.folder, e)}
                        />
                        {(annotationLoading && annotationTargetFolder === batch.folder) ? (
                          <div className="flex items-center gap-1.5">
                            <div className="w-20 h-1 bg-slate-200 rounded-full overflow-hidden">
                              <motion.div
                                className="h-full bg-indigo-400 rounded-full"
                                initial={{ width: 0 }}
                                animate={{ width: `${annotationUploadProgress}%` }}
                                transition={{ duration: 0.3 }}
                              />
                            </div>
                            <span className="text-[10px] text-indigo-500">{annotationUploadProgress}%</span>
                          </div>
                        ) : (
                          <button
                            onClick={() => annotationInputRefs.current[batch.folder]?.click()}
                            className="text-[10px] text-indigo-500 hover:text-indigo-700 font-medium flex items-center gap-0.5 border border-indigo-200 px-1.5 py-0.5 rounded-md hover:bg-indigo-50 transition-colors"
                          >
                            <Upload size={9} />上传标注 JSON
                          </button>
                        )}
                        {(!annotationLoading || annotationTargetFolder !== batch.folder) && (
                          <span className="text-[10px] text-slate-400">{batch.totalImages - batch.totalAnnotations} 张待标注</span>
                        )}
                      </div>
                    )}

                    {/* 图片 + 标注文件横向滚动列表 */}
                    <div className="flex gap-2 overflow-x-auto pb-0.5">
                      {allFiles.length === 0 ? (
                        <span className="text-[10px] text-slate-300 italic">暂无文件</span>
                      ) : (
                        allFiles.map((file, i) =>
                          file.type === 'image' ? (
                            <div key={`img-${i}`} className="relative group cursor-pointer rounded-lg overflow-hidden border border-slate-200 shrink-0"
                              onClick={() => setPreviewImage({ src: `/api/training/image/${batch.folder}/${file.name}`, folder: batch.folder, name: file.name, visType: '', index: 0 })}>
                              <img
                                src={`/api/training/image/${batch.folder}/${file.name}`}
                                alt={file.name}
                                className="w-20 h-20 object-cover"
                                onError={(e) => { (e.target as HTMLImageElement).src = PLACEHOLDER_IMAGE; }}
                              />
                              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                                <ZoomIn size={16} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                              </div>
                            </div>
                          ) : (
                            <div key={`ann-${i}`} className="relative group cursor-pointer rounded-lg overflow-hidden border border-violet-200 bg-violet-50 shrink-0 flex flex-col items-center justify-center w-20 h-20"
                              title={file.name}
                              onClick={() => setPreviewImage({ src: `/api/training/annotation/${batch.folder}/${file.name}`, folder: batch.folder, name: file.name, visType: '', index: 0 })}>
                              <FileJson size={18} className="text-violet-400" />
                              <span className="text-[10px] text-violet-500 text-center truncate w-full px-0.5 mt-0.5">{file.name.replace('.json', '')}</span>
                              <div className="absolute inset-0 bg-violet-500/0 group-hover:bg-violet-500/10 transition-colors" />
                            </div>
                          )
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

        {/* 清空确认 */}
        <AnimatePresence>
          {showClearConfirm && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 z-modal flex items-center justify-center bg-black/30" onClick={() => setShowClearConfirm(false)}>
              <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }}
                className="bg-white rounded-2xl shadow-xl p-6 w-72" onClick={e => e.stopPropagation()}>
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-9 h-9 rounded-full bg-red-100 flex items-center justify-center"><AlertCircle size={18} className="text-red-500" /></div>
                  <div><h3 className="font-bold text-slate-800 text-sm">确认清空所有数据？</h3><p className="text-[10px] text-slate-400">此操作不可恢复</p></div>
                </div>
                <div className="flex gap-2 justify-end mt-4">
                  <button onClick={() => setShowClearConfirm(false)} className="px-3 py-1.5 text-xs text-slate-500 border border-slate-200 rounded-lg hover:bg-slate-50">取消</button>
                  <button onClick={async () => { await clearAllImages(); setShowClearConfirm(false); }}
                    className="px-3 py-1.5 text-xs text-white bg-red-500 rounded-lg hover:bg-red-600 font-semibold">确认清空</button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ===== 中栏：训练控制与实时进度 ===== */}
      <div className="flex flex-col gap-2.5 w-[28%] min-w-0 h-full overflow-hidden">
        {/* 训练参数 */}
        <div className="bg-white rounded-lg border border-slate-100 shadow-sm p-3 shrink-0">
          <div className="flex items-center gap-1.5 mb-2.5">
            <Target size={13} className="text-indigo-500" />
            <h3 className="font-bold text-slate-800 text-[11px]">训练参数</h3>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Epoch 数量</label>
              <div className="flex items-center gap-1">
                <input type="number" value={epochs} onChange={e => setEpochs(Math.max(1, parseInt(e.target.value) || 1))}
                  min={1} max={1000} disabled={isTraining}
                  className="flex-1 px-2 py-1.5 text-[11px] border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 disabled:bg-slate-50 disabled:text-slate-400" />
                <span className="text-[10px] text-slate-400 w-6">轮</span>
              </div>
              <div className="flex gap-1 mt-1">
                {[10, 50, 100, 200].map(v => (
                  <button key={v} onClick={() => setEpochs(v)} disabled={isTraining}
                    className="px-1.5 py-0.5 text-[10px] rounded border transition-colors disabled:opacity-40"
                    style={{ background: epochs === v ? '#4f46e5' : 'transparent', color: epochs === v ? '#fff' : '#64748b', borderColor: epochs === v ? '#4f46e5' : '#e2e8f0' }}>{v}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Batch Size</label>
              <div className="flex items-center gap-1">
                <input type="number" value={batchSize} onChange={e => setBatchSize(Math.max(1, parseInt(e.target.value) || 1))}
                  min={1} max={128} disabled={isTraining}
                  className="flex-1 px-2 py-1.5 text-[11px] border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 disabled:bg-slate-50 disabled:text-slate-400" />
                <span className="text-[10px] text-slate-400 w-6">张/批</span>
              </div>
              <div className="flex gap-1 mt-1">
                {[4, 8, 16, 32].map(v => (
                  <button key={v} onClick={() => setBatchSize(v)} disabled={isTraining}
                    className="px-1.5 py-0.5 text-[10px] rounded border transition-colors disabled:opacity-40"
                    style={{ background: batchSize === v ? '#4f46e5' : 'transparent', color: batchSize === v ? '#fff' : '#64748b', borderColor: batchSize === v ? '#4f46e5' : '#e2e8f0' }}>{v}</button>
                ))}
              </div>
            </div>
            {/* 模型选择 */}
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">模型</label>
              <select
                value={model}
                onChange={e => setModel(e.target.value as 'XNet' | 'YOLO11-OBB' | 'YOLO11')}
                disabled={isTraining}
                className="w-full px-2 py-1.5 text-[11px] border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 disabled:bg-slate-50 disabled:text-slate-400 bg-white">
                <option value="XNet">XNet (OBB)</option>
                <option value="YOLO11-OBB">YOLOv11-OBB</option>
                <option value="YOLO11">YOLOv11 (HBB)</option>
              </select>
              {model === 'YOLO11' && (
                <p className="text-[10px] text-amber-500 mt-1 flex items-center gap-0.5">
                  <AlertCircle size={9} />HBB模型，仅支持矩形标注（2点）
                </p>
              )}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 mb-3">
            <div className="bg-slate-50 rounded-md px-2 py-1.5 text-center">
              <div className="text-[10px] text-slate-400">训练集</div>
              <div className="text-[11px] font-bold text-slate-700">约{Math.floor(imageList.total * 0.8)}张</div>
            </div>
            <div className="bg-slate-50 rounded-md px-2 py-1.5 text-center">
              <div className="text-[10px] text-slate-400">验证集</div>
              <div className="text-[11px] font-bold text-slate-700">约{Math.floor(imageList.total * 0.1)}张</div>
            </div>
            <div className="bg-slate-50 rounded-md px-2 py-1.5 text-center">
              <div className="text-[10px] text-slate-400">测试集</div>
              <div className="text-[11px] font-bold text-slate-700">约{Math.ceil(imageList.total * 0.1)}张</div>
            </div>
          </div>
          <button onClick={isTraining ? stopTraining : handleStartTraining} disabled={!canTrain && !isTraining}
            className={`w-full py-2.5 rounded-lg font-bold text-[11px] flex items-center justify-center gap-1.5 transition-all ${
              isTraining ? 'bg-red-500 hover:bg-red-600 text-white' :
              canTrain ? 'bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white' :
              'bg-slate-100 text-slate-400 cursor-not-allowed'}`}>
            {isTraining ? <><Square size={11} />停止训练</> : <><Play size={11} />开始训练</>}
          </button>
          {!canTrain && !isTraining && (
            <p className="text-[10px] text-center text-amber-500 mt-1 flex items-center justify-center gap-0.5">
              <AlertCircle size={9} />请先上传训练图片和标注文件
            </p>
          )}
        </div>

        {/* 实时进度 */}
        <div className="flex-1 min-h-0 bg-white rounded-lg border border-slate-100 shadow-sm flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-100">
            <div className="flex items-center gap-1.5">
              <Activity size={12} className={isTraining ? 'text-blue-500 animate-pulse' : 'text-slate-400'} />
              <span className="text-[11px] font-semibold text-slate-700">训练进度</span>
            </div>
            {isTraining && (
              <div className="flex items-center gap-0.5"><div className="w-1 h-1 rounded-full bg-blue-500 animate-pulse" /><span className="text-[10px] text-blue-500 font-semibold">实时同步</span></div>
            )}
          </div>

          {!trainingProgress ? (
            <div className="flex flex-col items-center justify-center flex-1 py-8 text-center px-3">
              <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-2"><Zap size={20} className="text-slate-300" /></div>
              <p className="text-[11px] font-semibold text-slate-500">等待开始训练</p>
              <p className="text-[10px] text-slate-400 mt-1">配置参数并点击"开始训练"</p>
            </div>
          ) : (
            <div className="flex flex-col flex-1 min-h-0 p-3 overflow-y-auto">
              {/* 总进度 */}
              <div className="mb-2.5">
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-[10px] font-semibold text-slate-600">总进度</span>
                  <span className="text-[11px] font-bold text-indigo-600">{getOverallProgress(trainingProgress).toFixed(1)}%</span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                  <motion.div className="h-full rounded-full"
                    style={{ background: trainingProgress.status === 'failed' ? 'linear-gradient(90deg,#ef4444,#f87171)' : 'linear-gradient(90deg,#4f46e5,#7c3aed)' }}
                    initial={{ width: 0 }} animate={{ width: `${getOverallProgress(trainingProgress)}%` }}
                    transition={{ duration: 0.8, ease: 'easeOut' }} />
                </div>
              </div>

              {/* 阶段 */}
              <div className="grid grid-cols-3 gap-1 mb-2.5">
                {[
                  { id: 'preparing', label: '数据准备' },
                  { id: 'training', label: '模型训练' },
                  { id: 'result', label: trainingProgress.status === 'completed' ? '已完成'
                    : trainingProgress.status === 'failed' ? '失败'
                    : trainingProgress.status === 'stopped' ? '已中断' : '等待结果' }
                ].map(({ id, label }) => {
                  const terminal = trainingProgress.status !== 'running';
                  const active = terminal ? id === 'result' : trainingProgress.phase === id;
                  const done = (id === 'preparing' && trainingProgress.phase === 'training')
                    || (terminal && trainingProgress.status === 'completed');
                  return (
                    <div key={id} aria-current={active ? 'step' : undefined}
                      className={`rounded-md px-1.5 py-1 text-center text-xs font-semibold border ${
                        active && (trainingProgress.status === 'failed' || trainingProgress.status === 'stopped')
                          ? 'ds-badge-warning'
                          : done ? 'ds-badge-success'
                          : active ? 'ds-badge-primary'
                          : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)]'
                      }`}>
                      {label}
                    </div>
                  );
                })}
              </div>

              {/* 指标 */}
              {(trainingProgress.phase === 'training' || trainingProgress.val_map != null || trainingProgress.current_loss != null) && (
                <div className="grid grid-cols-3 gap-1.5 mb-2.5">
                  <div className="bg-slate-50 rounded-md px-1.5 py-1.5 text-center">
                    <div className="text-[10px] text-slate-400 font-bold uppercase mb-0.5">Epoch</div>
                    <div className="text-[11px] font-black text-slate-700">{trainingProgress.current_epoch}<span className="text-[10px] font-normal text-slate-400">/{trainingProgress.total_epochs}</span></div>
                  </div>
                  <div className="bg-slate-50 rounded-md px-1.5 py-1.5 text-center">
                    <div className="text-[10px] text-slate-400 font-bold uppercase mb-0.5">Loss</div>
                    <div className="text-[11px] font-black text-slate-700">{trainingProgress.current_loss != null ? trainingProgress.current_loss.toFixed(4) : '--'}</div>
                  </div>
                  <div className="bg-slate-50 rounded-md px-1.5 py-1.5 text-center">
                    <div className="text-[10px] text-slate-400 font-bold uppercase mb-0.5">mAP@0.5</div>
                    <div className="text-[11px] font-black text-slate-700">{trainingProgress.val_map != null ? (trainingProgress.val_map * 100).toFixed(2) + '%' : '--'}</div>
                  </div>
                </div>
              )}

              {/* Epoch 条 */}
              {(trainingProgress.phase === 'training' || trainingProgress.status === 'completed' || trainingProgress.status === 'failed') && (
                <div className="mb-2.5">
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="text-[10px] text-slate-500">Epoch 进度</span>
                    <span className="text-[10px] font-semibold text-indigo-600">{trainingProgress.progress_percent.toFixed(1)}%</span>
                  </div>
                  <div className="w-full bg-[var(--border)] overflow-hidden rounded-full h-1.5">
                    <div className="h-full bg-indigo-400 rounded-full transition-all duration-500" style={{ width: `${trainingProgress.progress_percent}%` }} />
                  </div>
                </div>
              )}

              {/* 消息 */}
              <div className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-medium ${
                trainingProgress.status === 'completed' ? 'bg-emerald-50 text-emerald-700' :
                trainingProgress.status === 'failed' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-700'}`}>
                {trainingProgress.status === 'completed' ? <CheckCircle2 size={9} /> :
                 trainingProgress.status === 'failed' ? <XCircle size={9} /> :
                 <Loader2 size={9} className="animate-spin" />}
                {trainingProgress.message}
              </div>

              {/* 最佳权重 */}
              {trainingProgress.best_weights && (
                <div className="mt-1.5 flex items-start gap-0.5">
                  <TrendingUp size={8} className="text-green-500 mt-0.5 shrink-0" />
                  <div><div className="text-[10px] text-green-600 font-bold uppercase">最佳权重</div>
                    <div className="text-[10px] text-green-700 font-mono truncate max-w-[220px]">{trainingProgress.best_weights}</div>
                  </div>
                </div>
              )}

              {lastTrainingResult && (
                <div className="mt-1.5 flex items-center gap-0.5 text-[10px] text-slate-400">
                  <Clock size={8} />PID: {lastTrainingResult.pid} · {lastTrainingResult.stats?.total_images}张图
                </div>
              )}

              {/* 可视化图像区域 */}
              {(trainingProgress.status === 'running' || trainingProgress.status === 'completed') && (
                <div className="mt-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-1">
                      <Image size={10} className="text-indigo-400" />
                      <span className="text-[10px] font-bold text-slate-600">实时可视化</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {(['train_batch', 'val_result', 'predict_result'] as const).map(type => (
                        <button key={type}
                          onClick={() => { setActiveVisType(type); setActiveVisIndex(0); }}
                          className={`px-1 py-0.5 text-[10px] rounded transition-colors ${
                            activeVisType === type
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-400 hover:bg-slate-100'
                          }`}>
                          {type === 'train_batch' ? '训练批' : type === 'val_result' ? '验证结果' : '预测结果'}
                          {visualizationImages[type]?.length > 1 && (
                            <span className="ml-0.5 text-[10px] opacity-70">({visualizationImages[type].length})</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 单图展示 */}
                  <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                    style={{ height: '180px' }}>
                    {visualizationImages[activeVisType]?.length > 0 ? (
                      <>
                        <TrainingPreviewImage
                          key={`${lastTrainingResult.session_id}-${activeVisType}-${activeVisIndex}`}
                          src={getVisualizationImageUrl(lastTrainingResult.session_id, activeVisType, activeVisIndex, imageRefreshKey)}
                          label={`${activeVisType === 'train_batch' ? '训练批' : activeVisType === 'val_result' ? '验证结果' : '预测结果'} ${activeVisIndex + 1}/${visualizationImages[activeVisType].length}`}
                          onOpen={src => setPreviewImage({
                            src, folder: 'training',
                            name: `训练图像 ${activeVisIndex + 1}/${visualizationImages[activeVisType].length}`,
                            visType: activeVisType, index: activeVisIndex
                          })}
                        />
                        {/* 分页控制 */}
                        {visualizationImages[activeVisType].length > 1 && (
                          <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-black/50 rounded px-1.5 py-0.5">
                            <button
                              onClick={() => setActiveVisIndex(i => Math.max(0, i - 1))}
                              disabled={activeVisIndex === 0}
                              className="text-white hover:text-indigo-300 disabled:opacity-30 disabled:cursor-not-allowed text-[10px]">‹</button>
                            <span className="text-[10px] text-white min-w-[28px] text-center">{activeVisIndex + 1}/{visualizationImages[activeVisType].length}</span>
                            <button
                              onClick={() => setActiveVisIndex(i => Math.min(visualizationImages[activeVisType].length - 1, i + 1))}
                              disabled={activeVisIndex === visualizationImages[activeVisType].length - 1}
                              className="text-white hover:text-indigo-300 disabled:opacity-30 disabled:cursor-not-allowed text-[10px]">›</button>
                          </div>
                        )}
                        <div className="absolute bottom-1 right-1 flex gap-0.5">
                          <button
                            onClick={() => setImageRefreshKey(k => k + 1)}
                            className="p-0.5 bg-white/70 hover:bg-white rounded shadow text-slate-500 transition-colors"
                            title="刷新图片">
                            <RefreshCw size={8} />
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center h-full text-center">
                        <Loader2 size={16} className="animate-spin text-slate-300 mb-1" />
                        <span className="text-[10px] text-slate-400">正在生成{activeVisType === 'train_batch' ? '训练批' : activeVisType === 'val_result' ? '验证结果' : '预测结果'}图像...</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(trainingProgress.status === 'completed' || trainingProgress.status === 'failed') && (
                <button onClick={resetTraining}
                  className="mt-2 w-full py-1 text-[10px] font-semibold text-indigo-600 border border-indigo-200 rounded-md hover:bg-indigo-50 flex items-center justify-center gap-0.5">
                  <RefreshCw size={9} />新一轮训练
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ===== 右栏：训练历史 + 模型管理 ===== */}
      <div className="flex flex-col w-[32%] min-w-0 h-full overflow-hidden">
        {/* 右栏 Tab 切换 */}
        <div className="flex gap-1 bg-white rounded-lg border border-slate-100 shadow-sm p-0.5 mb-2.5 shrink-0">
          {[{ key: 'history', label: '训练历史', icon: Clock },
            { key: 'models', label: '已训练模型', icon: Brain }].map(tab => (
            <button key={tab.key} onClick={() => setActiveRightTab(tab.key as 'history' | 'models')}
              className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                activeRightTab === tab.key ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-50'}`}>
              <tab.icon size={11} />{tab.label}
            </button>
          ))}
        </div>

        {/* ===== 历史会话列表 ===== */}
        <AnimatePresence mode="wait">
          {activeRightTab === 'history' && (
            <motion.div initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
              className="flex-1 min-h-0 bg-white rounded-lg border border-slate-100 shadow-sm flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-1.5">
                  <Clock size={12} className="text-slate-400" />
                  <span className="text-[11px] font-semibold text-slate-700">训练记录</span>
                  <span className="text-[10px] bg-slate-100 text-slate-500 px-1 py-0.5 rounded-full">{sessionTotal}</span>
                </div>
                <button onClick={() => { fetchSessions(sessionPage); fetchSessionStats(); }}
                  className="p-0.5 rounded hover:bg-slate-50 transition-colors">
                  <RefreshCw size={10} className={isLoadingSessions ? 'animate-spin' : 'text-slate-400'} />
                </button>
              </div>

              {/* 统计栏 */}
              <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-slate-50 bg-slate-50/50 shrink-0 overflow-x-auto">
                {[
                  { label: '总计', value: sessionStats.total, color: 'text-slate-700' },
                  { label: '准备', value: sessionStats.preparing, color: 'text-slate-500' },
                  { label: '训练', value: sessionStats.running, color: 'text-blue-600' },
                  { label: '完成', value: sessionStats.completed, color: 'text-emerald-600' },
                  { label: '失败', value: sessionStats.failed, color: 'text-rose-600' },
                ].map(s => (
                  <div key={s.label} className="flex items-center gap-0.5 shrink-0">
                    <span className="text-[10px] text-slate-400">{s.label}</span>
                    <span className={`text-[10px] font-bold ${s.color}`}>{s.value}</span>
                  </div>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-50">
                {isLoadingSessions ? (
                  <div className="flex items-center justify-center py-8 gap-1.5"><Loader2 size={16} className="animate-spin text-slate-300" /><span className="text-[11px] text-slate-400">加载中...</span></div>
                ) : sessions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center mb-1.5"><Clock size={18} className="text-slate-300" /></div>
                    <p className="text-[11px] font-medium text-slate-500">暂无训练记录</p>
                    <p className="text-[10px] text-slate-400 mt-1">完成训练后将显示在这里</p>
                  </div>
                ) : (
                  sessions.map((s: TrainingSession) => {
                    const statusInfo = SESSION_STATUS_MAP[s.status] || SESSION_STATUS_MAP.preparing;
                    return (
                      <div key={s.id} className="px-3 py-2.5 hover:bg-slate-50/60 transition-colors">
                        <div className="flex items-start justify-between gap-1.5 mb-1">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1 mb-0.5">
                              <Brain size={10} className="text-indigo-400 shrink-0" />
                              <span className="text-[10px] font-bold text-slate-700 truncate">{s.model_type} 训练</span>
                              <span className={`px-1 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shrink-0 ${statusInfo.bg}`}>{statusInfo.label}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 flex-wrap">
                              <span>{s.created_at || '--'}</span>
                              <span>·</span>
                              <span>{s.epochs}轮</span>
                              <span>·</span>
                              <span>Batch{s.batch_size}</span>
                              <span>·</span>
                              <span>{s.total_images}张图</span>
                              {s.num_classes > 0 && <><span>·</span><span>{s.num_classes}类</span></>}
                              {s.operator && <><span>·</span><span>{s.operator}</span></>}
                            </div>
                            {s.error_msg && <p className="text-[10px] text-rose-500 mt-0.5 flex items-center gap-0.5"><AlertCircle size={8} />{s.error_msg}</p>}
                          </div>
                          <div className="text-right shrink-0">
                            {s.val_map != null && <div className="text-[10px] font-bold text-emerald-600">mAP: {(s.val_map * 100).toFixed(1)}%</div>}
                            {s.current_loss != null && <div className="text-[10px] text-slate-400">Loss: {s.current_loss.toFixed(3)}</div>}
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {s.completed_at ? s.completed_at : s.started_at ? `${s.started_at} 开始` : '—'}
                            </div>
                          </div>
                        </div>
                        {/* 进度条 */}
                        {s.status === 'running' || s.status === 'preparing' ? (
                          <div className="mt-1">
                            <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                              <span>Epoch {s.current_epoch}/{s.epochs}</span>
                              <span className="font-semibold text-indigo-600">{s.progress_percent.toFixed(1)}%</span>
                            </div>
                            <div className="w-full bg-[var(--border)] overflow-hidden rounded-full h-1.5">
                              <div className="h-full bg-indigo-400 rounded-full" style={{ width: `${s.progress_percent}%` }} />
                            </div>
                          </div>
                        ) : s.status === 'completed' ? (
                          <div className="flex items-center gap-3 mt-1 flex-wrap">
                            <div className="flex items-center gap-1 text-[10px] text-emerald-600">
                              <CheckCircle2 size={10} />完成
                            </div>
                            {s.best_weights && (
                              <span className="text-[10px] text-slate-400 truncate max-w-[100px] font-mono">{s.best_weights.split(/[/\\]/).pop()}</span>
                            )}
                            <button
                              onClick={() => downloadWeights(s.id, s.best_weights?.split(/[/\\]/).pop())}
                              className="flex items-center gap-0.5 px-2 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors"
                              title="下载权重文件"
                            >
                              <Download size={9} />下载权重
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>

              {/* 分页 */}
              {sessionTotalPages > 1 && (
                <div className="px-3 py-2 border-t border-slate-100 flex items-center justify-between shrink-0">
                  <span className="text-[10px] text-slate-400">第{sessionPage}/{sessionTotalPages}页，共{sessionTotal}条</span>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => { const p = sessionPage - 1; if (p >= 1) { setSessionPage(p); fetchSessions(p); } }}
                      disabled={sessionPage <= 1}
                      className="p-0.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed">
                      <ChevronLeft size={10} />
                    </button>
                    <span className="text-[10px] font-bold text-slate-600 px-1">{sessionPage}/{sessionTotalPages}</span>
                    <button onClick={() => { const p = sessionPage + 1; if (p <= sessionTotalPages) { setSessionPage(p); fetchSessions(p); } }}
                      disabled={sessionPage >= sessionTotalPages}
                      className="p-0.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed">
                      <ChevronRight size={10} />
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* ===== 已训练模型列表 ===== */}
        <AnimatePresence mode="wait">
          {activeRightTab === 'models' && (
            <motion.div initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
              className="flex-1 min-h-0 bg-white rounded-lg border border-slate-100 shadow-sm flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-1.5">
                  <Brain size={12} className="text-slate-400" />
                  <span className="text-[11px] font-semibold text-slate-700">已训练模型</span>
                  <span className="text-[10px] bg-slate-100 text-slate-500 px-1 py-0.5 rounded-full">{trainedModels.length}</span>
                </div>
                <div className="flex items-center gap-0.5">
                  <button onClick={() => setShowLoadModal(true)}
                    className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors">
                    <Download size={9} />加载权重
                  </button>
                  <button onClick={fetchTrainedModels}
                    className="p-0.5 rounded hover:bg-slate-50 transition-colors">
                    <RefreshCw size={10} className="text-slate-400" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-50">
                {trainedModels.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center mb-1.5"><Brain size={18} className="text-slate-300" /></div>
                    <p className="text-[11px] font-medium text-slate-500">暂无已训练模型</p>
                    <p className="text-[10px] text-slate-400 mt-1">训练完成后模型将显示在这里</p>
                  </div>
                ) : (
                  trainedModels.map((m: TrainedModel) => (
                    <div key={m.id} className="px-3 py-2.5 hover:bg-slate-50/60 transition-colors">
                      <div className="flex items-start justify-between gap-1.5 mb-1">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1 mb-0.5">
                            <Database size={10} className="text-violet-400 shrink-0" />
                            <span className="text-[10px] font-bold text-slate-700 truncate">{m.model_name}</span>
                            {m.is_active === 1 ? (
                              <span className="flex items-center gap-0.5 text-[10px] text-green-600 font-bold bg-green-50 px-1 py-0.5 rounded-full shrink-0">
                                <ShieldCheck size={7} />激活
                              </span>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5 text-[10px] text-slate-400 flex-wrap">
                            <span>{m.created_at ? new Date(m.created_at).toLocaleDateString('zh-CN') : '--'}</span>
                            <span>·</span>
                            <span>{m.num_classes}类</span>
                            <span>·</span>
                            <span>输入 {m.input_size}px</span>
                            <span>·</span>
                            <span>使用 {m.used_count} 次</span>
                          </div>
                          {/* 类别标签 */}
                          {m.class_names && m.class_names.length > 0 && (
                            <div className="flex flex-wrap gap-0.5 mt-0.5">
                              {(m.class_names as string[]).slice(0, 6).map((c, i) => (
                                <span key={i} className="px-0.5 py-0.5 bg-indigo-50 text-indigo-600 rounded text-[10px] font-medium">{c}</span>
                              ))}
                              {m.class_names.length > 6 && (
                                <span className="px-0.5 py-0.5 text-[10px] text-slate-400">+{m.class_names.length - 6}</span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col gap-0.5 shrink-0">
                          {m.is_active !== 1 && (
                            <button onClick={async () => {
                              const result = await activateModel(m.id);
                              if (result && typeof result === 'object' && result.refreshModels) {
                                onRefreshModels?.();
                              }
                            }}
                              className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors">
                              <ToggleRight size={9} />激活
                            </button>
                          )}
                          {m.is_active === 1 && (
                            <button
                              onClick={async () => {
                                const result = await deactivateModel(m.id);
                                if (result && typeof result === 'object' && result.refreshModels) {
                                  onRefreshModels?.();
                                }
                              }}
                              className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold text-amber-600 bg-amber-50 hover:bg-amber-100 rounded-md transition-colors"
                              title="取消激活"
                            >
                              <X size={9} />取消激活
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (m.weights_path) {
                                const filename = m.weights_path.split(/[/\\]/).pop() || 'model.pt';
                                downloadWeights(m.training_session_id || m.id, filename);
                              }
                            }}
                            className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-md transition-colors">
                            <Download size={8} />下载
                          </button>
                          <button onClick={() => setModelDeleteConfirm(m.id)}
                            className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors">
                            <Trash2 size={8} />删除
                          </button>
                        </div>
                      </div>
                      {/* 权重路径 */}
                      {m.weights_path && (
                        <div className="text-[10px] text-slate-400 font-mono truncate mt-0.5" title={m.weights_path}>
                          {m.weights_path.split(/[/\\]/).slice(-2).join('/')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* 删除确认 */}
              <AnimatePresence>
                {modelDeleteConfirm !== null && (
                  <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden border-t border-rose-100 bg-rose-50/50 px-3 py-2.5 shrink-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-rose-700">确认删除此模型？此操作不可恢复。</span>
                      <div className="flex gap-1.5 shrink-0">
                        <button onClick={() => setModelDeleteConfirm(null)} className="px-2 py-0.5 text-[10px] font-bold text-slate-500 border border-slate-200 rounded-md hover:bg-white">取消</button>
                        <button onClick={async () => { await removeModel(modelDeleteConfirm); setModelDeleteConfirm(null); }}
                          className="px-2 py-0.5 text-[10px] font-bold text-white bg-rose-500 rounded-md hover:bg-rose-600">确认</button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 图片放大预览弹窗 */}
      <AnimatePresence>
        {previewImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-modal flex items-center justify-center bg-black/80"
            onClick={() => setPreviewImage(null)}
            onKeyDown={(e) => {
              if (!previewImage.visType) return;
              const vt = previewImage.visType as 'train_batch' | 'val_result' | 'predict_result';
              if (e.key === 'ArrowLeft') setPreviewImage(prev => prev && prev.visType ? ({ ...prev, index: Math.max(0, prev.index - 1), src: getVisualizationImageUrl(lastTrainingResult.session_id, vt, Math.max(0, prev.index - 1), imageRefreshKey), name: `${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${Math.max(0, prev.index - 1) + 1}/${visualizationImages[vt]?.length || 0}` }) : prev);
              if (e.key === 'ArrowRight') setPreviewImage(prev => prev && prev.visType ? ({ ...prev, index: Math.min((visualizationImages[vt]?.length || 1) - 1, prev.index + 1), src: getVisualizationImageUrl(lastTrainingResult.session_id, vt, Math.min((visualizationImages[vt]?.length || 1) - 1, prev.index + 1), imageRefreshKey), name: `${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${Math.min((visualizationImages[vt]?.length || 1) - 1, prev.index + 1) + 1}/${visualizationImages[vt]?.length || 0}` }) : prev);
            }}
            tabIndex={0}
          >
            {/* 关闭按钮 */}
            <button
              className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors z-elevated"
              onClick={(e) => { e.stopPropagation(); setPreviewImage(null); }}
            >
              <X size={20} className="text-white" />
            </button>

            {/* 左箭头 */}
            {previewImage.visType && visualizationImages[previewImage.visType]?.length > 1 && (
              <button
                className="absolute left-4 top-1/2 -translate-y-1/2 p-3 bg-white/10 hover:bg-white/20 rounded-full transition-colors z-elevated disabled:opacity-30"
                disabled={previewImage.index === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  const vt = previewImage.visType as 'train_batch' | 'val_result' | 'predict_result';
                  const newIndex = Math.max(0, previewImage.index - 1);
                  setPreviewImage({ ...previewImage, index: newIndex, src: getVisualizationImageUrl(lastTrainingResult.session_id, vt, newIndex, imageRefreshKey), name: `${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${newIndex + 1}/${visualizationImages[vt].length}` });
                }}
              >
                <ChevronLeft size={24} className="text-white" />
              </button>
            )}

            {/* 右箭头 */}
            {previewImage.visType && visualizationImages[previewImage.visType]?.length > 1 && (
              <button
                className="absolute right-4 top-1/2 -translate-y-1/2 p-3 bg-white/10 hover:bg-white/20 rounded-full transition-colors z-elevated disabled:opacity-30"
                disabled={previewImage.index >= visualizationImages[previewImage.visType].length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  const vt = previewImage.visType as 'train_batch' | 'val_result' | 'predict_result';
                  const newIndex = Math.min(visualizationImages[vt].length - 1, previewImage.index + 1);
                  setPreviewImage({ ...previewImage, index: newIndex, src: getVisualizationImageUrl(lastTrainingResult.session_id, vt, newIndex, imageRefreshKey), name: `${vt === 'train_batch' ? '训练批' : vt === 'val_result' ? '验证结果' : '预测结果'} ${newIndex + 1}/${visualizationImages[vt].length}` });
                }}
              >
                <ChevronRight size={24} className="text-white" />
              </button>
            )}

            {/* 文件名 + 页码 */}
            <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-white/10 backdrop-blur-sm px-4 py-2 rounded-full">
              <span className="text-white text-xs font-medium">{previewImage.name}</span>
            </div>

            {/* 预览内容：JSON 显示代码，图片显示图片 */}
            {renderPreview()}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 加载外部权重弹窗 */}
      <AnimatePresence>
        {showLoadModal && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-modal flex items-center justify-center bg-black/30"
            onClick={() => { setShowLoadModal(false); setLoadError(null); setLoadSuccess(null); }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-2xl shadow-2xl w-[420px] overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              {/* 弹窗标题 */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-indigo-100 flex items-center justify-center">
                    <Download size={15} className="text-indigo-500" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800 text-sm">加载外部权重文件</h3>
                    <p className="text-[10px] text-slate-400">将本地 .pt/.pth/.onnx 文件注册为已训练模型</p>
                  </div>
                </div>
                <button onClick={() => { setShowLoadModal(false); setLoadError(null); setLoadSuccess(null); }}
                  className="p-1.5 hover:bg-slate-200 rounded-lg transition-colors text-slate-400 hover:text-slate-600">
                  <X size={15} />
                </button>
              </div>

              {/* 弹窗内容 */}
              <div className="p-5 space-y-4">
                {/* 权重文件路径 */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                    权重文件路径 <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={loadFilePath}
                    onChange={e => setLoadFilePath(e.target.value)}
                    placeholder="例如: E:\models\my_model.pt"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 placeholder-slate-300"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">支持 .pt、.pth、.onnx 等格式</p>
                </div>

                {/* 模型名称 */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">模型名称</label>
                  <input
                    type="text"
                    value={loadModelName}
                    onChange={e => setLoadModelName(e.target.value)}
                    placeholder="留空则使用文件名"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 placeholder-slate-300"
                  />
                </div>

                {/* 类别数量 */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">类别数量</label>
                  <input
                    type="number"
                    value={loadNumClasses}
                    onChange={e => setLoadNumClasses(e.target.value)}
                    placeholder="留空自动检测"
                    min={1}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 placeholder-slate-300"
                  />
                </div>

                {/* 类别名称 */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">类别名称</label>
                  <input
                    type="text"
                    value={loadClasses}
                    onChange={e => setLoadClasses(e.target.value)}
                    placeholder="用英文逗号分隔，例如: person,dog,car"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400 placeholder-slate-300"
                  />
                </div>

                {/* 错误提示 */}
                {loadError && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-600">
                    <AlertCircle size={13} className="shrink-0" />{loadError}
                  </div>
                )}

                {/* 成功提示 */}
                {loadSuccess && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-600">
                    <CheckCircle2 size={13} className="shrink-0" />{loadSuccess}
                  </div>
                )}
              </div>

              {/* 弹窗底部按钮 */}
              <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-100 bg-slate-50">
                <button onClick={() => { setShowLoadModal(false); setLoadError(null); setLoadSuccess(null); }}
                  className="px-4 py-2 text-xs font-semibold text-slate-500 border border-slate-200 rounded-xl hover:bg-slate-100 transition-colors">
                  取消
                </button>
                <button
                  onClick={handleLoadWeights}
                  disabled={isLoadingWeights || !!loadSuccess}
                  className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl flex items-center gap-1.5 transition-colors">
                  {isLoadingWeights ? (
                    <><Loader2 size={13} className="animate-spin" />加载中...</>
                  ) : (
                    <><Download size={13} />确认加载</>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AlgorithmTrainingPanel;
