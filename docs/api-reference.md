# IPRIS Robot System API 与实时通道索引

本文档按当前 `backend/routes/` 代码整理接口入口。所有 REST API 默认挂载在 `/api` 下；开发环境由 Vite 将 `/api` 代理到 `http://localhost:3000`。

## 1. 基础信息

| 项 | 值 |
|---|---|
| 开发前端 | `http://localhost:5173` |
| 后端 API | `http://localhost:3000` |
| 健康检查 | `GET /api/health` |
| Cookie | `ipris.sid` |
| 前端请求凭证 | 登录、改密、退出等接口需要 `credentials: 'include'` |

后端端口被占用时会自动从 `3000` 向后尝试到 `3009`，但 Vite 代理配置固定指向 `3000`。如果后端实际落到其他端口，开发代理也需要同步调整。

## 2. 用户与会话

文件：`backend/routes/userRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/health` | 用户路由健康检查 |
| `POST` | `/api/login` | 登录，兼容旧调用 |
| `POST` | `/api/user/login` | 登录，`/api/user` 挂载形式 |
| `GET` | `/api/user/me` | 获取当前登录用户 |
| `POST` | `/api/user/change-password` | 修改密码，需要登录 |
| `POST` | `/api/user/logout` | 退出登录并销毁 session |

说明：

- `server.ts` 同时挂载 `app.use('/api/user', userRoutes)` 与 `app.use('/api', userRoutes)`。
- 登录和改密有速率限制。
- 密码使用 bcrypt 哈希，启动时自动迁移旧密码字段。

## 3. 视觉算法与历史结果

文件：`backend/routes/detectionRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/detect` | 目标检测 |
| `POST` | `/api/select` | 自动目标选择 |
| `POST` | `/api/select-manual` | 手动选择目标 |
| `POST` | `/api/segment` | 图像分割 |
| `POST` | `/api/pose` | 位姿估计 |
| `GET` | `/api/results` | 按日期查询历史算法结果 |
| `GET` | `/api/results/dates` | 获取存在算法结果的日期列表 |

典型调用链：

```text
detect -> select/select-manual -> segment -> pose
```

## 4. 相机

文件：`backend/routes/cameraRoutes.js` 与 `backend/services/cameraService.ts`

