# P0 安全缺陷修复计划

## 概述
修复 IPRIS Robot System 的两个 P0 级安全问题：(1) 权限校验绕过及 API 无鉴权；(2) Session secret 硬编码与 CORS 白名单不适配部署环境。平台：web。

## 技术方案

| 维度 | 选择 | 理由 |
|------|------|------|
| 鉴权策略 | 统一使用 `requireAuth` 中间件从 `req.session` 读取角色 | session 是服务端状态，客户端无法伪造 |
| 管理员校验 | 新增 `requireAdmin` 中间件从 `req.user.role` 校验 | 替代当前从 body/header 读角色的漏洞 |
| Session Secret | 优先读 `process.env.SESSION_SECRET`，缺省时开发环境用固定值并告警 | 生产环境必须通过环境变量注入 |
| CORS | 动态读取 `COZE_PROJECT_DOMAIN_DEFAULT` 环境变量加入白名单 | 适配沙箱/云部署域名 |

## 功能模块

### 1. 鉴权中间件重构 (`backend/middleware/auth.js`)
- `requireAuth`：已有，保持不变（从 `req.session.userId` 校验登录态，注入 `req.user`）
- 新增 `requireAdmin`：在 `requireAuth` 基础上校验 `req.user.role === 'admin'`
- 删除 `modelRoutes.js` 中旧的 `requireAdmin`（从 body/header 读角色的版本）

### 2. API 路由鉴权补全
为以下路由文件添加 `requireAuth`，关键管理操作加 `requireAdmin`：
- `taskRoutes.js` — 创建/删除/启动任务需 admin
- `modelRoutes.js` — 上传/删除/激活模型需 admin，查看所有角色可访问
- `detectionRoutes.js` — 检测接口需登录
- `trainingRoutes.js` — 训练相关需登录，启动/停止训练需 admin
- `robotRoutes.js` — 控制接口需登录，关键操作需 admin
- `systemRoutes.js` — metrics 公开（登录页健康检查依赖），其余需登录
- `cameraRoutes.js` — 需登录
- `logRoutes.js` — 需登录

白名单（无需鉴权）：
- `GET /api/health` — 登录页数据库状态检测
- `POST /api/login` — 登录接口
- `POST /api/change-password` — 自身已有 `requireAuth`

### 3. Session Secret 与 CORS 修复 (`backend/server.ts`)
- Session secret：`process.env.SESSION_SECRET || 'ipris-dev-secret-change-me'`，开发环境缺省时打印告警日志
- CORS origin：动态数组，基础包含 localhost，额外读取 `COZE_PROJECT_DOMAIN_DEFAULT` 并将其 `https://` 前缀版本加入白名单

## 是否有原型设计
否

## 实施步骤

1. **重构鉴权中间件** — 在 `backend/middleware/auth.js` 新增 `requireAdmin`，删除 `modelRoutes.js` 中旧的本地版本；涉及文件：`backend/middleware/auth.js`、`backend/routes/modelRoutes.js`
2. **为所有 API 路由添加 requireAuth/requireAdmin** — 逐一修改 8 个路由文件，按最小权限原则分配；涉及文件：`backend/routes/*.js`
3. **修复 Session Secret 和 CORS 配置** — `server.ts` 中 secret 读环境变量，CORS 动态添加部署域名；涉及文件：`backend/server.ts`
4. **验证与测试** — 通过 `test_run` 执行静态检查 + 接口冒烟测试，确认鉴权生效且正常流程不受影响
