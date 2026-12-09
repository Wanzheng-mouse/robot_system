import { useCallback, useEffect, useRef, useState } from 'react';

export interface RobotAlarm {
  code: string;
  message: string;
  level: string;
  ts: string;
}

/**
 * 机器人安全状态：通过 /ws/robot 实时订阅状态与告警。
 * 断线自动重连；组件卸载时清理。
 */
export const useRobotSafety = () => {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [estop, setEstop] = useState(false);
  const [alarm, setAlarm] = useState<RobotAlarm | null>(null);
  const [state, setState] = useState<any>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closedRef = useRef(false);

  useEffect(() => {
    closedRef.current = false;

    const applyState = (payload: any) => {
      if (!payload) return;
      setState(payload);
      setConnected(Boolean(payload.connected));
      setEstop(Boolean(payload.estop));
      // 守护进程自动重启/断线恢复后，清掉对应的瞬时告警，避免横幅长期停留
      if (payload.connected && !payload.estop) {
        setAlarm((prev) => (
          prev && ['ROBOT_DAEMON_DOWN', 'ROBOT_DISCONNECTED', 'ROBOT_WATCHDOG'].includes(prev.code)
            ? null
            : prev
        ));
      }
    };

    const handleMessage = (event: MessageEvent) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'state') {
          applyState(msg.payload);
        } else if (msg.type === 'hello') {
          applyState(msg.payload?.state);
        } else if (msg.type === 'alarm') {
          const payload = msg.payload || {};
          setAlarm({
            code: payload.code || 'ROBOT_ALARM',
            message: payload.message || '机器人安全告警',
            level: payload.level || 'critical',
            ts: payload.ts || new Date().toISOString()
          });
          if (payload.code === 'ESTOP_TRIGGERED') setEstop(true);
          if (payload.code === 'ROBOT_DISCONNECTED' || payload.code === 'ROBOT_DAEMON_DOWN') {
            setConnected(false);
          }
        }
      } catch {
        /* ignore non-JSON */
      }
    };

    const connect = () => {
      if (closedRef.current) return;
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = new WebSocket(`${protocol}//${window.location.host}/ws/robot`);
        socketRef.current = socket;

        socket.onopen = () => setWsConnected(true);
        socket.onmessage = handleMessage;
        socket.onerror = () => {
          try { socket.close(); } catch { /* ignore */ }
        };
        socket.onclose = () => {
          setWsConnected(false);
          socketRef.current = null;
          if (!closedRef.current) {
            retryTimerRef.current = setTimeout(connect, 1500);
          }
        };
      } catch {
        retryTimerRef.current = setTimeout(connect, 1500);
      }
    };

    connect();

    return () => {
      closedRef.current = true;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (socketRef.current) {
        try { socketRef.current.close(); } catch { /* ignore */ }
        socketRef.current = null;
      }
    };
  }, []);

  const clearAlarm = useCallback(() => setAlarm(null), []);

  return { connected, estop, alarm, state, wsConnected, clearAlarm };
};
