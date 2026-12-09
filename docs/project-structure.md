# IPRIS Robot System - 项目结构

本文档是**唯一的目录清单**，架构分层与接口契约见 [`docs/design/00-architecture.md`](design/00-architecture.md)。
文档索引见 [`docs/design/README.md`](design/README.md)，开发制度见 [`DEVELOPMENT_GUIDE.md`](../DEVELOPMENT_GUIDE.md)。

---

## 🏗️ 目录结构

```
robot_system/
├── AGENTS.md                        # 任务执行与防回归记录（含全部 FIX 历史）
├── DEVELOPMENT_GUIDE.md             # 总体开发制度
├── problem.md                       # 当前问题与待现场验收事项
├── system_function.md               # 已验收功能档案
├── README.md                        # 项目概览
│
├── index.html                       # Vite HTML 入口
├── package.json / package-lock.json
├── tsconfig.json / vite.config.ts
├── postcss.config.cjs / tailwind.config.cjs
├── start-dev.bat / start-dev.sh     # 一键开发启动脚本（调用 scripts/dev-all.mjs）
├── .gitignore
│
├── src/                             # React 前端源码
│   ├── main.tsx                     # React DOM 挂载入口
│   ├── App.tsx                      # 主应用（路由、权限、全局轮询、安全横幅）
│   ├── index.css                    # 全局样式（Tailwind + 设计 Token）
│   ├── types.ts                     # 共享 TypeScript 类型
│   ├── assets/                      # 本地静态资源（占位图等）
│   ├── components/                  # 视图层组件
│   │   ├── MonitorView.tsx          # 实时监控（双相机、12 节点抽屉、3D 孪生、任务横幅）
│   │   ├── TeachView.tsx            # 示教控制（Jog、路点、轨迹）
│   │   ├── ConfigView.tsx           # 参数配置（分区导航、变更预览、版本回滚）
│   │   ├── TaskView.tsx             # 任务管理
│   │   ├── LogView.tsx              # 诊断日志
│   │   ├── AlgorithmRunsView.tsx    # 算法运行与溯源
│   │   ├── CalibrationCenter.tsx    # 标定中心（G5）
│   │   ├── SystemMaintenanceView.tsx# 系统自检与维护（F3）
│   │   ├── RobotConnectionPanel.tsx # 机械臂连接（测试连接/重连）
│   │   ├── RobotModel3D.tsx         # Three.js 3D 机械臂
│   │   ├── CameraPickerDialog.tsx / CameraStream.tsx / DemoCameraFeed.tsx
│   │   ├── AlgorithmInputPicker.tsx / AlgorithmParamModal.tsx
│   │   ├── AlgorithmResultsPanel.tsx / AlgorithmResultCard.tsx / AlgorithmResultMetrics.tsx
│   │   ├── AlgorithmTrainingPanel.tsx / TemplateBuilder.tsx
│   │   ├── LoginView.tsx / Sidebar.tsx / SafetyBanner.tsx / NoticeModal.tsx / Skeleton.tsx / Toast.tsx
│   │   ├── OperatorFlow/            # 算子流程图编辑器（FlowCanvas / OperatorFlowView）
│   │   ├── Canvas/                  # 中央画布壳与用户面板
│   │   └── MessageCenter/           # 消息中心子模块
│   └── hooks/                       # 前端业务逻辑与 API 封装
│       ├── useMonitorLogic.ts / useTaskLogic.ts / useLogLogic.ts
│       ├── useModelManagement.ts / useTrainingLogic.ts
│       ├── useAlgorithmParams.ts / useAlgorithmInput.ts
│       ├── algorithmRuns.ts / algorithmRunPreview.ts / operatorFlow.ts
│       ├── useRobotSafety.ts / useDialogFocus.ts
│       └── useMessageCenter.ts / useBrowserNotification.ts
│
├── config/                          # 跨端共享契约（前端与后端同时引用）
│   ├── backendPort.mjs / backendPort.test.mjs
│   ├── algorithmParams.ts / algorithmResultMetrics.ts
│
├── scripts/                         # 工程运维脚本
│   └── dev-all.mjs                  # 一键前后端开发启动器（自动注入 conda sam、静默日志与进程回收）
│
├── backend/                         # Express 后端
│   ├── server.ts                    # 主入口（中间件、路由挂载、生产静态托管）
│   ├── package.json / package-lock.json
│   ├── routes/                      # HTTP 契约层（14）
│   │   ├── userRoutes.js / robotRoutes.js / cameraRoutes.js
│   │   ├── detectionRoutes.js / visionRoutes.js / calibrationRoutes.js
│   │   ├── algorithmRunRoutes.js / operatorFlowRoutes.js / taskRoutes.js
│   │   ├── modelRoutes.js / trainingRoutes.js / configRoutes.js
│   │   └── logRoutes.js / systemRoutes.js
│   ├── services/                    # 业务服务层（31）
│   │   ├── robotService.js / taskEngine.js / safetyGate.js / motionVerification.js
│   │   ├── controllerCapability.js / executionMode.js / startupConfig.js
│   │   ├── stageRegistry.js / stageAvailability.js / pipelineEngine.js / runOrchestrator.js
│   │   ├── operatorCatalog.js / flowCompiler.js
│   │   ├── planRefService.js / planningService.js / multiViewService.js / poseService.js
│   │   ├── algorithmHistory.js / algorithmImageInputs.js / algorithmSample.js
│   │   ├── artifactService.js / observationValidation.js / graspService.js
│   │   ├── captureService.js / frameCache.js / cameraService.ts
│   │   ├── calibrationService.js / visionTransformService.js
│   │   └── weightPaths.js / systemCheckService.js / logService.js
│   ├── db/                          # 数据访问层与迁移脚本
│   │   ├── database.js              # 统一 DB 工厂（默认指向 backend/data/db/）
│   │   ├── configModel.js / userModel.js / logModel.js / taskModel.js
│   │   ├── modelModel.js / trainingModel.js / visionModel.js
│   │   ├── algorithmRunModel.js / operatorFlowModel.js / legacyTraceModel.js
│   │   ├── migrateLogV2.js / migrateLogV3.js / migrateLogV3_2.js
│   │   └── migrations/
│   ├── middleware/                  # auth.js / permissions.js / rateLimit.js
│   ├── utils/                       # algorithmQueue / pythonEnv / pythonRunner / processRegistry / pose
│   ├── tests/                       # 单元、集成与阶段回归测试（21）
│   ├── scripts/                     # 可复用回归与迁移工具（p02/p03/pc-e2e、sim-fk-evidence-check、trace-cutover）
│   ├── data/                        # 本地运行数据（已忽略，不得直接删除）
│   │   ├── db/                      # 全部 SQLite 运行库统一存放于此
│   │   └── artifacts/               # 算法产物索引与载荷
│   └── tmp/                         # 临时抓帧缓存与 dev-*.log（已忽略，可清空）
│
├── algorithm/                       # Python 算法层（在线与离线分离）
│   ├── camera/                      # RealTimeCamera.py / capture_frame.py / capture_rgbd.py
│   ├── detection/                   # YOLODetector.py
│   ├── selection/                   # TargetSelection.py
│   ├── segment/                     # TargetSegment.py（在线分割入口）
│   ├── vision/                      # 标定、坐标变换、姿态、抓取位姿、仿真
│   ├── planning/                    # robot_model / forward_kinematics / inverse_kinematics / path_planning
│   ├── validateModel.py             # 模型校验入口
│   ├── tools/                       # 离线工具脚本（基于SAM的自动标注、同源合成数据生成、template/*）
│   ├── weights/                     # 本地模型权重（已忽略，须单独备份）
│   └── training_data/ / training_output/
│
├── robot/                           # 机械臂设备层
│   ├── daemon/robot_daemon.py       # 常驻机器人守护进程（stdio JSON lines）
│   ├── robot_client.py              # 机械臂客户端与路点读写
│   ├── query_tcp.py                 # 现场 TCP 位姿查询
│   └── fairino/                     # 法奥 SDK（本地，已忽略）
│
└── docs/                            # 三层精简文档体系
    ├── project-structure.md         # 本文（唯一目录清单）
    ├── roadmap.md                   # 全系统路线图
    ├── design/                      # 现行设计基线（00–08、12–14、README）
    ├── guides/                      # 用户手册与技术专题（user-manual / camera-streaming / diagnostic-logs / segmentation-algorithm）
    ├── reviews/                     # 待收口静态审查（cpu-performance-analysis.md）
    └── archive/                     # 已完工专项归档（09 / 10 / 11 / auto-annotation / template-builder）
```

