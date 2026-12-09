# 网站 CPU 高占用率分析报告（修订版）

> **审查性质**：静态源码审查。**未在任何目标设备上做实测**——本报告所有"CPU 百分比、实际帧率、渲染路径、优化收益"都是**待验证的假设**，不是结论。
> **配套**：视频流机制见 [camera-streaming.md](../camera-streaming.md)。
> **原则**：按"稳态持续负载"与"操作尖峰"分轨；每个候选原因标注【已确认/待测量】；优化建议一律**测量门槛化**（先分段计时，再选手段）。

---

## 0. 结论（修订后）

登录后默认落在**监控页（MonitorView，`App.tsx:99`）**。CPU 高占用最可能是**多个"稳态持续负载"叠加**，其中**上一版漏掉了最大的一类：应用层的全局轮询**（每个登录 tab 都会跑）。完整候选清单按"稳态 / 尖峰 / 启动成本"三档：

| 档位 | 候选 | 代码位置 | 性质 | 状态 |
|:---:|------|---------|------|:----:|
| 稳态 | **全局指标轮询**：每 3s `/api/system/metrics` → `si.graphics()`（Windows 下=多项 PowerShell/CIM 查询） | `App.tsx:189-218`、`systemRoutes.js:10`、`graphics.js:919` | 持续 | ⚠️ **上一版遗漏**，需重点实测 |
| 稳态 | **全局状态轮询**：15s `/system/status` + 15s `/robot/status` + 3s 关节 `/robot/joints`（无常驻服务时每次 spawn Python） | `App.tsx:238,246`、`useMonitorLogic.ts:322`、`robotRoutes.js:331` | 持续 | 待实测 |
| 稳态 | **WebGL 3D 模型**：`frameloop` 默认 always + 阴影 + `dpr` 上限 2 + `ContactShadows` + 阻尼控制器；且**仅在 `xl` 视口渲染** | `RobotModel3D.tsx:154`、`MonitorView.tsx:1372` | 持续 | 假设，需 A/B |
| 稳态 | **相机视频流**（**仅在选中相机时**）：Python 编码循环 + 浏览器逐帧软解码（无节流）+ Node 转发 | `RealTimeCamera.py`、`CameraStream.tsx:52`、`cameraService.ts:243` | 持续 | **有选择前提**，默认 `-1` 不触发 |
| 启动 | **相机枚举开销**：挂载时 `getUserMedia` 开/关相机 + `/api/cameras`（Python `--list` 开 10 个 OpenCV 索引） | `MonitorView.tsx:515-597`、`cameraRoutes.js` | 一次性 | 每次进监控页触发 |
| 尖峰 | **检测**：每次 spawn 新 Python + 从磁盘重载模型 + 前向（**实际设备未确认**） | `detectionRoutes.js`、`YOLODetector.py` | 突发 | 分段计时 |
| 稳态 | 相机选中的演示画面 CSS 动效（占位动画） | `index.css:1313` | 持续但很轻 | 对照基线 |

> **修正要点（相对上一版）**：
> 1. 上版把"登录后稳态=双相机+1 个 3D"写成既定事实——**错**。相机选择默认 `-1`（`MonitorView.tsx:209`），未选中时 `CameraStream` 提前返回、不建 WS（`CameraStream.tsx:111`）；**只有实际选中相机才有视频流**。
> 2. 上版第四节写"双 3D 模型渲染"——**错**。video / algorithm 两个子视图**互斥**（`activeMonitorSub`），任一时刻最多 1 个 3D。
> 3. 上版把 3D 的 GPU 低占用直接等同于"SwiftShader 软渲染"——**证据不足**，应查 Chromium GPU 诊断页 + 做停用 3D 的 A/B。
> 4. 上版"每路稳定 20 FPS"——**不精确**，`sleep(0.05)` 是成功处理一帧后的固定等待，实际帧率**≤**该量级。
> 5. 上版"结果图经 `/ws/logs` 广播给所有查看者"——**不准确**，广播按 `event_type/sub_type` 过滤（`logService.js:85-96`）。
> 6. 上版把"第二路改缓存静态帧"当低成本方案——**要降级**，`frameCache` 是 3s 读时 TTL 的彩色 JPEG，非持续供帧（`frameCache.js`、`captureService.js:69`）。

