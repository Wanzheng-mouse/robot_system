# MonitorView 组件

## 一、概述

实时监控面板页面，集成摄像头画面显示、目标检测/选择/分割、3D 机械臂可视化、任务执行进度追踪等功能。

页面内含 **视频子页**（video）和 **算法子页**（algorithm）两个子页签。每个子页含 2 处相机集成点（全局相机 + 局部相机），共 4 处 `CameraStreamV2` 调用。

阶段 3 引入浏览器直连模式后，每处相机根据所在子页的 `CameraMode` state 条件渲染：
- `mode === 'direct'` → `<BrowserCameraView deviceId>`
- `mode === 'backend'` → `<CameraStreamV2 cameraIndex ...>`

模式切换粒度：**整页统一切换**（视频子页 1 个 picker、算法子页 1 个 picker）。

**文件位置**：`components/MonitorView.tsx`

**依赖组件**：
- CameraStreamV2（后端模式渲染，Canvas）
- BrowserCameraView（直连模式渲染，`<video>`）
- CameraSourcePicker（⚡/🐍 模式选择器）
- RobotModel3D（3D 机械臂模型，内嵌在 TeachView 中）

**依赖 hooks**：
- useMonitorLogic（监控业务逻辑）
- useCameraStream（间接通过 CameraStreamV2）

---

## 二、Props 接口

```typescript
interface MonitorViewProps {
  currentTask: Task | null;
  history: Task[];
  systemStatus: { temp: number; cpu: number; };
  userRole: RoleType;
  username: string;
  systemMode: SystemMode;
  onModeChange: (mode: SystemMode) => void;
  taskExecutionMode: 'idle' | 'executing' | 'paused';
  onTaskComplete: (success: boolean, errorMsg?: string) => void;
  onTaskPause: () => void;
  onTaskResume: () => void;
  onTaskCancel: () => void;
  activeMonitorSub: 'video' | 'algorithm';
  onMonitorSubChange: (sub: 'video' | 'algorithm') => void;
  robotConnected: boolean | null;
}
```

---

## 三、相机集成（阶段 1-3 重构后）

### 3.1 4 处相机集成点

| 位置 | 子页 | 相机 | L 行号（约） |
|---|---|---|---|
| 1 | 视频子页 | 全局相机 | L1106 |
| 2 | 视频子页 | 局部相机 | L1223 |
| 3 | 算法子页 | 全局相机 | L1377 |
| 4 | 算法子页 | 局部相机 | L1472 |

### 3.2 模式 State

```typescript
const [videoCameraMode, setVideoCameraMode] = useState<CameraMode>('backend');   // 视频子页
const [algoCameraMode, setAlgoCameraMode] = useState<CameraMode>('backend');      // 算法子页
```

**默认 = backend**（保持 100% 向后兼容，阶段 3 不改默认行为）。

### 3.3 Picker 嵌入位置

