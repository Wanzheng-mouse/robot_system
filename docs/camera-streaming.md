# 视频流实时传输架构

## 概述

本系统实现从摄像头到浏览器的实时视频流传输，采用 **Python (OpenCV) → 后端 (Node.js WebSocket) → 前端 (浏览器)** 的架构。

## 传输流程

```
摄像头 (OpenCV)
    ↓ JPEG 二进制
后端 WebSocket Server
    ↓ 原始二进制
浏览器 WebSocket Client
    ↓ Blob
Canvas 渲染
```

## 核心组件

### 1. Python 采集端

**文件**: `algorithm/camera/RealTimeCamera.py`

**工作原理**:
1. 使用 OpenCV 打开摄像头 (`cv2.VideoCapture`)
2. 循环读取帧
3. 缩放为 640x480 分辨率
4. JPEG 压缩 (质量 80)
5. 输出二进制格式: `4字节长度头(小端序) + JPEG数据`

**关键代码**:
```python
# 编码为 JPEG
success, encoded = cv2.imencode('.jpg', frame, encode_params)
jpg_bytes = encoded.tobytes()

# 输出: 4字节长度 + 数据
sys.stdout.buffer.write(len(jpg_bytes).to_bytes(4, 'little'))
sys.stdout.buffer.write(jpg_bytes)
sys.stdout.buffer.flush()
```

**帧率控制**: `time.sleep(0.05)` ≈ 20 FPS

### 2. 后端 WebSocket 服务

**文件**: `backend/services/cameraService.ts`

**功能**:
- 管理多个相机的独立进程
- 解析 Python 输出的二进制帧
- 广播到订阅的 WebSocket 客户端

**帧解析逻辑**:
```typescript
// 循环解析: 4字节长度头 + JPEG数据
while (stream.frameBuffer.length >= 4) {
  const frameSize = stream.frameBuffer.readUInt32LE(0);
  if (stream.frameBuffer.length >= 4 + frameSize) {
    const jpgData = stream.frameBuffer.slice(4, 4 + frameSize);
    // 检查 JPEG 魔数 (FFD8)
    if (jpgData[0] === 0xFF && jpgData[1] === 0xD8) {
      this.broadcastFrame(stream, jpgData);
    }
  }
}
```

**多相机支持**:
- 每个相机索引有独立的 Python 进程
- 每个进程有独立的帧缓冲区
- 客户端按 `?id=N` 订阅对应相机

### 3. 前端渲染

**文件**: `components/CameraStream.tsx`

**工作流程**:
1. 建立 WebSocket 连接，设置 `binaryType = 'blob'`
2. 直接接收二进制 JPEG 数据
3. 使用 `URL.createObjectURL(blob)` 创建图片源
4. 绘制到 Canvas 显示

**关键代码**:
```typescript
socket.binaryType = 'blob';

socket.onmessage = (event) => {
  if (event.data instanceof Blob) {
    const objectUrl = URL.createObjectURL(event.data);
    img.src = objectUrl;
  }
};
```

## 相机检测

### OpenCV 枚举相机

**文件**: `backend/routes/cameraRoutes.js`

**API**: `GET /api/cameras`

Python 脚本遍历索引 0-9，检测哪个可以打开:
```python
for i in range(10):
    cap = cv2.VideoCapture(i)
    if cap.isOpened():
        cameras.append((i, name))
        cap.release()
```

### 浏览器相机列表

使用 `navigator.mediaDevices.enumerateDevices()` 获取浏览器可识别的相机。

### 匹配逻辑

通过标签名称匹配浏览器相机和 OpenCV 索引:
```typescript
const matched = openCvCameras.find(cvCam => {
  const cvName = cvCam.name.toLowerCase();
  const brLabel = browserLabel.toLowerCase();
  return cvName.includes(brLabel) || brLabel.includes(cvName);
});
```

## 目录结构

```
├── algorithm/
│   └── camera/
│       └── RealTimeCamera.py    # Python 采集端
├── backend/
│   ├── routes/
│   │   └── cameraRoutes.js      # 相机枚举 API
│   └── services/
│       └── cameraService.ts     # WebSocket 服务
└── components/
    └── CameraStream.tsx          # 前端渲染组件
```

## 环境要求

- Python 环境: `D:\Anaconda3\envs\roboter_arm\python.exe`
- 必需库: `opencv-python (cv2)`
- Node.js WebSocket 库: `ws`

## 性能优化

1. **二进制传输**: 省去 Base64 编解码开销，传输量减少约 33%
2. **帧缓冲**: 使用 Buffer 拼接数据，确保完整帧解析
3. **内存管理**: Python 端每 30 帧 GC 一次
4. **帧率控制**: 约 20 FPS (50ms 间隔)

## 故障排查

### 相机检测超时
- 检查 OpenCV 是否正确安装: `python -c "import cv2; print(cv2.__version__)"`
- 确认 Python 路径: `D:\Anaconda3\envs\roboter_arm\python.exe`

### 视频流卡顿
- 检查网络延迟
- 降低 FPS (增加 `time.sleep` 值)
- 降低分辨率 (修改 640x480)

### 前端无法渲染
- 检查 WebSocket 连接日志
- 确认后端是否收到帧 (`[CameraService] Sent X frames`)
- 检查浏览器控制台错误