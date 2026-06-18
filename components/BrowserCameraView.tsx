/**
 * BrowserCameraView —— 浏览器原生 getUserMedia 直连渲染组件（阶段 3 引入）
 *
 * 与 CameraStreamV2 的核心差异：
 *   - CameraStreamV2：WebSocket → ArrayBuffer → Blob → createImageBitmap → Canvas
 *   - BrowserCameraView：getUserMedia → MediaStream → <video>.srcObject（浏览器原生播放）
 *
 * 优势：
 *   - 延迟 < 50ms（vs 后端 100-200ms）
 *   - CPU 占用 ~0（vs 后端跑 Python + Node 解析 + WS 转发）
 *   - 不依赖后端 worker 进程
 *
 * 限制：
 *   - 无 fps 角标（<video> 浏览器原生播放，无法从外部采样帧率）
 *   - 仅支持 browser-webcam / opencv-webcam（RealSense / Orbbec / HikRobot 需走 SDK，必须后端）
 *
 * 视觉与 CameraStreamV2 保持一致（dark slate 底 + Live/Offline 角标 + 错误提示），
 * 这样 mode 切换时观感差异最小。
 */

import React, { useEffect, useState } from 'react';
import { CameraOff, Loader2 } from 'lucide-react';
import { useBrowserCamera } from '../hooks/useBrowserCamera';

interface BrowserCameraViewProps {
  className?: string;
  fallbackImage?: string;
  /** 浏览器 deviceId（来自 enumerateDevices） */
  deviceId?: string;
  /** 暂停（卸载 / 模式切换时为 true） */
  paused?: boolean;
}

const BrowserCameraView: React.FC<BrowserCameraViewProps> = ({
  className,
  fallbackImage,
  deviceId,
  paused = false,
}) => {
  const { videoRef, status, errorMessage } = useBrowserCamera({ deviceId, paused });

  const showPlaceholder = !deviceId;
  const isLive = status === 'open';
  const isConnecting = status === 'connecting';

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className || ''}`}>
      {showPlaceholder ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4">
          <CameraOff size={32} />
          <span className="text-xs font-black uppercase tracking-widest">请先选择相机</span>
        </div>
      ) : (
        <>
          {/* 主视频元素：浏览器原生播放 */}
          <video
            ref={videoRef}
            className="w-full h-full object-cover"
            autoPlay
            muted
            playsInline
            aria-label="Camera Stream (Direct)"
          />

          {/* 加载/占位层：仅在尚未连上设备时显示 */}
          {!isLive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 gap-4 pointer-events-none">
              {isConnecting || status === 'idle' ? (
                <>
                  <Loader2 className="animate-spin" size={32} />
                  <span className="text-xs font-black uppercase tracking-widest">
                    正在连接摄像头...
                  </span>
                </>
              ) : status === 'error' ? (
                // 错误时显示具体错误信息（fallback 图被遮住）
                <>
                  <CameraOff size={32} className="text-rose-500" />
                  <span className="text-xs font-black uppercase tracking-widest text-rose-400">
                    摄像头未连接
                  </span>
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

          {/* Live / Offline 角标（与 CameraStreamV2 视觉一致） */}
          <div className="absolute top-4 right-4 flex items-center gap-2 px-3 py-1.5 bg-black/40 backdrop-blur-md rounded-full border border-white/10">
            <div
              className={`w-2 h-2 rounded-full ${
                isLive ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
              }`}
            />
            <span className="text-[10px] font-black text-white uppercase tracking-widest">
              {isLive ? 'Live' : 'Offline'}
            </span>
            {/* 直连模式无 fps 角标（<video> 浏览器原生播放无法外部采样帧率） */}
            {/* 占位保留一个 ⚡ 标识区分模式 */}
            {isLive && (
              <span className="text-[10px] font-bold text-emerald-300/80 uppercase tracking-widest">
                ⚡
              </span>
            )}
          </div>

          {/* 错误提示（与 CameraStreamV2 一致，左下角） */}
          {errorMessage && (
            <div className="absolute bottom-4 left-4 px-3 py-2 bg-rose-500/80 rounded-xl text-white text-xs font-black max-w-[80%]">
              {errorMessage}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default BrowserCameraView;
