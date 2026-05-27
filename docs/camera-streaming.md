# 相机视频流传输详解

## 一、整体架构

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              完整数据流                                      │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   ┌──────────────┐     ┌──────────────────┐     ┌─────────────────────┐    │
│   │   摄像头      │     │   后端服务        │     │     浏览器          │    │
│   │  (硬件层)     │     │  (WebSocket)     │     │   (前端渲染)        │    │
│   └──────┬───────┘     └───────┬──────────┘     └──────────┬──────────┘    │
│          │                    │                            │                │
│          │  OpenCV 读取        │  WebSocket 转发           │                │
│          ▼                    ▼                            ▼                │
│   ┌──────────────┐     ┌──────────────────┐     ┌─────────────────────┐    │
│   │ Python       │     │ cameraService.ts │     │ CameraStream.tsx    │    │
│   │ RealTime     │────▶│ (帧解析+广播)     │────▶│ (Blob → Canvas)     │    │
│   │ Camera.py    │     │                  │     │                     │    │
│   └──────────────┘     └──────────────────┘     └─────────────────────┘    │
│          │                                                    │            │
│          │                                            ┌──────┴──────┐     │
│          │                                            │  <canvas>   │     │
│          │                                            │  <img>      │     │
│          │                                            └─────────────┘     │
│          │                                                                  │
│   ┌──────┴────────────────────────────────────────────────────────────────┐│
│   │                    支持的相机类型                                       ││
│   ├──────────────────────────────────────────────────────────────────────┤│
│   │  单目相机 (USB Webcam)          │  双目相机 (Intel RealSense)           ││
│   │  - cv2.VideoCapture(index)      │  - pyrealsense2 SDK                  ││
│   │  - 直接读取帧                   │  - 支持 color / depth 流            ││
│   └────────────────────────────────┴─────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 二、三层架构详解

### 第1层：Python 采集端

**文件**: `algorithm/camera/RealTimeCamera.py`

#### 2.1.1 单目相机采集流程

```
┌────────────────────────────────────────────────────┐
│              单目相机采集流程                        │
└────────────────────────────────────────────────────┘

  cv2.VideoCapture(index)
           │
           ▼
    ┌──────────────┐
    │   打开相机    │  cap.isOpened()
    └──────┬───────┘
           │ 成功
           ▼
    ┌──────────────┐
    │  循环读取帧   │  ret, frame = cap.read()
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  缩放尺寸    │  640x480
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  JPEG 编码   │  cv2.imencode('.jpg')
    │  (质量 80)   │
    └──────┬───────┘
           │
           ▼
    ┌──────────────────────────────────────┐
    │  输出二进制格式                        │
    │  ┌─────┬──────────────────────────┐   │
    │  │ 4B  │       JPEG 数据         │   │
    │  │长度 │    (可变长度)            │   │
    │  └─────┴──────────────────────────┘   │
    └──────────────────────────────────────┘
           │
           ▼
    ┌──────────────┐
    │  控制帧率    │  time.sleep(0.05) ≈ 20 FPS
    └──────────────┘
```

**关键代码**:
```python
def stream_camera(camera_index=0):
    cap = cv2.VideoCapture(camera_index)  # 打开相机

    encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), 80]  # JPEG 质量 80

    while True:
        ret, frame = cap.read()           # 读取帧
        frame = cv2.resize(frame, (640, 480))  # 缩放尺寸

        success, encoded = cv2.imencode('.jpg', frame, encode_params)
        jpg_bytes = encoded.tobytes()

        # 输出: 4字节长度(小端序) + JPEG数据
        sys.stdout.buffer.write(len(jpg_bytes).to_bytes(4, 'little'))
        sys.stdout.buffer.write(jpg_bytes)
        sys.stdout.buffer.flush()

        time.sleep(0.05)  # 控制帧率约 20 FPS
```

#### 2.1.2 双目相机采集流程 (RealSense)

```
┌────────────────────────────────────────────────────┐
│              双目相机采集流程                        │
└────────────────────────────────────────────────────┘

  rs.pipeline()
           │
           ▼
    ┌──────────────┐
    │  配置流      │  config.enable_stream(...)
    │  - color     │  - depth
    │  - depth     │
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  启动管道    │  pipeline.start()
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  等待帧      │  frames = pipeline.wait_for_frames()
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  获取特定流  │  frames.get_color_frame()
    │              │  frames.get_depth_frame()
    └──────┬───────┘
           │
           ▼
    ┌──────────────┐
    │  转换为      │  np.asanyarray(frame.get_data())
    │  numpy 数组  │
    └──────┬───────┘
           │
           ▼
    ┌──────────────────────────────────────┐
    │  后续处理同上                         │
    │  - 缩放 → JPEG编码 → 输出二进制       │
    └──────────────────────────────────────┘
```

