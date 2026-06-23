# 相机视频流传输详解

本文档说明当前阶段的相机采集、传输与渲染全链路。系统经过 **5 阶段渐进式重构**，当前已落地的为阶段 1/2/3。本文档描述已上线内容，阶段 4/5 计划见各 commit message 与实施记录。

---

## 一、整体架构

相机链路当前支持 **两种传输路径**（在 MonitorView 中由用户通过 `CameraSourcePicker` 切换）：

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        完整数据流（两路并存）                                │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────┐   ┌──────────────────────────┐   ┌────────────────────────┐  │
│  │ 摄像头    │   │ 后端 (Python + Node WS) │   │ 浏览器 (React 渲染)    │  │
│  └────┬─────┘   └──────────┬───────────────┘   └──────────┬─────────────┘  │
│       │                    │                                │                │
│  ┌────┴────────────────────┴───────────────────────────────┴─────────────┐  │
│  │                         路径 A：浏览器直连                                │  │
│  │                                                                            │  │
│  │  Camera ──► getUserMedia ──► MediaStream ──► <video>                       │  │
│  │  （USB 单目相机）                                                            │  │
│  │  • 无 WS 流量                                                                │  │
│  │  • 延迟 < 50ms                                                               │  │
│  │  • 单 Tab 独享设备                                                           │  │
│  └────────────────────────────────────────────────────────────────────────────┘  │
│                                                                                  │
│  ┌────────────────────────────────────────────────────────────────────────────┐  │
│  │                         路径 B：Python 后端                                 │  │
│  │                                                                            │   │
│  │  Camera ──► RealTimeCamera.py ──► cameraService.ts ──► <CameraStreamV2>   │   │
│  │            (Python worker)        (Node 桥接)            (Canvas 渲染)     │   │
│  │                                                                            │   │
│  │  • 必经 SDK/算法处理时使用（RealSense、Orbbec、HikRobot 等）                │   │
│  │  • 延迟 100-200ms                                                           │   │
│  │  • 多 Tab 共享 worker                                                       │   │
│  └────────────────────────────────────────────────────────────────────────────┘  │
│                                                                                  │
│  ┌────────────────────────────────────────────────────────────────────────────┐  │
│  │  模式切换粒度（用户已确认）：整页统一切换（视频子页 1 个、算法子页 1 个）   │   │
│  │  deviceId ↔ opencvIndex 绑定：后端 SQLite (`camera_bindings` 表) 持久化    │   │
│  └────────────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.1 模式选择（CameraSourcePicker）

在 MonitorView 的视频子页顶部、算法子页顶部各嵌入 1 个 `CameraSourcePicker`（⚡直连 / 🐍后端），用户切换模式时：

| 切换方向 | 释放流程 | 延迟 |
|---|---|---|
| 直连 → 后端 | `useBrowserCamera` cleanup 同步 `stream.getTracks().forEach(t => t.stop())` | ~200ms（驱动释放） |
| 后端 → 直连 | WS close handler 中 `forceShutdown`（主流程） + 300ms 后 `POST /api/cameras/release`（HTTP 兜底） | < 500ms |

**默认模式 = 后端**（保持 100% 向后兼容，阶段 3 不改默认行为）。

---

## 二、协议分层（核心原则）

**关键约束（永不破坏）**：
> **无论 v1 还是 v2，Node → Browser 永远只发纯 JPEG ArrayBuffer，绝不暴露 4B 长度头给 WebSocket。**
> 4B 长度头**只用于 Python → Node 进程间通信**；Node 解析后剥掉，对外只发裸 JPEG。

| 链路 | 协议 | 用途 |
|---|---|---|
| **Python Worker → Node**（内部，v1） | `[4B len][JPEG]` | 阶段 1/2/3 单流（RealTimeCamera.py） |
| **Python Worker → Node**（内部，v2） | `[4B len][1B tag][payload]` | 阶段 4 多流（camera_worker.py，未上线） |
| **Node → Browser**（WS 帧） | **纯 JPEG ArrayBuffer**（始终不变） | 浏览器只解码 JPEG，不解析任何协议头 |
| **Node → Browser**（控制消息） | JSON 文本帧，如 `{type:"ready"}` / `{type:"error"}` / `{type:"switch-to-direct"}` | 元信息与控制 |

