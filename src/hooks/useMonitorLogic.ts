import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Search, BoxSelect, Layers, Scan, Cpu, Focus,
  GitCompare, Route, Crosshair, Move, Hand, Package
} from 'lucide-react';
import { runsApi, runsPost, requestId, RUN_MODES, RUNS_API, STAGE_LABELS, TASK_STAGE_IDS, type AlgorithmInput, type CameraPayload, type CapabilitiesResponse, type RunDetail, type RunPage, type RunStage, type RunSummary, type StageCapability } from './algorithmRuns';
import { runFlow } from './operatorFlow';
export type { CameraPayload } from './algorithmRuns';

const API_BASE = '/api';

// CPU 推理超时阈值（120 秒，CPU 推理较慢）
const CPU_TIMEOUT_MS = 120000;
// 分割（SAM）可能非常慢
const SEGMENT_TIMEOUT_MS = 300000;

export type TaskMode =
  | '全流程自动' | '目标检测' | '目标选择' | '目标分割' | '抓取规划' | '单视角计划验证' | '多视角计划验证' | '姿态估计'
  | '求逆解' | '视角对齐' | '视角匹配' | '路径规划'
  | '抓取点选择' | '位姿微调' | '抓取' | '放置';

// 新增：定义检测模型类型（可选）
export type DetectionModel = 'yolo26' | 'OARS-net';

// 新增：目标选择模式
export type SelectionMode = 'auto' | 'manual';

// 新增：目标分割方法
export type SegmentMethod = 'SAM' | 'GrabCut';

export interface GraspCaptureMeta {
  id: string;
  cameraKey: string;
  quality?: any;
  simulated?: boolean;
  sampledAt?: string | null;
  captureClock?: string | null;
  calibrationId?: string | null;
  parentCaptureId?: string | null;
  targetId?: string | null;
  robotPose?: any;
  expiresAt?: number | null;
}

export interface SubMode {
  id: TaskMode;
  icon: any;
  label: string;
  phase: '感知' | '规划' | '执行';
  desc: string;
  implemented: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export type ModuleParamValues = Record<string, string | number | boolean>;
export type AlgorithmParamBag = Record<string, ModuleParamValues>;

export interface InitialAlgorithmConfig {
  detectionModel?: DetectionModel;
  selectionMode?: SelectionMode;
  segmentMethod?: SegmentMethod;
}

export interface StartSystemOptions {
  productionRef?: { recipeId: number; partId: number };
  taskMode?: TaskMode;
  selectionMode?: SelectionMode;
  segmentMethod?: SegmentMethod;
  input?: AlgorithmInput;
  captureId?: string;
  maskBase64?: string;
  maskArtifactId?: string;
  /** 各算法节点的参数（目标检测 / 目标选择 / 目标分割 / 抓取规划） */
  params?: AlgorithmParamBag;
  source?: RunSummary['source'];
  onStage?: (stage: 'detect' | 'select' | 'segment' | 'done') => void;
}

export interface StartPublishedFlowOptions {
  productionRef?: { recipeId: number; partId: number };
  flowName?: string;
  input?: AlgorithmInput;
  captureId?: string;
  maskArtifactId?: string;
  onStage?: StartSystemOptions['onStage'];
}

export interface StartSystemResult {
  runId?: string;
  success: boolean;
  error?: string;
  cancelled?: boolean;
  captureId?: string;
  awaitingManualSelection?: boolean;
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

interface ActiveRun {
  id?: string;
  mode: string;
  captureId?: string;
  busy: boolean;
  cancelled: boolean;
}

const normalizeCamera = (camera?: CameraPayload): CameraPayload | undefined => {
  if (!camera) return undefined;
  if (camera.type === 'realsense') {
    return camera.serial ? { ...camera, stream: 'color' } : undefined;
  }
  return Number.isFinite(camera.index) && camera.index >= 0
    ? { ...camera, stream: 'color' }
    : undefined;
};

export const useMonitorLogic = (
  username?: string,
  robotConnected?: boolean | null,
  initialConfig: InitialAlgorithmConfig = {}
) => {
  const [taskMode, setTaskMode] = useState<TaskMode>('全流程自动');
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedDetectionModel, setSelectedDetectionModel] = useState<DetectionModel>(
    initialConfig.detectionModel ?? 'yolo26'
  );

  // 新增：目标选择模式（自动/手动）
  const [selectionMode, setSelectionMode] = useState<SelectionMode>(
    initialConfig.selectionMode ?? 'auto'
  );

