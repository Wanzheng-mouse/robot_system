import { useState, useEffect, useCallback, useRef } from 'react';

export type TaskType = 'grasp' | 'place' | 'inspect' | 'teach';
export type TaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type TaskPriority = 'high' | 'normal' | 'low';
export type StepStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface TaskStep {
  id: number;
  task_id?: number;
  step_name: string;
  step_order: number;
  status: StepStatus;
  result: string;
  started_at: string | null;
  completed_at: string | null;
  pid?: string | null;
  progress: number;
  error_msg: string;
  result_payload?: string;
}

export interface TaskItem {
  id: number;
  name: string;
  type: TaskType;
  target: string;
  priority: TaskPriority;
  status: TaskStatus;
  progress: number;
  operator: string;
  description: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  paused_at: string | null;
  paused_duration_ms: number;
  retry_count: number;
  version: number;
  error_msg: string;
  result_payload: string;
  steps?: TaskStep[];
}

export interface TaskStats {
  total: number;
  pending: number;
  running: number;
  paused: number;
  completed: number;
  failed: number;
  cancelled: number;
}

interface UseTaskLogicReturn {
  tasks: TaskItem[];
  stats: TaskStats;
  loading: boolean;
  refreshing: boolean;
  currentTask: TaskItem | null;
  total: number;
  totalPages: number;
  queryParams: {
    page: number;
    pageSize: number;
    status: string;
    keyword: string;
  };
  fetchTasks: (params?: Partial<UseTaskLogicReturn['queryParams']>) => Promise<void>;
  fetchStats: () => Promise<void>;
  fetchTaskDetail: (id: number) => Promise<TaskItem | null>;
  createTask: (data: {
    name: string;
    type: TaskType;
    target: string;
    priority: TaskPriority;
    description?: string;
    operator?: string;
  }) => Promise<boolean>;
  startTask: (id: number) => Promise<boolean>;
  pauseTask: (id: number) => Promise<boolean>;
  resumeTask: (id: number) => Promise<boolean>;
  cancelTask: (id: number, reason?: string) => Promise<boolean>;
  completeTask: (id: number, resultPayload?: object) => Promise<boolean>;
  failTask: (id: number, errorMsg: string) => Promise<boolean>;
  retryTask: (id: number) => Promise<boolean>;
  updateProgress: (id: number, progress: number) => Promise<boolean>;
  deleteTask: (id: number) => Promise<boolean>;
  // 步骤管理（V1 新增）
  reportStepStart: (taskId: number, stepName: string, stepOrder: number, pid?: string) => Promise<number | null>;
  reportStepProgress: (taskId: number, stepId: number, progress: number) => Promise<boolean>;
  reportStepSuccess: (taskId: number, stepId: number, resultPayload?: object) => Promise<boolean>;
  reportStepFail: (taskId: number, stepId: number, errorMsg: string) => Promise<boolean>;
  setPage: (page: number) => void;
  setStatusFilter: (status: string) => void;
  setKeyword: (keyword: string) => void;
  goToPage: (page: number) => void;
}

const EMPTY_STATS: TaskStats = {
  total: 0, pending: 0, running: 0, paused: 0, completed: 0, failed: 0, cancelled: 0
};

