import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, BoxSelect, Layers, Scan, Cpu, Focus,
  GitCompare, Route, Crosshair, Move, Hand, Package
} from 'lucide-react';

const API_BASE = '/api';

// CPU 推理超时阈值（120 秒，CPU 推理较慢）
const CPU_TIMEOUT_MS = 120000;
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
  const [activeDates, setActiveDates] = useState<string[]>([]);
  const [shouldLoadHistory, setShouldLoadHistory] = useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const historyRequestIdRef = useRef(0);
  // 记录本轮执行的开始时间和涉及模块，用来区分“当前执行结果”和“今天的旧历史记录”。
  const activeRunStartedAtRef = useRef<string | null>(null);
  const activeRunModesRef = useRef<string[]>([]);

  // 限制历史记录数量，防止内存堆积
  const MAX_HISTORY = 50;
  const trimHistory = (records: any[]): any[] => records.slice(0, MAX_HISTORY);

  const finishProcessing = () => {
    setIsProcessing(false);
    setProcessingLabel('正在同步指令...');
    setActiveExecutionMode(taskMode);
  };

  const setExecutionStatus = (mode: TaskMode, label: string) => {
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
        return true;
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
    setSelectedHistoryTime(null);
    setShouldLoadHistory(true);
    // 新一轮执行开始时，先清掉相关模块的旧展示，避免上一轮失败短暂覆盖当前运行状态。
    setHistoryResults(prev => prev.filter(record => !modes.includes(record.mode)));
  };

  const getCurrentRunStartedAt = () => activeRunStartedAtRef.current || getBeijingTimestamp();
  const withRunStartedAt = (body: Record<string, any>) => ({
    ...body,
    run_started_at: getCurrentRunStartedAt()
  });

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

  const fetchHistory = async (date: string, revealResults = false) => {
    const requestId = historyRequestIdRef.current + 1;
    historyRequestIdRef.current = requestId;
    setIsHistoryLoading(true);
    try {
      const res = await fetch(`${API_BASE}/results?date=${date}`);
      if (!res.ok) throw new Error('API Unavailable');
      const json = await res.json();
      if (requestId === historyRequestIdRef.current && json.success) {
        const records = Array.isArray(json.data) ? json.data : [];
        // revealResults 只在执行链路里使用：此时只展示本轮产生的结果，历史面板主动查看时仍展示完整记录。
        setHistoryResults(revealResults ? filterActiveRunHistory(records) : records);
        if (revealResults) {
          setShouldLoadHistory(true);
        }
      }
    } catch (err) {
      console.error("Fetch History Error:", err);
      if (requestId === historyRequestIdRef.current) {
        setHistoryResults([]);
      }
      // 如果后端不可用，这里可以保持空，或者加载一些模拟数据
    } finally {
      if (requestId === historyRequestIdRef.current) {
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

  const loadHistoryDate = (date: string) => {
    const isSameDate = date === selectedDate;
    activeRunStartedAtRef.current = null;
    activeRunModesRef.current = [];
    setShouldLoadHistory(true);
    setSelectedDate(date);
    setSelectedHistoryTime(null);
    setHistoryResults([]);
    if (isSameDate && shouldLoadHistory) {
      fetchHistory(date);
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
      fetchHistory(date);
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
    fetchHistory(selectedDate, Boolean(activeRunStartedAtRef.current));
    fetchActiveDates();
  }, [selectedDate, shouldLoadHistory]);

  const historyTimeOptions = useMemo(() => {
    const seen = new Set<string>();
    return historyResults
      .map(record => getHistoryRunKey(record))
      .filter((runKey): runKey is string => {
        if (typeof runKey !== 'string' || !runKey.startsWith(selectedDate) || seen.has(runKey)) {
          return false;
        }
        seen.add(runKey);
        return true;
      });
  }, [historyResults, selectedDate]);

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

        // 根据 result 判断 status：成功显示成功，失败/失败(模拟)显示失败
        // 包含"成功"的都算成功（如"成功"、"成功(手动)"等）
        const isSuccess = record.result && record.result.startsWith('成功');
        const status = isSuccess ? 'completed' as const : 'failed' as const;
        const rawImage = record.img_base64 ?? record.img;
        const imageSource = typeof rawImage === 'string' ? rawImage.trim() : '';
        // 历史算法结果可能返回 img 或 img_base64，先归一化为空字符串再判断前缀，避免抽屉展开重渲染时空值调用 startsWith 崩溃。
        const displayImage = imageSource
          ? (imageSource.startsWith('data:') || imageSource.startsWith('http')
            ? imageSource
            : `data:image/jpeg;base64,${imageSource}`)
          : `https://picsum.photos/seed/ipris-history-${i}/400/300?grayscale`;

        return {
          id: record.id,
          mode: record.mode,
          result: record.result,
          metric: displayMetric,
          time: formatHistoryClock(record.timestamp),
          img: displayImage,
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

  // 新增：手动选择目标处理函数
  const handleManualSelect = async (selectedIndex: number) => {
    if (!manualDetections) return;

    setIsWaitingManualSelect(false);
    setIsProcessing(true);
    setExecutionStatus('目标选择', (taskMode === '目标分割' || taskMode === '姿态估计' || taskMode === '全流程自动') ? '正在执行手动选择...' : '正在确认目标...');

    const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const isSegmentFlow = taskMode === '目标分割' || taskMode === '姿态估计' || taskMode === '全流程自动';
    const shouldRunPoseAfterSegment = taskMode === '姿态估计' || taskMode === '全流程自动';

    console.log('========== [目标分割] 手动选择后调用分割 ==========');
    console.log('isSegmentFlow:', isSegmentFlow);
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

        // 如果是目标分割/姿态估计流程，选择完成后继续执行分割；姿态估计必须在分割成功后执行。
        if (isSegmentFlow) {
          const selectedTarget = selectRes.selected_target || manualDetections[selectedIndex];
          const box = selectedTarget.coords || selectedTarget.polygon;

          setExecutionStatus('目标分割', '正在执行目标分割...');
          const segmentRes = await fetch(`${API_BASE}/segment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildSegmentPayload(box))
          }).then(r => parseResponse(r, '分割接口'));

          if (segmentRes.success) {
            segmentSuccess = true;
            await fetchHistory(selectedDate, true);
            if (shouldRunPoseAfterSegment) {
              setExecutionStatus('姿态估计', '正在执行姿态估计...');
              const poseRes = await fetch(`${API_BASE}/pose`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildPosePayload(selectedTarget, segmentRes))
              }).then(r => parseResponse(r, '姿态估计接口'));

              if (poseRes.success) {
                await fetchHistory(selectedDate, true);
              } else {
                throw new Error(poseRes.message || poseRes.error || 'Pose estimation failed');
              }
            }
          } else {
            throw new Error(segmentRes.message || 'Segmentation failed');
          }
        }
      } else {
        throw new Error(selectRes.message || selectRes.error || 'Manual selection failed');
      }

      // 清理手动选择状态
      setManualDetections(null);
      setManualDetectImage(null);
    } catch (err) {
      // 判断是选择失败还是分割失败
      const isSegmentOnlyFailed = selectRes && selectRes.success && isSegmentFlow;

      if (segmentSuccess && shouldRunPoseAfterSegment) {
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
        // 选择本身就失败了（或非分割流程），才模拟结果
        console.warn("后端不可用，切换至模拟演示模式:", err);
        logWarning('目标选择', `后端不可用，切换至模拟演示模式: ${err instanceof Error ? err.message : String(err)}`, username);
        await delay(1000);

        const selectedTarget = manualDetections[selectedIndex];

        const mockSelect = {
          id: Date.now(),
          mode: '目标选择',
          result: '失败(模拟)',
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

        // 如果是目标分割流程，模拟分割结果
        if (isSegmentFlow) {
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
            result: '失败(模拟)',
            metric: `Mask面积: ${mockMaskArea} px | 耗时: ${mockSegTime}s | 分割方法: ${selectedSegmentMethod}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
          };

          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            mockSegment,
            ...prev.filter(r => r.mode !== '目标分割')
          ]));

          if (shouldRunPoseAfterSegment) {
            await delay(600);
            const mockPose = {
              id: Date.now() + 1,
              mode: '姿态估计',
              result: '失败(模拟)',
              metric: '相似度: 92.8% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
              timestamp: getBeijingTimestamp(),
              run_started_at: getCurrentRunStartedAt(),
              img_base64: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800",
            };
            revealCurrentResults();
            setHistoryResults(prev => trimHistory([
              mockPose,
              ...prev.filter(r => r.mode !== '姿态估计')
            ]));
          }
        }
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
      taskMode === '全流程自动' ? ['目标检测', '目标选择', '目标分割', '姿态估计'] :
      [taskMode];

    beginActiveRun(runModes);
    setIsProcessing(true);
    setExecutionStatus(taskMode,
      taskMode === '全流程自动' ? '正在启动全流程...' :
      taskMode === '目标检测' ? '正在执行目标检测...' :
      taskMode === '目标选择' ? '正在准备目标选择...' :
      taskMode === '目标分割' ? '正在准备目标分割...' :
      taskMode === '姿态估计' ? '正在准备姿态估计...' :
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
            img: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
          },
          'XNet': {
            metric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN (高精度)',
            img: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800"
          }
        };

        // 模拟一个成功的结果并手动更新本地状态
        const mockRecord = {
          id: Date.now(),
          mode: '目标检测',
          result: '失败(模拟)',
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
        // 手动选择模式：先执行检测，然后等待用户点击选择
        try {
          setExecutionStatus('目标检测', '正在检测候选目标...');
          const detectRes = await fetch(`${API_BASE}/detect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' })),
            signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
          }).then(r => parseResponse(r, '检测接口'));

          if (detectRes.success) {
            await fetchHistory(selectedDate, true);

            // 保存检测结果和图像，等待用户手动选择
            if (detectRes.results && detectRes.results.length > 0) {
              setManualDetections(detectRes.results);
              setManualDetectImage(detectRes.visual_summary || null);
              setIsWaitingManualSelect(true);
              finishProcessing();
              return; // 不关闭 isProcessing，等用户选择后再关闭
            } else {
              console.warn('检测结果为空，无法进行手动选择');
              throw new Error('检测结果为空');
            }
          } else {
            throw new Error(detectRes.message || 'Detection failed');
          }
        } catch (err) {
          console.warn("手动选择-检测阶段失败，切换至模拟演示模式:", err);
          logWarning('目标检测', `手动选择-检测阶段后端不可用，切换至模拟模式: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(1000);

          // 模拟检测结果
          const currentModel = model || selectedDetectionModel;
          const modelMeta = {
            'yolo26': {
              detectMetric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8',
              detectImg: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
            },
            'XNet': {
              detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
              detectImg: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800"
            }
          };

          const mockDetect = {
            id: Date.now() - 1,
            mode: '目标检测',
            result: '失败(模拟)',
            metric: modelMeta[currentModel].detectMetric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: modelMeta[currentModel].detectImg,
          };

          revealCurrentResults();
          setHistoryResults(prev => trimHistory([mockDetect, ...prev.filter(r => r.mode !== '目标检测')]));

          // 模拟检测结果供手动选择
          const mockDetections = [
            { label: '电子元件A', type: 'box', coords: [100, 100, 300, 300], confidence: 0.95 },
            { label: '电子元件B', type: 'box', coords: [400, 200, 600, 400], confidence: 0.92 },
            { label: '电子元件C', type: 'box', coords: [200, 400, 450, 550], confidence: 0.88 },
          ];
          setManualDetections(mockDetections);
          setManualDetectImage(modelMeta[currentModel].detectImg);
          setIsWaitingManualSelect(true);
          finishProcessing();
          return;
        }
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
            detectImg: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
          },
          'XNet': {
            detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
            detectImg: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800"
          }
        };

        // 模拟检测结果
        const mockDetect = {
          id: Date.now() - 1,
          mode: '目标检测',
          result: '失败(模拟)',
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
          result: '失败(模拟)',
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
    } else if (taskMode === '姿态估计') {
      // 姿态估计：检测 → 选择 → 分割 → 姿态估计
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
        if (detectRes.success) await fetchHistory(selectedDate, true);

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
        if (selectRes.success) await fetchHistory(selectedDate, true);

        setExecutionStatus('目标分割', '正在执行目标分割...');
        const selectedTarget = selectRes.selected_target;
        const box = selectedTarget.coords || selectedTarget.polygon;
        const segmentRes = await fetch(`${API_BASE}/segment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildSegmentPayload(box))
        }).then(r => parseResponse(r, '分割接口'));

        if (segmentRes.success) {
          segmentSuccess = true;
          await fetchHistory(selectedDate, true);
        } else {
          throw new Error(segmentRes.message || segmentRes.error || 'Segmentation failed');
        }

        setExecutionStatus('姿态估计', '正在执行姿态估计...');
        const poseRes = await fetch(`${API_BASE}/pose`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPosePayload(selectRes.selected_target, segmentRes)),
          signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
        }).then(r => parseResponse(r, '姿态估计接口'));

        if (poseRes.success) {
          await fetchHistory(selectedDate, true);
        } else {
          throw new Error(poseRes.message || poseRes.error || 'Pose estimation failed');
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
            result: '失败(模拟)',
            metric: `Mask面积: ${Math.floor(30000 + Math.random() * 40000)} px | 耗时: 0.86s | 分割方法: ${selectedSegmentMethod}`,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
          };
          const mockPose = {
            id: Date.now(),
            mode: '姿态估计',
            result: '失败(模拟)',
            metric: '相似度: 93.6% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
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
      } finally {
        finishProcessing();
      }
    } else if (taskMode === '目标分割' || taskMode === '全流程自动') {
      // 目标分割/全流程自动：检测 → 选择（自动/手动）→ 分割
      if (selectionMode === 'manual') {
        // 手动选择模式：先检测，等待用户选择，再分割
        try {
          setExecutionStatus('目标检测', '正在检测候选目标...');
          const detectRes = await fetch(`${API_BASE}/detect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withRunStartedAt({ model: model || selectedDetectionModel, operator: username || '未知用户' })),
            signal: AbortSignal.timeout(CPU_TIMEOUT_MS)
          }).then(r => parseResponse(r, '检测接口'));

          if (detectRes.success) {
            await fetchHistory(selectedDate, true);

            // 保存检测结果和图像，等待用户手动选择
            if (detectRes.results && detectRes.results.length > 0) {
              setManualDetections(detectRes.results);
              setManualDetectImage(detectRes.visual_summary || null);
              setIsWaitingManualSelect(true);
              finishProcessing();
              return; // 等用户选择后再继续分割
            } else {
              throw new Error('检测结果为空');
            }
          } else {
            throw new Error(detectRes.message || 'Detection failed');
          }
        } catch (err) {
          console.warn("目标分割-手动选择检测阶段失败，切换至模拟演示模式:", err);
          logWarning('目标检测', `目标分割-手动选择检测阶段后端不可用，切换至模拟模式: ${err instanceof Error ? err.message : String(err)}`, username);
          await delay(1000);

          const currentModel = model || selectedDetectionModel;
          const modelMeta = {
            'yolo26': {
              detectMetric: '置信度: 98.2% | 耗时: 0.42s | 模型: YOLOv8',
              detectImg: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
            },
            'XNet': {
              detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
              detectImg: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800"
            }
          };

          const mockDetect = {
            id: Date.now() - 2,
            mode: '目标检测',
            result: '失败(模拟)',
            metric: modelMeta[currentModel].detectMetric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: modelMeta[currentModel].detectImg,
          };

          revealCurrentResults();
          setHistoryResults(prev => trimHistory([mockDetect, ...prev.filter(r => r.mode !== '目标检测')]));

          // 模拟检测结果供手动选择
          const mockDetections = [
            { label: '电子元件A', type: 'box', coords: [100, 100, 300, 300], confidence: 0.95 },
            { label: '电子元件B', type: 'box', coords: [400, 200, 600, 400], confidence: 0.92 },
            { label: '电子元件C', type: 'box', coords: [200, 400, 450, 550], confidence: 0.88 },
          ];
          setManualDetections(mockDetections);
          setManualDetectImage(modelMeta[currentModel].detectImg);
          setIsWaitingManualSelect(true);
          finishProcessing();
          return;
        }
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
        if (detectRes.success) await fetchHistory(selectedDate, true);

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

          // 3. 核心步骤：目标分割
          setExecutionStatus('目标分割', '正在执行目标分割...');
          // 兼容 coords（box类型）和 polygon（obb类型）两种字段
          const selectedTarget = selectRes.selected_target;
          const box = selectedTarget.coords || selectedTarget.polygon;

          let segmentRes;
          try {
            const response = await fetch(`${API_BASE}/segment`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(buildSegmentPayload(box))
            });
            const text = await response.text();
            if (!text) {
              throw new Error('分割接口返回空响应');
            }
            segmentRes = JSON.parse(text);
          } catch (parseErr) {
            throw new Error(`分割接口请求失败: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`);
          }

          if (segmentRes.success) {
            segmentSuccess = true;
            await fetchHistory(selectedDate, true);
            if (taskMode === '全流程自动') {
              setExecutionStatus('姿态估计', '正在执行姿态估计...');
              const poseRes = await fetch(`${API_BASE}/pose`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildPosePayload(selectedTarget, segmentRes))
              }).then(r => parseResponse(r, '姿态估计接口'));

              if (poseRes.success) {
                await fetchHistory(selectedDate, true);
              } else {
                throw new Error(poseRes.message || poseRes.error || 'Pose estimation failed');
              }
            }
          } else {
            throw new Error(segmentRes.message || 'Segmentation failed');
          }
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
              detectImg: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
            },
            'XNet': {
              detectMetric: '置信度: 99.5% | 耗时: 1.2s | 模型: Faster R-CNN',
              detectImg: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800"
            }
          };

          const mockDetect = {
            id: Date.now() - 2,
            mode: '目标检测',
            result: '失败(模拟)',
            metric: modelMeta[currentModel].detectMetric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: modelMeta[currentModel].detectImg,
          };

          await delay(800);
          const mockSelect = {
            id: Date.now() - 1,
            mode: '目标选择',
            result: '失败(模拟)',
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
            result: '失败(模拟)',
            metric: segmentMethodMeta[selectedSegmentMethod].metric,
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1555664424-778a1e5e1b48?auto=format&fit=crop&q=80&w=800",
          };
          const mockPose = {
            id: Date.now() + 1,
            mode: '姿态估计',
            result: '失败(模拟)',
            metric: '相似度: 92.4% | 位置: (320.0, 240.0) | RZ: 0 deg | 耗时: 0.31s',
            timestamp: getBeijingTimestamp(),
            run_started_at: getCurrentRunStartedAt(),
            img_base64: "https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800",
          };

          revealCurrentResults();
          setHistoryResults(prev => trimHistory([
            ...(taskMode === '全流程自动' ? [mockPose] : []),
            mockSegment,
            mockSelect,
            mockDetect,
            ...prev.filter(r => r.mode !== '姿态估计' && r.mode !== '目标分割' && r.mode !== '目标选择' && r.mode !== '目标检测')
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
