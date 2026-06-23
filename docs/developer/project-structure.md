# IPRIS Robot System 项目结构

本文档记录当前仓库的实际目录结构和职责边界。系统采用“根目录 React 前端 + `backend/` Express 后端 + `algorithm/` Python 算法”的组织方式。

## 1. 顶层结构

```text
robot_system/
├── App.tsx
├── index.tsx
├── index.html
├── index.css
├── types.ts
├── types/                          # 阶段 3 新增：拆分到子目录
├── package.json
├── vite.config.ts
├── components/
├── hooks/
├── backend/
├── algorithm/
├── robot/
├── docs/
├── dist/
└── .vscode/
```

| 路径 | 是否提交 | 说明 |
|---|---|---|
| `App.tsx`, `index.tsx`, `components/`, `hooks/`, `types/`, `types.ts` | 是 | React 前端源码（含类型） |
| `backend/` | 是 | Express API、WebSocket、SQLite 数据访问层 |
| `algorithm/` | 是 | Python 视觉算法、相机采集、训练/标注辅助脚本 |
| `robot/` | 是 | 机械臂客户端脚本 |
| `docs/` | 是 | 系统、API、组件和用户文档 |
| `dist/` | 否 | `npm run build` 生成的前端产物 |
| `node_modules/`, `backend/node_modules/` | 否 | 前后端依赖 |
| `backend/*.db` | 否 | 后端运行时 SQLite 数据库 |

## 2. 前端目录

前端源码位于仓库根目录，不在 `frontend/` 子目录。

```text
robot_system/
├── App.tsx
├── index.tsx
├── index.html
├── index.css
├── types.ts                          # 顶层类型导出
├── types/                            # 阶段 3 新增：拆分到子目录
│   └── camera.ts                     # CameraSource / CameraMode + 21 关键词黑名单
├── components/
│   ├── LoginView.tsx
│   ├── MonitorView.tsx               # 4 处相机集成 + 2 处 mode state + 2 处 picker + V1 useTaskExecution
│   ├── TaskView.tsx                  # V1.1 视觉统一（宽度 1600px、暗色、token 化）
│   ├── TaskDetailPanel.tsx           # V1 新增：右滑抽屉，5s 自动刷新
│   ├── StatusBadge.tsx               # V1.1 抽出：6 状态徽章
│   ├── PriorityBadge.tsx            # V1.1 抽出：3 优先级徽章
│   ├── EmptyState.tsx                # V1.1 抽出：5 种 tab 空状态
│   ├── PageHeader.tsx                # V1.1 抽出：页面级 H1 + 副标题
│   ├── TeachView.tsx
│   ├── ConfigView.tsx
│   ├── LogView.tsx
│   ├── CameraStream.tsx              # 旧组件（已废弃，保留做版本存档）
│   ├── CameraStreamV2.tsx            # 阶段 2：createImageBitmap + rAF Canvas 渲染
│   ├── BrowserCameraView.tsx         # 阶段 3：<video> 直连渲染
│   ├── CameraSourcePicker.tsx        # 阶段 3：⚡/🐍 模式选择器
│   ├── RobotModel3D.tsx
│   ├── TemplateBuilder.tsx
│   ├── AlgorithmTrainingPanel.tsx
│   ├── ErrorBoundary.tsx              # React 渲染异常边界
│   ├── calibration/                   # 标定管理组件
│   │   ├── CalibrationPanel.tsx
│   │   ├── HandEyeCalibration.tsx
│   │   └── TcpCalibration.tsx
│   ├── Canvas/
│   └── MessageCenter/
└── hooks/
    ├── useMonitorLogic.ts
    ├── useTaskLogic.ts               # V1 大幅扩展：状态机/乐观锁/互斥 + 步骤管理 + 6 状态
    ├── useTaskExecution.ts           # V1 新增：fail-safe 步骤回写 hook
    ├── useModelManagement.ts
    ├── useTrainingLogic.ts
    ├── useLogLogic.ts
    ├── useMessageCenter.ts
    ├── useCameraStream.ts            # 阶段 2：WS 订阅 hook（latestFrame 槽位 + rAF）
    └── useBrowserCamera.ts           # 阶段 3：getUserMedia hook
```

