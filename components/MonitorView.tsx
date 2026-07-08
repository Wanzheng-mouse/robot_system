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
import { useTranslation } from 'react-i18next';
import { Task, RoleType, SystemMode } from '../types';
import { useMonitorLogic, TaskMode, DetectionModel, SelectionMode, SegmentMethod, PoseMethod } from '../hooks/useMonitorLogic';
import CameraStream from './CameraStream';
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

const poseMethodOptions = [
  { id: 'ImageSimilarity' as PoseMethod, name: '图像相似性姿态估计', desc: '目标分割后，基于分割 ROI 与模板 mask 的 NCC 相似度匹配，输出目标中心位置与角度' }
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

const modeLabelKeys: Record<string, string> = {
  '全流程自动': 'monitor.modes.fullAuto.title',
  '目标检测': 'monitor.modes.targetDetection.title',
  '目标选择': 'monitor.modes.targetSelection.title',
  '目标分割': 'monitor.modes.targetSegmentation.title',
  '姿态估计': 'monitor.modes.poseEstimation.title',
  '求逆解': 'monitor.modes.ikSolver.title',
  '视角对齐': 'monitor.modes.viewAlignment.title',
  '视角匹配': 'monitor.modes.viewMatching.title',
  '路径规划': 'monitor.modes.pathPlanning.title',
  '抓取点选择': 'monitor.modes.graspPoint.title',
  '位姿微调': 'monitor.modes.poseTuning.title',
  '抓取': 'monitor.modes.grasp.title',
  '放置': 'monitor.modes.place.title',
};

const modeDescKeys: Record<string, string> = {
  '全流程自动': 'monitor.modes.fullAuto.desc',
  '目标检测': 'monitor.modes.targetDetection.desc',
  '目标选择': 'monitor.modes.targetSelection.desc',
  '目标分割': 'monitor.modes.targetSegmentation.desc',
  '姿态估计': 'monitor.modes.poseEstimation.desc',
  '求逆解': 'monitor.modes.ikSolver.desc',
  '视角对齐': 'monitor.modes.viewAlignment.desc',
  '视角匹配': 'monitor.modes.viewMatching.desc',
  '路径规划': 'monitor.modes.pathPlanning.desc',
  '抓取点选择': 'monitor.modes.graspPoint.desc',
  '位姿微调': 'monitor.modes.poseTuning.desc',
  '抓取': 'monitor.modes.grasp.desc',
  '放置': 'monitor.modes.place.desc',
};

const metricLabelKeys: Record<string, string> = {
  '置信度': 'monitor.metrics.confidence',
  '耗时': 'monitor.metrics.duration',
  '模型': 'monitor.metrics.model',
  '检测模型': 'monitor.metrics.detectionModel',
  '分割方法': 'monitor.metrics.segmentMethod',
  'Mask面积': 'monitor.metrics.maskArea',
  '选中目标': 'monitor.metrics.selectedTarget',
  '手动选中': 'monitor.metrics.manualSelected',
  '选择模式': 'monitor.metrics.selectionMode',
  '相似度': 'monitor.metrics.similarity',
  '位置': 'monitor.metrics.position',
  '估计方法': 'monitor.metrics.estimationMethod',
  '模板': 'monitor.metrics.template',
  '指标': 'monitor.metrics.indicator',
};

const taskTypeKeys: Record<string, string> = {
  grasp: 'monitor.tasks.types.grasp',
  place: 'monitor.tasks.types.place',
  inspect: 'monitor.tasks.types.inspect',
  loop: 'monitor.tasks.types.loop',
};

const phaseLabelKeys: Record<string, string> = {
  '感知': 'monitor.phases.perception',
  '规划': 'monitor.phases.planning',
  '执行': 'monitor.phases.execution',
};

const processingLabelKeys: Record<string, string> = {
  '正在同步指令...': 'monitor.processing.syncing',
  '正在启动全流程...': 'monitor.processing.startingFullFlow',
  '正在执行目标检测...': 'monitor.processing.runningDetection',
  '正在准备目标选择...': 'monitor.processing.preparingSelection',
  '正在准备目标分割...': 'monitor.processing.preparingSegmentation',
  '正在准备姿态估计...': 'monitor.processing.preparingPose',
  '正在检测候选目标...': 'monitor.processing.detectingCandidates',
  '正在计算目标选择...': 'monitor.processing.calculatingSelection',
  '正在执行目标分割...': 'monitor.processing.runningSegmentation',
  '正在执行姿态估计...': 'monitor.processing.runningPose',
  '正在执行手动选择...': 'monitor.processing.runningManualSelection',
  '正在确认目标...': 'monitor.processing.confirmingTarget',
};

const valueLabelKeys: Record<string, string> = {
  '全自动选择': 'monitor.values.autoSelection',
  '手动选择': 'monitor.values.manualSelection',
  '全自动': 'monitor.values.auto',
  '手动': 'monitor.values.manual',
  '未知': 'monitor.values.unknown',
  '暂无运行记录': 'monitor.values.noRunRecord',
  '电子元件': 'monitor.values.electronicComponent',
  '目标': 'monitor.values.target',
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
  const { t } = useTranslation();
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
  const [isHistoryPanelOpen, setIsHistoryPanelOpen] = useState(false);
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

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && historyPanelRef.current?.contains(target)) return;
      setIsHistoryPanelOpen(false);
    };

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

  interface CameraDevice {
    id: string;
    index: number;
    label: string;
    kind: MediaDeviceKind;
    type: 'webcam' | 'realsense';
    serial?: string;
  }
  const [availableCameras, setAvailableCameras] = useState<CameraDevice[]>([]);
  const [selectedGlobalCamera, setSelectedGlobalCamera] = useState<number>(-1);
  const [selectedLocalCamera, setSelectedLocalCamera] = useState<number>(-1);
  const [selectedLocalCameraType, setSelectedLocalCameraType] = useState<'webcam' | 'realsense'>('webcam');
  const [selectedLocalCameraSerial, setSelectedLocalCameraSerial] = useState<string | undefined>();
  const [selectedStreamType, setSelectedStreamType] = useState<'color' | 'depth'>('color');
  const [isDetectingCameras, setIsDetectingCameras] = useState(false);
  const [showGlobalCameraSelector, setShowGlobalCameraSelector] = useState(false);
  const [showLocalCameraSelector, setShowLocalCameraSelector] = useState(false);
  const cameraOverlayVisibilityClass = isDrawerOpen
    ? 'opacity-0'
    : 'opacity-100';

  const [currentStep, setCurrentStep] = useState<'idle' | 'detect' | 'select' | 'segment' | 'execute' | 'complete'>('idle');
  const [stepProgress, setStepProgress] = useState(0);
  const [taskExecuting, setTaskExecuting] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);

  const currentTaskRef = useRef(currentTask);
  currentTaskRef.current = currentTask;
  const taskExecModeRef = useRef(taskExecutionMode);
  taskExecModeRef.current = taskExecutionMode;

  const executeTaskPipeline = useCallback(async () => {
    if (!currentTaskRef.current || taskExecModeRef.current !== 'executing') return;

    setTaskExecuting(true);
    setCurrentStep('detect');
    setStepProgress(0);
    setTaskError(null);

    try {
      await fetch(`/api/tasks/${currentTaskRef.current.id}/progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress: 0, status: 'running' })
      });
    } catch (e) {
      console.error('更新任务状态失败:', e);
    }

    handleModeChange('目标分割');
    setSelectionMode('auto');

    await new Promise(resolve => setTimeout(resolve, 500));

    try {
      await handleStartSystem();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : t('monitor.results.failed'));
      setTaskExecuting(false);
    }
  }, [handleModeChange, handleStartSystem, setSelectionMode, t]);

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

  useEffect(() => {
    if (!taskExecuting || !currentTask) return;

    if (currentStep === 'detect' && !isProcessing) {
      setStepProgress(33);
      setCurrentStep('select');
    }
  }, [isProcessing, currentStep, taskExecuting, currentStep]);

  useEffect(() => {
    if (!taskExecuting || currentStep !== 'select') return;

    const timer = setTimeout(() => {
      if (taskExecuting) {
        setStepProgress(66);
        setCurrentStep('segment');
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [currentStep, taskExecuting]);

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

  useEffect(() => {
    if (!taskExecuting || currentStep !== 'execute') return;

    const timer = setTimeout(async () => {
      if (!currentTaskRef.current) return;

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
      onTaskComplete(true);

      setTimeout(() => {
        setCurrentStep('idle');
        setStepProgress(0);
        setTaskError(null);
      }, 1500);
    }, 1500);

    return () => clearTimeout(timer);
  }, [currentStep, taskExecuting, taskError, onTaskComplete]);

  const VIRTUAL_CAMERA_PATTERNS = [
    'todesk', 'obs', 'virtual camera', 'virtual webcam',
    'screen capture', 'screen recorder', 'camtasia', 'zoom',
    'teams', 'skype', 'google meet', 'webex', 'duet display',
    'spacedesk', 'iVCam', 'epoccam', 'droidcam', 'nDI',
    'v4l2', 'loopback', 'blackhole',
  ];

  const isVirtualCamera = (label: string, deviceId: string): boolean => {
    const lowerLabel = label.toLowerCase();
    const lowerId = deviceId.toLowerCase();

    if (lowerId.includes('virtual') || lowerId.includes('todesk') || lowerId.includes('obs')) {
      return true;
    }

    return VIRTUAL_CAMERA_PATTERNS.some(pattern => lowerLabel.includes(pattern));
  };

  const detectCameras = useCallback(async () => {
    setIsDetectingCameras(true);
    try {
      await navigator.mediaDevices.getUserMedia({ video: true }).then(stream => {
        stream.getTracks().forEach(track => track.stop());
      }).catch(() => {});

      const devices = await navigator.mediaDevices.enumerateDevices();
      const browserCameras = devices
        .filter(device => device.kind === 'videoinput')
        .filter(device => {
          const label = device.label || '';
          const deviceId = device.deviceId || '';
          return !isVirtualCamera(label, deviceId);
        });

      console.log('[CameraService] 浏览器相机列表:', browserCameras.map(d => ({ label: d.label, id: d.deviceId })));

      let openCvCameras: { index: number; name: string; type: string; info: any }[] = [];
      try {
        const resp = await fetch('/api/cameras');
        const data = await resp.json();
        console.log('[CameraService] /api/cameras 返回:', data);
        if (data.success && data.cameras) {
          openCvCameras = data.cameras;
          console.log('[CameraService] OpenCV 相机列表:', openCvCameras);
        }
      } catch (e) {
        console.error('[CameraService] 获取后端相机列表失败:', e);
      }

      const videoDevices = browserCameras.map((device, browserIndex) => {
        const browserLabel = device.label || `相机 ${browserIndex}`;

        let matchedIndex = browserIndex;
        let cameraType: 'webcam' | 'realsense' = 'webcam';
        let serial: string | undefined;

        if (openCvCameras.length > 0) {
          const matched = openCvCameras.find(cvCam => {
            const cvName = (cvCam.name || '').toLowerCase();
            const brLabel = browserLabel.toLowerCase();
            return cvName.includes(brLabel) || brLabel.includes(cvName) ||
              cvName.split('-')[0].trim() === brLabel.split(' ')[0].trim();
          });
          if (matched) {
            matchedIndex = matched.index;
            cameraType = matched.type === 'realsense' ? 'realsense' : 'webcam';
            serial = matched.info?.serial;
            console.log(`[CameraService] 匹配成功: "${browserLabel}" -> OpenCV index ${matchedIndex} (${matched.name}, type: ${cameraType})`);
          } else {
            console.log(`[CameraService] 匹配失败: "${browserLabel}" 未在 OpenCV 列表中找到匹配，使用默认索引 ${browserIndex}`);
            console.log(`[CameraService] OpenCV 可用相机:`, openCvCameras);
          }
        } else {
          console.log(`[CameraService] OpenCV 相机列表为空，使用默认索引 ${browserIndex}`);
        }

        return {
          id: device.deviceId,
          index: matchedIndex,
          label: browserLabel,
          kind: device.kind as MediaDeviceKind,
          type: cameraType,
          serial
        };
      });

      console.log('[CameraService] 最终相机列表:', videoDevices);

      if (videoDevices.length > 0) {
        setAvailableCameras(videoDevices);
      } else {
        setAvailableCameras([]);
      }
    } catch (error) {
      console.error('检测相机失败:', error);
      setAvailableCameras([]);
    }
    setIsDetectingCameras(false);
  }, []);

  useEffect(() => {
    detectCameras();
  }, [detectCameras]);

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
  const [imageRenderRect, setImageRenderRect] = useState({ x: 0, y: 0, width: 0, height: 0, scale: 1 });

  const roleInfo = {
    admin: { icon: ShieldCheck, label: t('login.roles.admin.label'), color: 'var(--role-admin)', bg: 'var(--role-admin-bg)' },
    operator: { icon: UserCircle, label: t('login.roles.operator.label'), color: 'var(--role-operator)', bg: 'var(--role-operator-bg)' },
    engineer: { icon: Code2, label: t('login.roles.engineer.label'), color: 'var(--role-engineer)', bg: 'var(--role-engineer-bg)' }
  };

  const currentRole = roleInfo[userRole];

  const mt = (mode?: string) => {
    if (!mode) return '';
    return modeLabelKeys[mode] ? t(modeLabelKeys[mode]) : mode;
  };

  const md = (mode?: string) => {
    if (!mode) return '';
    return modeDescKeys[mode] ? t(modeDescKeys[mode]) : mode;
  };

  const phaseText = (phase?: string) => {
    if (!phase) return '';
    return phaseLabelKeys[phase] ? t(phaseLabelKeys[phase]) : phase;
  };

  const processingText = (label?: string) => {
    if (!label) return '';
    return processingLabelKeys[label] ? t(processingLabelKeys[label]) : label;
  };

  const metricText = (key?: string) => {
    if (!key) return '';
    return metricLabelKeys[key] ? t(metricLabelKeys[key]) : key;
  };

  const metricValueText = (value?: string) => {
    if (!value) return '';

    let output = value;

    Object.entries(valueLabelKeys).forEach(([raw, key]) => {
      output = output.replaceAll(raw, t(key));
    });

    output = output.replace(/电子元件([A-Z]?)/g, (_, suffix) => {
      return `${t('monitor.values.electronicComponent')}${suffix ? ` ${suffix}` : ''}`;
    });

    return output;
  };

  const metricLineText = (metric?: string) => {
    if (!metric) return '';

    return metric
      .split('|')
      .map((item) => {
        const parts = item.trim().split(/[:：]/);
        const rawKey = parts[0]?.trim() || '';
        const rawValue = parts.slice(1).join(':').trim();

        if (!rawKey || !rawValue) {
          return metricValueText(item.trim());
        }

        return `${metricText(rawKey)}: ${metricValueText(rawValue)}`;
      })
      .join(' | ');
  };

  const taskTypeText = (type?: string) => {
    if (!type) return t('monitor.tasks.types.loop');

    return taskTypeKeys[type]
      ? t(taskTypeKeys[type])
      : t('monitor.tasks.types.loop');
  };

  const detectionLabelText = (label?: string, index?: number) => {
    if (!label) {
      return index !== undefined
        ? `${t('monitor.values.target')} #${index + 1}`
        : t('monitor.values.unknown');
    }

    return label.replace(/电子元件([A-Z]?)/g, (_, suffix) => {
      return `${t('monitor.values.electronicComponent')}${suffix ? ` ${suffix}` : ''}`;
    });
  };

  const detectionModelDescText = (modelId: DetectionModel) => {
    if (modelId === 'yolo26') return t('monitor.models.yolo26Desc');
    if (modelId === 'XNet') return t('monitor.models.xnetDesc');

    return '';
  };

  const selectionModeNameText = (modeId: SelectionMode) => {
    return modeId === 'auto'
      ? t('monitor.selectionModes.auto.name')
      : t('monitor.selectionModes.manual.name');
  };

  const selectionModeDescText = (modeId: SelectionMode) => {
    return modeId === 'auto'
      ? t('monitor.selectionModes.auto.desc')
      : t('monitor.selectionModes.manual.desc');
  };

  const selectionModeShortText = (modeId: SelectionMode) => {
    return modeId === 'auto'
      ? t('monitor.values.auto')
      : t('monitor.values.manual');
  };

  const segmentMethodNameText = (methodId: SegmentMethod) => {
    if (methodId === 'Registration') {
      return t('monitor.segmentMethods.registration.name');
    }

    return methodId;
  };

  const segmentMethodDescText = (methodId: SegmentMethod) => {
    if (methodId === 'SAM') return t('monitor.segmentMethods.sam.desc');
    if (methodId === 'GrabCut') return t('monitor.segmentMethods.grabCut.desc');
    if (methodId === 'Registration') return t('monitor.segmentMethods.registration.desc');

    return '';
  };

  const poseMethodNameText = (methodId: PoseMethod) => {
    if (methodId === 'ImageSimilarity') {
      return t('monitor.poseMethods.imageSimilarity.name');
    }

    return methodId;
  };

  const poseMethodDescText = (methodId: PoseMethod) => {
    if (methodId === 'ImageSimilarity') {
      return t('monitor.poseMethods.imageSimilarity.desc');
    }

    return '';
  };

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
    if (modeId === '目标检测') {
      setIsModelSelectorOpen(true);
    }
    if (modeId === '目标选择') {
      setSelectionModeSource('目标选择');
      setIsSelectionModeOpen(true);
    }
    if (modeId === '目标分割') {
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(true);
    }
    if (modeId === '姿态估计') {
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(false);
      setIsPoseMethodOpen(true);
    }
  };

  const handleSelectionModeSelectUnified = (modeId: SelectionMode) => {
    setSelectionMode(modeId);
    setIsSelectionModeOpen(false);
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

      const scale = Math.min(containerW / imgW, containerH / imgH);
      const renderW = imgW * scale;
      const renderH = imgH * scale;
      const offsetX = (containerW - renderW) / 2;
      const offsetY = (containerH - renderH) / 2;

      setImageRenderRect({ x: offsetX, y: offsetY, width: renderW, height: renderH, scale });
    };

    if (imageRef.current.complete) {
      updateRenderRect();
    } else {
      imageRef.current.addEventListener('load', updateRenderRect);
    }

    window.addEventListener('resize', updateRenderRect);
    return () => {
      window.removeEventListener('resize', updateRenderRect);
      imageRef.current?.removeEventListener('load', updateRenderRect);
    };
  }, [isWaitingManualSelect, manualDetectImage]);

  const imageToDisplay = useCallback((imgX: number, imgY: number) => {
    return {
      x: imageRenderRect.x + imgX * imageRenderRect.scale,
      y: imageRenderRect.y + imgY * imageRenderRect.scale
    };
  }, [imageRenderRect]);

  const getDetectionPolygon = useCallback((det: any): number[][] => {
    if (det.type === 'box') {
      const [x1, y1, x2, y2] = det.coords;
      return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    }
    const polygonData = det.polygon || det.coords;
    if (!polygonData) return [];
    
    let pts: number[][] = [];
    if (Array.isArray(polygonData[0])) {
      pts = polygonData as number[][];
    } else {
      const flat = polygonData as number[];
      for (let i = 0; i < flat.length - 1; i += 2) {
        pts.push([flat[i], flat[i + 1]]);
      }
    }

    return pts;
  }, []);

  const getDetectionBBox = useCallback((det: any): number[] => {
    const pts = getDetectionPolygon(det);
    if (pts.length === 0) return [];
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }, [getDetectionPolygon]);

  const polygonToDisplay = useCallback((pts: number[][]): string => {
    return pts.map(p => {
      const dp = imageToDisplay(p[0], p[1]);
      return `${dp.x},${dp.y}`;
    }).join(' ');
  }, [imageToDisplay]);

  const handleDetectionClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!manualDetections || !imageContainerRef.current) return;

    const container = imageContainerRef.current;
    const rect = container.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    for (let i = 0; i < manualDetections.length; i++) {
      const det = manualDetections[i];
      const coords = getDetectionBBox(det);

      if (coords.length === 4) {
        const [x1, y1, x2, y2] = coords;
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
    <div className="w-full h-full flex flex-col gap-3 sm:gap-4 md:gap-6 px-2 sm:px-4 md:px-6 text-slate-900 dark:text-slate-100">
      {/* Task Execution Banner - Responsive */}
      {taskExecutionMode !== 'idle' && currentTask && (
        <div className="shrink-0 bg-gradient-to-r from-indigo-600 to-violet-600 p-3 sm:p-4 rounded-xl sm:rounded-2xl text-white shadow-lg">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 sm:gap-4 w-full sm:w-auto min-w-0">
              <div className="w-8 h-8 sm:w-10 sm:h-10 bg-white/20 rounded-xl flex items-center justify-center shrink-0">
                {taskExecutionMode === 'paused' ? <PauseCircle size={16} sm:size={20} /> : <Activity size={16} sm:size={20} />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 mb-0.5 sm:mb-1">
                  <span className="text-[10px] sm:text-xs font-black text-indigo-200 uppercase tracking-widest">
                    {taskExecutionMode === 'executing' ? t('monitor.execution.running') : t('monitor.execution.paused')}
                  </span>
                  <span className="px-1.5 sm:px-2 py-0.5 bg-white/20 rounded text-[9px] sm:text-xs font-bold">
                    {taskTypeText(currentTask.type)}
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-bold truncate max-w-[200px] sm:max-w-[340px]">{currentTask.name}</p>
              </div>
            </div>

            {/* Execution Steps - Hidden on small screens, shown on medium+ */}
            <div className="hidden md:flex items-center gap-3 lg:gap-6 min-w-0 flex-wrap">
              {[t('monitor.execution.steps.detect'), t('monitor.execution.steps.select'), t('monitor.execution.steps.segment'), t('monitor.execution.steps.execute')].map((step, i) => {
                const stepKey = ['detect', 'select', 'segment', 'execute'][i];
                const isActive = currentStep === stepKey;
                const isPast = ['detect', 'select', 'segment', 'execute'].indexOf(currentStep) > i;
                return (
                  <div key={step} className="flex items-center gap-1 sm:gap-2">
                    <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-[9px] sm:text-xs font-bold ${
                      isActive ? 'bg-white text-indigo-600' :
                      isPast ? 'bg-emerald-400 text-white' :
                      'bg-white/30 text-white/70'
                    }`}>
                      {isPast ? <Check size={10} sm:size={12} /> : i + 1}
                    </div>
                    <span className={`text-[10px] sm:text-xs font-medium ${isActive ? 'text-white' : 'text-indigo-200'}`}>
                      {step}
                    </span>
                    {i < 3 && <ChevronRight size={10} sm:size={12} className="text-indigo-300 ml-1 sm:ml-2" />}
                  </div>
                );
              })}
            </div>

            {/* Control Buttons - Responsive */}
            <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              {taskExecutionMode === 'executing' ? (
                <button
                  onClick={onTaskPause}
                  className="flex-1 sm:flex-none px-3 sm:px-4 py-1.5 sm:py-2 bg-amber-500 hover:bg-amber-600 rounded-xl font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1 sm:gap-2 transition-colors"
                >
                  <PauseCircle size={12} sm:size={14} /> <span className="truncate">{t('monitor.actions.pause')}</span>
                </button>
              ) : (
                <button
                  onClick={onTaskResume}
                  className="flex-1 sm:flex-none px-3 sm:px-4 py-1.5 sm:py-2 bg-emerald-500 hover:bg-emerald-600 rounded-xl font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1 sm:gap-2 transition-colors"
                >
                  <Play size={12} sm:size={14} /> <span className="truncate">{t('monitor.actions.resume')}</span>
                </button>
              )}
              <button
                onClick={onTaskCancel}
                className="flex-1 sm:flex-none px-3 sm:px-4 py-1.5 sm:py-2 bg-rose-500 hover:bg-rose-600 rounded-xl font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1 sm:gap-2 transition-colors"
              >
                <X size={12} sm:size={14} /> <span className="truncate">{t('monitor.actions.cancel')}</span>
              </button>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="mt-2 sm:mt-3 h-1 sm:h-1.5 bg-white/20 rounded-full overflow-hidden">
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
        <div className="shrink-0 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4 bg-white dark:bg-slate-900 p-3 sm:p-4 px-4 sm:px-8 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40">
          <div className="flex flex-wrap items-center gap-3 sm:gap-6 w-full sm:w-auto min-w-0">
            <button
              onClick={handleRunSystem}
              disabled={isProcessing || (userRole === 'engineer' && systemMode === 'PRODUCTION')}
              className="flex items-center gap-2 sm:gap-3 px-4 sm:px-8 py-2 sm:py-3 bg-indigo-600 text-white rounded-xl sm:rounded-2xl font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-600/20 text-[10px] sm:text-xs disabled:opacity-70 flex-1 sm:flex-none justify-center"
            >
              {isProcessing ? <Loader2 className="animate-spin" size={14} sm:size={16} /> : <Play size={14} sm:size={16} fill="currentColor" />}
              <span className="truncate">{isProcessing ? processingText(processingLabel) : (userRole === 'engineer' && systemMode === 'PRODUCTION') ? t('monitor.actions.productionBlocked') : t('monitor.actions.startAlgorithm')}</span>
            </button>

            <div className="hidden sm:block w-px h-8 bg-slate-100 dark:bg-slate-800" />
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] sm:text-xs font-black text-slate-300 dark:text-slate-500 uppercase tracking-widest leading-none mb-1 sm:mb-1.5">{t('monitor.labels.activeNode')}</span>
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                {activeExecutionMode === '全流程自动' ? <Zap size={12} sm:size={14} className="text-amber-500 fill-amber-500" /> : <Cpu size={12} sm:size={14} className="text-indigo-500" />}
                <span className="text-[10px] sm:text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-tight italic truncate max-w-[120px] sm:max-w-[180px]">{mt(activeExecutionMode)}</span>
              </div>
            </div>
          </div>

          <button
            onClick={async () => {
              if (!confirm(t('monitor.emergency.confirm'))) return;
              try {
                const res = await fetch('/api/robot/emergency-stop', { method: 'POST' });
                const data = await res.json();
                alert(data.success ? t('monitor.emergency.triggered') : `${t('monitor.emergency.failed')}: ${data.message}`);
              } catch {
                alert(t('monitor.emergency.requestFailed'));
              }
            }}
            className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-6 py-1.5 sm:py-3 bg-rose-50 text-rose-600 border border-rose-100 rounded-xl sm:rounded-2xl font-black text-[10px] sm:text-xs hover:bg-rose-100 transition-all w-full sm:w-auto justify-center"
          >
            <Square size={10} sm:size={12} fill="currentColor" /> <span className="truncate">{t('monitor.emergency.stop')}</span>
          </button>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row gap-3 sm:gap-4 md:gap-6 min-h-0 relative">
        {/* Background decorative elements - Hidden on small screens */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.04] pointer-events-none hidden sm:block" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="videoGrid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#64748b" strokeWidth="0.5"/>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#videoGrid)" />
        </svg>
        <div className="absolute -top-20 -left-20 w-[300px] h-[300px] rounded-full blur-[100px] bg-indigo-200/20 pointer-events-none hidden lg:block" />
        <div className="absolute -bottom-20 -right-20 w-[250px] h-[250px] rounded-full blur-[80px] bg-violet-200/20 pointer-events-none hidden lg:block" />

        {/* Video Monitor View */}
        {activeMonitorSub === 'video' && (
          <div className="flex-1 flex flex-col gap-3 sm:gap-4 md:gap-6 bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-950 dark:to-slate-900 rounded-2xl sm:rounded-[2.5rem] p-3 sm:p-4 md:p-6 overflow-visible relative">

            {/* Video Monitor Title - Responsive */}
            <div className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-3 sm:px-4 md:px-6 py-2 sm:py-3 self-start">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-200 dark:shadow-indigo-950/50">
                  <Video size={14} sm:size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-800 dark:text-slate-100 truncate">{t('monitor.video.title')}</h3>
                  <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium truncate">{t('monitor.video.subtitle')}</p>
                </div>
              </div>
            </div>

            {/* Dual Camera Area - Responsive: Stack on small screens */}
            <div className="flex-1 flex flex-col lg:flex-row gap-4 sm:gap-6 items-start relative">
              {/* Decorative divider - Hidden on mobile */}
              <div className="hidden lg:flex flex-col items-center justify-center gap-4 py-8 absolute left-1/2 -translate-x-1/2 z-elevated">
                <div className="w-px h-20 bg-gradient-to-b from-transparent via-indigo-300/60 to-transparent" />
                <div className="w-3 h-3 rounded-full bg-gradient-to-br from-indigo-400 to-violet-500 shadow-lg shadow-indigo-400/50" />
                <div className="w-px h-40 bg-gradient-to-b from-indigo-300/40 via-violet-300/60 to-indigo-300/40" />
                <div className="w-2 h-2 rounded-full bg-gradient-to-br from-violet-400 to-purple-500 shadow-lg shadow-violet-400/30" />
                <div className="w-px h-20 bg-gradient-to-b from-transparent via-violet-300/60 to-transparent" />
              </div>

              {/* Global Camera Module */}
              <div className="flex-1 flex flex-col gap-3 sm:gap-4 w-full min-w-0">
                {/* Selector Bar - Responsive */}
                <div className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between relative gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'var(--camera-global)' }}>
                      <Camera size={12} sm:size={16} className="text-white" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] sm:text-xs font-black text-slate-600 dark:text-slate-200 uppercase tracking-wider">{t('monitor.camera.global')}</span>
                      <p className="text-[10px] sm:text-xs text-slate-400 dark:text-slate-500 truncate max-w-[120px] sm:max-w-[220px]">{availableCameras.find(c => c.index === selectedGlobalCamera)?.label || t('monitor.camera.notSelected')}</p>
                    </div>
                  </div>
                  <div className="relative">
                    <button
                      onClick={() => { setShowGlobalCameraSelector(!showGlobalCameraSelector); setShowLocalCameraSelector(false); }}
                      className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-950/40 text-slate-600 hover:text-emerald-600 dark:text-slate-300 dark:hover:text-emerald-300 transition-all text-[10px] sm:text-xs font-bold border border-slate-200 dark:border-slate-700"
                    >
                      <Webcam size={10} sm:size={12} className="shrink-0" />
                      <span className="truncate max-w-[60px] sm:max-w-[120px]">{availableCameras.find(c => c.index === selectedGlobalCamera)?.label || t('monitor.camera.select')}</span>
                    </button>
                    <AnimatePresence>
                      {showGlobalCameraSelector && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          className="absolute top-full right-0 z-dropdown mt-2 bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-lg dark:shadow-slate-950/60 p-2 sm:p-3 min-w-[140px] sm:min-w-[160px]"
                        >
                          <div className="p-1 sm:p-2 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                            <div className="flex items-center justify-between mb-1.5 sm:mb-2">
                              <div className="flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-xs font-bold text-slate-400">
                                <Webcam size={8} sm:size={10} className="text-emerald-500" />
                                {t('monitor.camera.detectedCount', { count: availableCameras.length })}
                              </div>
                              <button
                                onClick={detectCameras}
                                disabled={isDetectingCameras}
                                className="text-[10px] sm:text-xs font-bold px-1.5 sm:px-2 py-0.5 rounded bg-emerald-50 text-emerald-600 hover:bg-emerald-100"
                              >
                                {isDetectingCameras ? '...' : t('monitor.actions.refresh')}
                              </button>
                            </div>
                            <div className="space-y-1 max-h-28 sm:max-h-36 overflow-y-auto">
                              {availableCameras.map((camera) => {
                                const isUsedByLocal = selectedLocalCamera === camera.index;
                                const isDisabled = isUsedByLocal;
                                return (
                                  <button
                                    key={camera.id}
                                    disabled={isDisabled}
                                    onClick={() => {
                                      if (isDisabled) return;
                                      if (selectedGlobalCamera === camera.index) {
                                        setSelectedGlobalCamera(-1);
                                        setShowGlobalCameraSelector(false);
                                      } else {
                                        setSelectedGlobalCamera(camera.index);
                                        setShowGlobalCameraSelector(false);
                                      }
                                    }}
                                    className={`w-full flex items-center gap-1.5 sm:gap-2 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-lg text-left transition-all text-[10px] sm:text-xs ${
                                      selectedGlobalCamera === camera.index
                                        ? 'bg-emerald-600 text-white'
                                        : isDisabled
                                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed opacity-50'
                                          : 'bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-950/40 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    <Webcam size={10} sm:size={12} className={selectedGlobalCamera === camera.index ? 'text-emerald-200' : 'text-slate-400'} />
                                    <span className="font-bold truncate flex-1">{camera.label}</span>
                                    {isDisabled && <span className="text-[8px] sm:text-xs text-amber-500">{t('monitor.camera.inUse')}</span>}
                                    {camera.type === 'realsense' && <span className="text-[8px] sm:text-xs text-violet-500">RealSense</span>}
                                  </button>
                                );
                              })}
                              {availableCameras.length === 0 && !isDetectingCameras && (
                                <div className="text-center py-2 sm:py-3 text-[10px] sm:text-xs text-slate-400 font-bold">{t('monitor.camera.noCamera')}</div>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Video Container - Responsive aspect */}
                <div className="relative w-full aspect-[4/3] max-w-[800px] mx-auto overflow-hidden rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(16, 185, 129, 0.1)' }}>
                  {/* Corner decorations - Hidden on small screens */}
                  <div className={`absolute top-0 left-0 w-4 sm:w-8 h-4 sm:h-8 border-t-2 border-l-2 rounded-tl-2xl sm:rounded-tl-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                  <div className={`absolute top-0 right-0 w-4 sm:w-8 h-4 sm:h-8 border-t-2 border-r-2 rounded-tr-2xl sm:rounded-tr-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                  <div className={`absolute bottom-0 left-0 w-4 sm:w-8 h-4 sm:h-8 border-b-2 border-l-2 rounded-bl-2xl sm:rounded-bl-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />
                  <div className={`absolute bottom-0 right-0 w-4 sm:w-8 h-4 sm:h-8 border-b-2 border-r-2 rounded-br-2xl sm:rounded-br-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-global)' }} />

                  <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center">
                    <CameraStream
                      className="w-full h-full object-contain"
                      fallbackImage="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=1920"
                      cameraIndex={selectedGlobalCamera}
                      cameraType="webcam"
                      serial={selectedGlobalCamera >= 0 ? availableCameras.find(c => c.index === selectedGlobalCamera)?.serial : undefined}
                      streamType="color"
                    />
                  </div>
                  <div className={`absolute top-2 sm:top-4 left-2 sm:left-4 right-2 sm:right-4 flex items-center justify-between z-elevated transition-opacity duration-200 ${cameraOverlayVisibilityClass}`}>
                    <div className="px-2 sm:px-3 py-1 sm:py-2 rounded-lg sm:rounded-xl bg-black/60 backdrop-blur-md text-white text-[8px] sm:text-xs font-black uppercase tracking-wider flex items-center gap-1 sm:gap-2 shadow-lg">
                      <Camera size={8} sm:size={12} style={{ color: 'var(--camera-global)' }} />
                      <span className="truncate">{t('monitor.camera.global')}</span>
                    </div>
                    <div className="w-1.5 sm:w-2 h-1.5 sm:h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--camera-global)', boxShadow: '0 0 8px var(--camera-global)' }} />
                  </div>
                </div>
              </div>

              {/* Local Camera Module */}
              <div className="flex-1 flex flex-col gap-3 sm:gap-4 w-full min-w-0">
                {/* Selector Bar - Responsive */}
                <div className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between relative gap-2">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'var(--camera-local)' }}>
                      <Camera size={12} sm:size={16} className="text-white" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] sm:text-xs font-black text-slate-600 dark:text-slate-200 uppercase tracking-wider">{t('monitor.camera.local')}</span>
                      <p className="text-[10px] sm:text-xs text-slate-400 dark:text-slate-500 truncate max-w-[120px] sm:max-w-[220px]">{availableCameras.find(c => c.index === selectedLocalCamera)?.label || t('monitor.camera.notSelected')}</p>
                    </div>
                  </div>
                  <div className="relative">
                    <button
                      onClick={() => { setShowLocalCameraSelector(!showLocalCameraSelector); setShowGlobalCameraSelector(false); }}
                      className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-slate-100 hover:bg-indigo-50 dark:bg-slate-800 dark:hover:bg-indigo-950/40 text-slate-600 hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-300 transition-all text-[10px] sm:text-xs font-bold border border-slate-200 dark:border-slate-700"
                    >
                      <Webcam size={10} sm:size={12} className="shrink-0" />
                      <span className="truncate max-w-[60px] sm:max-w-[120px]">{availableCameras.find(c => c.index === selectedLocalCamera)?.label || t('monitor.camera.select')}</span>
                    </button>
                    <AnimatePresence>
                      {showLocalCameraSelector && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          className="absolute top-full right-0 z-dropdown mt-2 bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 shadow-lg dark:shadow-slate-950/60 p-2 sm:p-3 min-w-[140px] sm:min-w-[160px]"
                        >
                          <div className="p-1 sm:p-2 rounded-lg sm:rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                            <div className="flex items-center justify-between mb-1.5 sm:mb-2">
                              <div className="flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-xs font-bold text-slate-400">
                                <Webcam size={8} sm:size={10} className="text-indigo-500" />
                                {t('monitor.camera.detectedCount', { count: availableCameras.length })}
                              </div>
                              <button
                                onClick={detectCameras}
                                disabled={isDetectingCameras}
                                className="text-[10px] sm:text-xs font-bold px-1.5 sm:px-2 py-0.5 rounded bg-indigo-50 text-indigo-500 hover:bg-indigo-100"
                              >
                                {isDetectingCameras ? '...' : t('monitor.actions.refresh')}
                              </button>
                            </div>
                            <div className="space-y-1 max-h-28 sm:max-h-36 overflow-y-auto">
                              {availableCameras.map((camera) => {
                                const isUsedByGlobal = selectedGlobalCamera === camera.index;
                                const isDisabled = isUsedByGlobal;
                                return (
                                  <button
                                    key={camera.id}
                                    disabled={isDisabled}
                                    onClick={() => {
                                      if (isDisabled) return;
                                      if (selectedLocalCamera === camera.index) {
                                        setSelectedLocalCamera(-1);
                                        setShowLocalCameraSelector(false);
                                      } else {
                                        setSelectedLocalCamera(camera.index);
                                        setSelectedLocalCameraType(camera.type);
                                        setSelectedLocalCameraSerial(camera.serial);
                                        setShowLocalCameraSelector(false);
                                      }
                                    }}
                                    className={`w-full flex items-center gap-1.5 sm:gap-2 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-lg text-left transition-all text-[10px] sm:text-xs ${
                                      selectedLocalCamera === camera.index
                                        ? 'bg-indigo-600 text-white'
                                        : isDisabled
                                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed opacity-50'
                                          : 'bg-white hover:bg-indigo-50 dark:bg-slate-900 dark:hover:bg-indigo-950/40 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                    }`}
                                  >
                                    <Webcam size={10} sm:size={12} className={selectedLocalCamera === camera.index ? 'text-indigo-200' : 'text-slate-400'} />
                                    <span className="font-bold truncate flex-1">{camera.label}</span>
                                    {isDisabled && <span className="text-[8px] sm:text-xs text-amber-500">{t('monitor.camera.inUse')}</span>}
                                    {camera.type === 'realsense' && <span className="text-[8px] sm:text-xs text-violet-500">RealSense</span>}
                                  </button>
                                );
                              })}
                              {availableCameras.length === 0 && !isDetectingCameras && (
                                <div className="text-center py-2 sm:py-3 text-[10px] sm:text-xs text-slate-400 font-bold">{t('monitor.camera.noCamera')}</div>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </div>

                {/* Video Container - Responsive aspect */}
                <div className="relative w-full aspect-[4/3] max-w-[800px] mx-auto overflow-hidden rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(124, 58, 237, 0.1)' }}>
                  {/* Corner decorations - Hidden on small screens */}
                  <div className={`absolute top-0 left-0 w-4 sm:w-8 h-4 sm:h-8 border-t-2 border-l-2 rounded-tl-2xl sm:rounded-tl-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                  <div className={`absolute top-0 right-0 w-4 sm:w-8 h-4 sm:h-8 border-t-2 border-r-2 rounded-tr-2xl sm:rounded-tr-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                  <div className={`absolute bottom-0 left-0 w-4 sm:w-8 h-4 sm:h-8 border-b-2 border-l-2 rounded-bl-2xl sm:rounded-bl-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />
                  <div className={`absolute bottom-0 right-0 w-4 sm:w-8 h-4 sm:h-8 border-b-2 border-r-2 rounded-br-2xl sm:rounded-br-3xl z-decor transition-opacity duration-200 hidden sm:block ${cameraOverlayVisibilityClass}`} style={{ borderColor: 'var(--camera-local)' }} />

                  <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 flex items-center justify-center">
                    <CameraStream
                      className="w-full h-full object-contain"
                      fallbackImage="https://images.unsplash.com/photo-1563206767-5b18f218e0de?auto=format&fit=crop&q=80&w=1920"
                      cameraIndex={selectedLocalCamera}
                      cameraType={selectedLocalCameraType}
                      serial={selectedLocalCameraSerial}
                      streamType={selectedStreamType}
                    />
                  </div>
                  <div className={`absolute top-2 sm:top-4 left-2 sm:left-4 right-2 sm:right-4 flex items-center justify-between z-elevated transition-opacity duration-200 ${cameraOverlayVisibilityClass}`}>
                    <div className="px-2 sm:px-3 py-1 sm:py-2 rounded-lg sm:rounded-xl bg-black/60 backdrop-blur-md text-white text-[8px] sm:text-xs font-black uppercase tracking-wider flex items-center gap-1 sm:gap-2 shadow-lg">
                      <Camera size={8} sm:size={12} style={{ color: 'var(--camera-local)' }} />
                      <span className="truncate">{t('monitor.camera.local')}</span>
                    </div>
                    <div className="w-1.5 sm:w-2 h-1.5 sm:h-2 rounded-full" style={{ backgroundColor: 'var(--camera-local)', boxShadow: '0 0 8px var(--camera-local)' }} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Algorithm Monitor View */}
        {activeMonitorSub === 'algorithm' && (
          <>
            {/* Left Panel - Responsive width */}
            <div className="w-full lg:w-[340px] xl:w-[440px] shrink-0 flex flex-col bg-slate-50/50 dark:bg-slate-950 rounded-2xl sm:rounded-[2.5rem] lg:rounded-[3.5rem] border border-slate-200 dark:border-slate-800 shadow-inner dark:shadow-slate-950 overflow-hidden">
              <div className="px-3 sm:px-4 md:px-6 lg:px-8 py-3 sm:py-4 md:py-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2 sm:gap-3 md:gap-4">
                <div className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-200 dark:shadow-indigo-950/50">
                  <Cpu size={20} sm:size={24} md:size={28} />
                </div>
                <h2 className="text-base sm:text-lg md:text-xl font-black text-slate-800 dark:text-slate-100 tracking-tight italic uppercase truncate">{t('monitor.config.currentConfig')}</h2>
              </div>

              <div className="flex-1 flex flex-col gap-3 sm:gap-4 md:gap-6 overflow-y-auto p-3 sm:p-4 md:p-6">
                {/* Teach Pendant Card */}
                <div className={`bg-white dark:bg-slate-900 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-xl dark:shadow-slate-950/50 flex flex-col gap-3 sm:gap-4 md:gap-6 relative overflow-hidden group shrink-0 min-h-[280px] sm:min-h-[350px] lg:min-h-[400px] transition-all duration-300 ${
                  isDrawerOpen ? 'opacity-35 grayscale blur-[2px]' : ''
                }`}>
                  <div className="absolute top-0 right-0 w-24 sm:w-32 h-24 sm:h-32 bg-indigo-500/5 rounded-full blur-3xl -mr-12 sm:-mr-16 -mt-12 sm:-mt-16" />

                  <div className="flex flex-wrap items-center justify-between gap-2 relative z-elevated">
                    <h3 className="text-[10px] sm:text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5 sm:gap-3">
                      <Gamepad2 size={12} sm:size={14} className="text-indigo-600" /> {t('monitor.config.teachPendant')}
                    </h3>
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      {robotConnected === null ? (
                        <>
                          <div className="w-1 sm:w-1.5 h-1 sm:h-1.5 rounded-full bg-amber-500 animate-pulse" />
                          <span className="text-[10px] sm:text-xs font-black text-amber-600 uppercase tracking-tighter truncate">{t('monitor.robot.connecting')}</span>
                        </>
                      ) : robotConnected ? (
                        <>
                          <div className="w-1 sm:w-1.5 h-1 sm:h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_#10b981]" />
                          <span className="text-[10px] sm:text-xs font-black text-emerald-600 uppercase tracking-tighter truncate">{t('monitor.robot.online')}</span>
                        </>
                      ) : (
                        <>
                          <div className="w-1 sm:w-1.5 h-1 sm:h-1.5 rounded-full bg-slate-400" />
                          <span className="text-[10px] sm:text-xs font-black text-slate-500 uppercase tracking-tighter truncate">{t('monitor.robot.offline')}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-50 dark:bg-slate-950 rounded-2xl sm:rounded-3xl p-3 sm:p-4 md:p-5 border border-slate-200 dark:border-slate-800 flex flex-col gap-3 sm:gap-4 md:gap-5 relative z-elevated flex-1">
                    <div className="h-40 sm:h-48 md:h-56 lg:h-64 relative">
                      <RobotModel3D joints={joints} />
                    </div>
                  </div>
                </div>

                {/* Global Camera Card */}
                <div className="bg-white dark:bg-slate-900 p-3 sm:p-4 rounded-2xl sm:rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 flex flex-col gap-2 sm:gap-3 md:gap-4 relative">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:px-2 relative">
                    <h3 className="text-[10px] sm:text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5 sm:gap-2">
                      <Activity size={12} sm:size={14} className="text-indigo-600" /> {t('monitor.camera.global')}
                    </h3>
                    <div className="flex items-center gap-1.5 sm:gap-2 relative">
                      <div className="w-1.5 sm:w-2 h-1.5 sm:h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <button
                        onClick={() => { setShowGlobalCameraSelector(!showGlobalCameraSelector); setShowLocalCameraSelector(false); }}
                        className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-0.5 sm:py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-500 hover:text-indigo-600 transition-all text-[10px] sm:text-xs font-bold uppercase tracking-wider"
                      >
                        <Webcam size={9} sm:size={11} className="shrink-0" />
                        <span className="truncate max-w-[60px] sm:max-w-[100px]">{availableCameras.find(c => c.index === selectedGlobalCamera)?.label || t('monitor.camera.select')}</span>
                      </button>
                      {showGlobalCameraSelector && (
                        <div className="absolute top-full right-0 z-dropdown mt-1 sm:mt-2 p-2 sm:p-3 rounded-xl sm:rounded-2xl bg-white border border-slate-200 shadow-xl min-w-[160px] sm:min-w-[200px]">
                          <div className="flex items-center justify-between mb-2 sm:mb-3">
                            <div className="flex items-center gap-1 sm:gap-2 text-[10px] sm:text-xs font-black text-slate-400 uppercase tracking-widest">
                              <Webcam size={10} sm:size={12} className="text-indigo-500" />
                              {t('monitor.camera.detectedCount', { count: availableCameras.length })}
                            </div>
                            <button
                              onClick={detectCameras}
                              disabled={isDetectingCameras}
                              className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-500 text-[10px] sm:text-xs font-bold uppercase tracking-wider transition-all"
                            >
                              <Search size={8} sm:size={10} className={isDetectingCameras ? 'animate-spin' : ''} />
                              {isDetectingCameras ? '...' : t('monitor.actions.refresh')}
                            </button>
                          </div>
                          <div className="space-y-1 max-h-24 sm:max-h-32 overflow-y-auto">
                            {availableCameras.map((camera) => {
                              const isUsedByLocal = selectedLocalCamera === camera.index;
                              const isUsedByGlobal = selectedGlobalCamera === camera.index;
                              const isDisabled = isUsedByLocal;

                              return (
                                <button
                                  key={camera.id}
                                  disabled={isDisabled}
                                  onClick={() => {
                                    if (isDisabled) return;
                                    if (selectedGlobalCamera === camera.index) {
                                      setSelectedGlobalCamera(-1);
                                      setShowGlobalCameraSelector(false);
                                    } else {
                                      setSelectedGlobalCamera(camera.index);
                                      setShowGlobalCameraSelector(false);
                                    }
                                  }}
                                  className={`w-full flex items-center gap-2 sm:gap-3 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl text-left transition-all text-[10px] sm:text-xs ${
                                    isUsedByGlobal
                                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200'
                                      : isDisabled
                                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                                        : 'bg-white hover:bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <Webcam size={10} sm:size={14} className={isUsedByGlobal ? 'text-indigo-200' : isDisabled ? 'text-slate-300' : 'text-slate-400'} />
                                  <div className="flex-1 min-w-0">
                                    <div className={`font-black truncate flex flex-wrap items-center gap-1 sm:gap-2 ${isUsedByGlobal ? '' : isDisabled ? 'text-slate-400' : 'text-slate-700'}`}>
                                      {camera.label}
                                      {isDisabled && (
                                        <span className="text-[8px] sm:text-xs font-bold px-1 py-0.5 rounded-md bg-amber-100 text-amber-600">{t('monitor.camera.inUse')}</span>
                                      )}
                                    </div>
                                    <div className={`text-[8px] sm:text-xs font-bold uppercase tracking-wider ${isUsedByGlobal ? 'text-indigo-200' : 'text-slate-400'}`}>
                                      {camera.id.slice(0, 8)}
                                    </div>
                                  </div>
                                  {isUsedByGlobal && <Check size={10} sm:size={12} className="text-indigo-200 shrink-0" />}
                                </button>
                              );
                            })}
                            {availableCameras.length === 0 && !isDetectingCameras && (
                              <div className="text-center py-2 sm:py-4 text-[10px] sm:text-xs text-slate-400 font-bold">{t('monitor.camera.noCamera')}</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <CameraStream
                    className="aspect-video rounded-xl sm:rounded-[2rem]"
                    fallbackImage="https://images.unsplash.com/photo-1581092160562-40aa08e78837?auto=format&fit=crop&q=80&w=800"
                    cameraIndex={selectedGlobalCamera}
                    cameraType={selectedLocalCameraType}
                    serial={selectedLocalCameraSerial}
                    streamType={selectedStreamType}
                  />
                </div>

                {/* Local Camera Card */}
                <div className="bg-white dark:bg-slate-900 p-3 sm:p-4 rounded-2xl sm:rounded-[2.5rem] border border-slate-200 dark:border-slate-800 shadow-sm dark:shadow-slate-950/40 flex flex-col gap-2 sm:gap-3 md:gap-4 relative">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 sm:px-2 relative">
                    <h3 className="text-[10px] sm:text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5 sm:gap-2">
                      <Activity size={12} sm:size={14} className="text-indigo-600" /> {t('monitor.camera.local')}
                    </h3>
                    <div className="flex items-center gap-1.5 sm:gap-2 relative">
                      <div className="w-1.5 sm:w-2 h-1.5 sm:h-2 rounded-full bg-indigo-500" />
                      <button
                        onClick={() => { setShowLocalCameraSelector(!showLocalCameraSelector); setShowGlobalCameraSelector(false); }}
                        className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-0.5 sm:py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-500 hover:text-indigo-600 transition-all text-[10px] sm:text-xs font-bold uppercase tracking-wider"
                      >
                        <Webcam size={9} sm:size={11} className="shrink-0" />
                        <span className="truncate max-w-[60px] sm:max-w-[100px]">{availableCameras.find(c => c.index === selectedLocalCamera)?.label || t('monitor.camera.select')}</span>
                      </button>
                      {showLocalCameraSelector && (
                        <div className="absolute top-full right-0 z-dropdown mt-1 sm:mt-2 p-2 sm:p-3 rounded-xl sm:rounded-2xl bg-white border border-slate-200 shadow-xl min-w-[160px] sm:min-w-[200px]">
                          <div className="flex items-center justify-between mb-2 sm:mb-3">
                            <div className="flex items-center gap-1 sm:gap-2 text-[10px] sm:text-xs font-black text-slate-400 uppercase tracking-widest">
                              <Webcam size={10} sm:size={12} className="text-indigo-500" />
                              {t('monitor.camera.detectedCount', { count: availableCameras.length })}
                            </div>
                            <button
                              onClick={detectCameras}
                              disabled={isDetectingCameras}
                              className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-500 text-[10px] sm:text-xs font-bold uppercase tracking-wider transition-all"
                            >
                              <Search size={8} sm:size={10} className={isDetectingCameras ? 'animate-spin' : ''} />
                              {isDetectingCameras ? '...' : t('monitor.actions.refresh')}
                            </button>
                          </div>
                          <div className="space-y-1 max-h-24 sm:max-h-32 overflow-y-auto">
                            {availableCameras.map((camera) => {
                              const isUsedByGlobal = selectedGlobalCamera === camera.index;
                              const isUsedByLocal = selectedLocalCamera === camera.index;
                              const isDisabled = isUsedByGlobal;

                              return (
                                <button
                                  key={camera.id}
                                  disabled={isDisabled}
                                  onClick={() => {
                                    if (isDisabled) return;
                                    if (selectedLocalCamera === camera.index) {
                                      setSelectedLocalCamera(-1);
                                      setShowLocalCameraSelector(false);
                                    } else {
                                      setSelectedLocalCamera(camera.index);
                                      setSelectedLocalCameraType(camera.type);
                                      setSelectedLocalCameraSerial(camera.serial);
                                      setShowLocalCameraSelector(false);
                                    }
                                  }}
                                  className={`w-full flex items-center gap-2 sm:gap-3 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl text-left transition-all text-[10px] sm:text-xs ${
                                    isUsedByLocal
                                      ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200'
                                      : isDisabled
                                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                                        : 'bg-white hover:bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  <Webcam size={10} sm:size={14} className={isUsedByLocal ? 'text-indigo-200' : isDisabled ? 'text-slate-300' : 'text-slate-400'} />
                                  <div className="flex-1 min-w-0">
                                    <div className={`font-black truncate flex flex-wrap items-center gap-1 sm:gap-2 ${isUsedByLocal ? '' : isDisabled ? 'text-slate-400' : 'text-slate-700'}`}>
                                      {camera.label}
                                      {isDisabled && (
                                        <span className="text-[8px] sm:text-xs font-bold px-1 py-0.5 rounded-md bg-amber-100 text-amber-600">{t('monitor.camera.inUse')}</span>
                                      )}
                                    </div>
                                    <div className={`text-[8px] sm:text-xs font-bold uppercase tracking-wider ${isUsedByLocal ? 'text-indigo-200' : 'text-slate-400'}`}>
                                      {camera.id.slice(0, 8)}
                                    </div>
                                  </div>
                                  {isUsedByLocal && <Check size={10} sm:size={12} className="text-indigo-200 shrink-0" />}
                                </button>
                              );
                            })}
                            {availableCameras.length === 0 && !isDetectingCameras && (
                              <div className="text-center py-2 sm:py-4 text-[10px] sm:text-xs text-slate-400 font-bold">{t('monitor.camera.noCamera')}</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <CameraStream
                    className="aspect-video rounded-xl sm:rounded-[2rem]"
                    fallbackImage="https://images.unsplash.com/photo-1563206767-5b18f218e0de?auto=format&fit=crop&q=80&w=800"
                    cameraIndex={selectedLocalCamera}
                    cameraType={selectedLocalCameraType}
                    serial={selectedLocalCameraSerial}
                    streamType={selectedStreamType}
                  />
                </div>
              </div>
            </div>

            {/* Right Panel - Results - Responsive */}
            <div className="flex-1 flex flex-col bg-white rounded-2xl sm:rounded-[2.5rem] lg:rounded-[3.5rem] border border-slate-200 shadow-[0_40px_100px_rgba(0,0,0,0.03)] overflow-hidden min-h-[400px]">
              <div className="shrink-0 px-3 sm:px-4 md:px-6 lg:px-10 py-3 sm:py-4 md:py-6 lg:py-8 border-b border-slate-50 bg-gradient-to-r from-slate-50 to-white flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 sm:gap-4 md:gap-6 min-w-0">
                  <div className="w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 bg-indigo-600 text-white rounded-xl sm:rounded-2xl shadow-xl shadow-indigo-100 flex items-center justify-center">
                    <Trello size={20} sm:size={24} md:size={28} />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg md:text-xl font-black text-slate-800 tracking-tighter uppercase italic leading-none mb-1 sm:mb-2 truncate max-w-[120px] sm:max-w-[200px]">{t('monitor.resultsPanel.title')}</h2>
                    <div className="flex flex-wrap items-center gap-2 sm:gap-4 min-w-0">
                      <div className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1 sm:gap-2">
                        <Boxes size={10} sm:size={14} className="text-indigo-400" /> <span className="truncate">Modular_Sequence</span>
                      </div>
                      <div className="w-0.5 sm:w-1 h-1 sm:h-1 rounded-full bg-slate-200" />
                      <div className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1 sm:gap-2">
                        <Clock size={10} sm:size={14} /> <span className="truncate">Sync: {currentBjTime} (BJ)</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* History Controls - Responsive */}
                <div className="flex flex-wrap items-center gap-2 sm:gap-3 bg-white p-1 sm:p-2 pl-3 sm:pl-6 pr-1.5 sm:pr-3 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm group hover:border-indigo-400 transition-all">
                  <div className="flex flex-col items-start mr-1 sm:mr-2">
                    <span className="text-[8px] sm:text-[10px] font-black text-slate-300 uppercase leading-none mb-0.5 sm:mb-1 tracking-[0.15em] sm:tracking-[0.2em]">History</span>
                    <span className="text-[8px] sm:text-[10px] font-black text-slate-600 uppercase">{t('monitor.history.trace')}</span>
                  </div>
                  
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-3 relative">
                    <div ref={historyPanelRef} className="relative">
                      <span className="text-[8px] sm:text-[10px] font-black text-rose-400 uppercase leading-none mb-0.5 sm:mb-1 tracking-widest hidden sm:block">Active_Time</span>
                      <button
                        onClick={() => setIsHistoryPanelOpen(!isHistoryPanelOpen)}
                        className="flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-lg text-[8px] sm:text-[10px] font-black transition-all bg-rose-50 text-rose-500 hover:bg-rose-100 border border-rose-100 min-w-[80px] sm:min-w-[116px] justify-between"
                      >
                        <Calendar size={7} sm:size={9} />
                        <span className="truncate">{historyTriggerLabel}</span>
                        <ChevronDown size={6} sm:size={8} className={`transition-transform duration-200 ${isHistoryPanelOpen ? 'rotate-180' : ''}`} />
                      </button>

                      <AnimatePresence>
                        {isHistoryPanelOpen && (
                          <motion.div
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.15 }}
                            className="absolute top-[calc(100%+4px) sm:top-[calc(100%+8px)] left-0 bg-white rounded-lg sm:rounded-xl border border-slate-200 shadow-xl shadow-slate-200/50 z-overlay-content overflow-hidden min-w-[120px] sm:min-w-[146px]"
                          >
                            <div className="max-h-[160px] sm:max-h-[240px] overflow-y-auto custom-scrollbar py-1">
                              {isHistoryLoading ? (
                                <div className="px-2 py-2 sm:py-3 text-center text-[8px] sm:text-[10px] text-rose-300 font-bold">{t('monitor.history.loadingTime')}</div>
                              ) : historyTimeOptions.length > 0 ? (
                                historyTimeOptions.map(timestamp => (
                                  <button
                                    key={timestamp}
                                    onClick={() => {
                                      loadHistoryTime(timestamp);
                                      setIsHistoryPanelOpen(false);
                                    }}
                                    className={`w-full text-left px-1.5 sm:px-2 py-1 sm:py-1.5 text-[8px] sm:text-[10px] font-black transition-all flex items-center justify-between gap-1 sm:gap-2 ${
                                      selectedHistoryTime === timestamp
                                        ? 'bg-rose-600 text-white'
                                        : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
                                    }`}
                                  >
                                    <span className="truncate">{formatHistoryTime(timestamp)}</span>
                                    {selectedHistoryTime === timestamp && <CheckCircle2 size={6} sm:size={8} />}
                                  </button>
                                ))
                              ) : !isHistoryDefault || activeDates.length === 0 ? (
                                <div className="px-2 py-2 sm:py-3 text-center text-[8px] sm:text-[10px] text-slate-300 font-bold">{t('monitor.history.noHistoryTime')}</div>
                              ) : (
                                activeDates.map(date => (
                                  <button
                                    key={date}
                                    onClick={() => {
                                      loadHistoryDate(date);
                                      setIsHistoryPanelOpen(false);
                                    }}
                                    className={`w-full text-left px-1.5 sm:px-2 py-1 sm:py-1.5 text-[8px] sm:text-[10px] font-black transition-all flex items-center justify-between ${
                                      selectedDate === date
                                        ? 'bg-rose-600 text-white'
                                        : 'text-slate-600 hover:bg-rose-50 hover:text-rose-600'
                                    }`}
                                  >
                                    <span className="truncate">{date}</span>
                                    {selectedDate === date && <CheckCircle2 size={6} sm:size={8} />}
                                  </button>
                                ))
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    <div className="hidden sm:block w-px h-4 sm:h-6 bg-slate-100 mx-1 sm:mx-2" />

                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(e) => {
                        loadHistoryDate(e.target.value);
                        setIsHistoryPanelOpen(false);
                      }}
                      className={`bg-slate-50 text-[8px] sm:text-[10px] font-black outline-none px-1.5 sm:px-3 py-0.5 sm:py-1 rounded-lg sm:rounded-xl border cursor-pointer transition-all max-w-[100px] sm:max-w-[150px] ${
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
                      title={t('monitor.history.resetDefault')}
                      className={`w-6 h-6 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl border flex items-center justify-center transition-all ${
                        isHistoryDefault
                          ? 'text-slate-300 border-slate-100 bg-slate-50 cursor-not-allowed'
                          : 'text-slate-500 border-slate-200 bg-white hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50'
                      }`}
                    >
                      <RotateCcw size={10} sm:size={13} />
                    </button>
                  </div>
                </div>
              </div>
              
              <div className="flex-1 overflow-x-auto overflow-y-hidden p-3 sm:p-4 md:p-6 lg:p-10">
                <div className="flex flex-nowrap gap-3 sm:gap-4 md:gap-6 lg:gap-10 h-full items-start min-w-0">
                  <AnimatePresence mode="popLayout">
                    {displayResults.map((res, idx) => (
                      <motion.div
                        key={res.id}
                        initial={{ opacity: 0, scale: 0.95, y: 20 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        transition={{ delay: idx * 0.04, type: 'spring', stiffness: 100 }}
                        className={`w-[200px] sm:w-[240px] md:w-[280px] lg:w-[320px] xl:w-[360px] h-full max-h-[300px] sm:max-h-[380px] md:max-h-[460px] lg:max-h-[520px] rounded-xl sm:rounded-2xl md:rounded-[2.5rem] lg:rounded-[3.5rem] overflow-hidden shrink-0 flex flex-col border transition-all duration-500 ${
                          res.status === 'pending'
                            ? 'bg-slate-50/50 border-slate-100 opacity-30 grayscale blur-[0.5px]'
                            : res.status === 'failed'
                            ? 'bg-white border-red-300 shadow-sm hover:shadow-2xl hover:border-red-400 group'
                            : 'bg-white border-slate-200 shadow-sm hover:shadow-2xl hover:border-indigo-400 group'
                        }`}
                      >
                        <div className="h-32 sm:h-40 md:h-48 lg:h-56 bg-slate-900 relative shrink-0 overflow-hidden">
                          <img
                            src={res.img}
                            className="w-full h-full object-cover transition-all duration-1000 opacity-60 group-hover:opacity-100 group-hover:scale-110"
                            alt={mt(res.mode)}
                          />
                          <div className="absolute top-3 sm:top-4 md:top-6 left-3 sm:left-4 md:left-6 w-8 sm:w-10 md:w-12 h-8 sm:h-10 md:h-12 rounded-xl sm:rounded-2xl bg-black/40 backdrop-blur-3xl border border-white/20 flex flex-col items-center justify-center text-white shadow-2xl">
                            <span className="text-[8px] sm:text-xs md:text-sm font-black opacity-40 leading-none mb-0.5">NODE</span>
                            <span className="text-[10px] sm:text-sm md:text-base font-black italic">{idx + 1 < 10 ? `0${idx + 1}` : idx + 1}</span>
                          </div>
                          <div className={`absolute bottom-2 sm:bottom-3 md:bottom-4 lg:bottom-6 left-2 sm:left-3 md:left-4 lg:left-6 px-2 sm:px-3 md:px-4 lg:px-5 py-1 sm:py-1.5 md:py-2 rounded-lg sm:rounded-xl text-[8px] sm:text-xs md:text-sm font-black uppercase tracking-[0.1em] sm:tracking-[0.15em] md:tracking-[0.2em] border backdrop-blur-3xl shadow-xl transition-all ${
                            res.status === 'completed' ? 'bg-emerald-500 text-white border-emerald-400' :
                            res.status === 'failed' ? 'bg-red-500 text-white border-red-400' :
                            'bg-slate-800/80 text-slate-500 border-white/5'
                          }`}>
                            {res.status === 'completed' ? t('monitor.results.success') : res.status === 'failed' ? t('monitor.results.failed') : t('monitor.results.pending')}
                          </div>
                        </div>

                        <div className="p-3 sm:p-4 md:p-5 lg:p-6 xl:p-8 flex-1 flex flex-col justify-between bg-white overflow-y-auto">
                          <div>
                            <div className="flex justify-between items-start mb-2 sm:mb-3 md:mb-4">
                              <div className="min-w-0">
                                <h4 className="text-sm sm:text-base md:text-lg lg:text-xl font-black text-slate-800 tracking-tighter leading-tight mb-0.5 sm:mb-1 md:mb-2 uppercase italic truncate max-w-[120px] sm:max-w-[150px] md:max-w-[170px] lg:max-w-[190px]">{mt(res.mode)}</h4>
                                <p className="text-[10px] sm:text-xs md:text-sm lg:text-base font-black text-indigo-400 uppercase tracking-[0.1em] sm:tracking-[0.15em] md:tracking-[0.2em] lg:tracking-[0.3em] truncate max-w-[120px] sm:max-w-[150px] md:max-w-[170px] lg:max-w-[190px]">Algorithm_Node</p>
                              </div>
                              <div className="flex flex-col items-end">
                                <span className="text-[10px] sm:text-xs md:text-sm lg:text-base font-black text-slate-400 bg-slate-50 px-1 sm:px-1.5 md:px-2 lg:px-3 py-0.5 sm:py-1 md:py-1.5 rounded-lg sm:rounded-xl border border-slate-100 flex items-center gap-0.5 sm:gap-1">
                                  <Clock size={8} sm:size={10} md:size={12} lg:size={14} /> {res.time}
                                </span>
                                <span className="text-[8px] sm:text-[10px] md:text-xs lg:text-sm font-black text-slate-300 uppercase tracking-tighter mt-0.5 sm:mt-1">Beijing_Time</span>
                              </div>
                            </div>

                            <div className={`p-2 sm:p-3 md:p-4 lg:p-5 rounded-lg sm:rounded-xl md:rounded-2xl border transition-all duration-300 overflow-y-auto ${
                              res.status === 'pending'
                                ? 'bg-slate-100/50 border-slate-200 text-slate-300'
                                : 'bg-gradient-to-br from-slate-50 to-indigo-50/30 border-indigo-100/80 text-indigo-900 shadow-sm'
                            }`}>
                              <div className="text-[8px] sm:text-xs md:text-sm lg:text-base font-black uppercase tracking-[0.08em] sm:tracking-[0.1em] md:tracking-[0.15em] lg:tracking-[0.2em] mb-1.5 sm:mb-2 md:mb-3 opacity-40 flex items-center gap-0.5 sm:gap-1 md:gap-1.5">
                                <span className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-current animate-pulse shadow-[0_0_6px_currentColor]" />
                                Metrics
                              </div>
                              {res.status === 'pending' ? (
                                <p className="text-xs sm:text-sm md:text-base lg:text-lg font-bold italic opacity-50">{metricLineText(res.metric)}</p>
                              ) : (
                                <div className="flex flex-col gap-1.5 sm:gap-2 md:gap-3">
                                  {res.metric.split('|').map((item: string, mIdx: number) => {
                                    const parts = item.trim().split(':');
                                    const rawKey = parts[0]?.trim() || '';
                                    const key = normalizeMetricKey(res.mode, rawKey, mIdx);
                                    const value = parts.slice(1).join(':').trim() || '';
                                    const isPercent = value.includes('%');
                                    const numVal = parseFloat(value);
                                    const hasNumber = !isNaN(numVal);
                                    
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
                                      <div key={mIdx} className="flex flex-col gap-0.5 sm:gap-1 md:gap-1.5 min-w-0">
                                        <div className="flex items-start gap-0.5 sm:gap-1 md:gap-1.5 min-w-0">
                                          <span className="text-[8px] sm:text-xs md:text-sm font-black uppercase tracking-wider text-slate-400 flex items-center gap-0.5 sm:gap-1 shrink-0 pt-0.5">
                                            <span className={`w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full ${dotColor}`} />
                                            {metricText(key)}
                                          </span>
                                          <span className="text-[8px] sm:text-xs md:text-sm text-slate-300 shrink-0 pt-0.5">:</span>
                                          <span className="text-[10px] sm:text-sm md:text-base font-black text-slate-700 tracking-tight break-words min-w-0">{value}</span>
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
                            <div className="flex items-center justify-between pt-2 sm:pt-3 md:pt-4 lg:pt-6 border-t border-slate-50 mt-2 sm:mt-3 md:mt-4">
                              <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3 text-emerald-600">
                                <CheckCircle2 size={12} sm:size={14} md:size={16} lg:size={20} />
                                <span className="text-[8px] sm:text-xs md:text-sm font-black uppercase tracking-widest">{t('monitor.resultsPanel.saved')}</span>
                              </div>
                              <Maximize2
                                size={12} sm:size={14} md:size={16} lg:size={20}
                                className="text-slate-200 group-hover:text-indigo-600 cursor-pointer transition-all hover:scale-125"
                                onClick={() => setZoomedResultId(res.id)}
                              />
                            </div>
                          )}
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  <div className="w-32 sm:w-48 md:w-64 shrink-0 flex flex-col items-center justify-center gap-6 sm:gap-8 md:gap-10 opacity-5">
                    <div className="w-0.5 sm:w-1 h-40 sm:h-60 md:h-80 bg-indigo-500 rounded-full" />
                    <span className="text-[10px] sm:text-sm font-black text-indigo-600 uppercase tracking-[0.4em] sm:tracking-[0.6em] md:tracking-[0.8em] [writing-mode:vertical-lr] italic">End_Of_Flow</span>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Drawer - Responsive */}
      <div className="fixed top-0 right-0 h-full pointer-events-none">
        <AnimatePresence>
          {!isDrawerOpen && userRole !== 'operator' ? (
            <motion.button
              initial={{ x: 20, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 20, opacity: 0 }}
              onClick={() => setIsDrawerOpen(true)}
              className="absolute top-1/2 -translate-y-1/2 right-0 w-10 sm:w-12 h-40 sm:h-56 bg-[#0F172A] text-white rounded-l-2xl sm:rounded-l-[3rem] flex flex-col items-center justify-center border-l-4 border-indigo-500 shadow-2xl pointer-events-auto hover:w-14 sm:hover:w-16 transition-all group z-floating-rail"
            >
              <ChevronLeft size={18} sm:size={24} className="mb-2 sm:mb-4 group-hover:-translate-x-1 transition-transform" />
              <span className="[writing-mode:vertical-lr] text-[8px] sm:text-xs font-black uppercase tracking-[0.3em] sm:tracking-[0.6em] opacity-40">{t('monitor.drawer.algorithmModule')}</span>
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
                className="absolute top-0 right-0 h-full w-[320px] sm:w-[400px] md:w-[500px] bg-[#0F172A] border-l border-slate-800 shadow-2xl flex flex-col pointer-events-auto p-4 sm:p-6 md:p-8 lg:p-16 z-overlay-drawer overflow-hidden"
              >
                <div className="flex items-center justify-between mb-4 sm:mb-8 md:mb-12 lg:mb-16">
                  <div>
                    <h4 className="text-white font-black text-lg sm:text-xl md:text-2xl tracking-tighter uppercase italic leading-none mb-2 sm:mb-3">{t('monitor.drawer.title')}</h4>
                    <p className="text-slate-500 font-bold text-[10px] sm:text-xs uppercase tracking-[0.2em] sm:tracking-[0.3em]">{t('monitor.drawer.subtitle')}</p>
                  </div>
                  <button 
                    onClick={() => setIsDrawerOpen(false)}
                    className="p-2 sm:p-3 md:p-4 text-slate-500 hover:text-white bg-white/5 rounded-xl sm:rounded-2xl md:rounded-3xl transition-all hover:bg-indigo-600"
                  >
                    <ChevronRight size={20} sm:size={24} md:size={28} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto overflow-x-hidden pr-1 sm:pr-2 md:pr-4 space-y-4 sm:space-y-5 md:space-y-6">
                  <button 
                    onClick={() => handleModeChange('全流程自动')}
                    className={`w-full relative p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-[2.5rem] md:rounded-[3rem] border-2 transition-all duration-500 flex flex-col gap-3 sm:gap-4 md:gap-6 overflow-hidden ${
                      taskMode === '全流程自动' 
                        ? 'bg-gradient-to-br from-indigo-600 to-indigo-800 border-indigo-400 scale-[1.02]' 
                        : 'bg-white/5 border-white/10 hover:border-indigo-500 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-3 sm:gap-4 md:gap-6 relative z-elevated">
                      <div className={`w-12 h-12 sm:w-14 sm:h-14 md:w-18 md:h-18 rounded-2xl sm:rounded-[2rem] flex items-center justify-center shadow-2xl transition-all duration-500 ${
                        taskMode === '全流程自动' ? 'bg-white text-indigo-600 rotate-12' : 'bg-slate-800 text-slate-400 group-hover:text-indigo-400'
                      }`}>
                        <Zap size={24} sm:size={28} md:size={36} className={taskMode === '全流程自动' ? 'fill-current' : ''} />
                      </div>
                      <div className="text-left min-w-0">
                        <span className={`text-base sm:text-lg md:text-xl font-black uppercase tracking-tight italic block leading-none mb-1 sm:mb-2 truncate ${taskMode === '全流程自动' ? 'text-white' : 'text-slate-200'}`}>{t('monitor.modes.fullAuto.longTitle')}</span>
                        <span className={`text-[8px] sm:text-[10px] md:text-xs font-bold uppercase tracking-[0.15em] sm:tracking-[0.2em] block truncate ${taskMode === '全流程自动' ? 'text-indigo-100' : 'text-slate-500'}`}>Full_Lifecycle_Automation</span>
                      </div>
                    </div>
                    <p className={`text-left text-xs sm:text-sm font-medium leading-relaxed relative z-elevated ${taskMode === '全流程自动' ? 'text-white/80' : 'text-slate-500'}`}>
                      {t('monitor.modes.fullAuto.longDesc')}
                    </p>
                  </button>

                  <div className="grid grid-cols-1 gap-3 sm:gap-4">
                    {subModes.map((mode) => (
                      <React.Fragment key={mode.id}>
                        {mode.id === '目标检测' ? (
                          <>
                            <button 
                              onClick={() => handleSubModeClick(mode.id)} 
                              className={`w-full flex items-center gap-3 sm:gap-4 md:gap-6 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id 
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]' 
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={18} sm:size={22} md:size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                <span className={`text-xs sm:text-sm md:text-base font-black uppercase tracking-widest leading-none block mb-1 sm:mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                  {mt(mode.id)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                  <span className="text-[8px] sm:text-xs font-bold opacity-30 uppercase tracking-tighter">{phaseText(mode.phase)}_Process</span>
                                  <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-slate-700" />
                                  <span className="text-[8px] sm:text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate max-w-[100px] sm:max-w-[150px]">{md(mode.id)}</span>
                                </div>
                              </div>
                              {taskMode === '目标检测' && (
                                <>
                                  <div className="w-2 sm:w-3 h-2 sm:h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-[8px] sm:text-xs font-black text-indigo-400 ml-1 sm:ml-2 shrink-0">
                                    {selectedDetectionModel === 'yolo26' ? 'yolo26' : 'XNet'}
                                  </span>
                                </>
                              )}
                            </button>

                            {isModelSelectorOpen && taskMode === '目标检测' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-1 sm:mt-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 mb-3 sm:mb-4 md:mb-6">
                                  <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                    <Layers size={18} sm:size={22} md:size={26} className="text-indigo-400" />
                                    <span className="text-sm sm:text-base font-black uppercase tracking-widest truncate">{t('monitor.metrics.detectionModel')}</span>
                                  </div>
                                  <button 
                                    onClick={handleModelSelectorQuit}
                                    className="flex items-center gap-1 sm:gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={14} sm:size={18} />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">{t('monitor.actions.close')}</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
                                  {targetDetectionModels.map((model) => (
                                    <button
                                      key={model.id}
                                      onClick={() => handleModelSelect(model.id)}
                                      className="w-full p-3 sm:p-4 md:p-5 rounded-lg sm:rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex flex-wrap items-center justify-between gap-2 sm:gap-4 min-w-0"
                                    >
                                      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Layers size={14} sm:size={18} md:size={20} />
                                        </div>
                                        <div className="min-w-0 text-left">
                                          <span className="text-xs sm:text-sm font-black text-white block truncate">{model.name}</span>
                                          <span className="text-[8px] sm:text-xs text-slate-400 block mt-0.5 sm:mt-1 line-clamp-2 break-words">{detectionModelDescText(model.id)}</span>
                                        </div>
                                      </div>
                                      {selectedDetectionModel === model.id && (
                                        <CheckCircle2 size={14} sm:size={18} md:size={20} className="text-emerald-500 shrink-0" />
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
                              className={`w-full flex items-center gap-3 sm:gap-4 md:gap-6 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={18} sm:size={22} md:size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                <span className={`text-xs sm:text-sm md:text-base font-black uppercase tracking-widest leading-none block mb-1 sm:mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                  {mt(mode.id)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                  <span className="text-[8px] sm:text-xs font-bold opacity-30 uppercase tracking-tighter">{phaseText(mode.phase)}_Process</span>
                                  <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-slate-700" />
                                  <span className="text-[8px] sm:text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate max-w-[100px] sm:max-w-[150px]">{md(mode.id)}</span>
                                </div>
                              </div>
                              {taskMode === '目标选择' && (
                                <>
                                  <div className="w-2 sm:w-3 h-2 sm:h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-[8px] sm:text-xs font-black text-indigo-400 ml-1 sm:ml-2 shrink-0" title={t('monitor.metrics.selectionMode', { value: selectionMode })}>
                                    {selectionMode === 'auto' ? t('monitor.values.auto') : t('monitor.values.manual')}
                                  </span>
                                </>
                              )}
                            </button>

                            {isSelectionModeOpen && taskMode === '目标选择' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-1 sm:mt-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 mb-3 sm:mb-4 md:mb-6">
                                  <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                    <MousePointerClick size={18} sm:size={22} md:size={26} className="text-indigo-400" />
                                    <span className="text-sm sm:text-base font-black uppercase tracking-widest truncate">{t('monitor.metrics.selectionMode')}</span>
                                  </div>
                                  <button
                                    onClick={handleSelectionModeQuit}
                                    className="flex items-center gap-1 sm:gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={14} sm:size={18} />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">{t('monitor.actions.close')}</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
                                  {selectionModeOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSelectionModeSelectUnified(opt.id)}
                                      className="w-full p-3 sm:p-4 md:p-5 rounded-lg sm:rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex flex-wrap items-center justify-between gap-2 sm:gap-4 min-w-0"
                                    >
                                      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <opt.icon size={14} sm:size={18} md:size={20} />
                                        </div>
                                        <div className="min-w-0 text-left">
                                          <span className="text-xs sm:text-sm font-black text-white block truncate">{selectionModeNameText(opt.id)}</span>
                                          <span className="text-[8px] sm:text-xs text-slate-400 block mt-0.5 sm:mt-1 line-clamp-2 break-words">{selectionModeDescText(opt.id)}</span>
                                        </div>
                                      </div>
                                      {selectionMode === opt.id && (
                                        <CheckCircle2 size={14} sm:size={18} md:size={20} className="text-emerald-500 shrink-0" />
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
                              className={`w-full flex items-center gap-3 sm:gap-4 md:gap-6 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={18} sm:size={22} md:size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                <span className={`text-xs sm:text-sm md:text-base font-black uppercase tracking-widest leading-none block mb-1 sm:mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                  {mt(mode.id)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                  <span className="text-[8px] sm:text-xs font-bold opacity-30 uppercase tracking-tighter">{phaseText(mode.phase)}_Process</span>
                                  <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-slate-700" />
                                  <span className="text-[8px] sm:text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate max-w-[100px] sm:max-w-[150px]">{md(mode.id)}</span>
                                </div>
                              </div>
                              {taskMode === '目标分割' && (
                                <>
                                  <div className="w-2 sm:w-3 h-2 sm:h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-[8px] sm:text-xs font-black text-indigo-400 ml-1 sm:ml-2 shrink-0 max-w-16 sm:max-w-24 truncate">
                                    {selectedSegmentMethod}
                                  </span>
                                </>
                              )}
                            </button>

                            {isSelectionModeOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-1 sm:mt-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 mb-3 sm:mb-4 md:mb-6">
                                  <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                    <MousePointerClick size={18} sm:size={22} md:size={26} className="text-indigo-400" />
                                    <span className="text-sm sm:text-base font-black uppercase tracking-widest truncate">{t('monitor.metrics.selectionMode')}</span>
                                  </div>
                                  <button
                                    onClick={handleSelectionModeQuit}
                                    className="flex items-center gap-1 sm:gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={14} sm:size={18} />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">{t('monitor.actions.close')}</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
                                  {selectionModeOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSelectionModeSelectUnified(opt.id)}
                                      className="w-full p-3 sm:p-4 md:p-5 rounded-lg sm:rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex flex-wrap items-center justify-between gap-2 sm:gap-4 min-w-0"
                                    >
                                      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <opt.icon size={14} sm:size={18} md:size={20} />
                                        </div>
                                        <div className="min-w-0 text-left">
                                          <span className="text-xs sm:text-sm font-black text-white block truncate">{selectionModeNameText(opt.id)}</span>
                                          <span className="text-[8px] sm:text-xs text-slate-400 block mt-0.5 sm:mt-1 line-clamp-2 break-words">{selectionModeDescText(opt.id)}</span>
                                        </div>
                                      </div>
                                      {selectionMode === opt.id && (
                                        <CheckCircle2 size={14} sm:size={18} md:size={20} className="text-emerald-500 shrink-0" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}

                            {isSegmentMethodOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-1 sm:mt-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 mb-3 sm:mb-4 md:mb-6">
                                  <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                    <Layers size={18} sm:size={22} md:size={26} className="text-indigo-400" />
                                    <span className="text-sm sm:text-base font-black uppercase tracking-widest truncate">{t('monitor.metrics.segmentMethod')}</span>
                                  </div>
                                  <button
                                    onClick={handleSegmentMethodQuit}
                                    className="flex items-center gap-1 sm:gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={14} sm:size={18} />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">{t('monitor.actions.close')}</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
                                  {segmentMethodOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handleSegmentMethodSelect(opt.id)}
                                      className="w-full p-3 sm:p-4 md:p-5 rounded-lg sm:rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex flex-wrap items-center justify-between gap-2 sm:gap-4 min-w-0"
                                    >
                                      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Layers size={14} sm:size={18} md:size={20} />
                                        </div>
                                        <div className="min-w-0 text-left">
                                          <span className="text-xs sm:text-sm font-black text-white block truncate">{segmentMethodNameText(opt.id)}</span>
                                          <span className="text-[8px] sm:text-xs text-slate-400 block mt-0.5 sm:mt-1 line-clamp-2 break-words">{segmentMethodDescText(opt.id)}</span>
                                        </div>
                                      </div>
                                      {selectedSegmentMethod === opt.id && (
                                        <CheckCircle2 size={14} sm:size={18} md:size={20} className="text-emerald-500 shrink-0" />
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
                              className={`w-full flex items-center gap-3 sm:gap-4 md:gap-6 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.25rem] border transition-all duration-300 ${
                                taskMode === mode.id
                                  ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                  : 'border-white/5 text-slate-500 hover:bg-white/5'
                              }`}
                            >
                              <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center transition-all ${
                                taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                              }`}>
                                <mode.icon size={18} sm:size={22} md:size={26} />
                              </div>
                              <div className="text-left flex-1 min-w-0">
                                <span className={`text-xs sm:text-sm md:text-base font-black uppercase tracking-widest leading-none block mb-1 sm:mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                  {mt(mode.id)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                  <span className="text-[8px] sm:text-xs font-bold opacity-30 uppercase tracking-tighter">{phaseText(mode.phase)}_Process</span>
                                  <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-slate-700" />
                                  <span className="text-[8px] sm:text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate max-w-[100px] sm:max-w-[150px]">{md(mode.id)}</span>
                                </div>
                              </div>
                              {taskMode === '姿态估计' && (
                                <>
                                  <div className="w-2 sm:w-3 h-2 sm:h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-[8px] sm:text-xs font-black text-indigo-400 ml-1 sm:ml-2 shrink-0 max-w-20 sm:max-w-28 truncate">
                                    {t('monitor.poseMethods.imageSimilarity.name')}
                                  </span>
                                </>
                              )}
                            </button>

                            {isPoseMethodOpen && taskMode === '姿态估计' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-4 sm:p-5 md:p-6 rounded-2xl sm:rounded-[2.25rem] border border-indigo-500 bg-white/15 text-white shadow-xl mt-1 sm:mt-2"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4 mb-3 sm:mb-4 md:mb-6">
                                  <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                    <Scan size={18} sm:size={22} md:size={26} className="text-indigo-400" />
                                    <span className="text-sm sm:text-base font-black uppercase tracking-widest truncate">{t('monitor.metrics.estimationMethod')}</span>
                                  </div>
                                  <button
                                    onClick={handlePoseMethodQuit}
                                    className="flex items-center gap-1 sm:gap-2 text-slate-400 hover:text-white transition-all"
                                  >
                                    <ArrowLeft size={14} sm:size={18} />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">{t('monitor.actions.close')}</span>
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
                                  {poseMethodOptions.map((opt) => (
                                    <button
                                      key={opt.id}
                                      onClick={() => handlePoseMethodSelect(opt.id)}
                                      className="w-full p-3 sm:p-4 md:p-5 rounded-lg sm:rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex flex-wrap items-center justify-between gap-2 sm:gap-4 min-w-0"
                                    >
                                      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                                        <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Scan size={14} sm:size={18} md:size={20} />
                                        </div>
                                        <div className="min-w-0">
                                          <span className="text-xs sm:text-sm font-black text-white block truncate">{poseMethodNameText(opt.id)}</span>
                                          <span className="text-[8px] sm:text-xs text-slate-400 block mt-0.5 sm:mt-1 leading-relaxed line-clamp-2 break-words">{poseMethodDescText(opt.id)}</span>
                                        </div>
                                      </div>
                                      {selectedPoseMethod === opt.id && (
                                        <CheckCircle2 size={14} sm:size={18} md:size={20} className="text-emerald-500 shrink-0" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              </motion.div>
                            )}
                          </>
                        ) : (
                          <button
                            onClick={() => handleSubModeClick(mode.id)}
                            className={`w-full flex items-center gap-3 sm:gap-4 md:gap-6 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.25rem] border transition-all duration-300 ${
                              taskMode === mode.id
                                ? 'bg-white/15 border-indigo-500 text-white shadow-xl scale-[1.01]'
                                : 'border-white/5 text-slate-500 hover:bg-white/5'
                            }`}
                          >
                            <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center transition-all ${
                              taskMode === mode.id ? 'bg-indigo-600 text-white rotate-6 shadow-xl' : 'bg-slate-800 text-slate-500'
                            }`}>
                              <mode.icon size={18} sm:size={22} md:size={26} />
                            </div>
                            <div className="text-left flex-1 min-w-0">
                              <span className={`text-xs sm:text-sm md:text-base font-black uppercase tracking-widest leading-none block mb-1 sm:mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                {mt(mode.id)}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                                <span className="text-[8px] sm:text-xs font-bold opacity-30 uppercase tracking-tighter">{phaseText(mode.phase)}_Process</span>
                                <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-slate-700" />
                                <span className="text-[8px] sm:text-xs font-bold text-indigo-500 uppercase tracking-tighter truncate max-w-[100px] sm:max-w-[150px]">{md(mode.id)}</span>
                              </div>
                            </div>
                            {taskMode === mode.id && <div className="w-2 sm:w-3 h-2 sm:h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />}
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

      {/* Zoom Modal - Responsive */}
      <AnimatePresence>
        {zoomedResultId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-6 md:p-10 bg-slate-900/90 backdrop-blur-xl"
            onClick={() => setZoomedResultId(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative w-full max-w-4xl sm:max-w-5xl aspect-video rounded-2xl sm:rounded-[3rem] md:rounded-[4rem] overflow-hidden border border-white/10 shadow-2xl"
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
                      alt={mt(res.mode)} 
                    />
                    <div className="absolute top-4 sm:top-6 md:top-10 left-4 sm:left-6 md:left-10 flex flex-col gap-2 sm:gap-3 md:gap-4">
                      <div className="bg-black/40 backdrop-blur-3xl border border-white/20 p-3 sm:p-4 md:p-6 rounded-2xl sm:rounded-[2.5rem] text-white">
                        <h4 className="text-lg sm:text-xl md:text-2xl font-black uppercase italic tracking-tighter mb-1 sm:mb-2">{mt(res.mode)}</h4>
                        <div className="flex flex-wrap items-center gap-2 sm:gap-3 md:gap-4 opacity-60">
                          <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest">{res.time}</span>
                          <div className="w-0.5 sm:w-1 h-0.5 sm:h-1 rounded-full bg-white" />
                          <span className="text-[10px] sm:text-xs font-black uppercase tracking-widest truncate max-w-[150px] sm:max-w-[300px]">{metricLineText(res.metric)}</span>
                        </div>
                      </div>
                    </div>
                    <button 
                      onClick={() => setZoomedResultId(null)}
                      className="absolute top-4 sm:top-6 md:top-10 right-4 sm:right-6 md:right-10 w-10 h-10 sm:w-12 sm:h-12 md:w-16 md:h-16 bg-white/10 hover:bg-white/20 backdrop-blur-3xl border border-white/20 rounded-full flex items-center justify-center text-white transition-all hover:rotate-90"
                    >
                      <ChevronRight className="rotate-180" size={20} sm:size={24} md:size={32} />
                    </button>
                  </>
                );
              })()}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Manual Selection Overlay - Responsive */}
      <AnimatePresence>
        {isWaitingManualSelect && manualDetections && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-system flex items-center justify-center p-2 sm:p-4 md:p-6 lg:p-10 bg-slate-900/90 backdrop-blur-xl overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0, y: 30 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 30 }}
              className="relative w-full max-w-6xl flex flex-col gap-3 sm:gap-4 md:gap-6"
            >
              {/* Top Header - Responsive */}
              <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 md:gap-4 min-w-0">
                <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 rounded-2xl bg-amber-500 text-white flex items-center justify-center shadow-xl shadow-amber-200">
                    <MousePointerClick size={16} sm:size={20} md:size={24} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base sm:text-lg md:text-xl font-black text-white tracking-tighter uppercase italic truncate max-w-[180px] sm:max-w-[280px] md:max-w-[320px]">{t('monitor.manualSelection.title')}</h3>
                    <p className="text-[8px] sm:text-xs font-bold text-slate-400 uppercase tracking-widest truncate max-w-[180px] sm:max-w-[280px] md:max-w-[320px]">Manual_Target_Selection</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 md:gap-3">
                  {/* Debug Button */}
                  <button
                    onClick={() => setShowDebugPanel(!showDebugPanel)}
                    className={`flex items-center gap-1 sm:gap-2 px-2 sm:px-3 md:px-4 py-1 sm:py-1.5 md:py-2 rounded-lg sm:rounded-xl transition-all text-[10px] sm:text-xs ${
                      showDebugPanel ? 'bg-emerald-500/20 border border-emerald-500/30 text-emerald-400' : 'bg-white/5 border border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <AlertCircle size={10} sm:size={12} md:size={14} />
                    <span className="font-black uppercase truncate hidden sm:inline">{t('monitor.manualSelection.debugInfo')}</span>
                    <span className="font-black uppercase truncate sm:hidden">Debug</span>
                  </button>
                  <div className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 md:px-4 py-1 sm:py-1.5 md:py-2 rounded-lg sm:rounded-xl bg-emerald-500/20 border border-emerald-500/30">
                    <div className="w-1.5 sm:w-2 h-1.5 sm:h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="text-[8px] sm:text-[10px] md:text-xs font-black text-emerald-400 uppercase truncate max-w-[80px] sm:max-w-[150px]">{t('monitor.manualSelection.detectedClickTarget')}</span>
                  </div>
                  <button
                    onClick={handleCancelManualSelect}
                    className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 md:px-5 py-1 sm:py-1.5 md:py-2.5 rounded-lg sm:rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400 hover:bg-rose-500/30 transition-all text-[10px] sm:text-xs"
                  >
                    <X size={12} sm:size={14} md:size={16} />
                    <span className="font-black uppercase truncate hidden sm:inline">{t('monitor.actions.cancel')}</span>
                    <span className="font-black uppercase truncate sm:hidden">{t('monitor.actions.cancel')}</span>
                  </button>
                </div>

                {/* Debug Panel */}
                {showDebugPanel && debugInfo && isWaitingManualSelect && (
                  <div className="w-full p-2 sm:p-3 md:p-4 rounded-2xl bg-slate-900/95 border border-white/10 overflow-auto max-h-[120px] sm:max-h-[160px] md:max-h-[200px]">
                    <div className="text-[8px] sm:text-[10px] md:text-xs font-black text-emerald-400 mb-1 sm:mb-2 uppercase tracking-widest">
                      {t('monitor.manualSelection.debugInfo')} ({debugInfo.timestamp})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-4">
                      <div>
                        <div className="text-[8px] sm:text-[10px] md:text-xs font-black text-slate-400 uppercase mb-0.5 sm:mb-1">{t('monitor.manualSelection.debugInfo')}</div>
                        <pre className="text-[8px] sm:text-[10px] md:text-xs text-amber-300 font-mono whitespace-pre-wrap break-all">
                          {JSON.stringify(debugInfo.sentData, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[8px] sm:text-[10px] md:text-xs font-black text-slate-400 uppercase mb-0.5 sm:mb-1">{t('monitor.manualSelection.debugInfo')}</div>
                        <pre className="text-[8px] sm:text-[10px] md:text-xs text-cyan-300 font-mono whitespace-pre-wrap break-all">
                          {JSON.stringify(debugInfo.receivedData, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Main Content - Responsive */}
              <div className="flex flex-col lg:flex-row gap-3 sm:gap-4 md:gap-6 flex-1 min-h-0">
                {/* Image Area */}
                <div
                  ref={imageContainerRef}
                  className="flex-1 relative rounded-2xl sm:rounded-[2.5rem] overflow-hidden border border-white/10 bg-slate-900 cursor-crosshair min-h-[300px] sm:min-h-[400px] lg:min-h-[500px]"
                  onClick={handleDetectionClick}
                >
                  {manualDetectImage && (
                    <img
                      ref={imageRef}
                      src={manualDetectImage}
                      className="w-full h-full object-contain"
                      alt={t('monitor.manualSelection.title')}
                      crossOrigin="anonymous"
                    />
                  )}
                  {/* Detection Overlay */}
                  <svg
                    className="absolute inset-0 w-full h-full pointer-events-none"
                    style={{ zIndex: 20 }}
                  >
                    {manualDetections.map((det, idx) => {
                      const pts = getDetectionPolygon(det);
                      if (pts.length < 3) return null;

                      const displayPoints = polygonToDisplay(pts);
                      const bbox = getDetectionBBox(det);
                      if (bbox.length !== 4) return null;

                      const labelPos = imageToDisplay((bbox[0] + bbox[2]) / 2, bbox[1]);
                      
                      return (
                        <g
                          key={idx}
                          className="pointer-events-auto cursor-pointer"
                          onMouseEnter={() => setHoveredDetection(idx)}
                          onMouseLeave={() => setHoveredDetection(null)}
                          onClick={() => handleManualSelect(idx)}
                        >
                          <polygon
                            points={displayPoints}
                            className="transition-all duration-200"
                            fill={hoveredDetection === idx ? 'rgba(251,191,36,0.15)' : 'rgba(34,211,238,0.08)'}
                            stroke={hoveredDetection === idx ? '#fbbf24' : '#22d3ee'}
                            strokeWidth={hoveredDetection === idx ? 2.5 : 1.5}
                            strokeLinejoin="round"
                          />
                          <rect
                            x={labelPos.x - 30}
                            y={labelPos.y - 18}
                            width={60}
                            height={16}
                            rx={4}
                            className="transition-all duration-200"
                            fill={hoveredDetection === idx ? '#f59e0b' : 'rgba(0,0,0,0.6)'}
                          />
                          <text
                            x={labelPos.x}
                            y={labelPos.y - 6}
                            textAnchor="middle"
                            className="transition-all duration-200"
                            fill="white"
                            fontSize={8}
                            fontWeight={900}
                            fontFamily="monospace"
                          >
                            #{idx + 1} {detectionLabelText(det.label, idx)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  
                  {/* Hint Text */}
                  <div className="absolute bottom-3 sm:bottom-4 md:bottom-6 left-1/2 -translate-x-1/2 px-3 sm:px-4 md:px-6 py-1.5 sm:py-2 md:py-3 rounded-xl sm:rounded-2xl bg-black/60 backdrop-blur-3xl border border-white/10 text-white">
                    <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3">
                      <MousePointerClick size={10} sm:size={14} md:size={16} className="text-amber-400 animate-bounce" />
                      <span className="text-[8px] sm:text-[10px] md:text-xs font-black uppercase tracking-widest">{t('monitor.manualSelection.clickBoxToSelect')}</span>
                    </div>
                  </div>
                </div>

                {/* Target List - Responsive */}
                <div className="w-full lg:w-[220px] xl:w-[280px] shrink-0 flex flex-col gap-2 sm:gap-3 overflow-y-auto custom-scrollbar-dark max-h-[200px] lg:max-h-none">
                  <div className="px-1 sm:px-2 mb-1 sm:mb-2">
                    <span className="text-[8px] sm:text-[10px] md:text-xs font-black text-slate-400 uppercase tracking-widest">
                      {t('monitor.manualSelection.detectedTargets', { count: manualDetections.length })}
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
                      className={`w-full p-2 sm:p-3 md:p-4 rounded-xl sm:rounded-2xl border transition-all duration-200 text-left ${
                        hoveredDetection === idx
                          ? 'bg-amber-500/20 border-amber-500/50 shadow-lg shadow-amber-500/10'
                          : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3">
                        <div className={`w-7 h-7 sm:w-8 sm:h-8 md:w-10 md:h-10 rounded-lg sm:rounded-xl flex items-center justify-center text-[10px] sm:text-xs md:text-sm font-black ${
                          hoveredDetection === idx
                            ? 'bg-amber-500 text-white'
                            : 'bg-white/10 text-slate-300'
                        }`}>
                          {idx + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                          <span className={`text-[10px] sm:text-xs md:text-sm font-black block truncate ${
                            hoveredDetection === idx ? 'text-amber-300' : 'text-white'
                          }`}>
                            {detectionLabelText(det.label, idx)}
                          </span>
                          <span className="text-[8px] sm:text-[10px] md:text-xs text-slate-500 block mt-0.5 truncate">
                            {t('monitor.metrics.confidence')}: {det.confidence ? `${(det.confidence * 100).toFixed(1)}%` : 'N/A'}
                          </span>
                        </div>
                        <MousePointerClick size={10} sm:size={12} md:size={14} className={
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
          height: 10px;
        }
        .scrollbar-custom::-webkit-scrollbar-track {
          background: rgba(241, 245, 249, 0.5);
          border-radius: 20px;
          margin: 0 60px;
        }
        .scrollbar-custom::-webkit-scrollbar-thumb {
          background: #6366f1;
          border-radius: 20px;
          border: 3px solid rgba(241, 245, 249, 0.5);
          background-clip: padding-box;
        }
        .scrollbar-custom::-webkit-scrollbar-thumb:hover {
          background: #4f46e5;
        }
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(0, 0, 0, 0.2);
          border-radius: 20px;
          border: 1px solid transparent;
          background-clip: content-box;
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(0, 0, 0, 0.4);
        }
        .custom-scrollbar-dark::-webkit-scrollbar {
          width: 4px;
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
        @media (max-width: 640px) {
          .custom-scrollbar::-webkit-scrollbar,
          .custom-scrollbar-dark::-webkit-scrollbar {
            width: 2px;
          }
        }
      `}</style>
    </div>
  );
};

export default MonitorView;