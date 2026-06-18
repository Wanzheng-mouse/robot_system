import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, BoxSelect, Layers, Scan, Cpu, Focus,
  GitCompare, Route, Crosshair, Move, Hand, Package
} from 'lucide-react';

const API_BASE = '/api';

// CPU 推理超时阈值（120 秒，CPU 推理较慢）
const CPU_TIMEOUT_MS = 120000;
const IK_TIMEOUT_MS = 30000;
const DEFAULT_REGISTRATION_TEMPLATE_DIR = 'algorithm/segment/templates/lib_controller/lib-2';
const DEFAULT_REGISTRATION_SEGMENT_CONFIG = {
  template_dir: DEFAULT_REGISTRATION_TEMPLATE_DIR,
  intrinsic: [
    [615.0, 0, 320.0],
    [0, 615.0, 240.0],
    [0, 0, 1]
  ],
  image_shape: [480, 640]
};

const getBeijingTimestamp = (date = new Date()) => {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const bjDate = new Date(utc + 8 * 3600000);
  const YYYY = bjDate.getFullYear();
  const MM = String(bjDate.getMonth() + 1).padStart(2, '0');
  const DD = String(bjDate.getDate()).padStart(2, '0');
  const hh = String(bjDate.getHours()).padStart(2, '0');
  const mm = String(bjDate.getMinutes()).padStart(2, '0');
  const ss = String(bjDate.getSeconds()).padStart(2, '0');
  return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
};

const formatHistoryClock = (timestamp?: string) => {
  if (typeof timestamp !== 'string' || !timestamp) return '--:--:--';
  const match = timestamp.match(/\d{2}:\d{2}:\d{2}/);
  return match ? match[0] : '--:--:--';
};

const getHistoryRunKey = (record: any) => {
  if (typeof record?.run_started_at === 'string' && record.run_started_at) {
    return record.run_started_at;
  }
  return typeof record?.timestamp === 'string' ? record.timestamp : '';
};

// 构造溯源查询 URL：默认轻量加载时间列表，选中时间后才带图片详情。
const buildHistoryUrl = (date: string, includeImages: boolean, runStartedAt?: string | null) => {
  const params = new URLSearchParams({
    date,
    includeImages: includeImages ? '1' : '0'
  });
  if (runStartedAt) {
    params.set('runStartedAt', runStartedAt);
  }
  return `${API_BASE}/results?${params.toString()}`;
};

const normalizeImageSource = (source: unknown, fallback = '') => {
  const imageSource = typeof source === 'string' ? source.trim() : '';
  if (!imageSource) return fallback;
  if (
    imageSource.startsWith('data:') ||
    imageSource.startsWith('http') ||
    imageSource.startsWith('/api/') ||
    imageSource.startsWith('/assets/') ||
    imageSource.startsWith('/images/') ||
    imageSource.startsWith('blob:')
  ) {
    return imageSource;
  }
  return `data:image/jpeg;base64,${imageSource}`;
};

const createIkDisplayImage = (title: string, detail: string) => {
  const safeTitle = title.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch));
  const safeDetail = detail.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch));
  const detailParts = safeDetail.split('/').map(part => part.trim()).filter(Boolean);
  const lineA = detailParts.length >= 3 ? detailParts.slice(0, 3).join(' / ') : safeDetail;
  const lineB = detailParts.length >= 6 ? detailParts.slice(3, 6).join(' / ') : '';
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
      <defs>
        <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="58%" stop-color="#1e293b"/>
          <stop offset="100%" stop-color="#065f46"/>
        </linearGradient>
      </defs>
      <rect width="960" height="540" fill="url(#bg)"/>
      <rect x="48" y="40" width="864" height="460" rx="34" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
      <text x="82" y="98" fill="#a7f3d0" font-family="Arial, sans-serif" font-size="24" font-weight="700" letter-spacing="4">IK SOLVER RESULT</text>
      <text x="82" y="154" fill="#ffffff" font-family="Arial, sans-serif" font-size="42" font-weight="800">${safeTitle}</text>
      <text x="82" y="218" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="21" font-weight="700">关节角 J1-J6</text>
      <text x="82" y="263" fill="#ffffff" font-family="Consolas, monospace" font-size="27" font-weight="700">${lineA}</text>
      <text x="82" y="305" fill="#ffffff" font-family="Consolas, monospace" font-size="27" font-weight="700">${lineB}</text>
      <rect x="82" y="344" width="748" height="88" rx="18" fill="rgba(255,255,255,0.08)"/>
      <foreignObject x="106" y="365" width="700" height="52">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Arial,sans-serif;color:#cbd5e1;font-size:20px;font-weight:700;line-height:1.35;word-break:break-word;">${safeDetail}</div>
      </foreignObject>
    </svg>
  `;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
};

const createMissingResultImage = (title: string, detail: string) => {
  const safeTitle = title.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch));
  const safeDetail = detail.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch));
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
      <rect width="960" height="540" fill="#0f172a"/>
      <rect x="72" y="76" width="816" height="388" rx="32" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
      <text x="118" y="174" fill="#fca5a5" font-family="Arial, sans-serif" font-size="28" font-weight="800" letter-spacing="4">RESULT IMAGE MISSING</text>
      <text x="118" y="250" fill="#ffffff" font-family="Arial, sans-serif" font-size="44" font-weight="800">${safeTitle}</text>
      <foreignObject x="118" y="300" width="720" height="100">
        <div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Arial,sans-serif;color:#cbd5e1;font-size:24px;font-weight:700;line-height:1.4;">${safeDetail}</div>
      </foreignObject>
    </svg>
  `;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
};

// JSON 解析辅助函数，提供更好的错误信息
const parseResponse = async (response: Response, endpointName: string) => {
  const text = await response.text();
  if (!text) {
    throw new Error(`${endpointName} 返回空响应`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${endpointName} JSON 解析失败: ${text.slice(0, 200)}`);
  }
};

export type TaskMode =
  | '全流程自动' | '目标检测' | '目标选择' | '目标分割' | '姿态估计'
  | '求逆解' | '视角对齐' | '视角匹配' | '路径规划'
  | '抓取点选择' | '位姿微调' | '抓取' | '放置';

// 新增：定义检测模型类型（可选）
export type DetectionModel = 'yolo26' | 'XNet';

// 新增：目标选择模式
export type SelectionMode = 'auto' | 'manual';

// 新增：目标分割方法
export type SegmentMethod = 'SAM' | 'GrabCut' | 'Registration';

// 新增：姿态估计方法
export type PoseMethod = 'ImageSimilarity';

export interface SubMode {
  id: TaskMode;
  icon: any;
  label: string;
  phase: '感知' | '规划' | '执行';
  desc: string;
}

export interface PipelineStep {
  id: string | number;
  mode: string;
  result: string;
  metric: string;
  time: string;
  img: string;
  testResult?: string;
  timestamp?: string;
  isHistory?: boolean;
  status: 'completed' | 'pending' | 'failed';
}

// 写入警告日志到后端（后端不可用时使用）
const logWarning = async (category: string, message: string, operator?: string) => {
  try {
    await fetch(`${API_BASE}/logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: 'algorithm',
        level: 'warn',
        category,
        message,
        operator: operator || '未知用户'
      })
    });
  } catch (e) {
    // 日志写入失败不影响主流程
    console.warn('写入警告日志失败:', e);
  }
};

