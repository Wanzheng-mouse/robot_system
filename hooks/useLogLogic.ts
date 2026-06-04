import { useState, useEffect, useCallback, useRef } from 'react';

export interface LogEntry {
  id: number;
  event_type: string;
  sub_type?: string;  // V3: 运行时已存在（V3 schema + 写入），仅类型对齐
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

export interface HourlyStat {
  hour: number;        // 0-23
  total: number;
  errorCount: number;
  warnCount: number;
}

export interface SubTypeStat {
  sub_type: string;
  count: number;
}

export type TimeRange = '24h' | '7d' | '30d' | '90d' | '365d';
export type Granularity = 'day' | 'week' | 'month';

// 时间范围 → (天数, 粒度) 映射；V2 新增 90d/365d 智能粒度
export const RANGE_MAP: Record<TimeRange, { days: number; granularity: Granularity; label: string }> = {
  '24h':  { days: 1,   granularity: 'day',   label: '24小时' },
  '7d':   { days: 7,   granularity: 'day',   label: '7天'   },
  '30d':  { days: 30,  granularity: 'day',   label: '30天'  },
  '90d':  { days: 90,  granularity: 'week',  label: '季度'  },
  '365d': { days: 365, granularity: 'month', label: '年度'  }
};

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
    { sub_type: 'select', label_zh: '算法模块', default_level: 'info', sort_order: 20 },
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
  const [hourlyStats, setHourlyStats] = useState<HourlyStat[]>([]);
  const [eventTypeStats, setEventTypeStats] = useState<EventTypeStat[]>([]);
  const [subTypeStats, setSubTypeStats] = useState<SubTypeStat[]>([]);   // V2 环形图联动
  const [loading, setLoading] = useState(false);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [timeRange, setTimeRange] = useState<TimeRange>('7d');
  const [paused, setPaused] = useState(false);                            // V2 真正暂停接收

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
  // V2: paused 用 ref 让 WS onmessage 闭包始终读到最新值
  const pausedRef = useRef(false);
  const wsActiveRef = useRef(false);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  // WebSocket 连接
  const connectWebSocket = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    wsActiveRef.current = true;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const et = queryParams.event_type;
    const st = queryParams.sub_type;
    const wsUrl = `${protocol}//${window.location.host}/ws/logs?event_type=${encodeURIComponent(et)}${
      st && st !== 'all' ? `&sub_type=${encodeURIComponent(st)}` : ''
    }`;

    try {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!wsActiveRef.current || wsRef.current !== ws) {
          ws.close();
          return;
        }
        console.log('[useLogLogic] WebSocket 已连接');
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (!wsActiveRef.current || wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'log') {
            // V2 修复：paused 时不写入列表（避免 unshift 干扰滚动 / 视觉跳变）
            // 暂停期间 WS 仍保持连接，仅丢弃新数据；恢复时下一次推送会接着插入
            if (pausedRef.current) return;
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
        if (!wsActiveRef.current || wsRef.current !== ws) return;
        console.log('[useLogLogic] WebSocket 已断开');
        setWsConnected(false);
        // 5秒后重连
        reconnectTimeoutRef.current = setTimeout(() => {
          connectWebSocket();
        }, 5000);
      };

