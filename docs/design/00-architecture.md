# 00 · 总体架构与共享契约

> 所有阶段 1 设计文档共同遵守的架构约定。

---

## 1. 分层架构

```
┌──────────────────────────────────────────────────────────────────┐
│ 前端 React                                                       │
│  G1 全局框架 / G2 监控 / G3 示教 / G4 配置 / G5 标定中心 / F3 自检 │
└───────────────▲───────────────────────────▲──────────────────────┘
                │ REST /api                  │ WebSocket /ws/*
┌───────────────┴───────────────────────────┴──────────────────────┐
│ Node 后端（Express）                                              │
│  auth/permissions · config · camera · vision API · robot API      │
│  calibration API · grasp API · task engine · self-check          │
└──────▲──────────────▲──────────────▲──────────────▲──────────────┘
       │              │              │              │
┌──────┴─────┐ ┌──────┴─────┐ ┌──────┴─────┐ ┌──────┴─────────────┐
│ robotSvc   │ │ visionSvc  │ │ taskEngine │ │ cameraService       │
│ (Python    │ │ (Python    │ │ (Node worker│ │ (Python 相机进程)   │
│  daemon)   │ │  scripts)  │ │  + DB 队列) │ │                     │
└──────▲─────┘ └──────▲─────┘ └──────▲─────┘ └──────▲─────────────┘
       │              │              │              │
┌──────┴──────────────┴──────────────┴──────────────┴──────────────┐
│ 硬件/仿真适配层                                                   │
│  Fairino SDK · RealSense/OpenCV · 文件系统 · SQLite               │
└──────────────────────────────────────────────────────────────────┘
```

### 1.1 新增/演进的模块

| 模块 | 文件（规划） | 职责 |
|---|---|---|
| `robotService` | `backend/services/robotService.js` + `robot/daemon/robot_daemon.py` | 常驻机器人连接、命令队列、状态广播、看门狗 |
| `visionService` | `backend/services/visionService.js` + `algorithm/vision/*.py` | 深度/标定/坐标变换/抓取位姿的统一调用入口 |
| `calibrationService` | `backend/services/calibrationService.js` + `backend/db/calibrationModel.js` | 标定会话、求解、版本、激活 |
| `graspService` | `backend/services/graspService.js` | 抓取候选生成与评分 |
| `taskEngine` | `backend/services/taskEngine.js` + `backend/services/taskWorker.js` | DB 队列、worker、重试、暂停/取消、步骤落库 |
| `selfCheckService` | `backend/services/selfCheckService.js` | 环境/设备/存储体检 |
| `vision.db` | 新数据库 | 标定、抓帧元数据、抓取计划、坐标自检记录 |

已有模块（config / camera / detection / log / user）保持职责不变，通过服务层组合。

---

## 2. 数据存储总览

| 数据库 | 表 | 说明 |
|---|---|---|
| `users.db` | `users` | 账号（已有） |
| `config.db` | `app_config`, `config_history` | 配置中心（已实现） |
| `system_logs_v2.db` | `system_logs` | 诊断/审计日志（已有） |
| `tasks.db` | `tasks`, `task_steps`, `task_events`（新增） | 任务与步骤时间线 |
| `vision.db`（新增） | `calibration_sessions`, `calibration_samples`, `calibrations`, `depth_captures`, `grasp_plans`, `vision_self_tests` | 视觉闭环数据 |
| `models.db` / `training.db` | 已有 | 模型与训练 |

### 2.1 通用字段约定

- 主键：`INTEGER PRIMARY KEY AUTOINCREMENT`（DB）；对外接口用字符串化 ID 或 UUID（会话类）。
- 时间：DB 存 UTC（沿用现有约定），接口展示北京时间。
- JSON 字段统一存 TEXT，读取时解析；schema 版本号写入 `schema_version`（新增迁移表）。
- 文件：任务图像存 `backend/data/tasks/<task_id>/<step_order>_<attempt>.jpg`，DB 只存相对路径。

