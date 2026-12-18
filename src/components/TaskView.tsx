import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  PlusCircle, Target, Package, Layers, PlayCircle, CheckCircle2,
  Clock, Zap, Lock, AlertCircle, Search, X, Loader2, Trash2, RefreshCw,
  ChevronLeft, ChevronRight, PauseCircle, XCircle, Activity, BarChart2,
  RotateCcw, Download, Copy, GitBranch, ExternalLink, ShieldAlert,
  SlidersHorizontal, ChevronDown, ChevronUp, Tag, Sparkles
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { RoleType, SystemMode } from '../types';
import useTaskLogic, { TaskType, TaskStatus, TaskPriority, TaskItem, PlanCandidate } from '../hooks/useTaskLogic';
import { fetchPublishedFlows, type FlowDetail } from '../hooks/operatorFlow';
import { TaskRecipePicker, TaskRecipeSnapshot } from './Production/RecipeTask';
import { useProductionLinks } from './Production/links';
import { STAGE_LABELS } from '../hooks/algorithmRuns';
import { useDialogFocus } from '../hooks/useDialogFocus';
import ActiveModelsBar from './ActiveModelsBar';

interface TaskViewProps {
  userRole: RoleType;
  systemMode: SystemMode;
  username?: string;
  onOpenModelManagement?: () => void;
  onOpenTrace?: (runId?: string) => void;
  onOpenFlow?: (flowId?: string) => void;
  initialFlowId?: string | null;
  onConsumedInitialFlow?: () => void;
}

const TASK_TYPE_MAP: Record<TaskType, { label: string; icon: any; color: string; bg: string }> = {
  grasp:   { label: '抓取任务', icon: Package, color: 'var(--primary)', bg: 'var(--primary-bg)' },
  place:   { label: '抓取任务(旧堆叠)', icon: Layers,  color: 'var(--camera-local)', bg: 'var(--camera-local-bg)' },
  inspect: { label: '抓取任务(旧扫描)', icon: Target,  color: 'var(--accent)', bg: 'var(--accent-bg)' },
  teach:   { label: '抓取任务(旧循环)', icon: Clock,   color: 'var(--warning)', bg: 'var(--warning-bg)' }
};

type SceneModeType = 'simple' | 'complex';
type RunCycleMode = 'single' | 'loop';
type TaskSourceMode = 'flow' | 'planRef' | 'basic';

