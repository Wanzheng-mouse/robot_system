# IPRIS Robot System - 项目结构

本文档展示完整的项目目录结构及其说明。

---

## 🏗️ 完整目录结构

```
robot_system/                    # 项目根目录
│
├── .env.local                  # ⚠️ 本地环境变量（不上传）
├── .gitignore                  # ✅ Git 忽略配置
│
├── App.tsx                     # ✅ React 主应用入口
├── index.tsx                   # ✅ React DOM 挂载
├── index.html                  # ✅ HTML 入口
├── index.css                   # ✅ 全局样式（Tailwind）
├── types.ts                    # ✅ TypeScript 类型定义
├── metadata.json               # ✅ 应用元数据
├── package.json                # ✅ 前端依赖配置
├── package-lock.json           # ✅ 依赖版本锁定
├── tsconfig.json               # ✅ TypeScript 配置
├── vite.config.ts              # ✅ Vite 构建配置
├── start-dev.bat               # ✅ Windows 启动脚本
├── start-dev.sh                # ✅ Linux/Mac 启动脚本
│
├── components/                 # ✅ React UI 组件目录
│   ├── LoginView.tsx          # 登录页面
│   ├── MonitorView.tsx        # 实时监控面板（含任务执行横幅）
│   ├── TaskView.tsx           # 任务管理界面
│   ├── TeachView.tsx          # 示教器控制界面
│   ├── ConfigView.tsx         # 系统配置界面
│   ├── LogView.tsx            # 诊断日志界面
│   ├── Sidebar.tsx            # 侧边栏导航
│   ├── CameraStream.tsx       # 摄像头画面组件
│   ├── RobotModel3D.tsx       # Three.js 3D 机械臂可视化
│   ├── NoticeModal.tsx        # 通知弹窗
│   ├── TemplateBuilder.tsx    # 数据采集模板构建工具
│   ├── AlgorithmTrainingPanel.tsx  # 算法训练流水线面板
│   │
│   └── Canvas/                # 中央画布（用户菜单统一弹层）★
│       ├── CentralCanvas.tsx  #   统一画布壳（背景/ESC/X/z-account-panel）
│       └── Panels.tsx         #   3 个面板（消息中心/改密/退出登录）
│
├── hooks/                      # ✅ React 自定义 Hooks
│   ├── useMonitorLogic.ts     # 监控业务逻辑（检测/选择/分割）
│   ├── useTaskLogic.ts        # 任务状态管理（创建/启动/完成/失败）
│   ├── useModelManagement.ts  # 模型管理逻辑
│   ├── useTrainingLogic.ts    # 训练流水线逻辑
│   └── useLogLogic.ts        # 日志获取与筛选
│
├── docs/                       # ✅ 文档目录
│   ├── user-manual.md         # 用户使用手册
│   └── git-guide.md           # Git 协作指南
│
├── backend/                   # ✅ Express.js 后端服务
│   ├── server.ts              # Express 主入口（中间件 + 路由）
│   ├── vitePlugin.ts         # Vite 开发插件
│   ├── package.json          # 后端依赖配置
│   ├── package-lock.json     # 后端依赖版本锁定
│   │
│   ├── routes/               # API 路由
│   │   ├── userRoutes.js     # 用户认证路由
│   │   ├── robotRoutes.js    # 机械臂控制路由（关节/TCP/轨迹）
│   │   ├── detectionRoutes.js  # YOLO 检测路由
│   │   ├── systemRoutes.js   # 系统指标/健康检查路由
│   │   ├── logRoutes.js      # 日志查询路由
│   │   ├── modelRoutes.js    # 模型管理路由
│   │   ├── taskRoutes.js     # 任务管理路由
│   │   └── trainingRoutes.js # 训练流水线路由
│   │
│   ├── services/             # 服务模块
│   │   └── cameraService.ts  # 摄像头 WebSocket 流服务
│   │
│   ├── db/                  # SQLite 数据访问层
│   │   ├── database.js      # 数据库初始化
│   │   ├── userModel.js     # 用户数据模型
│   │   ├── logModel.js      # 日志数据模型
│   │   ├── modelModel.js    # 模型数据模型
│   │   ├── taskModel.js     # 任务数据模型
│   │   └── trainingModel.js # 训练数据模型
│   │
│   ├── users.db             # ⚠️ 用户数据库（不上传，运行自动生成）
│   ├── models.db             # ⚠️ 模型数据库（不上传，运行自动生成）
│   ├── tasks.db             # ⚠️ 任务数据库（不上传，运行自动生成）
│   ├── system_logs.db        # ⚠️ 系统日志数据库（不上传，运行自动生成）
│   ├── training.db           # ⚠️ 训练数据库（不上传，运行自动生成）
│   ├── algorithm_results.db  # ⚠️ 算法结果数据库（不上传，运行自动生成）
│   │
│   └── node_modules/        # ❌ 后端依赖（不上传，npm install 安装）
│
├── algorithm/               # ✅ Python 算法模块
│   ├── detection/
│   │   └── YOLODetector.py  # YOLO 目标检测
│   │
│   ├── selection/
│   │   └── TargetSelection.py  # 目标选择算法（灰度质心）
│   │
│   ├── segment/
│   │   ├── TargetSegment.py    # SAM 图像分割
│   │   ├── 同源合成数据生成v4.py   # 数据增强脚本
│   │   └── 基于SAM的自动标注.py    # 自动标注脚本
│   │
│   ├── camera/
│   │   └── RealTimeCamera.py   # 实时摄像头采集
│   │
│   ├── template/
│   │   ├── Simple.py           # 简单模板
│   │   ├── cluster.py          # 图像聚类模板
│   │   └── fairino/            # 飞科林机器人模板
│   │       ├── Robot.py        # Python SDK
│   │       ├── Robot.c         # C 绑定
│   │       ├── setup.py        # 安装脚本
│   │       └── README.txt     # 说明文档
│   │
│   ├── validateModel.py       # 模型验证脚本
│   │
│   ├── weights/              # ❌ 模型权重（不上传，需手动下载）
│   │   ├── YOLO/             # YOLO 模型权重
│   │   └── SAM/              # SAM 模型权重（~3.4GB）
│   │
│   ├── training_data/       # ❌ 训练数据（不上传，本地采集）
│   │
│   ├── training_output/     # ❌ 训练输出（不上传，本地生成）
│   │
│   ├── __pycache__/         # ❌ Python 缓存（不上传）
│   │
│   └── detection/ultralytics/  # ❌ ultralytics 包（不上传，pip install）
│
├── XNet/                    # ❌ 扩展神经网络研究模块（不上传）
│   ├── SAM/                 # SAM 模型
│   ├── ultralytics/         # ultralytics
│   ├── yolo11n.pt           # YOLO 模型权重
│   ├── prepare_and_train.py
│   ├── train.py
│   └── test.py
│
├── dist/                    # ❌ 构建输出（不上传，npm run build 生成）
│
├── .claude/                 # ❌ Claude Code 配置（工具专用）
│
└── README.md                # ✅ 项目说明文档
```