---

## 3. API 契约

### 3.1 响应包络

```json
// 成功
{ "success": true, "data": { }, "meta": { "requestId": "..." } }

// 失败
{ "success": false, "error": { "code": "GRASP_NO_CANDIDATE", "message": "未找到可抓取目标", "details": { } } }
```

- HTTP 状态码：400 参数错误；401 未登录；403 权限不足；404 资源不存在；409 状态冲突；422 业务校验失败；500 内部错误；503 设备不可用。
- 所有写操作携带 `Idempotency-Key`（可选，但任务/标定求解接口必填）。
- 分页：`page`, `pageSize`，返回 `{rows,total,page,pageSize,totalPages}`（沿用任务接口）。

### 3.2 错误码（阶段 1）

| 前缀 | 示例 | 含义 |
|---|---|---|
| `AUTH_` | `AUTH_FORBIDDEN` | 权限/会话 |
| `CALIB_` | `CALIB_NOT_FOUND`, `CALIB_LOW_QUALITY`, `CALIB_SAMPLE_INVALID` | 标定 |
| `DEPTH_` | `DEPTH_INVALID_PIXEL`, `DEPTH_NO_FRAME` | 深度 |
| `TRANSFORM_` | `TRANSFORM_NO_PLANE`, `TRANSFORM_FAILED` | 坐标变换 |
| `GRASP_` | `GRASP_NO_CANDIDATE`, `GRASP_OUT_OF_WORKSPACE` | 抓取规划 |
| `ROBOT_` | `ROBOT_DISCONNECTED`, `ROBOT_BUSY`, `ROBOT_TIMEOUT`, `ROBOT_CANCELLED` | 机器人 |
| `TASK_` | `TASK_CONFLICT`, `TASK_CANCELLED`, `TASK_STEP_FAILED` | 任务 |
| `SYS_` | `SYS_PYTHON_MISSING`, `SYS_DISK_LOW` | 自检 |

### 3.3 WebSocket

统一消息：`{ "type": "...", "ts": "ISO", "payload": { } }`

| 通道 | 方向 | 事件 |
|---|---|---|
| `/ws/robot` | S→C | `state`（5Hz：connected/joints/tcp/robot_state/motion_done/estop）、`event`（command_started/finished/cancelled）、`alarm` |
| `/ws/task` | S→C | `task_updated`, `step_updated`, `task_log` |
| `/ws/camera` | S→C | 现有二进制 JPEG；新增文本消息 `{type:"depth_meta"}` |
| `/ws/logs` | S→C | 现有日志流 |

前端重连策略：指数退避（1s→2s→4s，上限 15s），重连后拉取快照（REST）再订阅增量。

---

## 4. 权限矩阵（阶段 1）

| 操作 | admin | engineer | operator |
|---|---|---|---|
| 标定采集/求解/激活 | ✅ | ✅ | ❌ |
| 坐标自检/深度质量 | ✅ | ✅ | ✅（只读） |
| 抓取执行 | ✅ | ✅ | ✅（仅任务） |
| 机器人运动/点动 | ✅ | ✅ | ❌ |
| 急停 | ✅ | ✅ | ✅ |
| 配置修改 | ✅ | ❌ | ❌ |
| 任务创建/删除 | ✅ | ❌ | ❌ |
| 任务暂停/取消 | ✅ | ✅ | ✅ |
| 自检执行 | ✅ | ✅ | ❌ |

统一使用 `requireRole(...)`（已有），不信任客户端角色字段。

---

## 5. 仿真开关

