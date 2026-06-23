# 文档索引

本文档列出项目仓库中所有 Markdown 文件的位置与说明，按目录层级组织。

---

## 顶层

| 文件 | 说明 |
|------|------|
| [README.md](../README.md) | 项目首页 — 产品简介、开发者快速开始、文档导航、安全说明、技术栈 |
| [docs/user-manual.md](./user-manual.md) | 用户使用手册 — 各功能模块详细操作指南（监控、示教、任务、配置、日志等） |

---

## 开发者文档 `docs/developer/`

| 文件 | 说明 |
|------|------|
| [quickstart.md](./developer/quickstart.md) | 开发者快速入门 — 环境要求、前后端启动、生产部署、数据库初始化、目录结构 |
| [architecture.md](./developer/architecture.md) | 系统架构 — 前后端分层、运行链路、实时通道、数据层、算法与硬件集成 |
| [api-reference.md](./developer/api-reference.md) | API 参考 — REST API、WebSocket、SSE 接口索引 |
| [project-structure.md](./developer/project-structure.md) | 项目结构 — 目录文件职责、依赖与启动、运行时产物、快速定位 |
| [camera-streaming.md](./developer/camera-streaming.md) | 相机视频流 — 协议分层、Python 采集端、后端服务、前端渲染、故障排查 |
| [diagnostic-logs.md](./developer/diagnostic-logs.md) | 诊断日志系统 — schema、事件分类、写入流程、查询 API、实时推送、前端展示 |
| [segmentation-algorithm.md](./developer/segmentation-algorithm.md) | 分割算法 — SAM/GrabCut 说明、输入输出规范、算法对比 |
| [auto-annotation.md](./developer/auto-annotation.md) | 自动标注 — 基于 SAM 的 YOLO 数据集自动化标注方案 |
| [template-builder.md](./developer/template-builder.md) | 模板库模块 — 8 步采集流程、系统架构、安全机制、组件接口、常见问题 |
| [git-guide.md](./developer/git-guide.md) | Git 协作指南 — 多机同步、分支策略、开发工作流程 |
| [security-changelog.md](./developer/security-changelog.md) | 安全变更记录 — 所有安全修复与架构改进历史 |

---

## 组件文档 `docs/developer/components/`

| 文件 | 说明 |
|------|------|
| [monitor-view.md](./developer/components/monitor-view.md) | 实时监控面板 — 摄像头画面、目标检测/选择/分割、3D 机械臂可视化、任务进度追踪 |
| [teach-view.md](./developer/components/teach-view.md) | 示教器控制页面 — 关节/位置控制、路点保存、轨迹执行、紧急停止 |
| [task-view.md](./developer/components/task-view.md) | 任务管理页面 — 任务完整生命周期：创建→启动→暂停→完成/失败→重试→删除 |
| [config-view.md](./developer/components/config-view.md) | 系统配置页面 — 参数配置、标定管理、模型管理、算法训练、模板库 5 个子模块 |
| [log-view.md](./developer/components/log-view.md) | 诊断日志页面 — 多维筛选、统计图表、实时日志流、日志导出 |
| [login-view.md](./developer/components/login-view.md) | 登录页面 — 用户身份认证、角色选择 |
| [sidebar.md](./developer/components/sidebar.md) | 侧边栏导航 — 主导航菜单渲染、角色权限过滤、二级子菜单展开/收起 |
| [camera-stream.md](./developer/components/camera-stream.md) | 相机视频流组件 — CameraStreamV2 / BrowserCameraView / CameraSourcePicker / 相关 hooks API |
| [central-canvas.md](./developer/components/central-canvas.md) | 中央画布组件 — 统一画布壳架构（MessagePanel / PasswordPanel / LogoutConfirmPanel）、z-index 语义化体系 |
| [message-center.md](./developer/components/message-center.md) | 消息中心 — 实时告警与事件展示、未读红点机制、消息抽屉交互 |
| [password-panel.md](./developer/components/password-panel.md) | 修改密码面板 — CentralCanvas 画布壳承载、密码修改交互 |
| [about-panel.md](./developer/components/about-panel.md) | 关于面板 — 系统版本信息、技术支持、CentralCanvas 画布壳渲染 |
| [notice-modal.md](./developer/components/notice-modal.md) | 系统公告弹窗 — 数据驱动渲染、Glassmorphism + Bento Grid 双层结构 |
| [toast.md](./developer/components/toast.md) | Toast 通知组件 — 成功/错误/警告/信息四种提示、React Context 全局管理 |
| [robot-model-3d.md](./developer/components/robot-model-3d.md) | 3D 机械臂可视化 — Three.js 实时渲染 6 轴机械臂模型、关节角度驱动 |
| [algorithm-training-panel.md](./developer/components/algorithm-training-panel.md) | 算法训练面板 — YOLO 模型训练流水线：数据上传、参数配置、训练监控、模型管理 |
| [template-builder.md](./developer/components/template-builder.md) | 模板构建器组件接口文档 — Props、状态管理、3D 可视化、API 调用 |

---

<div align="center">最后更新：2026-06-23</div>
