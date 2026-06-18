/**
 * useBrowserCamera —— 浏览器原生 getUserMedia 封装 hook（阶段 3 引入）
 *
 * 与 useCameraStream 的核心差异：
 *   - useCameraStream 走 WebSocket + createImageBitmap + rAF 链路
 *   - useBrowserCamera 走 navigator.mediaDevices.getUserMedia + <video> 链路
 *   - 延迟 < 50ms（vs 后端 100-200ms）；CPU 占用 ~0（vs 后端跑 Python + Node 解析）
 *   - 直连无 fps 角标（浏览器原生播放，无法从外部采样帧率）
 *
 * 设计要点（用户反馈重点）：
 *   1. **cleanup 同步释放设备**（用户反馈重点）：必须 stream.getTracks().forEach(t => t.stop())
 *      否则浏览器一直占着设备，下次切到后端 OpenCV 会失败
 *   2. **React 18 strict mode 防护**：开发模式 useEffect 双调用，需 stoppedRef / cancelled 防止
 *      第一次 effect 创建的 stream 被第二次 effect 的 cleanup 提前 stop
 *   3. **deviceId 变化时必须重启 getUserMedia**：不能在旧 stream 上换 trackId，驱动会乱
 *   4. **错误友好提示**：NotFoundError / NotAllowedError / NotReadableError 各对应不同文案
 *   5. **暂停支持**：paused=true 时不调 getUserMedia，且立刻清理
 */

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';

export type BrowserCameraStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

export interface UseBrowserCameraOpts {
  /** 浏览器 deviceId（来自 enumerateDevices） */
  deviceId?: string;
  /** 是否暂停（true 时不调 getUserMedia，且立刻释放已持有的 stream） */
  paused?: boolean;
  /** 自定义视频约束（默认 {video: { deviceId: { exact } } }） */
  constraints?: MediaStreamConstraints;
}

export interface UseBrowserCameraHandle {
  videoRef: React.RefObject<HTMLVideoElement>;
  status: BrowserCameraStatus;
  errorMessage: string | null;
  /** 当前持有的 MediaStream（测试 / 调试用） */
  stream: MediaStream | null;
  /** 主动停止（外部触发，例如切换 mode） */
  stop: () => void;
}

/**
 * 把 DOMException 映射到友好中文提示
 */
function describeGetUserMediaError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotFoundError':
        return '未找到指定摄像头（可能被拔出）';
      case 'NotAllowedError':
        return '用户拒绝了摄像头权限';
      case 'NotReadableError':
        return '摄像头被其他程序占用（其他 Tab / 虚拟相机软件）';
      case 'OverconstrainedError':
        return '设备不支持请求的分辨率/帧率';
      case 'SecurityError':
        return '浏览器安全策略禁止访问摄像头（非 HTTPS 或非 localhost）';
      case 'AbortError':
        return '摄像头启动被中断';
      default:
        return `摄像头错误：${err.message || err.name}`;
    }
  }
  if (err instanceof Error) return err.message;
  return '未知摄像头错误';
}

export function useBrowserCamera(opts: UseBrowserCameraOpts): UseBrowserCameraHandle {
  const { deviceId, paused = false, constraints } = opts;

  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<BrowserCameraStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);

  // 内部 ref：避免触发重渲染
  const streamRef = useRef<MediaStream | null>(null);
  const stoppedRef = useRef<boolean>(false); // 严格模式双调用防护

  /** 同步释放当前持有的 stream（用户反馈重点） */
  const stopStream = useCallback(() => {
    const s = streamRef.current;
    if (s) {
      try {
        s.getTracks().forEach((t) => {
          try { t.stop(); } catch { /* ignore */ }
        });
      } catch {
        // ignore
      }
      streamRef.current = null;
      setStream(null);
    }
    // 清空 video srcObject
    const v = videoRef.current;
    if (v) {
      try { v.srcObject = null; } catch { /* ignore */ }
    }
  }, []);

  /** 暴露给外部的主动 stop（用于外部触发模式切换） */
  const stop = useCallback(() => {
    stoppedRef.current = true;
    stopStream();
    setStatus('closed');
  }, [stopStream]);

  useEffect(() => {
    // 暂停 / 缺 deviceId：不调 getUserMedia，立刻清理
    if (paused || !deviceId) {
      stoppedRef.current = true;
      stopStream();
      setStatus(paused ? 'closed' : 'idle');
      setErrorMessage(null);
      return;
    }

    stoppedRef.current = false;
    setStatus('connecting');
    setErrorMessage(null);

    let cancelled = false;

    // 构造约束：默认 { video: { deviceId: { exact } } }
    const effectiveConstraints: MediaStreamConstraints = constraints ?? {
      video: { deviceId: { exact: deviceId } },
      audio: false,
    };

    (async () => {
      try {
        // 浏览器能力兜底
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new DOMException('getUserMedia not supported', 'NotSupportedError');
        }

        const s = await navigator.mediaDevices.getUserMedia(effectiveConstraints);

        // effect 已被清理 / 被 stop() / 被新 effect 覆盖
        if (cancelled || stoppedRef.current) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = s;
        setStream(s);
        setStatus('open');
        setErrorMessage(null);

        // 把 stream 挂到 <video>.srcObject
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          // autoplay muted playsInline 在 JSX 已声明；这里触发 play 防止某些浏览器策略
          v.play().catch(() => { /* ignore autoplay 错误 */ });
        }
      } catch (err) {
        if (cancelled || stoppedRef.current) return;
        setStatus('error');
        setErrorMessage(describeGetUserMediaError(err));
        // 注意：失败时不要 stopStream（没持有 stream）
      }
    })();

    return () => {
      // cleanup：同步释放设备（用户反馈重点）
      cancelled = true;
      stoppedRef.current = true;
      stopStream();
    };
  }, [deviceId, paused, constraints, stopStream]);

  return useMemo(
    () => ({ videoRef, status, errorMessage, stream, stop }),
    [status, errorMessage, stream, stop]
  );
}
