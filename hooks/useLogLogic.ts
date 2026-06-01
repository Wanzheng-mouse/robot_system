import { useState, useEffect, useCallback, useRef } from 'react';

export interface LogEntry {
  id: number;
  event_type: string;
  level: 'debug' | 'info' | 'warn' | 'error' | 'success';
  category: string;
  message: string;
  operator: string;
  timestamp: string;
  event_data: Record<string, any>;
  algo_name?: string;
  algo_mode?: string;
  algo_result?: string;
  algo_metric?: string;
  algo_image?: string;
}

export interface LogQueryParams {
  event_type: string;
  sub_type: string;
  level: string;
  category: string;
  keyword: string;
  startDate: string;
  endDate: string;
  page: number;
  pageSize: number;
  sort: string;
  order: string;
}

export interface SubTypeInfo {
  sub_type: string;
  label_zh: string;
  default_level: string;
  sort_order: number;
}

export interface EventTypeInfo {
  event_type: string;
  label_zh: string;
  sort_order: number;
  sub_types: SubTypeInfo[];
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
  debugCount: number;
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
  algoCount: number;
  robotCount: number;
}

export interface EventTypeStat {
  event_type: string;
  count: number;
}

export interface CategoryStat {
  category: string;
  count: number;
  errorCount: number;
  warnCount: number;
}

const EVENT_TYPES_FALLBACK: EventTypeInfo[] = [
  { event_type: 'all',       label_zh: '全部',   sort_order: 0, sub_types: [] },
  { event_type: 'system',    label_zh: '系统',   sort_order: 10, sub_types: [
    { sub_type: 'system', label_zh: '系统', default_level: 'info', sort_order: 10 },
    { sub_type: 'model', label_zh: '模型管理', default_level: 'info', sort_order: 20 },
    { sub_type: 'training', label_zh: '训练管理', default_level: 'info', sort_order: 30 },
    { sub_type: 'general', label_zh: '其他系统', default_level: 'info', sort_order: 99 }
  ]},
  { event_type: 'robot',     label_zh: '机械臂', sort_order: 20, sub_types: [
    { sub_type: 'control', label_zh: '机械臂控制', default_level: 'info', sort_order: 10 },
    { sub_type: 'general', label_zh: '其他机械臂', default_level: 'info', sort_order: 99 }
  ]},
  { event_type: 'task',      label_zh: '任务',   sort_order: 30, sub_types: [
    { sub_type: 'manage', label_zh: '任务管理', default_level: 'info', sort_order: 10 },
    { sub_type: 'general', label_zh: '其他任务', default_level: 'info', sort_order: 99 }
  ]},
  { event_type: 'algorithm', label_zh: '算法',   sort_order: 40, sub_types: [
    { sub_type: 'detect', label_zh: '目标检测', default_level: 'info', sort_order: 10 },
    { sub_type: 'select', label_zh: '目标选择', default_level: 'info', sort_order: 20 },
    { sub_type: 'segment', label_zh: '目标分割', default_level: 'info', sort_order: 30 },
    { sub_type: 'result', label_zh: '算法结果', default_level: 'success', sort_order: 40 },
    { sub_type: 'general', label_zh: '其他算法', default_level: 'info', sort_order: 99 }
  ]},
  { event_type: 'alarm',     label_zh: '告警',   sort_order: 50, sub_types: [
    { sub_type: 'fault', label_zh: '设备告警', default_level: 'warn', sort_order: 10 },
    { sub_type: 'general', label_zh: '其他告警', default_level: 'warn', sort_order: 99 }
  ]},
  { event_type: 'user',      label_zh: '用户',   sort_order: 60, sub_types: [
    { sub_type: 'operate', label_zh: '用户操作', default_level: 'info', sort_order: 10 },
    { sub_type: 'general', label_zh: '其他用户', default_level: 'info', sort_order: 99 }
  ]}
];

