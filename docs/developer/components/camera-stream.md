# 相机视频流组件

本文档说明当前阶段下所有相机渲染相关组件与 hook 的 API。当前已上线组件为 **阶段 2 重构版本 + 阶段 3 直连模式**，旧 `CameraStream.tsx`（Blob + ObjectURL + onload 渲染）已废弃，仅保留做版本存档。

## 组件总览

| 组件 / Hook | 阶段 | 职责 |
|---|---|---|
| [components/CameraStreamV2.tsx](../../../components/CameraStreamV2.tsx) | 2 | 后端模式：Canvas 渲染（`createImageBitmap + rAF`） |
| [components/BrowserCameraView.tsx](../../../components/BrowserCameraView.tsx) | 3 | 直连模式：`<video>` 渲染（`getUserMedia`） |
| [components/CameraSourcePicker.tsx](../../../components/CameraSourcePicker.tsx) | 3 | ⚡直连 / 🐍后端 模式选择器 |
| [components/CameraStream.tsx](../../../components/CameraStream.tsx) | 旧 | 已废弃，保留做版本存档 |
| [hooks/useCameraStream.ts](../../../hooks/useCameraStream.ts) | 2 | WS 订阅 hook：ArrayBuffer → createImageBitmap |
| [hooks/useBrowserCamera.ts](../../../hooks/useBrowserCamera.ts) | 3 | `getUserMedia` 封装 hook |

---

## 一、`CameraStreamV2`

### 1.1 概述

后端模式渲染组件，封装 `useCameraStream` hook。在 MonitorView 的 4 处相机集成中作为后端模式分支使用（视频子页 2 处 + 算法子页 2 处）。

**文件位置**：`components/CameraStreamV2.tsx`

**依赖 hook**：`useCameraStream`

### 1.2 Props 接口

```typescript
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
```

| 属性 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `cameraIndex` | `number` | `-1` | 相机索引（`< 0` 时显示"请先选择相机"占位） |
| `cameraType` | `'webcam' \| 'realsense'` | `'webcam'` | 相机类型 |
| `serial` | `string` | `undefined` | RealSense 序列号 |
| `streamType` | `'color' \| 'depth'` | `'color'` | 流类型 |
| `className` | `string` | `''` | 容器额外 CSS 类 |
| `fallbackImage` | `string` | `undefined` | 加载中 fallback 图片 URL |
| `releaseOnUnmount` | `false \| 'switch-to-direct'` | `false` | `false` = 普通卸载走 idleKillMs；`'switch-to-direct'` = 主动释放 worker（主流程 WS close handler） |

### 1.3 WebSocket URL 构造

