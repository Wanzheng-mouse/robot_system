/**
 * useCameraStream —— 相机 WS 订阅 hook（阶段 2 重构版本）
 *
 * 与旧 CameraStream.tsx 的差异（用户反馈重点）：
 *   1. binaryType = "arraybuffer"，不再用 Blob+ObjectURL
 *   2. 不再使用 <img>.src + img.onload 渲染路径
 *   3. 仍用 Blob 包装 ArrayBuffer，再交给 createImageBitmap 解码
 *   4. **避免并发堆积**：onmessage 不立即解码，只保存 latestArrayBuffer
 *      rAF 中判断 !decoding 时才解码；解码中 latestArrayBuffer 持续被覆盖
 *   5. 维护 latestBitmap 单槽位，新 bitmap 到达先 close 旧 bitmap
 *   6. drawImage 后立即 bitmap.close()，避免 GPU 内存膨胀
 *   7. onmessage 区分 JSON 文本消息和 JPEG 二进制帧（控制消息不解码）
 *   8. cleanup reason 区分普通卸载（false）与 switch-to-direct（主动释放）
 *   9. Node → Browser 永远只发裸 JPEG，前端不解析 4B 长度头
 *
 * 解码链路：ArrayBuffer → Blob → createImageBitmap → Canvas
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';

export type ConnectionStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface UseCameraStreamOpts {
  /** 完整 WebSocket URL（含查询参数） */
  wsUrl: string;
  /** 是否暂停接收（true 时不连接 WS） */
  paused?: boolean;
  /**
   * 卸载时是否主动释放后端 worker
   * - false: 普通卸载（页面刷新 / 切路由 / 热更新），走 idleKillMs 防抖
   * - "switch-to-direct": 后端 → 直连切换，主动释放（主流程在 WS close handler）
   */
  releaseOnUnmount?: false | 'switch-to-direct';
  /** 相机元信息，用于主动 release 时调用 HTTP 兜底接口 */
  releasePayload?: {
    type: 'webcam' | 'realsense';
    index?: number;
    serial?: string;
  };
  /** 每隔 N 帧触发 onStats 回调（默认 30） */
  statsEveryNFrames?: number;
  /** 状态/帧率回调 */
  onStats?: (fps: number, frames: number) => void;
}

export interface CameraStreamHandle {
  canvasRef: React.RefObject<HTMLCanvasElement>;
  status: ConnectionStatus;
  fps: number;
  frames: number;
  errorMessage: string | null;
}

