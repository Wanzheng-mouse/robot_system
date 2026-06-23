# IPRIS Robot System 系统架构

本文档按当前代码结构梳理系统边界、运行链路和关键接口。它用于定位代码入口、排查前后端联调问题，并作为其他 `docs/` 文档的总索引。

## 1. 架构总览

当前系统由四个主要层次组成：

```text
Browser / React
  App.tsx
  components/
    MonitorView.tsx           # 4 处相机集成 + 2 处 CameraSourcePicker
    CameraStreamV2.tsx        # 后端模式 Canvas 渲染
    BrowserCameraView.tsx     # 直连模式 <video> 渲染
    CameraSourcePicker.tsx    # ⚡/🐍 模式选择器
    ...
  hooks/
    useCameraStream.ts        # WS 订阅 hook
    useBrowserCamera.ts       # getUserMedia hook
    ...
  types/
    camera.ts                 # CameraSource / CameraMode + 21 关键词黑名单
    |
    | HTTP: /api/*
    | WS:   /ws/logs, /ws/camera (binary JPEG + JSON control)
    v
Vite dev server
  localhost:5173
  proxy /api -> http://localhost:3000
  proxy /ws  -> ws://localhost:3000
    |
    v
Express backend
  backend/server.ts
  backend/routes/*
  backend/services/cameraService.ts    # WS 服务（委托 workerManager）
  backend/camera/                      # 阶段 1：worker 管理 + 解析器 + 缓存 + binding
    workerManager.ts                   # CameraWorker（latestFrame + 引用计数 + 退避重启 + IDLE_KILL 分级）
    frameParser.ts                     # 流式 4B 解析 + JPEG 魔数校验
    deviceRegistry.ts                  # 枚举缓存（TTL 15s）
    bindingRegistry.ts                 # deviceId ↔ opencvIndex 内存索引（阶段 3）
  backend/db/
    cameraBindings.ts                  # SQLite binding CRUD（阶段 3）
    ...
    |
    | child_process / SQLite / robot network API
    v
Runtime integrations
  algorithm/*.py
  backend/*.db (users.db / system_logs*.db / ... / camera_bindings.db)
  robot/robot_client.py
  camera hardware / robot controller
```

开发环境中，`npm run dev` 只启动 Vite 前端。后端需要单独运行 `npm run dev:backend` 或在 `backend/` 下运行 `npm run start`。如果浏览器或 Vite 控制台出现 `/api`、`/ws` 代理错误，应优先确认 `http://localhost:3000/api/health` 是否可访问。

## 2. 前端层

前端位于仓库根目录，不存在独立的 `frontend/` 子目录。

| 入口 | 职责 |
|---|---|
| `index.tsx` | React DOM 挂载入口 |
| `App.tsx` | 应用级状态、页面切换、登录态、系统指标与机械臂状态轮询 |
| `components/` | 页面与可复用 UI 组件 |
| `hooks/` | 业务逻辑 Hook，集中处理 API 调用、轮询、WebSocket 与状态转换 |
| `types.ts` | 顶层类型导出（re-export `types/camera.ts`） |
| `types/camera.ts` | `CameraSource` / `CameraMode` + 21 关键词黑名单 |

主要页面和逻辑关系：

| 页面/组件 | 逻辑 Hook | 后端能力 |
|---|---|---|
| `LoginView.tsx` | 组件内处理 | `/api/health`, `/api/login` |
| `MonitorView.tsx` | `useMonitorLogic.ts` | `/api/detect`, `/api/select`, `/api/segment`, `/api/pose`, `/api/results*`, `/api/cameras*`, `/api/robot/*` |
| `TaskView.tsx` | `useTaskLogic.ts` | `/api/tasks*` |
| `TeachView.tsx` | 组件内处理 | `/api/robot/*` |
| `ConfigView.tsx` | `useModelManagement.ts`, `useTrainingLogic.ts` | `/api/models*`, `/api/training*` |
| `LogView.tsx` | `useLogLogic.ts` | `/api/logs*`, `/ws/logs` |
| `CameraStreamV2.tsx` | `useCameraStream.ts`（内嵌） | `/ws/camera`（后端模式 Canvas 渲染） |
| `BrowserCameraView.tsx` | `useBrowserCamera.ts`（内嵌） | 无（浏览器 `getUserMedia` 直连模式 `<video>` 渲染） |
| `CameraSourcePicker.tsx` | 组件内处理 | 无（仅 UI 控件） |
| `MessageCenter/` | `useMessageCenter.ts` | `/api/logs`, `/ws/logs` |

