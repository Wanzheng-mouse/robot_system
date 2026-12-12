
import { useState, useEffect, useCallback, useRef } from 'react';

export type TaskType = 'grasp' | 'place' | 'inspect' | 'teach';
export type TaskStatus =
  | 'pending'
  | 'queued'
  | 'running'
  | 'pausing'
  | 'paused'
  | 'cancelling'
  | 'cancelled'
  | 'interrupted'
  | 'completed'
  | 'failed';
export type TaskPriority = 'high' | 'normal' | 'low';

export interface TaskStep {
  id: number;
  step_name: string;
  step_order: number;
  step_type?: string;
  attempt?: number;
  status: TaskStatus;
  result: string;
  result_data?: string;
  error_code?: string;
  duration_ms?: number;
  started_at: string | null;
  completed_at: string | null;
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
  error_msg: string;
  error_code?: string;
  attempts?: number;
  max_retries?: number;
  timeout_sec?: number;
  payload?: string;
  plan_run_id?: string;
  object_ref?: string;
  unconfirmed_command_id?: string;
  current_step?: number;
  steps?: TaskStep[];
}

export interface PlanCandidate {
  runId: string;
  model: string;
  mode: string;
  createdAt: string | null;
  flowId: string | null;
  summary: string;
}

export interface TaskStats {
  total: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  interrupted?: number;
  cancelled?: number;
  abnormal?: number;
  unconfirmed?: number;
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
  fetchTasks: (params?: Partial<UseTaskLogicReturn['queryParams']>, isAutoRefresh?: boolean) => Promise<void>;
  fetchStats: () => Promise<void>;
  createTask: (data: {
    name: string;
    type: TaskType;
    target: string;
    priority: TaskPriority;
    description?: string;
    operator?: string;
    payload?: Record<string, unknown>;
    max_retries?: number;
    timeout_sec?: number;
    autoStart?: boolean;
  }) => Promise<{ success: boolean; id?: number; error?: string }>;
  startTask: (id: number, operator?: string) => Promise<boolean>;
  completeTask: (id: number, operator?: string) => Promise<boolean>;
  failTask: (id: number, errorMsg: string, operator?: string) => Promise<boolean>;
  updateProgress: (id: number, progress: number) => Promise<boolean>;
  deleteTask: (id: number, operator?: string) => Promise<boolean>;
  batchDeleteTasks: (statuses: string[]) => Promise<{ success: boolean; deletedCount: number; message?: string; error?: string }>;
  fetchPlanCandidates: () => Promise<PlanCandidate[]>;
  setPage: (page: number) => void;
  setStatusFilter: (status: string) => void;
  setKeyword: (keyword: string) => void;
  goToPage: (page: number) => void;
}

