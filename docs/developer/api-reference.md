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
| `GET` | `/api/health` | 健康检查（统一在 `server.ts` 中定义） |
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

> 所有 AI 推理接口（`/detect`、`/select`、`/segment`、`/pose`、`/ik-solve`）均受 `inferenceLimiter` 保护（10 次/分钟/IP）。

## 4. 相机

文件：[backend/routes/cameraRoutes.js](../../backend/routes/cameraRoutes.js) 与 [backend/services/cameraService.ts](../../backend/services/cameraService.ts)

### 4.1 REST API

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/cameras` | 枚举 OpenCV/RealSense 相机（命中 `deviceRegistry` 内存缓存，TTL 15s） |
| `GET` | `/api/cameras?withBindings=1` | 合并 `camera_bindings` 字段（阶段 3.3 集成用） |
| `POST` | `/api/cameras/release` | **HTTP 兜底**：主动释放 worker（主流程在 WS close handler） |
| `GET` | `/api/cameras/status` | 调试用：列出当前所有 worker 状态（activeClients / workerType / key） |
| `GET` | `/api/cameras/binding` | 列出全部 deviceId ↔ opencvIndex binding（阶段 3） |
| `POST` | `/api/cameras/binding` | upsert 一条 binding（手动绑定） |
| `DELETE` | `/api/cameras/binding/:deviceId` | 物理删除一条 binding |
| `POST` | `/api/cameras/binding/lookup` | 按 deviceId 查 binding |

`/api/cameras` 会运行 `algorithm/camera/RealTimeCamera.py --list`。脚本或相机 SDK 可能输出日志，后端应只解析其中的 JSON 相机对象。

### 4.2 `/api/cameras/release` 响应 reason 字段对照

`POST /api/cameras/release` body: `{ type: 'webcam' | 'realsense', index?: number, serial?: string }`

| 场景 | 响应 reason | HTTP 状态 |
|---|---|---|
| 成功释放 | `"released"` | 200 |
| 正在释放中（重复调用） | `"already_releasing"` | 200 |
| 仍有客户端在用 | `"active_clients_exist"` | **409 Conflict** |
| 找不到 worker | `"worker_not_found"` | 404 |
| 缺少 type/index/serial | `"missing_params"` | 400 |

### 4.3 `/api/cameras/binding` POST body

```json
{
  "deviceId": "string (required)",
  "opencvIndex": 0,
  "cameraType": "opencv-webcam" | "realsense" | ...,
  "serial": "string (optional, realsense 才用)",
  "boundByUser": true
}
```

binding 写操作后 `deviceRegistry.invalidate()` 触发缓存刷新，下一次 `/api/cameras` 立即反映新 binding。

### 4.4 WebSocket 协议

| 路径 | 说明 |
|---|---|
| `ws(s)://host/ws/camera?id=0&type=webcam` | 单目相机视频流 |
| `ws(s)://host/ws/camera?id=0&type=realsense&serial=xxx&stream=color` | RealSense 彩色流 |
| `ws(s)://host/ws/camera?id=0&type=realsense&serial=xxx&stream=depth` | RealSense 深度流 |

**WS 帧类型**：

| 帧类型 | 内容 | 说明 |
|---|---|---|
| Binary | 纯 JPEG ArrayBuffer（8-25KB，FF D8 开头） | 视频帧，**不带 4B 长度前缀** |
| Text | JSON 文本帧：`{type:"ready"\|"error"\|"switch-to-direct", ...}` | 元信息或控制消息 |

### 4.5 浏览器直连模式

普通 USB 单目相机可直接用 `navigator.mediaDevices.getUserMedia({video: {deviceId: ...}})`，不走任何后端接口。详见 `docs/developer/camera-streaming.md` 与 `docs/developer/components/camera-stream.md`。

### 4.6 相机生命周期相关环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `CAMERA_IDLE_KILL_MS` | 15000 | 相机类型未匹配时的默认 idle kill |
| `CAMERA_IDLE_KILL_WEBCAM_MS` | 8000 | USB 单目 idle kill |
| `CAMERA_IDLE_KILL_REALSENSE_MS` | 20000 | RealSense idle kill |
| `CAMERA_LATEST_FRAME_MAX_AGE_MS` | 1000 | latestFrame replay 最大有效期 |
| `CAMERA_DEVICE_REGISTRY_TTL_MS` | 15000 | 枚举缓存 TTL |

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
| `POST` | `/api/template/build` | 构建模板库（聚类 + RGB + 点云） |
| `POST` | `/api/template/collect` | 闭环采集 RGB-D 数据集 |
| `POST` | `/api/template/dataset-status` | 查询数据集状态 |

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

## 11. 系统参数配置

文件：`backend/routes/configRoutes.js`

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/config` | 获取所有配置项 |
| `GET` | `/api/config/:key` | 获取单个配置项 |
| `PUT` | `/api/config/:key` | 保存单个配置项（需认证） |
| `PUT` | `/api/config/batch` | 批量保存配置（需管理员） |

支持的 key：`camera_intrinsics`、`depth_params`、`hand_eye`、`tcp_offset`、`motion_params`

前端通过"系统配置 → 标定管理"页面访问手眼标定矩阵和 TCP 偏移参数。

## 12. 联调排查

| 症状 | 优先检查 |
|---|---|
| Vite 报 `/api/* ECONNREFUSED` | 后端是否在 `3000`：`http://localhost:3000/api/health` |
| Vite 报 `/ws` 连接失败 | 后端是否启动，`vite.config.ts` 是否代理 `/ws` |
| 登录后退出失败 | 确认调用 `/api/user/logout`，且请求带 `credentials: 'include'` |
| 历史结果 500 | 确认 `logModel.js` 导出 `getResultsByDate` 与 `getDatesWithResults` |
| 相机列表 JSON 解析失败 | 检查 Python/SDK 是否在 JSON 前输出日志 |
| 相机流连接但无画面 | 分别检查 `/api/cameras`、`/ws/camera`、Python 相机进程和浏览器 Canvas |
| 直连模式 "camera busy" | 该摄像头被另一 Tab/程序占用 → 关闭其他占用后刷新页面 |
| 后端切直连慢/卡顿 | 检查 releaseOnUnmount 是否传 `'switch-to-direct'`；检查 `CAMERA_IDLE_KILL_*` 环境变量 |
| `/api/cameras/release` 返回 409 | 仍有客户端在用（多 Tab 保护）→ 用户在 UI 上等待自动释放 |

最后更新：2026-06-16
