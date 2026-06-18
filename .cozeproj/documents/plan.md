# 紧急中止功能完善计划

## 概述
在监控界面的"紧急中止"按钮增加完整功能：点击后不仅停止机械臂，还要杀掉后端所有正在运行的算法子进程（检测、训练、相机采集等），并通过 WebSocket 广播中止状态给所有前端客户端，前端同步更新 UI 显示中止态。平台：web。

## 技术方案

| 维度 | 选择 | 理由 |
|------|------|------|
| 子进程追踪 | 全局 ProcessRegistry 单例 | 所有 spawn 调用统一注册/注销，紧急中止时遍历杀进程 |
| 进程杀除策略 | SIGTERM → 500ms → SIGKILL | 优雅退出 + 兜底强杀 |
| 状态广播 | WebSocket logService 频道 | 已有 WS 基础设施，复用 logService 的 broadcast 能力 |
| 前端状态 | React Context/全局 state | 已有 App 级 state 管理模式，无需引入新状态库 |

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
3. 通过 `logService.broadcast()` 广播 `{ type: 'emergency_stop', status: 'activated' }`
4. 返回杀除摘要给前端

### 4. 前端中止状态管理
- App 级新增 `emergencyStopped: boolean` 状态
- WebSocket 收到 `emergency_stop` 消息时设置 `emergencyStopped = true`
- 监控页面在中止态下：禁用启动按钮、显示红色横幅警告、紧急中止按钮变为"解除中止"
- 解除中止：前端调用新接口 `/api/robot/emergency-reset`，重置状态

### 5. 解除中止接口
新增 `POST /api/robot/emergency-reset`（requireAuth + requireAdmin）：
- 重置后端中止标记
- 广播 `{ type: 'emergency_stop', status: 'reset' }`
- 前端收到后恢复 UI

## 是否有原型设计
是（设计引导工具已开启）

## 实施步骤
1. 阶段一：原型设计 — 加载 design-canvas 技能，设计紧急中止相关 UI 状态（红色警告横幅、按钮状态切换、中止态整体布局）
2. 阶段二：创建 ProcessRegistry 全局子进程注册中心 — `backend/services/processRegistry.ts`
3. 阶段二：改造现有 spawn 调用接入 ProcessRegistry — `detectionRoutes.js`、`trainingRoutes.js`、`cameraService.ts`、`robotRoutes.js`
4. 阶段二：改造 emergency-stop 接口并新增 emergency-reset 接口 — `robotRoutes.js`
5. 阶段二：前端紧急中止状态管理与 UI 响应 — `MonitorView.tsx`、`App.tsx`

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

**状态**：
- 紧急中止态：页面顶部显示红色警告横幅"系统已紧急中止"，所有启动/执行按钮禁用，紧急中止按钮变为"解除中止"（灰色）

**交互说明**

| 元素 | 动作 | 响应 | 传参 | 备注 |
|------|------|------|------|------|
| 紧急中止按钮 | 点击 | 弹出 @modal(confirm-emergency-stop) | — | 正常态 |
| 确认中止 | 点击 | POST /api/robot/emergency-stop → 显示中止态 | — | 弹窗内 |
| 解除中止按钮 | 点击 | POST /api/robot/emergency-reset → 恢复正常态 | — | 中止态 |
| 启动/执行按钮 | 点击 | 无响应（disabled） | — | 仅中止态 |
| 红色警告横幅 | — | 静态展示"系统已紧急中止 — 所有算法进程已终止" | — | 仅中止态 |