**WS 协议层契约**（对前端）：
- 每条 binary 帧 = 1 个完整 JPEG 文件（`FFD8` 开头，`FFD9` 结尾）
- 帧大小约 8-25KB，**永远不包含 4B 长度前缀**
- 浏览器可用 `await createImageBitmap(new Blob([arrayBuffer], { type: "image/jpeg" }))` 直接解码

---

## 三、Python 采集端

### 3.1 单目相机采集流程

**文件**：`algorithm/camera/RealTimeCamera.py`

```python
def stream_camera(camera_index=0):
    cap = cv2.VideoCapture(camera_index)
    encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), 80]

    while True:
        ret, frame = cap.read()
        frame = cv2.resize(frame, (640, 480))

        success, encoded = cv2.imencode('.jpg', frame, encode_params)
        jpg_bytes = encoded.tobytes()

        # 输出: 4字节长度(小端序) + JPEG数据（**仅 Python → Node 内部协议**）
        sys.stdout.buffer.write(len(jpg_bytes).to_bytes(4, 'little'))
        sys.stdout.buffer.write(jpg_bytes)
        sys.stdout.buffer.flush()

        time.sleep(0.05)  # ~20 FPS
```

**Python stdout 严格规则**：
- ✅ **允许**：`sys.stdout.buffer.write` 写帧（仅 `RealTimeCamera.py` 单文件，目前未强制走 `frame_protocol.write_frame()`）
- ✅ **允许**：`print(...)` 到 stderr
- ❌ **禁止**：`print(...)` 到 stdout（默认位置，会被 Node frameParser 当帧头解析）
- ❌ **禁止**：stdout 写日志/异常堆栈

> 阶段 4 引入统一 `algorithm/camera/frame_protocol.py` 后，所有帧输出必须走 `write_frame(payload, tag)`。

### 3.2 双目相机采集流程 (RealSense)

```python
def stream_realsense(serial=None, stream_type="color"):
    pipeline = rs.pipeline()
    config = rs.config()
    if serial:
        config.enable_device(serial)
    if stream_type == "color":
        config.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 30)
    elif stream_type == "depth":
        config.enable_stream(rs.stream.depth, 640, 480, rs.format.z16, 30)

    pipeline.start(config)
    while True:
        frames = pipeline.wait_for_frames()
        frame = frames.get_color_frame() if stream_type == "color" else frames.get_depth_frame()
        frame = np.asanyarray(frame.as_frame().get_data())
        if stream_type == "depth":
            frame = cv2.convertScaleAbs(frame, alpha=0.03)
        frame = cv2.resize(frame, (640, 480))
        # ... JPEG 编码输出同单目相机
```

### 3.3 相机检测逻辑

**命令**：`python RealTimeCamera.py --list`

**返回格式**：
```json
{
  "cameras": [
    [0, "Camera-0", "webcam", {"backend": "DShow"}],
    [1, "RealSense-abc123", "realsense", {"serial": "...", "name": "Intel RealSense"}]
  ]
}
```

> 阶段 1 引入 `deviceRegistry` 内存缓存（TTL 15s，可由 `CAMERA_DEVICE_REGISTRY_TTL_MS` 覆盖），二次枚举响应 < 1ms，频繁切页不重复 spawn Python。

---

## 四、后端服务（cameraService.ts）

### 4.1 阶段 1 重构：workerManager 委托

**变更**：从"裸 spawn + frameBuffer 累积"改为委托给 `CameraWorker`（[backend/camera/workerManager.ts](../../backend/camera/workerManager.ts)）。

**CameraWorker 状态机**：
```
INIT → spawn → RUNNING → exit → BACKOFF(2/4/8/16/30s) → RUNNING
```

**关键能力**：
- **latestFrame 缓存 + maxAgeMs 断线重连首帧**：`acquire()` 时若 `slot.latestFrame` 存在 **且** `Date.now() - slot.latestTimestamp < LATEST_FRAME_MAX_AGE_MS`，才 `safeSend` 给新客户端（避免发送过期画面）
- **退避重启**：进程崩了 2/4/8/16/30s 退避拉起，无限重试
- **IDLE_KILL 按相机类型分级**（阶段 1 引入）：

