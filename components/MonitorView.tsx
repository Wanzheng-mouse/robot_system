import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Play,
  Square,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Clock,
  Loader2,
  Activity,
  Maximize2,
  CheckCircle2,
  Calendar,
  Layers,
  Cpu,
  Trello,
  Zap,
  Boxes,
  ShieldCheck,
  UserCircle,
  Code2,
  Lock,
  Gamepad2,
  Settings2,
  AlertCircle,
  ArrowLeft,
  MousePointerClick,
  X,
  Hand,
  Bot,
  Webcam,
  Search,
  Check,
  PauseCircle,
  Video,
  LayoutDashboard,
  Camera,
  RotateCcw,
  Scan
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Task, RoleType, SystemMode } from '../types';
import { useMonitorLogic, TaskMode, DetectionModel, SelectionMode, SegmentMethod, PoseMethod } from '../hooks/useMonitorLogic';
import CameraStreamV2 from './CameraStreamV2';
import BrowserCameraView from './BrowserCameraView';
import CameraSourcePicker from './CameraSourcePicker';
import { isVirtualCamera, toCameraStreamV2Type } from '../types/camera';
import type { CameraSource, CameraMode } from '../types/camera';
import RobotModel3D from './RobotModel3D';

interface MonitorViewProps {
  currentTask: Task | null;
  history: Task[];
  systemStatus: {
    temp: number;
    cpu: number;
  };
  userRole: RoleType;
  username: string;
  systemMode: SystemMode;
  onModeChange: (mode: SystemMode) => void;
  taskExecutionMode: 'idle' | 'executing' | 'paused';
  onTaskComplete: (success: boolean, errorMsg?: string) => void;
  onTaskPause: () => void;
  onTaskResume: () => void;
  onTaskCancel: () => void;
  activeMonitorSub: 'video' | 'algorithm';
  onMonitorSubChange: (sub: 'video' | 'algorithm') => void;
  robotConnected: boolean | null;
}

const targetDetectionModels = [
  { id: 'yolo26' as DetectionModel, name: 'yolo26', desc: '轻量级实时检测模型' },
  { id: 'XNet' as DetectionModel, name: 'XNet', desc: '高精度检测模型' }
];

const selectionModeOptions = [
  { id: 'auto' as SelectionMode, name: '全自动选择', desc: '算法自动选择最优目标（灰度重心离群原则）', icon: Bot },
  { id: 'manual' as SelectionMode, name: '手动选择', desc: '检测完成后，由用户点击选择目标', icon: MousePointerClick }
];

const segmentMethodOptions = [
  { id: 'SAM' as SegmentMethod, name: 'SAM', desc: 'Segment Anything Model，高精度语义分割' },
  { id: 'GrabCut' as SegmentMethod, name: 'GrabCut', desc: 'OpenCV 传统分割算法，速度快' },
  { id: 'Registration' as SegmentMethod, name: '点云配准分割', desc: 'FPFH + RANSAC + GICP 点云模板分割' }
];

const segmentMethodShortLabel: Record<SegmentMethod, string> = {
  SAM: 'SAM',
  GrabCut: 'GrabCut',
  Registration: '点云配准'
};

const poseMethodOptions = [
  { id: 'ImageSimilarity' as PoseMethod, name: '图像相似性姿态估计', desc: '目标分割后，基于分割 ROI 与模板 mask 的 NCC 相似度匹配，输出目标中心位置与角度' }
];

const ikMethodOptions = [
  {
    id: 'FairinoF5NumericIK',
    name: 'Fairino F5 数值逆解',
    desc: '基于姿态估计输出的 6D 位姿与当前关节 seed，使用 L-BFGS-B / DLS 数值优化求解 6 轴关节角，并输出位置误差、姿态误差与关节运动量'
  }
];

