# IPRIS 安全加固变更记录

记录系统在安全方面的修复和加固措施。

## v2.3.0（2026-06-23）

### 安全修复

| 编号 | 级别 | 问题 | 修复 | 文件 |
|------|------|------|------|------|
| SEC-1 | CRITICAL | 路径遍历 | `resolveWorkspacePath` 解析后路径必须在 `PROJECT_ROOT` 内 | `robotRoutes.js` |
| SEC-2 | HIGH | 硬编码 session secret | 随机化：`crypto.randomBytes(32).toString('hex')` | `server.ts` |
| SEC-3 | HIGH | x-user-role 头伪造 | 前端移除 `x-user-role` 请求头 | `useModelManagement.ts`, `ConfigView.tsx` |
| SEC-4 | CRITICAL | 命令注入 | 新增 6 个输入校验函数（`validateJoints`、`validatePosition`、`validateSpeed`、`validateGripper`、`sanitizePyString`、白名单过滤）+ 12 处路由入口拦截 | `robotRoutes.js` |
| SEC-5 | HIGH | WebSocket 未认证 | `/ws/logs` 和 `/ws/camera` 升级前校验 session | `server.ts`, `cameraService.ts`, `logService.js` |
| SEC-6 | MEDIUM | 推理接口无限流 | 新增 `inferenceLimiter`（10 次/分钟/IP） | `rateLimit.js`, `detectionRoutes.js` |
| SEC-7 | MEDIUM | Python 路径注入 | 新增 `validateBuildPath`（独立于 SEC-4 的路径字符白名单校验） | `robotRoutes.js` |

### 架构改进

| 改进 | 说明 | 文件 |
|------|------|------|
| ErrorBoundary | React 渲染异常恢复，防止白屏崩溃 | `index.tsx`, `ErrorBoundary.tsx` |
| 优雅关停 | `SIGTERM`/`SIGINT` 信号处理，清理 WebSocket 和子进程 | `server.ts`, `cameraService.ts`, `logService.js` |
| uncaughtException | 未捕获异常后 1 秒退出，由进程管理器重启 | `server.ts` |
| configRoutes 挂载 | 生产环境 `/api/config/*` 可用 | `server.ts` |
| LogEntry 类型统一 | 消除 `types.ts` 与 `useLogLogic.ts` 的类型冲突 | `types.ts`, `useLogLogic.ts` |
| 健康检查去重 | 删除 `userRoutes.js` 重复的 `/api/health` | `userRoutes.js` |

### 标定管理功能

| 组件 | 说明 | 文件 |
|------|------|------|
| CalibrationPanel | 标定管理主页面（状态总览 + 子组件） | `components/calibration/CalibrationPanel.tsx` |
| HandEyeCalibration | 手眼标定矩阵（4×4）查看与编辑 | `components/calibration/HandEyeCalibration.tsx` |
| TcpCalibration | TCP 偏移（dx/dy/dz/rx/ry/rz）查看与编辑 | `components/calibration/TcpCalibration.tsx` |
| ConfigView 路由 | 新增 `calibration` 子页签 | `components/ConfigView.tsx` |
| Sidebar 菜单 | config 子菜单新增"标定管理" | `components/Sidebar.tsx` |
| TemplateBuilder | 删除硬编码矩阵，从 configDB 读取 | `components/TemplateBuilder.tsx` |

### 死代码清理

| 清理项 | 说明 |
|--------|------|
| `stores/pickStore.ts` | 从未被导入，已删除 |
| `stores/robotStore.ts` | 从未被导入，已删除 |
| `stores/uiStore.ts` | 从未被导入，已删除 |
| `components/pick/PickWorkbench.tsx` | 未路由，已删除 |
| `components/debug/AlgorithmDebug.tsx` | 未路由，已删除 |