## 3. 后端层

后端入口是 `backend/server.ts`。启动顺序大致为：

1. 初始化用户、日志、模型、任务、训练等 SQLite 数据模型。
2. 执行密码哈希迁移、日志 V3/V3.2 迁移和日志注册表种子数据。
3. 迁移旧 `users.db` 中的历史算法结果到当前日志结果表。
4. **阶段 3 新增**：初始化 `bindingRegistry`（从 SQLite `camera_bindings` 表加载 deviceId ↔ opencvIndex 绑定到内存双向 Map）。
5. 装配 CORS、JSON body、Cookie、Session。
6. 挂载所有 REST 路由。
7. 启动 HTTP 服务，默认从 `3000` 开始，端口占用时最多向后尝试 10 个端口。
8. 初始化 `/ws/logs` 与 `/ws/camera` 实时通道。
9. 注册 `SIGTERM` / `SIGINT` 信号处理器，实现优雅关停（关闭 WebSocket、清理子进程）。

核心配置：

| 项 | 当前行为 |
|---|---|
| 默认端口 | `PORT` 环境变量或 `3000` |
| 端口回退 | `3000` 到 `3009` |
| CORS | 允许 `localhost/127.0.0.1:5173` 与 `:3000`，带凭证 |
| Session Cookie | `ipris.sid`，默认 8 小时，`HttpOnly`，`SameSite=Lax` |
| 生产静态资源 | `NODE_ENV=production` 时由后端托管 `dist/` |

路由挂载：

| 挂载点 | 文件 | 说明 |
|---|---|---|
| `/api/user` 和 `/api` | `backend/routes/userRoutes.js` | 登录、改密、当前用户、退出；双挂载用于兼容 `/api/login` 和 `/api/user/logout` |
| `/api` | `detectionRoutes.js` | 检测、选择、分割、位姿、历史结果 |
| `/api` | `systemRoutes.js` | 系统指标 |
| `/api` | `logRoutes.js` | 日志查询、统计、写入、删除 |
| `/api` | `modelRoutes.js` | 模型候选池、上传、启用/停用 |
| `/api` | `taskRoutes.js` | 任务列表、状态流转、统计 |
| `/api` | `trainingRoutes.js` | 训练数据、训练进程、SSE、模型产物 |
| `/api` | `cameraRoutes.js` | 相机枚举（含 `?withBindings=1`）、release、status、binding CRUD |
| `/api` | `robotRoutes.js` | 机械臂状态、关节、TCP、路点、运动和模板聚类 |
| `/api` | `configRoutes.js` | 系统参数配置 CRUD（手眼标定、TCP 偏移、相机内参等） |

## 4. 实时通道

系统有两个 WebSocket 通道，它们共享后端 HTTP server，但路径分离。

| 路径 | 服务 | 前端消费者 | 数据类型 |
|---|---|---|---|
| `/ws/logs` | `backend/services/logService.js` | `useLogLogic.ts`, `useMessageCenter.ts` | JSON 日志事件 |
| `/ws/camera` | `backend/services/cameraService.ts`（委托 `backend/camera/workerManager.ts`） | `CameraStreamV2.tsx`（`useCameraStream.ts`） | JPEG 二进制帧 + JSON 控制消息（`ready` / `error` / `switch-to-direct`） |

**/ws/camera 关键协议约定**（阶段 1-3 持续维护）：
- Node → Browser 永远只发**纯 JPEG ArrayBuffer**，**不暴露 4B 长度前缀**（4B 长度头仅 Python → Node 内部使用）
- binaryType 必须设为 `'arraybuffer'`，前端拿到 ArrayBuffer 后用 `createImageBitmap(new Blob([buf], {type:'image/jpeg'}))` 解码
- 文本帧与二进制帧可能并存：JSON 控制消息 `{'type':'switch-to-direct'}` 用于切换直连模式时通知后端主动释放 worker