**关键代码**:
```python
def stream_realsense(serial=None, stream_type="color"):
    pipeline = rs.pipeline()
    config = rs.config()

    if serial:
        config.enable_device(serial)

    # 根据流类型配置
    if stream_type == "color":
        config.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 30)
    elif stream_type == "depth":
        config.enable_stream(rs.stream.depth, 640, 480, rs.format.z16, 30)

    pipeline.start(config)

    while True:
        frames = pipeline.wait_for_frames()
        frame = frames.get_color_frame() if stream_type == "color" else frames.get_depth_frame()
        frame = np.asanyarray(frame.as_frame().get_data())

        # 深度图需要转换为可视化格式
        if stream_type == "depth":
            frame = cv2.convertScaleAbs(frame, alpha=0.03)

        frame = cv2.resize(frame, (640, 480))
        # ... JPEG 编码输出同单目相机
```

#### 2.1.3 相机检测逻辑

**命令**: `python RealTimeCamera.py --list`

```python
def get_available_cameras():
    cameras = []

    # 1. 先检测 RealSense 双目相机
    if HAS_REALSENSE:
        context = rs.context()
        for i, device in enumerate(context.query_devices()):
            cameras.append((i, f"RealSense-{serial}", "realsense", {...}))

    # 2. 再检测 OpenCV 单目相机 (索引 0-9)
    for i in range(10):
        cap = cv2.VideoCapture(i)
        if cap.isOpened():
            cameras.append((i, f"Camera-{i}", "webcam", {...}))
            cap.release()

    return cameras
```

**返回格式**:
```json
{
  "cameras": [
    [0, "Camera-0", "webcam", {"backend": "DShow"}],
    [1, "RealSense-abc123", "realsense", {"serial": "...", "name": "Intel RealSense"}]
  ]
}
```

---

### 第2层：后端服务

**文件**: `backend/services/cameraService.ts`

```
┌────────────────────────────────────────────────────┐
│              后端 WebSocket 服务                     │
└────────────────────────────────────────────────────┘

  监听 /ws/camera 路径
           │
           ▼
  ┌───────────────────────┐
  │  解析 URL 参数         │
  │  ?id=0&type=webcam     │
  │  ?id=0&type=realsense  │
  │  &serial=xxx           │
  │  &stream=color        │
  └───────────┬───────────┘
              │
              ▼
  ┌───────────────────────┐
  │  查找/启动进程         │
  │  Map<streamKey, Stream>│
  └───────────┬───────────┘
              │
              ▼
  ┌───────────────────────────────────────────────┐
  │            Python 进程输出                      │
  │  ┌─────┬─────────────────┬─────────────────┐  │
  │  │ 4B  │    JPEG 数据     │  下一帧...      │  │
  │  │长度 │                  │                 │  │
  │  └─────┴─────────────────┴─────────────────┘  │
  │              ↓ 持续接收                        │
  │  ┌──────────────────────────────────────┐   │
  │  │           frameBuffer (Buffer)         │   │
  │  │  [长度][JPEG][长度][JPEG][长度][JPEG] │   │
  │  └──────────────────────────────────────┘   │
  │              ↓ 循环解析                        │
  └───────────────┬──────────────────────────────┘
                  │
                  ▼
  ┌───────────────────────────────────────────────┐
  │               帧解析循环                         │
  │  1. 读取 4 字节长度 (readUInt32LE)            │
  │  2. 检查 buffer 是否有完整帧                   │
  │  3. 提取 JPEG 数据 (slice)                     │
  │  4. 检查 JPEG 魔数 (FFD8)                      │
  │  5. 广播到所有客户端                           │
  └───────────────┬───────────────────────────────┘
                  │
                  ▼
  ┌───────────────────────────────────────────────┐
  │            broadcastFrame()                   │
  │  ws.send(jpgData)  →  所有订阅客户端          │
  └───────────────────────────────────────────────┘
```

