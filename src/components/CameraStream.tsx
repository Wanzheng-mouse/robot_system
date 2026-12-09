import React, { useEffect, useState, useRef, useCallback } from 'react';
import { CameraOff, Loader2 } from 'lucide-react';
import DemoCameraFeed from './DemoCameraFeed';

interface CameraStreamProps {
  className?: string;
  fallbackImage?: string;
  cameraIndex?: number;
  cameraType?: 'webcam' | 'realsense';
  serial?: string;
  streamType?: 'color' | 'depth';
  onRequestCamera?: () => void;
  demoWhenEmpty?: boolean;
  demoVariant?: 'global' | 'local';
}

const CameraStream: React.FC<CameraStreamProps> = ({
  className,
  fallbackImage,
  cameraIndex = -1,
  cameraType = 'webcam',
  serial,
  streamType = 'color',
  onRequestCamera,
  demoWhenEmpty = false,
  demoVariant = 'global'
}) => {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasReceivedFrameRef = useRef(false);

  const socketRef = useRef<WebSocket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const currentSrcRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frameTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldReconnectRef = useRef(true);

  const cleanupDataUrl = useCallback(() => {
    if (currentSrcRef.current) {
      try {
        URL.revokeObjectURL(currentSrcRef.current);
      } catch (e) {
        // ignore
      }
      currentSrcRef.current = null;
    }
  }, []);

  const handleFrame = useCallback((blob: Blob) => {
    const canvas = canvasRef.current;
    const img = imageRef.current;
    if (!canvas || !img) return;

    cleanupDataUrl();

    img.onload = null;
    img.onerror = null;

    const objectUrl = URL.createObjectURL(blob);
    currentSrcRef.current = objectUrl;
    img.src = objectUrl;

    img.onload = () => {
      if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        if (!hasReceivedFrameRef.current) {
          hasReceivedFrameRef.current = true;
          setIsConnected(true);
          setIsConnecting(false);
          setError(null);
          if (frameTimeoutRef.current) {
            clearTimeout(frameTimeoutRef.current);
            frameTimeoutRef.current = null;
          }
          const canvasEl = canvasRef.current;
          if (canvasEl) canvasEl.style.display = 'block';
        }
      }
    };

    img.onerror = () => {
      console.warn('[CameraStream] 帧加载失败，跳过');
      currentSrcRef.current = null;
      img.onload = null;
      img.onerror = null;
    };
  }, [cleanupDataUrl]);

  useEffect(() => {
    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
    const clearFrameTimer = () => {
      if (frameTimeoutRef.current !== null) {
        clearTimeout(frameTimeoutRef.current);
        frameTimeoutRef.current = null;
      }
    };

    if (cameraIndex < 0) {
      shouldReconnectRef.current = false;
      hasReceivedFrameRef.current = false;
      setIsConnected(false);
      setIsConnecting(false);
      setError(null);
      clearReconnectTimer();
      clearFrameTimer();
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      return;
    }

    shouldReconnectRef.current = true;
    hasReceivedFrameRef.current = false;
    setIsConnected(false);
    setIsConnecting(true);
    setError(null);
    cleanupDataUrl();

    // 根据相机类型构建 WebSocket URL
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let wsUrl = `${protocol}//${window.location.host}/ws/camera?id=${cameraIndex}&type=${cameraType}`;
    if (cameraType === 'realsense' && serial) {
      wsUrl += `&serial=${serial}&stream=${streamType}`;
    }

    const img = new Image();
    imageRef.current = img;

    const connect = () => {
      if (!shouldReconnectRef.current) return;

      console.log('[CameraStream] 正在连接 WebSocket:', wsUrl);
      const socket = new WebSocket(wsUrl);
      socket.binaryType = 'blob';
      socketRef.current = socket;

      socket.onopen = () => {
        console.log('[CameraStream] WebSocket 已连接，等待首帧...');
        setIsConnecting(true);
        setError(null);

        // 连接成功但长时间没有画面（例如相机被占用/驱动异常）
        clearFrameTimer();
        frameTimeoutRef.current = setTimeout(() => {
          if (!hasReceivedFrameRef.current) {
            setIsConnecting(false);
            setError('相机长时间无画面，请检查设备是否被占用或驱动异常');
          }
        }, 8000);
      };

      socket.onmessage = (event) => {
        try {
          // 后端状态消息（文本 JSON）
          if (typeof event.data === 'string') {
            try {
              const message = JSON.parse(event.data);
              if (message?.type === 'error' && typeof message.message === 'string') {
                setError(message.message);
              }
            } catch {
              // 忽略非 JSON 文本
            }
            return;
          }

          // 二进制 JPEG 帧
          if (event.data instanceof Blob) {
            handleFrame(event.data);
          } else if (event.data instanceof ArrayBuffer) {
            const blob = new Blob([event.data], { type: 'image/jpeg' });
            handleFrame(blob);
          }
        } catch (e) {
          console.error('[CameraStream] 帧处理失败:', e);
        }
      };

      socket.onclose = () => {
        setIsConnected(false);
        setIsConnecting(false);
        clearFrameTimer();
        if (socketRef.current === socket) {
          socketRef.current = null;
        }
        if (!shouldReconnectRef.current) return;
        console.log('[CameraStream] WebSocket 已断开，3秒后重连');
        clearReconnectTimer();
        reconnectTimerRef.current = setTimeout(connect, 3000);
      };

      socket.onerror = (err) => {
        console.error('[CameraStream] WebSocket 错误:', err);
        setIsConnecting(false);
        setError('连接失败');
      };
    };

    connect();

    return () => {
      // 关键：先禁止重连，再关闭 socket，避免 onclose 重新排一个无人清理的定时器
      shouldReconnectRef.current = false;
      clearReconnectTimer();
      clearFrameTimer();
      cleanupDataUrl();
      if (socketRef.current) {
        const socket = socketRef.current;
        socketRef.current = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [handleFrame, cleanupDataUrl, cameraIndex, cameraType, serial, streamType]);

  const showPlaceholder = cameraIndex < 0;

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
      {showPlaceholder ? (
        demoWhenEmpty ? (
          <div className="absolute inset-0">
            <DemoCameraFeed variant={demoVariant} />
            <div className="camera-demo-overlay absolute inset-x-0 bottom-0 p-3.5 flex items-end justify-between gap-3 bg-gradient-to-t from-slate-950/90 via-slate-950/25 to-transparent">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-300/20 text-[10px] font-black uppercase tracking-wider text-indigo-200">
                  演示画面 · 未连接真实相机
                </span>
                <p className="text-[11px] text-slate-300/70 mt-1.5">合成工位预览，不参与算法结果</p>
              </div>
              {onRequestCamera && (
                <button
                  type="button"
                  onClick={onRequestCamera}
                  className="ds-btn ds-btn-primary ds-btn-sm shrink-0"
                >
                  连接相机
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-5">
            <div className="rounded-[18px] px-6 py-5 flex flex-col items-center gap-2 text-center max-w-[260px] bg-white/[0.08] border border-white/15 shadow-2xl shadow-black/30 backdrop-blur-xl">
              <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/10 flex items-center justify-center text-white/70">
                <CameraOff size={20} />
              </div>
              <span className="text-sm font-black text-white">尚未选择相机</span>
              <span className="text-xs text-white/60 leading-relaxed">选择相机后即可开始实时预览</span>
              {onRequestCamera && (
                <button
                  type="button"
                  onClick={onRequestCamera}
                  className="ds-btn ds-btn-primary ds-btn-sm mt-1"
                >
                  选择相机
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="w-full h-full object-cover hidden"
          />

          {!hasReceivedFrameRef.current && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4">
              {isConnecting ? (
                <>
                  <Loader2 className="animate-spin" size={32} />
                  <span className="text-xs font-black uppercase tracking-widest">正在获取视频流...</span>
                </>
              ) : fallbackImage ? (
                <img
                  src={fallbackImage}
                  className="w-full h-full object-cover opacity-40"
                  alt="Camera Fallback"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <>
                  <CameraOff size={32} />
                  <span className="text-xs font-black uppercase tracking-widest">摄像头未连接</span>
                </>
              )}
            </div>
          )}

          <div className="absolute top-4 right-4 flex items-center gap-2 px-3 py-1.5 bg-black/40 backdrop-blur-md rounded-full border border-white/10">
            <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : isConnecting ? 'bg-amber-400 animate-pulse' : 'bg-rose-500'}`} />
            <span className="text-[10px] font-black text-white uppercase tracking-widest">
              {isConnected ? 'Live' : isConnecting ? '连接中' : 'Offline'}
            </span>
          </div>

          {error && (
            <div className="absolute bottom-4 left-4 px-3 py-2 bg-rose-500/80 rounded-xl text-white text-xs font-black">
              {error}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default CameraStream;