export default function useTaskLogic(username?: string): UseTaskLogicReturn {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [stats, setStats] = useState<TaskStats>({
    total: 0, pending: 0, running: 0, completed: 0, failed: 0
  });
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

  // 请求序号：并发请求（后台轮询 + 用户改筛选）时，只有最新一次响应允许写入，
  // 防止旧响应覆盖新筛选结果或把 loading 提前清掉。
  const tasksReqSeqRef = useRef(0);

  // 获取任务列表
  const fetchTasks = useCallback(async (params?: Partial<typeof queryParams>, isAutoRefresh = false) => {
    const seq = ++tasksReqSeqRef.current;
    if (isAutoRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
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

      // 期间已有更新的请求发出，本次响应作废
      if (seq !== tasksReqSeqRef.current) return;

      if (data.success) {
        // 格式化日期字段
        const formatted = (data.rows || []).map((t: any) => ({
          ...t,
          created_at: formatDate(parseDate(t.created_at)),
          started_at: t.started_at ? formatDate(parseDate(t.started_at)) : null,
          completed_at: t.completed_at ? formatDate(parseDate(t.completed_at)) : null
        }));
        setTasks(formatted);
        setTotal(data.total);
        setTotalPages(data.totalPages);
        if (params) {
          setQueryParams(prev => ({ ...prev, ...params }));
        }

        // 如果有正在运行的任务，设为 currentTask
        const running = (data.rows || []).find((t: any) => t.status === 'running');
        setCurrentTask(running ? { ...running, created_at: formatDate(parseDate(running.created_at)) } : null);
      }
    } catch (err) {
      console.error('[useTaskLogic] fetchTasks 失败:', err);
    } finally {
      // 只有最新一次请求负责收尾，否则旧请求会把新请求的 loading 提前清掉
      if (seq === tasksReqSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [queryParams]);

  // 获取统计数据
  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/tasks/stats');
      const data = await res.json();
      if (data.success) {
        setStats(data.data);
      }
    } catch (err) {
      console.error('[useTaskLogic] fetchStats 失败:', err);
    }
  }, []);

  // 创建任务（支持 payload / planRef / 重试 / 超时，以及创建后立即入队）
  const createTask = useCallback(async (taskData: {
    name: string;
    type: TaskType;
    target: string;
    priority: TaskPriority;
    description?: string;
    operator?: string;
    payload?: Record<string, unknown>;
    max_retries?: number;
    timeout_sec?: number;
    autoStart?: boolean;
  }): Promise<{ success: boolean; id?: number; error?: string }> => {
    try {
      const { autoStart, ...body } = taskData;
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, operator: username || body.operator || '未知' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (autoStart && data.id) {
          await fetch(`/api/tasks/${data.id}/start`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ operator: username || body.operator || '未知' })
          }).catch(() => {});
        }
        await fetchTasks({ page: 1 });
        await fetchStats();
        return { success: true, id: data.id };
      }
      const errMsg = data.error || data.message || `创建任务失败（HTTP ${res.status}）`;
      console.error('[useTaskLogic] 创建任务失败:', errMsg);
      return { success: false, error: errMsg };
    } catch (err: any) {
      console.error('[useTaskLogic] 创建任务异常:', err);
      return { success: false, error: err?.message || '创建任务异常' };
    }
  }, [fetchTasks, fetchStats, username]);

  // 启动任务
  const startTask = useCallback(async (id: number, operator?: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${id}/start`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operator: operator || username || '未知' })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTasks();
        await fetchStats();
        return true;
      }
      console.error('[useTaskLogic] 启动任务失败:', data.error);
      return false;
    } catch (err) {
      console.error('[useTaskLogic] 启动任务异常:', err);
      return false;
    }
  }, [fetchTasks, fetchStats, username]);

  // 完成任务
  const completeTask = useCallback(async (id: number, operator?: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${id}/complete`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operator: operator || username || '未知' })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTasks();
        await fetchStats();
        return true;
      }
      console.error('[useTaskLogic] 完成任务失败:', data.error);
      return false;
    } catch (err) {
      console.error('[useTaskLogic] 完成任务异常:', err);
      return false;
    }
  }, [fetchTasks, fetchStats, username]);

  // 标记失败
  const failTask = useCallback(async (id: number, errorMsg: string, operator?: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${id}/fail`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error_msg: errorMsg, operator: operator || username || '未知' })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTasks();
        await fetchStats();
        return true;
      }
      return false;
    } catch (err) {
      console.error('[useTaskLogic] 标记任务失败:', err);
      return false;
    }
  }, [fetchTasks, fetchStats, username]);

  // 更新进度
  const updateProgress = useCallback(async (id: number, progress: number): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${id}/progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress, status: 'running' })
      });
      const data = await res.json();
      return data.success;
    } catch (err) {
      console.error('[useTaskLogic] 更新进度异常:', err);
      return false;
    }
  }, []);

  // 删除任务
  const deleteTask = useCallback(async (id: number, operator?: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/tasks/${id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operator: operator || username || '未知' })
      });
      const data = await res.json();
      if (data.success) {
        await fetchTasks();
        await fetchStats();
        return true;
      }
      return false;
    } catch (err) {
      console.error('[useTaskLogic] 删除任务异常:', err);
      return false;
    }
  }, [fetchTasks, fetchStats, username]);

  // 批量清理历史任务（admin）
  const batchDeleteTasks = useCallback(async (statuses: string[]) => {
    try {
      const res = await fetch('/api/tasks/batch', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statuses, operator: username || '未知' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await fetchTasks({ page: 1 });
        await fetchStats();
        return { success: true, deletedCount: data.deletedCount || 0, message: data.message };
      }
      return { success: false, deletedCount: 0, error: data.error || '批量清理失败' };
    } catch (err: any) {
      return { success: false, deletedCount: 0, error: err?.message || '批量清理异常' };
    }
  }, [fetchTasks, fetchStats, username]);

  // 获取近期通过路径规划的验证运行（供绑定 planRef）
  const fetchPlanCandidates = useCallback(async (): Promise<PlanCandidate[]> => {
    try {
      const res = await fetch('/api/tasks/plan-candidates');
      if (!res.ok) return [];
      const data = await res.json();
      return data?.success && Array.isArray(data.data) ? data.data : [];
    } catch {
      return [];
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
    createTask,
    startTask,
    completeTask,
    failTask,
    updateProgress,
    deleteTask,
    batchDeleteTasks,
    fetchPlanCandidates,
    setPage,
    setStatusFilter,
    setKeyword,
    goToPage
  };
}