      ws.onerror = (err) => {
        if (!wsActiveRef.current || wsRef.current !== ws) return;
        console.error('[useLogLogic] WebSocket 错误:', err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    } catch (err) {
      console.error('[useLogLogic] 创建 WebSocket 失败:', err);
    }
  }, [queryParams.event_type, queryParams.sub_type]);

  // 断开 WebSocket
  const disconnectWebSocket = useCallback(() => {
    wsActiveRef.current = false;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.onopen = () => ws.close();
      }
      wsRef.current = null;
    }
    setWsConnected(false);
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

  // V2: 通用时间桶聚合（替代 fetchDailyStats，支持 day/week/month 三种粒度）
  // 保留旧名作为薄包装，避免破坏其他模块的潜在引用
  const fetchStatsByGranularity = useCallback(async (
    { days = 7, event_type, granularity = 'day' }: { days?: number; event_type?: string; granularity?: Granularity } = {}
  ) => {
    const qs = new URLSearchParams();
    qs.set('days', String(days));
    qs.set('granularity', granularity);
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

  // 向后兼容：原 fetchDailyStats(days, event_type) 签名
  const fetchDailyStats = useCallback((days = 7, event_type?: string) => {
    return fetchStatsByGranularity({ days, event_type, granularity: 'day' });
  }, [fetchStatsByGranularity]);

  // V2: 获取选中 event_type 下的 sub_type 分布（用于环形图联动）
  const fetchSubTypeStats = useCallback(async (event_type?: string) => {
    if (!event_type || event_type === 'all') {
      setSubTypeStats([]);
      return;
    }
    const url = `/api/logs/sub-type-stats?event_type=${encodeURIComponent(event_type)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data: SubTypeStat[] = await res.json();
      setSubTypeStats(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 获取 24 小时按小时聚合（用于时段柱图）
  const fetchHourlyStats = useCallback(async (event_type?: string) => {
    const qs = new URLSearchParams();
    if (event_type && event_type !== 'all') qs.set('event_type', event_type);
    const url = `/api/logs/hourly${qs.toString() ? `?${qs.toString()}` : ''}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data: HourlyStat[] = await res.json();
      setHourlyStats(data);
    } catch (err) {
      console.error(`[useLogLogic] GET ${url} 网络错误:`, err);
    }
  }, []);

  // 获取事件类型聚合（用于环形图）
  const fetchEventTypeStats = useCallback(async () => {
    const url = '/api/logs/event-type-stats';
    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`[useLogLogic] GET ${url} → ${res.status}`);
        return;
      }
      const data: EventTypeStat[] = await res.json();
      setEventTypeStats(data);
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
      const { days, granularity } = RANGE_MAP[timeRange];
      // 联动所有按 event_type 维度的面板
      fetchCategories(newEt);
      fetchCategoryStats(newEt);
      fetchStats(newEt);
      fetchStatsByGranularity({ days, event_type: newEt, granularity });
      fetchHourlyStats(newEt);
      fetchSubTypeStats(newEt);   // V2: 环形图联动 sub_type
      // 懒加载该 event_type 的子分类
      fetchSubTypes(newEt);
      // 重连 WebSocket（带新 filter）
      disconnectWebSocket();
      setTimeout(() => connectWebSocket(), 100);
    } else if (stChanged) {
      // sub_type 变化：只重连 WS（保持 event_type 列表，只换 sub_type 过滤）
      fetchCategories(newParams.event_type);
      fetchCategoryStats(newParams.event_type);
      fetchHourlyStats(newParams.event_type);
      disconnectWebSocket();
      setTimeout(() => connectWebSocket(), 100);
    }
  }, [
    queryParams,
    fetchLogs,
    fetchCategories,
    fetchCategoryStats,
    fetchStats,
    fetchStatsByGranularity,
    fetchHourlyStats,
    fetchSubTypeStats,
    fetchSubTypes,
    connectWebSocket,
    disconnectWebSocket,
    timeRange
  ]);

  // 翻页
  const goToPage = useCallback((page: number) => {
    updateQuery({ page });
  }, [updateQuery]);

  // 刷新（带当前 event_type scope）
  const refresh = useCallback(() => {
    const et = queryParams.event_type;
    const { days, granularity } = RANGE_MAP[timeRange];
    fetchLogs();
    fetchStats(et);
    fetchStatsByGranularity({ days, event_type: et, granularity });
    fetchHourlyStats(et);
    fetchCategoryStats(et);
    fetchEventTypeStats();
    fetchSubTypeStats(et);
  }, [queryParams.event_type, fetchLogs, fetchStats, fetchStatsByGranularity, fetchHourlyStats, fetchCategoryStats, fetchEventTypeStats, fetchSubTypeStats, timeRange]);

  // 初始化
  useEffect(() => {
    // 拉取完整注册表（一次性）
    fetchEventTypeRegistry();
    fetchSubTypes('algorithm'); // 预热常用 chip 的子分类

    // 初始全量加载（event_type='all'）
    fetchCategories();
    fetchStats();
    fetchStatsByGranularity({ days: 7, granularity: 'day' });
    fetchHourlyStats();
    fetchCategoryStats();
    fetchEventTypeStats();
    fetchLogs();

    // 连接 WebSocket
    connectWebSocket();

    return () => {
      disconnectWebSocket();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 每 5 秒自动刷新时间桶 / 时段 / 事件类型 / 子分类统计
  useEffect(() => {
    const interval = setInterval(() => {
      const { days, granularity } = RANGE_MAP[timeRange];
      fetchStatsByGranularity({ days, event_type: queryParams.event_type, granularity });
      fetchHourlyStats(queryParams.event_type);
      fetchEventTypeStats();
      fetchSubTypeStats(queryParams.event_type);
    }, 5000);
    return () => clearInterval(interval);
  }, [fetchStatsByGranularity, fetchHourlyStats, fetchEventTypeStats, fetchSubTypeStats, queryParams.event_type, timeRange]);

  // 切换 timeRange 立即刷新趋势（V2 用 RANGE_MAP 查表）
  const setRange = useCallback((range: TimeRange) => {
    setTimeRange(range);
    const { days, granularity } = RANGE_MAP[range];
    fetchStatsByGranularity({ days, event_type: queryParams.event_type, granularity });
  }, [fetchStatsByGranularity, queryParams.event_type]);

  return {
    logs,
    categories,
    eventTypes,
    eventTypeRegistry,
    subTypeCache,
    stats,
    dailyStats,
    categoryStats,
    hourlyStats,
    eventTypeStats,
    subTypeStats,                   // V2 环形图联动
    loading,
    totalPages,
    total,
    wsConnected,
    queryParams,
    updateQuery,
    goToPage,
    refresh,
    fetchDailyStats,                // 向后兼容
    fetchStatsByGranularity,        // V2 主调用
    fetchHourlyStats,
    fetchEventTypeStats,
    fetchSubTypeStats,              // V2 环形图联动
    fetchSubTypes,
    timeRange,
    setRange,
    paused, setPaused,              // V2 真正暂停接收
    EVENT_TYPES: eventTypeRegistry  // 向后兼容旧 consumer
  };
};

export default useLogLogic;
