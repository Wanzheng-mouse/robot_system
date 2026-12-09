import { useState, useEffect, useRef, useCallback } from 'react';
import type { LogEntry } from './useLogLogic';

// ============================================
// 类型定义
// ============================================
export type MessageCategory = 'all' | 'alarm' | 'task' | 'system';

export interface UseMessageCenterOptions {
  isOpen: boolean;
  onNewUnread?: (entry: LogEntry) => void;
  maxItems?: number;
}

export interface UseMessageCenterReturn {
  messages: LogEntry[];
  filteredMessages: LogEntry[];
  unreadCount: number;
  activeTab: MessageCategory;
  setActiveTab: (t: MessageCategory) => void;
  wsConnected: boolean;
  loading: boolean;
  error: string | null;
  lastReadMessageAt: string;
  markAllRead: () => void;
  clearAll: () => void;
  refresh: () => Promise<void>;
}

// ============================================
// 常量
// ============================================
const STORAGE_KEY = 'lastReadMessageAt';
const VISIBLE_LEVELS = new Set<LogEntry['level']>(['warn', 'error']);
const DEFAULT_MAX = 50;
const RECONNECT_DELAY = 5000;
const WS_URL = (() => {
  const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost';
  return `${protocol}//${host}/ws/logs?event_type=alarm,task,system`;
})();

const safeGetStorage = (): string | null => {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
};
const safeSetStorage = (val: string): void => {
  try { localStorage.setItem(STORAGE_KEY, val); } catch { /* noop */ }
};

// ============================================
// Hook 实现
// ============================================
export function useMessageCenter(opts: UseMessageCenterOptions): UseMessageCenterReturn {
  const { isOpen, onNewUnread, maxItems = DEFAULT_MAX } = opts;
  const [messages, setMessages] = useState<LogEntry[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeTab, setActiveTab] = useState<MessageCategory>('all');
  const [wsConnected, setWsConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastReadMessageAt, setLastReadMessageAt] = useState<string>(
    () => safeGetStorage() || new Date(0).toISOString()
  );

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const isOpenRef = useRef(isOpen);
  const onNewUnreadRef = useRef(onNewUnread);
  const hasFetchedRef = useRef(false);

  // 同步 ref 避免闭包过期
  useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);
  useEffect(() => { onNewUnreadRef.current = onNewUnread; }, [onNewUnread]);

  // ---- WebSocket 接入 ----
  useEffect(() => {
    let cancelled = false;

    const scheduleReconnect = () => {
      if (cancelled) return;
      if (reconnectTimerRef.current !== null) return;
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, RECONNECT_DELAY);
    };

    const connect = () => {
      if (cancelled) return;
      try {
        const ws = new WebSocket(WS_URL);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) { ws.close(); return; }
          setWsConnected(true);
        };
        ws.onerror = () => setWsConnected(false);
        ws.onclose = () => {
          setWsConnected(false);
          scheduleReconnect();
        };
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg?.type !== 'log' || !msg.data) return;
            const entry: LogEntry = msg.data;
            if (!VISIBLE_LEVELS.has(entry.level)) return;

            setMessages(prev => {
              if (prev.some(p => p.id === entry.id)) return prev;
              return [entry, ...prev].slice(0, maxItems);
            });

            // 仅在抽屉关闭时累加未读 + 触发回调
            if (!isOpenRef.current) {
              setUnreadCount(c => c + 1);
              onNewUnreadRef.current?.(entry);
            }
          } catch { /* 忽略解析错误 */ }
        };
      } catch {
        setWsConnected(false);
        scheduleReconnect();
      }
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [maxItems]);

  // ---- 历史拉取（仅首次打开抽屉时自动调用） ----
  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = `/api/logs?event_type=alarm,task,system&level=warn,error&pageSize=10&sort=timestamp&order=desc`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const history: LogEntry[] = Array.isArray(data?.data) ? data.data : [];
      setMessages(prev => {
        const map = new Map<number, LogEntry>();
        prev.forEach(p => map.set(p.id, p));
        history.forEach(p => map.set(p.id, p));
        return Array.from(map.values())
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, maxItems);
      });
      hasFetchedRef.current = true;
    } catch (e: any) {
      setError('拉取历史消息失败');
    } finally {
      setLoading(false);
    }
  }, [maxItems]);

  // 抽屉首次打开时拉取历史
  useEffect(() => {
    if (isOpen && !hasFetchedRef.current) {
      refresh();
    }
  }, [isOpen, refresh]);

  // ---- 抽屉打开 → 清未读 + 写时间戳 ----
  useEffect(() => {
    if (isOpen) {
      setUnreadCount(0);
      const now = new Date().toISOString();
      setLastReadMessageAt(now);
      safeSetStorage(now);
    }
  }, [isOpen]);

  // ---- 操作 ----
  const markAllRead = useCallback(() => {
    setUnreadCount(0);
    const now = new Date().toISOString();
    setLastReadMessageAt(now);
    safeSetStorage(now);
  }, []);

  const clearAll = useCallback(() => {
    setMessages([]);
  }, []);

  // ---- Tab 过滤 ----
  const filteredMessages = activeTab === 'all'
    ? messages
    : messages.filter(m => m.event_type === activeTab);

  return {
    messages,
    filteredMessages,
    unreadCount,
    activeTab,
    setActiveTab,
    wsConnected,
    loading,
    error,
    lastReadMessageAt,
    markAllRead,
    clearAll,
    refresh,
  };
}