**帧解析详细逻辑**:
```typescript
// 持续接收 Python 输出数据，拼接到 buffer
stream.frameBuffer = Buffer.concat([stream.frameBuffer, data]);

// 循环解析完整帧
while (stream.frameBuffer.length >= 4) {
  // 读取前4字节作为帧长度 (小端序)
  const frameSize = stream.frameBuffer.readUInt32LE(0);

  // 检查是否收到完整帧
  if (stream.frameBuffer.length >= 4 + frameSize) {
    // 提取帧数据
    const jpgData = stream.frameBuffer.slice(4, 4 + frameSize);
    // 移除已解析的帧
    stream.frameBuffer = stream.frameBuffer.slice(4 + frameSize);

    // 校验 JPEG 魔数
    if (jpgData[0] === 0xFF && jpgData[1] === 0xD8) {
      this.broadcastFrame(stream, jpgData);  // 广播到客户端
    }
  } else {
    break;  // 数据不完整，等待下一批
  }
}
```

---

### 第3层：前端渲染

**文件**: `components/CameraStream.tsx`

```
┌────────────────────────────────────────────────────┐
│              前端 CameraStream 组件                 │
└────────────────────────────────────────────────────┘

  ┌─────────────────────┐
  │   建立 WebSocket    │
  │ ws://localhost:3000 │
  │ /ws/camera          │
  │ ?id=0&type=webcam   │
  └──────────┬──────────┘
             │
             ▼
  ┌─────────────────────┐
  │  设置二进制模式      │
  │ socket.binaryType  │
  │     = 'blob'       │
  └──────────┬──────────┘
             │
             ▼
  ┌─────────────────────┐
  │  接收消息           │
  │ onmessage(event)    │
  └──────────┬──────────┘
             │
             ▼
  ┌─────────────────────────────────────────────┐
  │            event.data 类型判断               │
  │  ┌────────────────┐ ┌────────────────────┐  │
  │  │ Blob 类型       │ │ ArrayBuffer 类型  │  │
  │  │ (直接使用)      │ │ 转为 Blob        │  │
  │  └────────────────┘ └────────────────────┘  │
  └──────────┬──────────────────────────────────┘
             │
             ▼
  ┌─────────────────────────────────────────────┐
  │           创建对象 URL                        │
  │  URL.createObjectURL(blob)                  │
  │  → 内存中创建临时 URL                         │
  └──────────┬──────────────────────────────────┘
             │
             ▼
  ┌─────────────────────────────────────────────┐
  │            加载到 <img>                      │
  │  img.src = objectUrl                        │
  │  img.onload = () => {                       │
  │    ctx.drawImage(img, 0, 0);  // 绘制到canvas│
  │  }                                          │
  └─────────────────────────────────────────────┘
             │
             ▼
  ┌─────────────────────────────────────────────┐
  │            <canvas> 显示                      │
  │  w-full h-full object-cover                 │
  └─────────────────────────────────────────────┘
```

**关键代码**:
```typescript
// 1. 建立 WebSocket 连接
const wsUrl = `ws://localhost:3000/ws/camera?id=${cameraIndex}&type=${cameraType}`;
const socket = new WebSocket(wsUrl);
socket.binaryType = 'blob';  // 关键：接收二进制数据

// 2. 处理接收到的帧
socket.onmessage = (event) => {
  if (event.data instanceof Blob) {
    // 直接使用 Blob
    handleFrame(event.data);
  } else if (event.data instanceof ArrayBuffer) {
    // ArrayBuffer 需要转换
    const blob = new Blob([event.data], { type: 'image/jpeg' });
    handleFrame(blob);
  }
};

// 3. 处理帧：Blob → ObjectURL → Image → Canvas
const handleFrame = (blob: Blob) => {
  const objectUrl = URL.createObjectURL(blob);
  img.src = objectUrl;

  img.onload = () => {
    // 确保 canvas 尺寸与图片一致
    if (canvas.width !== img.width || canvas.height !== img.height) {
      canvas.width = img.width;
      canvas.height = img.height;
    }
    // 绘制到 canvas
    ctx.drawImage(img, 0, 0);
  };
};
```

---

## 三、相机检测流程

```
┌─────────────────────────────────────────────────────────────────────┐
│                    相机检测完整流程                               │
└─────────────────────────────────────────────────────────────────────┘

  前端 MonitorView.tsx
           │
           ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │  1. 请求浏览器相机列表                                           │
  │  navigator.mediaDevices.enumerateDevices()                      │
  │  → [{ deviceId: "xxx", label: "Camera 0", kind: "videoinput" }]│
  └─────────────────────────────────────────────────────────────────┘
           │
           ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │  2. 请求后端 OpenCV 相机列表                                    │
  │  GET /api/cameras                                               │
  │  → Python RealTimeCamera.py --list                              │
  │  → [{ index: 0, name: "Camera-0", type: "webcam" },           │
  │      { index: 1, name: "RealSense-abc", type: "realsense" }]    │
  └─────────────────────────────────────────────────────────────────┘
           │
           ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │  3. 匹配相机                                                    │
  │                                                              │
  │  遍历浏览器相机，通过名称匹配 OpenCV 索引:                       │
  │  - "Camera 0" ←→ "Camera-0"  →  index: 0, type: webcam         │
  │  - "RealSense" ←→ "RealSense-abc" → index: 1, type: realsense │
  └─────────────────────────────────────────────────────────────────┘
           │
           ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │  4. 存储到状态                                                   │
  │  { id, index, label, type, serial }                            │
  └─────────────────────────────────────────────────────────────────┘