```typescript
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
let url = `${protocol}//${window.location.host}/ws/camera?id=${cameraIndex}&type=${cameraType}`;
if (cameraType === 'realsense' && serial) {
  url += `&serial=${serial}&stream=${streamType}`;
}
```

### 1.4 releasePayload 派生（HTTP 兜底用）

```typescript
const releasePayload = useMemo(() => {
  if (releaseOnUnmount !== 'switch-to-direct') return undefined;
  if (cameraType === 'realsense' && serial) {
    return { type: 'realsense' as const, serial };
  }
  return { type: 'webcam' as const, index: cameraIndex };
}, [releaseOnUnmount, cameraType, serial, cameraIndex]);
```

### 1.5 UI/UX 设计

视觉与旧组件保持一致：
- **容器**：`bg-slate-900 overflow-hidden`
- **Canvas**：`w-full h-full object-cover`
- **Live / Offline 角标**：右上角，含 `bg-emerald-500` 或 `bg-rose-500` 圆点 + `Live/Offline` 大写小字 + fps
- **加载占位**：未收到第一帧时显示 `Loader2 + 正在获取视频流...`
- **错误提示**：`errorMessage` 非空时左下角红条

### 1.6 注意事项

- `cameraIndex < 0` 时只显示"请先选择相机"占位，不创建 WS 连接
- `releaseOnUnmount='switch-to-direct'` 触发主动释放（详见 `useCameraStream` 的 cleanup 逻辑）
- 视觉稳定：阶段 2 重构只改了渲染链路，未改外观，所以从旧组件升级无视觉回归

---

## 二、`useCameraStream`

### 2.1 概述

后端模式 WS 订阅 hook。**核心创新**：用 `latestArrayBuffer` 单槽位 + rAF 渲染循环避免并发堆积；`latestBitmap` 单槽位避免 GPU 内存膨胀；`binaryType='arraybuffer'` 直接拿 ArrayBuffer 而非 Blob。

**文件位置**：`hooks/useCameraStream.ts`

### 2.2 接口

```typescript
export type ConnectionStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface UseCameraStreamOpts {
  /** 完整 WebSocket URL（含查询参数） */
  wsUrl: string;
  /** 是否暂停接收（true 时不连接 WS） */
  paused?: boolean;
  /**
   * 卸载时是否主动释放后端 worker
   * - false: 普通卸载（页面刷新 / 切路由 / 热更新），走 idleKillMs 防抖
   * - 'switch-to-direct': 后端 → 直连切换，主动释放（主流程在 WS close handler）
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
```

### 2.3 与旧实现的关键差异

| 维度 | 旧 `CameraStream.tsx` | 新 `useCameraStream.ts` |
|---|---|---|
| `binaryType` | `'blob'` | `'arraybuffer'` |
| 帧存储 | `event.data` 即时用 | `latestArrayBuffer` 单槽位 |
| 渲染触发 | `img.onload` | `requestAnimationFrame` |
| 解码并发 | 无防护（可能堆积） | `decodingRef` flag 避免堆积 |
| Bitmap 复用 | 无（每帧新建 `<img>`） | `latestBitmap` 单槽位 + `bitmap.close()` |
| ObjectURL | `URL.createObjectURL` | **不使用** |
| 文本帧 | 不区分 | `event.data` 是字符串时按 JSON 控制消息处理（`ready` / `error` / `switch-to-direct`） |
| cleanup | 仅 `socket.close()` | 区分 `releaseOnUnmount`: false 走普通 close；`'switch-to-direct'` 先发控制消息再 close + 300ms 后 HTTP 兜底 |
| 重连 | 无 | 3s 后自动重连（`switch-to-direct` 模式除外） |

### 2.4 核心解码逻辑

```typescript
// 1. onmessage：仅保存 latestArrayBuffer，不立即解码
socket.onmessage = (event) => {
  if (typeof event.data === 'string') {
    // JSON 控制消息（ready / error / switch-to-direct 等）
    const msg = JSON.parse(event.data);
    handleControlMessage(msg);
    return;
  }
  // binary 帧
  if (event.data instanceof ArrayBuffer) {
    latestArrayBufferRef.current = event.data;
  }
};

// 2. rAF 渲染循环：仅当 !decoding 且有最新帧时解码
async function renderLoop() {
  if (stopRef.current) return;
  rafId = requestAnimationFrame(renderLoop);
  if (decodingRef.current) return;
  if (!latestArrayBufferRef.current) return;

  const frame = latestArrayBufferRef.current;
  latestArrayBufferRef.current = null;  // 立即清空槽位
  decodingRef.current = true;

  try {
    const bitmap = await createImageBitmap(new Blob([frame], { type: "image/jpeg" }));
    if (stopRef.current) { bitmap.close(); return; }

    cleanupBitmap();  // close 旧 bitmap
    latestBitmapRef.current = bitmap;

    const canvas = canvasRef.current;
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
  } finally {
    decodingRef.current = false;
  }
}
```

### 2.5 cleanup reason 区分（用户反馈重点）

```typescript
return () => {
  stopRef.current = true;
  if (rafId) cancelAnimationFrame(rafId);
  if (reconnectTimer) clearTimeout(reconnectTimer);

  const socket = wsRef.current;
  if (releaseOnUnmount === 'switch-to-direct' && socket) {
    // 主动切直连：提前发控制消息（最可靠，比 close reason 字符串稳）
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'switch-to-direct' }));
    }
    socket.close(1000, 'switch-to-direct');
    releaseWorkerHttp();  // 300ms 后 HTTP 兜底
  } else if (socket) {
    // 普通卸载：直接关闭（后端走 idleKillMs 防抖）
    if (socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING) {
      socket.close(1000, 'unmount');
    }
  }

  cleanupBitmap();
  latestArrayBufferRef.current = null;
};
```

### 2.6 HTTP 兜底 release

```typescript
function releaseWorkerHttp(): void {
  if (!releasePayload) return;
  setTimeout(() => {
    fetch('/api/cameras/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(releasePayload),
    }).catch(() => {});
  }, 300);
}
```

### 2.7 验证

- Chrome DevTools Memory：反复开关 30 次堆增长 < 5MB（旧版会增长 50MB+）
- Slow 3G throttle：帧率自然下降到 ~5fps，canvas 不卡死
- **并发堆积验证**：DevTools Performance → throttle CPU 6x → 不应出现 `createImageBitmap` 任务并发排队
- DevTools Network → WS message：每条大小约 8-25KB，**无 4B 长度前缀**

---

## 三、`BrowserCameraView`

### 3.1 概述

浏览器直连模式渲染组件，通过 `useBrowserCamera` hook 拿到 MediaStream，挂到 `<video>` 标签。在 MonitorView 中作为直连模式分支使用。

**文件位置**：`components/BrowserCameraView.tsx`

**依赖 hook**：`useBrowserCamera`

### 3.2 Props 接口

```typescript
interface BrowserCameraViewProps {
  /** 浏览器设备 ID（来自 enumerateDevices） */
  deviceId?: string;
  className?: string;
  fallbackImage?: string;
}
```

| 属性 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `deviceId` | `string` | `undefined` | 浏览器设备 ID（`<video>` 调用 `getUserMedia({deviceId})`） |
| `className` | `string` | `''` | 容器额外 CSS 类 |
| `fallbackImage` | `string` | `undefined` | 加载中 fallback 图片 URL |

### 3.3 视觉设计

与 `CameraStreamV2` 保持一致：
- `bg-slate-900 overflow-hidden` 容器
- `<video>` 标签 `w-full h-full object-cover`
- 右上角 Live/Offline 角标（直连模式不显示 fps，因为 `<video>` 浏览器原生播放无法从外部采样）
- 错误提示红条

### 3.4 注意事项

- 直连模式无 WS 流量，**DevTools Network 看不到任何帧请求**
- 单 Tab 独享设备，跨 Tab 同摄像头会冲突（详见 `camera-streaming.md` 第六章）
- 不计算 fps：浏览器 `<video>` 原生播放，无法从外部采样帧率

---

## 四、`useBrowserCamera`

### 4.1 概述

`getUserMedia` 封装 hook。**核心创新**：React 18 strict mode 双调用防护（`stoppedRef + cancelled`）；cleanup 同步 `stream.getTracks().forEach(t => t.stop())` 释放设备。

**文件位置**：`hooks/useBrowserCamera.ts`

### 4.2 接口

```typescript
export type BrowserCameraStatus = 'connecting' | 'open' | 'closed' | 'error';