const STATUS_MAP: Record<TaskStatus, { label: string; color: string; bg: string }> = {
  pending:     { label: '待执行', color: 'var(--text-muted)', bg: 'var(--surface)' },
  queued:      { label: '排队中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  running:     { label: '执行中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  pausing:     { label: '暂停中', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  paused:      { label: '已暂停', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  cancelling:  { label: '取消中', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  cancelled:   { label: '已取消', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  interrupted: { label: '已中断', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  completed:   { label: '已完成', color: 'var(--success)', bg: 'var(--success-bg)' },
  failed:      { label: '已失败', color: 'var(--danger)', bg: 'var(--danger-bg)' }
};

const PRIORITY_MAP: Record<TaskPriority, { label: string; badge: string }> = {
  high:   { label: '高优先', badge: 'bg-rose-50 text-rose-600 border-rose-200' },
  normal: { label: '普通', badge: 'bg-slate-50 text-slate-600 border-slate-200' },
  low:    { label: '低优先', badge: 'bg-slate-50 text-slate-400 border-slate-200' }
};

const TASK_PRESETS: {
  id: string;
  label: string;
  name: string;
  sceneType: SceneModeType;
  runMode: RunCycleMode;
  loopCount: number;
  target: string;
  priority: TaskPriority;
  executionMode: 'sim' | 'dryRun';
  bindPlan: boolean;
  description: string;
}[] = [
  {
    id: 'simple_single',
    label: '简单场景 · 单次抓取',
    name: '简单场景单次抓取',
    sceneType: 'simple',
    runMode: 'single',
    loopCount: 1,
    target: 'Zone-A',
    priority: 'normal',
    executionMode: 'sim',
    bindPlan: false,
    description: '单目标/稀疏分散场景，执行 1 次视觉识别与抓放'
  },
  {
    id: 'complex_single',
    label: '复杂场景 · 单次抓取',
    name: '复杂混装单次抓取',
    sceneType: 'complex',
    runMode: 'single',
    loopCount: 1,
    target: 'Zone-A',
    priority: 'high',
    executionMode: 'sim',
    bindPlan: false,
    description: '无序混装/堆叠遮挡场景，单次优先选点与防碰撞抓放'
  },
  {
    id: 'complex_loop',
    label: '复杂场景 · 循环抓取',
    name: '复杂混装连续循环抓取',
    sceneType: 'complex',
    runMode: 'loop',
    loopCount: 10,
    target: 'Zone-A',
    priority: 'high',
    executionMode: 'sim',
    bindPlan: false,
    description: '无序混装料框连续循环抓取，直至达到目标次数或料框清空'
  },
  {
    id: 'plan_ref_grasp',
    label: '绑定已验证轨迹抓放',
    name: '已验证轨迹闭环抓放',
    sceneType: 'complex',
    runMode: 'single',
    loopCount: 1,
    target: 'Zone-A',
    priority: 'high',
    executionMode: 'sim',
    bindPlan: true,
    description: '绑定算子流/算法监控通过路径规划的验证轨迹执行仿真抓放'
  }
];

function latestAttemptSteps(task: any): any[] {
  const steps: any[] = task?.steps || [];
  if (steps.length === 0) return [];
  const latest = Math.max(...steps.map((s: any) => Number(s.attempt) || 1));
  return steps.filter((s: any) => (Number(s.attempt) || 1) === latest);
}

function hasUnconfirmedCommand(task: any): boolean {
  return Boolean(
    task?.unconfirmed_command_id ||
    ['ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED'].includes(task?.error_code)
  );
}

function parseTaskPayload(raw?: string): Record<string, any> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

type FilterTab = 'all' | 'pending' | 'in_progress' | 'completed' | 'abnormal';

const TaskView: React.FC<TaskViewProps> = ({
  userRole,
  systemMode,
  username = '未知',
  onOpenModelManagement,
  onOpenTrace,
  onOpenFlow,
  initialFlowId,
  onConsumedInitialFlow
}) => {
  const isAdmin = userRole === 'admin';
  const canCreate = userRole === 'admin' || userRole === 'engineer';
  const canControlTask = (task:TaskItem) => canCreate || (task.operator===username &&
    !!parseTaskPayload(task.payload).recipeSnapshot?.recipe?.spec?.allowOperator);
  const canConfirmUnknown = userRole === 'admin' || userRole === 'engineer';
  const isMaintenance = systemMode === 'MAINTENANCE';
  const { target: linked, go } = useProductionLinks();
  const linkedTaskId = linked?.tab === 'task' ? linked.taskId : undefined;

  const {
    tasks, stats, loading, currentTask,
    total, totalPages, queryParams,
    fetchTasks, fetchStats,
    createTask, startTask, deleteTask,
    batchDeleteTasks, fetchPlanCandidates, goToPage
  } = useTaskLogic(username);

  // 左侧编排表单状态（任务类型统一为抓取：默认绑定已发布算子流，按场景分为简单/复杂，按执行方式分为单次/循环）
  const [formData, setFormData] = useState({
    name: '',
    type: 'grasp' as TaskType,
    sceneType: 'complex' as SceneModeType,
    runMode: 'single' as RunCycleMode,
    loopCount: 5,
    target: 'Zone-A',
    priority: 'normal' as TaskPriority,
    description: '',
    executionMode: 'sim' as 'sim' | 'dryRun',
    targetClass: '',
    sourceMode: 'flow' as TaskSourceMode,
    flowId: '',
    planRunId: '',
    maxRetries: 1,
    timeoutSec: 180,
    autoStart: false
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [publishedFlows, setPublishedFlows] = useState<FlowDetail[]>([]);
  const [planCandidates, setPlanCandidates] = useState<PlanCandidate[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [activeClasses, setActiveClasses] = useState<string[]>([]);

  const createNameRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
  const [batchMenuOpen, setBatchMenuOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const [tab, setTab] = useState<FilterTab>('all');
  const [keywordInput, setKeywordInput] = useState('');

  // 详情弹窗
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTask, setDetailTask] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [confirmingUnknown, setConfirmingUnknown] = useState(false);
  const detailDialogRef = useDialogFocus<HTMLDivElement>(detailOpen, () => setDetailOpen(false));

  const fetchTasksRef = useRef(fetchTasks);
  fetchTasksRef.current = fetchTasks;

  const statusForTab = useCallback((t: FilterTab): string => {
    const map: Record<FilterTab, string> = {
      all: '',
      pending: 'pending',
      in_progress: 'in_progress',
      completed: 'completed',
      abnormal: 'abnormal'
    };
    return map[t];
  }, []);

  // 拉取已发布算子流、近期已验证轨迹计划 & 当前生效检测模型可检测类别
  const loadLinkedOptions = useCallback(async () => {
    setLoadingPlans(true);
    try {
      const [flowsList, plans, activeRes] = await Promise.all([
        fetchPublishedFlows().catch(() => [] as FlowDetail[]),
        fetchPlanCandidates(),
        fetch('/api/models/active-summary').then(r => r.ok ? r.json() : null).catch(() => null)
      ]);
      setPublishedFlows(flowsList);
      setPlanCandidates(plans);
      const cls = activeRes?.success && Array.isArray(activeRes?.data?.detection?.class_names)
        ? activeRes.data.detection.class_names
        : [];
      setActiveClasses(cls);
      setFormData(prev => {
        if (prev.flowId && flowsList.some(f => f.id === prev.flowId)) return prev;
        if (flowsList.length > 0) {
          return { ...prev, flowId: flowsList[0].id };
        }
        return prev;
      });
    } finally {
      setLoadingPlans(false);
    }
  }, [fetchPlanCandidates]);

  useEffect(() => {
    void loadLinkedOptions();
  }, [loadLinkedOptions]);

  // 响应从「算子流编排」点击「下发抓取任务」跳转传入的 initialFlowId
  useEffect(() => {
    if (!initialFlowId || publishedFlows.length === 0) return;
    const matched = publishedFlows.find(f => f.id === initialFlowId);
    if (matched) {
      setFormData(prev => ({
        ...prev,
        sourceMode: 'flow',
        flowId: matched.id,
        name: prev.name || `${matched.name} 抓取任务`
      }));
      setFeedback({ type: 'success', text: `已自动绑定已发布算子流「${matched.name} v${matched.version}」，请选择场景与单次/循环后下发` });
      createNameRef.current?.focus();
    }
    onConsumedInitialFlow?.();
  }, [initialFlowId, publishedFlows, onConsumedInitialFlow]);

  const selectedPublishedFlow = useMemo(
    () => publishedFlows.find(f => f.id === formData.flowId) || null,
    [publishedFlows, formData.flowId]
  );

  // 切换 Tab 立即请求（严格带当前 keywordInput）
  useEffect(() => {
    void fetchTasksRef.current({ status: statusForTab(tab), keyword: keywordInput.trim(), page: 1 });
  }, [tab, statusForTab]);

  // 搜索框防抖自动检索 + 清空立即重置（修复 problem.md 搜索残留缺陷）
  const firstSearchEffectRef = useRef(true);
  useEffect(() => {
    if (firstSearchEffectRef.current) {
      firstSearchEffectRef.current = false;
      return;
    }
    const trimmed = keywordInput.trim();
    const delay = trimmed === '' ? 0 : 280;
    const timer = window.setTimeout(() => {
      void fetchTasksRef.current({ status: statusForTab(tab), keyword: trimmed, page: 1 });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [keywordInput, tab, statusForTab]);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      fetchTasksRef.current({ status: statusForTab(tab), keyword: keywordInput.trim(), page: queryParams.page }),
      fetchStats()
    ]);
  }, [tab, statusForTab, keywordInput, queryParams.page, fetchStats]);

  // 后台自动刷新进行中任务
  useEffect(() => {
    const hasActive = !!currentTask || tasks.some(t => ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(t.status));
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void fetchTasksRef.current({ status: statusForTab(tab), keyword: keywordInput.trim(), page: queryParams.page }, true);
      void fetchStats();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tasks, currentTask, tab, statusForTab, keywordInput, queryParams.page, fetchStats]);

  const detailRequest = useRef(0);
  const fetchDetail = useCallback(async (id: number) => {
    const serial = ++detailRequest.current;
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/tasks/${id}`);
      const data = await res.json();
      if (serial === detailRequest.current && data.success) {
        setDetailTask(data.data || data.task || data);
      }
    } catch {
      /* ignore */
    } finally {
      if (serial === detailRequest.current) setDetailLoading(false);
    }
  }, []);

  const openDetail = useCallback(async (id: number) => {
    setDetailTask(null);
    setDetailOpen(true);
    await fetchDetail(id);
  }, [fetchDetail]);

  useEffect(() => {
    if (linkedTaskId) void openDetail(linkedTaskId);
  }, [linkedTaskId, openDetail]);

  // 详情弹窗活动态自动刷新
  useEffect(() => {
    if (!detailOpen || !detailTask) return;
    const active = ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(detailTask.status);
    if (!active) return;
    const timer = window.setInterval(() => void fetchDetail(detailTask.id), 1500);
    return () => window.clearInterval(timer);
  }, [detailOpen, detailTask?.id, detailTask?.status, fetchDetail]);

  const applyPreset = (preset: typeof TASK_PRESETS[number]) => {
    const nextSource: TaskSourceMode = preset.bindPlan
      ? 'planRef'
      : (publishedFlows.length > 0 ? 'flow' : 'basic');
    setFormData(prev => ({
      ...prev,
      name: preset.name,
      type: 'grasp',
      sceneType: preset.sceneType,
      runMode: preset.bindPlan ? 'single' : preset.runMode,
      loopCount: preset.loopCount,
      target: preset.target,
      priority: preset.priority,
      executionMode: preset.executionMode,
      sourceMode: nextSource,
      flowId: nextSource === 'flow' ? (prev.flowId || publishedFlows[0]?.id || '') : prev.flowId,
      planRunId: nextSource === 'planRef' ? (prev.planRunId || planCandidates[0]?.runId || '') : '',
      description: preset.description
    }));
    setFeedback(null);
    createNameRef.current?.focus();
  };

  const handleCloneTask = (task: TaskItem) => {
    const payload = parseTaskPayload(task.payload);
    if (payload.recipeSnapshot?.recipe?.id) {
      go({ tab:'recipes', id:payload.recipeSnapshot.recipe.id, partId:payload.recipeSnapshot.part?.id });
      return;
    }
    const clonedSource: TaskSourceMode = task.plan_run_id
      ? 'planRef'
      : (payload.flowId ? 'flow' : 'basic');
    setFormData({
      name: `${task.name} (复用)`,
      type: 'grasp',
      sceneType: payload.sceneType === 'simple' ? 'simple' : 'complex',
      runMode: payload.runMode === 'loop' ? 'loop' : 'single',
      loopCount: Number(payload.loopCount) > 0 ? Number(payload.loopCount) : 5,
      target: task.target || 'Zone-A',
      priority: task.priority || 'normal',
      description: task.description || '',
      executionMode: payload.dryRun ? 'dryRun' : 'sim',
      targetClass: payload.targetClass || '',
      sourceMode: clonedSource,
      flowId: payload.flowId || publishedFlows[0]?.id || '',
      planRunId: task.plan_run_id || '',
      maxRetries: Number.isFinite(Number(task.max_retries)) ? Number(task.max_retries) : 1,
      timeoutSec: Number.isFinite(Number(task.timeout_sec)) ? Number(task.timeout_sec) : 180,
      autoStart: false
    });
    setFeedback({ type: 'success', text: `已将任务「${task.name}」配置克隆到左侧编排表单` });
    createNameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    createNameRef.current?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || submitting) return;
    setFeedback(null);

    if (formData.sourceMode === 'flow' && !formData.flowId) {
      setFeedback({ type: 'error', text: '请选择一条已发布算子流（或前往算子流编排发布后再下发，也可切换为基础仿真演练）' });
      return;
    }
    if (formData.sourceMode === 'planRef' && !formData.planRunId) {
      setFeedback({ type: 'error', text: '已选择轨迹快照模式，请先选择一条通过路径规划的验证运行记录' });
      return;
    }

    setSubmitting(true);
    try {
      const effectiveRunMode: RunCycleMode = formData.sourceMode === 'planRef' ? 'single' : formData.runMode;
      const payload: Record<string, unknown> = {
        executionMode: 'sim',
        dryRun: formData.sourceMode === 'basic' && formData.executionMode === 'dryRun',
        sceneType: formData.sceneType,
        runMode: effectiveRunMode,
        ...(effectiveRunMode === 'loop' ? { loopCount: Math.max(0, Math.min(999, Number(formData.loopCount) || 0)) } : {}),
        ...(formData.targetClass ? { targetClass: formData.targetClass } : {}),
        ...(formData.sourceMode === 'flow' && formData.flowId ? { flowId: formData.flowId } : {}),
        ...(formData.sourceMode === 'planRef' && formData.planRunId ? { planRef: { runId: formData.planRunId } } : {})
      };

      const res = await createTask({
        name: formData.name.trim() || `抓取任务_${new Date().toLocaleTimeString('zh-CN', { hour12: false }).replace(/:/g, '')}`,
        type: 'grasp',
        target: formData.target,
        priority: formData.priority,
        description: formData.description.trim(),
        payload,
        max_retries: formData.maxRetries,
        timeout_sec: formData.timeoutSec,
        autoStart: formData.autoStart
      });

      if (res.success) {
        setFeedback({
          type: 'success',
          text: formData.autoStart
            ? `任务 #${res.id} 已创建并加入执行队列`
            : `任务 #${res.id} 创建成功`
        });
        setFormData(prev => ({ ...prev, name: '', description: '' }));
        setTab(formData.autoStart ? 'in_progress' : 'pending');
      } else {
        setFeedback({ type: 'error', text: res.error || '创建任务失败' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStart = async (id: number) => {
    setFeedback(null);
    const error = await startTask(id, username);
    if (error) {
      setFeedback({ type: 'error', text: error });
    }
    await refreshAll();
    if (detailOpen && detailTask?.id === id) await fetchDetail(id);
  };

  const handleTaskAction = async (action: 'pause' | 'resume' | 'cancel' | 'retry', id: number) => {
    setFeedback(null);
    try {
      const res = await fetch(`/api/tasks/${id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.error || data.message || '操作失败' });
        return;
      }
      await refreshAll();
      if (detailOpen && detailTask?.id === id) await fetchDetail(id);
    } catch {
      setFeedback({ type: 'error', text: '操作请求失败，请检查网络连接' });
    }
  };

  const handleConfirmUnknown = async (id: number, decision: 'succeeded' | 'failed') => {
    if (!canConfirmUnknown || confirmingUnknown) return;
    const prompt = decision === 'succeeded'
      ? '确认现场设备已执行该动作？确认后将解除队列冻结，但本任务禁止重试以免重复动作。'
      : '确认现场设备未执行该动作？确认后将解除队列冻结，经人工检查后可重新下发。';
    if (!window.confirm(prompt)) return;
    setConfirmingUnknown(true);
    try {
      const res = await fetch(`/api/tasks/${id}/confirm-unknown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ decision })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setFeedback({ type: 'error', text: data.error || data.message || `确认失败（HTTP ${res.status}）` });
        return;
      }
      setFeedback({ type: 'success', text: '已人工核查并解除运动队列冻结' });
      await refreshAll();
      await fetchDetail(id);
    } catch {
      setFeedback({ type: 'error', text: '确认请求失败，请检查网络连接' });
    } finally {
      setConfirmingUnknown(false);
    }
  };

  const handleDelete = async (id: number) => {
    await deleteTask(id, username);
    setDeleteConfirm(null);
  };

  const handleBatchCleanup = async (statuses: string[], label: string) => {
    if (!isAdmin || batchBusy) return;
    setBatchBusy(true);
    setFeedback(null);
    const res = await batchDeleteTasks(statuses);
    setBatchBusy(false);
    setBatchMenuOpen(false);
    if (res.success) {
      setFeedback({ type: 'success', text: res.message || `${label}完成（清理 ${res.deletedCount} 条）` });
    } else {
      setFeedback({ type: 'error', text: res.error || `${label}失败` });
    }
  };

  const exportTasks = (format: 'json' | 'csv') => {
    const dataToExport = tasks.map(task => {
      const payload = parseTaskPayload(task.payload);
      return {
        ID: task.id,
        名称: task.name,
        类型: task.type,
        目标区域: task.target,
        目标类别: payload.targetClass || '',
        计划运行ID: task.plan_run_id || '',
        状态: task.status,
        优先级: task.priority || 'normal',
        描述: task.description || '',
        创建时间: task.created_at
      };
    });

    let content: string;
    let filename: string;
    let mimeType: string;

    if (format === 'json') {
      content = JSON.stringify(dataToExport, null, 2);
      filename = `task_records_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = ['ID,名称,类型,目标区域,目标类别,计划运行ID,状态,优先级,描述,创建时间'];
      const rows = dataToExport.map(row =>
        `${row.ID},"${row.名称}","${row.类型}","${row.目标区域}","${row.目标类别}","${row.计划运行ID}","${row.状态}","${row.优先级}","${(row.描述 || '').replace(/"/g, '""')}","${row.创建时间}"`
      );
      content = [headers.join('\n'), ...rows].join('\n');
      filename = `task_records_${Date.now()}.csv`;
      mimeType = 'text/csv';
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const unconfirmedTask = useMemo(
    () => tasks.find(t => hasUnconfirmedCommand(t)) || null,
    [tasks]
  );

  const statCards: { label: string; value: number; icon: any; color: string; targetTab: FilterTab }[] = [
    { label: '总任务', value: stats.total || 0, icon: BarChart2, color: 'var(--text)', targetTab: 'all' },
    { label: '待执行', value: stats.pending || 0, icon: Clock, color: 'var(--text-muted)', targetTab: 'pending' },
    { label: '进行中', value: stats.running || 0, icon: Activity, color: 'var(--primary)', targetTab: 'in_progress' },
    { label: '已完成', value: stats.completed || 0, icon: CheckCircle2, color: 'var(--success)', targetTab: 'completed' },
    { label: '异常与失败', value: stats.abnormal ?? stats.failed ?? 0, icon: XCircle, color: 'var(--danger)', targetTab: 'abnormal' }
  ];

  const getTypeInfo = (type: TaskType) => TASK_TYPE_MAP[type] || TASK_TYPE_MAP.grasp;
  const getStatusInfo = (status: TaskStatus) => STATUS_MAP[status] || STATUS_MAP.pending;

  return (
    <div className="ds-page space-y-4 min-w-0">
      {/* 顶部统计卡片（可点击联动筛选） */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {statCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => setTab(card.targetTab)}
            className={`glass-surface ds-card-hover rounded-[18px] p-3.5 text-left transition-all border ${
              tab === card.targetTab ? 'border-indigo-300 ring-2 ring-indigo-100' : 'border-transparent'
            }`}
          >
            <div className="flex items-center gap-2 mb-1">
              <card.icon size={13} style={{ color: card.color }} />
              <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{card.label}</span>
            </div>
            <p className="text-2xl font-black" style={{ color: card.color }}>{card.value}</p>
          </button>
        ))}
      </div>

      {/* 当前生效视觉模型摘要（P2 联动） */}
      <ActiveModelsBar onOpenModelManagement={onOpenModelManagement} />

      {/* 未确认运动命令全局安全门控横幅 */}
      {(Number(stats.unconfirmed || 0) > 0 || unconfirmedTask) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert size={16} className="text-amber-600 shrink-0" />
            <span className="font-bold">
              检测到 {Math.max(Number(stats.unconfirmed || 0), unconfirmedTask ? 1 : 0)} 条未确认运动命令任务，后端运动队列已安全冻结，需现场核查后解冻。
            </span>
          </div>
          {unconfirmedTask ? (
            <button
              type="button"
              onClick={() => void openDetail(unconfirmedTask.id)}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
            >
              立即核查 #{unconfirmedTask.id}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTab('abnormal')}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
            >
              查看异常任务
            </button>
          )}
        </div>
      )}

      {/* 全局操作反馈条 */}
      {feedback && (
        <div
          className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-2 text-xs ${
            feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 break-words">
            {feedback.type === 'error' ? <AlertCircle size={14} className="shrink-0" /> : <CheckCircle2 size={14} className="shrink-0" />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="p-0.5 rounded hover:bg-black/5 shrink-0" aria-label="关闭提示">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 主体两栏：左编排工作台 / 右队列与监控 */}
      <div className="grid grid-cols-1 xl:grid-cols-[360px_minmax(0,1fr)] gap-4 items-start min-w-0">
        {/* 左侧：任务编排与下发工作台 */}
        <div className="ds-card min-w-0 overflow-hidden">
          {!canCreate ? (
            <div className="p-4">{isMaintenance ? '维护模式下暂停创建仿真任务' :
              <TaskRecipePicker delegated onOpenRecipes={()=>go({tab:'recipes'})} onCreated={id=>{
                setTab('all'); setKeywordInput(''); void refreshAll(); void openDetail(id);
              }}/>}</div>
          ) : (
            <>
            {isAdmin && !isMaintenance && <div className="border-b border-[var(--border)] p-4">
              <TaskRecipePicker onOpenRecipes={() => go({tab:'recipes'})} onCreated={id => {
                setTab('all'); setKeywordInput('');
                void fetchTasksRef.current({status:'',keyword:'',page:1});
                void fetchStats(); void openDetail(id);
              }}/>
            </div>}
            <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                  <PlusCircle size={15} style={{ color: 'var(--primary)' }} />
                  任务编排与下发
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  仿真安全隔离
                </span>
              </div>

              {/* 快捷任务预设 */}
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                  <Sparkles size={11} className="text-indigo-500" /> 快捷预设模板
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {TASK_PRESETS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className="px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700 text-[11px] font-semibold text-slate-600 text-left truncate transition-colors"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 任务名称 */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">任务名称</label>
                <input
                  ref={createNameRef}
                  type="text"
                  required
                  placeholder="例如：仿真抓取 mushroom 工件..."
                  aria-label="任务名称"
                  className="ds-input w-full px-3 py-2 text-xs"
                  value={formData.name}
                  onChange={e => setFormData(prev => ({ ...prev, name: e.target.value }))}
                />
              </div>

              {/* 抓取场景划分 + 执行方式（统一为抓取任务） */}
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">抓取场景</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, sceneType: 'simple' }))}
                      className={`px-2.5 py-2 rounded-xl border text-left transition-all ${
                        formData.sceneType === 'simple'
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">简单场景</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">单目标 / 分散无遮挡</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, sceneType: 'complex' }))}
                      className={`px-2.5 py-2 rounded-xl border text-left transition-all ${
                        formData.sceneType === 'complex'
                          ? 'bg-violet-50 border-violet-400 text-violet-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">复杂场景</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">无序混装 / 堆叠遮挡</div>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">执行方式</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, runMode: 'single' }))}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                        formData.runMode === 'single'
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      单次执行
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, runMode: 'loop' }))}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                        formData.runMode === 'loop'
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      循环执行
                    </button>
                  </div>
                  {formData.runMode === 'loop' && (
                    <div className="mt-1.5 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-50/50 border border-indigo-200/70 text-[11px]">
                      <span className="font-semibold text-indigo-900">循环次数（0 = 持续至无目标/手动停止）</span>
                      <input
                        type="number"
                        min={0}
                        max={999}
                        value={formData.loopCount}
                        onChange={e => setFormData(prev => ({ ...prev, loopCount: Math.max(0, Math.min(999, Number(e.target.value) || 0)) }))}
                        className="w-16 px-2 py-0.5 text-xs font-bold text-center bg-white border border-indigo-200 rounded-md"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* 执行工艺来源（3 选 1：绑定已发布算子流 / 轨迹快照 planRef / 基础仿真演练） */}
              <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/30 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-indigo-900">执行工艺来源</span>
                  <button
                    type="button"
                    onClick={() => void loadLinkedOptions()}
                    className="text-[10px] text-indigo-600 hover:underline inline-flex items-center gap-0.5"
                  >
                    <RefreshCw size={10} className={loadingPlans ? 'animate-spin' : ''} /> 刷新
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1">
                  {([
                    { key: 'flow', label: '已发布算子流' },
                    { key: 'planRef', label: '轨迹快照' },
                    { key: 'basic', label: '基础演练' }
                  ] as const).map(opt => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setFormData(prev => ({
                        ...prev,
                        sourceMode: opt.key,
                        runMode: opt.key === 'planRef' ? 'single' : prev.runMode,
                        flowId: opt.key === 'flow' ? (prev.flowId || publishedFlows[0]?.id || '') : prev.flowId,
                        planRunId: opt.key === 'planRef' ? (prev.planRunId || planCandidates[0]?.runId || '') : prev.planRunId
                      }))}
                      className={`px-1.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap ${
                        formData.sourceMode === opt.key
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {formData.sourceMode === 'flow' && (
                  <div className="space-y-1.5">
                    {publishedFlows.length === 0 ? (
                      <div className="rounded-lg bg-white border border-amber-200 px-2.5 py-2 text-[11px] text-amber-800 space-y-1.5">
                        <p>暂无已发布的算子流，请先在「算子流编排」编译并发布。</p>
                        {onOpenFlow && (
                          <button
                            type="button"
                            onClick={() => onOpenFlow()}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-600 text-white font-bold text-[10px] hover:bg-indigo-700"
                          >
                            前往算子流编排发布 <ExternalLink size={10} />
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        <select
                          aria-label="绑定已发布算子流"
                          value={formData.flowId}
                          onChange={e => setFormData(prev => ({ ...prev, flowId: e.target.value }))}
                          className="w-full px-2.5 py-1.5 text-xs font-semibold bg-white border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-400"
                        >
                          {publishedFlows.map(f => (
                            <option key={f.id} value={f.id}>
                              {f.name} (v{f.version})
                            </option>
                          ))}
                        </select>
                        {selectedPublishedFlow && (
                          <div className="rounded-lg bg-white/90 border border-indigo-100 px-2.5 py-1.5 text-[10px] text-slate-600 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span>
                                算子链：
                                <strong className="text-indigo-700">
                                  {(selectedPublishedFlow.recipe?.steps || []).map(s => STAGE_LABELS[s.stage] || s.stage).join(' → ') || '已编译'}
                                </strong>
                              </span>
                              {onOpenFlow && (
                                <button
                                  type="button"
                                  onClick={() => onOpenFlow(selectedPublishedFlow.id)}
                                  className="text-indigo-600 hover:underline font-bold inline-flex items-center gap-0.5"
                                >
                                  编辑 <ExternalLink size={9} />
                                </button>
                              )}
                            </div>
                            {selectedPublishedFlow.recipe?.runOptions?.model && (
                              <div>
                                检测模型：<span className="font-mono font-bold text-slate-700">{String(selectedPublishedFlow.recipe.runOptions.model).replace(/XNet/gi, 'OARS-net')}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {formData.sourceMode === 'planRef' && (
                  <div className="space-y-1">
                    <span className="text-[10px] text-slate-500">精确复现某次已通过路径规划的验证轨迹（自动锁定单次 · 仿真）</span>
                    <select
                      value={formData.planRunId}
                      onChange={e => setFormData(prev => ({ ...prev, planRunId: e.target.value }))}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-400"
                    >
                      <option value="">
                        {planCandidates.length > 0 ? '请选择一条已验证运行记录...' : '暂无通过路径规划的验证记录'}
                      </option>
                      {planCandidates.map(c => (
                        <option key={c.runId} value={c.runId}>
                          {c.runId.slice(0, 12)}… · {c.model} ({c.summary.slice(0, 18)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {formData.sourceMode === 'basic' && (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 font-semibold">执行模式：</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, executionMode: 'sim' }))}
                        className={`px-2 py-0.5 rounded-md font-bold border ${
                          formData.executionMode === 'sim'
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                            : 'bg-white border-slate-200 text-slate-500'
                        }`}
                      >
                        仿真 (sim)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, executionMode: 'dryRun' }))}
                        className={`px-2 py-0.5 rounded-md font-bold border ${
                          formData.executionMode === 'dryRun'
                            ? 'bg-amber-50 border-amber-300 text-amber-700'
                            : 'bg-white border-slate-200 text-slate-500'
                        }`}
                      >
                        演练 (dryRun)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 联动当前生效检测模型的可检测目标类别 */}
              {activeClasses.length > 0 && (
                <div className="space-y-1">
                  <span className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                    <Tag size={11} className="text-indigo-500" />
                    目标工件类别（联动生效检测模型）
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, targetClass: '' }))}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                        !formData.targetClass
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      不限类别
                    </button>
                    {activeClasses.slice(0, 8).map(cls => (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, targetClass: prev.targetClass === cls ? '' : cls }))}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                          formData.targetClass === cls
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-indigo-50/60 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                        }`}
                      >
                        {cls}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 工位区域 + 优先级 */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">目标工位</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-300"
                    value={formData.target}
                    onChange={e => setFormData(prev => ({ ...prev, target: e.target.value }))}
                  >
                    <option value="Zone-A">料框区 Zone-A</option>
                    <option value="Zone-B">分拣区 Zone-B</option>
                    <option value="Zone-C">缓存区 Zone-C</option>
                    <option value="Loading">上料输送线</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">调度优先级</label>
                  <select
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-300"
                    value={formData.priority}
                    onChange={e => setFormData(prev => ({ ...prev, priority: e.target.value as TaskPriority }))}
                  >
                    <option value="high">高优先级</option>
                    <option value="normal">普通优先级</option>
                    <option value="low">低优先级</option>
                  </select>
                </div>
              </div>

              {/* 可折叠高级参数 */}
              <div className="border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced(v => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-indigo-600"
                >
                  <span className="inline-flex items-center gap-1">
                    <SlidersHorizontal size={11} /> 高级参数（备注 / 重试 / 超时）
                  </span>
                  {showAdvanced ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>

                {showAdvanced && (
                  <div className="mt-2.5 space-y-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">任务描述 / 备注</label>
                      <textarea
                        rows={2}
                        value={formData.description}
                        onChange={e => setFormData(prev => ({ ...prev, description: e.target.value }))}
                        placeholder="记录本次任务的工艺要求或测试目的..."
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-300"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">最大重试 (0–5)</label>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          value={formData.maxRetries}
                          onChange={e => setFormData(prev => ({ ...prev, maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0)) }))}
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">超时时间 (秒)</label>
                        <input
                          type="number"
                          min={30}
                          max={600}
                          step={30}
                          value={formData.timeoutSec}
                          onChange={e => setFormData(prev => ({ ...prev, timeoutSec: Math.max(30, Math.min(600, Number(e.target.value) || 180)) }))}
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 创建并立即入队 + 提交按钮 */}
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formData.autoStart}
                    onChange={e => setFormData(prev => ({ ...prev, autoStart: e.target.checked }))}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>创建后立即入队执行</span>
                </label>

                <button
                  type="submit"
                  disabled={submitting || isMaintenance}
                  className="w-full py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ background: 'var(--primary)', color: 'white' }}
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <PlusCircle size={14} />}
                  {submitting ? '提交中...' : (formData.autoStart ? '创建并立即入队' : '创建待执行任务')}
                </button>
                {isMaintenance && (
                  <p className="text-[11px] text-amber-600 text-center">当前处于维护模式，请切换回生产模式后下发任务。</p>
                )}
              </div>
            </form>
            </>
          )}
        </div>

        {/* 右侧：活动任务 + 任务队列与历史 */}
        <div className="space-y-3.5 min-w-0">
          {/* 正在运行的活动任务 */}
          <AnimatePresence>
            {currentTask && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="bg-gradient-to-br from-indigo-900 to-violet-900 rounded-2xl p-4 sm:p-5 text-white relative overflow-hidden shadow-lg shadow-indigo-600/20"
              >
                <div className="absolute top-0 right-0 p-8 text-white/5 pointer-events-none">
                  <Zap size={140} strokeWidth={1} />
                </div>
                <div className="relative z-elevated space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-200">活动执行中</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/15 font-semibold">
                          {getTypeInfo(currentTask.type).label} · {currentTask.target}
                        </span>
                      </div>
                      <h3 className="text-lg font-black tracking-tight truncate">{currentTask.name}</h3>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {canControlTask(currentTask) && <><button
                        type="button"
                        onClick={() => void handleTaskAction('pause', currentTask.id)}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/90 hover:bg-amber-500 text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <PauseCircle size={12} /> 暂停
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTaskAction('cancel', currentTask.id)}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/90 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <XCircle size={12} /> 取消
                      </button></>}
                      <button
                        type="button"
                        onClick={() => void openDetail(currentTask.id)}
                        className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
                      >
                        详情
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-indigo-200">
                      <span>步骤进度：{currentTask.current_step || 0}</span>
                      <span className="font-mono font-bold">{currentTask.progress || 0}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(0, Number(currentTask.progress) || 0))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 任务队列与历史卡片 */}
          <div className="ds-card overflow-hidden">
            {/* 头部工具栏：标题 + 搜索 + 刷新 + 批量清理 + 导出 */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm font-bold text-slate-800">任务队列与历史</h3>
                <span className="text-xs text-slate-400">共 {total} 条</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* 实时防抖搜索 */}
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="搜索名称/区域/计划ID..."
                    value={keywordInput}
                    onChange={e => setKeywordInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        void fetchTasksRef.current({ status: statusForTab(tab), keyword: keywordInput.trim(), page: 1 });
                      }
                    }}
                    className="py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 w-44 sm:w-48"
                    style={{ paddingLeft: '1.9rem', paddingRight: '1.7rem' }}
                  />
                  {keywordInput && (
                    <button
                      type="button"
                      onClick={() => setKeywordInput('')}
                      aria-label="清空任务搜索"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void refreshAll()}
                  title="刷新任务列表"
                  className="p-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-100"
                >
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                </button>

                {/* 管理员批量清理 */}
                {isAdmin && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setBatchMenuOpen(v => !v)}
                      disabled={batchBusy}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200"
                    >
                      <Trash2 size={12} />
                      批量清理
                    </button>
                    {batchMenuOpen && (
                      <div className="absolute right-0 mt-1.5 w-48 rounded-xl bg-white border border-slate-200 shadow-xl p-1.5 z-30 space-y-1">
                        <button
                          type="button"
                          disabled={batchBusy}
                          onClick={() => void handleBatchCleanup(['failed', 'cancelled'], '清理失败与取消任务')}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          清理失败与已取消任务
                        </button>
                        <button
                          type="button"
                          disabled={batchBusy}
                          onClick={() => void handleBatchCleanup(['completed'], '清理已完成任务')}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          清理全部已完成任务
                        </button>
                        <p className="px-2.5 py-1 text-[10px] text-slate-400 border-t border-slate-100">
                          运行中与未确认命令任务受保护不会被删除
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1 border-l border-slate-200 pl-1.5">
                  <button
                    type="button"
                    onClick={() => exportTasks('csv')}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                    title="导出 CSV"
                  >
                    <Download size={11} />CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportTasks('json')}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg"
                    title="导出 JSON"
                  >
                    <Download size={11} />JSON
                  </button>
                </div>
              </div>
            </div>

            {/* 5 状态筛选 Tab（补齐「异常与失败」） */}
            <div className="px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-slate-50/40">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { key: 'all', label: '全部', count: stats.total || 0 },
                  { key: 'pending', label: '待执行', count: stats.pending || 0 },
                  { key: 'in_progress', label: '进行中', count: stats.running || 0 },
                  { key: 'completed', label: '已完成', count: stats.completed || 0 },
                  { key: 'abnormal', label: '异常与失败', count: stats.abnormal ?? stats.failed ?? 0 }
                ] as const).map(item => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    aria-pressed={tab === item.key}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                      tab === item.key
                        ? (item.key === 'abnormal'
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-indigo-600 text-white border-indigo-600')
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      tab === item.key ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                    }`}>
                      {item.count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* 任务列表 */}
            <div className="divide-y divide-slate-100">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-14 gap-2.5">
                  <Loader2 size={24} className="animate-spin text-indigo-600" />
                  <span className="text-xs text-slate-400">正在加载任务队列...</span>
                </div>
              ) : tasks.length === 0 ? (
                <div className="py-14 text-center px-4">
                  <div className="w-12 h-12 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-3">
                    <Package size={24} className="text-slate-300" />
                  </div>
                  <p className="text-slate-600 font-bold text-sm">暂无符合条件的任务</p>
                  <p className="text-slate-400 text-xs mt-1">
                    {keywordInput.trim()
                      ? `未找到匹配「${keywordInput.trim()}」的任务`
                      : '可在左侧使用快捷预设或自定义参数创建任务'}
                  </p>
                </div>
              ) : (
                tasks.map(task => {
                  const typeInfo = getTypeInfo(task.type);
                  const statusInfo = getStatusInfo(task.status);
                  const TypeIcon = typeInfo.icon;
                  const payload = parseTaskPayload(task.payload);
                  const isPending = task.status === 'pending';
                  const isRunningLike = ['queued', 'running', 'pausing', 'cancelling'].includes(task.status);
                  const isPaused = task.status === 'paused';
                  const isRetryable = ['failed', 'cancelled'].includes(task.status);
                  const isResumable = task.status === 'interrupted';
                  const unconfirmed = hasUnconfirmedCommand(task);

                  return (
                    <div key={task.id} className="px-4 sm:px-5 py-3.5 hover:bg-slate-50/70 transition-colors">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                            style={{ backgroundColor: typeInfo.bg }}
                          >
                            <TypeIcon size={18} style={{ color: typeInfo.color }} />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void openDetail(task.id)}
                                className="text-sm font-bold text-slate-800 hover:text-indigo-600 text-left truncate max-w-[260px]"
                                title={task.name}
                              >
                                #{task.id} {task.name}
                              </button>

                              <span
                                className="text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0"
                                style={{ color: statusInfo.color, backgroundColor: statusInfo.bg }}
                              >
                                {statusInfo.label}
                              </span>

                              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${PRIORITY_MAP[task.priority]?.badge || PRIORITY_MAP.normal.badge}`}>
                                {PRIORITY_MAP[task.priority]?.label || '普通'}
                              </span>

                              {payload.sceneType && (
                                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                                  payload.sceneType === 'complex'
                                    ? 'bg-violet-50 text-violet-700 border-violet-200'
                                    : 'bg-sky-50 text-sky-700 border-sky-200'
                                }`}>
                                  {payload.sceneType === 'complex' ? '复杂场景' : '简单场景'}
                                </span>
                              )}

                              {payload.runMode && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                                  {payload.runMode === 'loop'
                                    ? (Number(payload.loopCount) > 0
                                      ? `循环 ${payload.completedCycles || 0}/${payload.loopCount} 轮`
                                      : `持续循环 (${payload.completedCycles || 0} 轮)`)
                                    : '单次'}
                                </span>
                              )}

                              {payload.flowName ? (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 inline-flex items-center gap-0.5 shrink-0">
                                  <GitBranch size={10} /> 算子流：{payload.flowName}{payload.flowVersion ? ` v${payload.flowVersion}` : ''}
                                </span>
                              ) : task.plan_run_id ? (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 inline-flex items-center gap-0.5 shrink-0">
                                  <GitBranch size={10} /> 轨迹计划
                                </span>
                              ) : payload.dryRun ? (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                                  演练
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                                  仿真
                                </span>
                              )}

                              {payload.targetClass && (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-0.5 shrink-0">
                                  <Tag size={9} /> {payload.targetClass}
                                </span>
                              )}

                              {unconfirmed && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 shrink-0">
                                  待核查解冻
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                              <span>{typeInfo.label} · {task.target}</span>
                              <span>·</span>
                              <span>{task.created_at}</span>
                              {task.operator && <><span>·</span><span>{task.operator}</span></>}
                              {(task.max_retries ?? 0) > 0 && (
                                <><span>·</span><span>重试 {task.attempts || 0}/{task.max_retries}</span></>
                              )}
                            </div>

                            {task.description && (
                              <p className="text-[11px] text-slate-500 truncate" title={task.description}>
                                {task.description}
                              </p>
                            )}

                            {(isRunningLike || isPaused) && (
                              <div className="flex items-center gap-2 pt-0.5 max-w-sm">
                                <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-indigo-600 transition-all duration-300"
                                    style={{ width: `${Math.min(100, Math.max(0, Number(task.progress) || 0))}%` }}
                                  />
                                </div>
                                <span className="text-[10px] font-mono font-bold text-indigo-600">{task.progress || 0}%</span>
                              </div>
                            )}

                            {task.error_msg && (
                              <p className="text-[11px] text-rose-600 truncate" title={task.error_msg}>
                                {task.error_code ? `[${task.error_code}] ` : ''}{task.error_msg}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* 操作按钮区 */}
                        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                          {isPending && canControlTask(task) && (
                            <button
                              type="button"
                              onClick={() => void handleStart(task.id)}
                              className="ds-btn ds-btn-primary ds-btn-xs"
                            >
                              <PlayCircle size={12} /> 启动
                            </button>
                          )}
                          {isRunningLike && canControlTask(task) && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleTaskAction('pause', task.id)}
                                className="ds-btn ds-btn-secondary ds-btn-xs"
                              >
                                <PauseCircle size={12} /> 暂停
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleTaskAction('cancel', task.id)}
                                className="ds-btn ds-btn-xs text-rose-600 border border-rose-200 bg-white hover:bg-rose-50"
                              >
                                <XCircle size={12} /> 取消
                              </button>
                            </>
                          )}
                          {(isPaused || isResumable) && canControlTask(task) && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction('resume', task.id)}
                              className="ds-btn ds-btn-primary ds-btn-xs"
                            >
                              <PlayCircle size={12} /> {isResumable ? '恢复' : '继续'}
                            </button>
                          )}
                          {isRetryable && canCreate && !unconfirmed && (
                            <button
                              type="button"
                              onClick={() => void handleTaskAction('retry', task.id)}
                              className="ds-btn ds-btn-secondary ds-btn-xs"
                            >
                              <RotateCcw size={12} /> 重试
                            </button>
                          )}
                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => handleCloneTask(task)}
                              title="克隆此任务参数到左侧表单"
                              className="ds-btn ds-btn-secondary ds-btn-xs"
                            >
                              <Copy size={12} /> 复用
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void openDetail(task.id)}
                            className="ds-btn ds-btn-secondary ds-btn-xs"
                          >
                            详情
                          </button>

                          {isAdmin && (
                            deleteConfirm === task.id ? (
                              <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(task.id)}
                                  className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold"
                                >
                                  确认删
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteConfirm(null)}
                                  className="px-1 text-slate-600 font-semibold"
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDeleteConfirm(task.id)}
                                title="删除任务"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 size={13} />
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* 分页 */}
            {totalPages > 1 && (
              <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>第 {queryParams.page} / {totalPages} 页</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={queryParams.page <= 1}
                    onClick={() => goToPage(queryParams.page - 1)}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    disabled={queryParams.page >= totalPages}
                    onClick={() => goToPage(queryParams.page + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 任务详情弹窗（Portal + Esc 关闭 + 焦点返回，守护 FIX-013） */}
      {detailOpen && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) setDetailOpen(false); }}
        >
          <div
            ref={detailDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-detail-modal-title"
            className="w-full max-w-2xl max-h-[86vh] rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
          >
            {detailTask ? (
              <>
                <div className="shrink-0 px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/70">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 id="task-detail-modal-title" className="text-base font-black text-slate-800 truncate">
                        #{detailTask.id} {detailTask.name}
                      </h3>
                      <span
                        className="text-xs font-bold px-2 py-0.5 rounded-full"
                        style={{
                          color: getStatusInfo(detailTask.status).color,
                          backgroundColor: getStatusInfo(detailTask.status).bg
                        }}
                      >
                        {getStatusInfo(detailTask.status).label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {getTypeInfo(detailTask.type).label} · 工位 {detailTask.target} · 创建人 {detailTask.operator || '未知'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailOpen(false)}
                    className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500"
                    aria-label="关闭任务详情"
                  >
                    <X size={17} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="ds-kpi">
                      <p className="ds-kpi-label">进度</p>
                      <p className="ds-kpi-value">{detailTask.progress ?? 0}%</p>
                    </div>
                    <div className="ds-kpi">
                      <p className="ds-kpi-label">尝试 / 重试</p>
                      <p className="ds-kpi-value">{detailTask.attempts ?? 0}/{detailTask.max_retries ?? 0}</p>
                    </div>
                    <div className="ds-kpi">
                      <p className="ds-kpi-label">超时上限</p>
                      <p className="ds-kpi-value text-base">{detailTask.timeout_sec ?? 180}s</p>
                    </div>
                    <div className="ds-kpi">
                      <p className="ds-kpi-label">错误码</p>
                      <p className="ds-kpi-value text-sm">{detailTask.error_code || '—'}</p>
                    </div>
                  </div>

                  {/* 绑定算子流 / 轨迹计划与配置摘要 */}
                  {(() => {
                    const p = parseTaskPayload(detailTask.payload);
                    if (!detailTask.plan_run_id && !p.flowId && !p.targetClass && !p.sceneType && !p.runMode && !detailTask.description) return null;
                    return (
                      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 space-y-1.5 text-xs">
                        {(p.sceneType || p.runMode) && (
                          <p className="text-slate-600">
                            抓取配置：
                            <strong className="text-slate-800">
                              {p.sceneType === 'complex' ? '复杂场景（无序混装）' : p.sceneType === 'simple' ? '简单场景' : '标准抓取'}
                            </strong>
                            {' · '}
                            <strong className="text-slate-800">
                              {p.runMode === 'loop'
                                ? (Number(p.loopCount) > 0
                                  ? `循环执行（已完成 ${p.completedCycles || 0} / ${p.loopCount} 轮）`
                                  : `持续循环（已完成 ${p.completedCycles || 0} 轮）`)
                                : '单次执行'}
                            </strong>
                          </p>
                        )}
                        {p.flowId && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-indigo-800 font-bold inline-flex items-center gap-1">
                              <GitBranch size={13} />
                              绑定算子流：{p.flowName || p.flowId}{p.flowVersion ? ` v${p.flowVersion}` : ''}
                              {p.flowModel ? ` · 模型 ${String(p.flowModel).replace(/XNet/gi, 'OARS-net')}` : ''}
                            </span>
                            {onOpenFlow && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDetailOpen(false);
                                  onOpenFlow(p.flowId);
                                }}
                                className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-bold"
                              >
                                编辑算子流 <ExternalLink size={11} />
                              </button>
                            )}
                          </div>
                        )}
                        {detailTask.plan_run_id && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-indigo-800 font-bold inline-flex items-center gap-1">
                              <GitBranch size={13} /> 绑定已验证轨迹：{detailTask.plan_run_id}
                            </span>
                            {onOpenTrace && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDetailOpen(false);
                                  onOpenTrace(detailTask.plan_run_id);
                                }}
                                className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-bold"
                              >
                                查看溯源记录 <ExternalLink size={11} />
                              </button>
                            )}
                          </div>
                        )}
                        {p.targetClass && (
                          <p className="text-slate-600">目标工件类别：<strong className="text-slate-800">{p.targetClass}</strong></p>
                        )}
                        {detailTask.description && (
                          <p className="text-slate-600">任务备注：{detailTask.description}</p>
                        )}
                      </div>
                    );
                  })()}

                  <TaskRecipeSnapshot payload={detailTask.payload} />
                  {(() => {
                    const config = parseTaskPayload(detailTask.config_snapshot);
                    const cycles = detailTask.cycles ?? [];
                    if (!config.schema && !cycles.length) return null;
                    return <details className="rounded-xl border border-slate-200 p-3 text-xs break-words">
                      <summary className="cursor-pointer font-bold">配置快照与执行轮次 · 已完成 {cycles.filter((c:any)=>c.status==='completed').length} 轮</summary>
                      {config.schema && <div className="mt-2 space-y-1">
                        <p>目标区 {config.target} · 超时 {config.timeoutSec} 秒 · 重试上限 {config.maxRetries}</p>
                        {config.workpieceId && <p>工件 {config.workpieceId}</p>}
                        {config.flow && <p>算子流 {config.flow.name} v{config.flow.version}</p>}
                        {config.models?.detection && <p>创建时检测模型 #{config.models.detection.id} {config.models.detection.name}</p>}
                        {config.models?.segment && <p>创建时分割模型 #{config.models.segment.id} {config.models.segment.name}</p>}
                      </div>}
                      <ol className="max-h-44 overflow-y-auto divide-y mt-2" tabIndex={0} aria-label="执行轮次">
                        {cycles.map((cycle:any)=><li key={cycle.attempt} className="py-2">
                          第 {cycle.cycle_no} 轮 · 执行 #{cycle.attempt} · {getStatusInfo(cycle.status).label}
                          {cycle.plan_run_id && <span className="break-all"> · {cycle.plan_run_id}</span>}
                          {cycle.error_msg && <p className="text-rose-700">{cycle.error_msg}</p>}
                        </li>)}
                      </ol>
                    </details>;
                  })()}
                  {detailTask.error_msg && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-bold break-words">
                      {detailTask.error_msg}
                    </div>
                  )}

                  {hasUnconfirmedCommand(detailTask) && (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                        <div className="min-w-0 text-xs text-amber-900 space-y-1">
                          <p className="font-black">存在未确认运动命令，运动队列已安全冻结</p>
                          <p className="text-amber-800/90">
                            {detailTask.unconfirmed_command_id ? `命令号：${detailTask.unconfirmed_command_id} · ` : ''}
                            请先到现场核查机械臂实际动作状态，再选择对应处置方式解除冻结。
                          </p>
                        </div>
                      </div>
                      {canConfirmUnknown ? (
                        <div className="flex flex-wrap items-center gap-2 pl-6">
                          <button
                            type="button"
                            disabled={confirmingUnknown}
                            onClick={() => void handleConfirmUnknown(detailTask.id, 'succeeded')}
                            className="ds-btn ds-btn-warning ds-btn-sm disabled:opacity-50"
                          >
                            确认已执行（禁止重试）
                          </button>
                          <button
                            type="button"
                            disabled={confirmingUnknown}
                            onClick={() => void handleConfirmUnknown(detailTask.id, 'failed')}
                            className="ds-btn ds-btn-primary ds-btn-sm disabled:opacity-50"
                          >
                            确认未执行（允许检查后重试）
                          </button>
                        </div>
                      ) : (
                        <p className="pl-6 text-xs font-semibold text-amber-800">
                          仅管理员或技术工程师可确认解冻，请联系相关人员现场核查。
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-2.5">
                      <h4 className="text-xs font-black text-slate-700 uppercase tracking-wider">最新尝试执行步骤</h4>
                      <span className="text-xs text-slate-400">
                        {detailLoading ? '同步中…' : `${latestAttemptSteps(detailTask).length} 步`}
                      </span>
                    </div>
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {latestAttemptSteps(detailTask).length === 0 ? (
                        <div className="ds-empty py-8">
                          <Package size={22} />
                          <span className="ds-empty-desc">暂无步骤，等待后端 worker 领取</span>
                        </div>
                      ) : latestAttemptSteps(detailTask).map((step: any) => (
                        <div key={step.id} className="flex items-start gap-3 p-2.5 rounded-xl border border-slate-100 bg-slate-50/60">
                          <div className={`w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-black shrink-0 ${
                            step.status === 'completed' ? 'bg-emerald-100 text-emerald-700'
                              : step.status === 'failed' ? 'bg-rose-100 text-rose-700'
                                : step.status === 'running' ? 'bg-indigo-100 text-indigo-700'
                                  : 'bg-slate-200/70 text-slate-500'
                          }`}>
                            {step.step_order}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-slate-700">{step.step_name}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-white border border-slate-200 text-slate-500 uppercase">
                                {step.step_type || 'step'}
                              </span>
                              <span className="text-[10px] font-bold text-slate-500">
                                {step.status === 'completed' ? '成功'
                                  : step.status === 'failed' ? '失败'
                                    : step.status === 'running' ? '执行中' : '等待'}
                              </span>
                              {step.duration_ms != null && (
                                <span className="text-[10px] text-slate-400 font-mono">{Math.round(step.duration_ms)}ms</span>
                              )}
                            </div>
                            {step.error_code && (
                              <p className="text-[11px] text-rose-600 mt-1 font-mono break-all">
                                {step.error_code}: {(() => {
                                  try { return JSON.parse(step.result_data || '{}').message || ''; } catch { return ''; }
                                })()}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="shrink-0 px-6 py-3.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2 bg-slate-50/50">
                  {detailTask.status === 'pending' && canControlTask(detailTask) && (
                    <button type="button" onClick={() => void handleStart(detailTask.id)} className="ds-btn ds-btn-primary ds-btn-sm">启动</button>
                  )}
                  {(detailTask.status === 'running' || detailTask.status === 'queued') && canControlTask(detailTask) && (
                    <button type="button" onClick={() => void handleTaskAction('pause', detailTask.id)} className="ds-btn ds-btn-warning ds-btn-sm">暂停</button>
                  )}
                  {(detailTask.status === 'paused' || detailTask.status === 'interrupted') && canControlTask(detailTask) && (
                    <button type="button" onClick={() => void handleTaskAction('resume', detailTask.id)} className="ds-btn ds-btn-success ds-btn-sm">
                      {detailTask.status === 'interrupted' ? '恢复执行' : '继续'}
                    </button>
                  )}
                  {['failed', 'cancelled'].includes(detailTask.status) && canCreate && !hasUnconfirmedCommand(detailTask) && (
                    <button type="button" onClick={() => void handleTaskAction('retry', detailTask.id)} className="ds-btn ds-btn-primary ds-btn-sm">重试</button>
                  )}
                  {['queued', 'running', 'paused', 'pausing'].includes(detailTask.status) && canControlTask(detailTask) && (
                    <button type="button" onClick={() => void handleTaskAction('cancel', detailTask.id)} className="ds-btn ds-btn-danger ds-btn-sm">取消</button>
                  )}
                  <button type="button" onClick={() => setDetailOpen(false)} className="ds-btn ds-btn-secondary ds-btn-sm">关闭</button>
                </div>
              </>
            ) : (
              <div className="p-10 ds-empty">
                <Loader2 className="animate-spin" size={24} />
                <span className="ds-empty-desc">加载任务详情…</span>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default TaskView;