| 文件/目录 | 职责 |
|---|---|
| `App.tsx` | 应用状态、页面切换、登录态、系统状态轮询 |
| `types.ts` | 顶层类型导出（re-export `types/camera.ts`） |
| `types/camera.ts` | `CameraSource` / `CameraMode` + 21 关键词黑名单 + 工具函数 |
| `components/MonitorView.tsx` | 实时监控、相机选择、算法执行进度；4 处相机集成 + 2 处 CameraSourcePicker；V1 起调用 `useTaskExecution` 回写步骤 |
| `components/TaskView.tsx` | 任务列表与状态管理 UI；V1 状态机/乐观锁/互斥，V1.1 视觉统一（1600px 宽、暗色、token 化） |
| `components/TaskDetailPanel.tsx` | V1 新增：右滑任务详情抽屉，含步骤时间线 + 5s 自动刷新（running/paused） |
| `components/StatusBadge.tsx` | V1.1 抽出：6 状态徽章（pending/running/paused/completed/failed/cancelled），统一 token 化渲染 |
| `components/PriorityBadge.tsx` | V1.1 抽出：3 优先级徽章（high/normal/low） |
| `components/EmptyState.tsx` | V1.1 抽出：5 种 tab 空状态插画（all/pending/running/completed/failed） |
| `components/PageHeader.tsx` | V1.1 抽出：页面级 H1 + 副标题 + eyebrow 图标，无工具栏（保守） |
| `components/CameraStreamV2.tsx` | 后端模式 Canvas 渲染（`useCameraStream` hook） |
| `components/BrowserCameraView.tsx` | 直连模式 `<video>` 渲染（`useBrowserCamera` hook） |
| `components/CameraSourcePicker.tsx` | ⚡直连 / 🐍后端 模式选择器 |
| `components/CameraStream.tsx` | 旧组件（已废弃，保留做版本存档） |
| `components/TeachView.tsx` | 机械臂示教、关节/TCP 控制、路点轨迹 |
| `components/ConfigView.tsx` | 参数、模型、训练、模板、标定配置入口 |
| `components/calibration/` | 标定管理组件（HandEyeCalibration、TcpCalibration、CalibrationPanel） |
| `components/ErrorBoundary.tsx` | React 渲染异常边界（捕获子组件错误，显示恢复页面） |
| `components/LogView.tsx` | 诊断日志查询、统计和实时流 |
| `components/Canvas/` | 用户菜单、改密、消息中心等统一弹层 |
| `components/MessageCenter/` | 告警/任务/系统消息中心 |
| `hooks/useCameraStream.ts` | WS 订阅 hook（createImageBitmap + rAF + 单槽位） |
| `hooks/useBrowserCamera.ts` | getUserMedia hook（strict-mode 防护 + 同步释放 tracks） |
| `hooks/` | 其他业务逻辑 hooks |

## 3. 后端目录