| 环境变量 | 作用 | 默认 |
|---|---|---|
| `IPRIS_SIM=1` | 全局仿真（机器人+视觉+任务） | 0 |
| `IPRIS_ROBOT_SIM=1` | 机器人仿真（已实现） | 0 |
| `IPRIS_VISION_SIM=1` | 合成图像/深度/标定数据 | 0 |
| `IPRIS_TASK_SIM=1` | 任务步骤使用仿真服务（短延时） | 0 |
| `ALGORITHM_MAX_CONCURRENCY` | 算法进程并发上限 | 2 |

仿真实现必须与真实实现**同接口**；禁止在业务代码里写 `if (sim)` 分支，统一在适配层选择实现。

---

## 6. 目录落地（新增模块）

完整目录清单与文件级说明以 [../project-structure.md](../project-structure.md) 为准，本节只记录本设计新增模块的实际落点，避免两处清单漂移。前端源码位于 `src/` 目录，后端 SQLite 数据库统一位于 `backend/data/db/`。

| 模块 | 实际位置 |
|---|---|
| 机器人服务 | `backend/services/robotService.js`、`robot/daemon/robot_daemon.py` |
| 视觉服务 | `backend/services/captureService.js`、`frameCache.js`、`visionTransformService.js`、`graspService.js`、`algorithm/vision/*.py` |
| 标定服务 | `backend/services/calibrationService.js`、`backend/db/visionModel.js`、`algorithm/vision/{board_pose,calib_math,solve_handeye,sim_calibration}.py` |
| 算法编排 | `backend/services/{stageRegistry,stageAvailability,pipelineEngine,runOrchestrator,executionMode,artifactService,observationValidation}.js`、`backend/db/algorithmRunModel.js`、`backend/routes/algorithmRunRoutes.js` |
| 抓取规划接口 | `backend/routes/visionRoutes.js`（未单建 `graspRoutes.js`） |
| 任务引擎 | `backend/services/{taskEngine,safetyGate,motionVerification,controllerCapability}.js`、`backend/db/taskModel.js`（步骤时间线复用 `taskModel`，未单建 `taskEventModel.js`） |
| 系统自检 | `backend/services/systemCheckService.js`、`backend/routes/systemRoutes.js` |
| 前端页面 | `src/components/`：`CalibrationCenter.tsx`、`TeachView.tsx`、`SystemMaintenanceView.tsx`、`AlgorithmRunsView.tsx`、`OperatorFlow/` |

---

## 7. 日志与审计

- 所有配置变更、标定激活、任务状态变更、急停、运动命令写 `system_logs`：
  - `event_type`: `calibration` / `robot` / `task` / `system`
  - `level`: `info` / `warn` / `error`
  - `event_data`: 结构化（请求参数脱敏、结果、耗时、operator、requestId）
- 任务步骤另写 `task_steps`，并与 `task_events` 双写（事件用于时间线，步骤用于查询）。
- 不记录密码、token；机械臂 IP 可记录。

---

## 8. 迁移与兼容

1. 新表通过 `CREATE TABLE IF NOT EXISTS` + `schema_version` 表迁移，启动时执行。
2. 旧机器人 REST 接口保持兼容：内部改为调用 `robotService`，返回结构与现有前端一致。
3. `IPRIS_REQUIRE_CALIBRATION=0`（开发默认）可在未标定时允许「干跑」；生产必须为 1。
4. 前端旧入口（模型/日志/任务）保留，新增能力通过新页签/抽屉渐进替换（G 系列）。

---

## 9. 性能与可靠性目标（设计目标，待实测）

| 指标 | 目标 |
|---|---|
| 状态推送延迟 | ≤ 200ms（5Hz） |
| 单次抓取规划 | ≤ 300ms（640×480，CPU） |
| 抓取循环节拍 | 目标 ≤ 8s（含视觉与运动，取决于硬件） |
| 标定求解 | ≤ 2s（20 样本） |
| 任务恢复 | 重启后 ≤ 5s 重新调度 |
| 运动指令超时 | 默认 60s，可配置 |
| 急停响应 | 指令优先于队列，≤ 1 个心跳周期（≤ 500ms） |