| 相机类型 | 空闲杀进程延迟 | 环境变量可覆盖 |
|---|---|---|
| webcam | **8s** | `CAMERA_IDLE_KILL_WEBCAM_MS` |
| realsense | **20s** | `CAMERA_IDLE_KILL_REALSENSE_MS` |
| orbbec | **25s** | `CAMERA_IDLE_KILL_ORBBEC_MS` |
| hikrobot | **30s** | `CAMERA_IDLE_KILL_HIKROBOT_MS` |
| 全局默认 | 15s | `CAMERA_IDLE_KILL_MS` |

- **backpressure**：`if (ws.bufferedAmount > 512 * 1024) return;` 静默丢帧
- **Node → Browser 永远只发纯 JPEG**（不暴露 4B 长度头）

### 4.2 主动释放 worker（forceShutdown）

**新增方法**（用户反馈重点）：`forceShutdown(reason)` 绕过 `idleKillMs` 延迟，立即 SIGTERM + SIGKILL。

```typescript
private intentionalShutdown = false;
private restartTimer?: NodeJS.Timeout;

forceShutdown(reason: string): boolean {
  if (this.totalClientCount() > 0) {
    // 多客户端保护：仍有客户端在用，拒绝释放
    return false;
  }
  this.intentionalShutdown = true;
  if (this.idleTimer) clearTimeout(this.idleTimer);
  if (this.restartTimer) clearTimeout(this.restartTimer);  // 清理 BACKOFF
  this.shutdown();
  return true;
}

/** 进程树杀（Windows 平台用 taskkill /T /F） */
private killProcessTree(proc: ChildProcess) {
  if (!proc.pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    proc.kill("SIGTERM");
    setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 1000);
  }
}
```

**保护逻辑**：
- `intentionalShutdown` 标志位区分主动释放与异常崩溃，避免误触发 BACKOFF 重启
- `forceShutdown` 内部检查 `totalClientCount() > 0` 时**直接拒绝释放**，避免多 Tab 互相误杀

### 4.3 frameParser 防护

**文件**：[backend/camera/frameParser.ts](../../backend/camera/frameParser.ts)

**双重防护**：
1. **MAX_FRAME_BYTES = 5MB**：防止 4B 长度头被异常解析成 GB 级值
2. **JPEG 魔数校验**：payload 前 2 字节必须 `FF D8`；不通过则丢 1 字节重同步
3. **连续 32 次错误**：彻底重置 buf（避免错误状态蔓延）

```typescript
export const FRAME_MAX_BYTES = 5 * 1024 * 1024;

push(chunk: Buffer): Array<{ payload: Buffer }> {
  // ...
  while (offset + 4 <= this.buf.length) {
    const len = this.buf.readUInt32LE(offset);
    if (len <= 0 || len > FRAME_MAX_BYTES) {
      offset += 1; this.errorCount += 1; continue;  // 丢同步
    }
    if (offset + 4 + len > this.buf.length) break;

    const payload = this.buf.subarray(offset + 4, offset + 4 + len);
    if (payload[0] !== 0xFF || payload[1] !== 0xD8) {
      // JPEG 魔数校验失败，丢 1 字节重对齐
      offset += 1; this.errorCount += 1; continue;
    }
    frames.push({ payload });
    offset += 4 + len;
    this.errorCount = 0;
  }
  this.buf = this.buf.subarray(offset);
  return frames;
}
```

### 4.4 WebSocket 路由

监听 `/ws/camera` 路径，解析 URL 参数：
- `id`：相机索引（webcam 用）
- `type`：`webcam` | `realsense`
- `serial`：RealSense 序列号
- `stream`：流类型（`color` | `depth`），RealSense 用

```typescript
const workerKey = cameraType === 'realsense' && serial
  ? `realsense:${serial}`
  : `webcam:${idx}`;
```

### 4.5 释放策略对比

| 触发场景 | 释放方式 | 延迟 | 用户体验 |
|---|---|---|---|
| 关闭页面 / 切到其他 Tab | `idleKillMs` 延迟释放（防抖） | 8/20/25/30s | 切回时秒开（worker 仍在） |
| 切换后端 → 直连 | 主动 `forceShutdown`（主流程 WS close handler） | < 500ms | 切换流畅无卡顿 |
| 进程异常崩溃 | 指数退避重启 | 2/4/8/16/30s | 自动恢复 |

---

## 五、HTTP REST API