```text
backend/
├── server.ts
├── package.json
├── routes/
│   ├── userRoutes.js
│   ├── detectionRoutes.js
│   ├── systemRoutes.js
│   ├── logRoutes.js
│   ├── modelRoutes.js
│   ├── taskRoutes.js
│   ├── trainingRoutes.js
│   ├── cameraRoutes.js                # 阶段 3：+4 binding REST + release + status
│   ├── robotRoutes.js
│   └── configRoutes.js              # 系统参数配置 CRUD（手眼标定、TCP 偏移等）
├── services/
│   ├── logService.js
│   └── cameraService.ts               # 阶段 1：委托 workerManager + WS close handler 中 forceShutdown
├── camera/                            # 阶段 1 新增：worker 管理与解析器
│   ├── workerManager.ts               # CameraWorker 单流管理（latestFrame + 引用计数 + 退避重启 + IDLE_KILL 分级）
│   ├── frameParser.ts                 # 流式 4B 解析器 + JPEG 魔数校验 + 重同步
│   ├── deviceRegistry.ts              # /api/cameras 枚举结果内存缓存（TTL 15s）
│   └── bindingRegistry.ts             # 阶段 3：deviceId ↔ opencvIndex 内存双向索引
├── middleware/
│   ├── auth.js
│   └── rateLimit.js              # loginLimiter + changePasswordLimiter + inferenceLimiter + apiLimiter
└── db/
    ├── database.js
    ├── userModel.js
    ├── logModel.js
    ├── modelModel.js
    ├── taskModel.js
    ├── trainingModel.js
    ├── cameraBindings.ts              # 阶段 3：SQLite binding CRUD
    ├── migrateLogV3.js
    ├── migrateLogV3_2.js
    └── migrations/
        └── 001_password_hash.js
```

| 文件/目录 | 职责 |
|---|---|
| `server.ts` | Express 入口、数据库初始化、bindingRegistry.init()、路由挂载、生产静态资源、WebSocket 初始化 |
| `routes/` | REST API，按业务域拆分 |
| `services/logService.js` | 日志写入与 `/ws/logs` 广播 |
| `services/cameraService.ts` | WS 服务（委托 `camera/workerManager.ts`）；wsMeta 维护 + WS close handler 中 forceShutdown |
| `camera/workerManager.ts` | `CameraWorker` 单流管理：latestFrame 缓存、引用计数、backpressure、退避重启、IDLE_KILL 按相机类型分级、forceShutdown |
| `camera/frameParser.ts` | 流式 4B 长度头解析 + JPEG 魔数校验（`FF D8`）+ MAX_FRAME_BYTES 5MB 防护 + 连续 32 次错误重置 |
| `camera/deviceRegistry.ts` | `/api/cameras` 枚举结果内存缓存（TTL 15s，可由 `CAMERA_DEVICE_REGISTRY_TTL_MS` 覆盖） |
| `camera/bindingRegistry.ts` | deviceId ↔ opencvIndex 双向索引（启动从 SQLite 加载，写操作同步落库） |
| `db/cameraBindings.ts` | SQLite `camera_bindings` 表 CRUD（独立 DB：`backend/camera_bindings.db`） |
| `middleware/auth.js` | 登录态与管理员权限校验 |
| `middleware/rateLimit.js` | 登录、改密、AI 推理、通用 API 限流 |
| `db/` | SQLite 连接、schema 初始化、迁移与数据访问 |

后端默认监听 `3000`。如果端口被占用，`server.ts` 会向后尝试到 `3009`，但开发代理仍固定到 `3000`，因此本地联调时应确保后端实际运行在 `3000`。

## 4. 算法目录

```text
algorithm/
├── detection/
│   └── YOLODetector.py
├── selection/
│   └── TargetSelection.py
├── segment/
│   ├── TargetSegment.py
│   ├── ScenePointCloud.py
│   ├── RegistrationSegmentCLI.py
│   ├── 同源合成数据生成v4.py
│   └── 基于SAM的自动标注.py
├── pose/
│   └── PoseEstimator.py
├── camera/
│   └── RealTimeCamera.py
├── template/
│   ├── Simple.py
│   └── cluster.py
└── validateModel.py
```

| 模块 | 用途 |
|---|---|
| `detection/` | YOLO 目标检测 |
| `selection/` | 自动目标选择 |
| `segment/` | SAM/点云/配准分割相关脚本 |
| `pose/` | 位姿估计 |
| `camera/` | 相机枚举和实时帧输出 |
| `template/` | 模板采集、聚类和脚本模板 |
| `validateModel.py` | 模型验证 |

算法脚本通常由后端 `child_process` 调用。Python、OpenCV、ultralytics、pyrealsense2、SAM 权重等依赖需要在本机算法环境中准备。

## 5. 文档目录