| 方法/协议 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/cameras` | 枚举 OpenCV/RealSense 相机 |
| `WS` | `/ws/camera?id=0&type=webcam` | 单目相机视频流 |
| `WS` | `/ws/camera?id=0&type=realsense&serial=xxx&stream=color` | RealSense 彩色流 |
| `WS` | `/ws/camera?id=0&type=realsense&serial=xxx&stream=depth` | RealSense 深度流 |

`/api/cameras` 会运行 `algorithm/camera/RealTimeCamera.py --list`。脚本或相机 SDK 可能输出日志，后端应只解析其中的 JSON 相机对象。

## 5. 机械臂与模板

文件：`backend/routes/robotRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/robot/status` | 机械臂连接与状态 |
| `POST` | `/api/robot/emergency-stop` | 紧急停止 |
| `GET` | `/api/robot/joints` | 当前关节角 |
| `GET` | `/api/robot/tcp` | 当前 TCP 位姿 |
| `POST` | `/api/robot/move_joints` | 按关节角移动 |
| `POST` | `/api/robot/move_tcp` | 按 TCP 位姿移动 |
| `GET` | `/api/robot/waypoints` | 获取路点 |
| `POST` | `/api/robot/waypoints` | 保存路点 |
| `POST` | `/api/robot/execute_trajectory` | 执行轨迹 |
| `POST` | `/api/robot/grasp` | 抓取 |
| `POST` | `/api/robot/place` | 放置 |
| `POST` | `/api/template/cluster` | 模板图像聚类 |

## 6. 任务

文件：`backend/routes/taskRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/tasks` | 任务列表，支持分页和筛选 |
| `GET` | `/api/tasks/stats` | 任务统计 |
| `GET` | `/api/tasks/:id` | 任务详情 |
| `POST` | `/api/tasks` | 创建任务 |
| `PUT` | `/api/tasks/:id/start` | 启动任务 |
| `PUT` | `/api/tasks/:id/progress` | 更新任务进度 |
| `PUT` | `/api/tasks/:id/complete` | 标记完成 |
| `PUT` | `/api/tasks/:id/fail` | 标记失败 |
| `DELETE` | `/api/tasks/:id` | 删除任务 |

## 7. 模型管理

文件：`backend/routes/modelRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/models` | 模型列表，可按类型筛选 |
| `GET` | `/api/models/active` | 当前激活模型 |
| `POST` | `/api/models` | 新增模型记录 |
| `POST` | `/api/models/upload` | 上传权重文件 |
| `PUT` | `/api/models/:id/activate` | 应用模型 |
| `PUT` | `/api/models/:id/deactivate` | 取消应用 |
| `DELETE` | `/api/models/:id` | 删除模型，需要管理员 |

训练模块中的“激活模型”会进入候选池；模型管理中的“应用模型”才会成为实际使用模型。

## 8. 训练流水线

文件：`backend/routes/trainingRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/training/upload` | 上传训练图片 |
| `POST` | `/api/training/upload-annotations` | 上传标注 |
| `GET` | `/api/training/images` | 训练图片批次 |
| `DELETE` | `/api/training/images` | 删除训练图片 |
| `GET` | `/api/training/image/:folder/:filename` | 读取指定批次图片 |
| `GET` | `/api/training/image/:filename` | 读取兼容路径图片 |
| `POST` | `/api/training/clear` | 清空训练数据 |
| `POST` | `/api/training/start` | 启动训练 |
| `POST` | `/api/training/stop` | 停止训练 |
| `GET` | `/api/training/status` | 查询训练状态 |
| `GET` | `/api/training/sse` | 训练进度 SSE |
| `GET` | `/api/training/sessions` | 训练会话列表 |
| `GET` | `/api/training/sessions/stats` | 训练会话统计 |
| `GET` | `/api/training/models` | 已训练模型列表 |
| `PUT` | `/api/training/models/:id/activate` | 将训练模型加入候选池 |
| `PUT` | `/api/training/models/:id/deactivate` | 从候选池移除 |
| `DELETE` | `/api/training/models/:id` | 删除训练模型 |
| `GET` | `/api/training/download/:sessionId` | 下载训练产物 |
| `POST` | `/api/training/load` | 加载外部权重 |
| `GET` | `/api/training/visualizations/:sessionId` | 训练可视化列表 |
| `GET` | `/api/training/visualization/:sessionId/:imageType/:index?` | 训练可视化图片 |

## 9. 日志

文件：`backend/routes/logRoutes.js` 与 `backend/services/logService.js`

| 方法/协议 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/logs` | 日志分页查询 |
| `GET` | `/api/logs/types` | 旧事件类型统计 |
| `GET` | `/api/logs/event-types` | 事件类型注册表 |
| `GET` | `/api/logs/sub-types` | 子分类列表 |
| `GET` | `/api/logs/categories` | 分类列表 |
| `GET` | `/api/logs/stats` | 日志总体统计 |
| `GET` | `/api/logs/category-stats` | 分类统计 |
| `GET` | `/api/logs/event-type-stats` | 事件类型统计 |
| `GET` | `/api/logs/sub-type-stats` | 子分类统计 |
| `GET` | `/api/logs/daily` | 趋势统计 |
| `GET` | `/api/logs/hourly` | 24 小时分布 |
| `GET` | `/api/logs/:id` | 单条日志 |
| `POST` | `/api/logs` | 写入日志 |
| `DELETE` | `/api/logs` | 批量删除 |
| `DELETE` | `/api/logs/all` | 清空日志 |
| `WS` | `/ws/logs?event_type=alarm,task&sub_type=general` | 实时日志流，支持筛选 |

注意：`/api/logs/:id` 必须保持在具体路径之后注册，否则会吞掉 `/daily`、`/stats` 等路径。

## 10. 系统指标

文件：`backend/routes/systemRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/system/metrics` | CPU、内存、网络等系统指标 |

## 11. 联调排查

| 症状 | 优先检查 |
|---|---|
| Vite 报 `/api/* ECONNREFUSED` | 后端是否在 `3000`：`http://localhost:3000/api/health` |
| Vite 报 `/ws` 连接失败 | 后端是否启动，`vite.config.ts` 是否代理 `/ws` |
| 登录后退出失败 | 确认调用 `/api/user/logout`，且请求带 `credentials: 'include'` |
| 历史结果 500 | 确认 `logModel.js` 导出 `getResultsByDate` 与 `getDatesWithResults` |
| 相机列表 JSON 解析失败 | 检查 Python/SDK 是否在 JSON 前输出日志 |
| 相机流连接但无画面 | 分别检查 `/api/cameras`、`/ws/camera`、Python 相机进程和浏览器 Canvas |

最后更新：2026-06-10