export default function useTaskLogic(username?: string): UseTaskLogicReturn {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [stats, setStats] = useState<TaskStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [currentTask, setCurrentTask] = useState<TaskItem | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [queryParams, setQueryParams] = useState({
    page: 1,
    pageSize: 20,
    status: '',
    keyword: ''
  });

  // 防止 StrictMode 双调用 useEffect
  const hasFetchedRef = useRef(false);

  // 格式化后端日期字符串
  const parseDate = (dateStr: string | null) => {
    if (!dateStr) return null;
    try {
      return new Date(dateStr);
    } catch {
      return null;
    }
  };

  // 格式化显示用日期
  const formatDate = (date: Date | null) => {
    if (!date) return '--';
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    const mon = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${mon}-${day} ${hh}:${mm}:${ss}`;
  };

  // 提取 currentTask：从列表里找第一个非终态的（running 优先，其次 paused）
  const pickCurrentTask = (list: TaskItem[]): TaskItem | null => {
    const running = list.find(t => t.status === 'running');
    if (running) return running;
    const paused = list.find(t => t.status === 'paused');
    if (paused) return paused;
    return null;
  };

  // 获取任务列表
  const fetchTasks = useCallback(async (params?: Partial<typeof queryParams>) => {
    setLoading(true);
    try {
      const merged = { ...queryParams, ...params };
      const qs = new URLSearchParams({
        page: String(merged.page),
        pageSize: String(merged.pageSize),
        status: merged.status,
        keyword: merged.keyword
      }).toString();

      const res = await fetch(`/api/tasks?${qs}`);
      const data = await res.json();

      if (data.success) {
        const formatted = (data.rows || []).map((t: any) => ({
          ...t,
          paused_duration_ms: t.paused_duration_ms || 0,
          retry_count: t.retry_count || 0,
          version: t.version || 0,
          result_payload: t.result_payload || '{}',
          created_at: formatDate(parseDate(t.created_at)),
          started_at: t.started_at ? formatDate(parseDate(t.started_at)) : null,
          completed_at: t.completed_at ? formatDate(parseDate(t.completed_at)) : null,
          cancelled_at: t.cancelled_at ? formatDate(parseDate(t.cancelled_at)) : null,
          paused_at: t.paused_at ? formatDate(parseDate(t.paused_at)) : null
        }));
        setTasks(formatted);
        setTotal(data.total);
        setTotalPages(data.totalPages);
        if (params) {
          setQueryParams(prev => ({ ...prev, ...params }));
        }
        setCurrentTask(pickCurrentTask(formatted));
      }
    } catch (err) {
      console.error('[useTaskLogic] fetchTasks 失败:', err);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  // 获取统计数据
  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/tasks/stats');
      const data = await res.json();
      if (data.success) {
        setStats({ ...EMPTY_STATS, ...(data.data || {}) });
      }
    } catch (err) {
      console.error('[useTaskLogic] fetchStats 失败:', err);
    }
  }, []);

  // 获取单个任务详情（含步骤）
  const fetchTaskDetail = useCallback(async (id: number): Promise<TaskItem | null> => {
    try {
      const res = await fetch(`/api/tasks/${id}`);
      const data = await res.json();
      if (data.success && data.data) {
        const t = data.data;
        return {
          ...t,
          created_at: formatDate(parseDate(t.created_at)),
          started_at: t.started_at ? formatDate(parseDate(t.started_at)) : null,
          completed_at: t.completed_at ? formatDate(parseDate(t.completed_at)) : null,
          cancelled_at: t.cancelled_at ? formatDate(parseDate(t.cancelled_at)) : null,
          paused_at: t.paused_at ? formatDate(parseDate(t.paused_at)) : null
        } as TaskItem;
      }
      return null;
    } catch (err) {
      console.error('[useTaskLogic] fetchTaskDetail 失败:', err);
      return null;
    }
  }, []);

  // 通用刷新当前任务详情（用于操作后）
  const refreshCurrentTask = useCallback(async () => {
    if (!currentTask) return;
    const detail = await fetchTaskDetail(currentTask.id);
    if (detail) setCurrentTask(detail);
  }, [currentTask, fetchTaskDetail]);

  // 通用 fetch wrapper，自动处理 success/error 并刷新
  const apiCall = useCallback(async (
    url: string,
    options: RequestInit = {}
  ): Promise<{ ok: boolean; code?: string; message?: string; data?: any }> => {
    try {
      const res = await fetch(url, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
      });
      const data = await res.json();
      if (data.success) {
        // 操作成功后刷新列表 + 统计 + 当前任务
        await Promise.all([fetchTasks(), fetchStats()]);
        await refreshCurrentTask();
        return { ok: true, data };
      }
      return { ok: false, code: data.code, message: data.message || data.error };
    } catch (err) {
      console.error('[useTaskLogic] API 异常:', err, 'url=', url);
      return { ok: false, message: String(err) };
    }
  }, [fetchTasks, fetchStats, refreshCurrentTask]);

  // 创建任务
  const createTask = useCallback(async (taskData: {
    name: string;
    type: TaskType;
    target: string;
    priority: TaskPriority;
    description?: string;
    operator?: string;
  }): Promise<boolean> => {
    const result = await apiCall('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(taskData)
    });
    if (!result.ok) {
      console.error('[useTaskLogic] 创建任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 启动任务（带互斥检查的 409 错误会冒泡）
  const startTask = useCallback(async (id: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/start`, { method: 'PUT' });
    if (!result.ok) {
      console.warn('[useTaskLogic] 启动任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 暂停任务
  const pauseTask = useCallback(async (id: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/pause`, { method: 'PUT' });
    if (!result.ok) {
      console.warn('[useTaskLogic] 暂停任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 恢复任务
  const resumeTask = useCallback(async (id: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/resume`, { method: 'PUT' });
    if (!result.ok) {
      console.warn('[useTaskLogic] 恢复任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 取消任务
  const cancelTask = useCallback(async (id: number, reason?: string): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/cancel`, {
      method: 'PUT',
      body: JSON.stringify({ reason: reason || '用户取消' })
    });
    if (!result.ok) {
      console.warn('[useTaskLogic] 取消任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 完成任务
  const completeTask = useCallback(async (id: number, resultPayload?: object): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/complete`, {
      method: 'PUT',
      body: JSON.stringify(resultPayload ? { result_payload: resultPayload } : {})
    });
    return result.ok;
  }, [apiCall]);

  // 标记失败
  const failTask = useCallback(async (id: number, errorMsg: string): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/fail`, {
      method: 'PUT',
      body: JSON.stringify({ error_msg: errorMsg })
    });
    return result.ok;
  }, [apiCall]);

  // 重试任务
  const retryTask = useCallback(async (id: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/retry`, { method: 'POST' });
    if (!result.ok) {
      console.warn('[useTaskLogic] 重试任务失败:', result.code, result.message);
    }
    return result.ok;
  }, [apiCall]);

  // 更新进度
  const updateProgress = useCallback(async (id: number, progress: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}/progress`, {
      method: 'PUT',
      body: JSON.stringify({ progress })
    });
    return result.ok;
  }, [apiCall]);

  // 删除任务
  const deleteTask = useCallback(async (id: number): Promise<boolean> => {
    const result = await apiCall(`/api/tasks/${id}`, { method: 'DELETE' });
    return result.ok;
  }, [apiCall]);

  // ============================================================================
  // 步骤管理（V1 新增）
  // ============================================================================

  /**
   * 注册一个步骤开始，返回 stepId（失败返回 null）
   */
  const reportStepStart = useCallback(async (
    taskId: number,
    stepName: string,
    stepOrder: number,
    pid?: string
  ): Promise<number | null> => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/steps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step_name: stepName, step_order: stepOrder, pid })
      });
      const data = await res.json();
      if (data.success) {
        return data.id;
      }
      console.warn('[useTaskLogic] reportStepStart 失败:', data.code, data.message);
      return null;
    } catch (err) {
      console.error('[useTaskLogic] reportStepStart 异常:', err);
      return null;
    }
  }, []);

  /**
   * 更新步骤进度
   */
  const reportStepProgress = useCallback(async (
    taskId: number,
    stepId: number,
    progress: number
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress })
      });
      const data = await res.json();
      return data.success === true;
    } catch (err) {
      console.warn('[useTaskLogic] reportStepProgress 异常:', err);
      return false;
    }
  }, []);

  /**
   * 标记步骤完成
   */
  const reportStepSuccess = useCallback(async (
    taskId: number,
    stepId: number,
    resultPayload?: object
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          result_payload: resultPayload
        })
      });
      const data = await res.json();
      return data.success === true;
    } catch (err) {
      console.warn('[useTaskLogic] reportStepSuccess 异常:', err);
      return false;
    }
  }, []);

  /**
   * 标记步骤失败
   */
  const reportStepFail = useCallback(async (
    taskId: number,
    stepId: number,
    errorMsg: string
  ): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'failed', error_msg: errorMsg })
      });
      const data = await res.json();
      return data.success === true;
    } catch (err) {
      console.warn('[useTaskLogic] reportStepFail 异常:', err);
      return false;
    }
  }, []);

  const setPage = useCallback((page: number) => {
    fetchTasks({ page });
  }, [fetchTasks]);

  const setStatusFilter = useCallback((status: string) => {
    fetchTasks({ status, page: 1 });
  }, [fetchTasks]);

  const setKeyword = useCallback((keyword: string) => {
    fetchTasks({ keyword, page: 1 });
  }, [fetchTasks]);

  const goToPage = useCallback((page: number) => {
    fetchTasks({ page });
  }, [fetchTasks]);

  // 初始化加载（仅一次，防止 StrictMode 双调用）
  useEffect(() => {
    if (hasFetchedRef.current) return;
    hasFetchedRef.current = true;
    fetchTasks();
    fetchStats();
  }, []);

  return {
    tasks,
    stats,
    loading,
    refreshing,
    currentTask,
    total,
    totalPages,
    queryParams,
    fetchTasks,
    fetchStats,
    fetchTaskDetail,
    createTask,
    startTask,
    pauseTask,
    resumeTask,
    cancelTask,
    completeTask,
    failTask,
    retryTask,
    updateProgress,
    deleteTask,
    reportStepStart,
    reportStepProgress,
    reportStepSuccess,
    reportStepFail,
    setPage,
    setStatusFilter,
    setKeyword,
    goToPage
  };
}