```text
docs/
├── system-architecture.md
├── api-reference.md
├── project-structure.md
├── user-manual.md
├── camera-streaming.md
├── diagnostic-logs.md
├── segmentation-algorithm.md
├── template-builder.md
├── auto-annotation.md
├── git-guide.md
└── components/
```

| 文档 | 内容 |
|---|---|
| `system-architecture.md` | 总体架构、运行链路、关键边界 |
| `api-reference.md` | REST API、WebSocket、SSE 索引（含相机 release/binding 接口） |
| `project-structure.md` | 当前目录结构与文件职责 |
| `user-manual.md` | 面向使用者的操作手册 |
| `camera-streaming.md` | 相机枚举、视频流细节、阶段 1-3 协议变更、release 策略 |
| `diagnostic-logs.md` | 日志系统设计、schema、查询与 UI |
| `components/camera-stream.md` | CameraStreamV2 + BrowserCameraView + CameraSourcePicker + useCameraStream + useBrowserCamera API |
| `components/monitor-view.md` | MonitorView 中 4 处相机集成 + 阶段 3 直连模式 |
| `components/` | 各前端组件说明 |

## 6. 依赖与启动

依赖分成两套安装位置：

```bash
# 根目录：前端、Vite、共享开发脚本
npm install

# backend/：后端运行依赖
npm run install-backend
# 等价于
cd backend && npm install
```

常用命令：

```bash
# 前端开发服务，默认 http://localhost:5173
npm run dev

# 后端开发服务，默认 http://localhost:3000
npm run dev:backend

# 或在 backend/ 内启动
cd backend && npm run start

# 类型检查
npm run lint

# 构建前端到 dist/
npm run build
```

Vite 代理配置位于 `vite.config.ts`：

```text
/api -> http://localhost:3000
/ws  -> ws://localhost:3000
```

## 7. 运行时产物

这些文件或目录由运行、构建、训练或本地环境生成，不应作为源码提交：

| 产物 | 来源 |
|---|---|
| `dist/` | `npm run build` |
| `node_modules/` | 根目录 `npm install` |
| `backend/node_modules/` | 后端 `npm install` |
| `backend/*.db` | 后端 SQLite 自动创建（含 `camera_bindings.db`） |
| `algorithm/training_data/` | 训练数据上传或采集 |
| `algorithm/training_output/` | 模型训练输出 |
| `algorithm/weights/` | 手动下载或训练产生的权重 |
| `__pycache__/` | Python 缓存 |

## 8. 快速定位

| 要查的问题 | 先看这里 |
|---|---|
| 页面怎么调用 API | `hooks/` 和对应 `components/*.tsx` |
| API 路径在哪里 | `backend/routes/*.js` |
| 登录态、退出、改密 | `backend/routes/userRoutes.js`, `backend/middleware/auth.js` |
| 日志写入和实时推送 | `backend/services/logService.js`, `backend/db/logModel.js` |
| 相机枚举失败 | `backend/routes/cameraRoutes.js`, `algorithm/camera/RealTimeCamera.py` |
| 相机 WebSocket 无画面 | `components/CameraStreamV2.tsx`, `hooks/useCameraStream.ts`, `backend/services/cameraService.ts` |
| 浏览器直连模式相关 | `components/BrowserCameraView.tsx`, `hooks/useBrowserCamera.ts`, `components/CameraSourcePicker.tsx` |
| deviceId ↔ opencvIndex 绑定 | `backend/db/cameraBindings.ts`, `backend/camera/bindingRegistry.ts` |
| 后端 worker 状态 / 主动释放 | `backend/camera/workerManager.ts`, `backend/routes/cameraRoutes.js` (`/api/cameras/release` `/status`) |
| 训练进度/SSE | `hooks/useTrainingLogic.ts`, `backend/routes/trainingRoutes.js` |
| Vite 代理错误 | `vite.config.ts`, `backend/server.ts`, `http://localhost:3000/api/health` |

最后更新：2026-06-16