---

## 📋 文件状态说明

| 标记 | 含义 | 处理方式 |
|------|------|----------|
| ✅ | 上传到 GitHub | 直接同步 |
| ❌ | 不上传 GitHub | 本地生成或安装 |
| ⚠️ | 敏感文件不上传 | 本地配置文件 |

---

## 📦 新电脑首次配置

克隆仓库后，按以下顺序安装依赖：

### 1. 安装前端依赖

```bash
npm install
```

### 2. 安装后端依赖

```bash
cd backend
npm install
cd ..
```

### 3. 安装 Python 算法依赖

```bash
# 基础依赖
pip install opencv-python

# YOLO 检测（包含 ultralytics）
pip install ultralytics

# SAM 分割（如需要）
# SAM 模型权重需从 https://github.com/facebookresearch/segment-anything 下载
```

### 4. 数据库初始化

数据库文件（*.db）会在后端首次运行时自动创建，无需手动初始化。

---

## 🗂️ 目录用途详解

### 前端目录 (`/`)

| 文件/目录 | 用途 |
|-----------|------|
| `App.tsx` | 主应用组件，包含路由、权限控制、任务状态管理 |
| `components/` | 所有 UI 组件，按功能模块划分 |
| `components/Canvas/CentralCanvas.tsx` | 统一中央画布壳（用户菜单 3 类弹层共用）★ v1.0.0 |
| `components/Canvas/Panels.tsx` | 画布承载的 3 个面板（消息/改密/退出登录）★ v1.0.0 |
| `hooks/` | 业务逻辑 Hook，封装 API 调用和数据处理 |
| `types.ts` | 共享的 TypeScript 类型定义 |

### 后端目录 (`backend/`)

| 文件/目录 | 用途 |
|-----------|------|
| `server.ts` | Express 服务器主入口，配置中间件和路由 |
| `routes/` | API 路由处理，按功能模块划分 |
| `services/` | 公共服务，如摄像头流媒体服务 |
| `db/` | SQLite 数据库的数据访问层 |

### 算法目录 (`algorithm/`)

| 文件/目录 | 用途 |
|-----------|------|
| `detection/` | YOLO 目标检测模块 |
| `selection/` | 目标选择算法（灰度质心计算） |
| `segment/` | SAM 图像分割模块 |
| `camera/` | 摄像头采集和视频流服务 |
| `template/` | 机器人控制模板 |

---

## ⚙️ 环境变量

克隆后需要创建 `.env.local` 文件：

```bash
# 复制示例配置
cp .env.local.example .env.local
```

或手动创建：

```bash
# .env.local
GEMINI_API_KEY=your_api_key_here
```

---

## 🐛 常见问题

### Q: 缺少依赖报错

```bash
# 前端缺失
npm install

# 后端缺失
cd backend && npm install

# Python 缺失
pip install ultralytics opencv-python torch
```

### Q: 摄像头无法使用

1. 检查摄像头是否正常连接
2. 修改后端配置 `CAMERA_INDEX`（默认 0）
3. 检查摄像头权限

### Q: 数据库初始化失败

删除 `backend/*.db` 文件，后端会自动重新创建。

---

## 📂 相关文档

| 文档 | 路径 | 说明 |
|------|------|------|
| 用户手册 | `docs/user-manual.md` | 详细功能操作指南 |
| Git 协作指南 | `docs/git-guide.md` | 多电脑同步操作说明 |
| 相机视频流 | `docs/camera-streaming.md` | 视频流架构与实现详解 |
| 分割算法 | `docs/segmentation-algorithm.md` | SAM/GrabCut 分割算法说明 |
| 模板库模块 | `docs/template-builder.md` | TemplateBuilder 技术文档 |
| 自动标注方案 | `docs/auto-annotation.md` | 基于 SAM 的 YOLO 数据集标注 |
| README | `README.md` | 项目概览和技术栈 |
| 组件文档 | `docs/components/` | 各页面组件详细技术文档 |
| 中央画布 | `docs/components/central-canvas.md` | 用户菜单统一弹层架构（Props/规格/动画/扩展指南）★ |
| 密码面板 | `docs/components/password-panel.md` | 画布内的修改密码面板（替代旧 change-password-modal.md）★ |

---

**最后更新**：2026-06-01