前端统一从 `window.location.host` 构造 WebSocket 地址：

```ts
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.host}/ws/...`;
```

在开发环境中，这个地址会先连到 Vite 的 `5173`，再由 `vite.config.ts` 代理到后端 `3000`。

**WebSocket 认证**：`/ws/logs` 和 `/ws/camera` 升级请求均需通过 session 校验（从 Cookie 解析 `ipris.sid` → 查 session store → 确认 `userId` 存在），未登录者返回 `401 Unauthorized`。

**WebSocket 优雅关停**：服务收到关停信号后，`logService.shutdown()` 和 `cameraService.shutdown()` 会主动关闭所有客户端连接并清理子进程。

**浏览器直连模式（阶段 3）**：普通 USB 单目相机不走 `/ws/camera`，而是 `navigator.mediaDevices.getUserMedia({video:{deviceId}})` + `<video>` 元素 MediaStream，详见 `docs/developer/camera-streaming.md` 第一章与 `docs/developer/components/camera-stream.md` 第三章。

## 5. 数据层

后端使用多 SQLite 文件按领域拆分数据：

| 数据模型 | 文件 | 说明 |
|---|---|---|
| `userModel.js` | `users.db` | 用户、角色、密码哈希 |
| `logModel.js` | `system_logs*.db` | 系统日志、算法结果、事件类型注册表 |
| `modelModel.js` | `models.db` | 模型候选池和应用状态 |
| `taskModel.js` | `tasks.db` | 任务生命周期 |
| `trainingModel.js` | `training.db` | 训练会话、训练模型 |
| `cameraBindings.ts`（阶段 3） | `camera_bindings.db` | deviceId ↔ opencvIndex 持久化绑定 |

数据库文件是运行时产物，不应提交到 Git。后端启动时会自动创建或迁移必要 schema。`cameraBindings.ts` 启动时调用 `bindingRegistry.init()` 全量加载到内存双向 Map。

## 6. 算法与硬件集成

`algorithm/` 是 Python 算法目录，后端通过子进程调用这些脚本。

| 模块 | 主要文件 | 用途 |
|---|---|---|
| 目标检测 | `algorithm/detection/YOLODetector.py` | YOLO 检测 |
| 目标选择 | `algorithm/selection/TargetSelection.py` | 灰度质心/目标选择 |
| 分割 | `algorithm/segment/TargetSegment.py` | SAM/分割流程 |
| 位姿 | `algorithm/pose/PoseEstimator.py` | 目标位姿估计 |
| 相机 | `algorithm/camera/RealTimeCamera.py` | 相机枚举与视频帧输出 |
| 模板 | `algorithm/template/*.py` | 采集模板与聚类 |

**相机链路（阶段 1-3 重构后）**：

```text
【枚举阶段】
MonitorView
  ├─ navigator.mediaDevices.enumerateDevices()
  │    → 浏览器列表（含 deviceId + label）
  ├─ fetch /api/cameras?withBindings=1
  │    → cameraRoutes.js
  │      → deviceRegistry.list()  (TTL 15s 内存缓存)
  │        → python RealTimeCamera.py --list (缓存失效时)
  │      → 合并 bindingRegistry 字段
  │    → 后端 opencv 列表（含 opencvIndex + serial + deviceId + boundByUser）
  └─ detectCameras() 合并：exact deviceId 优先 → name 启发式 fallback

【渲染阶段：直连模式】（BrowserCameraView）
MonitorView → <BrowserCameraView deviceId>
  → useBrowserCamera → navigator.mediaDevices.getUserMedia({video:{deviceId}})
  → MediaStream → <video srcObject>
  → 无 WS 流量，延迟 < 50ms

【渲染阶段：后端模式】（CameraStreamV2）
MonitorView → <CameraStreamV2 cameraIndex cameraType serial streamType>
  → useCameraStream
  → WebSocket /ws/camera?id=0&type=webcam&...
  → cameraService.ts (cameraService.init)
    → 查找 workers Map (key = 'webcam:0' 或 'realsense:<serial>')
    → workerManager: CameraWorker
      → 首次 acquire：spawn python RealTimeCamera.py <args>
      → 后续 acquire：复用现有 worker，acquire 引用计数
  → Python worker stdout: [4B len][JPEG] 帧协议
  → frameParser 解析（MAX_FRAME_BYTES 5MB + JPEG 魔数校验）
  → slot.latestFrame 缓存（最新帧），backpressure (bufferedAmount > 512KB 丢帧)
  → safeSend 给所有订阅 ws: 纯 JPEG ArrayBuffer（剥掉 4B 长度头）
  → browser: ArrayBuffer → Blob → createImageBitmap → Canvas (rAF 循环)
  → 主动 release: ws.send({type:'switch-to-direct'}) → ws.close → WS close handler forceShutdown
  → HTTP 兜底: 300ms 后 POST /api/cameras/release

【多 Tab 共享】
同一 workerKey 的多个 ws 共享同一 CameraWorker 实例；totalClientCount=0 时启动 idleKillMs 防抖（webcam 8s / realsense 20s）。
```

日志链路：

```text
routes/services -> logService.writeTyped()
  -> logModel.write()
  -> SQLite
  -> /ws/logs broadcast
  -> LogView / MessageCenter
```

**Python 路径安全**：模板构建、聚类、采集等接口的路径参数经过双重校验：`resolveWorkspacePath` 确保路径在 `PROJECT_ROOT` 内，`validateBuildPath` 校验路径只包含安全字符（字母、数字、下划线、连字符、点、斜杠），防止 Python f-string 注入。

## 7. 开发与验证

常用命令：

```bash
# 前端依赖与开发服务
npm install
npm run dev

# 后端依赖
npm run install-backend

# 后端开发服务
npm run dev:backend
# 或
cd backend && npm run start

# 类型检查 / 构建
npm run lint
npm run build
```

快速健康检查：

| 检查 | 命令或地址 |
|---|---|
| 后端是否在线 | `http://localhost:3000/api/health` |
| Vite 是否在线 | `http://localhost:5173` |
| 后端端口监听 | Windows: `Get-NetTCPConnection -LocalPort 3000` |
| 相机枚举 | `GET /api/cameras` |
| 日志实时流 | 浏览器连接 `/ws/logs` |

已知注意事项：

- 根目录依赖服务前端和 Vite；后端运行依赖安装在 `backend/`。
- 如果 `npm run lint` 报 `components/TaskView.tsx` 中 `TaskItem.timestamp` 相关错误，这是既有类型问题，和文档更新无关。
- 摄像头枚举脚本可能输出 SDK 日志，后端解析时应从 stdout 中提取真正的 JSON 对象。
- `/ws/camera` 与 `/ws/logs` 必须保持路径分离，避免相机二进制帧和日志 JSON 互相干扰。
- **阶段 3 默认 mode = backend**：MonitorView 中 `videoCameraMode` / `algoCameraMode` 初始值均为 `'backend'`，保持 100% 向后兼容。切到直连才走 `getUserMedia`。
- **跨 Tab 摄像头占用**：直连模式 `getUserMedia` 占用设备时，其他 Tab 切后端模式打开同一设备会失败，需友好提示「摄像头可能被其他程序占用」。
- **release 策略**：主流程在 WS close handler（`cameraService.ts` 中 `handleClientClose`），HTTP `/api/cameras/release` 仅作兜底。

## 8. 相关文档

| 文档 | 内容 |
|---|---|
| `docs/developer/api-reference.md` | REST API 与实时通道索引（含相机 release/binding 接口） |
| `docs/developer/project-structure.md` | 当前目录结构和文件职责 |
| `docs/developer/camera-streaming.md` | 相机视频流细节（阶段 1-3 协议 + release 策略 + 直连/后端对比） |
| `docs/developer/diagnostic-logs.md` | 日志系统 schema、查询和 UI |
| `docs/developer/segmentation-algorithm.md` | 分割算法说明 |
| `docs/developer/template-builder.md` | 模板构建器说明 |
| `docs/developer/components/camera-stream.md` | CameraStreamV2 / BrowserCameraView / CameraSourcePicker / useCameraStream / useBrowserCamera API |
| `docs/developer/components/monitor-view.md` | MonitorView 中 4 处相机集成 + 阶段 3 直连模式 |
| `docs/developer/components/` | 其他前端组件级文档 |

最后更新：2026-06-16