```

---

## 四、参数传递链路

```
┌─────────────────────────────────────────────────────────────────────┐
│                    参数从后端到前端的完整链路                         │
└─────────────────────────────────────────────────────────────────────┘

  Python (RealTimeCamera.py)
         │
         │ --list 返回 JSON
         │ { cameras: [[index, name, type, info], ...] }
         ▼
  后端 (cameraRoutes.js)
         │
         │ /api/cameras 返回
         │ { success: true, cameras: [...] }
         ▼
  前端 (MonitorView.tsx)
         │
         │ 用户选择相机 → setSelectedLocalCamera(camera)
         │ 同时保存类型: setSelectedLocalCameraType(camera.type)
         │              setSelectedLocalCameraSerial(camera.serial)
         ▼
  CameraStream 组件
         │
         │ props: cameraIndex, cameraType, serial, streamType
         │
         ▼
  WebSocket URL 构建
         │
         │ ws://localhost:3000/ws/camera?id=${index}&type=${type}
         │                                    &serial=${serial}
         │                                    &stream=${streamType}
         ▼
  后端 (cameraService.ts)
         │
         │ 解析 URL 参数，启动对应 Python 进程
         │ - type=webcam → python RealTimeCamera.py <index>
         │ - type=realsense → python RealTimeCamera.py --realsense <serial> <stream>
         ▼
  Python
         │
         │ 输出二进制帧 (4B长度 + JPEG)
         ▼
  后端 → 前端 (广播 JPEG 数据)
         │
         ▼
  前端渲染到 Canvas
```

---

## 五、目录结构总览

```
robot_system/
├── algorithm/
│   └── camera/
│       └── RealTimeCamera.py       # Python 采集端 (支持单目+双目)
│
├── backend/
│   ├── routes/
│   │   └── cameraRoutes.js         # GET /api/cameras 枚举 API
│   ├── services/
│   │   └── cameraService.ts        # WebSocket 服务 (帧解析+广播)
│   └── server.ts                   # 后端入口，初始化 WebSocket
│
├── components/
│   ├── CameraStream.tsx            # 前端视频流渲染组件
│   └── MonitorView.tsx            # 监控界面，包含相机选择逻辑
│
└── docs/
    └── camera-streaming.md         # 本文档
```

---

## 六、关键文件对应关系

```
┌─────────────────┬─────────────────────────────────────────────────────┐
│     层级        │                    职责                              │
├─────────────────┼─────────────────────────────────────────────────────┤
│ RealTimeCamera  │ - 硬件访问 (OpenCV / RealSense SDK)                 │
│                 │ - 视频流采集                                         │
│                 │ - JPEG 编码 + 二进制输出                             │
├─────────────────┼─────────────────────────────────────────────────────┤
│ cameraRoutes    │ - 提供 /api/cameras 枚举 API                        │
│                 │ - 触发 Python --list 脚本                          │
│                 │ - 返回相机类型信息                                   │
├─────────────────┼─────────────────────────────────────────────────────┤
│ cameraService   │ - 管理 WebSocket 连接                               │
│                 │ - 启动/停止 Python 进程                             │
│                 │ - 帧解析 (4B长度头 + JPEG数据)                       │
│                 │ - 广播帧到客户端                                     │
├─────────────────┼─────────────────────────────────────────────────────┤
│ CameraStream    │ - 建立 WebSocket 连接                               │
│                 │ - 接收二进制 Blob 数据                               │
│                 │ - Blob → Image → Canvas 渲染                         │
├─────────────────┼─────────────────────────────────────────────────────┤
│ MonitorView      │ - 相机检测 UI                                       │
│                 │ - 调用 /api/cameras                                 │
│                 │ - 用户选择 → 状态更新                               │
│                 │ - 传递相机参数给 CameraStream                        │
└─────────────────┴─────────────────────────────────────────────────────┘
```

---

## 七、时序图

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                        完整时序图                                          │
└──────────────────────────────────────────────────────────────────────────────┘

  用户                 前端                  后端                   Python
   │                   │                    │                      │
   │  打开监控页面      │                    │                      │
   │──────────────────▶│                    │                      │
   │                   │                    │                      │
   │  检测相机          │                    │                      │
   │                   │ GET /api/cameras   │                      │
   │                   │──────────────────▶│                      │
   │                   │                    │  spawn --list        │
   │                   │                    │─────────────────────▶│
   │                   │                    │                      │
   │                   │                    │  [{index,name,type}] │
   │                   │◀──────────────────│◀─────────────────────│
   │                   │                    │                      │
   │  显示相机列表      │                    │                      │
   │◀──────────────────│                    │                      │
   │                   │                    │                      │
   │  选择相机          │                    │                      │
   │──────────────────▶│                    │                      │
   │                   │                    │                      │
   │  建立 WS 连接      │                    │                      │
   │                   │ ws:///ws/camera    │                      │
   │                   │──────────────────▶│                      │
   │                   │                    │  spawn <index>        │
   │                   │                    │─────────────────────▶│
   │                   │                    │                      │
   │◀─ 视频流开始 ──────│◀─ 广播 JPEG ──────│◀─ 4B长度+JPEG ───────│
   │                   │                    │                      │
   │  Canvas 渲染       │                    │                      │
   │◀──────────────────│                    │                      │
   │                   │                    │                      │
   │  关闭页面          │                    │                      │
   │──────────────────▶│  WS close          │                      │
   │                   │──────────────────▶│  kill process        │
   │                   │                    │─────────────────────▶│
```