  // 新增：目标分割方法（SAM/GrabCut）
  const [selectedSegmentMethod, setSelectedSegmentMethod] = useState<SegmentMethod>(
    initialConfig.segmentMethod ?? 'SAM'
  );

  // 新增：手动选择相关状态
  const [manualDetections, setManualDetections] = useState<any[] | null>(null);
  const [manualDetectImage, setManualDetectImage] = useState<string | null>(null);
  const [isWaitingManualSelect, setIsWaitingManualSelect] = useState(false);

  // 最近一次执行的真实错误（用于 UI 展示，不再用伪造数据掩盖）
  const [executionError, setExecutionError] = useState<string | null>(null);

  // 取消控制
  const abortControllersRef = useRef<Set<AbortController>>(new Set());
  const activeRun = useRef<ActiveRun | null>(null);
  const visibleRunId = useRef<string | null>(null);
  const readVersion = useRef(0);
  const [visibleRun, setVisibleRun] = useState<RunDetail | null>(null);
  const [traceReadError, setTraceReadError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [graspCaptureId, setGraspCaptureId] = useState('');
  const [graspCapture, setGraspCapture] = useState<GraspCaptureMeta | null>(null);
  const [graspCaptureError, setGraspCaptureError] = useState<string | null>(null);
  const [graspMaskArtifactId, setGraspMaskArtifactId] = useState('');
  const [graspSecondCaptureId, setGraspSecondCaptureId] = useState('');
  const [graspSecondCapture, setGraspSecondCapture] = useState<GraspCaptureMeta | null>(null);
  const [graspSecondCaptureError, setGraspSecondCaptureError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    runsApi<CapabilitiesResponse>('/capabilities')
      .then(data => {
        if (!alive) return;
        setCapabilities(data);
        setCapabilityError(null);
      })
      .catch(() => {
        if (alive) setCapabilityError('无法读取节点能力状态，请检查后端服务或权限');
      });
    return () => { alive = false; };
  }, []);