**文件**：[backend/routes/cameraRoutes.js](../../backend/routes/cameraRoutes.js)

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/cameras` | 枚举 OpenCV/RealSense 相机（命中 deviceRegistry 缓存） |
| `GET` | `/api/cameras?withBindings=1` | 合并 `camera_bindings` 字段（阶段 3.3 集成用） |
| `POST` | `/api/cameras/release` | **HTTP 兜底**：主动释放 worker（主流程在 WS close handler） |
| `GET` | `/api/cameras/status` | 调试用：列出当前所有 worker 状态（activeClients / workerType） |
| `GET` | `/api/cameras/binding` | 列出全部 deviceId↔opencvIndex binding（阶段 3） |
| `POST` | `/api/cameras/binding` | upsert 一条 binding（手动绑定） |
| `DELETE` | `/api/cameras/binding/:deviceId` | 物理删除一条 binding |
| `POST` | `/api/cameras/binding/lookup` | 按 deviceId 查 binding |

### 5.1 响应 reason 字段对照

| 场景 | `release` 响应 reason | HTTP 状态 |
|---|---|---|
| 成功释放 | `"released"` | 200 |
| 正在释放中（重复调用） | `"already_releasing"` | 200 |
| 仍有客户端在用 | `"active_clients_exist"` | **409 Conflict** |
| 找不到 worker | `"worker_not_found"` | 404 |
| 缺少 type/index/serial | `"missing_params"` | 400 |

### 5.2 deviceId ↔ opencvIndex 绑定（阶段 3）

**存储**：后端 SQLite `backend/camera_bindings.db`，表结构：

```sql
CREATE TABLE IF NOT EXISTS camera_bindings (
  device_id        TEXT PRIMARY KEY,
  opencv_index     INTEGER NOT NULL,
  camera_type      TEXT NOT NULL DEFAULT 'opencv-webcam',
  serial           TEXT,
  bound_by_user    INTEGER NOT NULL DEFAULT 1,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bindings_opencv ON camera_bindings(opencv_index);
```

**内存索引层**：[backend/camera/bindingRegistry.ts](../../backend/camera/bindingRegistry.ts)
- 启动时全量加载到 `Map<deviceId, BindingEntry>` + `Map<opencvIndex, BindingEntry>`
- O(1) 双向查询
- binding 写操作同步落 SQLite + 更新两个 Map
- binding 变更后调用 `deviceRegistry.invalidate()` 刷新缓存

**合并策略**（前端 `MonitorView.detectCameras`）：
1. `enumerateDevices()` → 浏览器列表（带 deviceId）
2. `fetch /api/cameras?withBindings=1` → 后端 opencv 列表（带 opencvIndex + serial）
3. 合并：优先用 bindingRegistry 的显式绑定；无绑定则用 name 启发式匹配；都匹配不到则各自分开占位
4. 启发式匹配的项 `boundByUser: false`；后端 binding 命中的项 `boundByUser: true`

---

## 六、前端渲染

### 6.1 阶段 2 重构：createImageBitmap + rAF

**旧链路**（已废弃，组件保留仅做版本存档）：
```
WS binary → Blob → URL.createObjectURL → <img>.src → img.onload → Canvas
```
问题：Blob→ObjectURL→onload 串行，旧帧可能盖新帧；URL.revokeObjectURL 释放时机错；无 fps 控制。

**新链路**：
```
WS binary (ArrayBuffer) → Blob → createImageBitmap → Canvas
```

**关键防护（用户反馈重点）**：避免并发堆积
- `onmessage` **不立即解码**，只保存 `latestArrayBuffer` 单槽位
- `requestAnimationFrame` 中判断 `!decoding` 时才解码
- 解码中 `latestArrayBuffer` 持续被覆盖（自然丢帧）
- 维护 `latestBitmap` 单槽位，新 bitmap 到达先 close 旧 bitmap
- `drawImage(bitmap, 0, 0)` 后**立即** `bitmap.close()`，避免 GPU 内存膨胀

```typescript
// hooks/useCameraStream.ts 核心逻辑
socket.onmessage = (event) => {
  if (typeof event.data === 'string') {
    // JSON 控制消息（ready / error / switch-to-direct）
    const msg = JSON.parse(event.data);
    handleControlMessage(msg);
    return;
  }
  // binary 帧：仅保存 latestArrayBuffer
  latestArrayBufferRef.current = event.data;
};

async function renderLoop() {
  if (stop) return;
  rafId = requestAnimationFrame(renderLoop);

  if (!decodingRef.current && latestArrayBufferRef.current) {
    const frame = latestArrayBufferRef.current;
    latestArrayBufferRef.current = null;
    decodingRef.current = true;
    try {
      const bitmap = await createImageBitmap(new Blob([frame], { type: "image/jpeg" }));
      cleanupBitmap();
      latestBitmapRef.current = bitmap;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();   // 立即释放
    } finally {
      decodingRef.current = false;
    }
  }
}
```

### 6.2 阶段 3：浏览器直连

**新增组件**：
- [components/BrowserCameraView.tsx](../../components/BrowserCameraView.tsx) — `<video>` 直连渲染
- [components/CameraSourcePicker.tsx](../../components/CameraSourcePicker.tsx) — 模式选择器（⚡直连 / 🐍后端）
- [hooks/useBrowserCamera.ts](../../hooks/useBrowserCamera.ts) — `getUserMedia` 封装

**useBrowserCamera 关键防护**（React 18 strict mode）：
```typescript
const streamRef = useRef<MediaStream | null>(null);
const stoppedRef = useRef(false);

useEffect(() => {
  if (paused || !deviceId) return;
  stoppedRef.current = false;
  let cancelled = false;
  (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId } }
    });
    if (cancelled || stoppedRef.current) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    streamRef.current = stream;
    videoRef.current.srcObject = stream;
  })();
  return () => {
    stoppedRef.current = true;
    cancelled = true;
    // **同步释放**（关键）：必须 stop tracks，否则浏览器一直占着设备
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    videoRef.current.srcObject = null;
  };
}, [deviceId, paused]);
```

### 6.3 多 Tab 占用冲突处理

| 场景 | 行为 |
|---|---|
| Tab A 直连占用 Camera-0 | 浏览器 MediaStream 持有 |
| Tab B 切到后端模式想看 Camera-0 | Python OpenCV 打不开 → "camera busy" 错误 |
| 后端 spawn 失败 | `cap.isOpened() == false` → 组件显示 "camera busy" 红条 |
| 跨 Tab 同摄像头 | 无法强制释放另一个 Tab 的 stream；提示用户「先关闭其他 Tab/程序的占用」 |

---

## 七、目录结构总览

```
robot_system/
├── algorithm/
│   ├── camera/
│   │   └── RealTimeCamera.py        # Python 采集端 (单流，支持 USB + RealSense)
│   └── ...
│
├── backend/
│   ├── camera/                      # 阶段 1 新增：worker 管理 + 解析器
│   │   ├── workerManager.ts         # CameraWorker 单流管理（latestFrame + 引用计数 + 退避重启）
│   │   ├── frameParser.ts           # 流式 4B + JPEG 魔数校验
│   │   ├── deviceRegistry.ts        # 枚举结果缓存（TTL 15s）
│   │   └── bindingRegistry.ts       # 阶段 3：deviceId↔opencvIndex 内存索引
│   ├── db/
│   │   ├── cameraBindings.ts        # 阶段 3：SQLite binding CRUD
│   │   └── ...
│   ├── routes/
│   │   └── cameraRoutes.js          # REST API（含 release/status/binding）
│   └── services/
│       └── cameraService.ts         # WS 服务（委托给 workerManager）
│
├── types/
│   └── camera.ts                    # 阶段 3：CameraSource 类型 + 21 关键词黑名单
│
├── hooks/
│   ├── useCameraStream.ts           # 阶段 2：WS 订阅 hook（createImageBitmap + rAF）
│   └── useBrowserCamera.ts          # 阶段 3：getUserMedia hook
│
├── components/
│   ├── CameraStreamV2.tsx           # 阶段 2：createImageBitmap + rAF Canvas 渲染
│   ├── BrowserCameraView.tsx        # 阶段 3：<video> 直连渲染
│   ├── CameraSourcePicker.tsx       # 阶段 3：⚡/🐍 模式选择器
│   ├── CameraStream.tsx             # 旧组件（已废弃，保留做版本存档）
│   └── MonitorView.tsx              # 4 处相机集成 + 2 处 mode state + 2 处 picker
│
└── docs/
    └── camera-streaming.md          # 本文档