---

## 1. 视频流传输机制（用户特别询问项，事实层面）

链路本身**没有 base64、没有 MJPEG、没有 `<img>` 轮询**——这一段是"已确认"的：

```
Python RealTimeCamera.py  ──stdout 管道──►  Node cameraService.ts  ──WebSocket 二进制──►  浏览器 CameraStream.tsx
  cv2 读帧→640×480→JPEG q80                拆包·原样转发(不转码)                          逐帧 Blob→软解码→canvas
  每路相机一个独立 Python 进程               4B 小端长度 + JPEG                            客户端无节流
```

- **Python 端**（`RealTimeCamera.py:104-152`）：`cv2.resize` 640×480 → `imencode('.jpg', q=80)` → stdout 写 `4B 长度 + JPEG`；`time.sleep(0.05)`（`:146`）。**注意**：这是"处理成功一帧后再等 50ms"，实际帧率取决于 read/resize/encode/写管道/`gc`（每 30 帧）耗时，**只保证 ≤ 约 20 FPS**，不是稳定 20。
- **Node 端**（`cameraService.ts`）：有 WS 客户端连上才 spawn Python（`:138`），最后一个客户端断开即 kill 进程树（`:79-85, 229-241`）；收 stdout `Buffer.concat` 拆帧，**原样 `client.send`**（`:243-257`），带 JPEG SOI 重同步。**广播只检查连接 `OPEN`，不按订阅者背压检查**（`:249-256`）——慢客户端会积压。
- **浏览器端**（`CameraStream.tsx:52-95`）：`binaryType='blob'`（`:148`）；每收到一帧就 `URL.createObjectURL` → 复用同一个 `Image` 替换 `src` → `onload` 里 `canvas.drawImage`。**复用 Image、不保证每张都完成解码绘制**；`onerror` 路径清空了引用但**未 revoke 当前 Object URL**（`:89-94`），存在泄漏小风险。

**结论**：传输协议合理（二进制省去了实时流 base64 开销）；CPU 成本主要在**浏览器侧 JPEG 软解码**（CPU/JS，非 GPU 硬件解码）与**两个 Python 编码进程**，且**全部以"选中了相机"为前提**。

---

## 2. 稳态持续负载（逐项，含【已确认/待测量】标注）

### S1 全局轮询层 —— 【上一版遗漏，建议优先实测】

`App.tsx` 在 `user` 存在时启动三组定时任务（**每个登录 tab 一份**）：

| 轮询 | 周期 | 后端成本 | 位置 |
|------|:----:|---------|------|
| `/api/system/metrics` | **3s** | `Promise.all([si.currentLoad, si.mem, si.graphics, si.cpuTemperature])`（`systemRoutes.js:12`） | `App.tsx:190-218` |
| `/api/system/status` | 15s | `getStatusSummary()` → `checkBackend`/`getCameraServiceStatus`/`checkAlerts`（`systemCheckService.js:378`） | `App.tsx:221-240` |
| `/api/robot/status` | 15s | 常驻服务读状态，或回退探测 | `App.tsx:242-248` |

**关键放大点**：`si.graphics()` 在 Windows 分支**并发发起 6+ 个 PowerShell/CIM 查询**（`Get-CimInstance win32_VideoController`、`win32_desktopmonitor`、`WmiMonitorBasicDisplayParams`、`WmiMonitorConnectionParams`、`WmiMonitorID`、注册表 `gp`、`Screen.AllScreens` + `nvidiaDevices`，`graphics.js:923-940`），且**每 3 秒一次**。在 Windows 工控机上，PowerShell 冷启动 + CIM 查询本身就可能单次要数百毫秒到秒级。**这是上一版完全漏掉、且很可能占比很高的稳态来源。** 多开标签页还会**线性放大**。