---

## 📋 本地资产与运行数据说明（`.gitignore` 已覆盖）

| 对象 | 性质与注意事项 |
|------|------|
| `node_modules/`、`backend/node_modules/` | 依赖，按锁文件重装；`backend/node_modules/` 含后端独有依赖，不可删 |
| `dist/` | 构建产物，`npm run build` 重建 |
| `backend/data/db/*.db` | 全部 SQLite 运行库，含验收与历史数据，**不得直接删除**；维护前先备份 |
| `backend/data/artifacts/` | 运行产物索引与载荷，清理前确认无在途运行 |
| `backend/tmp/` | 临时抓帧缓存与 `dev-backend.log` / `dev-frontend.log`，停机时可清空 |
| `algorithm/weights/`、`training_data/`、`training_output/` | 本地模型与训练资产，不可再生，须单独备份 |
| `.env.local`、`.env.development.local` | 本地环境与端口覆盖配置 |
| `XNet/`、`algorithm/detection/ultralytics/` | 本地研究/第三方包，不入库 |

---

## 📦 快速启动与配置

1. **安装依赖**：`npm install` 且 `cd backend && npm install`
2. **一键开发启动**（自动为后端注入 Conda `sam` 环境）：
   - 终端执行：`npm run dev:all`（加 `-- --verbose` 显示实时详细日志）
   - Windows 双击：`start-dev.bat`