```

---

## 八、关键文件对应关系

| 层级 | 职责 |
|---|---|
| `RealTimeCamera.py` | 硬件访问（OpenCV / RealSense SDK）+ JPEG 编码 + 二进制帧输出（stdout 严格只输出帧） |
| `frame_protocol.py`（阶段 4） | Python → Node 帧协议编解码（`write_frame(payload, tag)`） |
| `frameParser.ts` | Node 端流式 4B 解析器 + JPEG 魔数校验 + 重同步 |
| `workerManager.ts` | 单流 CameraWorker：latestFrame 缓存、引用计数、退避重启、IDLE_KILL 按类型分级 |
| `deviceRegistry.ts` | `/api/cameras` 枚举结果内存缓存（TTL 15s） |
| `bindingRegistry.ts`（阶段 3） | deviceId ↔ opencvIndex 内存双向索引 + SQLite 持久化 |
| `cameraService.ts` | WS 连接管理、wsMeta、release/forceShutdown、HTTP release 兜底 |
| `cameraRoutes.js` | REST API 入口：枚举 / 释放 / 状态 / binding CRUD |
| `useCameraStream.ts` | WS 订阅 hook：latestArrayBuffer 单槽位 + rAF + latestBitmap 单槽位 + cleanup reason |
| `useBrowserCamera.ts`（阶段 3） | getUserMedia hook：strict-mode 防护 + 同步释放 tracks |
| `CameraStreamV2.tsx` | Canvas 渲染组件（视觉与旧组件一致：dark slate + Live/Offline 角标） |
| `BrowserCameraView.tsx`（阶段 3） | `<video>` 直连渲染组件 |
| `CameraSourcePicker.tsx`（阶段 3） | ⚡/🐍 segmented control |
| `MonitorView.tsx` | 4 处相机集成（视频子页 2 + 算法子页 2）+ 2 处 mode state + 2 处 picker + 修 2 处隐藏 bug |

---

## 九、时序图

### 9.1 后端模式（路径 B）

```
用户                  前端 (MonitorView)          后端 (cameraService)         Python (RealTimeCamera)
 │                          │                            │                              │
 │  选相机 + 切后端模式       │                            │                              │
 │─────────────────────────►│                            │                              │
 │                          │  ws:///ws/camera?id=0&type=webcam                        │
 │                          │──────────────────────────►│                              │
 │                          │                            │  workers.get('webcam:0')      │
 │                          │                            │    ? reuse : spawn           │
 │                          │                            │─────────────────────────────►│
 │                          │                            │                              │
 │                          │  acquire() — latestFrame replay (if fresh)               │
 │                          │◀──── ws.onopen ────────────│                              │
 │                          │                            │                              │
 │                          │                            │  loop: read → JPEG → stdout  │
 │                          │                            │◄─────────────────────────────│
 │                          │                            │  parse 4B + JPEG magic       │
 │                          │                            │  broadcast: ws.send(jpg)     │
 │                          │◀──── binary frame ─────────│                              │
 │                          │  ArrayBuffer → Blob →      │                              │
 │                          │  createImageBitmap → Canvas│                              │
 │                          │                            │                              │
 │  切直连模式               │                            │                              │
 │─────────────────────────►│                            │                              │
 │                          │  CameraStreamV2 cleanup:  │                              │
 │                          │    ws.send({type:'switch-to-direct'})                   │
 │                          │    ws.close(1000, 'switch-to-direct')                     │
 │                          │──────────────────────────►│                              │
 │                          │                            │  wsMeta.switchToDirect=true  │
 │                          │                            │  releaseClient + forceShutdown│
 │                          │                            │    (if totalClients===0)      │
 │                          │                            │  taskkill /T /F /PID <pid>    │
 │                          │                            │─────────────────────────────►│
 │                          │                            │                              │  exit
 │                          │  300ms 后 HTTP 兜底         │                              │
 │                          │──────────────────────────►│                              │
 │                          │  POST /api/cameras/release │  重复时返回 already_releasing │