export const useMonitorLogic = (username?: string) => {
  const [taskMode, setTaskMode] = useState<TaskMode>('全流程自动');
  const [activeExecutionMode, setActiveExecutionMode] = useState<TaskMode>('全流程自动');
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState('正在同步指令...');
  const [selectedDetectionModel, setSelectedDetectionModel] = useState<DetectionModel>('yolo26');

  // 新增：目标选择模式（自动/手动）
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('auto');

  // 新增：目标分割方法（SAM/GrabCut）
  const [selectedSegmentMethod, setSelectedSegmentMethod] = useState<SegmentMethod>('SAM');

  // 新增：姿态估计方法
  const [selectedPoseMethod, setSelectedPoseMethod] = useState<PoseMethod>('ImageSimilarity');

  // 新增：手动选择相关状态
  const [manualDetections, setManualDetections] = useState<any[] | null>(null);
  const [manualDetectImage, setManualDetectImage] = useState<string | null>(null);
  const [isWaitingManualSelect, setIsWaitingManualSelect] = useState(false);

  const getBeijingDate = () => getBeijingTimestamp().slice(0, 10);

  const [selectedDate, setSelectedDate] = useState(getBeijingDate());
  const [selectedHistoryTime, setSelectedHistoryTime] = useState<string | null>(null);
  const [historyResults, setHistoryResults] = useState<any[]>([]);
  // 单独保存时间列表，避免选中某次运行的详情结果覆盖下拉选项。
  const [historyTimeRecords, setHistoryTimeRecords] = useState<any[]>([]);
  const [activeDates, setActiveDates] = useState<string[]>([]);
  const [shouldLoadHistory, setShouldLoadHistory] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const historyRequestIdRef = useRef(0);
  // 时间列表加载态独立计数，避免详情请求并发时把“正在加载时间...”卡住。
  const historyTimeLoadingIdRef = useRef(0);
  // 记录本轮执行的开始时间和涉及模块，用来区分“当前执行结果”和“今天的旧历史记录”。
  const activeRunStartedAtRef = useRef<string | null>(null);
  const activeRunModesRef = useRef<string[]>([]);
  // 记录流程真实推进到的最后节点，避免结束时回退显示为用户选中的入口模式。
  const lastExecutionModeRef = useRef<TaskMode>('全流程自动');

  // 限制历史记录数量，防止内存堆积
  const MAX_HISTORY = 50;
  const trimHistory = (records: any[]): any[] => records.slice(0, MAX_HISTORY);
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  const finishProcessing = () => {
    setIsProcessing(false);
    setProcessingLabel('正在同步指令...');
    setActiveExecutionMode(lastExecutionModeRef.current || taskMode);
  };

  const setExecutionStatus = (mode: TaskMode, label: string) => {
    lastExecutionModeRef.current = mode;
    setActiveExecutionMode(mode);
    setProcessingLabel(label);
  };

  const revealCurrentResults = () => {
    setShouldLoadHistory(true);
  };

  // 12个核心子模式定义 (固定的业务流水线)
  const subModes: SubMode[] = useMemo(() => [
    { id: '目标检测', icon: Search, label: 'Detection', phase: '感知', desc: '提取图像中的特征物体。' },
    { id: '目标选择', icon: BoxSelect, label: 'Selection', phase: '感知', desc: '锁定抓取目标。' },
    { id: '目标分割', icon: Layers, label: 'Segmentation', phase: '感知', desc: '像素级提取轮廓。' },
    { id: '姿态估计', icon: Scan, label: 'Pose', phase: '感知', desc: '计算 6-DOF 位姿。' },
    { id: '求逆解', icon: Cpu, label: 'IK Solver', phase: '规划', desc: '转换为关节角度。' },
    { id: '视角对齐', icon: Focus, label: 'Alignment', phase: '规划', desc: '调整末端执行器。' },
    { id: '视角匹配', icon: GitCompare, label: 'Matching', phase: '规划', desc: '校准视觉误差。' },
    { id: '路径规划', icon: Route, label: 'Planning', phase: '规划', desc: '生成无碰撞轨迹。' },
    { id: '抓取点选择', icon: Crosshair, label: 'Point', phase: '执行', desc: '确定闭合受力点。' },
    { id: '位姿微调', icon: Move, label: 'Tuning', phase: '执行', desc: '反馈补偿。' },
    { id: '抓取', icon: Hand, label: 'Grasp', phase: '执行', desc: '执行闭合动作。' },
    { id: '放置', icon: Package, label: 'Place', phase: '执行', desc: '物体码放。' },
  ], []);

  const filterActiveRunHistory = (records: any[]) => {
    const runStartedAt = activeRunStartedAtRef.current;
    const runModes = activeRunModesRef.current;

    if (!runStartedAt || runModes.length === 0) {
      return records;
    }

    return records.filter(record => {
      if (!runModes.includes(record.mode)) {
        return false;
      }

      if (typeof record.run_started_at === 'string' && record.run_started_at) {
        return record.run_started_at === runStartedAt;
      }

      if (typeof record.timestamp !== 'string') {
        return false;
      }

      return record.timestamp >= runStartedAt;
    });
  };

  const beginActiveRun = (modes: string[]) => {
    activeRunStartedAtRef.current = getBeijingTimestamp();
    activeRunModesRef.current = modes;
    lastExecutionModeRef.current = modes[0] as TaskMode || taskMode;
    setSelectedHistoryTime(null);
    setShouldLoadHistory(true);
    // 新一轮执行开始时先清空展示，避免其他模块沿用上一轮历史结果。
    setHistoryResults([]);
    setHistoryTimeRecords([]);
  };

  const getCurrentRunStartedAt = () => activeRunStartedAtRef.current || getBeijingTimestamp();
  const withRunStartedAt = (body: Record<string, any>) => ({
    ...body,
    run_started_at: getCurrentRunStartedAt()
  });

  const isSuccessResult = (record: any) =>
    typeof record?.result === 'string' && record.result.startsWith('成功');

  const isMockResult = (record: any) =>
    typeof record?.result === 'string' && record.result.includes('模拟');

  const getRecordTimeMs = (record: any) => {
    const rawTime = record?.timestamp || record?.run_started_at || '';
    const parsed = Date.parse(String(rawTime).replace(' ', 'T'));
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  const normalizeResultValue = (value: any) =>
    typeof value === 'string' ? value.trim() : '';

  const hasDisplayImage = (record: any) =>
    Boolean(normalizeResultValue(record?.test_result_image || record?.img_base64 || record?.img));

  const isSameDisplayRecord = (incoming: any, current: any) =>
    normalizeResultValue(incoming?.result) === normalizeResultValue(current?.result) &&
    normalizeResultValue(incoming?.metric) === normalizeResultValue(current?.metric) &&
    normalizeResultValue(incoming?.img_base64 || incoming?.img) === normalizeResultValue(current?.img_base64 || current?.img);

  const preferDisplayRecord = (incoming: any, current: any) => {
    if (!current) return incoming;
    const incomingSuccess = isSuccessResult(incoming);
    const currentSuccess = isSuccessResult(current);

    // 执行中的即时成功结果优先保留，避免历史接口中的旧失败记录造成卡片先红后绿。
    if (currentSuccess && !incomingSuccess) return current;
    if (incomingSuccess && !currentSuccess) return incoming;
    if (incomingSuccess && currentSuccess && isMockResult(current) && !isMockResult(incoming)) return incoming;
    if (incomingSuccess && currentSuccess && isMockResult(incoming) && !isMockResult(current)) return current;

    // 执行链路里的成功结果以即时结果为准，后台历史同步不再替换当前卡片。
    if (incomingSuccess && currentSuccess && activeRunStartedAtRef.current) {
      if (hasDisplayImage(incoming) && !hasDisplayImage(current)) return incoming;
      return current;
    }

    return getRecordTimeMs(incoming) >= getRecordTimeMs(current) ? incoming : current;
  };

  const mergeHistoryByMode = (nextRecords: any[], previousRecords: any[]) => {
    const byMode = new Map<string, any>();
    [...previousRecords, ...nextRecords].forEach(record => {
      if (!record?.mode) return;
      byMode.set(record.mode, preferDisplayRecord(record, byMode.get(record.mode)));
    });
    return trimHistory(Array.from(byMode.values()));
  };

  const upsertCurrentResult = (record: any) => {
    revealCurrentResults();
    setHistoryResults(prev => trimHistory([
      record,
      ...prev.filter(r => r.mode !== record.mode)
    ]));
  };

  const buildCurrentResultRecord = (mode: TaskMode, response: any, fallbackMetric: string) => ({
    id: response?.id || `${mode}-${Date.now()}`,
    mode,
    result: response?.success === true ? '成功' : (response?.result || '成功'),
    metric: response?.metric
      ? (response.duration && !String(response.metric).includes('耗时')
        ? `${response.metric} | 耗时: ${response.duration}`
        : response.metric)
      : fallbackMetric,
    timestamp: response?.timestamp || getBeijingTimestamp(),
    run_started_at: response?.run_started_at || getCurrentRunStartedAt(),
    img_base64: response?.img_base64 || response?.visual_summary || response?.img || '',
  });

  const upsertDetectionResult = (response: any, modelName: DetectionModel | undefined) => {
    const count = Array.isArray(response?.results) ? response.results.length : 0;
    if (!response?.img_base64 && !response?.visual_summary && !response?.img) {
      console.warn('目标检测接口未返回结果图字段', response);
    }
    const resultImage = response?.img_base64 || response?.visual_summary || response?.img || createMissingResultImage(
      '目标检测',
      '后端检测成功，但没有返回 visual_summary 结果图。'
    );
    upsertCurrentResult(buildCurrentResultRecord(
      '目标检测',
      { ...response, img_base64: resultImage, visual_summary: resultImage },
      `目标数量: ${count} | 模型: ${(response?.model || modelName || selectedDetectionModel).toUpperCase()}${response?.duration ? ` | 耗时: ${response.duration}` : ''}`
    ));
  };

  const buildSegmentPayload = (box: any) => {
    const basePayload: Record<string, any> = {
      box,
      method: selectedSegmentMethod,
      operator: username || '未知用户'
    };

    if (selectedSegmentMethod === 'Registration') {
      Object.assign(basePayload, DEFAULT_REGISTRATION_SEGMENT_CONFIG);
    }

    return withRunStartedAt(basePayload);
  };

  const buildPosePayload = (target: any, segmentation?: any) => withRunStartedAt({
    target,
    segmentation,
    method: selectedPoseMethod,
    operator: username || '未知用户'
  });

  const handleModeChange = useCallback((mode: TaskMode) => {
    setTaskMode(mode);
    if (!isProcessing) {
      setActiveExecutionMode(mode);
    }
  }, [isProcessing]);

  const fetchHistory = async (
    date: string,
    revealResults = false,
    options: { includeImages?: boolean; runStartedAt?: string | null; trackTimeLoading?: boolean } = {}
  ) => {
    const requestId = historyRequestIdRef.current + 1;
    historyRequestIdRef.current = requestId;
    const includeImages = options.includeImages === true || revealResults;
    const trackTimeLoading = options.trackTimeLoading !== false && !includeImages;
    const timeLoadingId = trackTimeLoading ? historyTimeLoadingIdRef.current + 1 : 0;
    if (trackTimeLoading) {
      historyTimeLoadingIdRef.current = timeLoadingId;
      setIsHistoryLoading(true);
    }
    try {
      const res = await fetch(buildHistoryUrl(date, includeImages, options.runStartedAt));
      if (!res.ok) throw new Error('API Unavailable');
      const json = await res.json();
      if (requestId === historyRequestIdRef.current && json.success) {
        const records = Array.isArray(json.data) ? json.data : [];
        if (!includeImages) {
          setHistoryTimeRecords(records);
        }
        // revealResults 只在执行链路里使用：此时只展示本轮产生的结果，历史面板主动查看时仍展示完整记录。
        if (revealResults) {
          // 执行链路中，后端历史可能先返回同一模块的中间失败日志，随后才返回最终成功日志。
          // 失败展示由当前流程 catch 写入，历史刷新这里只合并成功结果，避免卡片先红后绿。
          const activeRecords = filterActiveRunHistory(records).filter(isSuccessResult);
          setHistoryResults(prev => mergeHistoryByMode(activeRecords, prev));
        } else {
          setHistoryResults(records);
        }
        if (revealResults) {
          setShouldLoadHistory(true);
        }
      }
    } catch (err) {
      console.error("Fetch History Error:", err);
      if (requestId === historyRequestIdRef.current) {
        if (!includeImages) {
          setHistoryTimeRecords([]);
          setHistoryResults([]);
        }
      }
      // 如果后端不可用，这里可以保持空，或者加载一些模拟数据
    } finally {
      if (trackTimeLoading && timeLoadingId === historyTimeLoadingIdRef.current) {
        setIsHistoryLoading(false);
      }
    }
  };

  const fetchActiveDates = async () => {
    try {
      const res = await fetch(`${API_BASE}/results/dates`);
      if (!res.ok) throw new Error('API Unavailable');
      const json = await res.json();
      if (json.success) {
        setActiveDates(json.data);
      }
    } catch (err) {
      console.error("Fetch Active Dates Error:", err);
      // 默认显示今天
      setActiveDates([getBeijingDate()]);
    }
  };

  const runSegmentAndPose = async (
    selectedTarget: any,
    shouldRunPose: boolean,
    onSegmentSuccess?: () => void,
    shouldRunIk = false
  ) => {
    const box = selectedTarget?.coords || selectedTarget?.polygon;
    if (!box) {
      throw new Error('选中目标缺少分割坐标');
    }

    setExecutionStatus('目标分割', '正在执行目标分割...');
    const segmentRes = await fetch(`${API_BASE}/segment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildSegmentPayload(box))
    }).then(r => parseResponse(r, '分割接口'));

    if (!segmentRes.success) {
      throw new Error(segmentRes.message || segmentRes.error || 'Segmentation failed');
    }

    onSegmentSuccess?.();
    upsertCurrentResult(buildCurrentResultRecord(
      '目标分割',
      segmentRes,
      `Mask面积: ${segmentRes.mask_area || 0} px${segmentRes.duration ? ` | 耗时: ${segmentRes.duration}` : ''}`
    ));

    if (!shouldRunPose) {
      void fetchHistory(selectedDate, true);
      return { segmentRes, poseRes: null };
    }

    setExecutionStatus('姿态估计', '正在执行姿态估计...');
    void fetchHistory(selectedDate, true);

    const poseRes = await fetch(`${API_BASE}/pose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPosePayload(selectedTarget, segmentRes))
    }).then(r => parseResponse(r, '姿态估计接口'));

    if (!poseRes.success) {
      throw new Error(poseRes.message || poseRes.error || 'Pose estimation failed');
    }

    upsertCurrentResult(buildCurrentResultRecord(
      '姿态估计',
      poseRes,
      `姿态估计完成${poseRes.duration ? ` | 耗时: ${poseRes.duration}` : ''}`
    ));

    if (shouldRunIk) {
      await runIkSolver(poseRes);
    }

    void fetchHistory(selectedDate, true);
    return { segmentRes, poseRes };
  };

  const beginManualTargetSelection = async (
    model: DetectionModel | undefined,
    warningPrefix: string,
    mockIdOffset = -1
  ) => {
    try {
      setExecutionStatus('目标检测', '正在检测候选目标...');
      const detectRes = await fetch(`${API_BASE}/detect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' })),
        signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
      }).then(r => parseResponse(r, '检测接口'));

      if (!detectRes.success) {
        throw new Error(detectRes.message || 'Detection failed');
      }

      upsertDetectionResult(detectRes, model || selectedDetectionModel);
      await fetchHistory(selectedDate, true);

      if (detectRes.results && detectRes.results.length > 0) {
        setManualDetections(detectRes.results);
        setManualDetectImage(detectRes.visual_summary || null);
        setIsWaitingManualSelect(true);
        setExecutionStatus('目标选择', '等待手动选择目标...');
        return;
      }

      throw new Error('检测结果为空');
    } catch (err) {
      console.warn(`${warningPrefix}检测阶段失败，切换至模拟演示模式:`, err);
      logWarning('目标检测', `${warningPrefix}检测阶段后端不可用，切换至模拟模式: ${err instanceof Error ? err.message : String(err)}`, username);
      await delay(1000);

      const currentModel = model || selectedDetectionModel;
      const modelMeta = {
        'yolo26': {
          detectMetric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8',
          detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
        },
        'XNet': {
          detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
          detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
        }
      };

      const mockDetect = {
        id: Date.now() + mockIdOffset,
        mode: '目标检测',
        result: '成功(模拟)',
        metric: modelMeta[currentModel].detectMetric,
        timestamp: getBeijingTimestamp(),
        run_started_at: getCurrentRunStartedAt(),
        img_base64: modelMeta[currentModel].detectImg,
      };

      revealCurrentResults();
      setHistoryResults(prev => trimHistory([mockDetect, ...prev.filter(r => r.mode !== '目标检测')]));

      const mockDetections = [
        { label: '电子元件A', type: 'box', coords: [100, 100, 300, 300], confidence: 0.95 },
        { label: '电子元件B', type: 'box', coords: [400, 200, 600, 400], confidence: 0.92 },
        { label: '电子元件C', type: 'box', coords: [200, 400, 450, 550], confidence: 0.88 },
      ];
      setManualDetections(mockDetections);
      setManualDetectImage(modelMeta[currentModel].detectImg);
      setIsWaitingManualSelect(true);
      setExecutionStatus('目标选择', '等待手动选择目标...');
    }
  };

  const loadHistoryDate = (date: string) => {
    const isSameDate = date === selectedDate;
    activeRunStartedAtRef.current = null;
    activeRunModesRef.current = [];
    setShouldLoadHistory(true);
    setSelectedDate(date);
    setSelectedHistoryTime(null);
    setHistoryResults([]);
    setHistoryTimeRecords([]);
    if (isSameDate && shouldLoadHistory) {
      fetchHistory(date, false, { includeImages: true, trackTimeLoading: false });
    }
  };

  const loadHistoryTime = (timestamp: string) => {
    const date = timestamp.slice(0, 10);
    activeRunStartedAtRef.current = null;
    activeRunModesRef.current = [];
    setShouldLoadHistory(true);
    setSelectedDate(date);
    setSelectedHistoryTime(timestamp);
    if (date === selectedDate) {
      fetchHistory(date, false, { includeImages: true, runStartedAt: timestamp });
    }
  };

  const resetHistoryView = () => {
    const defaultDate = getBeijingDate();
    historyRequestIdRef.current += 1;
    activeRunStartedAtRef.current = null;
    activeRunModesRef.current = [];
    setShouldLoadHistory(false);
    setSelectedDate(defaultDate);
    setSelectedHistoryTime(null);
    setHistoryResults([]);
    setHistoryTimeRecords([]);
    setIsHistoryLoading(false);
    fetchActiveDates();
    fetchHistory(defaultDate);
  };

  useEffect(() => {
    fetchActiveDates();
    fetchHistory(selectedDate);
  }, []);

  useEffect(() => {
    if (!shouldLoadHistory) {
      return;
    }
    const shouldIncludeHistoryImages = Boolean(selectedHistoryTime) || !activeRunStartedAtRef.current;
    fetchHistory(selectedDate, Boolean(activeRunStartedAtRef.current), {
      includeImages: shouldIncludeHistoryImages,
      runStartedAt: selectedHistoryTime,
      trackTimeLoading: !shouldIncludeHistoryImages
    });
    fetchActiveDates();
  }, [selectedDate, shouldLoadHistory]);

  const historyTimeOptions = useMemo(() => {
    const seen = new Set<string>();
    const recordsForTimeOptions = historyTimeRecords.length > 0 ? historyTimeRecords : historyResults;
    return recordsForTimeOptions
      .map(record => getHistoryRunKey(record))
      .filter((runKey): runKey is string => {
        if (typeof runKey !== 'string' || !runKey.startsWith(selectedDate) || seen.has(runKey)) {
          return false;
        }
        seen.add(runKey);
        return true;
      });
  }, [historyResults, historyTimeRecords, selectedDate]);

  // 构建展示列表：始终保持12个槽位，如果有历史记录则填充
  const displayResults = useMemo(() => {
    const visibleHistoryResults = shouldLoadHistory
      ? (selectedHistoryTime
        ? historyResults.filter(record => {
          const runKey = getHistoryRunKey(record);
          if (record.run_started_at) {
            return runKey === selectedHistoryTime;
          }
          return typeof record.timestamp === 'string' && record.timestamp <= selectedHistoryTime;
        })
        : historyResults)
      : [];

    return subModes.map((m, i) => {
      // 寻找该日期下该模式的最新记录
      const record = visibleHistoryResults.find(r => r.mode === m.id);

      if (record) {
        // 对于"目标选择"模式，如果 metric 中包含"模型"或"检测模型"（这是后端返回的检测模型信息）
        // 应该显示为"选择模式"（全自动/手动），而不是检测模型
        let displayMetric = record.metric;
        if (m.id === '目标选择') {
          const selectionModeLabel = selectionMode === 'auto' ? '全自动选择' : '手动选择';
          if (/模型[:：]/.test(displayMetric)) {
            displayMetric = displayMetric.replace(/模型[:：]\s*\w+/, `选择模式: ${selectionModeLabel}`);
            displayMetric = displayMetric.replace(/检测模型[:：]\s*\w+/, `选择模式: ${selectionModeLabel}`);
          }
        }

        // 根据 result 判断 status：成功和成功(模拟)都按完成展示，真实失败仍显示失败。
        // 包含"成功"的都算成功（如"成功"、"成功(手动)"等）
        const isSuccess = record.result && record.result.startsWith('成功');
        const status = isSuccess ? 'completed' as const : 'failed' as const;
        const rawImage = record.img_base64 ?? record.img;
        const rawImageText = normalizeResultValue(record.test_result_image || rawImage);
        const isLegacyDetectionMockImage =
          m.id === '目标检测' &&
          (isMockResult(record) || rawImageText.includes('images.unsplash.com') || rawImageText.includes('picsum.photos'));
        // 红圈处的卡片主图显示算法结果图；没有结果图时才退回占位图。
        const displayImage = normalizeImageSource(
          isLegacyDetectionMockImage ? '' : (record.test_result_image || rawImage),
          m.id === '目标检测'
            ? createMissingResultImage('目标检测', '没有拿到后端 visual_summary 结果图。请检查 /api/detect 返回值。')
            : `https://picsum.photos/seed/ipris-history-${i}/400/300?grayscale`
        );

        return {
          id: record.id,
          mode: record.mode,
          result: record.result,
          metric: displayMetric,
          time: formatHistoryClock(record.timestamp),
          img: displayImage,
          testResult: record.test_result || record.result,
          status
        };
      }

      // 默认占位（等待中）
      return {
        id: `empty-${i}`,
        mode: m.id,
        result: '等待',
        metric: '暂无运行记录',
        time: '--:--:--',
        img: `https://picsum.photos/seed/ipris${i}/400/300?grayscale`,
        testResult: '',
        status: 'pending' as const
      };
    });
  }, [historyResults, selectedHistoryTime, subModes, selectionMode]);

  const [joints, setJoints] = useState([
    { label: 'J1', value: 0 }, { label: 'J2', value: 0 }, { label: 'J3', value: 0 },
    { label: 'J4', value: 0 }, { label: 'J5', value: 0 }, { label: 'J6', value: 0 }
  ]);

  useEffect(() => {
    const fetchJoints = async () => {
      try {
        const res = await fetch('/api/robot/joints');
        const data = await res.json();
        if (data.success && data.joints) {
          setJoints(prev => prev.map((j, i) => ({
            ...j,
            value: data.joints[i] ?? j.value
          })));
        }
      } catch (e) {
        console.error('获取关节角度失败', e);
      }
    };

    fetchJoints();
    const interval = setInterval(fetchJoints, 3000);
    return () => clearInterval(interval);
  }, []);

  async function runIkSolver(poseRes: any) {
    const pose = poseRes?.pose;
    if (!pose) {
      throw new Error('姿态估计结果缺少 pose，无法求逆解');
    }

    const seed = joints.map(joint => Number(joint.value));

    setExecutionStatus('求逆解', '正在执行求逆解...');
    void fetchHistory(selectedDate, true);

    const ikRes = await fetch(`${API_BASE}/ik-solve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withRunStartedAt({
        pose,
        seed,
        lambda_eff: 0,
        operator: username || '未知用户'
      })),
      signal: AbortSignal.timeout(IK_TIMEOUT_MS)
    }).then(r => parseResponse(r, '求逆解接口'));

    if (!ikRes.success) {
      const message = ikRes.message || ikRes.error || '求逆解失败';
      logWarning('求逆解', `求逆解接口失败: ${message}`, username);
      upsertCurrentResult({
        id: `求逆解-${Date.now()}`,
        mode: '求逆解',
        result: '失败',
        metric: `求逆解失败: ${message}`,
        timestamp: getBeijingTimestamp(),
        run_started_at: getCurrentRunStartedAt(),
        img_base64: createIkDisplayImage('求逆解失败', message),
      });
      void fetchHistory(selectedDate, true);
      return null;
    }

    upsertCurrentResult(buildCurrentResultRecord(
      '求逆解',
      ikRes,
      `关节角: ${(ikRes.joints || []).join(', ')}${ikRes.duration ? ` | 耗时: ${ikRes.duration}` : ''}`
    ));
    void fetchHistory(selectedDate, true);
    return ikRes;
  }

  // 新增：手动选择目标处理函数
  const handleManualSelect = async (selectedIndex: number) => {
    if (!manualDetections) return;

    setIsWaitingManualSelect(false);
    setIsProcessing(true);

    const activeRunModes = activeRunModesRef.current;
    const shouldRunIk = activeRunModes.includes('求逆解');
    const manualFullRunModes = shouldRunIk
      ? ['目标检测', '目标选择', '目标分割', '姿态估计', '求逆解']
      : ['目标检测', '目标选择', '目标分割', '姿态估计'];
    if (!manualFullRunModes.every(mode => activeRunModes.includes(mode))) {
      activeRunModesRef.current = manualFullRunModes;
    }

    setExecutionStatus('目标选择', '正在执行手动选择...');

    console.log('========== [全流程] 手动选择后继续执行 ==========');
    console.log('selectedSegmentMethod:', selectedSegmentMethod);

    // 用于存储选择接口响应，在 catch 块中也需要访问
    let selectRes: any = null;
    let segmentSuccess = false;

    try {
      const requestBody = {
        model: selectedDetectionModel,
        detections: manualDetections,
        selectedIndex,
        operator: username || '未知用户',
        run_started_at: getCurrentRunStartedAt()
      };

      try {
            const response = await fetch(`${API_BASE}/select-manual`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(requestBody)
            });
            const text = await response.text();
            if (!text) throw new Error('选择接口返回空响应');
            selectRes = JSON.parse(text);
          } catch (parseErr) {
            throw new Error(`选择接口请求失败: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`);
          }

      if (selectRes.success) {
        await fetchHistory(selectedDate, true);
        const selectedTarget = selectRes.selected_target || manualDetections[selectedIndex];
        await runSegmentAndPose(selectedTarget, true, () => {
          segmentSuccess = true;
        }, shouldRunIk);
      } else {
        throw new Error(selectRes.message || selectRes.error || 'Manual selection failed');
      }

      // 清理手动选择状态
      setManualDetections(null);
      setManualDetectImage(null);
    } catch (err) {
      // 判断是选择失败还是分割失败
      const isSegmentOnlyFailed = selectRes && selectRes.success;

      if (segmentSuccess) {
        console.error("姿态估计接口异常:", err);
        logWarning('姿态估计', `姿态估计接口失败: ${err instanceof Error ? err.message : String(err)}`, username);

        await delay(500);
        const failedPose = {
          id: Date.now(),
          mode: '姿态估计',
          result: '失败',
          metric: `姿态估计失败: ${err instanceof Error ? err.message : String(err)}`,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "",
        };
        revealCurrentResults();
        setHistoryResults(prev => trimHistory([
          failedPose,
          ...prev.filter(r => r.mode !== '姿态估计')
        ]));
      } else if (isSegmentOnlyFailed) {
        // 选择成功但分割失败：只显示分割错误，不覆盖已有的选择结果
        console.error("分割接口异常:", err);
        logWarning('目标分割', `分割接口超时或失败: ${err instanceof Error ? err.message : String(err)}`, username);

        // 显示真实的失败分割记录（不替换选择结果）
        await delay(500);
        const failedSegment = {
          id: Date.now(),
          mode: '目标分割',
          result: '失败',
          metric: `分割失败: ${err instanceof Error ? err.message : String(err)} | 选择模式: ${selectionMode === 'auto' ? '全自动' : '手动'}`,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "",
        };
        revealCurrentResults();
        setHistoryResults(prev => trimHistory([
          failedSegment,
          ...prev.filter(r => r.mode !== '目标分割')
        ]));
      } else {
        // 选择本身就失败了，才模拟整条手动选择后的感知链路。
        console.warn("后端不可用，切换至模拟演示模式:", err);
        logWarning('目标选择', `后端不可用，切换至模拟演示模式: ${err instanceof Error ? err.message : String(err)}`, username);
        await delay(1000);

        const selectedTarget = manualDetections[selectedIndex];

        const mockSelect = {
          id: Date.now(),
          mode: '目标选择',
          result: '成功(模拟)',
          metric: `手动选中: #${selectedIndex + 1} ${selectedTarget?.label || '未知'} | 耗时: 0.35s | 选择模式: ${selectionMode === 'auto' ? '全自动' : '手动'}`,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&q=80&w=800",
        };

        revealCurrentResults();
        setHistoryResults(prev => trimHistory([
          mockSelect,
          ...prev.filter(r => r.mode !== '目标选择')
        ]));

        await delay(800);
        const mockMaskArea = Math.floor(30000 + Math.random() * 40000);
        const mockSegTime = selectedSegmentMethod === 'SAM'
          ? (0.8 + Math.random() * 0.8).toFixed(2)
          : selectedSegmentMethod === 'Registration'
            ? (2.5 + Math.random() * 1.5).toFixed(2)
            : (0.2 + Math.random() * 0.3).toFixed(2);
        const mockSegment = {
          id: Date.now(),
          mode: '目标分割',
          result: '成功(模拟)',
          metric: `Mask面积: ${mockMaskArea} px | 耗时: ${mockSegTime}s | 分割方法: ${selectedSegmentMethod}`,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
        };

        await delay(600);
        const mockPose = {
          id: Date.now() + 1,
          mode: '姿态估计',
          result: '成功(模拟)',
          metric: '相似度: 92.8% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800",
        };
        revealCurrentResults();
        setHistoryResults(prev => trimHistory([
          mockPose,
          mockSegment,
          ...prev.filter(r => r.mode !== '姿态估计' && r.mode !== '目标分割')
        ]));
      }

      setManualDetections(null);
      setManualDetectImage(null);
    } finally {
      finishProcessing();
    }
  };

  // 新增：取消手动选择
  const handleCancelManualSelect = () => {
    setIsWaitingManualSelect(false);
    setManualDetections(null);
    setManualDetectImage(null);
    finishProcessing();
  };

  // 修改：接收模型参数 model?: DetectionModel
  const handleStartSystem = async (model?: DetectionModel) => {
    const runModes =
      taskMode === '目标检测' ? ['目标检测'] :
      taskMode === '目标选择' ? ['目标检测', '目标选择'] :
      taskMode === '目标分割' ? ['目标检测', '目标选择', '目标分割'] :
      taskMode === '姿态估计' ? ['目标检测', '目标选择', '目标分割', '姿态估计'] :
      taskMode === '求逆解' ? ['目标检测', '目标选择', '目标分割', '姿态估计', '求逆解'] :
      taskMode === '全流程自动' ? ['目标检测', '目标选择', '目标分割', '姿态估计', '求逆解'] :
      [taskMode];

    beginActiveRun(runModes);
    setIsProcessing(true);
    setExecutionStatus(taskMode,
      taskMode === '全流程自动' ? '正在启动全流程...' :
      taskMode === '目标检测' ? '正在执行目标检测...' :
      taskMode === '目标选择' ? '正在准备目标选择...' :
      taskMode === '目标分割' ? '正在准备目标分割...' :
      taskMode === '姿态估计' ? '正在准备姿态估计...' :
      taskMode === '求逆解' ? '正在准备求逆解...' :
      '正在同步指令...'
    );

    // 如果传入了模型参数，更新本地选中的模型
    if (model) {
      setSelectedDetectionModel(model);
    }

    // 模拟延迟
    const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

    if (taskMode === '目标检测') {
      try {
        setExecutionStatus('目标检测', '正在执行目标检测...');
        // 修改：请求时传递选中的模型参数（真实API场景）
        const response = await fetch(`${API_BASE}/detect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model || selectedDetectionModel,
            operator: username || '未知用户',
            run_started_at: getCurrentRunStartedAt()
          }),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        });
        const res = await response.json();
        if (res.success) {
          upsertDetectionResult(res, model || selectedDetectionModel);
          await fetchHistory(selectedDate, true);
        } else {
          throw new Error(res.message || 'Detection failed');
        }
      } catch (err) {
        console.warn("后端推理不可用或失败，切换至模拟演示模式:", err);
        logWarning('目标检测', `后端推理不可用，切换至模拟演示模式: ${err instanceof Error ? err.message : String(err)}`, username);
        // 模拟推理过程
        await delay(1500);

        // 修改：根据选中的模型生成不同的模拟结果
        const currentModel = model || selectedDetectionModel;
        const modelMeta = {
          'yolo26': {
            metric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8 (实时)',
            img: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
          },
          'XNet': {
            metric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN (高精度)',
            img: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
          }
        };

        // 模拟一个成功的结果并手动更新本地状态
        const mockRecord = {
          id: Date.now(),
          mode: '目标检测',
          result: '成功(模拟)',
          metric: modelMeta[currentModel].metric,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: modelMeta[currentModel].img,
        };

        revealCurrentResults();
        setHistoryResults(prev => trimHistory([mockRecord, ...prev.filter(r => r.mode !== '目标检测')]));
      } finally {
        finishProcessing();
      }
    } else if (taskMode === '目标选择') {
      // 判断是自动选择还是手动选择
      if (selectionMode === 'manual') {
        await beginManualTargetSelection(model, '手动选择-');
        return;
      }

      // 自动选择模式（原有逻辑）
      try {
        // 1. 前置步骤：目标检测（传递模型参数）
        setExecutionStatus('目标检测', '正在执行目标检测...');
        const detectRes = await fetch(`${API_BASE}/detect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' })),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        }).then(r => parseResponse(r, '检测接口'));

        if (detectRes.success) {
          upsertDetectionResult(detectRes, model || selectedDetectionModel);
          await fetchHistory(selectedDate, true);
        }

        // 2. 核心步骤：目标选择（传递模型参数和检测结果，避免重复检测）
        setExecutionStatus('目标选择', '正在计算目标选择...');
        const selectRes = await fetch(`${API_BASE}/select`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model || selectedDetectionModel,
            detections: detectRes.results,
            operator: username || '未知用户',
            run_started_at: getCurrentRunStartedAt()
          }),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        }).then(r => parseResponse(r, '选择接口'));

        if (selectRes.success) {
          await fetchHistory(selectedDate, true);

          // 检查是否需要更新 metric 为选择策略
          const latestRecord = historyResults.find(r => r.mode === '目标选择');
          if (latestRecord && latestRecord.metric) {
            // 检查 metric 中是否已经包含选择模式信息
            if (!latestRecord.metric.includes('选择模式') && !latestRecord.metric.includes('全自动') && !latestRecord.metric.includes('手动')) {
              // 如果 metric 是检测模型相关，替换为选择策略
              const selectionModeLabel = selectionMode === 'auto' ? '全自动选择' : '手动选择';

              // 找到最新的目标选择记录并更新
              setHistoryResults(prev => prev.map(r => {
                if (r.mode === '目标选择' && r.id === latestRecord.id) {
                  // 保持原有格式，但将"模型:xxx"替换为"选择模式:xxx"
                  const updatedMetric = r.metric.replace(/模型:\s*\w+/, `选择模式: ${selectionModeLabel}`);
                  return { ...r, metric: updatedMetric };
                }
                return r;
              }));
            }
          }
        } else {
          throw new Error(selectRes.message || selectRes.error || 'Selection failed');
        }
      } catch (err) {
        console.warn("后端推理不可用或失败，切换至模拟演示模式:", err);
        logWarning('目标选择', `后端推理不可用，切换至模拟演示模式: ${err instanceof Error ? err.message : String(err)}`, username);
        await delay(1000);

        // 修改：根据模型生成不同的检测模拟结果
        const currentModel = model || selectedDetectionModel;
        const modelMeta = {
          'yolo26': {
            detectMetric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8',
            detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
          },
          'XNet': {
            detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
            detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
          }
        };

        // 模拟检测结果
        const mockDetect = {
          id: Date.now() - 1,
          mode: '目标检测',
          result: '成功(模拟)',
          metric: modelMeta[currentModel].detectMetric,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: modelMeta[currentModel].detectImg,
        };

        await delay(1000);

        // 模拟选择结果
        const mockSelect = {
          id: Date.now(),
          mode: '目标选择',
          result: '成功(模拟)',
          metric: `选中目标: 电子元件 | 耗时: 0.58s | 选择模式: ${selectionMode === 'auto' ? '全自动选择' : '手动选择'}`,
          timestamp: getBeijingTimestamp(),
          run_started_at: getCurrentRunStartedAt(),
          img_base64: "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&q=80&w=800",
        };

        revealCurrentResults();
        setHistoryResults(prev => trimHistory([
          mockSelect,
          mockDetect,
          ...prev.filter(r => r.mode !== '目标选择' && r.mode !== '目标检测')
        ]));
      } finally {
        finishProcessing();
      }
    } else if (taskMode === '姿态估计' || taskMode === '求逆解') {
      // 姿态估计/求逆解：检测 → 选择 → 分割 → 姿态估计 → 求逆解(可选)
      let detectSuccess = false;
      let selectSuccess = false;
      let segmentSuccess = false;

      try {
        setExecutionStatus('目标检测', '正在执行目标检测...');
        const detectRes = await fetch(`${API_BASE}/detect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' })),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        }).then(r => parseResponse(r, '检测接口'));
        detectSuccess = detectRes.success;
        if (detectRes.success) {
          upsertDetectionResult(detectRes, model || selectedDetectionModel);
          await fetchHistory(selectedDate, true);
        }

        setExecutionStatus('目标选择', '正在计算目标选择...');
        const selectRes = await fetch(`${API_BASE}/select`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model || selectedDetectionModel,
            detections: detectRes.results,
            operator: username || '未知用户',
            run_started_at: getCurrentRunStartedAt()
          }),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        }).then(r => parseResponse(r, '选择接口'));
        selectSuccess = selectRes.success;
        if (selectRes.success) {
          await fetchHistory(selectedDate, true);
          await runSegmentAndPose(selectRes.selected_target, true, () => {
            segmentSuccess = true;
          }, taskMode === '求逆解');
        } else {
          throw new Error(selectRes.message || selectRes.error || 'Selection failed');
        }
      } catch (err) {
        const segmentOnlyFailed = detectSuccess && selectSuccess;
        const poseOnlyFailed = segmentSuccess;

        if (poseOnlyFailed) {
          console.error("姿态估计接口异常:", err);
          logWarning('姿态估计', `姿态估计接口失败: ${err instanceof Error ? err.message : String(err)}`, username);
          const failedPose = {
            id: Date.now(),
            mode: '姿态估计',
            result: '失败',
            metric: `姿态估计失败: ${err instanceof Error ? err.message : String(err)}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "",
          };
          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            failedPose,
            ...prev.filter(r => r.mode !== '姿态估计')
          ]));
        } else if (segmentOnlyFailed) {
          console.error("分割接口异常:", err);
          logWarning('目标分割', `姿态估计前置分割失败: ${err instanceof Error ? err.message : String(err)}`, username);
          const failedSegment = {
            id: Date.now(),
            mode: '目标分割',
            result: '失败',
            metric: `分割失败: ${err instanceof Error ? err.message : String(err)}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "",
          };
          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            failedSegment,
            ...prev.filter(r => r.mode !== '目标分割')
          ]));
        } else {
          console.warn("姿态估计前置流程不可用，切换至模拟演示模式:", err);
          logWarning('姿态估计', `姿态估计前置流程不可用，切换至模拟模式: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(800);

          const mockSegment = {
            id: Date.now() - 1,
            mode: '目标分割',
            result: '成功(模拟)',
            metric: `Mask面积: ${Math.floor(30000 + Math.random() * 40000)} px | 耗时: 0.86s | 分割方法: ${selectedSegmentMethod}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
          };
          const mockPose = {
            id: Date.now(),
            mode: '姿态估计',
            result: '成功(模拟)',
            metric: '相似度: 93.6% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800",
          };
          const mockIk = {
            id: Date.now() + 1,
            mode: '求逆解',
            result: '成功(模拟)',
            metric: '关节角: 0.0000, -90.0000, 90.0000, -90.0000, -90.0000, 0.0000 | 位置误差: 0.0000 mm | 姿态误差: 0.0000 deg',
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: createIkDisplayImage('求逆解成功', '关节角: 0.0000 / -90.0000 / 90.0000 / -90.0000 / -90.0000 / 0.0000'),
          };
          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            ...(taskMode === '求逆解' ? [mockIk] : []),
            mockPose,
            mockSegment,
            ...prev.filter(r => r.mode !== '求逆解' && r.mode !== '姿态估计' && r.mode !== '目标分割')
          ]));
        }
      } finally {
        finishProcessing();
      }
    } else if (taskMode === '目标分割' || taskMode === '全流程自动') {
      // 目标分割/全流程自动：检测 → 选择（自动/手动）→ 分割
      if (selectionMode === 'manual') {
        await beginManualTargetSelection(model, '目标分割-手动选择', -2);
        return;
      }

      // 自动选择模式（或手动选择完成后的分割流程）
      let detectSuccess = false;
      let selectSuccess = false;
      let segmentSuccess = false;

      try {
        // 1. 前置步骤：目标检测（传递模型参数）
        setExecutionStatus('目标检测', '正在执行目标检测...');
        const detectRes = await fetch(`${API_BASE}/detect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' }))
        }).then(r => parseResponse(r, '检测接口'));
        detectSuccess = detectRes.success;
        if (detectRes.success) {
          upsertDetectionResult(detectRes, model || selectedDetectionModel);
          await fetchHistory(selectedDate, true);
        }

        // 2. 前置步骤：目标选择（传递模型参数和检测结果，避免重复检测）
        setExecutionStatus('目标选择', '正在计算目标选择...');
        const selectRes = await fetch(`${API_BASE}/select`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model || selectedDetectionModel,
            detections: detectRes.results,
            operator: username || '未知用户',
            run_started_at: getCurrentRunStartedAt()
          })
        }).then(r => parseResponse(r, '选择接口'));
        selectSuccess = selectRes.success;
        if (selectRes.success) {
          await fetchHistory(selectedDate, true);
          await runSegmentAndPose(selectRes.selected_target, taskMode === '全流程自动', () => {
            segmentSuccess = true;
          }, taskMode === '全流程自动');
        } else {
          throw new Error(selectRes.message || 'Selection failed');
        }
      } catch (err) {
        // 判断是哪个步骤失败
        const segmentOnlyFailed = detectSuccess && selectSuccess;

        if (segmentSuccess && taskMode === '全流程自动') {
          console.error("姿态估计接口异常:", err);
          logWarning('姿态估计', `姿态估计接口失败: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(500);

          const failedPose = {
            id: Date.now(),
            mode: '姿态估计',
            result: '失败',
            metric: `姿态估计失败: ${err instanceof Error ? err.message : String(err)}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "",
          };
          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            failedPose,
            ...prev.filter(r => r.mode !== '姿态估计')
          ]));
        } else if (segmentOnlyFailed) {
          // 检测和选择都成功了，但分割失败：只显示分割错误
          console.error("分割接口异常:", err);
          logWarning('目标分割', `分割接口失败: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(500);

          const failedSegment = {
            id: Date.now(),
            mode: '目标分割',
            result: '失败',
            metric: `分割失败: ${err instanceof Error ? err.message : String(err)}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "",
          };
          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            failedSegment,
            ...prev.filter(r => r.mode !== '目标分割')
          ]));
        } else {
          // 检测或选择本身就失败了，模拟所有步骤
          console.warn("后端推理不可用或失败，切换至模拟演示模式:", err);
          logWarning('目标分割', `后端推理不可用，切换至模拟演示模式: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(800);

          // 修改：根据模型生成不同的检测模拟结果
          const currentModel = model || selectedDetectionModel;
          const modelMeta = {
            'yolo26': {
              detectMetric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8',
              detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
            },
            'XNet': {
              detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
              detectImg: createMissingResultImage('目标检测失败', '后端检测接口不可用，未返回真实检测结果图。')
            }
          };

          const mockDetect = {
            id: Date.now() - 2,
            mode: '目标检测',
            result: '成功(模拟)',
            metric: modelMeta[currentModel].detectMetric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: modelMeta[currentModel].detectImg,
          };

          await delay(800);
          const mockSelect = {
            id: Date.now() - 1,
            mode: '目标选择',
            result: '成功(模拟)',
            metric: `选中目标: 电子元件 | 耗时: 0.58s | 检测模型: ${currentModel.toUpperCase()}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&q=80&w=800",
          };

          await delay(800);
          const mockMaskArea = Math.floor(30000 + Math.random() * 40000);
          const mockSegTime = selectedSegmentMethod === 'SAM'
            ? (0.8 + Math.random() * 0.8).toFixed(2)
            : selectedSegmentMethod === 'Registration'
              ? (2.5 + Math.random() * 1.5).toFixed(2)
              : (0.2 + Math.random() * 0.3).toFixed(2);
          const segmentMethodMeta = {
            'SAM': { metric: `Mask面积: ${mockMaskArea} px | 耗时: ${mockSegTime}s | 分割方法: SAM` },
            'GrabCut': { metric: `Mask面积: ${mockMaskArea} px | 耗时: ${mockSegTime}s | 分割方法: GrabCut` },
            'Registration': { metric: `Mask面积: ${mockMaskArea} px | 耗时: ${mockSegTime}s | 分割方法: 点云配准` }
          };
          const mockSegment = {
            id: Date.now(),
            mode: '目标分割',
            result: '成功(模拟)',
            metric: segmentMethodMeta[selectedSegmentMethod].metric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
          };
          const mockPose = {
            id: Date.now() + 1,
            mode: '姿态估计',
            result: '成功(模拟)',
            metric: '相似度: 92.4% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800",
          };
          const mockIk = {
            id: Date.now() + 2,
            mode: '求逆解',
            result: '成功(模拟)',
            metric: '关节角: 0.0000, -90.0000, 90.0000, -90.0000, -90.0000, 0.0000 | 位置误差: 0.0000 mm | 姿态误差: 0.0000 deg',
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: createIkDisplayImage('求逆解成功', '关节角: 0.0000 / -90.0000 / 90.0000 / -90.0000 / -90.0000 / 0.0000'),
          };

          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            ...(taskMode === '全流程自动' ? [mockIk] : []),
            ...(taskMode === '全流程自动' ? [mockPose] : []),
            mockSegment,
            mockSelect,
            mockDetect,
            ...prev.filter(r => r.mode !== '求逆解' && r.mode !== '姿态估计' && r.mode !== '目标分割' && r.mode !== '目标选择' && r.mode !== '目标检测')
          ]));
        }
      } finally {
        finishProcessing();
      }
    } else {
      // 其他模式目前仅做模拟展示
      await delay(800);
      finishProcessing();
    }
  };

  return {
    taskMode,
    activeExecutionMode,
    isProcessing,
    processingLabel,
    displayResults,
    joints,
    subModes,
    selectedDate,
    selectedHistoryTime,
    activeDates,
    historyTimeOptions,
    isHistoryLoading,
    loadHistoryDate,
    loadHistoryTime,
    resetHistoryView,
    isHistoryDefault: !shouldLoadHistory,
    handleModeChange,
    handleStartSystem,
    // 新增：暴露模型相关状态和方法（供组件层调用）
    selectedDetectionModel,
    setSelectedDetectionModel,
    // 新增：暴露目标选择模式相关状态和方法
    selectionMode,
    setSelectionMode,
    // 新增：暴露目标分割方法相关状态和方法
    selectedSegmentMethod,
    setSelectedSegmentMethod,
    selectedPoseMethod,
    setSelectedPoseMethod,
    manualDetections,
    manualDetectImage,
    isWaitingManualSelect,
    handleManualSelect,
    handleCancelManualSelect
  };
};
