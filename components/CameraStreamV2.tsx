/**
 * CameraStreamV2 —— 阶段 2 重构的相机渲染组件
 *
 * 与旧 CameraStream.tsx 的差异（用户反馈重点）：
 *   - 使用 useCameraStream hook（createImageBitmap + rAF + latestFrame 槽位）
 *   - 渲染路径：ArrayBuffer → Blob → createImageBitmap → Canvas
 *   - 不再使用 <img>.src + img.onload（用户反馈：避免回调堆积、ObjectURL 内存泄漏）
 *   - 不再使用 ObjectURL（用户反馈：避免 GC 压力）
 *   - 仍可用 Blob 包装 ArrayBuffer（用户反馈：createImageBitmap 推荐入口）
 *   - decoding flag 避免并发堆积（用户反馈：单槽位 latestArrayBuffer）
 *   - cleanup reason 区分普通卸载与 switch-to-direct
 *   - binaryType = "arraybuffer"，Node → Browser 永远只发纯 JPEG
 *   - onmessage 区分 JSON 文本消息和 JPEG 二进制帧
 *
 * 视觉与旧组件保持一致（dark slate 底 + Live/Offline 角标 + 占位符）
 */

import React, { useMemo } from 'react';
import { CameraOff, Loader2 } from 'lucide-react';
import { useCameraStream } from '../hooks/useCameraStream';

interface CameraStreamV2Props {
  className?: string;
  fallbackImage?: string;
  cameraIndex?: number;
  cameraType?: 'webcam' | 'realsense';
  serial?: string;
  streamType?: 'color' | 'depth';
  /** 卸载时是否主动释放后端 worker（阶段 3 用于切直连模式） */
  releaseOnUnmount?: false | 'switch-to-direct';
}

const CameraStreamV2: React.FC<CameraStreamV2Props> = ({
  className,
  fallbackImage,
  cameraIndex = -1,
  cameraType = 'webcam',
  serial,
  streamType = 'color',
  releaseOnUnmount = false,
}) => {
  // 构造 WebSocket URL（与旧 CameraStream.tsx 完全一致，保证兼容）
  const wsUrl = useMemo(() => {
    if (cameraIndex < 0) return '';
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let url = `${protocol}//${window.location.host}/ws/camera?id=${cameraIndex}&type=${cameraType}`;
    if (cameraType === 'realsense' && serial) {
      url += `&serial=${serial}&stream=${streamType}`;
    }
    return url;
  }, [cameraIndex, cameraType, serial, streamType]);

  // 释放 payload（用于 HTTP 兜底）
  const releasePayload = useMemo(() => {
    if (releaseOnUnmount !== 'switch-to-direct') return undefined;
    if (cameraType === 'realsense' && serial) {
      return { type: 'realsense' as const, serial };
    }
    return { type: 'webcam' as const, index: cameraIndex };
  }, [releaseOnUnmount, cameraType, serial, cameraIndex]);

  const { canvasRef, status, fps, errorMessage } = useCameraStream({
    wsUrl,
    releaseOnUnmount,
    releasePayload,
  });

  const showPlaceholder = cameraIndex < 0;
  const isConnected = status === 'open';
  const isConnecting = status === 'connecting';
  // status === 'closed' || 'error' 时认为断流
  const isLive = isConnected;

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className || ''}`}>
      {showPlaceholder ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4">
          <CameraOff size={32} />
          <span className="text-xs font-black uppercase tracking-widest">请先选择相机</span>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            className="w-full h-full object-cover"
            aria-label="Camera Stream"
          />

          {/* 加载/占位层：仅在尚未收到第一帧时显示 */}
          {!isLive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4 pointer-events-none">
              {status === 'connecting' ? (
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

          {/* Live / Offline 角标 + 帧率 */}
          <div className="absolute top-4 right-4 flex items-center gap-2 px-3 py-1.5 bg-black/40 backdrop-blur-md rounded-full border border-white/10">
            <div className={`w-2 h-2 rounded-full ${isLive ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            <span className="text-[10px] font-black text-white uppercase tracking-widest">
              {isLive ? 'Live' : 'Offline'}
            </span>
            {isLive && fps > 0 && (
              <span className="text-[10px] font-bold text-white/70 tabular-nums">
                {fps}fps
              </span>
            )}
          </div>

          {/* 错误提示 */}
          {errorMessage && (
            <div className="absolute bottom-4 left-4 px-3 py-2 bg-rose-500/80 rounded-xl text-white text-xs font-black">
              {errorMessage}
            </div>
          )}
          {/* 保留 isConnecting 引用避免 TS 警告 */}
          {false && isConnecting && null}
        </>
      )}
    </div>
  );
};

export default CameraStreamV2;