const useLogLogic = () => {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [eventTypes, setEventTypes] = useState<string[]>([]);
  const [eventTypeRegistry, setEventTypeRegistry] = useState<EventTypeInfo[]>(EVENT_TYPES_FALLBACK);
  const [subTypeCache, setSubTypeCache] = useState<Record<string, SubTypeInfo[]>>({});
  const [stats, setStats] = useState<LogStats | null>(null);
  const [dailyStats, setDailyStats] = useState<DailyStat[]>([]);
  const [categoryStats, setCategoryStats] = useState<CategoryStat[]>([]);
  const [loading, setLoading] = useState(false);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);

  const [queryParams, setQueryParams] = useState<LogQueryParams>({
    event_type: 'all',
    sub_type: 'all',
    level: 'all',
    category: 'all',
    keyword: '',
    startDate: '',
    endDate: '',
    page: 1,
    pageSize: 50,
    sort: 'timestamp',
    order: 'desc'
  });

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // WebSocket 连接
  const connectWebSocket = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const et = queryParams.event_type;
    const st = queryParams.sub_type;
    const wsUrl = `${protocol}//${window.location.host}/ws/logs?event_type=${encodeURIComponent(et)}${
      st && st !== 'all' ? `&sub_type=${encodeURIComponent(st)}` : ''
    }`;

    try {
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log('[useLogLogic] WebSocket 已连接');
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'log') {
            // 将新日志插入到列表顶部
            setLogs(prev => [msg.data, ...prev.slice(0, 49)]);
            // 更新统计
            setStats(prev => prev ? {
              ...prev,
              total: prev.total + 1,
              [`${msg.data.level}Count`]: (prev[`${msg.data.level}Count`] || 0) + 1
            } : null);
          }
        } catch (e) {
          console.error('[useLogLogic] 解析 WebSocket 消息失败:', e);
        }
      };

      ws.onclose = () => {
        console.log('[useLogLogic] WebSocket 已断开');
        setWsConnected(false);
        // 5秒后重连
        reconnectTimeoutRef.current = setTimeout(() => {
          connectWebSocket();
        }, 5000);
      };

      ws.onerror = (err) => {
        console.error('[useLogLogic] WebSocket 错误:', err);
        ws.close();
      };

      wsRef.current = ws;
    } catch (err) {
      console.error('[useLogLogic] 创建 WebSocket 失败:', err);
    }
  }, [queryParams.event_type, queryParams.sub_type]);

  // 断开 WebSocket
  const disconnectWebSocket = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  // 获取事件类型注册表（带子分类）— 仅 mount 时调一次
  const fetchEventTypeRegistry = useCallback(async () => {
    const url = '/api/logs/event-types';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data: EventTypeInfo[] = await res.json();
      // 注入 "全部" 选项
      const withAll: EventTypeInfo[] = [
        { event_type: 'all', label_zh: '全部', sort_order: 0, sub_types: [] },
        ...data
      ];
      setEventTypeRegistry(withAll);
      setEventTypes(withAll.map(e => e.event_type));
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 兼容旧 API（部分代码可能仍引用 fetchEventTypes）
  const fetchEventTypes = fetchEventTypeRegistry;

  // 懒加载：获取指定 event_type 下的子分类
  const fetchSubTypes = useCallback(async (event_type: string) => {
    if (!event_type || event_type === 'all') return;
    if (subTypeCache[event_type]) return;
    const url = `/api/logs/sub-types?event_type=${encodeURIComponent(event_type)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data: SubTypeInfo[] = await res.json();
      setSubTypeCache(prev => ({ ...prev, [event_type]: data }));
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, [subTypeCache]);

  // 获取日志分类列表
  const fetchCategories = useCallback(async (event_type?: string) => {
    const url = event_type && event_type !== 'all'
      ? `/api/logs/categories?event_type=${encodeURIComponent(event_type)}`
      : '/api/logs/categories';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data = await res.json();
      setCategories(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 获取分类统计
  const fetchCategoryStats = useCallback(async (event_type?: string) => {
    const url = event_type && event_type !== 'all'
      ? `/api/logs/category-stats?event_type=${encodeURIComponent(event_type)}`
      : '/api/logs/category-stats';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data = await res.json();
      setCategoryStats(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 获取日志统计
  const fetchStats = useCallback(async (event_type?: string) => {
    const url = event_type && event_type !== 'all'
      ? `/api/logs/stats?event_type=${encodeURIComponent(event_type)}`
      : '/api/logs/stats';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data = await res.json();
      setStats(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 获取每日统计（用于曲线图）
  const fetchDailyStats = useCallback(async (days = 7, event_type?: string) => {
    const qs = new URLSearchParams();
    qs.set('days', String(days));
    if (event_type && event_type !== 'all') qs.set('event_type', event_type);
    const url = `/api/logs/daily?${qs.toString()}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data = await res.json();
      setDailyStats(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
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
      console.error('[useLogLogic] 查询日志失败:', err);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  // 更新查询参数并重新查询
  const updateQuery = useCallback((updates: Partial<LogQueryParams>) => {
    const newParams = { ...queryParams, ...updates };
    if (updates.page === undefined) {
      newParams.page = 1;
    }

    // event_type 变化：重置子筛选 + 联动所有面板 + 重连 WS
    const etChanged = updates.event_type !== undefined && updates.event_type !== queryParams.event_type;
    if (etChanged) {
      newParams.sub_type = 'all';
      newParams.category = 'all';
    }
    // sub_type 变化：重置 category
    const stChanged = updates.sub_type !== undefined && updates.sub_type !== queryParams.sub_type;
    if (stChanged) {
      newParams.category = 'all';
    }

    setQueryParams(newParams);
    fetchLogs(newParams);

    if (etChanged) {
      const newEt = newParams.event_type;
      // 联动所有按 event_type 维度的面板
      fetchCategories(newEt);
      fetchCategoryStats(newEt);
      fetchStats(newEt);
      fetchDailyStats(7, newEt);
      // 懒加载该 event_type 的子分类
      fetchSubTypes(newEt);
      // 重连 WebSocket（带新 filter）
      disconnectWebSocket();
      setTimeout(() => connectWebSocket(), 100);
    } else if (stChanged) {
      // sub_type 变化：只重连 WS（保持 event_type 列表，只换 sub_type 过滤）
      fetchCategories(newParams.event_type);
      fetchCategoryStats(newParams.event_type);
      disconnectWebSocket();
      setTimeout(() => connectWebSocket(), 100);
    }
  }, [
    queryParams,
    fetchLogs,
    fetchCategories,
    fetchCategoryStats,
    fetchStats,
    fetchDailyStats,
    fetchSubTypes,
    connectWebSocket,
    disconnectWebSocket
  ]);

  // 翻页
  const goToPage = useCallback((page: number) => {
    updateQuery({ page });
  }, [updateQuery]);

  // 刷新（带当前 event_type scope）
  const refresh = useCallback(() => {
    const et = queryParams.event_type;
    fetchLogs();
    fetchStats(et);
    fetchDailyStats(7, et);
    fetchCategoryStats(et);
  }, [queryParams.event_type, fetchLogs, fetchStats, fetchDailyStats, fetchCategoryStats]);

  // 初始化
  useEffect(() => {
    // 拉取完整注册表（一次性）
    fetchEventTypeRegistry();
    fetchSubTypes('algorithm'); // 预热常用 chip 的子分类

    // 初始全量加载（event_type='all'）
    fetchCategories();
    fetchStats();
    fetchDailyStats();
    fetchCategoryStats();
    fetchLogs();

    // 连接 WebSocket
    connectWebSocket();

    return () => {
      disconnectWebSocket();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 每 5 秒自动刷新每日统计数据（带当前 event_type scope）
  useEffect(() => {
    const interval = setInterval(() => {
      fetchDailyStats(7, queryParams.event_type);
    }, 5000);
    return () => clearInterval(interval);
  }, [fetchDailyStats, queryParams.event_type]);

  return {
    logs,
    categories,
    eventTypes,
    eventTypeRegistry,
    subTypeCache,
    stats,
    dailyStats,
    categoryStats,
    loading,
    totalPages,
    total,
    wsConnected,
    queryParams,
    updateQuery,
    goToPage,
    refresh,
    fetchDailyStats,
    fetchSubTypes,
    EVENT_TYPES: eventTypeRegistry  // 向后兼容旧 consumer
  };
};

export default useLogLogic;