> 注意：顶栏显示的 GPU 指标取 `controllers[0]` 的 `utilizationGpu`，驱动不给就回 `0`（`systemRoutes.js:20-30`）——**不能用它证明浏览器是否回退软渲染**。

### S2 WebGL 3D 模型 —— 【假设，需 A/B；且受视口门控】

`RobotModel3D.tsx`（`@react-three/fiber`）：
- **未设 `frameloop`，安装的 R3F 走默认 `always`**：只要 Canvas 挂载就每帧 `requestAnimationFrame` 渲染，静止也渲染（`RobotModel3D.tsx:154`）。
- `shadows` + 3 盏 `castShadow` 灯 + `ContactShadows`（**有自己独立渲染过程**）+ `infiniteGrid`（`:154,162-166,174`）。
- `dpr={[1,2]}`（`:154`）：高 DPI 屏按 2x 像素渲染，**同一 CSS 画布宽高翻倍=像素数 4 倍**（不等于 CPU/帧耗时也 4 倍，需测）。
- `OrbitControls` 开 `enableDamping`（`:157`）。**更正**：安装的 drei `OrbitControls` 已在 `change` 事件里调用 `invalidate()`（`node_modules/@react-three/drei/core/OrbitControls.js:29`），所以"切 `demand` 后阻尼一定失效"过于绝对——切 `demand` 后阻尼在交互时仍会触发 `invalidate`，交互结束理论上可回到空闲，需实测验证。
- **视口门控**：video 子视图的 3D 在 `hidden xl:flex` 的 `aside` 里（`MonitorView.tsx:1372`），**只有视口 ≥ xl（1280px）才渲染**；窄屏/小窗不创建该 3D。

> 判定 3D 是否为主因，**不能只靠"GPU 占用低"**（可能是采样、核显统计或主线程瓶颈）。应：① 查 Chromium GPU 诊断页 / `WEBGL_debug_renderer_info`；② 做"停用 3D 绘制"的 A/B（确认 Canvas 已卸载或帧循环确实停）。

### S3 相机视频流 —— 【有选择前提；需分侧定位】

**前提**：`selectedGlobalCamera`/`selectedLocalCamera` 默认 `-1`（`MonitorView.tsx:209,212`，localStorage 恢复），未选中则 `CameraStream` 提前返回、不建 WS（`CameraStream.tsx:111`）。**只有实际选中相机才产生视频流**。选中后：
- 后端**每路一个 Python 编码进程**（`cameraService.ts:138`），两路不同相机=双进程；同源=去重为单进程（按 `streamKey`，`cameraService.ts:66`；RealSense 键含 `color/depth`，同物理设备可对应不同流）。
- 浏览器逐帧软解码、**无节流、无合帧**（`CameraStream.tsx:52`）。
- Node **不按订阅者背压**（`cameraService.ts:249`），慢客户端/后台标签页会积压。

**分侧定位**（决定优化手段）：
- **浏览器 CPU 高** → 解码前合流：只允许一个解码任务在途 + 一个可覆盖的"最新待处理帧"。单纯把 `drawImage` 塞进 `rAF` 不够（每张图仍会先加载/解码）。顺带修 `onerror` 不 revoke 的 Object URL。
- **Node/网络缓冲增长** → 给每个订阅者设背压阈值，积压时跳过中间帧、只发最新帧；记录每客户端跳帧数与缓冲峰值，避免一个慢客户端拖累其他人。
- **Python 进程持续高** → 实测 `read`/`resize`/`imencode`/管道写/每 30 帧 `gc.collect` 分段耗时，再决定降预览采样率；**仅延长 `sleep` 不保证拿到目标帧率**，还会拉大最新帧刷新间隔。

### S4 相机枚举（启动成本）—— 【每次进监控页】

`MonitorView` 挂载即 `detectCameras()`（`MonitorView.tsx:595`）：
1. **`getUserMedia({video:true})` 开相机再 `stop()`**（`:523-524`）——短暂占用设备、触发权限/硬件初始化；
2. `enumerateDevices()`；
3. `fetch('/api/cameras')` → 后端 spawn Python `--list` → **`cv2.VideoCapture(0..9)` 逐个探测 10 个索引**（`RealTimeCamera.py:29-40`）。

