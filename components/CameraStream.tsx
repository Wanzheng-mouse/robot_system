import React, { useEffect, useState, useRef, useCallback } from 'react';
import { CameraOff, Loader2 } from 'lucide-react';

interface CameraStreamProps {
  className?: string;
  fallbackImage?: string;
  cameraIndex?: number;
  cameraType?: 'webcam' | 'realsense';
  serial?: string;
  streamType?: 'color' | 'depth';
}

const CameraStream: React.FC<CameraStreamProps> = ({
  className,
  fallbackImage,
  cameraIndex = -1,
  cameraType = 'webcam',
  serial,
  streamType = 'color'
}) => {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasReceivedFrameRef = useRef(false);

  const socketRef = useRef<WebSocket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const currentSrcRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    if (cameraIndex < 0) {
      hasReceivedFrameRef.current = false;
      setIsConnected(false);
      setError(null);
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      return;
    }

    hasReceivedFrameRef.current = false;
    setIsConnected(false);
    cleanupDataUrl();

    // 根据相机类型构建 WebSocket URL
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let wsUrl = `${protocol}//${window.location.host}/ws/camera?id=${cameraIndex}&type=${cameraType}`;
    if (cameraType === 'realsense' && serial) {
      wsUrl += `&serial=${serial}&stream=${streamType}`;
    }

    const img = new Image();
    imageRef.current = img;

    let isActive = true;

    const connect = () => {
      if (!isActive) return;

      console.log('[CameraStream] 正在连接 WebSocket:', wsUrl);
      const socket = new WebSocket(wsUrl);
      socket.binaryType = 'blob';
      socketRef.current = socket;

      socket.onopen = () => {
        if (!isActive || socketRef.current !== socket) {
          socket.close();
          return;
        }
        console.log('[CameraStream] WebSocket 已连接');
        setIsConnected(true);
        setError(null);
      };

      socket.onmessage = (event) => {
        if (!isActive || socketRef.current !== socket) return;
        try {
          // 直接接收二进制JPEG数据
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
        if (!isActive || socketRef.current !== socket) return;
        console.log('[CameraStream] WebSocket 已断开，3秒后重连');
        setIsConnected(false);
        reconnectTimerRef.current = setTimeout(connect, 3000);
      };

      socket.onerror = (err) => {
        if (!isActive || socketRef.current !== socket) return;
        console.error('[CameraStream] WebSocket 错误:', err);
        setError('连接失败');
      };
    };

    connectTimerRef.current = setTimeout(connect, 50);

    return () => {
      isActive = false;
      if (connectTimerRef.current !== null) {
        clearTimeout(connectTimerRef.current);
        connectTimerRef.current = null;
      }
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      cleanupDataUrl();
      if (socketRef.current) {
        const socket = socketRef.current;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        } else if (socket.readyState === WebSocket.CONNECTING) {
          socket.onopen = () => socket.close();
        }
        socketRef.current = null;
      }
    };
  }, [handleFrame, cleanupDataUrl, cameraIndex, cameraType, serial, streamType]);

  const showPlaceholder = cameraIndex < 0;

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
      {showPlaceholder ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4">
          <CameraOff size={32} />
          <span className="text-xs font-black uppercase tracking-widest">请先选择相机</span>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="w-full h-full object-cover hidden"
          />

          {!hasReceivedFrameRef.current && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4">
              {isConnected ? (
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
            <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            <span className="text-[10px] font-black text-white uppercase tracking-widest">
              {isConnected ? 'Live' : 'Offline'}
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