- **视频子页 picker**：[MonitorView.tsx:981](components/MonitorView.tsx#L981) — `videoCameraMode` 影响视频子页 2 处相机
- **算法子页 picker**：[MonitorView.tsx:1283](components/MonitorView.tsx#L1283) — `algoCameraMode` 影响算法子页 2 处相机

### 3.4 条件渲染模式

每处相机的渲染逻辑：

```tsx
{(() => {
  const source = selectedXxxCamera >= 0
    ? availableCameras.find(c => c.opencvIndex === selectedXxxCamera)
    : undefined;
  if (xxxCameraMode === 'direct') {
    return <BrowserCameraView
      deviceId={source?.deviceId}
      className="aspect-video rounded-[2rem]"
    />;
  }
  return <CameraStreamV2
    cameraIndex={source?.opencvIndex ?? -1}
    cameraType={toCameraStreamV2Type(source?.type ?? 'opencv-webcam') ?? 'webcam'}
    serial={source?.serial}
    releaseOnUnmount={xxxCameraMode === 'direct' ? 'switch-to-direct' : false}
    className="aspect-video rounded-[2rem]"
  />;
})()}
```

**关键细节**：
- `source.type` 来自 `CameraSourceType`（`opencv-webcam` | `realsense` | ...）；`toCameraStreamV2Type()` 映射为 `CameraStreamV2.cameraType` 接受的 `'webcam' | 'realsense'`
- `releaseOnUnmount='switch-to-direct'` 仅在当前 mode 是 backend 且要切走时设置；direct 模式自身不会设置（因为 BrowserCameraView 用 useBrowserCamera 不走 WS）

### 3.5 相机检测 `detectCameras()`

合并浏览器枚举 + 后端枚举 + bindingRegistry：

```typescript
const detectCameras = async () => {
  // 1. enumerateDevices()
  const browserDevices = await navigator.mediaDevices.enumerateDevices();
  const videoInputs = browserDevices.filter(d => d.kind === 'videoinput');

  // 2. fetch /api/cameras?withBindings=1
  const res = await fetch('/api/cameras?withBindings=1');
  const { cameras: backendCameras } = await res.json();

  // 3. 合并：优先 exact deviceId match → fallback name heuristic
  const merged = videoInputs
    .map((browser, idx) => {
      // 过滤虚拟相机（21 关键词黑名单，见 types/camera.ts）
      if (isVirtualCamera(browser.label, browser.deviceId)) return null;

      // 优先用 binding 命中 exact deviceId
      const bound = backendCameras.find(c => c.deviceId === browser.deviceId);
      if (bound) {
        return makeCameraSource({
          type: 'opencv-webcam',  // 直连模式走 getUserMedia，所以是 browser-webcam 还是 opencv-webcam 看 mode
          label: browser.label || `相机 ${idx}`,
          deviceId: browser.deviceId,
          opencvIndex: bound.index,
          serial: bound.serial ?? undefined,
          boundByUser: true,
        });
      }

      // fallback：name 启发式匹配（仅作为占位）
      const heur = backendCameras.find(c => c.name.includes(browser.label.slice(0, 10)));
      return makeCameraSource({
        type: 'opencv-webcam',
        label: browser.label || `相机 ${idx}`,
        deviceId: browser.deviceId,
        opencvIndex: heur?.index,
        serial: heur?.serial ?? undefined,
        boundByUser: false,
      });
    })
    .filter(Boolean) as CameraSource[];

  setAvailableCameras(merged);
};
```

### 3.6 隐藏 bug 修复（阶段 3 同步修）

| 位置 | 现状（修复前） | 修复后 |
|---|---|---|
| L1106 视频子页全局相机 | `cameraType="webcam"` 硬编码 | `cameraType={toCameraStreamV2Type(source.type) ?? 'webcam'}` |
| L1377 算法子页全局相机 | 用错 `selectedLocalCameraType/Serial` | 用全局相机对应字段 |
| L1190 / L1462 | `setSelectedLocalCameraType(camera.type)` 类型不匹配 | `setSelectedLocalCameraType(toCameraStreamV2Type(camera.type) ?? 'webcam')` |

修复原因：硬编码 `cameraType="webcam"` 会导致选 RealSense 全局相机时直接失败（RealSense 必须传 `serial`）。

---

## 四、核心功能模块

### 4.1 视觉处理（左侧）

| 功能 | 说明 |
|---|---|
| 摄像头画面 | 4 处相机集成（视频/算法子页 × 全局/局部），条件渲染 CameraStreamV2 / BrowserCameraView |
| 目标检测 | YOLO 实时检测，显示检测框 |
| 目标选择 | 自动模式（灰度质心）/ 手动模式（点击选择） |
| 目标分割 | SAM / GrabCut 精确分割 |

### 4.2 3D 可视化（右侧）

| 功能 | 说明 |
|---|---|
| 机械臂模型 | 根据关节角度实时渲染 |
| 关节角度 | J1~J6 六个关节 |
| TCP 位姿 | X/Y/Z/RX/RY/RZ 坐标 |
| 坐标系 | 左下角显示全局坐标轴 |

### 4.3 任务执行

| 状态 | 说明 |
|---|---|
| idle | 空闲，无任务执行 |
| executing | 执行中，检测→选择→分割→执行 |
| paused | 已暂停，可恢复或取消 |

---

## 五、配置选项

### 5.1 检测模型

```typescript
const targetDetectionModels = [
  { id: 'yolo26' as DetectionModel, name: 'yolo26', desc: '轻量级实时检测模型' },
  { id: 'XNet' as DetectionModel, name: 'XNet', desc: '高精度检测模型' }
];
```

### 5.2 选择模式

```typescript
const selectionModeOptions = [
  { id: 'auto' as SelectionMode, name: '全自动选择', desc: '算法自动选择最优目标（灰度重心离群原则）', icon: Bot },
  { id: 'manual' as SelectionMode, name: '手动选择', desc: '检测完成后，由用户点击选择目标', icon: MousePointerClick }
];
```

### 5.3 分割方法

```typescript
const segmentMethodOptions = [
  { id: 'SAM' as SegmentMethod, name: 'SAM', desc: 'Segment Anything Model，高精度语义分割' },
  { id: 'GrabCut' as SegmentMethod, name: 'GrabCut', desc: 'OpenCV 传统分割算法，速度快' }
];
```

### 5.4 相机模式（阶段 3 新增）

```typescript
type CameraMode = 'direct' | 'backend';  // 见 types/camera.ts

const [videoCameraMode, setVideoCameraMode] = useState<CameraMode>('backend');
const [algoCameraMode, setAlgoCameraMode] = useState<CameraMode>('backend');
```

切换粒度：**整页统一**，不在每个相机独立。

---

## 六、执行流程

```
┌──────────────────────────────────────────────────────────────┐
│  任务执行横幅                                                  │
│  ┌──────────────────────────────────────────────────────────┐│
│  │ 🔄 执行中: 抓取任务-001     [●──●──○──○── 执行]           ││
│  │ [⏸ 暂停]  [▶ 继续]  [✕ 取消]                            ││
│  └──────────────────────────────────────────────────────────┘│
│                                                              │
│  检测 ──→ 选择 ──→ 分割 ──→ 执行                              │
└──────────────────────────────────────────────────────────────┘
```

---

## 七、阶段 3 直连模式集成（已落地）

### 7.1 实施顺序（每步独立 commit + 可回滚）

| Commit | 内容 | 验证 |
|---|---|---|
| `ff6ce8a` 阶段 3.1 | 新增 types + useBrowserCamera + BrowserCameraView + CameraSourcePicker（**仅新增**） | TS 0 错误 |
| `3144985` 阶段 3.2 | 后端 SQLite bindings + 4 个 REST + bindingRegistry | curl 测试通过 |
| `4128dfb` 阶段 3.3 | 视频子页集成：picker + 2 处条件渲染 + 修 2 处隐藏 bug | 视频子页稳定运行 |
| `ede0c88` | 收紧算法子页相机下拉框宽度，避免长 label 撑破 440px 卡片 | 视觉验证 |
| 阶段 3.4 | 算法子页集成：picker + 2 处条件渲染（**等视频子页稳定 ≥24h**） | 待执行 |

### 7.2 默认 mode = backend

阶段 3 不改默认行为；老用户无感知；切到直连才走 getUserMedia。

### 7.3 多 Tab 占用冲突

- **同页面内切换**：强制释放直连 stream，200ms 后再启后端
- **跨 Tab 同摄像头**：无法强制释放另一个 Tab 的 stream；后端 spawn 失败时给明确提示「摄像头可能被其他程序占用（包括其他浏览器 Tab）」
- **后端模式启动前**：`enumerateDevices()` 检测是否有该 deviceId 处于 active 状态
- **不可恢复错误**：Python 启动后连续 N 次打开相机失败，自动标红该摄像头为"unavailable"，UI 灰显

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|---|---|---|
| useMonitorLogic.ts | `hooks/useMonitorLogic.ts` | 监控业务逻辑 |
| CameraStreamV2.tsx | `components/CameraStreamV2.tsx` | 后端模式 Canvas 渲染 |
| BrowserCameraView.tsx | `components/BrowserCameraView.tsx` | 直连模式 `<video>` 渲染 |
| CameraSourcePicker.tsx | `components/CameraSourcePicker.tsx` | ⚡/🐍 模式选择器 |
| useCameraStream.ts | `hooks/useCameraStream.ts` | WS 订阅 hook |
| useBrowserCamera.ts | `hooks/useBrowserCamera.ts` | getUserMedia hook |
| camera.ts | `types/camera.ts` | CameraSource / CameraMode / 21 关键词黑名单 |
| detectionRoutes.js | `backend/routes/detectionRoutes.js` | 检测 API |
| cameraRoutes.js | `backend/routes/cameraRoutes.js` | 相机枚举/release/binding |
| cameraService.ts | `backend/services/cameraService.ts` | WS 服务 + workerManager |
| RobotModel3D | 内嵌于 TeachView.tsx | 3D 机械臂渲染 |

最后更新：2026-06-16