这是**页面打开/刷新列表的一次性尖峰**，且与预览/采集并发时会增加设备争用。建议单列为"启动成本"实测，并测"枚举与预览/采集同时发生"的失败率。

### S5 关节/任务/日志轮询 —— 【轻，但叠加在基线】

- 关节 `/robot/joints` 每 3s（`useMonitorLogic.ts:322`）：**无常驻机器人服务时每次 `runPythonJson` spawn Python**（`robotRoutes.js:331-344`）——这会周期性再起 Python 进程。
- 任务 `load()` 每 5s + `/ws/task` 常开（`MonitorView.tsx:277,280`）。
- 日志页 5s + `/ws/logs`（日志统计主要在日志 tab，**不宜直接计入默认监控页基线**）。

---

## 3. 尖峰负载

### P1 检测（点"检测"触发）—— 【分段计时再选手段】

每次 `/api/detect` 的**端到端成本由多段组成，不能全记到 YOLO 前向**：
1. **取帧**：优先 `frameCache` 彩色 JPEG（3s 读时 TTL，`captureService.js:69`）→ 命中则写盘复用；**缓存失效（如最后一个预览订阅断开后）→ spawn `capture_frame.py` 现场抓帧**（可能改变延迟/设备占用/输入质量）。
2. **排队**：`withAlgorithmSlot` 限制并发槽位（默认 2，可环境变量改，`algorithmQueue.js`），**等待队列无长度约束**，连续请求会排队。
3. **进程冷启动**：spawn 新 Python + `import torch`/`ultralytics`（`YOLODetector.py:8,14`）。
4. **模型加载**：**每次从磁盘 `YOLO(...)` 重建**（`YOLODetector.py:29-45`）。
5. **前向推理**：`model(img, imgsz=640)`。**未显式传 `device`**——实际设备（CPU/GPU/ONNX）由部署环境与 Ultralytics 决定，**"走 CPU"是注释（"CPU 推理较慢"）不是证明**，需记录实际 `device`。
6. **结果图编码 + 落库**：`results[0].plot()` → `imencode` → **base64**（`YOLODetector.py:100-109`）；路由在返回前等待日志写库（`detectionRoutes.js:325`），base64 图进响应与 `algo_image`。

> 另需核实：`yolo26` 与 `XNet` 默认路径都指向同一 `best.pt`（`YOLODetector.py:18`），不能仅凭界面标签认定加载了不同模型。
> **建议**：分别计时"取帧 / 排队 / 进程启动+导入 / 模型加载 / 推理 / 编码 / 落库"，记录实际权重、设备、输入尺寸、端到端延迟（中位 + P95）。**主要开销在导入/加载 → 才做常驻 worker**（按权重/设备/配置管理复用，处理切换、超时、回收）；**前向主导 → 再比较 CPU/GPU/ONNX/量化**的延迟与检测质量。

---

## 4. 怎么验证根因（同一台目标工控机、同生产构建、同浏览器版本）

固定视口/DPR/相机源/网络；等页面与设备进稳态；每组合记录**固定窗口（如 60s）× ≥3 次**；机器与浏览器分部署时**两边分别记录**。**一次只动一个变量**，同时盯"画面新鲜度 / 检测输入质量 / 交互响应"。

| 对照 | 保持 vs 改变 | 观察指标 |
|------|-------------|---------|
| **登录壳层基线** | 轻量页停留；单独测全局指标采集 开/关/降频 | 整机 & Node CPU、`/system/metrics` 耗时、PowerShell/CIM 活动、同时在途请求数、标签页数放大 |
| **仅 3D** | 相机都不选；3D 实际运行 vs 实际停渲（确认 Canvas 卸载/帧循环停） | 浏览器渲染器 & GPU 进程 CPU、`WEBGL_debug_renderer_info`、静止 vs 拖拽帧时间 |
| **仅视频** | 3D 停渲；测 0 / 1 / 同源双订阅 / 不同源双路 | Python 进程数 & CPU、Node CPU、收帧/绘制 FPS、帧到达延迟、丢帧与缓冲峰值 |
| **组合运行** | 恢复现场布局 + 双视频 | 稳态 CPU、交互延迟、画面新鲜度、进程/订阅回收 |
| **检测尖峰** | 固定测试图；首个检测 / 重复检测 / 有界并发 / 相机取帧路径 | 各段耗时（中位+P95）、排队时长、实际设备、端到端延迟 |
| **对照基线** | 相机未选时记录演示画面 CSS 动效（`index.css:1313`） | 纯占位页基线 CPU |

