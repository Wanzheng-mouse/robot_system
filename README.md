# IPRIS Robot System

智能机器人控制系统 — 集成视觉检测、任务调度与机械臂控制的综合平台。

## 快速开始

### 前提

| 项目 | 版本要求 |
|------|----------|
| Node.js | ≥ 18.x |
| npm | ≥ 9.x |
| 操作系统 | Windows 10+ / macOS / Linux |
| 机械臂 | 飞科林 FR5（可选，无硬件可启动 UI 体验） |

### 启动

```bash
# 1. 克隆并安装前端依赖
git clone <repo-url>
cd robot_system
npm install

# 2. 配置环境变量（可选，默认值即可运行）
#    参考 .env.local.example，若无则仅 SAM 标注功能不可用

# 3. 启动后端（新开终端）
cd backend
npm install
npm run start

# 4. 启动前端（新开终端）
cd ../
npm run dev

# 5. 打开浏览器访问 http://localhost:5173
```

| 默认账户 | 密码 | 角色 |
|----------|------|------|
| `admin` | `password123` | 管理员 |
| `operator` | `password123` | 操作员 |
| `engineer` | `password123` | 工程师 |

> 首次登录后请立即修改默认密码。

## 文档导航

| 文档 | 说明 |
|------|------|
| [用户使用手册](docs/user-manual.md) | 各功能模块详细操作指南 |
| [开发者快速入门](docs/developer/quickstart.md) | 环境配置、前后端启动、部署 |
| [系统架构](docs/developer/architecture.md) | 前后端分层、实时通道、数据流 |
| [API 参考](docs/developer/api-reference.md) | REST API 与 WebSocket 接口 |
| [项目结构](docs/developer/project-structure.md) | 目录结构、文件职责 |
| [安全变更记录](docs/developer/security-changelog.md) | 安全修复与加固历史 |

## 安全说明

- 密码至少 8 位，需包含大小写字母、数字和特殊字符，加密存储
- 登录、改密和 AI 推理有速率限制，防止暴力破解
- WebSocket 实时通道需登录认证

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS |
| 后端 | Express + TypeScript + SQLite |
| 算法 | Python 3 + OpenCV + SAM |
| 实时 | WebSocket + SSE |
| 3D | Three.js + React Three Fiber |

---

<div align="center">IPRIS Robot System · 文档版本 v2.0.0</div>