  const loadGraspCapture = useCallback(async (id = graspCaptureId) => {
    const captureId = id.trim();
    if (!captureId) {
      setGraspCapture(null);
      setGraspCaptureError('请输入 RGB-D 观测 captureId');
      return false;
    }
    try {
      const response = await fetch(`/api/vision/capture/${encodeURIComponent(captureId)}`, { credentials: 'include' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || '读取 RGB-D 观测失败');
      setGraspCaptureId(captureId);
      setGraspCapture(body.data as GraspCaptureMeta);
      setGraspCaptureError(null);
      return true;
    } catch (error) {
      setGraspCapture(null);
      setGraspCaptureError(error instanceof Error ? error.message : '读取 RGB-D 观测失败');
      return false;
    }
  }, [graspCaptureId]);

  const loadGraspSecondCapture = useCallback(async (id = graspSecondCaptureId) => {
    const captureId = id.trim();
    if (!captureId) {
      setGraspSecondCapture(null);
      setGraspSecondCaptureError('请输入第二视角观测 captureId');
      return false;
    }
    try {
      const response = await fetch(`/api/vision/capture/${encodeURIComponent(captureId)}`, { credentials: 'include' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || '读取第二视角观测失败');
      setGraspSecondCaptureId(captureId);
      setGraspSecondCapture(body.data as GraspCaptureMeta);
      setGraspSecondCaptureError(null);
      return true;
    } catch (error) {
      setGraspSecondCapture(null);
      setGraspSecondCaptureError(error instanceof Error ? error.message : '读取第二视角观测失败');
      return false;
    }
  }, [graspSecondCaptureId]);

  // 12 个业务节点的静态标题保持不变，是否可运行由服务端能力快照决定。
  const subModes: SubMode[] = useMemo(() => {
    const base: Omit<SubMode, 'implemented' | 'available' | 'unavailableReason'>[] = [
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
    ];
    const availability = new Map<string, StageCapability>();
    for (const item of capabilities?.availability ?? []) availability.set(item.id ?? item.stage, item);
    for (const item of capabilities?.stages ?? []) {
      const id = item.id;
      if (!availability.has(id)) {
        availability.set(id, { ...item, available: Boolean(item.implemented) });
      }
    }
    return base.map(mode => {
      const stageId = TASK_STAGE_IDS[mode.id];
      const capability = stageId ? availability.get(stageId) : undefined;
      if (capabilityError) {
        return { ...mode, implemented: false, available: false, unavailableReason: capabilityError };
      }
      if (!capability) {
        return { ...mode, implemented: false, available: false, unavailableReason: '节点未注册' };
      }
      const lockedCapture = mode.id === '抓取点选择' && Boolean(graspCapture);
      return {
        ...mode,
        implemented: capability.implemented,
        available: lockedCapture || (capability.implemented && capability.available !== false),
        unavailableReason: lockedCapture
          ? null
          : capability.reason ?? (capability.implemented ? null : '节点尚未接入处理器')
      };
    });
  }, [capabilities, capabilityError, graspCapture]);

  const readRun = useCallback(async (id?: string) => {
    const version = ++readVersion.current;
    try {
      const target = id ?? (await runsApi<RunPage<RunSummary>>('?limit=1')).rows[0]?.id;
      const detail = target ? await runsApi<RunDetail>(`/${target}`) : null;
      if (version !== readVersion.current || (id && id !== visibleRunId.current)) return;
      visibleRunId.current = detail?.id ?? null;
      setVisibleRun(detail);
      setTraceReadError(null);
    } catch {
      if (version === readVersion.current) setTraceReadError('暂时无法读取执行详情，请在溯源记录页重试。');
    }
  }, []);

  useEffect(() => {
    void readRun();
    return () => { readVersion.current++; };
  }, [readRun]);

  // A stopped browser request doesn't mean the server has finished its active step.
  useEffect(() => {
    if (visibleRun?.status !== 'cancelling') return;
    const timer = setInterval(() => void readRun(visibleRun.id), 2000);
    return () => clearInterval(timer);
  }, [readRun, visibleRun?.id, visibleRun?.status]);

  // ===== 关节角轮询（仅在机械臂在线时执行，避免满屏 spawn Python） =====
  const [joints, setJoints] = useState([
    { label: 'J1', value: 0 }, { label: 'J2', value: 0 }, { label: 'J3', value: 0 },
    { label: 'J4', value: 0 }, { label: 'J5', value: 0 }, { label: 'J6', value: 0 }
  ]);

  useEffect(() => {
    if (!robotConnected) return;

    let polling = false;
    const fetchJoints = async () => {
      if (polling) return;
      polling = true;
      try {
        const res = await fetch('/api/robot/joints');
        const data = await res.json();
        if (data.success && Array.isArray(data.joints)) {
          setJoints(prev => prev.map((j, i) => ({
            ...j,
            value: data.joints[i] ?? j.value
          })));
        }
      } catch (e) {
        console.error('获取关节角度失败', e);
      } finally {
        polling = false;
      }
    };

    fetchJoints();
    const interval = setInterval(fetchJoints, 3000);
    return () => clearInterval(interval);
  }, [robotConnected]);

  const runStep = async (run: ActiveRun, endpoint: string, payload: object, timeout: number) => {
    if (!run.id || run.cancelled) throw new Error('已取消');
    const controller = new AbortController();
    abortControllersRef.current.add(controller);
    const timer = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), timeout);
    try {
      const response = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...payload, run_id: run.id, step_request_id: requestId() })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || body.success === false) throw new Error(body?.message || body?.error || `请求失败（HTTP ${response.status}）`);
      if (run.cancelled) throw new Error('已取消');
      // Read the committed steps without putting a slow history query on the inference path.
      void readRun(run.id);
      return body;
    } finally {
      clearTimeout(timer);
      abortControllersRef.current.delete(controller);
    }
  };

  // v0.2.1 §二.2：前端不再逐段请求算法端点，只轮询后端编排后的 run 状态。
  const waitForRun = async (run: ActiveRun, timeoutMs: number): Promise<RunDetail> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const detail = await runsApi<RunDetail>(`/${run.id}`);
      if (!run.cancelled) {
        setVisibleRun(detail);
        setTraceReadError(null);
      }
      if (['succeeded', 'failed', 'cancelled', 'interrupted', 'awaiting_selection'].includes(detail.status)) return detail;
      await new Promise(resolve => setTimeout(resolve, 700));
    }
    throw new DOMException('请求超时', 'TimeoutError');
  };

  const evidenceImage = async (runId: string, stepId: number): Promise<string | null> => {
    try {
      const response = await fetch(`${RUNS_API}/${runId}/steps/${stepId}/image`);
      if (!response.ok) return null;
      const blob = await response.blob();
      return await new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  };

  const reportStage = (detail: RunDetail, onStage?: StartSystemOptions['onStage']) => {
    const order = ['detect', 'select', 'segment', 'grasp_plan'] as const;
    const succeeded = detail.steps.filter(step => step.status === 'succeeded').map(step => step.stage);
    const last = order.reduce((index, stage) => succeeded.includes(stage) ? order.indexOf(stage) : index, -1);
    if (last >= 0) {
      const stage = order[last];
      onStage?.(stage === 'grasp_plan' ? 'segment' : stage);
    }
  };

  const stopRun = useCallback(async (run: ActiveRun, state: 'cancelled' | 'failed' | 'interrupted', reason: string, stageLabel?: string) => {
    if (!run.id) return;
    try {
      const stage = Object.entries(STAGE_LABELS).find(([, label]) => label === stageLabel)?.[0];
      await runsPost(`/${run.id}/state`, { status: state, reason, stage });
      await readRun(run.id);
    } catch (error) {
      console.warn('更新执行状态失败', error);
      if (visibleRunId.current === run.id) setTraceReadError('暂时无法同步执行状态，请稍后在溯源记录页核对。');
    }
  }, [readRun]);

  const clearManual = useCallback(() => {
    setIsWaitingManualSelect(false);
    setManualDetections(null);
    setManualDetectImage(null);
  }, []);

  const cancelExecution = useCallback(() => {
    const run = activeRun.current;
    if (!run || run.cancelled) return;
    run.cancelled = true;
    for (const controller of abortControllersRef.current) controller.abort();
    clearManual();
    // 后端编排已接管执行，取消必须同步到 run 状态，而不能只断开浏览器请求。
    run.busy = true;
    setIsProcessing(true);
    void stopRun(run, 'cancelled', '用户取消执行').finally(() => {
      if (activeRun.current === run) activeRun.current = null;
      setIsProcessing(false);
    });
  }, [clearManual, stopRun]);

  const clearExecutionError = useCallback(() => setExecutionError(null), []);

  const reportFailure = async (run: ActiveRun, stage: string, error: unknown): Promise<StartSystemResult> => {
    if (run.cancelled) {
      await stopRun(run, 'cancelled', '用户取消执行');
      return { success: false, error: '已取消', cancelled: true };
    }
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    const disconnected = error instanceof TypeError;
    const message = timedOut ? '请求超时；正在核对后台执行状态' : error instanceof Error ? error.message : String(error);
    setExecutionError(`${stage}失败: ${message}`);
    void logWarning(stage, message, username);
    await stopRun(run, timedOut || disconnected ? 'interrupted' : 'failed', `${stage}：${message}`, stage);
    return { success: false, error: message };
  };

  const handleStartSystem = async (model?: DetectionModel, options: StartSystemOptions = {}): Promise<StartSystemResult> => {
    if (activeRun.current) return { success: false, error: '已有执行未结束' };
    const mode = options.taskMode ?? taskMode;
    const apiMode = mode === '抓取点选择' ? '抓取规划' : mode;
    if (!RUN_MODES.some(supported => supported === apiMode)) {
      const error = `「${mode}」节点尚未接入算法接口`;
      setExecutionError(error);
      return { success: false, error };
    }
    const captureId = options.captureId?.trim() || undefined;
    const effectiveModel = model || selectedDetectionModel;
    if (model) setSelectedDetectionModel(model);
    const manual = (options.selectionMode ?? selectionMode) === 'manual'
      && (mode === '目标选择' || mode === '目标分割' || mode === '抓取规划');
    const segmentMethod = options.segmentMethod ?? selectedSegmentMethod;
    const input = options.input;
    const camera = input?.kind === 'live' ? normalizeCamera(input.camera) : undefined;
    const captureOnly = ['抓取规划', '单视角计划验证', '多视角计划验证'].includes(apiMode) && Boolean(captureId);
    if (!captureOnly && (!input || (input.kind === 'live' && !camera) || (options.source === 'task-monitor' && !camera))) {
      const error = options.source === 'task-monitor' ? '任务执行需要配置可用的实时相机' : '请选择可用的算法输入或已锁定 RGB-D 观测';
      setExecutionError(error);
      return { success: false, error };
    }
    const params = options.params || {};
    const onStage = options.onStage;
    const run: ActiveRun = { mode, cancelled: false, busy: true };
    activeRun.current = run;
    // Don't leave the previous run's results on screen while the new run is being created.
    readVersion.current++;
    visibleRunId.current = null;
    setVisibleRun(null);
    setTraceReadError(null);
    setExecutionError(null);
    setIsProcessing(true);
    let waiting = false;
    let stage = '建立执行记录';

    try {
      const startPayload = {
        productionRef: options.productionRef,
        requestId: requestId(), mode: apiMode, model: effectiveModel, input, ...(camera ? { camera } : {}),
        ...(captureId ? { captureId } : {}),
        ...(options.maskBase64 ? { maskBase64: options.maskBase64 } : {}),
        ...(options.maskArtifactId ? { maskArtifactId: options.maskArtifactId } : {}),
        source: options.source ?? 'monitor',
        parameters: { steps: params, selectionMode: manual ? 'manual' : 'auto', segmentMethod },
        selectionMode: manual ? 'manual' : 'auto', segmentMethod, executionMode: 'validation'
      };
      const created = await runsPost<{ id: string; inputVersion?: number }>('/execute', startPayload).catch(error => {
        // Idempotent replay on an ambiguous transport failure, not on an application rejection.
        if (error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')) {
          return runsPost<{ id: string; inputVersion?: number }>('/execute', startPayload);
        }
        throw error;
      });
      run.id = created.id;
      visibleRunId.current = created.id;
      if (run.cancelled) throw new Error('已取消');
      if (!captureOnly && input?.kind !== 'live' && created.inputVersion !== 1) throw new Error('当前后端未确认所选离线图片，已停止执行。请更新后端后重试。');

      stage = '全流程执行';
      const detail = await waitForRun(run, mode === '目标检测' ? CPU_TIMEOUT_MS : SEGMENT_TIMEOUT_MS);
      run.captureId = detail.capture_id ?? undefined;
      if (detail.capture_id) setGraspCaptureId(detail.capture_id);
      const segmentStep = detail.steps.find(step => step.stage === 'segment' && step.status === 'succeeded');
      const maskArtifactId = (segmentStep?.output as any)?.maskArtifactId;
      if (maskArtifactId) setGraspMaskArtifactId(maskArtifactId);
      if (detail.status === 'awaiting_selection') {
        const detectStep = detail.steps.find(step => step.stage === 'detect' && step.status === 'succeeded');
        const minConfidence = Math.min(1, Math.max(0, Number(params['目标选择']?.min_confidence) || 0));
        const detections = Array.isArray(detectStep?.output)
          ? detectStep.output.filter((item: any) => Number(item?.confidence ?? 1) >= minConfidence) : [];
        if (!detections.length) throw new Error('没有满足置信度要求的目标，无法继续选择');
        run.busy = false;
        waiting = true;
        onStage?.('detect');
        setManualDetections(detections);
        setManualDetectImage(detectStep ? await evidenceImage(run.id, detectStep.id) : null);
        setIsWaitingManualSelect(true);
        return { success: true, awaitingManualSelection: true, captureId: run.captureId };
      }
      if (detail.status !== 'succeeded') throw new Error(detail.reason || '本次执行未成功');
      reportStage(detail, onStage);
      onStage?.('done');
      return { success: true, captureId: run.captureId, runId: detail.id };
    } catch (error) {
      return await reportFailure(run, stage, error);
    } finally {
      if (!waiting && activeRun.current === run) activeRun.current = null;
      setIsProcessing(false);
    }
  };

  const startPublishedFlowRun = async (flowId: string, options: StartPublishedFlowOptions = {}): Promise<StartSystemResult> => {
    if (activeRun.current) return { success: false, error: '已有执行未结束' };
    const captureId = options.captureId?.trim() || undefined;
    const input = options.input;
    const camera = input?.kind === 'live' ? normalizeCamera(input.camera) : undefined;
    if (!captureId && (!input || (input.kind === 'live' && !camera))) {
      const error = '请选择可用的算法输入或已锁定 RGB-D 观测';
      setExecutionError(error);
      return { success: false, error };
    }
    const onStage = options.onStage;
    const run: ActiveRun = { mode: options.flowName || '算子流执行', cancelled: false, busy: true };
    activeRun.current = run;
    readVersion.current++;
    visibleRunId.current = null;
    setVisibleRun(null);
    setTraceReadError(null);
    setExecutionError(null);
    setIsProcessing(true);
    let waiting = false;
    let stage = '发起已发布算子流';

    try {
      const normalizedInput = input?.kind === 'live'
        ? { kind: 'live' as const, camera }
        : input;
      const created = await runFlow(flowId, {
        productionRef: options.productionRef,
        requestId: requestId(),
        executionMode: 'validation',
        ...(captureId ? { captureId } : { input: normalizedInput, ...(camera ? { camera } : {}) }),
        ...(options.maskArtifactId ? { maskArtifactId: options.maskArtifactId } : {})
      });
      run.id = created.id;
      visibleRunId.current = created.id;
      if (run.cancelled) throw new Error('已取消');

      stage = '算子流执行';
      const detail = await waitForRun(run, SEGMENT_TIMEOUT_MS);
      run.captureId = detail.capture_id ?? undefined;
      if (!options.productionRef && detail.capture_id) setGraspCaptureId(detail.capture_id);
      const segmentStep = detail.steps.find(step => step.stage === 'segment' && step.status === 'succeeded');
      const maskArtifactId = (segmentStep?.output as any)?.maskArtifactId;
      if (!options.productionRef && maskArtifactId) setGraspMaskArtifactId(maskArtifactId);
      if (detail.status === 'awaiting_selection') {
        const detectStep = detail.steps.find(step => step.stage === 'detect' && step.status === 'succeeded');
        const stepParams = (detail.parameters as any)?.steps?.['目标选择'];
        const minConfidence = Math.min(1, Math.max(0, Number(stepParams?.min_confidence) || 0));
        const detections = Array.isArray(detectStep?.output)
          ? detectStep.output.filter((item: any) => Number(item?.confidence ?? 1) >= minConfidence) : [];
        if (!detections.length) throw new Error('没有满足置信度要求的目标，无法继续选择');
        run.busy = false;
        waiting = true;
        onStage?.('detect');
        setManualDetections(detections);
        setManualDetectImage(detectStep ? await evidenceImage(run.id, detectStep.id) : null);
        setIsWaitingManualSelect(true);
        return { success: true, awaitingManualSelection: true, captureId: run.captureId };
      }
      if (detail.status !== 'succeeded') throw new Error(detail.reason || '本次执行未成功');
      reportStage(detail, onStage);
      onStage?.('done');
      return { success: true, captureId: run.captureId };
    } catch (error) {
      return await reportFailure(run, stage, error);
    } finally {
      if (!waiting && activeRun.current === run) activeRun.current = null;
      setIsProcessing(false);
    }
  };

  const handleManualSelect = async (selectedIndex: number): Promise<StartSystemResult> => {
    const run = activeRun.current;
    if (!manualDetections || !run || run.busy || run.cancelled) return { success: false, error: '没有可选择的检测结果' };
    run.busy = true;
    setIsWaitingManualSelect(false);
    setIsProcessing(true);
    setExecutionError(null);
    let stage = '目标选择';
    try {
      await runStep(run, '/select-manual', { selectedIndex }, CPU_TIMEOUT_MS);
      stage = '后端续跑';
      await runsPost(`/${run.id}/continue`, {});
      const detail = await waitForRun(run, SEGMENT_TIMEOUT_MS);
      if (detail.status !== 'succeeded') throw new Error(detail.reason || '续跑未成功');
      reportStage(detail);
      return { success: true, captureId: detail.capture_id ?? run.captureId };
    } catch (error) {
      return await reportFailure(run, stage, error);
    } finally {
      if (activeRun.current === run) activeRun.current = null;
      clearManual();
      setIsProcessing(false);
    }
  };

  const handleCancelManualSelect = useCallback(() => {
    cancelExecution();
    setExecutionError(null);
  }, [cancelExecution]);

  return {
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
    handleModeChange: setTaskMode,
    handleStartSystem,
    startPublishedFlowRun,
    // 新增：暴露模型相关状态和方法（供组件层调用）
    selectedDetectionModel,
    setSelectedDetectionModel,
    // 新增：暴露目标选择模式相关状态和方法
    selectionMode,
    setSelectionMode,
    // 新增：暴露目标分割方法相关状态和方法
    selectedSegmentMethod,
    setSelectedSegmentMethod,
    manualDetections,
    manualDetectImage,
    isWaitingManualSelect,
    handleManualSelect,
    handleCancelManualSelect,
    // 真实错误与取消
    executionError,
    clearExecutionError,
    cancelExecution
  };
};
