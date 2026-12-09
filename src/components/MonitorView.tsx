import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Play,
  Square,
  ChevronRight,
  Loader2,
  Activity,
  CheckCircle2,
  Layers,
  Cpu,
  Zap,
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
  Check,
  PauseCircle,
  Video,
  LayoutDashboard,
  Camera,
  ListChecks,
  Wifi
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Task, RoleType, SystemMode } from '../types';
import { useMonitorLogic, TaskMode, DetectionModel, SelectionMode, SegmentMethod, CameraPayload } from '../hooks/useMonitorLogic';
import AlgorithmResultsPanel from './AlgorithmResultsPanel';
import { useAlgorithmParams } from '../hooks/useAlgorithmParams';
import type { AlgorithmInput, CameraChannel } from '../hooks/algorithmRuns';
import { shortPreview } from '../hooks/algorithmRunPreview';
import { useAlgorithmInput } from '../hooks/useAlgorithmInput';
import AlgorithmInputPicker from './AlgorithmInputPicker';
import { useDialogFocus } from '../hooks/useDialogFocus';
import AlgorithmParamModal from './AlgorithmParamModal';
import { ALGORITHM_SCHEMAS, type ModuleParams } from '../../config/algorithmParams';
import CameraStream from './CameraStream';
import CameraPickerDialog, { matchesCamera, type CameraDevice } from './CameraPickerDialog';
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
  contentAreaRef: React.RefObject<HTMLDivElement>;
  robotConnected: boolean | null;
  robotEstop?: boolean;
  onOpenCalibration?: () => void;
  onOpenTrace: (id?: string) => void;
  onExecutionBusy: (busy: boolean) => void;
}

