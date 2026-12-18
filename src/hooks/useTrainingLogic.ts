import { useState, useEffect, useCallback, useRef } from 'react';

const API_BASE = '/api';

export interface TrainingSession {
  id: number;
  model_type: string;
  epochs: number;
  batch_size: number;
  image_size: number;
  total_images: number;
  total_annotations: number;
  num_classes: number;
  class_names: string[];
  train_count: number;
  val_count: number;
  test_count: number;
  status: 'preparing' | 'running' | 'completed' | 'failed' | 'stopped';
  current_epoch: number;
  progress_percent: number;
  current_loss: number | null;
  val_map: number | null;
  best_weights: string;
  dataset_yaml: string;
  output_dir: string;
  error_msg: string;
  note?: string;
  operator: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface TrainedModel {
  id: number;
  training_session_id: number | null;
  model_name: string;
  model_type: string;
  weights_path: string;
  registered_model_id: number | null;
  num_classes: number;
  class_names: string[];
  input_size: number;
  used_count: number;
  last_used_at: string | null;
  is_active: number;
  is_deleted: number;
  note?: string;
  created_at: string;
}

export interface TrainingProgress {
  phase: 'preparing' | 'training' | 'completed' | 'failed';
  current_epoch: number;
  total_epochs: number;
  progress_percent: number;
  current_loss: number | null;
  val_map: number | null;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  message: string;
  best_weights?: string;
  images?: {
    train_batch?: string[] | null;
    val_result?: string[] | null;
    predict_result?: string[] | null;
  };
}

export interface Sam3AutoConfig {
  className: string;
  classId: number;
  boxFormat: 'obb' | 'hbb';
  promptType: 'text' | 'point';
  promptMode: 'center' | 'cross5';
  textPrompts: string;
  textConf: number;
  minArea: number;
  maxArea: number;
  iqrMultiplier: number;
  enableMosaic: boolean;
  augmentMode: 'copy_paste' | 'grid4';
  mosaicCount: number;
  kMin: number;
  kMax: number;
  scaleMin: number;
  scaleMax: number;
  rotationDeg: number;
  exportPngAssets: boolean;
}

export interface Sam3LivePreviewItem {
  filename: string;
  rel_path?: string;
  class_id?: number;
  class_name?: string;
  debug_file: string;
  norm_area?: number;
  instance_count?: number;
  index?: number;
}

export interface Sam3Progress {
  status: 'running' | 'completed' | 'failed' | 'error' | 'stopped' | 'starting';
  phase: 'load_model' | 'loading_model' | 'segment' | 'segmenting' | 'extract_boxes' | 'iqr_filter' | 'filtering' | 'export_labels' | 'labeling' | 'mosaic' | 'completed' | 'error' | 'failed' | 'stopped';
  current: number;
  total: number;
  percent: number;
  message: string;
  elapsed_sec?: number;
  error?: string;
  updated_at?: string;
  latest_preview?: Sam3LivePreviewItem | null;
  live_previews?: Sam3LivePreviewItem[];
}

export interface Sam3PerClassStat {
  class_id: number;
  class_name: string;
  total: number;
  passed: number;
  rejected_area: number;
  rejected_iqr: number;
  median_area: number | null;
  area_lower: number;
  area_upper: number;
  avg_box_w?: number | null;
  avg_box_h?: number | null;
}

export interface Sam3ReportStats {
  total: number;
  passed: number;
  rejected_area: number;
  rejected_iqr: number;
  rejected_manual?: number;
  failed: number;
  median_area: number | null;
  area_lower: number;
  area_upper: number;
  avg_box_w?: number | null;
  avg_box_h?: number | null;
  per_class?: Sam3PerClassStat[];
  mosaic_generated: number;
  png_exported: number;
}

export interface Sam3ReportItem {
  filename: string;
  rel_path?: string;
  subgroup?: string | null;
  class_id?: number;
  class_name?: string;
  stem: string;
  status: 'passed' | 'rejected_area' | 'rejected_iqr' | 'rejected_manual' | 'failed';
  norm_area?: number | null;
  area_ratio?: number | null;
  instance_count?: number;
  label_line: string | null;
  label_lines?: string[];
  debug_file?: string | null;
  debug_image?: string | null;
  reason: string;
  manual_override?: 'restored' | 'rejected' | null;
}

export interface Sam3MosaicItem {
  filename: string;
  stem?: string;
  debug_file?: string;
  debug_image?: string;
  source_files?: string[];
  sources?: string[];
  label_lines?: string[];
  label_count?: number;
}

export interface Sam3Report {
  batch: string;
  engine?: string;
  backend?: string;
  device: string;
  generated_at?: string;
  updated_at?: string;
  duration_sec?: number;
  config: {
    class_id: number;
    class_name: string;
    class_names?: string[];
    box_format: 'obb' | 'hbb';
    prompt_type?: 'text' | 'point';
    prompt_mode: 'center' | 'cross5';
    text_prompts?: string[];
    text_conf?: number;
    min_area: number;
    max_area: number;
    iqr_multiplier: number;
    enable_mosaic: boolean;
    augment_mode?: 'copy_paste' | 'grid4';
    mosaic_count: number;
    k_min?: number;
    k_max?: number;
    scale_min?: number;
    scale_max?: number;
    rotation_deg?: number;
    export_png_assets: boolean;
  };
  stats: Sam3ReportStats;
  items: Sam3ReportItem[];
  mosaic_items: Sam3MosaicItem[];
}

export interface Sam3StatusResponse {
  success: boolean;
  batch: string;
  running: boolean;
  weightsAvailable: boolean;
  weightsName?: string;
  weightsSource?: 'model_management' | 'default';
  progress: Sam3Progress | null;
  report: Sam3Report | null;
  error?: string;
}

export interface TrainingClassGroup {
  subgroup: string;
  classId: number;
  className: string;
  totalImages: number;
  totalAnnotations: number;
}

export interface TrainingBatch {
  targetParts?: import('../components/Production/catalog').Part[];
  missingTargets?: boolean;
  folder: string;
  totalImages: number;
  rawImages?: number;
  mosaicCount?: number;
  totalAnnotations: number;
  classGroups?: TrainingClassGroup[];
  hasSam3Report?: boolean;
  sam3Running?: boolean;
  sam3Summary?: {
    updatedAt: string | null;
    backend: string | null;
    boxFormat: 'obb' | 'hbb';
    className: string;
    stats: Sam3ReportStats | null;
  } | null;
  images: { name: string; subgroup?: string; classId?: number; className?: string; size: number; path: string; createdAt: string; isMosaic?: boolean }[];
  annotations: { name: string; size: number; path: string; createdAt: string; format?: 'json' | 'txt' }[];
}

export interface TrainingImageList {
  images: any[];
  total: number;
  batches: TrainingBatch[];
}

export interface TrainingStats {
  total_images: number;
  total_annotations: number;
  batches: number;
  incomplete_batches: { folder: string; images: number; annotations: number }[];
}

export interface TrainingStartResult {
  success: boolean;
  message: string;
  pid?: number;
  session_id?: number;
  output_dir: string;
  stats: TrainingStats;
}

export interface MergedDatasetMeta {
  name: string;
  created_at: string | null;
  source_batches: string[];
  per_batch?: { folder: string; images: number; annotated: number; boxes: number }[];
  box_format: 'obb' | 'hbb';
  class_names: string[];
  num_classes: number;
  total_images: number;
  annotated_images: number;
  total_boxes: number;
  class_counts: Record<string, number>;
  only_annotated?: boolean;
  include_mosaic?: boolean;
}

export interface TrainingStartDatasetSource {
  workpieces?: {id:number}[];
  type: 'all' | 'merged';
  name?: string;
}

export type UploadProgressCallback = (loaded: number, total: number) => void;

export const useTrainingLogic = (username?: string) => {
  // 训练图片列表
  const [imageList, setImageList] = useState<TrainingImageList>({ images: [], total: 0, batches: [] });
  const [isLoadingImages, setIsLoadingImages] = useState(false);

  // 训练会话历史
  const [sessions, setSessions] = useState<TrainingSession[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [sessionTotalPages, setSessionTotalPages] = useState(1);
  const [isLoadingSessions, setIsLoadingSessions] = useState(false);

  // 训练统计
  const [sessionStats, setSessionStats] = useState({
    total: 0, preparing: 0, running: 0, completed: 0, failed: 0, stopped: 0
  });

  // 训练出的模型列表
  const [trainedModels, setTrainedModels] = useState<TrainedModel[]>([]);

  // 当前训练状态
  const [isTraining, setIsTraining] = useState(false);
  const [trainingProgress, setTrainingProgress] = useState<TrainingProgress | null>(null);
  const [lastTrainingResult, setLastTrainingResult] = useState<TrainingStartResult | null>(null);

  // 训练参数
  const [epochs, setEpochs] = useState(50);
  const [batchSize, setBatchSize] = useState(8);
  const [model, setModel] = useState<'OARS-net' | 'YOLO11-OBB' | 'YOLO11'>('OARS-net');

  // 错误信息
  const [error, setError] = useState<string | null>(null);

  // SSE event source ref
  const eventSourceRef = useRef<EventSource | null>(null);

  // 加载训练图片列表
  const fetchImages = useCallback(async () => {
    setIsLoadingImages(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/training/images`);
      const json = await res.json();
      if (json.success) {
        setImageList(json);
      } else {
        setError(json.error || '加载训练图片失败');
      }
    } catch (err) {
      setError('加载训练图片失败，请检查后端服务');
      console.error('Fetch images error:', err);
    } finally {
      setIsLoadingImages(false);
    }
  }, []);

  // 加载训练历史会话
  const fetchSessions = useCallback(async (page = 1, pageSize = 10, status = '') => {
    setIsLoadingSessions(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (status) params.set('status', status);
      const res = await fetch(`${API_BASE}/training/sessions?${params}`);
      const json = await res.json();
      if (json.success) {
        const formatDate = (str: string | null) => {
          if (!str) return null;
          const d = new Date(str);
          const mon = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          const ss = String(d.getSeconds()).padStart(2, '0');
          return `${mon}-${day} ${hh}:${mm}:${ss}`;
        };
        const formatted = (json.rows || []).map((s: TrainingSession) => ({
          ...s,
          created_at: formatDate(s.created_at),
          started_at: formatDate(s.started_at),
          completed_at: formatDate(s.completed_at)
        }));
        setSessions(formatted);
        setSessionTotal(json.total);
        setSessionTotalPages(json.totalPages);
      }
    } catch (err) {
      console.error('Fetch sessions error:', err);
    } finally {
      setIsLoadingSessions(false);
    }
  }, []);

  // 加载训练统计
  const fetchSessionStats = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/training/sessions/stats`);
      const json = await res.json();
      if (json.success) setSessionStats(json.data);
    } catch (err) {
      console.error('Fetch session stats error:', err);
    }
  }, []);

  // 加载已训练模型列表
  const fetchTrainedModels = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/training/models`);
      const json = await res.json();
      if (json.success) setTrainedModels(json.models || []);
    } catch (err) {
      console.error('Fetch trained models error:', err);
    }
  }, []);

  // 激活模型
  const activateModel = useCallback(async (id: number) => {
    try {
      const res = await fetch(`${API_BASE}/training/models/${id}/activate`, { method: 'PUT' });
      const json = await res.json();
      if (json.success) {
        await fetchTrainedModels();
        // 返回需要刷新 models 表的信号
        return { refreshModels: true };
      }
      return false;
    } catch (err) { console.error('Activate model error:', err); return false; }
  }, [fetchTrainedModels]);

  // 取消激活模型
  const deactivateModel = useCallback(async (id: number) => {
    try {
      const trained = trainedModels.find(m => m.id === id);
      if (!trained) return false;
      const modelType = trained.model_type?.toLowerCase().includes('obb') ? 'detection' : 'detection';
      const res = await fetch(`${API_BASE}/training/models/${id}/deactivate`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: modelType })
      });
      const json = await res.json();
      if (json.success) {
        await fetchTrainedModels();
        // 返回需要刷新 models 表的信号
        return { refreshModels: true };
      }
      return false;
    } catch (err) { console.error('Deactivate model error:', err); return false; }
  }, [fetchTrainedModels, trainedModels]);

  // 删除模型
  const removeModel = useCallback(async (id: number) => {
    try {
      const res = await fetch(`${API_BASE}/training/models/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) { await fetchTrainedModels(); return true; }
      return false;
    } catch (err) { console.error('Remove model error:', err); return false; }
  }, [fetchTrainedModels]);

  // 训练可视化图片
  const [visualizationImages, setVisualizationImages] = useState<{
    train_batch: string[];
    val_result: string[];
    predict_result: string[];
  }>({ train_batch: [], val_result: [], predict_result: [] });

  // 获取训练可视化图片（用于轮询/SSE更新时刷新图片 URL）
  const fetchTrainingVisualizations = useCallback(async (sessionId: number) => {
    try {
      const res = await fetch(`${API_BASE}/training/visualizations/${sessionId}`);
      const json = await res.json();
      if (json.success) {
        setVisualizationImages({
          train_batch: Array.isArray(json.train_batch) ? json.train_batch : [],
          val_result: Array.isArray(json.val_result) ? json.val_result : [],
          predict_result: Array.isArray(json.predict_result) ? json.predict_result : []
        });
      }
    } catch (err) {
      console.error('Fetch training visualizations error:', err);
    }
  }, []);

  // 获取单个可视化图片的完整 URL（支持索引）
  const getVisualizationImageUrl = useCallback((
    sessionId: number,
    imageType: 'train_batch' | 'val_result' | 'predict_result',
    index: number = 0,
    ts?: number
  ) => {
    const idx = index ?? 0;
    const base = `${API_BASE}/training/visualization/${sessionId}/${imageType}/${idx}`;
    return ts ? `${base}?t=${ts}` : base;
  }, []);

  // 上传训练图片
  const uploadImages = useCallback(async (files: FileList | File[], onProgress?: UploadProgressCallback, batchName?: string) => {
    setError(null);
    const formData = new FormData();
    const fileArray = Array.from(files);
    fileArray.forEach(f => formData.append('images', f));

    return new Promise<{ success: boolean; error?: string; data?: any }>((resolve) => {
      const xhr = new XMLHttpRequest();
      const qs = batchName && batchName.trim() ? `?batchName=${encodeURIComponent(batchName.trim())}` : '';
      xhr.open('POST', `${API_BASE}/training/upload${qs}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(e.loaded, e.total);
        }
      };

      xhr.onload = async () => {
        try {
          const json = JSON.parse(xhr.responseText);
          if (json.success) {
            await fetchImages();
            resolve({ success: true, data: json });
          } else {
            setError(json.error || '上传失败');
            resolve({ success: false, error: json.error || '上传失败' });
          }
        } catch {
          setError('上传失败，请检查后端服务');
          resolve({ success: false, error: '上传失败，请检查后端服务' });
        }
      };

      xhr.onerror = () => {
        setError('上传失败，请检查后端服务');
        resolve({ success: false, error: '上传失败，请检查后端服务' });
      };

      xhr.send(formData);
    });
  }, [fetchImages]);

  // 上传标注文件
  const uploadAnnotations = useCallback(async (files: FileList | File[], targetFolder: string, onProgress?: UploadProgressCallback) => {
    setError(null);
    const formData = new FormData();
    const fileArray = Array.from(files);
    fileArray.forEach(f => formData.append('annotations', f));
    formData.append('folder', targetFolder);

    return new Promise<{ success: boolean; error?: string; data?: any }>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/training/upload-annotations?targetFolder=${encodeURIComponent(targetFolder)}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(e.loaded, e.total);
        }
      };

      xhr.onload = async () => {
        try {
          const json = JSON.parse(xhr.responseText);
          if (json.success) {
            await fetchImages();
            resolve({ success: true, data: json });
          } else {
            setError(json.error || '上传标注失败');
            resolve({ success: false, error: json.error || '上传标注失败' });
          }
        } catch {
          setError('上传标注失败，请检查后端服务');
          resolve({ success: false, error: '上传标注失败，请检查后端服务' });
        }
      };

      xhr.onerror = () => {
        setError('上传标注失败，请检查后端服务');
        resolve({ success: false, error: '上传标注失败，请检查后端服务' });
      };

      xhr.send(formData);
    });
  }, [fetchImages]);

  // 删除训练图片
  const deleteImages = useCallback(async (folders?: string[], filenames?: string[]) => {
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/training/images`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders, filenames })
      });
      const json = await res.json();
      if (json.success) {
        await fetchImages();
        return json;
      } else {
        setError(json.error || '删除失败');
        return json;
      }
    } catch (err) {
      const msg = '删除失败，请检查后端服务';
      setError(msg);
      return { success: false, error: msg };
    }
  }, [fetchImages]);

  // 清空所有训练数据
  const clearAllImages = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/training/clear`, { method: 'POST' });
      const json = await res.json();
      if (json.success) {
        await fetchImages();
        return json;
      } else {
        setError(json.error || '清空失败');
        return json;
      }
    } catch (err) {
      const msg = '清空失败，请检查后端服务';
      setError(msg);
      return { success: false, error: msg };
    }
  }, [fetchImages]);

  // 轮询训练进度（后备方案）
  const pollProgressRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollProgressRef.current) {
      clearInterval(pollProgressRef.current);
      pollProgressRef.current = null;
    }
  }, []);

  const pollProgress = useCallback((outputDir: string) => {
    stopPolling();
    let consecutiveErrors = 0;
    const maxErrors = 3; // 连续3次错误后认为训练已停止
    
    pollProgressRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/training/status?outputDir=${encodeURIComponent(outputDir)}`);
        const json = await res.json();
        
        if (json.success && json.status) {
          const status = json.status as TrainingProgress;
          setTrainingProgress(status);
          consecutiveErrors = 0; // 重置错误计数
          
          if (status.status === 'completed' || status.status === 'failed') {
            stopPolling();
            setIsTraining(false);
            // 刷新训练会话列表与已训练模型列表
            fetchSessions();
            fetchSessionStats();
            fetchTrainedModels();
            if (status.status === 'completed') {
              setTimeout(() => { fetchTrainedModels(); }, 1500);
            }
          }
        } else {
          consecutiveErrors++;
        }
      } catch (e) {
        console.error('轮询进度失败:', e);
        consecutiveErrors++;
      }
      
      // 连续多次错误后，认为训练已停止
      if (consecutiveErrors >= maxErrors) {
        stopPolling();
        setIsTraining(false);
        // 将训练进度标记为失败
        setTrainingProgress(prev => prev ? { ...prev, status: 'failed', message: '连接中断，训练可能已停止' } : null);
        // 刷新训练会话列表
        fetchSessions();
        fetchSessionStats();
      }
    }, 2000);
  }, [stopPolling, fetchSessions, fetchSessionStats, fetchTrainedModels]);

  // 订阅训练进度（SSE）
  const subscribeToProgress = useCallback((outputDir: string) => {
    // 关闭已有连接
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    const es = new EventSource(`${API_BASE}/training/sse?outputDir=${encodeURIComponent(outputDir)}`);
    eventSourceRef.current = es;
 
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as TrainingProgress;
        setTrainingProgress(data);
        if (data.status === 'completed' || data.status === 'failed') {
          es.close();
          eventSourceRef.current = null;
          setIsTraining(false); // 训练结束，按钮恢复"开始训练"
          // 刷新训练会话列表与已训练模型列表（延迟补拉一次，避免 close 写库竞态）
          fetchSessions();
          fetchSessionStats();
          fetchTrainedModels();
          if (data.status === 'completed') {
            setTimeout(() => { fetchTrainedModels(); }, 1500);
          }
        }
      } catch (e) {
        console.error('解析训练进度失败:', e);
      }
    };

    es.onerror = async () => {
      // SSE 断开时，立即检查训练状态
      es.close();
      eventSourceRef.current = null;
      
      try {
        const res = await fetch(`${API_BASE}/training/status?outputDir=${encodeURIComponent(outputDir)}`);
        const json = await res.json();
        if (json.success && json.status) {
          const status = json.status as TrainingProgress;
          setTrainingProgress(status);
          
          // 如果训练已经失败或停止，更新状态
          if (status.status === 'failed') {
            setIsTraining(false);
            fetchSessions();
            fetchSessionStats();
          } else if (status.status === 'completed') {
            setIsTraining(false);
            fetchSessions();
            fetchSessionStats();
            fetchTrainedModels();
            setTimeout(() => { fetchTrainedModels(); }, 1500);
          } else {
            // 否则切换到轮询模式
            pollProgress(outputDir);
          }
        } else {
          // 无法获取状态，切换到轮询模式
          pollProgress(outputDir);
        }
      } catch (e) {
        console.error('检查训练状态失败:', e);
        // 切换到轮询模式
        pollProgress(outputDir);
      }
    };

    return es;
  }, [fetchSessions, fetchSessionStats, fetchTrainedModels, pollProgress]);

  // 开始训练
  const startTraining = useCallback(async (datasetSource?: TrainingStartDatasetSource) => {
    setError(null);
    setIsTraining(true);
    setTrainingProgress(null);

    try {
      const res = await fetch(`${API_BASE}/training/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          epochs,
          batchSize,
          model,
          operator: username || '未知用户',
          workpieces: datasetSource?.workpieces,
          ...(datasetSource && datasetSource.type === 'merged' && datasetSource.name
            ? { datasetSource }
            : {})
        })
      });
      const json = await res.json();

      if (json.success) {
        setLastTrainingResult(json);
        setTrainingProgress({
          phase: 'preparing',
          current_epoch: 0,
          total_epochs: epochs,
          progress_percent: 0,
          current_loss: null,
          val_map: null,
          status: 'running',
          message: '训练已启动，正在准备数据集...'
        });
        // 立即订阅，避免 useEffect 闭包延迟
        subscribeToProgress(json.output_dir);
        return json;
      } else {
        setError(json.error || '启动训练失败');
        setIsTraining(false);
        return json;
      }
    } catch (err) {
      const msg = '启动训练失败，请检查后端服务';
      setError(msg);
      setIsTraining(false);
      return { success: false, error: msg };
    }
  }, [epochs, batchSize, model, username, subscribeToProgress]);

  // 下载训练权重
  const downloadWeights = useCallback((sessionId: number, filename?: string) => {
    const url = filename
      ? `${API_BASE}/training/download/${sessionId}?filename=${encodeURIComponent(filename)}`
      : `${API_BASE}/training/download/${sessionId}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'weights.pt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);
 
  // 停止训练
  const stopTraining = useCallback(async () => {
    if (!lastTrainingResult?.output_dir) {
      console.error('没有正在运行的训练');
      return;
    }
    
    try {
      const res = await fetch(`${API_BASE}/training/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outputDir: lastTrainingResult.output_dir })
      });
      const json = await res.json();
      
      if (json.success) {
        // 更新训练进度为停止状态
        setTrainingProgress(prev => prev ? { ...prev, status: 'stopped', message: '训练已停止' } : null);
        setIsTraining(false);
        
        // 刷新训练会话列表
        fetchSessions();
        fetchSessionStats();
        
        // 关闭 SSE 连接
        if (eventSourceRef.current) {
          eventSourceRef.current.close();
          eventSourceRef.current = null;
        }
        stopPolling();
      } else {
        setError(json.error || '停止训练失败');
      }
    } catch (err) {
      const msg = '停止训练失败，请检查后端服务';
      setError(msg);
      console.error('Stop training error:', err);
    }
  }, [lastTrainingResult?.output_dir, fetchSessions, fetchSessionStats, stopPolling]);
  
  // 停止订阅
  const unsubscribe = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    stopPolling();
    setIsTraining(false);
  }, [stopPolling]);

  // 初始加载
  useEffect(() => {
    fetchImages();
    fetchSessions();
    fetchSessionStats();
    fetchTrainedModels();
  }, [fetchImages, fetchSessions, fetchSessionStats, fetchTrainedModels]);

  // 组件卸载时清理
  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
      if (pollProgressRef.current) {
        clearInterval(pollProgressRef.current);
      }
    };
  }, []);

  // 清除错误
  const clearError = useCallback(() => {
    setError(null);
  }, []);

  // 重置训练状态
  const resetTraining = useCallback(() => {
    setTrainingProgress(null);
    setLastTrainingResult(null);
    setIsTraining(false);
    setError(null);
  }, []);

  return {
    // 训练图片
    imageList,
    isLoadingImages,
    fetchImages,
    uploadImages,
    uploadAnnotations,
    deleteImages,
    clearAllImages,
    // 训练历史会话
    sessions,
    sessionTotal,
    sessionTotalPages,
    isLoadingSessions,
    fetchSessions,
    // 训练统计
    sessionStats,
    fetchSessionStats,
    // 训练出的模型
    trainedModels,
    fetchTrainedModels,
    activateModel,
    deactivateModel,
    removeModel,
    downloadWeights,
    // 训练可视化
    visualizationImages,
    fetchTrainingVisualizations,
    getVisualizationImageUrl,
    // 训练参数
    epochs,
    setEpochs,
    batchSize,
    setBatchSize,
    model,
    setModel,
    // 训练状态
    isTraining,
    trainingProgress,
    lastTrainingResult,
    startTraining,
    stopTraining,
    subscribeToProgress,
    unsubscribe,
    resetTraining,
    // 错误
    error,
    clearError
  };
};