# 开发者快速入门

## 环境要求

| 项目 | 要求 |
|------|------|
| Node.js | ≥ 18.x |
| npm | ≥ 9.x |
| 操作系统 | Windows 10+ / macOS / Linux |
| 浏览器 | Chrome 90+ / Firefox 90+ / Edge 90+ |

## 环境配置

### 前端环境变量

项目根目录 `.env.local`：

| 变量 | 说明 | 示例 |
|------|------|------|
| `GEMINI_API_KEY` | SAM 标注 API（可选） | `PLACEHOLDER_API_KEY` |

### 后端端口

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| API 端口 | `3000` | 后端监听端口，编辑 `backend/server.ts` 中 `PORT` 修改 |
| 允许跨域 | `localhost:5173`, `localhost:3000` | 开发环境 CORS |

## 启动

### 前端

```bash
cd robot_system
npm install        # 首次
npm run dev        # http://localhost:5173
```

### 后端

```bash
cd robot_system/backend
npm install        # 首次
npm run start      # http://localhost:3000
```

### 并行启动（开发模式）

```bash
# 终端 1：前端
cd robot_system && npm run dev

# 终端 2：后端
cd robot_system/backend && npm run start
```

后端启动成功日志：`🚀 IPRIS 后端服务已就绪`，可访问 `/api/health` 验证。

## 生产部署

```bash
cd robot_system
npm run build                           # 输出到 dist/
set NODE_ENV=production                 # Windows
cd backend && npm run start             # 自动托管 dist/ 静态文件
```

## 数据库

| 文件 | 位置 | 说明 |
|------|------|------|
| `users.db` | `backend/` | 用户账户 |
| `tasks.db` | `backend/` | 任务记录 |
| `training.db` | `backend/` | 训练历史 |
| `models.db` | `backend/` | 模型配置 |
| `system_logs.db` | `backend/` | 系统日志 |
| `algorithm_results.db` | `backend/` | 算法结果 |

首次启动后端时自动创建所有数据库文件并执行迁移。

## 网络配置

| 服务 | 默认地址 |
|------|----------|
| 前端（开发） | `http://localhost:5173` |
| 后端 API | `http://localhost:3000` |
| 机械臂 | `192.168.58.4`（端口 8080） |

机械臂需与控制电脑处于同一网络段，IP 变更需同步修改后端配置文件。

## 项目目录

```
robot_system/
├── App.tsx              # React 主入口
├── components/          # UI 组件
├── hooks/               # React Hooks
├── backend/             # Express 后端
│   ├── routes/          # API 路由
│   ├── db/              # SQLite 模型
│   ├── services/        # 业务服务
│   └── server.ts        # 服务入口
├── algorithm/           # Python 视觉算法
├── docs/                # 文档
└── stores/              # Zustand 状态
```

---

<div align="center">文档版本 v1.0.0 · 最后更新 2026-06-23</div>