const TASK_STATUS_LABEL: Record<string, { label: string; color: string; bg: string }> = {
  pending: { label: '待执行', color: 'var(--text-muted)', bg: 'var(--surface)' },
  queued: { label: '排队中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  running: { label: '执行中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  pausing: { label: '暂停中', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  paused: { label: '已暂停', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  cancelling: { label: '取消中', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  cancelled: { label: '已取消', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  interrupted: { label: '已中断', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  completed: { label: '已完成', color: 'var(--success)', bg: 'var(--success-bg)' },
  failed: { label: '已失败', color: 'var(--danger)', bg: 'var(--danger-bg)' }
};

const latestAttemptSteps = (steps: any[] = []) => {
  if (!steps.length) return [];
  const latest = Math.max(...steps.map((step) => Number(step.attempt) || 1));
  return steps.filter((step) => (Number(step.attempt) || 1) === latest);
};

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
  { id: 'GrabCut' as SegmentMethod, name: 'GrabCut', desc: 'OpenCV 传统分割算法，速度快' }
];

interface StoredCameraSelection {
  index: number;
  type: 'webcam' | 'realsense';
  serial?: string;
}

const readStoredCamera = (key: string): StoredCameraSelection | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.index !== 'number') return null;
    return {
      index: parsed.index,
      type: parsed.type === 'realsense' ? 'realsense' : 'webcam',
      serial: typeof parsed.serial === 'string' ? parsed.serial : undefined
    };
  } catch {
    return null;
  }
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
  contentAreaRef,
  robotConnected,
  robotEstop = false,
  onOpenCalibration,
  onOpenTrace,
  onExecutionBusy
}) => {
  // 算法节点参数（localStorage 持久化）
  const { getParams, updateParams, resetParams, getExecutionParams } = useAlgorithmParams();

  const {
    taskMode,
    isProcessing,
    joints,
    subModes,
    capabilityError,
    graspCaptureId,
    graspCapture,
    graspCaptureError,
    graspMaskArtifactId,
    graspSecondCaptureId,
    graspSecondCapture,
    graspSecondCaptureError,
    setGraspCaptureId,
    setGraspMaskArtifactId,
    setGraspSecondCaptureId,
    loadGraspCapture,
    loadGraspSecondCapture,
    visibleRun,
    traceReadError,
    handleModeChange,
    handleStartSystem,
    selectedDetectionModel,
    setSelectedDetectionModel,
    selectionMode,
    setSelectionMode,
    selectedSegmentMethod,
    setSelectedSegmentMethod,
    manualDetections,
    manualDetectImage,
    isWaitingManualSelect,
    handleManualSelect,
    handleCancelManualSelect,
    executionError,
    clearExecutionError,
    cancelExecution
  } = useMonitorLogic(username, robotConnected, {
    detectionModel: getParams('目标检测').model as DetectionModel,
    selectionMode: getParams('目标选择').mode as SelectionMode,
    segmentMethod: getParams('目标分割').method as SegmentMethod
  });

  useLayoutEffect(() => {
    onExecutionBusy(isProcessing || isWaitingManualSelect || taskExecutionMode === 'executing');
    return () => onExecutionBusy(false);
  }, [isProcessing, isWaitingManualSelect, taskExecutionMode, onExecutionBusy]);

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const showAlgorithmDrawer = isDrawerOpen && userRole !== 'operator';
  const closeAlgorithmDrawer = () => setIsDrawerOpen(false);
  const algorithmDrawerRef = useDialogFocus<HTMLElement>(showAlgorithmDrawer, closeAlgorithmDrawer, false);
  const [paramModuleId, setParamModuleId] = useState<TaskMode | null>(null);
  const [isModelSelectorOpen, setIsModelSelectorOpen] = useState(false);
  const [isSelectionModeOpen, setIsSelectionModeOpen] = useState(false);
  const [isSegmentMethodOpen, setIsSegmentMethodOpen] = useState(false);
  const [selectionModeSource, setSelectionModeSource] = useState<string>('');
  const [hoveredDetection, setHoveredDetection] = useState<number | null>(null);
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const [debugInfo, setDebugInfo] = useState<{
    sentData: any;
    receivedData: any;
    timestamp: string;
  } | null>(null);

  // 相机自动检测相关状态
  const [availableCameras, setAvailableCameras] = useState<CameraDevice[]>([]);
  const [storedGlobalCamera] = useState(() => readStoredCamera('ipris.camera.global'));
  const [storedLocalCamera] = useState(() => readStoredCamera('ipris.camera.local'));
  const [selectedGlobalCamera, setSelectedGlobalCamera] = useState<number>(storedGlobalCamera?.index ?? -1);
  const [selectedGlobalCameraType, setSelectedGlobalCameraType] = useState<'webcam' | 'realsense'>(storedGlobalCamera?.type ?? 'webcam');
  const [selectedGlobalCameraSerial, setSelectedGlobalCameraSerial] = useState<string | undefined>(storedGlobalCamera?.serial);
  const [selectedLocalCamera, setSelectedLocalCamera] = useState<number>(storedLocalCamera?.index ?? -1);
  const [selectedLocalCameraType, setSelectedLocalCameraType] = useState<'webcam' | 'realsense'>(storedLocalCamera?.type ?? 'webcam');
  const [selectedLocalCameraSerial, setSelectedLocalCameraSerial] = useState<string | undefined>(storedLocalCamera?.serial);
  const [selectedStreamType, setSelectedStreamType] = useState<'color' | 'depth'>('color');
  const [isDetectingCameras, setIsDetectingCameras] = useState(false);
  const [cameraDetectionFailed, setCameraDetectionFailed] = useState(false);
  const [cameraPicker, setCameraPicker] = useState<'global' | 'local' | null>(null);
  const cameraPickerTriggerRef = useRef<HTMLElement | null>(null);
  const globalCameraButtonRef = useRef<HTMLButtonElement>(null);
  const localCameraButtonRef = useRef<HTMLButtonElement>(null);

  const openCameraPicker = (channel: 'global' | 'local') => {
    cameraPickerTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCameraPicker(channel);
  };

  const closeCameraPicker = () => {
    const trigger = cameraPickerTriggerRef.current;
    const fallback = cameraPicker === 'global' ? globalCameraButtonRef : localCameraButtonRef;
    setCameraPicker(null);
    // 选中设备后，演示画面里的“连接相机”按钮会卸载。
    requestAnimationFrame(() => {
      if (trigger && !trigger.isConnected && document.activeElement === document.body) {
        fallback.current?.focus({ preventScroll: true });
      }
    });
  };

  const applyCameraSelection = (camera: CameraDevice | null) => {
    if (cameraPicker === 'global') {
      setSelectedGlobalCamera(camera?.index ?? -1);
      setSelectedGlobalCameraType(camera?.type ?? 'webcam');
      setSelectedGlobalCameraSerial(camera?.serial);
    } else if (cameraPicker === 'local') {
      setSelectedLocalCamera(camera?.index ?? -1);
      setSelectedLocalCameraType(camera?.type ?? 'webcam');
      setSelectedLocalCameraSerial(camera?.serial);
    }
    closeCameraPicker();
  };
  const [calibrationActive, setCalibrationActive] = useState<any>(null);
  const [calibrationChecked, setCalibrationChecked] = useState(false);
  const [showTaskRail, setShowTaskRail] = useState(true);
  const [liveTask, setLiveTask] = useState<any>(null);
  const [liveTaskSteps, setLiveTaskSteps] = useState<any[]>([]);

  const hasRealsenseSelection = selectedGlobalCameraType === 'realsense' || selectedLocalCameraType === 'realsense';

  // G5：生产模式下无激活标定时给出明确提示
  useEffect(() => {
    let cancelled = false;
    fetch('/api/calibration/active')
      .then((res) => res.json())
      .then((json) => {
        if (cancelled) return;
        setCalibrationActive(json?.success ? json.data : null);
        setCalibrationChecked(true);
      })
      .catch(() => { if (!cancelled) setCalibrationChecked(true); });
    return () => { cancelled = true; };
  }, []);

  // G2：任务时间线（后端任务引擎 + /ws/task 实时刷新）
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      try {
        const res = await fetch('/api/tasks?page=1&pageSize=8');
        const json = await res.json();
        if (!json.success) return;
        const rows = json.rows || [];
        const active = rows.find((task: any) => ['running', 'queued', 'pausing', 'paused', 'cancelling'].includes(task.status));
        const latest = [...rows].sort((a: any, b: any) => Number(b.id) - Number(a.id))[0];
        const target = active || latest;
        if (!target) {
          if (!cancelled) { setLiveTask(null); setLiveTaskSteps([]); }
          return;
        }
        const detailRes = await fetch(`/api/tasks/${target.id}`);
        const detailJson = await detailRes.json();
        if (!cancelled && detailJson.success) {
          setLiveTask(detailJson.data);
          setLiveTaskSteps(latestAttemptSteps(detailJson.data.steps || []));
        }
      } catch {
        /* 监控页静默失败，不阻塞视频 */
      }
    };

    const scheduleLoad = () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(load, 300);
    };

    load();
    const interval = setInterval(load, 5000);
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${protocol}://${window.location.host}/ws/task`);
      ws.onmessage = scheduleLoad;
    } catch {
      /* WS 不可用时依赖轮询 */
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      if (reloadTimer) clearTimeout(reloadTimer);
      try { ws?.close(); } catch { /* ignore */ }
    };
  }, []);

  // 没有 RealSense 时自动回到彩色，避免无效的深度请求
  useEffect(() => {
    if (selectedStreamType === 'depth' && !hasRealsenseSelection) {
      setSelectedStreamType('color');
    }
  }, [selectedStreamType, hasRealsenseSelection]);

  // 相机选择持久化：切换标签页/刷新后不需要重新选
  useEffect(() => {
    try {
      localStorage.setItem('ipris.camera.global', JSON.stringify({
        index: selectedGlobalCamera,
        type: selectedGlobalCameraType,
        serial: selectedGlobalCameraSerial
      }));
    } catch { /* ignore */ }
  }, [selectedGlobalCamera, selectedGlobalCameraType, selectedGlobalCameraSerial]);

  useEffect(() => {
    try {
      localStorage.setItem('ipris.camera.local', JSON.stringify({
        index: selectedLocalCamera,
        type: selectedLocalCameraType,
        serial: selectedLocalCameraSerial
      }));
    } catch { /* ignore */ }
  }, [selectedLocalCamera, selectedLocalCameraType, selectedLocalCameraSerial]);

  // 算法抽屉/遮罩打开时，收起主内容里的浮层，避免它们与 scrim/抽屉争抢层级
  useEffect(() => {
    if (!isDrawerOpen) return;
    setCameraPicker(null);
    setIsModelSelectorOpen(false);
    setIsSelectionModeOpen(false);
    setIsSegmentMethodOpen(false);
  }, [isDrawerOpen]);

  const findCamera = useCallback((index: number, type: 'webcam' | 'realsense', serial?: string) =>
    availableCameras.find(camera => matchesCamera(camera, { index, type, serial })), [availableCameras]);

  const getCameraPayload = useCallback((channel: CameraChannel): CameraPayload | undefined => {
    const global = channel === 'global';
    const index = global ? selectedGlobalCamera : selectedLocalCamera;
    const type = global ? selectedGlobalCameraType : selectedLocalCameraType;
    const serial = global ? selectedGlobalCameraSerial : selectedLocalCameraSerial;
    return index >= 0 && (type !== 'realsense' || serial) ? { index, type, serial, stream: 'color' } : undefined;
  }, [
    selectedGlobalCamera, selectedGlobalCameraType, selectedGlobalCameraSerial,
    selectedLocalCamera, selectedLocalCameraType, selectedLocalCameraSerial
  ]);
  const getTaskInput = useCallback((): AlgorithmInput | undefined => {
    const global = getCameraPayload('global');
    if (global) return { kind: 'live', camera: global, channel: 'global' };
    const local = getCameraPayload('local');
    return local ? { kind: 'live', camera: local, channel: 'local' } : undefined;
  }, [getCameraPayload]);
  const imageInput = useAlgorithmInput(activeMonitorSub === 'algorithm', username);
  const algorithmCamera = getCameraPayload(imageInput.channel);
  const manualInput: AlgorithmInput | undefined = imageInput.choice === 'live'
    ? algorithmCamera ? { kind: 'live', camera: algorithmCamera, channel: imageInput.channel } : undefined
    : imageInput.offlineInput;
  const inputLocked = isProcessing || isWaitingManualSelect || taskExecutionMode !== 'idle';
  const cameraLabel = (camera?: CameraPayload) => camera ? findCamera(camera.index, camera.type, camera.serial)?.label || `${camera.type} #${camera.index}` : null;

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
  // 防止任务完成回调触发 effect 重入
  const pipelineActiveRef = useRef(false);

  // 任务执行：调用真实算法链路（检测→选择→分割），以真实结果决定任务成败
  const executeTaskPipeline = useCallback(async () => {
    const task = currentTaskRef.current;
    if (!task || taskExecModeRef.current !== 'executing' || pipelineActiveRef.current) return;

    pipelineActiveRef.current = true;
    setTaskExecuting(true);
    setCurrentStep('detect');
    setStepProgress(5);
    setTaskError(null); // 重置错误状态

    try {
      // 更新后端任务状态为执行中
      try {
        await fetch(`/api/tasks/${task.id}/progress`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ progress: 0, status: 'running' })
        });
      } catch (e) {
        console.error('更新任务状态失败:', e);
      }

      // 通过 options 显式传入执行模式，避免闭包读到旧的 taskMode
      const result = await handleStartSystem(selectedDetectionModel, {
        taskMode: '目标分割',
        selectionMode: 'auto',
        source: 'task-monitor',
        input: getTaskInput(),
        params: getExecutionParams(),
        onStage: (stage) => {
          if (stage === 'done') {
            setStepProgress(100);
            setCurrentStep('complete');
            return;
          }
          setCurrentStep(stage);
          setStepProgress(stage === 'detect' ? 10 : stage === 'select' ? 45 : 80);
        }
      });

      if (result.success) {
        setStepProgress(100);
        setCurrentStep('complete');
        try {
          await fetch(`/api/tasks/${task.id}/complete`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
          });
        } catch (e) {
          console.error('更新任务完成状态失败:', e);
        }
        // onTaskComplete 会让 App 把 taskExecutionMode 置为 idle、清空 currentTask，
        // 随后由下面的 effect 统一复位 taskExecuting，避免再次触发流水线
        onTaskComplete(true);
        setTimeout(() => {
          setCurrentStep('idle');
          setStepProgress(0);
        }, 1500);
      } else {
        const message = result.error || '执行失败';
        setTaskError(message);
        try {
          await fetch(`/api/tasks/${task.id}/fail`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error_msg: message })
          });
        } catch (e) {
          console.error('更新任务失败状态失败:', e);
        }
        onTaskComplete(false, message);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '执行失败';
      setTaskError(message);
      onTaskComplete(false, message);
    } finally {
      pipelineActiveRef.current = false;
    }
  }, [handleStartSystem, selectedDetectionModel, getTaskInput, getExecutionParams, onTaskComplete]);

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

  // 说明：执行步骤与任务完成状态由 executeTaskPipeline 根据真实结果驱动，
  // 不再使用固定定时器伪造进度。

  // 已知的虚拟相机关键词（专门过滤第三方软件虚拟相机）
  const VIRTUAL_CAMERA_PATTERNS = [
    'todesk',           // ToDesk 虚拟相机
    'obs',               // OBS 虚拟相机
    'virtual camera',    // 通用虚拟相机
    'virtual webcam',    // 通用虚拟摄像头
    'screen capture',    // 屏幕捕获
    'screen recorder',   // 屏幕录制
    'camtasia',          // Camtasia 虚拟相机
    'zoom',              // Zoom 虚拟背景相机
    'teams',             // Teams 虚拟背景相机
    'skype',             // Skype 虚拟相机
    'google meet',       // Google Meet 虚拟相机
    'webex',             // Webex 虚拟相机
    'duet display',      // Duet Display 虚拟相机
    'spacedesk',         // Spacedesk 虚拟显示器
    'iVCam',             // iVCam 虚拟相机
    'epoccam',           // EpocCam 虚拟相机
    'droidcam',          // DroidCam 虚拟相机
    'nDI',               // NewTek NDI 虚拟相机
    'v4l2',              // Linux V4L2 虚拟设备
    'loopback',          // macOS Camera Loopback
    'blackhole',         // macOS BlackHole 虚拟设备
  ];

  // 判断是否为虚拟相机
  const isVirtualCamera = (label: string, deviceId: string): boolean => {
    const lowerLabel = label.toLowerCase();
    const lowerId = deviceId.toLowerCase();

    // 检查设备ID是否包含虚拟相机特征
    if (lowerId.includes('virtual') || lowerId.includes('todesk') || lowerId.includes('obs')) {
      return true;
    }

    // 检查标签是否匹配已知虚拟相机模式
    return VIRTUAL_CAMERA_PATTERNS.some(pattern => lowerLabel.includes(pattern));
  };

  const detectCameras = useCallback(async () => {
    setIsDetectingCameras(true);
    setCameraDetectionFailed(false);
    try {
      // 1) 浏览器设备（用于拿到更友好的显示名）。局域网 HTTP 下 mediaDevices 不存在，
      //    此时直接跳过，仅使用后端枚举结果。
      let browserCameras: MediaDeviceInfo[] = [];
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true });
          stream.getTracks().forEach(track => track.stop());
        } catch { /* 用户拒绝授权也继续 */ }

        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          browserCameras = devices.filter(device => {
            if (device.kind !== 'videoinput') return false;
            return !isVirtualCamera(device.label || '', device.deviceId || '');
          });
        } catch (e) {
          console.error('[CameraService] 浏览器相机枚举失败:', e);
        }
      }

      // 2) 后端 OpenCV 枚举（索引 / 类型 / RealSense 序列号都以它为准）
      let openCvCameras: { index: number; name: string; type: string; info: any }[] = [];
      try {
        const resp = await fetch('/api/cameras');
        const data = await resp.json();
        console.log('[CameraService] /api/cameras 返回:', data);
        if (resp.ok && data.success && Array.isArray(data.cameras)) {
          openCvCameras = data.cameras;
        } else {
          setCameraDetectionFailed(true);
        }
      } catch (e) {
        setCameraDetectionFailed(true);
        console.error('[CameraService] 获取后端相机列表失败:', e);
      }

      const matchBrowserCamera = (cvCam: { index: number; name: string }) => {
        return browserCameras.find(device => {
          const brLabel = (device.label || '').toLowerCase();
          const cvName = (cvCam.name || '').toLowerCase();
          return Boolean(brLabel) && (cvName.includes(brLabel) || brLabel.includes(cvName));
        });
      };

      let videoDevices: CameraDevice[] = [];

      if (openCvCameras.length > 0) {
        // 后端列表优先：即使浏览器枚举拿不到设备（无摄像头/非安全上下文），相机依然可选可播
        videoDevices = openCvCameras.map(cvCam => {
          const browser = matchBrowserCamera(cvCam);
          return {
            index: cvCam.index,
            label: browser?.label || cvCam.name || `相机 ${cvCam.index}`,
            type: (cvCam.type === 'realsense' ? 'realsense' : 'webcam') as 'webcam' | 'realsense',
            serial: cvCam.info?.serial
          };
        });
      } else {
        // 后端不可用时的兜底：浏览器索引可能与 OpenCV 索引不一致，仅作应急
        videoDevices = browserCameras.map((device, i) => ({
          index: i,
          label: device.label || `相机 ${i}`,
          type: 'webcam' as const
        }));
      }

      console.log('[CameraService] 最终相机列表:', videoDevices);
      setAvailableCameras(videoDevices);
    } catch (error) {
      console.error('检测相机失败:', error);
      setCameraDetectionFailed(true);
      setAvailableCameras([]);
    } finally {
      setIsDetectingCameras(false);
    }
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

  const displayModeName = (mode: TaskMode) => mode === '抓取点选择' ? '抓取规划' : mode;

  const handleSubModeClick = (modeId: string) => {
    const selected = subModes.find(mode => mode.id === modeId);
    if (selected && !selected.available) return;
    handleModeChange(modeId as TaskMode);
    if (modeId === '目标检测') {
      setIsModelSelectorOpen(true);
    }
    if (modeId === '目标选择') {
      setSelectionModeSource('目标选择');
      setIsSelectionModeOpen(true);
    }
    if (modeId === '目标分割') {
      // 目标分割流程：直接弹出分割方法选择，关闭其他面板
      setIsSelectionModeOpen(false);
      setIsSegmentMethodOpen(true);
    }
  };

  // 统一处理选择模式选择：根据来源决定后续行为
  const handleSelectionModeSelectUnified = (modeId: SelectionMode) => {
    setSelectionMode(modeId);
    updateParams('目标选择', { mode: modeId });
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
    return ['SAM', 'GrabCut'].includes(value);
  };

  const handleSegmentMethodSelect = (methodId: string) => {
    if (isSegmentMethod(methodId)) {
      setSelectedSegmentMethod(methodId);
      updateParams('目标分割', { method: methodId });
    } else {
      console.warn(`非法的分割方法：${methodId}，默认使用SAM`);
      setSelectedSegmentMethod('SAM');
      updateParams('目标分割', { method: 'SAM' });
    }
    setIsSegmentMethodOpen(false);
  };

  const handleSegmentMethodQuit = () => {
    setIsSegmentMethodOpen(false);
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
      updateParams('目标检测', { model: modelId });
    } else {
      console.warn(`非法的检测模型：${modelId}，默认使用yolo26`);
      setSelectedDetectionModel('yolo26');
      updateParams('目标检测', { model: 'yolo26' });
    }
    setIsModelSelectorOpen(false);
  };

  const handleModelSelectorQuit = () => {
    setIsModelSelectorOpen(false);
  };

  const currentModeCapability = subModes.find(mode => mode.id === taskMode);
  const currentModeImplemented = currentModeCapability
    ? currentModeCapability.available
    : ALGORITHM_SCHEMAS[taskMode]?.implemented !== false;
  const currentModeUnavailableReason = currentModeCapability?.unavailableReason
    ?? (!currentModeImplemented ? '该节点尚未接入算法接口' : null);

  const captureCanRun = (taskMode === '抓取点选择' || taskMode === '单视角计划验证' || taskMode === '多视角计划验证')
    && Boolean(graspCapture)
    && (taskMode !== '多视角计划验证' || Boolean(graspSecondCapture));
  const canRunInput = Boolean(manualInput) || captureCanRun;

  const handleRunSystem = () => {
    if (!currentModeImplemented || !canRunInput || inputLocked) return;
    const params: Record<string, any> = getExecutionParams();
    if (taskMode === '单视角计划验证') {
      params['路径规划'] = {
        ...(params['路径规划'] || {}),
        scene: {
          id: 'sim-cell-v1', version: '1',
          boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }]
        }
      };
    } else if (taskMode === '多视角计划验证') {
      params['视角对齐'] = {
        ...(params['视角对齐'] || {}),
        secondCaptureId: graspSecondCapture?.id
      };
      params['路径规划'] = {
        ...(params['路径规划'] || {}),
        scene: {
          id: 'sim-cell-v1', version: '1',
          boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }]
        }
      };
    }
    handleStartSystem(selectedDetectionModel, {
      input: manualInput,
      captureId: graspCapture?.id,
      maskArtifactId: graspMaskArtifactId.trim() || undefined,
      params
    });
  };

  /** 参数窗口保存：持久化参数，并把方法类字段同步到运行状态 */
  const handleSaveParams = (moduleId: TaskMode, values: ModuleParams) => {
    updateParams(moduleId, values);
    if (moduleId === '目标检测' && (values.model === 'yolo26' || values.model === 'XNet')) {
      setSelectedDetectionModel(values.model);
    } else if (moduleId === '目标选择' && (values.mode === 'auto' || values.mode === 'manual')) {
      setSelectionMode(values.mode);
    } else if (moduleId === '目标分割' && (values.method === 'SAM' || values.method === 'GrabCut')) {
      setSelectedSegmentMethod(values.method);
    }
    setParamModuleId(null);
  };

  /** 参数窗口恢复默认：同时同步方法类状态 */
  const handleResetParams = (moduleId: TaskMode): ModuleParams => {
    const defaults = resetParams(moduleId);
    if (moduleId === '目标检测' && (defaults.model === 'yolo26' || defaults.model === 'XNet')) {
      setSelectedDetectionModel(defaults.model);
    } else if (moduleId === '目标选择' && (defaults.mode === 'auto' || defaults.mode === 'manual')) {
      setSelectionMode(defaults.mode);
    } else if (moduleId === '目标分割' && (defaults.method === 'SAM' || defaults.method === 'GrabCut')) {
      setSelectedSegmentMethod(defaults.method);
    }
    return defaults;
  };

  return (
    <div className={`ds-page ds-page-wide flex min-w-0 flex-col ${activeMonitorSub === 'algorithm' ? 'algorithm-results-page gap-3 px-1 sm:px-2' : 'ds-page-fill gap-6 px-6'}`}>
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
                onClick={() => { cancelExecution(); onTaskCancel(); }}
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
        <>
        <AlgorithmInputPicker state={imageInput} locked={inputLocked}
          cameras={{ global: cameraLabel(getCameraPayload('global')), local: cameraLabel(getCameraPayload('local')) }} />
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-white px-3 py-2 rounded-2xl border border-slate-200 shadow-sm">
          <div className="contents">
            <button
              onClick={handleRunSystem}
              disabled={inputLocked || !canRunInput || robotEstop || !currentModeImplemented || (userRole === 'engineer' && systemMode === 'PRODUCTION')}
              title={robotEstop ? '急停已触发，运动功能已锁定' : !currentModeImplemented ? (currentModeUnavailableReason || '该节点尚未接入算法接口') : !canRunInput ? '请选择可用的算法输入或已锁定 RGB-D 观测' : undefined}
              className="flex items-center gap-2 px-3 py-2 bg-indigo-600 text-white rounded-xl font-black hover:bg-indigo-700 transition-all shadow-md shadow-indigo-600/20 text-xs disabled:opacity-70"
            >
              {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <Play size={16} fill="currentColor" />}
              {isProcessing
                ? '正在同步指令...'
                : robotEstop
                  ? '急停锁定'
                  : !currentModeImplemented
                    ? '当前不可用'
                    : (userRole === 'engineer' && systemMode === 'PRODUCTION') ? '生产模式下禁止执行' : imageInput.choice === 'live' ? '启动实时测试' : '启动离线测试'}
            </button>

            {isProcessing && !taskExecuting && <button type="button" onClick={cancelExecution}
              className="rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-bold text-red-700">取消本次执行</button>}
            <button
              onClick={() => setParamModuleId(taskMode)}
              className="flex items-center gap-1.5 px-2.5 py-2 bg-white text-indigo-600 border border-indigo-100 rounded-xl font-black text-xs hover:bg-indigo-50 hover:border-indigo-200 transition-all"
              title={`配置「${taskMode}」节点参数`}
            >
              <Settings2 size={14} /> 参数设置
            </button>
            {userRole !== 'operator' && (
              <button
                onClick={() => setIsDrawerOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-2 bg-white text-slate-600 border border-slate-200 rounded-xl font-black text-xs hover:bg-slate-50 hover:border-indigo-200 transition-all"
                title="打开算法节点编排"
              >
                <Code2 size={14} /> 算法模块
              </button>
            )}

            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl">
              <button
                onClick={() => setSelectedStreamType('color')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all ${
                  selectedStreamType === 'color' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                彩色
              </button>
              <button
                onClick={() => setSelectedStreamType('depth')}
                disabled={!hasRealsenseSelection}
                title={!hasRealsenseSelection ? '需先选择 RealSense 相机' : '查看对齐后的深度图'}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all disabled:opacity-40 ${
                  selectedStreamType === 'depth' ? 'bg-white text-sky-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                深度
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-600">执行模式</span>
              <div className="flex items-center gap-1">
                {taskMode === '全流程自动' ? <Zap size={14} className="text-amber-500 fill-amber-500" /> : <Cpu size={14} className="text-indigo-500" />}
                <span className="text-xs font-black text-slate-800 uppercase tracking-tight italic leading-none">{taskMode}</span>
              </div>
            </div>
          </div>

          <button
            onClick={async () => {
              if (!confirm('确定要执行紧急停止吗？')) return;
              try {
                const res = await fetch('/api/robot/emergency-stop', { method: 'POST' });
                const data = await res.json();
                alert(data.success ? (data.message || '急停已触发') : `急停失败: ${data.message}`);
              } catch {
                alert('急停请求失败');
              }
            }}
            className="ml-auto flex items-center gap-1.5 px-3 py-2 bg-rose-50 text-rose-600 border border-rose-100 rounded-xl font-black text-xs hover:bg-rose-100 transition-all"
          >
            <Square size={12} fill="currentColor" /> 紧急中止
          </button>
        </div>
        </>
      )}

      {systemMode === 'PRODUCTION' && calibrationChecked && !calibrationActive && (
        <div className="shrink-0 flex flex-wrap items-center gap-3 bg-amber-50 border border-amber-200 text-amber-700 px-5 py-3 rounded-2xl text-sm font-bold">
          <AlertCircle size={16} className="shrink-0" />
          <span className="flex-1 min-w-0">未检测到激活的手眼标定，视觉→机器人坐标变换与抓取执行可能失败。</span>
          {onOpenCalibration && (
            <button
              onClick={onOpenCalibration}
              className="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-black hover:bg-amber-600 transition-all"
            >
              前往标定中心
            </button>
          )}
        </div>
      )}

      {activeMonitorSub === 'algorithm' && executionError && (
        <div className="shrink-0 flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-xl text-xs font-medium">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          {shortPreview(executionError) === executionError ? <span className="result-copy min-w-0 flex-1">{executionError}</span>
            : <details className="result-copy min-w-0 flex-1">
              <summary className="cursor-pointer">{shortPreview(executionError)} <span className="underline">详情</span></summary>
              <p className="mt-1 whitespace-pre-wrap">{executionError}</p>
            </details>}
          <button onClick={clearExecutionError} className="text-rose-400 hover:text-rose-600" aria-label="关闭错误提示">
            <X size={14} />
          </button>
        </div>
      )}

      <div className={activeMonitorSub === 'algorithm' ? 'algorithm-monitor-layout relative min-w-0' : 'flex-1 flex gap-6 min-h-0 relative'}>
            {/* 背景几何网格 */}
            <svg className="absolute inset-0 w-full h-full opacity-[0.04] pointer-events-none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="videoGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#64748b" strokeWidth="0.5"/>
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#videoGrid)" />
            </svg>
            {activeMonitorSub === 'video' && <>
              <div className="absolute -top-20 -left-20 w-[300px] h-[300px] rounded-full blur-[100px] bg-indigo-200/20 pointer-events-none" />
              <div className="absolute -bottom-20 -right-20 w-[250px] h-[250px] rounded-full blur-[80px] bg-violet-200/20 pointer-events-none" />
            </>}

            {/* 视频监控视图 */}
            {activeMonitorSub === 'video' && (
              <div className="glass-surface flex-1 flex flex-col gap-5 rounded-[24px] p-5 overflow-visible relative">

                {/* 视频监控标题 */}
                <div className="glass-surface rounded-2xl px-6 py-3 self-start flex items-center gap-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-200">
                      <Video size={18} className="text-white" />
                    </div>
                    <div>
                      <h3 className="text-base font-black text-slate-800">视频监控</h3>
                      <p className="text-xs text-slate-500 font-medium">实时画面预览</p>
                    </div>
                  </div>
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-xl">
                    <button
                      onClick={() => setSelectedStreamType('color')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all ${
                        selectedStreamType === 'color' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      彩色
                    </button>
                    <button
                      onClick={() => setSelectedStreamType('depth')}
                      disabled={!hasRealsenseSelection}
                      title={!hasRealsenseSelection ? '需先选择 RealSense 相机' : '查看对齐后的深度图'}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all disabled:opacity-40 ${
                        selectedStreamType === 'depth' ? 'bg-white text-sky-600 shadow-sm' : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      深度
                    </button>
                  </div>
                  <button
                    onClick={() => setShowTaskRail((prev) => !prev)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-black border transition-all ${
                      showTaskRail
                        ? 'bg-indigo-50 text-indigo-600 border-indigo-100'
                        : 'bg-slate-50 text-slate-400 border-slate-100'
                    }`}
                    title="显示/隐藏任务时间线与 3D 孪生"
                  >
                    <ListChecks size={13} /> 任务时间线
                  </button>
                  {userRole !== 'operator' && (
                    <button
                      onClick={() => setIsDrawerOpen(true)}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-black border border-slate-100 bg-white/70 text-slate-500 hover:text-indigo-600 hover:border-indigo-100 transition-all"
                      title="打开算法节点编排"
                    >
                      <Settings2 size={13} /> 算法模块
                    </button>
                  )}
                </div>

                {/* 双栏视频区域 + 任务侧栏 */}
                <div className="flex-1 flex gap-5 items-stretch min-h-0 relative">
                  {/* 全局相机模块 */}
                  <div className="flex-1 flex flex-col gap-3 min-w-0 min-h-0">
                    {/* 选择器栏 */}
                    <div className="glass-surface rounded-2xl px-4 py-3 flex items-center justify-between relative">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--camera-global)' }}>
                          <Camera size={16} className="text-white" />
                        </div>
                        <div>
                          <span className="text-xs font-black text-slate-600 uppercase tracking-wider">全局相机</span>
                          <p className="text-xs text-slate-400">{findCamera(selectedGlobalCamera, selectedGlobalCameraType, selectedGlobalCameraSerial)?.label || '未选择'}</p>
                        </div>
                      </div>
                      <div className="relative inline-block">
                        <button
                          type="button"
                          ref={globalCameraButtonRef}
                          aria-haspopup="dialog"
                          aria-label="选择全局相机"
                          onClick={() => openCameraPicker('global')}
                          className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 text-slate-600 hover:text-emerald-600 transition-all text-xs font-bold border border-slate-200"
                        >
                          <Webcam size={12} />
                          {findCamera(selectedGlobalCamera, selectedGlobalCameraType, selectedGlobalCameraSerial)?.label || '选择相机'}
                        </button>
                      </div>
                    </div>

                    {/* 视频容器 */}
                    <div className="camera-void relative w-full flex-1 min-h-[340px] overflow-hidden rounded-[24px] border border-white/10 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(16, 185, 129, 0.1)' }}>
                      {/* 四角装饰 */}
                      <div className="absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 rounded-tl-3xl z-decor" style={{ borderColor: 'var(--camera-global)' }} />
                      <div className="absolute top-0 right-0 w-8 h-8 border-t-2 border-r-2 rounded-tr-3xl z-decor" style={{ borderColor: 'var(--camera-global)' }} />
                      <div className="absolute bottom-0 left-0 w-8 h-8 border-b-2 border-l-2 rounded-bl-3xl z-decor" style={{ borderColor: 'var(--camera-global)' }} />
                      <div className="absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 rounded-br-3xl z-decor" style={{ borderColor: 'var(--camera-global)' }} />

                      <div className="absolute inset-0 flex items-center justify-center">
                        <CameraStream
                          className="w-full h-full object-contain"
                          cameraIndex={selectedGlobalCamera}
                          cameraType={selectedGlobalCameraType}
                          serial={selectedGlobalCameraSerial}
                          streamType={selectedStreamType}
                          demoWhenEmpty
                          demoVariant="global"
                          onRequestCamera={() => openCameraPicker('global')}
                        />
                      </div>
                      <div className="absolute top-4 left-4 z-elevated pointer-events-none">
                        <div className="px-3 py-2 rounded-xl bg-black/60 backdrop-blur-md text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg">
                          <Camera size={12} style={{ color: 'var(--camera-global)' }} />
                          <span>全局相机</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 局部相机模块 */}
                  <div className="flex-1 flex flex-col gap-3 min-w-0 min-h-0">
                    {/* 选择器栏 */}
                    <div className="glass-surface rounded-2xl px-4 py-3 flex items-center justify-between relative">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--camera-local)' }}>
                          <Camera size={16} className="text-white" />
                        </div>
                        <div>
                          <span className="text-xs font-black text-slate-600 uppercase tracking-wider">局部相机</span>
                          <p className="text-xs text-slate-400">{findCamera(selectedLocalCamera, selectedLocalCameraType, selectedLocalCameraSerial)?.label || '未选择'}</p>
                        </div>
                      </div>
                      <div className="relative inline-block">
                        <button
                          type="button"
                          ref={localCameraButtonRef}
                          aria-haspopup="dialog"
                          aria-label="选择局部相机"
                          onClick={() => openCameraPicker('local')}
                          className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600 transition-all text-xs font-bold border border-slate-200"
                        >
                          <Webcam size={12} />
                          {findCamera(selectedLocalCamera, selectedLocalCameraType, selectedLocalCameraSerial)?.label || '选择相机'}
                        </button>
                      </div>
                    </div>

                    {/* 视频容器 */}
                    <div className="camera-void relative w-full flex-1 min-h-[340px] overflow-hidden rounded-[24px] border border-white/10 shadow-lg" style={{ boxShadow: '0 4px 14px 0 rgba(124, 58, 237, 0.1)' }}>
                      {/* 四角装饰 */}
                      <div className="absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 rounded-tl-3xl z-decor" style={{ borderColor: 'var(--camera-local)' }} />
                      <div className="absolute top-0 right-0 w-8 h-8 border-t-2 border-r-2 rounded-tr-3xl z-decor" style={{ borderColor: 'var(--camera-local)' }} />
                      <div className="absolute bottom-0 left-0 w-8 h-8 border-b-2 border-l-2 rounded-bl-3xl z-decor" style={{ borderColor: 'var(--camera-local)' }} />
                      <div className="absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 rounded-br-3xl z-decor" style={{ borderColor: 'var(--camera-local)' }} />

                      <div className="absolute inset-0 flex items-center justify-center">
                        <CameraStream
                          className="w-full h-full object-contain"
                          cameraIndex={selectedLocalCamera}
                          cameraType={selectedLocalCameraType}
                          serial={selectedLocalCameraSerial}
                          streamType={selectedStreamType}
                          demoWhenEmpty
                          demoVariant="local"
                          onRequestCamera={() => openCameraPicker('local')}
                        />
                      </div>
                      <div className="absolute top-4 left-4 z-elevated pointer-events-none">
                        <div className="px-3 py-2 rounded-xl bg-black/60 backdrop-blur-md text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg">
                          <Camera size={12} style={{ color: 'var(--camera-local)' }} />
                          <span>局部相机</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {showTaskRail && (
                    <aside className="hidden xl:flex w-[300px] shrink-0 flex-col gap-3 self-stretch min-h-0">
                      <div className="glass-surface rounded-2xl p-4 flex-1 min-h-0 flex flex-col gap-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ListChecks size={14} className="text-indigo-500" />
                            <span className="text-xs font-black text-slate-700 uppercase tracking-wider">任务时间线</span>
                          </div>
                          <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-600">
                            <Wifi size={10} /> WS
                          </span>
                        </div>

                        {liveTask ? (
                          <>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-black text-slate-400">#{liveTask.id}</span>
                                <span className="text-sm font-black text-slate-800 truncate">{liveTask.name}</span>
                              </div>
                              <div className="flex items-center justify-between mt-1">
                                <span
                                  className="px-2 py-0.5 rounded-full text-[10px] font-black"
                                  style={{
                                    color: (TASK_STATUS_LABEL[liveTask.status] || TASK_STATUS_LABEL.pending).color,
                                    background: (TASK_STATUS_LABEL[liveTask.status] || TASK_STATUS_LABEL.pending).bg
                                  }}
                                >
                                  {(TASK_STATUS_LABEL[liveTask.status] || TASK_STATUS_LABEL.pending).label}
                                </span>
                                <span className="text-[10px] font-bold text-slate-400">
                                  步骤 {liveTask.current_step || 0}/10 · 尝试 {liveTask.attempts || 0}
                                </span>
                              </div>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-indigo-500 transition-all"
                                style={{ width: `${Math.min(100, Number(liveTask.progress) || 0)}%` }}
                              />
                            </div>
                            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-1">
                              {liveTaskSteps.length === 0 ? (
                                <p className="text-[11px] text-slate-400 py-4 text-center">暂无步骤，等待 worker 领取</p>
                              ) : liveTaskSteps.map((step: any) => (
                                <div key={step.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-100">
                                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    step.status === 'completed' ? 'bg-emerald-500'
                                      : step.status === 'failed' ? 'bg-rose-500'
                                        : step.status === 'running' ? 'bg-indigo-500 animate-pulse'
                                          : 'bg-slate-300'
                                  }`} />
                                  <span className="text-[10px] font-black text-slate-400 w-4 shrink-0">{step.step_order}</span>
                                  <span className="text-[11px] font-bold text-slate-600 truncate flex-1">{step.step_name}</span>
                                  {step.duration_ms != null && (
                                    <span className="text-[9px] font-mono text-slate-400">{Math.round(step.duration_ms)}ms</span>
                                  )}
                                </div>
                              ))}
                            </div>
                            {liveTask.error_msg && (
                              <p className="text-[10px] font-bold text-rose-500 line-clamp-2">{liveTask.error_msg}</p>
                            )}
                          </>
                        ) : (
                          <div className="py-6 text-center text-[11px] text-slate-400">
                            暂无任务。前往「任务管理」创建并启动抓取任务。
                          </div>
                        )}
                      </div>

                      <div className="glass-surface rounded-2xl p-3">
                        <div className="flex items-center justify-between px-1 mb-1">
                          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">3D 孪生</span>
                          <span className={`flex items-center gap-1 text-[10px] font-bold ${robotConnected ? 'text-emerald-600' : 'text-slate-400'}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${robotConnected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                            {robotConnected ? '在线' : '离线'}
                          </span>
                        </div>
                        <div className="h-40 rounded-xl bg-slate-50 border border-slate-100 overflow-hidden">
                          <RobotModel3D joints={joints} />
                        </div>
                      </div>

                      <div className="glass-surface rounded-2xl p-3 space-y-2">
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">快捷操作</p>
                        <button
                          type="button"
                          onClick={() => onMonitorSubChange('algorithm')}
                          className="ds-btn ds-btn-secondary ds-btn-sm w-full justify-start"
                        >
                          <Cpu size={13} /> 打开算法监控
                        </button>
                        <button
                          type="button"
                          onClick={() => openCameraPicker('global')}
                          className="ds-btn ds-btn-secondary ds-btn-sm w-full justify-start"
                        >
                          <Camera size={13} /> 选择全局相机
                        </button>
                      </div>
                    </aside>
                  )}
                </div>
          </div>
        )}

        {/* 算法监控视图 */}
        {activeMonitorSub === 'algorithm' && (
          <>
            <AlgorithmResultsPanel run={visibleRun} active={isProcessing || isWaitingManualSelect} error={traceReadError}
              host={contentAreaRef.current} onOpenTrace={onOpenTrace} onParameters={label => setParamModuleId(label as TaskMode)} />

            <section id="algorithm-device-overview" aria-labelledby="algorithm-device-title" tabIndex={-1}
              className="algorithm-monitor-overview min-w-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]">
              <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                  <Cpu size={16} aria-hidden="true" />
                </div>
                <h2 id="algorithm-device-title" className="text-sm font-bold">系统当前配置</h2>
              </div>

              <div className="algorithm-monitor-overview-items">
                <div className="algorithm-device-tile algorithm-device-robot">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                      <Gamepad2 size={15} className="shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />示教器
                    </h3>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${robotConnected == null ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : robotConnected ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'bg-slate-500/10 text-[var(--text-muted)]'}`}>
                      {robotConnected == null ? '连接中…' : robotConnected ? '在线' : '离线'}
                    </span>
                  </div>
                  <div className="algorithm-device-model relative w-full">
                    <RobotModel3D joints={joints} />
                  </div>
                </div>

                {([
                  { channel: 'global', label: '全局相机', index: selectedGlobalCamera, type: selectedGlobalCameraType,
                    serial: selectedGlobalCameraSerial, trigger: globalCameraButtonRef },
                  { channel: 'local', label: '局部相机', index: selectedLocalCamera, type: selectedLocalCameraType,
                    serial: selectedLocalCameraSerial, trigger: localCameraButtonRef }
                ] as const).map(camera => {
                  const name = findCamera(camera.index, camera.type, camera.serial)?.label || (camera.index < 0 ? '未选择设备' : `${camera.type} #${camera.index}`);
                  return <div key={camera.channel} className="algorithm-device-tile">
                    <div className="algorithm-device-camera-heading">
                      <div className="min-w-0">
                        <h3 className="flex flex-wrap items-center gap-x-1.5 text-sm font-semibold">
                          <Camera size={15} className="shrink-0 text-indigo-600 dark:text-indigo-300" aria-hidden="true" />{camera.label}
                        </h3>
                        <p className="truncate text-xs text-[var(--text-muted)]" title={name}>{name}</p>
                      </div>
                      <button type="button" ref={camera.trigger} aria-haspopup="dialog" aria-label={`选择${camera.label}`}
                        onClick={() => openCameraPicker(camera.channel)}
                        className="algorithm-device-camera-button rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-indigo-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500">
                        选择相机
                      </button>
                    </div>
                    <CameraStream className="algorithm-device-camera-feed aspect-video w-full rounded-xl"
                      cameraIndex={camera.index} cameraType={camera.type} serial={camera.serial} streamType={selectedStreamType}
                      demoWhenEmpty demoVariant={camera.channel} onRequestCamera={() => openCameraPicker(camera.channel)} />
                  </div>;
                })}
              </div>
            </section>
      </>
      )}
      </div>

      {/* 挂到滚动区外，面板与遮罩随内容区尺寸变化。 */}
      {contentAreaRef.current && createPortal(
        <AnimatePresence>
          {showAlgorithmDrawer && (
            <div className="absolute inset-0 z-overlay-drawer overflow-hidden pointer-events-none">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeAlgorithmDrawer}
              aria-hidden="true"
              className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm pointer-events-auto"
            />
            <motion.aside
              ref={algorithmDrawerRef}
              role="dialog"
              aria-labelledby="algorithm-drawer-title"
              tabIndex={-1}
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              className="absolute inset-y-0 right-0 w-full max-w-[500px] bg-[#0F172A] border-l border-slate-800 shadow-2xl flex flex-col pointer-events-auto p-4 sm:p-6 lg:p-8"
            >
                <div className="flex flex-wrap items-center justify-between shrink-0 gap-3 mb-5">
                   <div className="min-w-0">
                     <h4 id="algorithm-drawer-title" className="text-white font-bold text-xl leading-tight">推理节点序列配置</h4>
                     <p className="text-slate-400 font-semibold text-xs tracking-wide mt-1">Modular Execution Config</p>
                   </div>
                   <div className="flex shrink-0 items-center gap-2">
                     <button
                       type="button"
                       onClick={() => setParamModuleId(taskMode)}
                       aria-haspopup="dialog"
                       className="flex items-center gap-2 px-3 min-h-11 rounded-xl bg-white/5 text-slate-200 hover:text-white hover:bg-indigo-600 text-sm font-semibold transition-colors"
                       title={`配置「${taskMode}」节点参数`}
                     >
                       <Settings2 size={16} /> 参数
                     </button>
                     <button
                       type="button"
                       onClick={closeAlgorithmDrawer}
                       data-dialog-close
                       aria-label="关闭推理节点配置"
                       className="grid size-11 place-items-center text-slate-300 hover:text-white bg-white/5 rounded-xl transition-colors hover:bg-indigo-600"
                     >
                       <ChevronRight size={22} />
                     </button>
                   </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-2 space-y-6">
                  <p className="rounded-2xl border border-indigo-400/20 bg-indigo-500/10 px-4 py-3 text-xs font-bold text-indigo-100">
                    算法监控仅执行 validation 计算；仿真动作需任务引擎，真机执行未开放。
                  </p>
                  <div className="rounded-2xl border border-white/10 bg-white/5 p-4 space-y-3">
                    <div>
                      <p className="text-sm font-black text-white">RGB-D 观测</p>
                      <p className="mt-1 text-xs text-slate-400">同一 captureId 将用于掩膜与抓取规划，不接受其它运行的观测替代。</p>
                    </div>
                    <div className="flex gap-2">
                      <input
                        aria-label="RGB-D 观测 captureId"
                        value={graspCaptureId}
                        onChange={event => setGraspCaptureId(event.target.value)}
                        onKeyDown={event => { if (event.key === 'Enter') void loadGraspCapture(); }}
                        placeholder="输入 captureId"
                        className="min-w-0 flex-1 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:border-indigo-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void loadGraspCapture()}
                        className="rounded-xl border border-indigo-400/30 bg-indigo-500/20 px-3 py-2 text-xs font-black text-indigo-100 hover:bg-indigo-500/30"
                      >
                        读取观测
                      </button>
                    </div>
                    <input
                      aria-label="掩膜 artifact ID"
                      value={graspMaskArtifactId}
                      onChange={event => setGraspMaskArtifactId(event.target.value)}
                      placeholder="可选：分割生成的 maskArtifactId"
                      className="w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:border-indigo-400 focus:outline-none"
                    />
                    {graspCapture && (
                      <p className="text-xs text-emerald-300">
                        已锁定 {graspCapture.id} · 深度 {String(graspCapture.quality?.grade ?? graspCapture.quality?.level ?? graspCapture.quality?.score ?? '已读取')} · 标定 {graspCapture.calibrationId || '未绑定'}
                      </p>
                    )}
                    {graspCaptureError && <p className="text-xs font-bold text-amber-200">{graspCaptureError}</p>}
                    {taskMode === '多视角计划验证' && (
                      <div className="space-y-2 border-t border-white/10 pt-3">
                        <p className="text-xs font-bold text-slate-300">第二视角观测（预录）</p>
                        <div className="flex gap-2">
                          <input
                            aria-label="第二视角观测 captureId"
                            value={graspSecondCaptureId}
                            onChange={event => setGraspSecondCaptureId(event.target.value)}
                            onKeyDown={event => { if (event.key === 'Enter') void loadGraspSecondCapture(); }}
                            placeholder="输入第二视角 captureId"
                            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:border-teal-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void loadGraspSecondCapture()}
                            className="rounded-xl border border-teal-400/30 bg-teal-500/20 px-3 py-2 text-xs font-black text-teal-100 hover:bg-teal-500/30"
                          >
                            读取
                          </button>
                        </div>
                        {graspSecondCapture && (
                          <p className="text-xs text-emerald-300">已锁定第二视角 {graspSecondCapture.id} · 相机 {graspSecondCapture.cameraKey} · 标定 {graspSecondCapture.calibrationId || '未绑定'}</p>
                        )}
                        {graspSecondCaptureError && <p className="text-xs font-bold text-amber-200">{graspSecondCaptureError}</p>}
                      </div>
                    )}
                  </div>
                  {capabilityError && (
                    <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-100">
                      {capabilityError}
                    </div>
                  )}
                  <button 
                    onClick={() => handleModeChange('全流程自动')}
                    className={`w-full relative p-8 rounded-[2.5rem] border-2 transition-all duration-500 flex flex-col gap-6 overflow-hidden ${
                      taskMode === '全流程自动' 
                        ? 'bg-gradient-to-br from-indigo-600 to-indigo-800 border-indigo-400 scale-[1.02]' 
                        : 'bg-white/5 border-white/10 hover:border-indigo-500 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-6 relative z-elevated">
                      <div className={`w-18 h-18 rounded-3xl flex items-center justify-center shadow-2xl transition-all duration-500 ${
                        taskMode === '全流程自动' ? 'bg-white text-indigo-600 rotate-12' : 'bg-slate-800 text-slate-400 group-hover:text-indigo-400'
                      }`}>
                        <Zap size={36} className={taskMode === '全流程自动' ? 'fill-current' : ''} />
                      </div>
                      <div className="text-left">
                         <span className={`text-xl font-black uppercase tracking-tight italic block leading-none mb-2 ${taskMode === '全流程自动' ? 'text-white' : 'text-slate-200'}`}>视觉三步</span>
                         <span className={`text-xs font-bold uppercase tracking-[0.2em] ${taskMode === '全流程自动' ? 'text-indigo-100' : 'text-slate-500'}`}>VISION_THREE_STEP</span>
                      </div>
                    </div>
                    <p className={`text-left text-sm font-medium leading-relaxed relative z-elevated ${taskMode === '全流程自动' ? 'text-white/80' : 'text-slate-500'}`}>
                       串联检测、选择、分割三个已接入节点，只执行视觉算法计算，不代表机械臂抓取已执行。
                    </p>
                  </button>

                  <button
                    onClick={() => handleModeChange('单视角计划验证')}
                    className={`w-full rounded-3xl border p-5 text-left transition-all ${
                      taskMode === '单视角计划验证'
                        ? 'border-cyan-400 bg-cyan-500/15 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:border-cyan-400/60'
                    }`}
                  >
                    <span className="block text-base font-black">单视角计划验证</span>
                    <span className="mt-1 block text-xs text-slate-400">姿态 → 抓取候选 → 逆解 → 受检轨迹，只展示计算，不入队执行。</span>
                  </button>

                  <button
                    onClick={() => handleModeChange('多视角计划验证')}
                    className={`w-full rounded-3xl border p-5 text-left transition-all ${
                      taskMode === '多视角计划验证'
                        ? 'border-teal-400 bg-teal-500/15 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:border-teal-400/60'
                    }`}
                  >
                    <span className="block text-base font-black">多视角计划验证</span>
                    <span className="mt-1 block text-xs text-slate-400">抓取候选 → 双视角对齐 → 几何匹配 → 有界微调 → 逆解 → 受检轨迹；微调后旧轨迹失效须重算，不入队执行。</span>
                  </button>

                  <div className="grid grid-cols-1 gap-4">
                    {subModes.map((mode) => (
                      <React.Fragment key={displayModeName(mode.id)}>
                        {mode.id === '目标检测' ? (
                          <>
                            <button 
                              onClick={() => handleSubModeClick(mode.id)} 
                              className={`w-full flex items-center gap-6 p-6 rounded-3xl border transition-all duration-300 ${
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
                              <div className="text-left flex-1">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {displayModeName(mode.id)}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标检测' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2">
                                    {selectedDetectionModel === 'yolo26' ? 'yolo26' : 'XNet'}
                                  </span>
                                </>
                              )}
                            </button>

                            {isModelSelectorOpen && taskMode === '目标检测' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-3xl border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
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
                              className={`w-full flex items-center gap-6 p-6 rounded-3xl border transition-all duration-300 ${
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
                              <div className="text-left flex-1">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {displayModeName(mode.id)}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标选择' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2" title={`selectionMode值: ${selectionMode}`}>
                                    {selectionMode === 'auto' ? '全自动' : '手动'}
                                  </span>
                                </>
                              )}
                            </button>

                            {isSelectionModeOpen && taskMode === '目标选择' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-3xl border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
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
                              className={`w-full flex items-center gap-6 p-6 rounded-3xl border transition-all duration-300 ${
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
                              <div className="text-left flex-1">
                                 <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                   {displayModeName(mode.id)}
                                 </span>
                                 <div className="flex items-center gap-3">
                                    <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                    <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter">{mode.label}</span>
                                 </div>
                              </div>
                              {taskMode === '目标分割' && (
                                <>
                                  <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />
                                  <span className="text-xs font-black text-indigo-400 ml-2">
                                    {selectedSegmentMethod}
                                  </span>
                                </>
                              )}
                            </button>

                            {/* 目标分割的选择模式选择器 */}
                            {isSelectionModeOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-3xl border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-center justify-between mb-6">
                                  <div className="flex items-center gap-4">
                                    <MousePointerClick size={26} className="text-indigo-400" />
                                    <span className="text-base font-black uppercase tracking-widest">选择目标选择方式</span>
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

                            {/* 目标分割的分割方法选择器 */}
                            {isSegmentMethodOpen && taskMode === '目标分割' && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                className="w-full p-6 rounded-3xl border border-indigo-500 bg-white/15 text-white shadow-xl mt-2"
                              >
                                <div className="flex items-center justify-between mb-6">
                                  <div className="flex items-center gap-4">
                                    <Layers size={26} className="text-indigo-400" />
                                    <span className="text-base font-black uppercase tracking-widest">选择分割方法</span>
                                  </div>
                                  <button
                                    onClick={handleSegmentMethodQuit}
                                    className="flex items-center gap-2 text-slate-400 hover:text-white transition-all"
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
                                      className="w-full p-5 rounded-xl border border-white/10 hover:border-indigo-400 hover:bg-white/10 transition-all flex items-center justify-between"
                                    >
                                      <div className="flex items-center gap-4">
                                        <div className="w-10 h-10 rounded-xl bg-indigo-600/20 flex items-center justify-center text-indigo-400">
                                          <Layers size={20} />
                                        </div>
                                        <div>
                                          <span className="text-sm font-black text-white">{opt.name}</span>
                                          <span className="text-xs text-slate-400 block mt-1">{opt.desc}</span>
                                        </div>
                                      </div>
                                      {selectedSegmentMethod === opt.id && (
                                        <CheckCircle2 size={20} className="text-emerald-500" />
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
                            disabled={!mode.available}
                            title={!mode.available ? (mode.unavailableReason || '该节点当前不可用') : undefined}
                            className={`w-full flex items-center gap-6 p-6 rounded-3xl border transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-70 ${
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
                            <div className="text-left flex-1">
                               <span className={`text-base font-black uppercase tracking-widest leading-none block mb-2 ${taskMode === mode.id ? 'text-white' : 'text-slate-300'}`}>
                                 {displayModeName(mode.id)}
                               </span>
                               <div className="flex items-center gap-3">
                                  <span className="text-xs font-bold opacity-30 uppercase tracking-tighter">{mode.phase}_Process</span>
                                  <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                  <span className="text-xs font-bold text-indigo-500 uppercase tracking-tighter">{mode.label}</span>
                               </div>
                            </div>
                            {!mode.available && (
                              <span
                                title={mode.unavailableReason || undefined}
                                className="text-xs font-black text-slate-500 bg-white/5 border border-white/10 px-2 py-1 rounded-lg tracking-wider"
                              >
                                {mode.implemented ? '当前不可用' : '未接入'}
                              </span>
                            )}
                            {taskMode === mode.id && <div className="w-3 h-3 rounded-full bg-indigo-500 animate-pulse shadow-[0_0_20px_#6366f1]" />}
                          </button>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
            </motion.aside>
          </div>
          )}
        </AnimatePresence>,
        contentAreaRef.current
      )}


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

      {cameraPicker && contentAreaRef.current && (
        <CameraPickerDialog
          host={contentAreaRef.current}
          channel={cameraPicker}
          cameras={availableCameras}
          selected={cameraPicker === 'global'
            ? { index: selectedGlobalCamera, type: selectedGlobalCameraType, serial: selectedGlobalCameraSerial }
            : { index: selectedLocalCamera, type: selectedLocalCameraType, serial: selectedLocalCameraSerial }}
          detecting={isDetectingCameras}
          detectionFailed={cameraDetectionFailed}
          onClose={closeCameraPicker}
          onRefresh={detectCameras}
          onSelect={applyCameraSelection}
          onDisconnect={() => applyCameraSelection(null)}
        />
      )}

      <AlgorithmParamModal
        open={paramModuleId !== null}
        moduleId={paramModuleId}
        values={paramModuleId ? getParams(paramModuleId) : {}}
        onSave={handleSaveParams}
        onReset={handleResetParams}
        onClose={() => setParamModuleId(null)}
      />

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
    </div>
  );
};

export default MonitorView;