const formatBeijingClock = (date = new Date()) => {
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const bjDate = new Date(utc + 8 * 3600000);
  const hh = String(bjDate.getHours()).padStart(2, '0');
  const mm = String(bjDate.getMinutes()).padStart(2, '0');
  const ss = String(bjDate.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
};

const metricKeyFallbacks: Record<string, string[]> = {
  '目标分割': ['Mask面积', 'Fitness', 'RMSE', '模板', '耗时'],
  '姿态估计': ['相似度', '位置', 'RX', 'RY', 'RZ', '估计方法', '耗时'],
};

const normalizeMetricKey = (mode: string, key: string, index: number) => {
  if (!key.includes('�')) return key;

  const normalizedKey = key
    .replace(/mask/i, 'Mask')
    .replace(/[^a-zA-Z0-9%]+/g, '');

  if (/^mask$/i.test(normalizedKey)) return 'Mask面积';
  if (/^g$/i.test(normalizedKey)) return '模板';

  return metricKeyFallbacks[mode]?.[index] || key.replace(/�+/g, '').trim() || '指标';
};

const MonitorView: React.FC<MonitorViewProps> = ({
  currentTask,
  systemStatus,
  userRole,
  username,
  systemMode,
  onModeChange,
  taskExecutionMode,
  onTaskComplete,
  onTaskPause,
  onTaskResume,
  onTaskCancel,
  activeMonitorSub,
  onMonitorSubChange,
  robotConnected
}) => {
  const {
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
    isHistoryDefault,
    handleModeChange,
    handleStartSystem,
    selectedDetectionModel,
    setSelectedDetectionModel,
    selectionMode,
    setSelectionMode,
    selectedSegmentMethod,
    setSelectedSegmentMethod,
    selectedPoseMethod,
    setSelectedPoseMethod,
    manualDetections,
    manualDetectImage,
    isWaitingManualSelect,
    handleManualSelect,
    handleCancelManualSelect
  } = useMonitorLogic(username);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [zoomedResultId, setZoomedResultId] = useState<string | null>(null);
  const [isModelSelectorOpen, setIsModelSelectorOpen] = useState(false);
  const [isSelectionModeOpen, setIsSelectionModeOpen] = useState(false);
  const [isSegmentMethodOpen, setIsSegmentMethodOpen] = useState(false);
  const [isPoseMethodOpen, setIsPoseMethodOpen] = useState(false);
  const [isIkMethodOpen, setIsIkMethodOpen] = useState(false);
  const [isHistoryPanelOpen, setIsHistoryPanelOpen] = useState(false);
  // 紧急中止相关状态
  const [showEmergencyConfirm, setShowEmergencyConfirm] = useState(false);
  const [isEmergencyStopping, setIsEmergencyStopping] = useState(false);
  const [emergencyToast, setEmergencyToast] = useState<{ show: boolean; success: boolean; message: string }>({ show: false, success: false, message: '' });
  // 记录溯源记录下拉区域，用来判断用户点击的是面板内部还是外部。
  const historyPanelRef = useRef<HTMLDivElement>(null);
  const [selectionModeSource, setSelectionModeSource] = useState<string>('');
  const [hoveredDetection, setHoveredDetection] = useState<number | null>(null);
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const [debugInfo, setDebugInfo] = useState<{
    sentData: any;
    receivedData: any;
    timestamp: string;
  } | null>(null);
  const [currentBjTime, setCurrentBjTime] = useState(() => formatBeijingClock());

  useEffect(() => {
    const tick = () => setCurrentBjTime(formatBeijingClock());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isHistoryPanelOpen) return;

    // 溯源记录在“正在加载时间...”或“暂无历史时间”时没有可点击选项；
    // 因此需要监听外部点击，让展开的下拉面板可以自然回收。
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && historyPanelRef.current?.contains(target)) return;
      setIsHistoryPanelOpen(false);
    };

    // 支持按 Esc 关闭下拉，避免用户只能再次点击 Active_Time 才能收起。
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsHistoryPanelOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isHistoryPanelOpen]);

  const formatHistoryTime = (timestamp: string) => timestamp.replace(/-/g, '/').replace(' ', ' ');
  const historyTriggerLabel = selectedHistoryTime
    ? formatHistoryTime(selectedHistoryTime)
    : selectedDate.replace(/-/g, '/');

  // 相机自动检测相关状态（阶段 3 重构：CameraDevice → CameraSource）
  // CameraSource 是 types/camera.ts 的共享类型，含 deviceId/opencvIndex/serial/boundByUser
  const [availableCameras, setAvailableCameras] = useState<CameraSource[]>([]);
  const [selectedGlobalCamera, setSelectedGlobalCamera] = useState<number>(-1); // 存储相机 opencvIndex
  const [selectedLocalCamera, setSelectedLocalCamera] = useState<number>(-1);   // 存储相机 opencvIndex
  const [selectedLocalCameraType, setSelectedLocalCameraType] = useState<'webcam' | 'realsense'>('webcam');
  const [selectedLocalCameraSerial, setSelectedLocalCameraSerial] = useState<string | undefined>();
  const [selectedStreamType, setSelectedStreamType] = useState<'color' | 'depth'>('color');
  const [isDetectingCameras, setIsDetectingCameras] = useState(false);
  const [showGlobalCameraSelector, setShowGlobalCameraSelector] = useState(false);
  const [showLocalCameraSelector, setShowLocalCameraSelector] = useState(false);
  // 阶段 3 引入：视频子页的渲染模式（整页统一切换）
  // - 'direct'  = <BrowserCameraView deviceId>
  // - 'backend' = <CameraStreamV2 opencvIndex>（默认，保持现状 100% 兼容）
  const [videoCameraMode, setVideoCameraMode] = useState<CameraMode>('backend');
  const cameraOverlayVisibilityClass = isDrawerOpen
    ? 'opacity-0'
    : 'opacity-100';

  // 任务执行状态
  const [currentStep, setCurrentStep] = useState<'idle' | 'detect' | 'select' | 'segment' | 'execute' | 'complete'>('idle');
  const [stepProgress, setStepProgress] = useState(0);
  const [taskExecuting, setTaskExecuting] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);

  // 任务执行 ref（用于 useEffect 依赖）
  const currentTaskRef = useRef(currentTask);
  currentTaskRef.current = currentTask;
  const taskExecModeRef = useRef(taskExecutionMode);
  taskExecModeRef.current = taskExecutionMode;

  // 任务执行：自动执行检测→选择→分割完整流程
  const executeTaskPipeline = useCallback(async () => {
    if (!currentTaskRef.current || taskExecModeRef.current !== 'executing') return;

    setTaskExecuting(true);
    setCurrentStep('detect');
    setStepProgress(0);
    setTaskError(null); // 重置错误状态

    // 更新后端任务状态为执行中
    try {
      await fetch(`/api/tasks/${currentTaskRef.current.id}/progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress: 0, status: 'running' })
      });
    } catch (e) {
      console.error('更新任务状态失败:', e);
    }

    // 切换到目标分割模式（完整流程：检测→选择→分割）
    handleModeChange('目标分割');

    // 设置自动选择模式
    setSelectionMode('auto');

    // 等待一段时间让状态稳定，然后调用开始系统
    await new Promise(resolve => setTimeout(resolve, 500));

    // 调用开始系统，这会触发完整流程
    try {
      await handleStartSystem();
    } catch (err) {
      // 执行流程中出现错误
      setTaskError(err instanceof Error ? err.message : '执行流程失败');
      setTaskExecuting(false);
    }

    // handleStartSystem 完成后（isProcessing 变为 false），流程结束
  }, [handleModeChange, handleStartSystem, setSelectionMode]);

  // 任务执行模式 effects：触发自动执行
  useEffect(() => {
    if (taskExecutionMode === 'executing' && currentTask && !taskExecuting) {
      executeTaskPipeline();
    } else if (taskExecutionMode === 'idle') {
      setTaskExecuting(false);
      setCurrentStep('idle');
      setStepProgress(0);
      setTaskError(null);
    }
  }, [taskExecutionMode, currentTask, taskExecuting, executeTaskPipeline]);

  // 监控 isProcessing 状态来更新执行步骤
  useEffect(() => {
    if (!taskExecuting || !currentTask) return;

    // isProcessing 从 true 变为 false，表示当前步骤完成
    // 由于我们使用的是自动选择模式，流程会连续执行
    // 我们需要根据 currentStep 来判断进度

    if (currentStep === 'detect' && !isProcessing) {
      // 检测完成，进入选择步骤
      setStepProgress(33);
      setCurrentStep('select');
    }
  }, [isProcessing, currentStep, taskExecuting, currentStep]);

  // 监听选择模式完成（通过 selectedDate 更新来判断选择完成）
  useEffect(() => {
    if (!taskExecuting || currentStep !== 'select') return;

    // 选择完成后（分割模式会自动执行），进入执行步骤
    // 由于是自动模式，选择完成后会立即进入分割
    const timer = setTimeout(() => {
      if (taskExecuting) {
        setStepProgress(66);
        setCurrentStep('segment');
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [currentStep, taskExecuting]);

  // 监听分割完成
  useEffect(() => {
    if (!taskExecuting || currentStep !== 'segment') return;

    const timer = setTimeout(() => {
      if (taskExecuting) {
        setStepProgress(90);
        setCurrentStep('execute');
      }
    }, 2000);

    return () => clearTimeout(timer);
  }, [currentStep, taskExecuting]);

  // 执行完成：调用 onTaskComplete
  useEffect(() => {
    if (!taskExecuting || currentStep !== 'execute') return;

    const timer = setTimeout(async () => {
      if (!currentTaskRef.current) return;

      // 如果有错误，标记任务失败
      if (taskError) {
        try {
          await fetch(`/api/tasks/${currentTaskRef.current.id}/fail`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error_msg: taskError })
          });
        } catch (e) {
          console.error('更新任务失败状态失败:', e);
        }
        setTaskExecuting(false);
        onTaskComplete(false, taskError);
        return;
      }

      // 更新后端任务状态为已完成
      try {
        await fetch(`/api/tasks/${currentTaskRef.current.id}/complete`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
      } catch (e) {
        console.error('更新任务完成状态失败:', e);
      }

      setStepProgress(100);
      setCurrentStep('complete');
      setTaskExecuting(false);

      // 调用父组件回调
      onTaskComplete(true);

      // 延迟后重置状态
      setTimeout(() => {
        setCurrentStep('idle');
        setStepProgress(0);
        setTaskError(null);
      }, 1500);
    }, 1500);

    return () => clearTimeout(timer);
  }, [currentStep, taskExecuting, taskError, onTaskComplete]);

  // 阶段 3 重构：detectCameras 返回 CameraSource[]
  //
  // CameraSource 合并策略：
  //   1. 优先用 bindingRegistry 显式绑定（deviceId ↔ opencvIndex）— 来自 withBindings=1 响应
  //   2. 没绑定则用 name 启发式匹配（向后兼容，保持原行为）
  //   3. 启发式匹配的项 boundByUser = false
  //   4. 仅 browser / opencv-webcam 类型可直连；realsense / orbbec / hikrobot 走 backend
  const detectCameras = useCallback(async () => {
    setIsDetectingCameras(true);
    try {
      // 请求用户授权（如果尚未授权）
      await navigator.mediaDevices.getUserMedia({ video: true }).then(stream => {
        stream.getTracks().forEach(track => track.stop());
      }).catch(() => {});

      const devices = await navigator.mediaDevices.enumerateDevices();
      const browserCameras = devices
        .filter(device => device.kind === 'videoinput')
        .filter(device => {
          // 21 关键词黑名单从 types/camera.ts 引入（阶段 3 迁移）
          return !isVirtualCamera(device.label || '', device.deviceId || '');
        });

      console.log('[CameraService] 浏览器相机列表:', browserCameras.map(d => ({ label: d.label, id: d.deviceId })));

      // 阶段 3 改造：拉 withBindings=1 合并 bindingRegistry 字段
      type BackendCam = {
        index: number;
        name: string;
        type: string;
        info: any;
        deviceId?: string | null;
        boundByUser?: boolean;
        cameraType?: string;
        serial?: string | null;
      };
      let openCvCameras: BackendCam[] = [];
      try {
        const resp = await fetch('/api/cameras?withBindings=1');
        const data = await resp.json();
        console.log('[CameraService] /api/cameras?withBindings=1 返回:', data);
        if (data.success && data.cameras) {
          openCvCameras = data.cameras;
        }
      } catch (e) {
        console.error('[CameraService] 获取后端相机列表失败:', e);
      }

      // 合并：优先用 bindingRegistry 显式绑定；fallback 用 name 启发式匹配
      const videoDevices: CameraSource[] = browserCameras.map((device, browserIndex) => {
        const browserLabel = device.label || `相机 ${browserIndex}`;
        const deviceId = device.deviceId || '';

        // 1) 优先：bindingRegistry 显式绑定
        let matched: BackendCam | undefined;
        let boundByUser = false;
        if (openCvCameras.length > 0) {
          // deviceId 精确匹配（来自 bindingRegistry）
          matched = openCvCameras.find(cv => cv.deviceId && cv.deviceId === deviceId);
          if (matched && matched.boundByUser) {
            boundByUser = true;
          } else {
            // 2) fallback：name 启发式匹配（与原逻辑一致）
            matched = openCvCameras.find(cvCam => {
              const cvName = (cvCam.name || '').toLowerCase();
              const brLabel = browserLabel.toLowerCase();
              return cvName.includes(brLabel) || brLabel.includes(cvName) ||
                cvName.split('-')[0].trim() === brLabel.split(' ')[0].trim();
            });
          }
        }

        if (matched) {
          console.log(
            `[CameraService] 匹配 ${boundByUser ? '显式' : '启发式'}: "${browserLabel}" -> ` +
            `index ${matched.index} (${matched.name}, type: ${matched.cameraType ?? matched.type})`
          );
        }

        const cameraType: CameraSource['type'] =
          (matched?.cameraType as CameraSource['type']) ||
          (matched?.type === 'realsense' ? 'realsense' : 'opencv-webcam');

        const result: CameraSource = {
          type: cameraType,
          label: browserLabel,
          deviceId: deviceId || undefined,
          opencvIndex: matched?.index ?? browserIndex,
          serial: matched?.info?.serial || matched?.serial || undefined,
          boundByUser,
        };
        return result;
      });

      console.log('[CameraService] 最终相机列表:', videoDevices);

      setAvailableCameras(videoDevices);
    } catch (error) {
      console.error('检测相机失败:', error);
      setAvailableCameras([]);
    }
    setIsDetectingCameras(false);
  }, []);

  // 组件挂载时自动检测相机
  useEffect(() => {
    detectCameras();
  }, [detectCameras]);

  // 当检测结果更新时，打印到控制台和工作台
  useEffect(() => {
    if (manualDetections && manualDetections.length > 0) {
      const debugData = {
        timestamp: new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
        detectionCount: manualDetections.length,
        detections: manualDetections
      };
      console.log('========== 目标检测结果 ==========');
      console.log('检测到的目标数量:', manualDetections.length);
      console.log('完整检测数据:', JSON.stringify(manualDetections, null, 2));
      console.table(manualDetections.map((d, i) => ({
        序号: i + 1,
        标签: d.label || '未知',
        类型: d.type || 'N/A',
        坐标: d.coords ? JSON.stringify(d.coords) : (d.polygon ? JSON.stringify(d.polygon) : 'N/A'),
        置信度: d.confidence ? `${(d.confidence * 100).toFixed(1)}%` : 'N/A'
      })));
      console.log('原始数据对象:', manualDetections);
      console.log('===================================');

      // 同时更新调试面板（如果需要）
      setDebugInfo({
        sentData: { detections: manualDetections },
        receivedData: null,
        timestamp: debugData.timestamp
      });
    }
  }, [manualDetections]);
  const imageContainerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [imageDisplaySize, setImageDisplaySize] = useState({ width: 0, height: 0 });
  // object-contain 的实际渲染区域（相对于容器）
  const [imageRenderRect, setImageRenderRect] = useState({ x: 0, y: 0, width: 0, height: 0, scale: 1 });

  const roleInfo = {
    admin: { icon: ShieldCheck, label: '系统管理员', color: 'var(--role-admin)', bg: 'var(--role-admin-bg)' },
    operator: { icon: UserCircle, label: '现场操作员', color: 'var(--role-operator)', bg: 'var(--role-operator-bg)' },
    engineer: { icon: Code2, label: '技术工程师', color: 'var(--role-engineer)', bg: 'var(--role-engineer-bg)' }
  };

  const currentRole = roleInfo[userRole];

  const handleSubModeClick = (modeId: string) => {
    handleModeChange(modeId as TaskMode);
    if (modeId !== '目标检测') {
      setIsModelSelectorOpen(false);
    }
    if (modeId !== '目标选择' && modeId !== '目标分割') {
      setIsSelectionModeOpen(false);
    }
    if (modeId !== '目标分割') {
      setIsSegmentMethodOpen(false);
    }
    if (modeId !== '姿态估计') {
      setIsPoseMethodOpen(false);
    }
    if (modeId !== '求逆解') {
      setIsIkMethodOpen(false);
    }
    if (modeId === '目标检测') {
      setIsModelSelectorOpen(true);
    }
    if (modeId === '目标选择') {
      setSelectionModeSource('目标选择');
      setIsSelectionModeOpen(true);
    }
    if (modeId === '目标分割') {
      setSelectionModeSource(null);
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(true);
    }
    if (modeId === '姿态估计') {
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(false);
      setIsPoseMethodOpen(true);
    }
    if (modeId === '求逆解') {
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(false);
      setIsPoseMethodOpen(false);
      setIsIkMethodOpen(true);
    }
  };

  // 统一处理选择模式选择：根据来源决定后续行为
  const handleSelectionModeSelectUnified = (modeId: SelectionMode) => {
    setSelectionMode(modeId);
    setIsSelectionModeOpen(false);
    // 如果是从目标分割进入的，选完后弹出分割方法选择
    if (selectionModeSource === '目标分割') {
      setIsSegmentMethodOpen(true);
    }
  };

  const handleSelectionModeQuit = () => {
    setIsSelectionModeOpen(false);
  };

  const isSegmentMethod = (value: string): value is SegmentMethod => {
    return ['SAM', 'GrabCut', 'Registration'].includes(value);
  };

  const handleSegmentMethodSelect = (methodId: string) => {
    if (isSegmentMethod(methodId)) {
      setSelectedSegmentMethod(methodId);
    } else {
      console.warn(`非法的分割方法：${methodId}，默认使用SAM`);
      setSelectedSegmentMethod('SAM');
    }
    setIsSegmentMethodOpen(false);
  };

  const handleSegmentMethodQuit = () => {
    setIsSegmentMethodOpen(false);
  };

  const isPoseMethod = (value: string): value is PoseMethod => {
    return value === 'ImageSimilarity';
  };

  const handlePoseMethodSelect = (methodId: string) => {
    if (isPoseMethod(methodId)) {
      setSelectedPoseMethod(methodId);
    } else {
      console.warn(`非法的姿态估计方法：${methodId}，默认使用图像相似性`);
      setSelectedPoseMethod('ImageSimilarity');
    }
    setIsPoseMethodOpen(false);
  };

  const handlePoseMethodQuit = () => {
    setIsPoseMethodOpen(false);
  };

  const handleIkMethodSelect = () => {
    setIsIkMethodOpen(false);
  };

  const handleIkMethodQuit = () => {
    setIsIkMethodOpen(false);
  };

  // 计算 object-contain 的实际渲染区域
  useEffect(() => {
    if (!isWaitingManualSelect || !imageContainerRef.current || !imageRef.current) return;

    const updateRenderRect = () => {
      const container = imageContainerRef.current;
      const img = imageRef.current;
      if (!container || !img || !img.naturalWidth || !img.naturalHeight) return;

      const containerW = container.clientWidth;
      const containerH = container.clientHeight;
      const imgW = img.naturalWidth;
      const imgH = img.naturalHeight;

      // object-contain 的缩放比例
      const scale = Math.min(containerW / imgW, containerH / imgH);
      const renderW = imgW * scale;
      const renderH = imgH * scale;
      // 居中偏移
      const offsetX = (containerW - renderW) / 2;
      const offsetY = (containerH - renderH) / 2;

      setImageRenderRect({ x: offsetX, y: offsetY, width: renderW, height: renderH, scale });
    };

    // 图像加载完成后计算
    if (imageRef.current.complete) {
      updateRenderRect();
    } else {
      imageRef.current.addEventListener('load', updateRenderRect);
    }

    // 窗口大小变化时重新计算
    window.addEventListener('resize', updateRenderRect);
    return () => {
      window.removeEventListener('resize', updateRenderRect);
      imageRef.current?.removeEventListener('load', updateRenderRect);
    };
  }, [isWaitingManualSelect, manualDetectImage]);

  // 将原始图像坐标转换为容器内的显示坐标
  const imageToDisplay = useCallback((imgX: number, imgY: number) => {
    return {
      x: imageRenderRect.x + imgX * imageRenderRect.scale,
      y: imageRenderRect.y + imgY * imageRenderRect.scale
    };
  }, [imageRenderRect]);

  // 从检测结果中提取OBB多边形顶点坐标 [[x1,y1], [x2,y2], ...]（原始图像坐标）
  const getDetectionPolygon = useCallback((det: any): number[][] => {
    if (det.type === 'box') {
      // box类型：转换为4个顶点
      const [x1, y1, x2, y2] = det.coords;
      return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    }
    // OBB 或 polygon 类型
    const polygonData = det.polygon || det.coords;
    if (!polygonData) return [];
    
    let pts: number[][] = [];
    if (Array.isArray(polygonData[0])) {
      // 嵌套数组格式 [[x1,y1], [x2,y2], ...]
      pts = polygonData as number[][];
    } else {
      // 扁平数组格式 [x1, y1, x2, y2, ...]
      const flat = polygonData as number[];
      for (let i = 0; i < flat.length - 1; i += 2) {
        pts.push([flat[i], flat[i + 1]]);
      }
    }

    return pts;
  }, []);

  // 从检测结果中提取边界框坐标 [x1, y1, x2, y2]（原始图像坐标）
  const getDetectionBBox = useCallback((det: any): number[] => {
    const pts = getDetectionPolygon(det);
    if (pts.length === 0) return [];
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }, [getDetectionPolygon]);

  // 将OBB多边形顶点坐标批量映射到显示坐标
  const polygonToDisplay = useCallback((pts: number[][]): string => {
    return pts.map(p => {
      const dp = imageToDisplay(p[0], p[1]);
      return `${dp.x},${dp.y}`;
    }).join(' ');
  }, [imageToDisplay]);

  // 处理手动选择：点击图像上的检测框
  const handleDetectionClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!manualDetections || !imageContainerRef.current) return;

    const container = imageContainerRef.current;
    const rect = container.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    // 遍历所有检测结果，检查点击是否在某个检测框内
    for (let i = 0; i < manualDetections.length; i++) {
      const det = manualDetections[i];
      const coords = getDetectionBBox(det);

      if (coords.length === 4) {
        const [x1, y1, x2, y2] = coords;
        // 将原始图像坐标映射到容器显示坐标
        const topLeft = imageToDisplay(x1, y1);
        const bottomRight = imageToDisplay(x2, y2);

        if (
          clickX >= topLeft.x && clickX <= bottomRight.x &&
          clickY >= topLeft.y && clickY <= bottomRight.y
        ) {
          handleManualSelect(i);
          return;
        }
      }
    }
  }, [manualDetections, handleManualSelect, getDetectionBBox, imageToDisplay]);

  const isDetectionModel = (value: string): value is DetectionModel => {
    return ['yolo26', 'XNet'].includes(value);
  };

  const handleModelSelect = (modelId: string) => {
    if (isDetectionModel(modelId)) {
      setSelectedDetectionModel(modelId);
    } else {
      console.warn(`非法的检测模型：${modelId}，默认使用yolo26`);
      setSelectedDetectionModel('yolo26');
    }
    setIsModelSelectorOpen(false);
  };

  const handleModelSelectorQuit = () => {
    setIsModelSelectorOpen(false);
  };

  const handleRunSystem = () => {
    handleStartSystem(selectedDetectionModel);
  };

  return (
    <div className="max-w-[1800px] mx-auto w-full h-full flex flex-col gap-6 px-6 text-slate-900 dark:text-slate-100">
      {/* 任务执行状态横幅 */}
      {taskExecutionMode !== 'idle' && currentTask && (
        <div className="shrink-0 bg-gradient-to-r from-indigo-600 to-violet-600 p-4 rounded-2xl text-white shadow-lg">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
                {taskExecutionMode === 'paused' ? <PauseCircle size={20} /> : <Activity size={20} />}
              </div>
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-black text-indigo-200 uppercase tracking-widest">
                    {taskExecutionMode === 'executing' ? '执行中' : '已暂停'}
                  </span>
                  <span className="px-2 py-0.5 bg-white/20 rounded text-xs font-bold">
                    {currentTask.type === 'grasp' ? '🔧 抓取任务' :
                     currentTask.type === 'place' ? '📦 堆叠任务' :
                     currentTask.type === 'inspect' ? '🔍 扫描任务' : '⏱️ 循环任务'}
                  </span>
                </div>
                <p className="text-sm font-bold">{currentTask.name}</p>
              </div>
            </div>

            {/* 执行步骤指示器 */}
            <div className="flex items-center gap-6">
              {['检测', '选择', '分割', '执行'].map((step, i) => {
                const stepKey = ['detect', 'select', 'segment', 'execute'][i];
                const isActive = currentStep === stepKey;
                const isPast = ['detect', 'select', 'segment', 'execute'].indexOf(currentStep) > i;
                return (
                  <div key={step} className="flex items-center gap-2">
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                      isActive ? 'bg-white text-indigo-600' :
                      isPast ? 'bg-emerald-400 text-white' :
                      'bg-white/30 text-white/70'
                    }`}>
                      {isPast ? <Check size={12} /> : i + 1}
                    </div>
                    <span className={`text-xs font-medium ${isActive ? 'text-white' : 'text-indigo-200'}`}>
                      {step}
                    </span>
                    {i < 3 && <ChevronRight size={12} className="text-indigo-300 ml-2" />}
                  </div>
                );
              })}
            </div>

            {/* 控制按钮 */}
            <div className="flex items-center gap-2">
              {taskExecutionMode === 'executing' ? (
                <button
                  onClick={onTaskPause}
                  className="px-4 py-2 bg-amber-500 hover:bg-amber-600 rounded-xl font-bold text-xs flex items-center gap-2 transition-colors"
                >
                  <PauseCircle size={14} /> 暂停
                </button>
              ) : (
                <button
                  onClick={onTaskResume}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 rounded-xl font-bold text-xs flex items-center gap-2 transition-colors"
                >
                  <Play size={14} /> 继续
                </button>
              )}
              <button
                onClick={onTaskCancel}
                className="px-4 py-2 bg-rose-500 hover:bg-rose-600 rounded-xl font-bold text-xs flex items-center gap-2 transition-colors"
              >
                <X size={14} /> 取消
              </button>
            </div>
          </div>

          {/* 进度条 */}
          <div className="mt-3 h-1.5 bg-white/20 rounded-full overflow-hidden">
            <motion.div
              className="h-full bg-white rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${stepProgress}%` }}
              transition={{ duration: 0.3 }}
            />
          </div>
        </div>
      )}

      {activeMonitorSub === 'algorithm' && (
        <div className="shrink-0 flex items-center justify-between bg-white dark:bg-slate-900 p-4 px-8 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40">
          <div className="flex items-center gap-6">
            <button
              onClick={handleRunSystem}
              disabled={isProcessing || (userRole === 'engineer' && systemMode === 'PRODUCTION')}
              className="flex items-center gap-3 px-8 py-3 bg-indigo-600 text-white rounded-2xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-600/20 text-xs disabled:opacity-70"
            >
              {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <Play size={16} fill="currentColor" />}
              {isProcessing ? processingLabel : (userRole === 'engineer' && systemMode === 'PRODUCTION') ? '生产模式下禁止执行' : '启动算法模块'}
            </button>

            <div className="w-px h-8 bg-slate-100 dark:bg-slate-800" />
            <div className="flex flex-col">
              <span className="text-xs font-black text-slate-300 dark:text-slate-500 uppercase tracking-widest leading-none mb-1.5">当前活跃节点</span>
              <div className="flex items-center gap-2">
                {activeExecutionMode === '全流程自动' ? <Zap size={14} className="text-amber-500 fill-amber-500" /> : <Cpu size={14} className="text-indigo-500" />}
                <span className="text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-tight italic leading-none">{activeExecutionMode}</span>
              </div>
            </div>
          </div>

          <button
            onClick={() => setShowEmergencyConfirm(true)}
            className="flex items-center gap-2 px-6 py-3 bg-rose-50 text-rose-600 border border-rose-100 rounded-2xl font-black text-xs hover:bg-rose-100 transition-all"
          >
            <Square size={12} fill="currentColor" /> 紧急中止
          </button>
        </div>
      )}

      <div className="flex-1 flex gap-6 min-h-0 relative">
            {/* 背景几何网格 */}
            <svg className="absolute inset-0 w-full h-full opacity-[0.04] pointer-events-none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="videoGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#64748b" strokeWidth="0.5"/>
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#videoGrid)" />
            </svg>
            {/* 角落光晕 */}
            <div className="absolute -top-20 -left-20 w-[300px] h-[300px] rounded-full blur-[100px] bg-indigo-200/20 pointer-events-none" />
            <div className="absolute -bottom-20 -right-20 w-[250px] h-[250px] rounded-full blur-[80px] bg-violet-200/20 pointer-events-none" />

            {/* 视频监控视图 */}
            {activeMonitorSub === 'video' && (
              <div className="flex-1 flex flex-col gap-6 bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-950 dark:to-slate-900 rounded-[2.5rem] p-6 overflow-visible relative">

                {/* 视频监控标题 */}
                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-6 py-3 self-start">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-200 dark:shadow-indigo-950/50">
                      <Video size={18} className="text-white" />
                    </div>
                    <div>
                      <h3 className="text-base font-black text-slate-800 dark:text-slate-100">视频监控</h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">实时画面预览</p>
                    </div>
                  </div>
                </div>

                {/* 阶段 3 引入：视频子页渲染模式选择器（整页统一切换） */}
                <div className="flex items-center justify-between gap-3 px-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-bold">
                    <span>渲染模式</span>
                  </div>
                  <CameraSourcePicker
                    value={videoCameraMode}
                    onChange={setVideoCameraMode}
                  />
                </div>

                {/* 双栏视频区域 */}
                <div className="flex-1 flex gap-6 items-start relative">
                  {/* 视频容器之间的装饰 */}
                  <div className="hidden md:flex flex-col items-center justify-center gap-4 py-8 absolute left-1/2 -translate-x-1/2 z-elevated">
                    <div className="w-px h-20 bg-gradient-to-b from-transparent via-indigo-300/60 to-transparent" />
                    <div className="w-3 h-3 rounded-full bg-gradient-to-br from-indigo-400 to-violet-500 shadow-lg shadow-indigo-400/50" />
                    <div className="w-px h-40 bg-gradient-to-b from-indigo-300/40 via-violet-300/60 to-indigo-300/40" />
                    <div className="w-2 h-2 rounded-full bg-gradient-to-br from-violet-400 to-purple-500 shadow-lg shadow-violet-400/30" />
                    <div className="w-px h-20 bg-gradient-to-b from-transparent via-violet-300/60 to-transparent" />
                  </div>

                  {/* 全局相机模块 */}
                  <div className="flex-1 flex flex-col gap-4 min-w-0">
                    {/* 选择器栏 */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-4 py-3 flex items-center justify-between relative">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--camera-global)' }}>
                          <Camera size={16} className="text-white" />
                        </div>
                        <div>
                          <span className="text-xs font-black text-slate-600 dark:text-slate-200 uppercase tracking-wider">全局相机</span>
                          <p className="text-xs text-slate-400 dark:text-slate-500">{availableCameras.find(c => c.opencvIndex === selectedGlobalCamera)?.label || '未选择'}</p>
                        </div>
                      </div>
                      <div className="relative inline-block">
                        <button
                          onClick={() => { setShowGlobalCameraSelector(!showGlobalCameraSelector); setShowLocalCameraSelector(false); }}
                          className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-950/40 text-slate-600 hover:text-emerald-600 dark:text-slate-300 dark:hover:text-emerald-300 transition-all text-xs font-bold border border-slate-200 dark:border-slate-700"
                        >
                          <Webcam size={12} />
                          {availableCameras.find(c => c.opencvIndex === selectedGlobalCamera)?.label || '选择相机'}
                        </button>
                        <AnimatePresence>
                          {showGlobalCameraSelector && (
                            <motion.div
                              initial={{ opacity: 0, y: -10 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -10 }}
                              className="absolute top-full right-0 z-dropdown mt-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-lg dark:shadow-slate-950/60 p-3 min-w-[160px]"
                            >
                              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center justify-between mb-2">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400">
                                    <Webcam size={10} className="text-emerald-500" />
                                    检测到 {availableCameras.length} 个
                                  </div>
                                  <button
                                    onClick={detectCameras}
                                    disabled={isDetectingCameras}
                                    className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-600 hover:bg-emerald-100"
                                  >
                                    {isDetectingCameras ? '...' : '刷新'}
                                  </button>
                                </div>
                                <div className="space-y-1 max-h-36 overflow-y-auto">
                                  {availableCameras.map((camera) => {
                                    const isUsedByLocal = selectedLocalCamera === camera.opencvIndex;
                                    const isDisabled = isUsedByLocal;
                                    return (
                                      <button
                                        key={camera.deviceId}
                                        disabled={isDisabled}
                                        onClick={() => {
                                          if (isDisabled) return;
                                          if (selectedGlobalCamera === camera.opencvIndex) {
                                            setSelectedGlobalCamera(-1);
                                            setShowGlobalCameraSelector(false);
                                          } else {
                                            setSelectedGlobalCamera(camera.opencvIndex);
                                            setShowGlobalCameraSelector(false);
                                          }
                                        }}
                                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-all ${
                                          selectedGlobalCamera === camera.opencvIndex
                                            ? 'bg-emerald-600 text-white'
                                            : isDisabled
                                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed opacity-50'
                                              : 'bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-950/40 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                        }`}
                                      >
                                        <Webcam size={12} className={selectedGlobalCamera === camera.opencvIndex ? 'text-emerald-200' : 'text-slate-400'} />
                                        <span className="text-xs font-bold truncate flex-1">{camera.label}</span>
                                        {isDisabled && <span className="text-xs text-amber-500">被占用</span>}
                                        {camera.type === 'realsense' && <span className="text-xs text-violet-500">RealSense</span>}
                                      </button>
                                    );
                                  })}
                                  {availableCameras.length === 0 && !isDetectingCameras && (
                                    <div className="text-center py-3 text-xs text-slate-400 font-bold">未检测到相机</div>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {/* 视频容器 */}
                    <div className="relative w-full aspect-[4/3] max-w-[800px] mx-auto overflow-hidden rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(16, 185, 129, 0.1)' }}>
                      {/* 四角装饰 */}
                      <div className={`absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 rounded-tl-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                      <div className={`absolute top-0 right-0 w-8 h-8 border-t-2 border-r-2 rounded-tr-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                      <div className={`absolute bottom-0 left-0 w-8 h-8 border-b-2 border-l-2 rounded-bl-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                      <div className={`absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 rounded-br-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />

                      <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center">
                        {(() => {
                          // 阶段 3 重构：直连 / 后端条件渲染
                          // 修 1 处隐藏 bug：cameraType 硬编码 "webcam" → 来自 source.type
                          const source = selectedGlobalCamera >= 0
                            ? availableCameras.find(c => c.opencvIndex === selectedGlobalCamera)
                            : undefined;
                          if (videoCameraMode === 'direct') {
                            return (
                              <BrowserCameraView
                                className="w-full h-full object-contain"
                                fallbackImage="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=1920"
                                deviceId={source?.deviceId}
                              />
                            );
                          }
                          // 后端分支：videoCameraMode 必然是 'backend'，releaseOnUnmount 恒为 false
                          return (
                            <CameraStreamV2
                              className="w-full h-full object-contain"
                              fallbackImage="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=1920"
                              cameraIndex={source?.opencvIndex ?? -1}
                              cameraType={toCameraStreamV2Type(source?.type ?? 'opencv-webcam') ?? 'webcam'}
                              serial={source?.serial}
                              streamType="color"
                              releaseOnUnmount={false}
                            />
                          );
                        })()}
                      </div>
                      <div className={`absolute top-4 left-4 right-4 flex items-center justify-between z-elevated transition-opacity duration-200 ${cameraOverlayVisibilityClass}`}>
                        <div className="px-3 py-2 rounded-xl bg-black/60 backdrop-blur-md text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg">
                          <Camera size={12} style={{ color: 'var(--camera-global)' }} />
                          <span>全局相机</span>
                        </div>
                        <div className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--camera-global)', boxShadow: '0 0 8px var(--camera-global)' }} />
                      </div>
                    </div>
                  </div>

                  {/* 局部相机模块 */}
                  <div className="flex-1 flex flex-col gap-4 min-w-0">
                    {/* 选择器栏 */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-4 py-3 flex items-center justify-between relative">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--camera-local)' }}>
                          <Camera size={16} className="text-white" />
                        </div>
                        <div>
                          <span className="text-xs font-black text-slate-600 dark:text-slate-200 uppercase tracking-wider">局部相机</span>
                          <p className="text-xs text-slate-400 dark:text-slate-500">{availableCameras.find(c => c.opencvIndex === selectedLocalCamera)?.label || '未选择'}</p>
                        </div>
                      </div>
                      <div className="relative inline-block">
                        <button
                          onClick={() => { setShowLocalCameraSelector(!showLocalCameraSelector); setShowGlobalCameraSelector(false); }}
                          className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 dark:bg-slate-800 dark:hover:bg-indigo-950/40 text-slate-600 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300 transition-all text-xs font-bold border border-slate-200 dark:border-slate-700"
                        >
                          <Webcam size={12} />
                          {availableCameras.find(c => c.opencvIndex === selectedLocalCamera)?.label || '选择相机'}
                        </button>
                        <AnimatePresence>
                          {showLocalCameraSelector && (
                            <motion.div
                              initial={{ opacity: 0, y: -10 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -10 }}
                              className="absolute top-full right-0 z-dropdown mt-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-lg dark:shadow-slate-950/60 p-3 min-w-[160px]"
                            >
                              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center justify-between mb-2">
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400">
                                    <Webcam size={10} className="text-indigo-500" />
                                    检测到 {availableCameras.length} 个
                                  </div>
                                  <button
                                    onClick={detectCameras}
                                    disabled={isDetectingCameras}
                                    className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-500 hover:bg-indigo-100"
                                  >
                                    {isDetectingCameras ? '...' : '刷新'}
                                  </button>
                                </div>
                                <div className="space-y-1 max-h-36 overflow-y-auto">
                                  {availableCameras.map((camera) => {
                                    const isUsedByGlobal = selectedGlobalCamera === camera.opencvIndex;
                                    const isDisabled = isUsedByGlobal;
                                    return (
                                      <button
                                        key={camera.deviceId}
                                        disabled={isDisabled}
                                        onClick={() => {
                                          if (isDisabled) return;
                                          if (selectedLocalCamera === camera.opencvIndex) {
                                            setSelectedLocalCamera(-1);
                                            setShowLocalCameraSelector(false);
                                          } else {
                                            setSelectedLocalCamera(camera.opencvIndex);
                                            // CameraSourceType → 'webcam' | 'realsense'
                                            setSelectedLocalCameraType(
                                              toCameraStreamV2Type(camera.type) ?? 'webcam'
                                            );
                                            setSelectedLocalCameraSerial(camera.serial);
                                            setShowLocalCameraSelector(false);
                                          }
                                        }}
                                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-all ${
                                          selectedLocalCamera === camera.opencvIndex
                                            ? 'bg-indigo-600 text-white'
                                            : isDisabled
                                              ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed opacity-50'
                                              : 'bg-white hover:bg-indigo-50 dark:bg-slate-900 dark:hover:bg-indigo-950/40 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                        }`}
                                      >
                                        <Webcam size={12} className={selectedLocalCamera === camera.opencvIndex ? 'text-indigo-200' : 'text-slate-400'} />
                                        <span className="text-xs font-bold truncate flex-1">{camera.label}</span>
                                        {isDisabled && <span className="text-xs text-amber-500">被占用</span>}
                                        {camera.type === 'realsense' && <span className="text-xs text-violet-500">RealSense</span>}
                                      </button>
                                    );
                                  })}
                                  {availableCameras.length === 0 && !isDetectingCameras && (
                                    <div className="text-center py-3 text-xs text-slate-400 font-bold">未检测到相机</div>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {/* 视频容器 */}
                    <div className="relative w-full aspect-[4/3] max-w-[800px] mx-auto overflow-hidden rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(124, 58, 237, 0.1)' }}>
                      {/* 四角装饰 */}
                      <div className={`absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 rounded-tl-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                      <div className={`absolute top-0 right-0 w-8 h-8 border-t-2 border-r-2 rounded-tr-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                      <div className={`absolute bottom-0 left-0 w-8 h-8 border-b-2 border-l-2 rounded-bl-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                      <div className={`absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 rounded-br-3xl z-decor transition-opacity duration-200 ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />

                      <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center">
                        {(() => {
                          // 阶段 3 重构：直连 / 后端条件渲染
                          const source = selectedLocalCamera >= 0
                            ? availableCameras.find(c => c.opencvIndex === selectedLocalCamera)
                            : undefined;
                          if (videoCameraMode === 'direct') {
                            return (
                              <BrowserCameraView
                                className="w-full h-full object-contain"
                                fallbackImage="https://images.unsplash.com/photo-1563206767-5b18f218e0de?auto=format&fit=crop&q=80&w=1920"
                                deviceId={source?.deviceId}
                              />
                            );
                          }
                          return (
                            <CameraStreamV2
                              className="w-full h-full object-contain"
                              fallbackImage="https://images.unsplash.com/photo-1563206767-5b18f218e0de?auto=format&fit=crop&q=80&w=1920"
                              cameraIndex={source?.opencvIndex ?? -1}
                              cameraType={toCameraStreamV2Type(source?.type ?? 'opencv-webcam') ?? 'webcam'}
                              serial={source?.serial}
                              streamType={selectedStreamType}
                              releaseOnUnmount={false}
                            />
                          );
                        })()}
                      </div>
                      <div className={`absolute top-4 left-4 right-4 flex items-center justify-between z-elevated transition-opacity duration-200 ${cameraOverlayVisibilityClass}`}>
                        <div className="px-3 py-2 rounded-xl bg-black/60 backdrop-blur-md text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg">
                          <Camera size={12} style={{ color: 'var(--camera-local)' }} />
                          <span>局部相机</span>
                        </div>
                        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--camera-local)', boxShadow: '0 0 8px var(--camera-local)' }} />
                      </div>
                    </div>
                  </div>
                </div>
          </div>
        )}

        {/* 算法监控视图 */}
        {activeMonitorSub === 'algorithm' && (
          <>
            <div className="w-[440px] shrink-0 flex flex-col bg-slate-50/50 dark:bg-slate-950 rounded-[3.5rem] border border-slate-200 dark:border-slate-800 shadow-inner dark:shadow-slate-950 overflow-hidden">
              <div className="px-8 py-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-4">
                <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-200 dark:shadow-indigo-950/50">
                  <Cpu size={28} />
                </div>
                <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 tracking-tight italic uppercase">系统当前配置</h2>
              </div>

              <div className="flex-1 flex flex-col gap-6 overflow-y-auto p-6">
                {/* 右侧算法模块抽屉展开后，左侧示教器只是背景配置卡片，需要和其他背景内容一起降亮虚化，避免被误认为当前操作焦点。 */}
                <div className={`bg-white dark:bg-slate-900 p-6 rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-xl dark:shadow-slate-950/50 flex flex-col gap-6 relative overflow-hidden group shrink-0 min-h-[400px] transition-all duration-300 ${
                  isDrawerOpen ? 'opacity-35 grayscale blur-[2px]' : ''
                }`}>
                   <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-500/5 rounded-full blur-3xl -mr-16 -mt-16" />

                   <div className="flex items-center justify-between relative z-elevated">
                     <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-3">
                       <Gamepad2 size={14} className="text-indigo-600" /> 示教器
                     </h3>
                     <div className="flex items-center gap-2">
                       {robotConnected === null ? (
                         <>
                           <div className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                           <span className="text-xs font-black text-amber-600 uppercase tracking-tighter">连接中...</span>
                         </>
                       ) : robotConnected ? (
                         <>
                           <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]" />
                           <span className="text-xs font-black text-emerald-600 uppercase tracking-tighter">在线</span>
                         </>
                       ) : (
                         <>
                           <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                           <span className="text-xs font-black text-slate-500 uppercase tracking-tighter">离线</span>
                         </>
                       )}
                     </div>
                   </div>

                   <div className="bg-slate-50 dark:bg-slate-950 rounded-3xl p-5 border border-slate-200 dark:border-slate-800 flex flex-col gap-5 relative z-elevated flex-1">
                      <div className="h-64 relative">
                        <RobotModel3D joints={joints} />
                      </div>
                   </div>
                </div>

                <div className="bg-white dark:bg-slate-900 p-4 rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 flex flex-col gap-4 relative">
                  <div className="flex items-center justify-between px-2 relative">
                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                      <Activity size={14} className="text-indigo-600" /> 全局相机
                    </h3>
                    <div className="flex items-center gap-2 relative">
                      <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <button
                        onClick={() => { setShowGlobalCameraSelector(!showGlobalCameraSelector); setShowLocalCameraSelector(false); }}
                        title={availableCameras.find(c => c.opencvIndex === selectedGlobalCamera)?.label || '选择相机'}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-500 hover:text-indigo-600 transition-all text-xs font-bold uppercase tracking-wider max-w-[180px]"
                      >
                        <Webcam size={11} className="shrink-0" />
                        <span className="truncate">
                          {availableCameras.find(c => c.opencvIndex === selectedGlobalCamera)?.label || '选择相机'}
                        </span>
                      </button>
                      {showGlobalCameraSelector && (
                        <div className="absolute top-full right-0 z-dropdown mt-2 p-2.5 rounded-2xl bg-white border border-slate-200 shadow-xl min-w-[200px] max-w-[320px]">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2 text-xs font-black text-slate-400 uppercase tracking-widest">
                              <Webcam size={12} className="text-indigo-500" />
                              检测到 {availableCameras.length} 个
                            </div>
                            <button
                              onClick={detectCameras}
                              disabled={isDetectingCameras}
                              className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-500 text-xs font-bold uppercase tracking-wider transition-all"
                            >
                              <Search size={10} className={isDetectingCameras ? 'animate-spin' : ''} />
                              {isDetectingCameras ? '...' : '刷新'}
                            </button>
                          </div>
                          <div className="space-y-1.5 max-h-32 overflow-y-auto">
                            {availableCameras.map((camera) => {
                              const isUsedByLocal = selectedLocalCamera === camera.opencvIndex;
                              const isUsedByGlobal = selectedGlobalCamera === camera.opencvIndex;
                              const isDisabled = isUsedByLocal;

                              return (
                                <button
                                  key={camera.deviceId}
                                  disabled={isDisabled}
                                  onClick={() => {
                                    if (isDisabled) return;
                                    if (selectedGlobalCamera === camera.opencvIndex) {
                                      setSelectedGlobalCamera(-1);
                                      setShowGlobalCameraSelector(false);
                                    } else {
                                      setSelectedGlobalCamera(camera.opencvIndex);
                                      setShowGlobalCameraSelector(false);
                                    }
                                  }}
                                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition-all ${
                                    isUsedByGlobal
                                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200'
                                      : isDisabled
                                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                                        : 'bg-white hover:bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <Webcam size={13} className={`shrink-0 ${isUsedByGlobal ? 'text-indigo-200' : isDisabled ? 'text-slate-300' : 'text-slate-400'}`} />
                                  <div className="flex-1 min-w-0">
                                    <div className={`text-xs font-bold truncate flex items-center gap-2 ${isUsedByGlobal ? '' : isDisabled ? 'text-slate-400' : 'text-slate-700'}`}>
                                      <span className="truncate">{camera.label}</span>
                                      {isDisabled && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-600 shrink-0">被占用</span>
                                      )}
                                    </div>
                                    <div className={`text-[10px] font-medium truncate ${isUsedByGlobal ? 'text-indigo-200' : 'text-slate-400'}`}>
                                      {camera.deviceId.slice(0, 8)}
                                    </div>
                                  </div>
                                  {isUsedByGlobal && <Check size={12} className="text-indigo-200 shrink-0" />}
                                </button>
                              );
                            })}
                            {availableCameras.length === 0 && !isDetectingCameras && (
                              <div className="text-center py-4 text-xs text-slate-400 font-bold">未检测到相机</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <CameraStreamV2
                    className="aspect-video rounded-[2rem]"
                    fallbackImage="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
                    cameraIndex={selectedGlobalCamera}
                    cameraType={selectedLocalCameraType}
                    serial={selectedLocalCameraSerial}
                    streamType={selectedStreamType}
                  />
                </div>

                <div className="bg-white p-4 rounded-[2.5rem] border border-slate-200 shadow-sm flex flex-col gap-4 relative">
                  <div className="flex items-center justify-between px-2 relative">
                    <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                      <Activity size={14} className="text-indigo-600" /> 局部相机
                    </h3>
                    <div className="flex items-center gap-2 relative">
                      <div className="w-2 h-2 rounded-full bg-indigo-500" />
                      <button
                        onClick={() => { setShowLocalCameraSelector(!showLocalCameraSelector); setShowGlobalCameraSelector(false); }}
                        title={availableCameras.find(c => c.opencvIndex === selectedLocalCamera)?.label || '选择相机'}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-500 hover:text-indigo-600 transition-all text-xs font-bold uppercase tracking-wider max-w-[180px]"
                      >
                        <Webcam size={11} className="shrink-0" />
                        <span className="truncate">
                          {availableCameras.find(c => c.opencvIndex === selectedLocalCamera)?.label || '选择相机'}
                        </span>
                      </button>
                      {showLocalCameraSelector && (
                        <div className="absolute top-full right-0 z-dropdown mt-2 p-2.5 rounded-2xl bg-white border border-slate-200 shadow-xl min-w-[200px] max-w-[320px]">
                          <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2 text-xs font-black text-slate-400 uppercase tracking-widest">
                              <Webcam size={12} className="text-indigo-500" />
                              检测到 {availableCameras.length} 个
                            </div>
                            <button
                              onClick={detectCameras}
                              disabled={isDetectingCameras}
                              className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-500 text-xs font-bold uppercase tracking-wider transition-all"
                            >
                              <Search size={10} className={isDetectingCameras ? 'animate-spin' : ''} />
                              {isDetectingCameras ? '...' : '刷新'}
                            </button>
                          </div>
                          <div className="space-y-1.5 max-h-32 overflow-y-auto">
                            {availableCameras.map((camera) => {
                              const isUsedByGlobal = selectedGlobalCamera === camera.opencvIndex;
                              const isUsedByLocal = selectedLocalCamera === camera.opencvIndex;
                              const isDisabled = isUsedByGlobal;

                              return (
                                <button
                                  key={camera.deviceId}
                                  disabled={isDisabled}
                                  onClick={() => {
                                    if (isDisabled) return;
                                    if (selectedLocalCamera === camera.opencvIndex) {
                                      setSelectedLocalCamera(-1);
                                      setShowLocalCameraSelector(false);
                                    } else {
                                      setSelectedLocalCamera(camera.opencvIndex);
                                      setSelectedLocalCameraType(
                                        toCameraStreamV2Type(camera.type) ?? 'webcam'
                                      );
                                      setSelectedLocalCameraSerial(camera.serial);
                                      setShowLocalCameraSelector(false);
                                    }
                                  }}
                                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition-all ${
                                    isUsedByLocal
                                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200'
                                      : isDisabled
                                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                                        : 'bg-white hover:bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <Webcam size={13} className={`shrink-0 ${isUsedByLocal ? 'text-indigo-200' : isDisabled ? 'text-slate-300' : 'text-slate-400'}`} />
                                  <div className="flex-1 min-w-0">
                                    <div className={`text-xs font-bold truncate flex items-center gap-2 ${isUsedByLocal ? '' : isDisabled ? 'text-slate-400' : 'text-slate-700'}`}>
                                      <span className="truncate">{camera.label}</span>
                                      {isDisabled && (
                                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-600 shrink-0">被占用</span>
                                      )}
                                    </div>
                                    <div className={`text-[10px] font-medium truncate ${isUsedByLocal ? 'text-indigo-200' : 'text-slate-400'}`}>
                                      {camera.deviceId.slice(0, 8)}
                                    </div>
                                  </div>
                                  {isUsedByLocal && <Check size={12} className="text-indigo-200 shrink-0" />}
                                </button>
                              );
                            })}
                            {availableCameras.length === 0 && !isDetectingCameras && (
                              <div className="text-center py-4 text-xs text-slate-400 font-bold">未检测到相机</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <CameraStreamV2
                    className="aspect-video rounded-[2rem]"
                    fallbackImage="https://images.unsplash.com/photo-1563206767-5b18f218e0de?auto=format&fit=crop&q=80&w=800"
                    cameraIndex={selectedLocalCamera}
                    cameraType={selectedLocalCameraType}
                    serial={selectedLocalCameraSerial}
                    streamType={selectedStreamType}
                  />
                </div>
              </div>
            </div>

            <div className="flex-1 flex flex-col bg-white rounded-[3.5rem] border border-slate-200 shadow-[0_40px_100px_rgba(0,0,0,0.03)] overflow-hidden">
          <div className="shrink-0 px-10 py-8 border-b border-slate-50 bg-gradient-to-r from-slate-50 to-white flex items-center justify-between">
             <div className="flex items-center gap-6">
                <div className="w-14 h-14 bg-indigo-600 text-white rounded-2xl shadow-xl shadow-indigo-100 flex items-center justify-center">
                  <Trello size={28} />
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-800 tracking-tighter uppercase italic leading-none mb-2">算法执行模块结果</h2>
                  <div className="flex items-center gap-4">
                     <div className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                        <Boxes size={14} className="text-indigo-400" /> Modular_Sequence
                     </div>
                     <div className="w-1 h-1 rounded-full bg-slate-200" />
                      <div className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                        <Clock size={14} /> Sync: {currentBjTime} (BJ)
                      </div>
                  </div>
                </div>
             </div>

             {/* v2.3.1:去掉 z-elevated 释放 stacking context,让 popover 跳出到 MonitorView 根上下文,避免被 scrim(z=75)遮 */}
             <div className="flex items-center gap-6 bg-white p-2 pl-6 pr-3 rounded-2xl border border-slate-200 shadow-sm group hover:border-indigo-400 transition-all relative">
                <div className="flex flex-col items-start mr-2">
                   <span className="text-[10px] font-black text-slate-300 uppercase leading-none mb-1 tracking-[0.2em]">History</span>
                   <span className="text-[10px] font-black text-slate-600 uppercase">溯源记录</span>
                </div>
                
                <div className="flex items-center gap-3 relative">
                  <div ref={historyPanelRef} className="relative inline-block">
                    <span className="text-[10px] font-black text-rose-400 uppercase leading-none mb-1 tracking-widest block">Active_Time</span>
                    <button
                      onClick={() => setIsHistoryPanelOpen(!isHistoryPanelOpen)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-black transition-all bg-rose-50 text-rose-500 hover:bg-rose-100 border border-rose-100 min-w-[116px] justify-between"
                    >
                      <Calendar size={9} />
                      <span>{historyTriggerLabel}</span>
                      <ChevronDown size={8} className={`transition-transform duration-200 ${isHistoryPanelOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {/* 历史时间下拉列表 - 与Active_Time按钮左边缘对齐 */}
                    <AnimatePresence>
                      {isHistoryPanelOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.15 }}
                          className="absolute top-[calc(100%+8px)] left-0 bg-white rounded-xl border border-slate-200 shadow-xl shadow-slate-200/50 z-overlay-content overflow-hidden min-w-[146px]"
                        >
                          <div className="max-h-[240px] overflow-y-auto custom-scrollbar py-1">
                            {isHistoryLoading ? (
                              <div className="px-2 py-3 text-center text-[10px] text-rose-300 font-bold">正在加载时间...</div>
                            ) : historyTimeOptions.length > 0 ? (
                              historyTimeOptions.map(timestamp => (
                                <button
                                  key={timestamp}
                                  onClick={() => {
                                    loadHistoryTime(timestamp);
                                    setIsHistoryPanelOpen(false);
                                  }}
                                  className={`w-full text-left px-2 py-1.5 text-[10px] font-black transition-all flex items-center justify-between gap-2 ${
                                    selectedHistoryTime === timestamp
                                      ? 'bg-rose-600 text-white'
                                      : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
                                  }`}
                                >
                                  <span>{formatHistoryTime(timestamp)}</span>
                                  {selectedHistoryTime === timestamp && <CheckCircle2 size={8} />}
                                </button>
                              ))
                            ) : !isHistoryDefault || activeDates.length === 0 ? (
                              <div className="px-2 py-3 text-center text-[10px] text-slate-300 font-bold">暂无历史时间</div>
                            ) : (
                              activeDates.map(date => (
                                <button
                                  key={date}
                                  onClick={() => {
                                    loadHistoryDate(date);
                                    setIsHistoryPanelOpen(false);
                                  }}
                                  className={`w-full text-left px-2 py-1.5 text-[10px] font-black transition-all flex items-center justify-between ${
                                    selectedDate === date
                                      ? 'bg-rose-600 text-white'
                                      : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
                                  }`}
                                >
                                  <span>{date}</span>
                                  {selectedDate === date && <CheckCircle2 size={8} />}
                                </button>
                              ))
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="w-px h-6 bg-slate-100 mx-2" />

                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => {
                      loadHistoryDate(e.target.value);
                      // 切换右侧日期后，关闭左侧时间下拉，避免两个日期入口同时展开造成遮挡。
                      setIsHistoryPanelOpen(false);
                    }}
                    className={`bg-slate-50 text-[10px] font-black outline-none px-3 py-1 rounded-xl border cursor-pointer transition-all ${
                      activeDates.includes(selectedDate)
                        ? 'text-rose-600 border-rose-200 bg-rose-50/50'
                        : 'text-indigo-600 border-slate-100 hover:bg-indigo-50'
                    }`}
                  />

                  <button
                    type="button"
                    onClick={() => {
                      resetHistoryView();
                      setIsHistoryPanelOpen(false);
                    }}
                    disabled={isHistoryDefault}
                    title="恢复默认状态"
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-all ${
                      isHistoryDefault
                        ? 'text-slate-300 border-slate-100 bg-slate-50 cursor-not-allowed'
                        : 'text-slate-500 border-slate-200 bg-white hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50'
                    }`}
                  >
                    <RotateCcw size={13} />
                  </button>
                </div>
             </div>
          </div>
          
          <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 sm:p-8 lg:p-10">
            <div className="flex flex-nowrap gap-4 sm:gap-8 lg:gap-10 h-full items-start min-w-0">
              <AnimatePresence mode="popLayout">
                {displayResults.map((res, idx) => (
                  <motion.div
                    key={res.mode}
                    initial={{ opacity: 0, scale: 0.95, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ delay: idx * 0.04, type: 'spring', stiffness: 100 }}
                    className={`w-[calc(100vw-2rem)] max-w-[390px] sm:w-[360px] lg:w-[400px] h-full max-h-[400px] sm:max-h-[480px] lg:max-h-[540px] rounded-2xl sm:rounded-[3rem] lg:rounded-[3.5rem] overflow-hidden shrink-0 flex flex-col border transition-all duration-500 ${
                      res.status === 'pending'
                        ? 'bg-slate-50/50 border-slate-100 opacity-30 grayscale blur-[1px]'
                        : res.status === 'failed'
                        ? 'bg-white border-red-300 shadow-sm hover:shadow-2xl hover:border-red-400 group'
                        : 'bg-white border-slate-200 shadow-sm hover:shadow-2xl hover:border-indigo-400 group'
                    }`}
                  >
                    <div className="h-44 sm:h-56 bg-slate-900 relative shrink-0 overflow-hidden">
                      <img
                        src={res.img}
                        onError={(event) => {
                          const img = event.currentTarget;
                          if (img.dataset.fallbackApplied === '1') return;
                          img.dataset.fallbackApplied = '1';
                          img.src = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`
                            <svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">
                              <rect width="960" height="540" fill="#0f172a"/>
                              <rect x="72" y="76" width="816" height="388" rx="32" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.18)" stroke-width="2"/>
                              <text x="118" y="190" fill="#fca5a5" font-family="Arial, sans-serif" font-size="30" font-weight="800" letter-spacing="4">IMAGE LOAD FAILED</text>
                              <text x="118" y="270" fill="#ffffff" font-family="Arial, sans-serif" font-size="44" font-weight="800">${res.mode}</text>
                              <text x="118" y="330" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="24" font-weight="700">结果图地址无效，已拦截空白显示。</text>
                            </svg>
                          `)}`;
                        }}
                        className="w-full h-full object-cover transition-all duration-1000 opacity-60 group-hover:opacity-100 group-hover:scale-110"
                        alt={res.mode}
                      />
                      <div className="absolute top-4 sm:top-6 left-4 sm:left-6 w-10 sm:w-12 h-10 sm:h-12 rounded-2xl bg-black/40 backdrop-blur-3xl border border-white/20 flex flex-col items-center justify-center text-white shadow-2xl">
                         <span className="text-xs sm:text-sm font-black opacity-40 leading-none mb-0.5 sm:mb-1">NODE</span>
                         <span className="text-sm sm:text-base font-black italic">{idx + 1 < 10 ? `0${idx + 1}` : idx + 1}</span>
                      </div>
                      <div className={`absolute bottom-4 sm:bottom-6 left-4 sm:left-6 px-3 sm:px-5 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs sm:text-sm font-black uppercase tracking-[0.15em] sm:tracking-[0.2em] border backdrop-blur-3xl shadow-xl transition-all ${
                        res.status === 'completed' ? 'bg-emerald-500 text-white border-emerald-400' :
                        res.status === 'failed' ? 'bg-red-500 text-white border-red-400' :
                        'bg-slate-800/80 text-slate-500 border-white/5'
                      }`}>
                        {res.status === 'completed' ? '成功' : res.status === 'failed' ? '失败' : '等待'}
                      </div>
                    </div>

                    <div className="p-4 sm:p-6 lg:p-8 flex-1 flex flex-col justify-between bg-white overflow-y-auto min-w-0">
                      <div>
                        <div className="flex flex-wrap justify-between items-start gap-3 mb-3 sm:mb-4">
                           <div className="min-w-0 flex-1 basis-[180px]">
                              <h4 className="text-base sm:text-lg lg:text-xl font-black text-slate-800 tracking-tighter leading-tight mb-1 sm:mb-2 uppercase italic break-words">{res.mode}</h4>
                              <p className="text-xs sm:text-sm lg:text-base font-black text-indigo-400 uppercase tracking-[0.15em] sm:tracking-[0.2em] lg:tracking-[0.3em] break-words">Algorithm_Node</p>
                           </div>
                           <div className="flex flex-col items-end shrink-0 max-w-full">
                              <span className="text-xs sm:text-sm lg:text-base font-black text-slate-400 bg-slate-50 px-2 lg:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl border border-slate-100 flex items-center gap-1 whitespace-nowrap">
                                <Clock size={10} className="sm:w-[12px] lg:w-[14px] shrink-0" /> {res.time}
                              </span>
                              <span className="text-xs sm:text-xs lg:text-sm font-black text-slate-300 uppercase tracking-normal mt-0.5 sm:mt-1 break-words text-right">Beijing_Time</span>
                           </div>
                        </div>

                        <div className={`p-3 sm:p-4 lg:p-5 rounded-xl sm:rounded-2xl border transition-all duration-300 overflow-y-auto min-w-0 ${
                          res.status === 'pending'
                            ? 'bg-slate-100/50 border-slate-200 text-slate-300'
                            : 'bg-gradient-to-br from-slate-50 to-indigo-50/30 border-indigo-100/80 text-indigo-900 shadow-sm'
                        }`}>
                           <div className="text-xs sm:text-sm lg:text-base font-black uppercase tracking-[0.1em] sm:tracking-[0.15em] lg:tracking-[0.2em] mb-2 sm:mb-3 opacity-40 flex items-center gap-1 sm:gap-1.5">
                             <span className="w-1 h-1 rounded-full bg-current animate-pulse shadow-[0_0_6px_currentColor]" />
                             Metrics
                           </div>
                           {res.status === 'pending' ? (
                             <p className="text-sm sm:text-base md:text-lg font-bold italic opacity-50">{res.metric}</p>
                           ) : (
                             <div className="flex flex-col gap-2 sm:gap-3">
                               {res.metric.split('|').map((item: string, mIdx: number) => {
                                 const parts = item.trim().split(':');
                                 const rawKey = parts[0]?.trim() || '';
                                 const key = normalizeMetricKey(res.mode, rawKey, mIdx);
                                 const value = parts.slice(1).join(':').trim() || '';
                                 const isPercent = value.includes('%');
                                 const numVal = parseFloat(value);
                                 const hasNumber = !isNaN(numVal);
                                 
                                 // 根据指标类型分配颜色
                                 const colorMap: Record<string, string> = {
                                   '置信度': 'from-emerald-400 to-emerald-500',
                                   '耗时': 'from-amber-400 to-orange-500',
                                   '模型': 'from-indigo-400 to-violet-500',
                                   '检测模型': 'from-indigo-400 to-violet-500',
                                   '分割方法': 'from-violet-400 to-purple-500',
                                   'Mask面积': 'from-cyan-400 to-blue-500',
                                   '选中目标': 'from-rose-400 to-pink-500',
                                   '手动选中': 'from-rose-400 to-pink-500',
                                   '选择模式': 'from-amber-400 to-orange-500',
                                   '相似度': 'from-fuchsia-400 to-pink-500',
                                   '位置': 'from-sky-400 to-cyan-500',
                                   'RZ': 'from-purple-400 to-indigo-500',
                                   '估计方法': 'from-indigo-400 to-blue-500',
                                 };
                                 const barColor = colorMap[key] || 'from-slate-300 to-slate-400';
                                 const dotColorMap: Record<string, string> = {
                                   '置信度': 'bg-emerald-400',
                                   '耗时': 'bg-amber-400',
                                   '模型': 'bg-indigo-400',
                                   '检测模型': 'bg-indigo-400',
                                   '分割方法': 'bg-violet-400',
                                   'Mask面积': 'bg-cyan-400',
                                   '选中目标': 'bg-rose-400',
                                   '手动选中': 'bg-rose-400',
                                   '选择模式': 'bg-amber-400',
                                   '相似度': 'bg-fuchsia-400',
                                   '位置': 'bg-sky-400',
                                   'RZ': 'bg-purple-400',
                                   '估计方法': 'bg-indigo-400',
                                 };
                                 const dotColor = dotColorMap[key] || 'bg-slate-400';

                                 return (
                                  <div key={mIdx} className="flex flex-col gap-1 sm:gap-1.5 min-w-0">
                                    <div className="flex items-start gap-1 sm:gap-1.5 min-w-0">
                                      <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-400 flex items-center gap-1 shrink-0 pt-0.5">
                                        <span className={`w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full ${dotColor}`} />
                                        {key}
                                      </span>
                                      <span className="text-xs sm:text-sm text-slate-300 shrink-0 pt-0.5">:</span>
                                      <span className="text-sm sm:text-base font-black text-slate-700 tracking-tight break-words [overflow-wrap:anywhere] min-w-0">{value}</span>
                                    </div>
                                     {isPercent && hasNumber && (
                                       <div className="w-full h-0.5 sm:h-1 bg-slate-100 rounded-full overflow-hidden">
                                         <div
                                           className={`h-full bg-gradient-to-r ${barColor} rounded-full transition-all duration-700`}
                                           style={{ width: `${Math.min(numVal, 100)}%` }}
                                         />
                                       </div>
                                     )}
                                   </div>
                                 );
                               })}
                             </div>
                           )}
                        </div>
                      </div>
                      
                      {res.status === 'completed' && (
                        <div className="flex items-center justify-between pt-3 sm:pt-4 md:pt-6 border-t border-slate-50 mt-3 sm:mt-4">
                           <div className="flex items-center gap-2 sm:gap-3 text-emerald-600">
                              <CheckCircle2 size={16} className="sm:w-[20px]" />
                              <span className="text-xs sm:text-sm font-black uppercase tracking-widest">已保存</span>
                           </div>
                           <Maximize2
                             size={16}
                             className="text-slate-200 group-hover:text-indigo-600 cursor-pointer transition-all hover:scale-125"
                             onClick={() => setZoomedResultId(res.id)}
                           />
                        </div>
                      )}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
              <div className="w-64 shrink-0 flex flex-col items-center justify-center gap-10 opacity-5">
                 <div className="w-1.5 h-80 bg-indigo-500 rounded-full" />
                 <span className="text-sm font-black text-indigo-600 uppercase tracking-[0.8em] [writing-mode:vertical-lr] italic">End_Of_Flow</span>
              </div>
            </div>
          </div>
        </div>
      </>
      )}
      </div>

      {activeMonitorSub === 'algorithm' && (
      <div className="fixed top-0 right-0 h-full pointer-events-none">
        <AnimatePresence>
          {!isDrawerOpen && userRole !== 'operator' ? (
            <motion.button
              initial={{ x: 20, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 20, opacity: 0 }}
              onClick={() => setIsDrawerOpen(true)}
              className="absolute top-1/2 -translate-y-1/2 right-0 w-12 h-56 bg-[#0F172A] text-white rounded-l-[3rem] flex flex-col items-center justify-center border-l-4 border-indigo-500 shadow-2xl pointer-events-auto hover:w-16 transition-all group z-floating-rail"
            >
              <ChevronLeft size={24} className="mb-4 group-hover:-translate-x-1 transition-transform" />
              <span className="[writing-mode:vertical-lr] text-xs font-black uppercase tracking-[0.6em] opacity-40">算法模块</span>
            </motion.button>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {isDrawerOpen && userRole !== 'operator' ? (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsDrawerOpen(false)}
                className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm pointer-events-auto z-overlay-scrim"
              />
              <motion.div
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                className="absolute top-0 right-0 h-full w-[500px] bg-[#0F172A] border-l border-slate-800 shadow-2xl flex flex-col pointer-events-auto p-16 z-overlay-drawer overflow-hidden"
              >
                <div className="flex items-center justify-between mb-16">
                   <div>
                     <h4 className="text-white font-black text-2xl tracking-tighter uppercase italic leading-none mb-3">推理节点序列配置</h4>
                     <p className="text-slate-500 font-bold text-xs uppercase tracking-[0.3em]">Modular_Execution_Config</p>
                   </div>
                   <button 
                     onClick={() => setIsDrawerOpen(false)}
                     className="p-4 text-slate-500 hover:text-white bg-white/5 rounded-3xl transition-all hover:bg-indigo-600"
                   >
                     <ChevronRight size={28} />
                   </button>
                </div>

                <div className="flex-1 overflow-y-auto overflow-x-hidden pr-4 space-y-6">
                  <button 
                    onClick={() => handleModeChange('全流程自动')}
                    className={`w-full relative p-8 rounded-[3rem] border-2 transition-all duration-500 flex flex-col gap-6 overflow-hidden ${
                      taskMode === '全流程自动' 
                        ? 'bg-gradient-to-br from-indigo-600 to-indigo-800 border-indigo-400 scale-[1.02]' 
                        : 'bg-white/5 border-white/10 hover:border-indigo-500 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-6 relative z-elevated">
                      <div className={`w-18 h-18 rounded-[2rem] flex items-center justify-center shadow-2xl transition-all duration-500 ${
                        taskMode === '全流程自动' ? 'bg-white text-indigo-600 rotate-12' : 'bg-slate-800 text-slate-400 group-hover:text-indigo-400'
                      }`}>
                        <Zap size={36} className={taskMode === '全流程自动' ? 'fill-current' : ''} />
                      </div>
                      <div className="text-left min-w-0">
                         <span className={`text-xl font-black uppercase tracking-tight italic block leading-none mb-2 truncate ${taskMode === '全流程自动' ? 'text-white' : 'text-slate-200'}`}>全流程自动推理模式</span>
                         <span className={`text-xs font-bold uppercase tracking-[0.2em] block truncate ${taskMode === '全流程自动' ? 'text-indigo-100' : 'text-slate-500'}`}>Full_Lifecycle_Automation</span>
                      </div>
                    </div>
                    <p className={`text-left text-sm font-medium leading-relaxed relative z-elevated ${taskMode === '全流程自动' ? 'text-white/80' : 'text-slate-500'}`}>
                       启动全智能协同调度，自动化串联 12 个算法节点，完成从视觉感知到机械执行的全流程抓取任务。
                    </p>
                  </button>

                  <div className="grid grid-cols-1 gap-4">
                    {subModes.map((mode) => (
                      <React.Fragment key={mode.id}>
                        {mode.id === '目标检测' ? (
                          <>
                            <button 
                              onClick={() => handleSubModeClick(mode.id)} 
                              className={`w-full flex items-center gap-6 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id 
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]' 
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {mode.id}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标检测' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2 shrink-0">
                                    {selectedDetectionModel === 'yolo26' ? 'yolo26' : 'XNet'}
                                  </span>
                                </>
                              )}
                            </button>

                            {isModelSelectorOpen && taskMode === '目标检测' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-center justify-between mb-6">
                                  <div className="flex items-center gap-4">
                                    <Layers size={26} className="text-indigo-400" />
                                    <span className="text-base font-black uppercase tracking-widest">选择检测模型</span>
                                  </div>
                                  <button 
                                    onClick={handleModelSelectorQuit}
                                    className="flex items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {targetDetectionModels.map((model) => (
                                    <button
                                      key={model.id}
                                      onClick={() => handleModelSelect(model.id)}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between"
                                    >
                                      <div className="flex items-center gap-4">
                                        <div className="w-10 h-10 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Layers size={20} />
                                        </div>
                                        <div>
                                          <span className="text-sm font-black text-white">{model.name}</span>
                                          <span className="text-xs text-slate-400 block mt-1">{model.desc}</span>
                                        </div>
                                      </div>
                                      {selectedDetectionModel === model.id && (
                                        <CheckCircle2 size={20} className="text-emerald-500" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : mode.id === '目标选择' ? (
                          <>
                            <button
                              onClick={() => handleSubModeClick(mode.id)}
                              className={`w-full flex items-center gap-4 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {mode.id}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标选择' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2 shrink-0" title={`selectionMode值: ${selectionMode}`}>
                                    {selectionMode === 'auto' ? '全自动' : '手动'}
                                  </span>
                                </>
                              )}
                            </button>

                            {isSelectionModeOpen && taskMode === '目标选择' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-center justify-between mb-6">
                                  <div className="flex items-center gap-4">
                                    <MousePointerClick size={26} className="text-indigo-400" />
                                    <span className="text-base font-black uppercase tracking-widest">选择模式</span>
                                  </div>
                                  <button
                                    onClick={handleSelectionModeQuit}
                                    className="flex items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {selectionModeOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSelectionModeSelectUnified(opt.id)}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between"
                                    >
                                      <div className="flex items-center gap-4">
                                        <div className="w-10 h-10 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <opt.icon size={20} />
                                        </div>
                                        <div>
                                          <span className="text-sm font-black text-white">{opt.name}</span>
                                          <span className="text-xs text-slate-400 block mt-1">{opt.desc}</span>
                                        </div>
                                      </div>
                                      {selectionMode === opt.id && (
                                        <CheckCircle2 size={20} className="text-emerald-500" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : mode.id === '目标分割' ? (
                          <>
                            <button
                              onClick={() => handleSubModeClick(mode.id)}
                              className={`w-full flex items-center gap-6 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {mode.id}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标分割' && (
                                <div className="flex shrink-0 items-center gap-2">
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="max-w-[4.75rem] truncate rounded-full bg-cyan-500/10 px-2 py-1 text-xs font-black text-cyan-300">
                                    {segmentMethodShortLabel[selectedSegmentMethod]}
                                  </span>
                                </div>
                              )}
                            </button>

                            {/* 目标分割的选择模式选择器 */}
                            {isSelectionModeOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-start justify-between gap-4 mb-6">
                                  <div className="flex min-w-0 items-center gap-4">
                                    <MousePointerClick size={26} className="shrink-0 text-indigo-400" />
                                    <span className="min-w-0 text-base font-black uppercase tracking-widest leading-tight">选择目标选择方式</span>
                                  </div>
                                  <button
                                    onClick={handleSelectionModeQuit}
                                    className="flex shrink-0 items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {selectionModeOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSelectionModeSelectUnified(opt.id)}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between gap-4 text-left"
                                    >
                                      <div className="flex min-w-0 items-center gap-4">
                                        <div className="w-10 h-10 shrink-0 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <opt.icon size={20} />
                                        </div>
                                        <div className="min-w-0">
                                          <span className="block text-sm font-black text-white">{opt.name}</span>
                                          <span className="block mt-1 text-xs leading-relaxed text-slate-400">{opt.desc}</span>
                                        </div>
                                      </div>
                                      {selectionMode === opt.id && (
                                        <CheckCircle2 size={20} className="shrink-0 text-emerald-500" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}

                            {/* 目标分割的分割方法选择器 */}
                            {isSegmentMethodOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-start justify-between gap-4 mb-6">
                                  <div className="flex min-w-0 items-center gap-4">
                                    <Layers size={26} className="shrink-0 text-indigo-400" />
                                    <span className="min-w-0 text-base font-black uppercase tracking-widest leading-tight">选择分割方法</span>
                                  </div>
                                  <button
                                    onClick={handleSegmentMethodQuit}
                                    className="flex shrink-0 items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {segmentMethodOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSegmentMethodSelect(opt.id)}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between gap-4 text-left"
                                    >
                                      <div className="flex min-w-0 items-center gap-4">
                                        <div className="w-10 h-10 shrink-0 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Layers size={20} />
                                        </div>
                                        <div className="min-w-0">
                                          <span className="block text-sm font-black text-white">{opt.name}</span>
                                          <span className="block mt-1 text-xs leading-relaxed text-slate-400">{opt.desc}</span>
                                        </div>
                                      </div>
                                      {selectedSegmentMethod === opt.id && (
                                        <CheckCircle2 size={20} className="shrink-0 text-emerald-500" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : mode.id === '姿态估计' ? (
                          <>
                            <button
                              onClick={() => handleSubModeClick(mode.id)}
                              className={`w-full flex items-center gap-6 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {mode.id}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '姿态估计' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2 shrink-0 max-w-28 truncate">
                                    {poseMethodOptions.find(opt => opt.id === selectedPoseMethod)?.name || '图像相似性姿态估计'}
                                  </span>
                                </>
                              )}
                            </button>

                            {/* 姿态估计的方法选择器 */}
                            {isPoseMethodOpen && taskMode === '姿态估计' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-center justify-between mb-6">
                                  <div className="flex items-center gap-4">
                                    <Scan size={26} className="text-indigo-400" />
                                    <span className="text-base font-black uppercase tracking-widest">选择姿态估计方法</span>
                                  </div>
                                  <button
                                    onClick={handlePoseMethodQuit}
                                    className="flex items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {poseMethodOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handlePoseMethodSelect(opt.id)}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between"
                                    >
                                      <div className="flex items-center gap-4 min-w-0">
                                        <div className="w-10 h-10 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400 shrink-0">
                                          <Scan size={20} />
                                        </div>
                                        <div className="min-w-0">
                                          <span className="text-sm font-black text-white">{opt.name}</span>
                                          <span className="text-xs text-slate-400 block mt-1 leading-relaxed">{opt.desc}</span>
                                        </div>
                                      </div>
                                      {selectedPoseMethod === opt.id && (
                                        <CheckCircle2 size={20} className="text-emerald-500 shrink-0" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : mode.id === '求逆解' ? (
                          <>
                            <button
                              onClick={() => handleSubModeClick(mode.id)}
                              className={`w-full flex items-center gap-6 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {mode.id}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '求逆解' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2 shrink-0 max-w-28 truncate">
                                    {ikMethodOptions[0].name}
                                  </span>
                                </>
                              )}
                            </button>

                            {/* 求逆解的方法选择器 */}
                            {isIkMethodOpen && taskMode === '求逆解' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-start justify-between gap-4 mb-6">
                                  <div className="flex min-w-0 items-center gap-4">
                                    <Cpu size={26} className="shrink-0 text-indigo-400" />
                                    <span className="min-w-0 text-base font-black uppercase tracking-widest leading-tight">选择求逆解方法</span>
                                  </div>
                                  <button
                                    onClick={handleIkMethodQuit}
                                    className="flex shrink-0 items-center gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={18} />
                                    <span className="text-xs font-bold uppercase">关闭</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                  {ikMethodOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={handleIkMethodSelect}
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between gap-4 text-left"
                                    >
                                      <div className="flex min-w-0 items-center gap-4">
                                        <div className="w-10 h-10 shrink-0 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Cpu size={20} />
                                        </div>
                                        <div className="min-w-0">
                                          <span className="block text-sm font-black text-white">{opt.name}</span>
                                          <span className="block mt-1 text-xs leading-relaxed text-slate-400">{opt.desc}</span>
                                        </div>
                                      </div>
                                      <CheckCircle2 size={20} className="shrink-0 text-emerald-500" />
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : (
                          <button
                            onClick={() => handleSubModeClick(mode.id)}
                            className={`w-full flex items-center gap-6 p-6 rounded-[2.25rem] border transition-all duration-300 ${
                              taskMode === mode.id
                                ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                : 'border-white/5 text-slate-500 hover:bg-white/5'
                            }`}
                          >
                            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center transition-all ${
                              taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                            }`}>
                              <mode.icon size={26} />
                            </div>
                            <div className="text-left flex-1 min-w-0">
                               <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                 {mode.id}
                               </span>
                               <div className="flex items-center gap-3">
                                  <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                  <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                  <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate">{mode.label}</span>
                               </div>
                            </div>
                            {taskMode === mode.id && <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />}
                          </button>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              </motion.div>
            </>
          ) : null}
        </AnimatePresence>
      </div>
      )}

      <AnimatePresence>
        {zoomedResultId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-modal flex items-center justify-center p-10 bg-slate-900/90 backdrop-blur-xl"
            onClick={() => setZoomedResultId(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-5xl w-full aspect-video rounded-[4rem] overflow-hidden border border-white/10 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {(() => {
                const res = displayResults.find(r => r.id === zoomedResultId);
                if (!res) return null;
                return (
                  <>
                    <img 
                      src={res.img} 
                      className="w-full h-full object-cover" 
                      alt={res.mode} 
                    />
                    <div className="absolute top-10 left-10 flex flex-col gap-4">
                      <div className="bg-black/40 backdrop-blur-3xl border border-white/20 p-6 rounded-[2.5rem] text-white">
                        <h4 className="text-2xl font-black uppercase italic tracking-tighter mb-2">{res.mode}</h4>
                        <div className="flex items-center gap-4 opacity-60">
                          <span className="text-xs font-black uppercase tracking-widest">{res.time}</span>
                          <div className="w-1 h-1 rounded-full bg-white" />
                          <span className="text-xs font-black uppercase tracking-widest">{res.metric}</span>
                        </div>
                      </div>
                    </div>
                    <button 
                      onClick={() => setZoomedResultId(null)}
                      className="absolute top-10 right-10 w-16 h-16 bg-white/10 hover:bg-white/20 backdrop-blur-3xl border border-white/20 rounded-full flex items-center justify-center text-white transition-all hover:rotate-90"
                    >
                      <ChevronRight className="rotate-180" size={32} />
                    </button>
                  </>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 手动选择目标覆盖层 */}
      <AnimatePresence>
        {isWaitingManualSelect && manualDetections && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-system flex items-center justify-center p-10 bg-slate-900/90 backdrop-blur-xl"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 30 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 30 }}
              className="relative w-full max-w-6xl flex flex-col gap-6"
            >
              {/* 顶部标题栏 */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-xl shadow-amber-200">
                    <MousePointerClick size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-white tracking-tighter uppercase italic">手动选择目标</h3>
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Manual_Target_Selection</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {/* 调试按钮 */}
                  <button
                    onClick={() => setShowDebugPanel(!showDebugPanel)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all ${
                      showDebugPanel ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-400' : 'bg-white/5 border border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <AlertCircle size={14} />
                    <span className="text-xs font-black uppercase">调试信息</span>
                  </button>
                  <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/30">
                    <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-xs font-black text-emerald-400 uppercase">检测完成 · 请点击选择目标</span>
                  </div>
                  <button
                    onClick={handleCancelManualSelect}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400 hover:bg-rose-500/30 transition-all"
                  >
                    <X size={16} />
                    <span className="text-xs font-black uppercase">取消</span>
                  </button>
                </div>

                {/* 调试面板 - 仅在手动选择界面显示 */}
                {showDebugPanel && debugInfo && isWaitingManualSelect && (
                  <div className="w-full p-4 rounded-2xl bg-slate-900/95 border border-white/10 overflow-auto max-h-[200px]">
                    <div className="text-xs font-black text-emerald-400 mb-2 uppercase tracking-widest">
                      调试信息 ({debugInfo.timestamp})
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <div className="text-xs font-black text-slate-400 uppercase mb-1">检测到的目标数据:</div>
                        <pre className="text-xs text-amber-300 font-mono whitespace-pre-wrap break-all">
                          {JSON.stringify(debugInfo.sentData, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-xs font-black text-slate-400 uppercase mb-1">后端返回数据:</div>
                        <pre className="text-xs text-cyan-300 font-mono whitespace-pre-wrap break-all">
                          {JSON.stringify(debugInfo.receivedData, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 主内容区：图像 + 目标列表 */}
              <div className="flex gap-6 flex-1 min-h-0">
                {/* 图像区域 */}
                <div
                  ref={imageContainerRef}
                  className="flex-1 relative rounded-[2.5rem] overflow-hidden border border-white/10 bg-slate-900 cursor-crosshair"
                  onClick={handleDetectionClick}
                >
                  {manualDetectImage && (
                    <img
                      ref={imageRef}
                      src={manualDetectImage}
                      className="w-full h-full object-contain"
                      alt="检测结果"
                      crossOrigin="anonymous"
                    />
                  )}
                  {/* 检测框覆盖层 - 使用SVG polygon绘制OBB旋转框 */}
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    style={{ zIndex: 20 /* v2.2.0:z-elevated token */ }}
                  >
                    {manualDetections.map((det, idx) => {
                      const pts = getDetectionPolygon(det);
                      if (pts.length < 3) return null;

                      const displayPoints = polygonToDisplay(pts);
                      const bbox = getDetectionBBox(det);
                      if (bbox.length !== 4) return null;

                      // 计算标签位置（使用bbox的顶部中心）
                      const labelPos = imageToDisplay((bbox[0] + bbox[2]) / 2, bbox[1]);
                      
                      return (
                        <g
                          key={idx}
                          className="pointer-events-auto cursor-pointer"
                          onMouseEnter={() => setHoveredDetection(idx)}
                          onMouseLeave={() => setHoveredDetection(null)}
                          onClick={() => handleManualSelect(idx)}
                        >
                          {/* 填充区域 */}
                          <polygon
                            points={displayPoints}
                            className="transition-all duration-200"
                            fill={hoveredDetection === idx ? 'rgba(251,191,36,0.15)' : 'rgba(34,211,238,0.08)'}
                            stroke={hoveredDetection === idx ? '#fbbf24' : '#22d3ee'}
                            strokeWidth={hoveredDetection === idx ? 3 : 2}
                            strokeLinejoin="round"
                          />
                          {/* 标签背景 */}
                          <rect
                            x={labelPos.x - 40}
                            y={labelPos.y - 22}
                            width={80}
                            height={20}
                            rx={6}
                            className="transition-all duration-200"
                            fill={hoveredDetection === idx ? '#f59e0b' : 'rgba(0,0,0,0.6)'}
                          />
                          {/* 标签文字 */}
                          <text
                            x={labelPos.x}
                            y={labelPos.y - 8}
                            textAnchor="middle"
                            className="transition-all duration-200"
                            fill="white"
                            fontSize={10}
                            fontWeight={900}
                            fontFamily="monospace"
                          >
                            #{idx + 1} {det.label || 'Unknown'}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  
                  {/* 提示文字 */}
                  <div className="absolute bottom-6 left-1/2 -translate-x-1/2 px-6 py-3 rounded-2xl bg-black/60 backdrop-blur-3xl border border-white/10 text-white">
                    <div className="flex items-center gap-3">
                      <MousePointerClick size={16} className="text-amber-400 animate-bounce" />
                      <span className="text-xs font-black uppercase tracking-widest">点击检测框选择目标</span>
                    </div>
                  </div>
                </div>

                {/* 右侧目标列表 */}
                <div className="w-[280px] shrink-0 flex flex-col gap-3 overflow-y-auto custom-scrollbar-dark">
                  <div className="px-2 mb-2">
                    <span className="text-xs font-black text-slate-400 uppercase tracking-widest">
                      检测到的目标 ({manualDetections.length})
                    </span>
                  </div>
                  {manualDetections.map((det, idx) => (
                    <motion.button
                      key={idx}
                      initial={{ opacity: 0, x: 20 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: idx * 0.05 }}
                      onClick={() => handleManualSelect(idx)}
                      onMouseEnter={() => setHoveredDetection(idx)}
                      onMouseLeave={() => setHoveredDetection(null)}
                      className={`w-full p-4 rounded-2xl border transition-all duration-200 text-left ${
                        hoveredDetection === idx
                          ? 'bg-amber-500/20 border-amber-500/50 shadow-lg shadow-amber-500/10'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-sm font-black ${
                          hoveredDetection === idx
                            ? 'bg-amber-500 text-white'
                            : 'bg-white/10 text-slate-300'
                        }`}>
                          {idx + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <span className={`text-sm font-black block truncate ${
                            hoveredDetection === idx ? 'text-amber-300' : 'text-white'
                          }`}>
                            {det.label || `目标 #${idx + 1}`}
                          </span>
                          <span className="text-xs text-slate-500 block mt-0.5">
                            置信度: {det.confidence ? `${(det.confidence * 100).toFixed(1)}%` : 'N/A'}
                          </span>
                        </div>
                        <MousePointerClick size={14} className={
                          hoveredDetection === idx ? 'text-amber-400' : 'text-slate-600'
                        } />
                      </div>
                    </motion.button>
                  ))}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        .scrollbar-custom::-webkit-scrollbar {
          height: 14px;
        }
        .scrollbar-custom::-webkit-scrollbar-track {
          background: rgba(241, 245, 249, 0.5);
          border-radius: 20px;
          margin: 0 100px;
        }
        .scrollbar-custom::-webkit-scrollbar-thumb {
          background: #6366f1;
          border-radius: 20px;
          border: 4px solid rgba(241, 245, 249, 0.5);
          background-clip: padding-box;
        }
        .scrollbar-custom::-webkit-scrollbar-thumb:hover {
          background: #4f46e5;
        }
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(0, 0, 0, 0.2);
          border-radius: 20px;
          border: 2px solid transparent;
          background-clip: content-box;
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(0, 0, 0, 0.4);
        }
        .custom-scrollbar-dark::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar-dark::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar-dark::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 20px;
        }
        .custom-scrollbar-dark:hover::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.2);
        }
      `}</style>

      {/* 紧急中止确认弹窗 */}
      <AnimatePresence>
        {showEmergencyConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm"
            onClick={() => !isEmergencyStopping && setShowEmergencyConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl p-6 max-w-sm w-full mx-4 border border-rose-100 dark:border-rose-900/30"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-900/30 flex items-center justify-center flex-shrink-0">
                  <AlertCircle size={20} className="text-rose-600 dark:text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-800 dark:text-slate-100">确认紧急中止</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">此操作不可撤销</p>
                </div>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
                所有正在运行的算法进程将被立即终止，机械臂将停止运动。确认要执行吗？
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowEmergencyConfirm(false)}
                  disabled={isEmergencyStopping}
                  className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 transition-all disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  onClick={async () => {
                    setIsEmergencyStopping(true);
                    try {
                      const res = await fetch('/api/robot/emergency-stop', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                      });
                      const data = await res.json();
                      setShowEmergencyConfirm(false);
                      setEmergencyToast({
                        show: true,
                        success: data.success,
                        message: data.message || (data.success ? '紧急中止完成' : '紧急中止失败'),
                      });
                    } catch {
                      setShowEmergencyConfirm(false);
                      setEmergencyToast({ show: true, success: false, message: '紧急中止请求失败' });
                    } finally {
                      setIsEmergencyStopping(false);
                      setTimeout(() => setEmergencyToast((t) => ({ ...t, show: false })), 4000);
                    }
                  }}
                  disabled={isEmergencyStopping}
                  className="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold bg-rose-500 text-white hover:bg-rose-600 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isEmergencyStopping ? (
                    <><Loader2 size={14} className="animate-spin" /> 执行中...</>
                  ) : (
                    <><Square size={12} fill="currentColor" /> 确认中止</>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 紧急中止结果 Toast */}
      <AnimatePresence>
        {emergencyToast.show && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-6 left-1/2 -translate-x-1/2 z-[101] flex items-center gap-3 px-5 py-3 rounded-xl shadow-2xl border"
            style={{
              backgroundColor: emergencyToast.success ? 'rgb(240 253 244)' : 'rgb(254 242 242)',
              borderColor: emergencyToast.success ? 'rgb(134 239 172)' : 'rgb(252 165 165)',
            }}
          >
            {emergencyToast.success ? (
              <CheckCircle2 size={18} className="text-green-600 flex-shrink-0" />
            ) : (
              <AlertCircle size={18} className="text-rose-600 flex-shrink-0" />
            )}
            <span className="text-sm font-bold text-slate-700">{emergencyToast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default MonitorView;