export interface UseBrowserCameraOpts {
  /** 浏览器设备 ID */
  deviceId?: string;
  /** 暂停接收（true 时不调用 getUserMedia） */
  paused?: boolean;
}

export interface BrowserCameraHandle {
  videoRef: React.RefObject<HTMLVideoElement>;
  status: BrowserCameraStatus;
  errorMessage: string | null;
  stream: MediaStream | null;
  stop: () => void;
}
```

### 4.3 关键防护：strict mode + 同步释放

```typescript
const streamRef = useRef<MediaStream | null>(null);
const stoppedRef = useRef(false);

useEffect(() => {
  if (paused || !deviceId) {
    setStatus('closed');
    return;
  }
  stoppedRef.current = false;
  let cancelled = false;

  (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId } }
      });
      // 关键：strict mode 下如果 cleanup 已触发，立即释放新创建的 stream
      if (cancelled || stoppedRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      streamRef.current = stream;
      setStatus('open');
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      if (!cancelled) {
        setStatus('error');
        setErrorMessage(describeGetUserMediaError(err));
      }
    }
  })();

  return () => {
    stoppedRef.current = true;
    cancelled = true;
    // **同步释放**（用户反馈重点）：必须 stop tracks，否则浏览器一直占着设备
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };
}, [deviceId, paused]);
```

### 4.4 错误信息本地化

`describeGetUserMediaError(err)` 把 DOMException 映射为友好中文：
- `NotAllowedError` → "请授权浏览器使用摄像头"
- `NotFoundError` → "未找到指定设备"
- `NotReadableError` → "摄像头被其他程序占用"
- 其他 → "摄像头启动失败"

### 4.5 验证

- 切模式 → 浏览器立即释放设备（DevTools → chrome://media-internals 可看到设备释放）
- 反复切直连/后端 10 次 → 无 camera busy 错误、无黑屏
- 直连模式连开 5 个 tab → 每个 tab 都能看到自己的画面（浏览器层多路复用同一设备）

---

## 五、`CameraSourcePicker`

### 5.1 概述

⚡直连 / 🐍后端 模式选择器，**整页统一切换**（视频子页 1 个、算法子页 1 个）。视觉为 segmented control 风格。

**文件位置**：`components/CameraSourcePicker.tsx`

### 5.2 Props 接口

```typescript
interface CameraSourcePickerProps {
  value: CameraMode;                      // 当前模式
  onChange: (mode: CameraMode) => void;   // 切换回调
  switching?: boolean;                    // 是否切换中（显示 spinner）
  compact?: boolean;                      // 紧凑模式
}
```

`CameraMode` 定义见 [types/camera.ts](../../../types/camera.ts)：

```typescript
export type CameraMode = 'direct' | 'backend';
```

### 5.3 视觉设计

- 容器：`inline-flex items-center bg-slate-100 dark:bg-slate-800 rounded-xl p-1`
- 高亮按钮：`bg-white dark:bg-slate-700 text-emerald-600 shadow-sm`
- 非高亮按钮：`text-slate-500 hover:text-slate-700`
- ⚡ 图标 = `Zap`（lucide-react）
- 🐍 图标 = `Cpu`（lucide-react）

### 5.4 切换流程

MonitorView 中 `onChange` 触发后：

```typescript
const [videoCameraMode, setVideoCameraMode] = useState<CameraMode>('backend');