```

### 9.2 直连模式（路径 A）

```
用户                  前端 (MonitorView)         浏览器原生
 │                          │                          │
 │  选相机 + 切直连模式       │                          │
 │─────────────────────────►│                          │
 │                          │  useBrowserCamera:        │
 │                          │    getUserMedia({deviceId})│
 │                          │─────────────────────────►│
 │                          │                          │  弹权限框
 │◄─────── 权限确认 ─────────│                          │
 │                          │  MediaStream → <video>   │
 │                          │  srcObject = stream       │
 │                          │◄─────────────────────────│
 │                          │                          │
 │  切后端模式               │                          │
 │─────────────────────────►│                          │
 │                          │  BrowserCameraView cleanup:
 │                          │    stream.getTracks()    │
 │                          │    .forEach(t => t.stop())│  ← 同步释放设备
 │                          │─────────────────────────►│
 │                          │                          │
 │                          │  ~200ms 后挂载 CameraStreamV2
 │                          │  → 转时序图 9.1
```

---

## 十、环境配置

### 10.1 Python 路径

| 文件 | 配置项 | 说明 |
|---|---|---|
| `backend/services/cameraService.ts` | `pythonCmd` | `process.platform === 'win32' ? 'python' : 'python3'` |
| `backend/routes/cameraRoutes.js` | `pythonCmd` | 同上 |

可选环境变量覆盖：
```
PYTHON_PATH=D:\Your\Actual\Python\Path\python.exe
```

### 10.2 后端环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | 3000 | 后端监听端口 |
| `CAMERA_IDLE_KILL_MS` | 15000 | 相机类型未匹配时的默认 idle kill |
| `CAMERA_IDLE_KILL_WEBCAM_MS` | 8000 | USB 单目相机 idle kill |
| `CAMERA_IDLE_KILL_REALSENSE_MS` | 20000 | RealSense idle kill |
| `CAMERA_IDLE_KILL_ORBBEC_MS` | 25000 | Orbbec idle kill（阶段 5） |
| `CAMERA_IDLE_KILL_HIKROBOT_MS` | 30000 | HikRobot idle kill（阶段 5） |
| `CAMERA_LATEST_FRAME_MAX_AGE_MS` | 1000 | latestFrame replay 最大有效期 |
| `CAMERA_DEVICE_REGISTRY_TTL_MS` | 15000 | deviceRegistry 缓存 TTL |

---

## 十一、故障排查

| 症状 | 可能原因 | 解决方案 |
|---|---|---|
| `/api/cameras` 超时或 ENOENT | Python 未安装或不在 PATH | 确认 `python` 命令可用 |
| 相机列表为空 | OpenCV 未安装 | `pip install opencv-python` |
| RealSense 未检测到 | pyrealsense2 未安装 | `pip install pyrealsense2` |
| WebSocket 连接失败 | 后端未启动或 Vite `/ws` 代理不可用 | 运行 `npm run dev:backend`，检查 `http://localhost:3000/api/health` |
| 视频流卡顿 | 网络延迟/FPS过高 | 降低 `time.sleep()` 或分辨率 |
| Canvas 黑屏 | 帧未收到/渲染失败 | 检查浏览器控制台日志；DevTools Network → WS message 应为 8-25KB 纯 JPEG |
| 下拉框不显示 | z-index 被覆盖 | 检查 `z-[9999]` 层级设置 |
| 直连模式 "camera busy" | 另一 Tab/程序占用该设备 | 关闭其他 Tab 或拔插 USB 后重试 |
| 后端模式切直连慢 | 后端 worker idle kill 未触发 | 调小 `CAMERA_IDLE_KILL_*` 环境变量 |
| 反复切模式累积进程 | 旧的 worker 没及时释放 | 检查 releaseOnUnmount 传值 + WS close handler 中 forceShutdown 调用 |

---

## 十二、扩展指南

### 12.1 添加新相机类型（阶段 5+ 工业相机）

1. **Python 层**：在 `algorithm/camera/camera_backend.py` 实现 `CameraBackend` 抽象（`open / frames / close / capabilities`），具体实现 `orbbec_backend.py` / `hikrobot_backend.py`
2. **后端层**：在 `cameraService.ts` 添加新的 `workerKey` 前缀 + `idleKillMs` 分级
3. **前端层**：在 `types/camera.ts` 的 `CameraSourceType` 联合加新成员 + `getDirectConnectCapable()` 返回 `false`
4. **文档**：更新本文档

### 12.2 修改帧率

修改 `algorithm/camera/RealTimeCamera.py` 中的 `time.sleep`：
- `0.05` ≈ 20 FPS（默认）
- `0.033` ≈ 30 FPS
- `0.1` ≈ 10 FPS

### 12.3 修改分辨率

修改 `cv2.resize(frame, (640, 480))` 为目标分辨率（如 `(1280, 720)`）。

---

最后更新：2026-06-16（阶段 1-3 完成同步）