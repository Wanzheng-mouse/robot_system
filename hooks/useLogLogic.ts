
import { useState, useEffect, useCallback, useRef } from 'react';

export interface LogEntry {
  id: number;
  level: 'info' | 'warn' | 'error' | 'success';
  category: string;
  message: string;
  operator: string;
  timestamp: string;
}

export interface LogQueryParams {
  level: string;
  category: string;
  keyword: string;
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
}

export interface LogQueryResult {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  data: LogEntry[];
}

export interface LogStats {
  total: number;
  errorCount: number;
  warnCount: number;
  successCount: number;
  infoCount: number;
  firstLog: string;
  lastLog: string;
}

export interface DailyStat {
  date: string;
  total: number;
  errorCount: number;
  warnCount: number;
  successCount: number;
  infoCount: number;
}

const useLogLogic = () => {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [stats, setStats] = useState<LogStats | null>(null);
  const [dailyStats, setDailyStats] = useState<DailyStat[]>([]);
  const [loading, setLoading] = useState(false);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [queryParams, setQueryParams] = useState<LogQueryParams>({
    level: 'all',
    category: 'all',
    keyword: '',
    startDate: '',
    endDate: '',
    page: 1,
    pageSize: 50
  });

  // 获取日志分类列表
  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/logs/categories');
      if (res.ok) {
        const data = await res.json();
        setCategories(data);
      }
    } catch (err) {
      console.error('获取日志分类失败:', err);
    }
  }, []);

  // 获取日志统计
  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/logs/stats');
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (err) {
      console.error('获取日志统计失败:', err);
    }
  }, []);

  // 获取每日统计（用于曲线图）
  const fetchDailyStats = useCallback(async (days = 7) => {
    try {
      const res = await fetch(`/api/logs/daily?days=${days}`);
      if (res.ok) {
        const data = await res.json();
        setDailyStats(data);
      }
    } catch (err) {
      console.error('获取每日统计失败:', err);
    }
  }, []);

  // 查询日志
  const fetchLogs = useCallback(async (params?: Partial<LogQueryParams>) => {
    setLoading(true);
    try {
      const mergedParams = { ...queryParams, ...params };
      const searchParams = new URLSearchParams();
      Object.entries(mergedParams).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          searchParams.append(key, String(value));
        }
      });

      const res = await fetch(`/api/logs?${searchParams.toString()}`);
      if (res.ok) {
        const data: LogQueryResult = await res.json();
        setLogs(data.data);
        setTotalPages(data.totalPages);
        setTotal(data.total);
        if (params) {
          setQueryParams(prev => ({ ...prev, ...params }));
        }
      }
    } catch (err) {
      console.error('查询日志失败:', err);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  // 更新查询参数并重新查询
  const updateQuery = useCallback((updates: Partial<LogQueryParams>) => {
    const newParams = { ...queryParams, ...updates };
    // 如果没有显式传入 page，则重置到第1页（筛选条件变化时）
    if (updates.page === undefined) {
      newParams.page = 1;
    }
    setQueryParams(newParams);
    fetchLogs(newParams);
  }, [queryParams, fetchLogs]);

  // 翻页
  const goToPage = useCallback((page: number) => {
    updateQuery({ page });
  }, [updateQuery]);

  // 刷新
  const refresh = useCallback(() => {
    fetchLogs();
    fetchStats();
    fetchDailyStats();
  }, [fetchLogs, fetchStats, fetchDailyStats]);

  useEffect(() => {
    fetchCategories();
    fetchStats();
    fetchDailyStats();
  }, [fetchCategories, fetchStats, fetchDailyStats]);

  // 每 5 秒自动刷新每日统计数据（实时曲线）
  useEffect(() => {
    const interval = setInterval(() => {
      fetchDailyStats();
    }, 5000);
    return () => clearInterval(interval);
  }, [fetchDailyStats]);

  useEffect(() => {
    fetchLogs();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    logs,
    categories,
    stats,
    dailyStats,
    loading,
    totalPages,
    total,
    queryParams,
    updateQuery,
    goToPage,
    refresh,
    fetchDailyStats
  };
};

export default useLogLogic;