// 在 picker onChange 内
setVideoCameraMode(newMode);
// 上层 React 自动卸载当前模式组件（CameraStreamV2 或 BrowserCameraView）
// 卸载时触发对应 hook 的 cleanup（forceShutdown 或 stop tracks）
// 200~500ms 驱动完全释放设备
// 新模式组件挂载，开始新链路
```

---

## 六、`CameraStream`（旧，已废弃）

### 6.1 状态

已废弃，仅保留做版本存档。无引用，无新功能。

**文件位置**：`components/CameraStream.tsx`

### 6.2 历史价值

- Blob → ObjectURL → onload → Canvas 渲染
- 旧版在监控选择器匹配率下降时会被阶段 2 替换

### 6.3 旧 Props 接口（仅供历史参考）

```typescript
interface CameraStreamProps {
  cameraIndex?: number;
  cameraType?: 'webcam' | 'realsense';
  serial?: string;
  streamType?: 'color' | 'depth';
  className?: string;
}
```

被 `CameraStreamV2` 取代后未删除（项目规则：永不删除旧组件，留作版本存档）。

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|---|---|---|
| CameraStreamV2.tsx | `components/CameraStreamV2.tsx` | 后端模式 Canvas 渲染 |
| BrowserCameraView.tsx | `components/BrowserCameraView.tsx` | 直连模式 `<video>` 渲染 |
| CameraSourcePicker.tsx | `components/CameraSourcePicker.tsx` | 模式选择器 |
| useCameraStream.ts | `hooks/useCameraStream.ts` | WS 订阅 hook |
| useBrowserCamera.ts | `hooks/useBrowserCamera.ts` | getUserMedia hook |
| camera.ts | `types/camera.ts` | CameraSource / CameraMode 类型 + 21 关键词黑名单 |
| cameraService.ts | `backend/services/cameraService.ts` | WS 服务 + workerManager 委托 |
| cameraRoutes.js | `backend/routes/cameraRoutes.js` | REST API |
| RealTimeCamera.py | `algorithm/camera/RealTimeCamera.py` | Python 采集端 |
| camera-streaming.md | `docs/developer/camera-streaming.md` | 协议与架构文档 |

最后更新：2026-06-16