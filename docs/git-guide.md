# IPRIS Robot System - Git 协作指南

本文档说明如何在多台电脑之间同步代码。

---

## 📦 仓库信息

- **仓库地址**：`git@github.com:Wanzheng-mouse/robot_system.git`
- **仓库URL**：https://github.com/Wanzheng-mouse/robot_system

---

## 🚀 首次配置（一台新电脑）

### 1. 克隆仓库

```bash
git clone git@github.com:Wanzheng-mouse/robot_system.git
cd robot_system
```

### 2. 安装前端依赖

```bash
npm install
```

### 3. 安装后端依赖

```bash
cd backend
npm install
cd ..
```

### 4. 安装 Python 依赖（可选）

如需运行目标检测/分割算法，需要安装：

```bash
pip install ultralytics opencv-python torch
```

### 5. 配置环境变量

复制 `.env.local.example`（如果存在）为 `.env.local`，并根据本地环境配置必要的环境变量。

---

## 🚀 启动开发服务器



#### 启动后端

```bash
cd backend
npm run start
```

后端服务运行在 http://localhost:3000

#### 启动前端（新终端窗口）

```bash
npm run dev
```

前端服务运行在 http://localhost:5173

> 注意：前端默认连接后端 http://localhost:3000，如果后端端口不是 3000，需要修改前端配置。

---

## 🔄 代码同步

### 拉取最新代码（开始工作前）

```bash
git pull origin main
```

### 推送代码（完成工作后）

```bash
git add .
git commit -m "描述本次修改内容"
git push origin main
```

---

## 📂 仓库内容说明

### ✅ 上传到 GitHub 的内容

| 类别 | 内容 |
|------|------|
| **前端代码** | React 组件、页面、Hooks |
| **后端代码** | Express 路由、数据库模型、服务 |
| **算法代码** | YOLO 检测、目标选择、图像分割（不含 ultralytics 包） |
| **配置文件** | package.json、tsconfig.json、Vite 配置等 |
| **文档** | README.md、user-manual.md |

### ❌ 不上传的内容（本地安装）

| 内容 | 说明 | 安装方式 |
|------|------|----------|
| `node_modules/` | 前端依赖 | `npm install` |
| `backend/node_modules/` | 后端依赖 | `cd backend && npm install` |
| `algorithm/detection/ultralytics/` | YOLO 算法包 | `pip install ultralytics` |
| `*.db` | 数据库文件 | 运行后端自动生成 |
| `dist/` | 构建输出 | `npm run build` |
| `algorithm/training_data/` | 训练图片 | 本地采集 |
| `algorithm/training_output/` | 训练结果 | 本地生成 |
| `algorithm/weights/` | 模型权重 | 手动下载 |
| `.env.local` | 环境变量 | 本地配置 |
| `.claude/` | Claude Code 配置 | 不需要 |

---

## 🛠️ Git 基本操作

### 查看当前状态

```bash
git status
```

### 查看修改内容

```bash
git diff
```

### 查看提交历史

```bash
git log --oneline
```

### 撤销未提交的修改

```bash
git checkout -- .
```

### 创建新分支（可选）

```bash
git checkout -b feature/新功能名
```

### 切换分支

```bash
git checkout main
```

### 合并分支

```bash
git merge feature/新功能名
```

---

## ⚠️ 注意事项

1. **不要上传大文件**：模型权重（*.pt, *.pth）、训练数据等不要提交
2. **保护隐私**：不要上传包含密码、API Key 等敏感信息的文件
3. **先 pull 再 push**：推送代码前先拉取最新版本，避免冲突
4. **提交描述清晰**：每次 commit 说明做了什么修改

---

## 🔧 常见问题

### Q: 推送时报错 "The branch has diverged"

先拉取远程修改，再推送：

```bash
git pull --rebase origin main
git push origin main
```

### Q: 拉取时报错 "Permission denied"

检查 SSH Key 是否配置正确：

```bash
ssh -T git@github.com
```

如果显示 "Hi Wanzheng-mouse!" 则配置成功。

### Q: 想放弃本地修改，强制同步远程

```bash
git fetch origin
git reset --hard origin/main
```

---

## 📞 获取帮助

如遇到问题，请检查：
1. GitHub SSH Key 是否添加：https://github.com/settings/keys
2. 网络连接是否正常
3. Git 是否正确安装