3. **常用环境变量**（写入 `.env.local` 或 `.env.development.local`）：
   - `IPRIS_BACKEND_PORT` / `PORT`：后端端口（默认 3000，前后端共用 `config/backendPort.mjs`）
   - `IPRIS_CONDA_ENV`：一键启动使用的 Conda 环境名（默认 `sam`）
   - `IPRIS_PYTHON`：显式覆盖 Python 解释器路径
   - `IPRIS_SIM` / `IPRIS_ROBOT_SIM` / `IPRIS_VISION_SIM` / `IPRIS_TASK_SIM`：仿真开关（默认关闭）
   - `IPRIS_REQUIRE_CALIBRATION`：生产环境必须为 `1`

---

## 📂 核心文档索引

| 文档 | 路径 | 说明 |
|------|------|------|
| 开发制度 | `DEVELOPMENT_GUIDE.md` | 任务分类、验收与文档归档 |
| 任务执行与防回归 | `AGENTS.md` | FIX 历史与防回归要点 |
| 当前问题 | `problem.md` | 待解决与待现场验收事项 |
| 已验收功能 | `system_function.md` | 功能档案 |
| 架构与契约 | `docs/design/00-architecture.md` | 分层、存储、API/WS、错误码、权限 |
| 设计索引 | `docs/design/README.md` | 现行设计基线索引与实现状态 |
| 用户手册 | `docs/guides/user-manual.md` | 功能操作指南 |
| 性能审查 | `docs/reviews/cpu-performance-analysis.md` | CPU 占用静态审查（待实测） |

---

**最后更新**：2026-12-09