---

## 八、环境配置注意事项

### Python 路径配置

**重要**：不同电脑的 Python 环境路径可能不同，需要根据实际情况配置。

#### 涉及的配置文件

| 文件 | 配置项 | 默认路径 |
|------|--------|----------|
| `backend/routes/cameraRoutes.js` | `pythonCmd` | `D:\Anaconda\envs\sam\python.exe` |
| `backend/services/cameraService.ts` | `pythonCmd` | 同上 |

#### 如何确认 Python 路径

在终端运行：

```bash
# Windows
where python
# 或
D:\Anaconda\envs\sam\python.exe --version

# macOS / Linux
which python3
python3 --version
```

#### 修改步骤

1. 打开 `backend/routes/cameraRoutes.js`
2. 修改第 18 行：
```javascript
const pythonCmd = process.platform === 'win32' ? '你的Python路径' : 'python3';
```

3. 同样修改 `backend/services/cameraService.ts` 中的 `pythonCmd`

#### 推荐：使用环境变量

为避免多电脑协作时路径冲突，建议使用环境变量：

```javascript
const pythonCmd = process.platform === 'win32'
  ? (process.env.PYTHON_PATH || 'D:\\Anaconda\\envs\\sam\\python.exe')
  : 'python3';
```

然后在 `.env.local` 或系统环境变量中设置：
```
PYTHON_PATH=D:\Your\Actual\Python\Path\python.exe
```

---

## 九、故障排查

| 症状 | 可能原因 | 解决方案 |
|------|----------|----------|
| `/api/cameras` 超时或 ENOENT | Python 路径错误 | 确认 Python 路径正确，检查文件是否存在 |
| 相机列表为空 | OpenCV 未安装 | `pip install opencv-python` |
| RealSense 未检测到 | pyrealsense2 未安装 | `pip install pyrealsense2` |
| WebSocket 连接失败 | 后端未启动 | 运行 `npm run server` |
| 视频流卡顿 | 网络延迟/FPS过高 | 降低 `time.sleep()` 或分辨率 |
| Canvas 黑屏 | 帧未收到/渲染失败 | 检查浏览器控制台日志 |
| 下拉框不显示 | z-index 被覆盖 | 检查 `z-[9999]` 层级设置 |

---

## 十、扩展指南

### 添加新相机类型

1. **Python 层**: 在 `RealTimeCamera.py` 添加新类型的检测和采集函数
2. **后端层**: 在 `cameraService.ts` 添加新的参数解析和进程启动逻辑
3. **前端层**: 在 `MonitorView.tsx` 添加新类型的状态处理
4. **文档**: 更新本文档

### 修改帧率

修改 `algorithm/camera/RealTimeCamera.py` 中的 `time.sleep(0.05)`:
- `0.05` ≈ 20 FPS
- `0.033` ≈ 30 FPS
- `0.1` ≈ 10 FPS

### 修改分辨率

修改 `cv2.resize(frame, (640, 480))` 为目标分辨率，如 `(1280, 720)`。