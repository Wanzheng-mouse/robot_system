# IPRIS Robot System

面向产线的机械臂无序混装抓取控制系统（视觉感知 + 算法编排 + 任务调度 + 3D 监控与示教）。

---

## 一、目录结构

```text
robot_system/
├── src/                # React 前端源码（组件、Hooks、样式、类型）
├── backend/            # Express 后端（路由、业务服务、SQLite 数据模型、测试）
│   ├── data/db/        # 运行期 SQLite 数据库（自动生成）
│   └── tmp/            # 临时缓存与开发日志
├── algorithm/          # Python 算法层（检测/选择/分割/标定/规划；tools/ 为离线工具）
├── robot/              # 机械臂常驻守护进程、客户端与 SDK
├── config/             # 前后端共享契约（端口、参数 schema）
├── scripts/            # 工程脚本（dev-all.mjs 一键启动器）
├── docs/               # 文档（design/ 设计基线、guides/ 使用手册、archive/ 历史归档）
├── start-dev.bat / .sh # 一键开发启动脚本
└── DEVELOPMENT_GUIDE.md / AGENTS.md / system_function.md / problem.md
```

完整目录清单见 [docs/project-structure.md](docs/project-structure.md)。

---

## 二、环境配置

前置依赖：**Node.js ≥ 18**、**Conda（含 `sam` 环境，Python 3.10+）**。

1. **安装前端依赖**（项目根目录）：
   ```bash
   npm install
   ```
2. **安装后端依赖**：
   ```bash
   cd backend && npm install && cd ..
   ```
3. **准备 Python 环境**（在 Conda `sam` 环境中安装核心依赖）：
   ```bash
   conda activate sam
   pip install torch opencv-python ultralytics pillow numpy
   ```
   > 模型权重放于 `algorithm/weights/`，法奥 SDK 放于 `robot/fairino/`（均不入库，需本地准备）。
4. **本地环境变量（可选）**：在根目录新建 `.env.development.local` 或 `.env.local`：
   ```env
   IPRIS_BACKEND_PORT=3001   # 后端端口（默认 3000，前后端共用）
   IPRIS_CONDA_ENV=sam       # 一键启动使用的 Conda 环境名（默认 sam）
   IPRIS_SIM=0               # 设为 1 开启全链路仿真模式
   ```
   数据库位于 `backend/data/db/`，首次启动自动初始化。

---

## 三、启动方式

- **一键启动（推荐，自动为后端注入 Conda `sam` 环境）**：
  ```bash
  npm run dev:all
  ```
  或 Windows 直接双击根目录 `start-dev.bat`（按 `Ctrl+C` 同时关闭前后端）。
  - 详细日志默认写入 `backend/tmp/dev-backend.log` 与 `dev-frontend.log`；需终端实时查看时执行：
    ```bash
    npm run dev:all -- --verbose
    ```
- **分别启动**：
  ```bash
  npm run dev:backend   # 后端（需在 conda sam 环境或配置 IPRIS_PYTHON）
  npm run dev           # 前端
  ```
- **访问地址**：
  - 前端：`http://localhost:5173`
  - 后端：`http://127.0.0.1:<IPRIS_BACKEND_PORT>`（默认 `3000`）
