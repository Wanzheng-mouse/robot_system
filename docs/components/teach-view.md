# TeachView 组件

## 一、概述

示教器控制页面，用于控制机械臂运动、保存路点、执行轨迹等操作。通过与后端 API 通信，实现对真实机械臂（FR 协作机械臂）的实时控制。

**文件位置**：`components/TeachView.tsx`

**依赖组件**：
- Toast（用于操作反馈）

**依赖 hooks**：无

---

## 二、Props 接口

```typescript
interface TeachViewProps {
  userRole: RoleType;
  systemMode: SystemMode;
  robotConnected: boolean | null;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| userRole | `RoleType` | 当前用户角色（决定是否可操作） |
| systemMode | `SystemMode` | 系统模式（PRODUCTION/MAINTENANCE） |
| robotConnected | `boolean \| null` | 机械臂连接状态（由 App.tsx 统一管理） |

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| joints | `number[]` | `[0,0,0,0,0,0]` | 6 个关节角度 |
| tcpPose | `number[]` | `[0,0,0,0,0,0]` | TCP 位姿 [X,Y,Z,RX,RY,RZ] |
| waypoints | `Waypoint[]` | `[]` | 保存的路点列表 |
| isMoving | `boolean` | `false` | 机械臂是否运动中 |
| isLoading | `boolean` | `false` | 初始加载状态 |
| jointMoveTimer | `Ref` | `null` | 关节运动防抖定时器 |

---

## 四、核心功能实现

### 4.1 机械臂状态同步

```typescript
useEffect(() => {
  if (!robotConnected) return;

  const fetchJoints = async () => {
    const res = await fetch('/api/robot/joints');
    const data = await res.json();
    if (data.success) setJoints(data.joints);
  };

  const fetchTcp = async () => {
    const res = await fetch('/api/robot/tcp');
    const data = await res.json();
    if (data.success) setTcpPose(data.pose);
  };

  // 每 3 秒轮询更新状态
  const interval = setInterval(() => {
    if (robotConnected) {
      fetchJoints();
      fetchTcp();
    }
  }, 3000);

  return () => clearInterval(interval);
}, [robotConnected]);
```

**数据来源**：
- `/api/robot/joints` - 获取关节角度
- `/api/robot/tcp` - 获取 TCP 位姿

### 4.2 关节运动控制

```typescript
const updateJoint = useCallback((idx: number, val: number) => {
  if (isControlDisabled) return;
  const newJoints = [...joints];
  newJoints[idx] = val;
  setJoints(newJoints);

  // 防抖：停止移动 500ms 后才发送指令
  if (jointMoveTimer.current) clearTimeout(jointMoveTimer.current);
  jointMoveTimer.current = setTimeout(async () => {
    await fetch('/api/robot/move_joints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        j1: newJoints[0], j2: newJoints[1], j3: newJoints[2],
        j4: newJoints[3], j5: newJoints[4], j6: newJoints[5]
      })
    });
  }, 500);
}, [joints, isControlDisabled]);
```

**API 调用**：`POST /api/robot/move_joints`

### 4.3 保存路点

```typescript
const saveWaypoint = useCallback(async () => {
  if (isControlDisabled) return;
  try {
    const res = await fetch('/api/robot/waypoints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `路点_${Date.now()}`, joints, tcp: tcpPose })
    });
    const data = await res.json();
    if (data.success) {
      // 刷新路点列表
      const wpRes = await fetch('/api/robot/waypoints');
      const wpData = await wpRes.json();
      if (wpData.success) setWaypoints(wpData.waypoints || []);
    }
  } catch (e) {
    toast.error('保存路点失败，请检查机械臂连接');
  }
}, [joints, tcpPose, isControlDisabled]);
```

**API 调用**：`POST /api/robot/waypoints`

### 4.4 执行轨迹

```typescript
const executeTrajectory = async (ids: string[]) => {
  if (isControlDisabled || ids.length === 0) return;
  if (!robotConnected) {
    toast.error('机械臂未连接，无法执行轨迹');
    return;
  }
  try {
    setIsMoving(true);
    const res = await fetch('/api/robot/execute_trajectory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waypointIds: ids })
    });
    // ...
  } finally {
    setIsMoving(false);
  }
};
```

**API 调用**：`POST /api/robot/execute_trajectory`

---

## 五、UI/UX 设计

### 5.1 布局结构

```
┌──────────────────────────────────────────────────────────────┐
│  3D 视口渲染区 (3/4 宽度)        │  控制面板 (1/4 宽度)       │
│  ┌────────────────────────────┐ │  ┌──────────────────────┐  │
│  │  Three.js Canvas           │ │  │  关节滑块 (J1~J6)    │  │
│  │  - RobotModel 组件          │ │  │  - 数值输入框        │  │
│  │  - Grid 地面               │ │  │  - Range 滑块        │  │
│  │  - 灯光系统                │ │  ├──────────────────────┤  │
│  │                            │ │  │  路点序列记录        │  │
│  │  覆盖层 UI:                │ │  │  - 路点列表          │  │
│  │  - 左上: 三维示教核心标签   │ │  │  - 点击移动到该路点  │  │
│  │  - 右上: 连接状态指示      │ │  └──────────────────────┘  │
│  │  - 底部: TCP 坐标显示      │ │                            │
│  └────────────────────────────┘ │                            │
└──────────────────────────────────────────────────────────────┘
```

### 5.2 3D 机械臂模型

RobotModel 是一个内嵌组件，使用 Three.js 渲染 6 轴机械臂：

| 部件 | 描述 | 材质 |
|------|------|------|
| 基座 (Base) | 圆柱形底座 | 银白色金属 |
| J1 旋转层 | 围绕 Y 轴旋转 | 浅灰色金属 |
| J2 肩部 | 围绕 X 轴旋转 | 浅紫色发光 |
| J3 肘部 | 围绕 X 轴旋转 | 同上 |
| J4 腕部旋转 | 围绕 Y 轴旋转 | 亮白色金属 |
| J5 腕部俯仰 | 围绕 X 轴旋转 | 同上 |
| J6 末端工具 | 夹爪 | 粉红色发光 |

### 5.3 控制权限

```typescript
const isControlDisabled = userRole === 'engineer' && systemMode === 'PRODUCTION';
```

| 角色 | PRODUCTION 模式 | MAINTENANCE 模式 |
|------|----------------|-----------------|
| admin | ✅ 可控制 | ✅ 可控制 |
| operator | ✅ 可控制 | ✅ 可控制 |
| engineer | ❌ 禁用 | ✅ 可控制 |

---

## 六、注意事项

### 6.1 数据闭环

- 机械臂连接状态由 `App.tsx` 统一管理，通过 `robotConnected` prop 传入
- 不再在 TeachView 内部独立检测连接状态

### 6.2 防抖机制

- 关节运动指令有 500ms 防抖，避免频繁请求
- 用户拖动滑块时只在停止后才发送最终位置

### 6.3 超时保护

- 轨迹执行有 30 秒超时保护
- 超时后自动停止并显示错误

### 6.4 状态指示

| 状态 | 显示 |
|------|------|
| 机械臂未连接 | "未连接" + 红色 |
| 连接中 | "连接中..." |
| 已连接 + 静止 | "在线" + 绿色 |
| 已连接 + 运动中 | "运动中" + 黄色闪烁 |

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | 父组件，传递 `robotConnected` |
| robotRoutes.js | `backend/routes/robotRoutes.js` | 机械臂控制 API |
| robot_client.py | `robot/robot_client.py` | 机械臂客户端封装 |
| Robot.py | `robot/fairino/Robot.py` | 飞科林官方 SDK |