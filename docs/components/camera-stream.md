# CameraStream 组件

## 一、概述

摄像头视频流渲染组件，通过 WebSocket 接收后端转发的摄像头画面，并在 Canvas 上实时渲染。

**文件位置**：`components/CameraStream.tsx`

**依赖组件**：无

**依赖 hooks**：无

---

## 二、Props 接口

```typescript
interface CameraStreamProps {
  cameraIndex?: number;
  cameraType?: 'webcam' | 'realsense';
  serial?: string;
  streamType?: 'color' | 'depth';
  className?: string;
}
```

| 属性 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| cameraIndex | `number` | `0` | 相机索引 |
| cameraType | `'webcam' \| 'realsense'` | `'webcam'` | 相机类型 |
| serial | `string` | `undefined` | RealSense 序列号 |
| streamType | `'color' \| 'depth'` | `'color'` | 流类型 |
| className | `string` | `''` | 额外 CSS 类 |

---

## 三、核心功能实现

### 3.1 WebSocket 连接

```typescript
const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.host}/ws/camera?id=${cameraIndex}&type=${cameraType}`;
const socket = new WebSocket(wsUrl);
socket.binaryType = 'blob';  // 关键：接收二进制数据
```

### 3.2 帧处理

```typescript
socket.onmessage = (event) => {
  if (event.data instanceof Blob) {
    handleFrame(event.data);
  } else if (event.data instanceof ArrayBuffer) {
    const blob = new Blob([event.data], { type: 'image/jpeg' });
    handleFrame(blob);
  }
};

const handleFrame = (blob: Blob) => {
  const objectUrl = URL.createObjectURL(blob);
  img.src = objectUrl;

  img.onload = () => {
    ctx.drawImage(img, 0, 0);
  };
};
```

### 3.3 帧解析（后端 cameraService.ts）

后端使用 4 字节小端序长度头 + JPEG 数据格式：

```typescript
// 读取 4 字节长度
const frameSize = stream.frameBuffer.readUInt32LE(0);
// 提取 JPEG 数据
const jpgData = stream.frameBuffer.slice(4, 4 + frameSize);
// 校验 JPEG 魔数 (FFD8)
if (jpgData[0] === 0xFF && jpgData[1] === 0xD8) {
  this.broadcastFrame(stream, jpgData);
}
```

---

## 四、UI/UX 设计

### 4.1 Canvas 渲染

```tsx
<canvas
  ref={canvasRef}
  className={`w-full h-full object-cover ${className}`}
/>
```

- `object-cover` 确保画面填充且不变形
- Canvas 自动调整尺寸匹配图片

### 4.2 连接状态 UI

组件不直接显示连接状态，由父组件（MonitorView）通过其他 UI 元素展示。

---

## 五、注意事项

### 5.1 二进制数据类型

WebSocket 需要设置 `socket.binaryType = 'blob'` 才能正确接收二进制帧数据。

### 5.2 内存管理

```typescript
img.onload = () => {
  URL.revokeObjectURL(objectUrl);  // 释放对象 URL
};
```

每个帧处理完后释放对象 URL，避免内存泄漏。

### 5.3 后端依赖

CameraStream 需要后端 `cameraService.ts` 正常运行才能接收视频流。开发环境中浏览器连接当前 Vite host，`vite.config.ts` 会把 `/ws` 代理到 `ws://localhost:3000`。

---

## 六、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| MonitorView.tsx | `components/MonitorView.tsx` | 父组件，传递相机参数 |
| cameraService.ts | `backend/services/cameraService.ts` | WebSocket 服务 |
| cameraRoutes.js | `backend/routes/cameraRoutes.js` | 相机枚举 API |
| RealTimeCamera.py | `algorithm/camera/RealTimeCamera.py` | Python 采集端 |