export function useCameraStream(opts: UseCameraStreamOpts): CameraStreamHandle {
  const {
    wsUrl,
    paused = false,
    releaseOnUnmount = false,
    releasePayload,
    statsEveryNFrames = 30,
    onStats,
  } = opts;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const [frames, setFrames] = useState(0);

  // 用 ref 缓存 onStats，避免重渲染
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;

  useEffect(() => {
    if (paused) {
      setStatus('closed');
      return;
    }
    if (!wsUrl) {
      setStatus('error');
      setErrorMessage('WebSocket URL 为空');
      return;
    }

    // ===== 内部 ref 状态（避免触发 React 重渲染） =====
    const stopRef = { current: false };
    const wsRef: { current: WebSocket | null } = { current: null };
    const latestArrayBufferRef: { current: ArrayBuffer | null } = { current: null };
    const latestBitmapRef: { current: ImageBitmap | null } = { current: null };
    const decodingRef = { current: false };
    let rafId = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    // 帧率统计
    let framesSinceLastStat = 0;
    let lastStatTime = performance.now();

    function cleanupBitmap(): void {
      const bmp = latestBitmapRef.current;
      if (bmp) {
        try { bmp.close(); } catch { /* ignore */ }
        latestBitmapRef.current = null;
      }
    }

    function releaseWorkerHttp(): void {
      if (!releasePayload) return;
      // 兜底：300ms 后若仍未释放，再调 HTTP release
      setTimeout(() => {
        try {
          fetch('/api/cameras/release', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(releasePayload),
          }).catch(() => { /* ignore */ });
        } catch { /* ignore */ }
      }, 300);
    }

    /** rAF 渲染循环：仅当 !decoding 且有最新帧时解码 */
    async function renderLoop(): Promise<void> {
      if (stopRef.current) return;
      rafId = requestAnimationFrame(renderLoop);

      if (decodingRef.current) return;        // 上一帧还没解完，跳过
      if (!latestArrayBufferRef.current) return;

      const frame = latestArrayBufferRef.current;
      latestArrayBufferRef.current = null;    // 立即清空槽位（避免堆积）
      decodingRef.current = true;

      try {
        const blob = new Blob([frame], { type: 'image/jpeg' });
        const bitmap = await createImageBitmap(blob);

        if (stopRef.current) {
          bitmap.close();
          return;
        }

        // 关闭旧 bitmap，再换新（用户反馈：单槽位）
        cleanupBitmap();
        latestBitmapRef.current = bitmap;

        // 绘制到 canvas
        const canvas = canvasRef.current;
        if (canvas) {
          // 首次或尺寸变化时调整 canvas（避免每帧重设）
          if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
          if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0);
          }
        }

        // 帧率统计
        framesSinceLastStat += 1;
        const now = performance.now();
        if (now - lastStatTime >= 1_000) {
          const currentFps = Math.round(
            (framesSinceLastStat * 1_000) / (now - lastStatTime)
          );
          setFps(currentFps);
          setFrames((f) => {
            const next = f + framesSinceLastStat;
            if (onStatsRef.current && framesSinceLastStat > 0) {
              if (next % statsEveryNFrames < framesSinceLastStat) {
                try { onStatsRef.current(currentFps, next); } catch { /* ignore */ }
              }
            }
            return next;
          });
          framesSinceLastStat = 0;
          lastStatTime = now;
        }
      } catch (err) {
        // 静默：解码失败时下次帧会覆盖
        console.warn('[useCameraStream] 解码失败:', err);
      } finally {
        decodingRef.current = false;
      }
    }

    function connect(): void {
      if (stopRef.current) return;
      setStatus('connecting');
      setErrorMessage(null);

      const socket = new WebSocket(wsUrl);
      socket.binaryType = 'arraybuffer';   // 用户反馈：直接拿 ArrayBuffer
      wsRef.current = socket;

      socket.onopen = () => {
        if (stopRef.current || wsRef.current !== socket) {
          socket.close();
          return;
        }
        setStatus('open');
        setErrorMessage(null);
        // 启动渲染循环
        rafId = requestAnimationFrame(renderLoop);
      };

      socket.onmessage = (event) => {
        if (stopRef.current || wsRef.current !== socket) return;

        // 关键：Node → Browser 同时存在 binary（JPEG）和 text（JSON 控制消息）
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data) as { type?: string; [k: string]: unknown };
            if (msg.type === 'error') {
              setErrorMessage(typeof msg.message === 'string' ? msg.message : '相机错误');
            } else if (msg.type === 'ready') {
              // 元信息：可在此处打印或处理
            }
          } catch (err) {
            console.warn('[useCameraStream] 无效控制消息:', err);
          }
          return;
        }

        // binary 帧：仅保存 latestArrayBuffer，不立即解码
        if (event.data instanceof ArrayBuffer) {
          latestArrayBufferRef.current = event.data;
        } else if (event.data instanceof Blob) {
          // 防御：理论上 binaryType='arraybuffer' 不会是 Blob
          event.data.arrayBuffer().then((buf) => {
            if (!stopRef.current && wsRef.current === socket) {
              latestArrayBufferRef.current = buf;
            }
          });
        }
      };

      socket.onerror = () => {
        if (stopRef.current || wsRef.current !== socket) return;
        setStatus('error');
        setErrorMessage('WebSocket 连接错误');
      };

      socket.onclose = (event) => {
        if (stopRef.current || wsRef.current !== socket) return;
        setStatus('closed');
        // 主动切直连时不自动重连；其他情况 3s 后重连
        if (releaseOnUnmount !== 'switch-to-direct') {
          reconnectTimer = setTimeout(() => {
            if (!stopRef.current) connect();
          }, 3_000);
        }
      };
    }

    connect();

    return () => {
      stopRef.current = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (reconnectTimer) clearTimeout(reconnectTimer);

      // 主动切直连：提前发控制消息（最可靠）
      const socket = wsRef.current;
      if (releaseOnUnmount === 'switch-to-direct' && socket) {
        try {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'switch-to-direct' }));
          }
        } catch { /* ignore */ }
        try {
          socket.close(1000, 'switch-to-direct');
        } catch { /* ignore */ }
        // HTTP 兜底
        releaseWorkerHttp();
      } else if (socket) {
        // 普通卸载：直接关闭（后端走 idleKillMs 防抖）
        try {
          if (socket.readyState === WebSocket.OPEN ||
              socket.readyState === WebSocket.CONNECTING) {
            socket.close(1000, 'unmount');
          }
        } catch { /* ignore */ }
      }

      cleanupBitmap();
      latestArrayBufferRef.current = null;
      wsRef.current = null;
    };
  }, [wsUrl, paused, releaseOnUnmount, releasePayload, statsEveryNFrames]);

  return useMemo(
    () => ({ canvasRef, status, fps, frames, errorMessage }),
    [status, fps, frames, errorMessage]
  );
}