**建议实施顺序**：先分别测 S1（全局指标采集）与 S2（3D）的**独立贡献** → 再试 3D `frameloop="demand"` 与视频链路限积压 → 依据分段数据决定是否降预览帧率 / 常驻模型 / 换协议。**记录实际测得的 CPU 降幅与业务代价**，不预设"压下去大半"。

---

## 5. 优化候选（全部测量门槛化，仅建议，不实施）

- **S1 全局指标**：若占比高，做**服务端共享采样 + 缓存 + 请求合并**，按指标分别设更新周期；`si.graphics()` 在 Windows 上尤其要降频/缓存（6+ 个 PowerShell/CIM 每 3s 是大头嫌疑）。
- **S2 3D**：先只改 `frameloop="demand"`（**保留阻尼**，验证交互后能否 idle）；再**同一硬件分步**试 `dpr` 上限 / 投影灯数量 / `ContactShadows`。
- **S3 视频**：先做**背压限积压**（浏览器合流 + Node 按订阅者背压），再确定是否降预览帧率；"第二路改缓存静态帧"**降为可选**，需先定义刷新机制/时间戳/过期态/一键恢复实时（`frameCache` 不是持续供帧）。
- **P1 检测**：先分段计时，再按主因选常驻 worker / GPU / 量化。
- **架构级（最后）**：MJPEG **不保证硬件解码**（内容仍是逐张 JPEG）；MediaMTX 接 RTSP→WebRTC/HLS 需明确来源编码、浏览器支持、是否转码、真实硬件解码路径；WebRTC 与 MSE 分开描述。仅当现有链路做完背压/采样仍达不到延迟/画质/多客户端容量目标时再启动，并警惕"软件编码把 CPU 从浏览器移到服务器"。

---

## 6. 关键代码位置索引（修订）

| 主题 | 文件:行 |
|------|---------|
| 全局指标 3s 轮询（含 Windows 重查询） | `App.tsx:189-218`、`backend/routes/systemRoutes.js:10`、`node_modules/systeminformation/lib/graphics.js:919` |
| 全局状态 15s 轮询 | `App.tsx:221-240`、`systemCheckService.js:378` |
| 机器人状态 15s 轮询 | `App.tsx:242-248` |
| 关节 3s + Python 回退 | `hooks/useMonitorLogic.ts:322`、`backend/routes/robotRoutes.js:331` |
| 相机默认 `-1`（未选不建流） | `components/MonitorView.tsx:209`、`components/CameraStream.tsx:111` |
| 相机枚举（getUserMedia + OpenCV 10 索引） | `MonitorView.tsx:515-597`、`RealTimeCamera.py:29-40` |
| 3D（视口门控 `hidden xl:flex` + 渲染配置） | `MonitorView.tsx:1372`、`RobotModel3D.tsx:154` |
| Python 编码循环（≤20FPS） | `RealTimeCamera.py:104-152` |
| Node 转发 / 无背压 | `cameraService.ts:138, 243-257` |
| 浏览器逐帧软解码 / onerror 不 revoke | `CameraStream.tsx:52-95` |
| frameCache（3s 读时 TTL，彩色） | `frameCache.js:7`、`captureService.js:69` |
| 检测分段成本 / 模型每次重载 | `detectionRoutes.js:325`、`YOLODetector.py:29-45,76-109` |
| 日志广播按类型过滤 | `logService.js:85-96` |
| 演示画面 CSS 动效基线 | `index.css:1313` |
