# 紧急中止功能完善计划

## 概述
在监控界面的"紧急中止"按钮增加完整功能：点击后确认 → 后端杀掉所有正在运行的算法子进程（检测、训练、相机采集等）+ 停止机械臂 → 前端显示 Toast 提示。不需要独立的"中止态"页面，中止完成后页面恢复正常显示。平台：web。

## 技术方案

| 维度 | 选择 | 理由 |
|------|------|------|
| 子进程追踪 | 全局 ProcessRegistry 单例 | 所有 spawn 调用统一注册/注销，紧急中止时遍历杀进程 |
| 进程杀除策略 | SIGTERM → 500ms → SIGKILL | 优雅退出 + 兜底强杀 |
| 状态广播 | WebSocket logService 频道 | 已有 WS 基础设施，复用 broadcast 能力 |
| 前端反馈 | Toast 提示 | 点击确认后显示"所有算法已紧急中止"，不需要页面状态切换 |

## 功能模块

### 1. ProcessRegistry（全局子进程注册中心）
新建 `backend/services/processRegistry.ts`，职责：
- `register(key, childProcess)` — 每次 spawn 后注册，返回 token 对象含 onExit 回调
- `unregister(key)` — 进程正常退出时注销
- `killAll()` — 遍历所有注册进程，SIGTERM → 等 500ms → SIGKILL，返回杀除结果摘要
- `list()` — 列出当前活跃进程（调试用）

字段示例：
```
{ key: "detection:run_20240101", pid: 12345, spawnArgs: ["python","-u","detect.py"], startedAt: 1704067200000 }
```

### 2. 改造现有 spawn 调用
在以下文件中，将裸 `spawn()` 调用改为 `register + spawn`：
- `detectionRoutes.js` — 2 处 spawn（检测、分割）
- `trainingRoutes.js` — 1 处 spawn（训练）
- `cameraService.ts` — workers 内部 spawn
- `robotRoutes.js` — 多处 spawn（机械臂操作、模板构建等）

### 3. emergency-stop 接口改造
改造 `robotRoutes.js` 的 `/robot/emergency-stop`：
1. 调用 `processRegistry.killAll()` 杀掉所有算法子进程
2. 调用 robot_client Python 急停（保留原有逻辑）
3. 通过 `logService.broadcast()` 广播 `{ type: 'emergency_stop' }`
4. 返回杀除摘要给前端（杀掉了几个进程、机械臂是否停止成功）

### 4. 前端交互
- 点击"紧急中止"按钮 → 弹出确认弹窗
- 确认后调用 `POST /api/robot/emergency-stop`
- 收到成功响应后显示 Toast："已终止 N 个算法进程，机械臂已停止"
- 不切换页面状态，用户可重新启动算法

## 是否有原型设计
是（设计引导工具已开启）

## 实施步骤
1. 阶段一：原型设计 — 设计监控面板正常态 + 紧急中止确认弹窗 + Toast 提示（已完成）
2. 阶段二：创建 ProcessRegistry 全局子进程注册中心 — `backend/services/processRegistry.ts`
3. 阶段二：改造现有 spawn 调用接入 ProcessRegistry — `detectionRoutes.js`、`trainingRoutes.js`、`cameraService.ts`、`robotRoutes.js`
4. 阶段二：改造 emergency-stop 接口 — `robotRoutes.js`
5. 阶段二：前端紧急中止按钮交互（确认弹窗 + Toast） — `MonitorView.tsx`

## 页面规格

##### @nav(web-topbar)
> type: topbar
> platform: web

- @page(/) 监控面板
- @page(/tasks) 任务管理
- @page(/teach) 示教器
- @page(/config) 系统配置
- @page(/logs) 诊断日志

##### @page(/) 监控面板

**核心职责**：实时监控算法运行状态、相机画面、机械臂3D视图，提供紧急中止能力。
**访问路径**：顶部导航直达。
**布局**：顶部状态栏（含紧急中止按钮）→ 左侧相机/检测区 → 右侧机械臂3D视图 → 底部控制面板。

**弹窗 confirm-emergency-stop**：
- 标题："确认紧急中止"
- 内容：所有正在运行的算法进程将被终止，机械臂将立即停止运动。
- 操作：确认（执行中止）、取消（关闭弹窗）

**交互说明**

| 元素 | 动作 | 响应 | 传参 | 备注 |
|------|------|------|------|------|
| 紧急中止按钮 | 点击 | 弹出 @modal(confirm-emergency-stop) | — | — |
| 确认中止 | 点击 | POST /api/robot/emergency-stop → 关闭弹窗 → 显示 Toast"已终止N个算法进程" | — | 弹窗内 |
| 取消 | 点击 | 关闭弹窗 | — | 弹窗内 |
