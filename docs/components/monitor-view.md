# MonitorView 组件

## 一、概述

实时监控面板页面，集成摄像头画面显示、目标检测/选择/分割、3D 机械臂可视化、任务执行进度追踪等功能。

**文件位置**：`components/MonitorView.tsx`

**依赖组件**：
- CameraStream（摄像头画面）
- RobotModel3D（3D 机械臂模型，内嵌在 TeachView 中）

**依赖 hooks**：
- useMonitorLogic（监控业务逻辑）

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

## 三、核心功能模块

### 3.1 视觉处理（左侧）

| 功能 | 说明 |
|------|------|
| 摄像头画面 | CameraStream 组件，WebSocket 接收视频流 |
| 目标检测 | YOLO 实时检测，显示检测框 |
| 目标选择 | 自动模式（灰度质心）/ 手动模式（点击选择） |
| 目标分割 | SAM / GrabCut 精确分割 |

### 3.2 3D 可视化（右侧）

| 功能 | 说明 |
|------|------|
| 机械臂模型 | 根据关节角度实时渲染 |
| 关节角度 | J1~J6 六个关节 |
| TCP 位姿 | X/Y/Z/RX/RY/RZ 坐标 |
| 坐标系 | 左下角显示全局坐标轴 |

### 3.3 任务执行

| 状态 | 说明 |
|------|------|
| idle | 空闲，无任务执行 |
| executing | 执行中，检测→选择→分割→执行 |
| paused | 已暂停，可恢复或取消 |

---

## 四、配置选项

### 4.1 检测模型

```typescript
const targetDetectionModels = [
  { id: 'yolo26' as DetectionModel, name: 'yolo26', desc: '轻量级实时检测模型' },
  { id: 'XNet' as DetectionModel, name: 'XNet', desc: '高精度检测模型' }
];
```

### 4.2 选择模式

```typescript
const selectionModeOptions = [
  { id: 'auto' as SelectionMode, name: '全自动选择', desc: '算法自动选择最优目标（灰度重心离群原则）', icon: Bot },
  { id: 'manual' as SelectionMode, name: '手动选择', desc: '检测完成后，由用户点击选择目标', icon: MousePointerClick }
];
```

### 4.3 分割方法

```typescript
const segmentMethodOptions = [
  { id: 'SAM' as SegmentMethod, name: 'SAM', desc: 'Segment Anything Model，高精度语义分割' },
  { id: 'GrabCut' as SegmentMethod, name: 'GrabCut', desc: 'OpenCV 传统分割算法，速度快' }
];
```

---

## 五、执行流程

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

## 六、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| useMonitorLogic.ts | `hooks/useMonitorLogic.ts` | 监控业务逻辑 |
| CameraStream.tsx | `components/CameraStream.tsx` | 摄像头组件 |
| detectionRoutes.js | `backend/routes/detectionRoutes.js` | 检测 API |
| RobotModel3D | 内嵌于 TeachView.tsx | 3D 机械臂渲染 |