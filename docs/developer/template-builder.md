# 模板库模块技术文档

## 一、模块概述

### 1.1 功能说明

模板库模块（TemplateBuilder）用于采集目标物体的多角度图像数据，为后续的模板匹配、点云处理和模型训练提供数据集。用户通过 8 步流程完成从目标选择到模板库构建和自动标注的完整工作流。

### 1.2 位置

- **前端组件**：`components/TemplateBuilder.tsx`（约 1773 行）
- **后端 API**：`backend/routes/robotRoutes.js`
- **机械臂客户端**：`robot/robot_client.py`

---

## 二、工作流程（8 步）

| 步骤 | 名称 | 说明 |
|------|------|------|
| 1 | 选择目标 | 配置模板名称，选择目标物体颜色 |
| 2 | 设置范围 | 配置球心坐标、采样半径、步长、最大极角 |
| 3 | 生成位姿 | 根据参数自动计算所有相机位置 |
| 4 | 预览位姿 | 3D 可视化查看位姿分布 |
| 5 | 开始采集 | 后端控制机械臂逐位姿运动，并同步采集 RGB + Depth |
| 6 | 图像聚类 | 按形状相似度将 RGB 图像分组，输出 `clusters/center` 和 `clusters/sim` |
| 7 | 构建模板库 | 复用聚类结果生成 `template_lib/rgb`、`template_lib/target_pcd`、`masks` 和 `manifest.json` |
| 8 | 自动标注 | 使用 SAM 模型进行图像标注 |

---

## 三、RGB + 点云模板库构建流程

### 3.1 输入数据

采集数据需要同时包含 RGB 图像和 Depth 深度图：

```text
datasets/{template_name}/raw/
├── dist_280/
│   ├── color/
│   │   └── *.png
│   └── depth/
│       └── *.png
├── dist_349/
│   ├── color/
│   └── depth/
└── ...
```

前端“开始采集”会调用 `/api/template/collect` 执行真实采集：

```text
前端 poseList
→ 后端 /api/template/collect
→ algorithm/template/collect_rgbd_dataset.py
→ RobotClient.MoveLine 移动机械臂
→ RealSense 对齐采集 RGB + Depth
→ 保存到 datasets/{template_name}/raw/dist_x/color 和 depth
```

采集子进程已接入全局进程注册中心。采集过程中如需中止，应使用系统的“紧急中止”能力终止采集子进程并停止机械臂。

采集时建议将机械臂 TCP 位姿写入 RGB 和 Depth 的同名文件名中：

```text
20260408_123527_0001_x88.0_y-595.0_z349.0_rx180.0_ry0.0_rz180.0.png
```

构建模板库时会自动从文件名解析：

```json
{
  "robot_pose": {
    "x": 88.0,
    "y": -595.0,
    "z": 349.0,
    "rx": 180.0,
    "ry": 0.0,
    "rz": 180.0
  }
}
```

### 3.2 聚类后输出

聚类阶段只对 RGB 图像做形状相似度分组，输出：

```text
datasets/{template_name}/clusters/
├── center/
└── sim/
    ├── cluster_0/
    ├── cluster_1/
    └── ...
```

### 3.3 模板库输出

构建模板库阶段会复用聚类分组，生成三类结果：

```text
datasets/{template_name}/template_lib/
├── rgb/              # RGB 模板库，按聚类分组
├── target_pcd/       # 根据 HSV 目标 mask 裁剪出的目标点云模板库
├── masks/            # HSV 目标掩膜
└── manifest.json     # 统一索引
```

`manifest.json` 将每个样本的 `rgb`、`depth`、`target_pcd`、`mask`、聚类编号、相机内参和构建状态关联起来，后续识别、配准、训练都应优先读取该索引，而不是只扫描文件夹。

系统不再保存完整场景点云库 `template_lib/pcd`。如果需要重新生成目标点云，应从原始 `raw/color` 与 `raw/depth` 重新构建，避免长期保存包含桌面和背景的冗余点云文件。

同时会写入手眼标定矩阵：

```json
{
  "calibration": {
    "hand_eye_direction": "camera_to_robot",
    "hand_eye_matrix": [
      [0.0162858, 0.95060162, 0.30998602, -0.09614461],
      [-0.99982656, 0.01268134, 0.01363955, 0.0289948],
      [0.00903474, -0.31015438, 0.95064327, 0.0525858],
      [0, 0, 0, 1]
    ]
  }
}
```

点云配准得到当前目标在相机坐标系下的位姿 `T_camera_object` 后，可通过：

```text
T_robot_object = T_robot_camera * T_camera_object
```

转换为机械臂坐标系下的目标姿态。

---

## 四、系统架构

### 4.1 前端结构

```
TemplateBuilder.tsx
├── 状态管理
│   ├── currentStep - 当前步骤
│   ├── poseList - 位姿列表
│   ├── isCollecting - 采集状态
│   ├── robotStatus - 机械臂连接状态
│   └── cameraStatus - 相机连接状态
├── 3D 可视化
│   └── Scene3D - 使用 Three.js / React-Three-Fiber
└── UI 组件
    ├── 步骤导航栏
    ├── 相机预览
    ├── 参数配置面板
    └── 控制按钮
```

### 4.2 后端 API

| API | 方法 | 说明 |
|-----|------|------|
| `/api/robot/status` | GET | 检查机械臂连接状态 |
| `/api/robot/joints` | GET | 获取机械臂关节角度（J1~J6） |
| `/api/robot/tcp` | GET | 获取 TCP 位姿（X/Y/Z/RX/RY/RZ） |
| `/api/robot/move_joints` | POST | 关节运动控制 |
| `/api/robot/move_tcp` | POST | TCP 直线运动控制 |
| `/api/robot/waypoints` | GET/POST | 获取/保存路点 |
| `/api/robot/execute_trajectory` | POST | 执行轨迹 |
| `/api/cameras` | GET | 获取已连接相机列表 |

### 4.3 机械臂通信

```
前端 → backend/routes/robotRoutes.js → robot/robot_client.py → robot/fairino/Robot.py (RPC)
```

---

## 五、安全保护机制

### 4.1 机制说明

在步骤 5 "开始采集" 之前，系统会检查两个关键设备的连接状态：
1. **机械臂连接**：通过 `GET /api/robot/status` 检查
2. **双目相机连接**：通过 `GET /api/cameras` 检查 RealSense 类型相机

### 4.2 检查流程

```
用户点击"开始采集"
       ↓
检查1: poseList.length === 0 ?
  → 是：提示"请先生成位姿"
  → 否：继续
       ↓
检查2: 调用 GET /api/robot/status
  → 失败/未连接：提示"机械臂未连接"
  → 已连接：继续
       ↓
检查3: 调用 GET /api/cameras 检查 RealSense 相机
  → 不存在：提示"双目相机未连接"
  → 存在：继续
       ↓
执行 startCollection()
```

### 4.3 设备状态指示器 UI

在步骤 5 界面顶部显示设备状态：

```tsx
<div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
  <h4 className="text-slate-900 text-sm font-medium mb-3 flex items-center gap-2">
    <ShieldCheck size={16} className="text-indigo-500" />
    设备状态检查
  </h4>
  <div className="space-y-2">
    {/* 机械臂状态 */}
    <div className="flex items-center justify-between">
      <span className="text-sm text-slate-500">机械臂</span>
      <div className="flex items-center gap-1.5">
        {robotStatus.checking ? (
          <Loader2 size={14} className="text-slate-400 animate-spin" />
        ) : robotStatus.connected ? (
          <CheckCircle2 size={14} className="text-green-500" />
        ) : (
          <AlertCircle size={14} className="text-red-500" />
        )}
        <span className={`text-xs ${robotStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
          {robotStatus.checking ? '检查中...' : robotStatus.connected ? '已连接' : '未连接'}
        </span>
      </div>
    </div>
    {/* 双目相机状态 */}
    <div className="flex items-center justify-between">
      <span className="text-sm text-slate-500">双目相机</span>
      <div className="flex items-center gap-1.5">
        {cameraStatus.checking ? (
          <Loader2 size={14} className="text-slate-400 animate-spin" />
        ) : cameraStatus.connected ? (
          <CheckCircle2 size={14} className="text-green-500" />
        ) : (
          <AlertCircle size={14} className="text-red-500" />
        )}
        <span className={`text-xs ${cameraStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
          {cameraStatus.checking ? '检查中...' : cameraStatus.connected ? '已连接' : '未连接'}
        </span>
      </div>
    </div>
  </div>
</div>
```

### 4.4 按钮状态控制

| 设备状态 | 按钮状态 | 按钮文字 |
|---------|---------|---------|
| 全部就绪 | 正常可点击 | 开始采集 |
| 机械臂未连接 | 禁用 | 设备未就绪 |
| 相机未连接 | 禁用 | 设备未就绪 |
| 位姿未生成 | 禁用 | 请先生成位姿 |

---

## 六、关键代码说明

### 5.1 状态定义（TemplateBuilder.tsx 第 140-148 行）

```typescript
// ==== 设备状态检查 ====
const [robotStatus, setRobotStatus] = useState<{ connected: boolean; checking: boolean }>({
  connected: false,
  checking: false
});
const [cameraStatus, setCameraStatus] = useState<{ connected: boolean; checking: boolean }>({
  connected: false,
  checking: false
});
```

### 5.2 设备检查函数（TemplateBuilder.tsx 第 186-207 行）

```typescript
const checkDeviceStatus = useCallback(async () => {
  // 检查机械臂
  setRobotStatus(prev => ({ ...prev, checking: true }));
  try {
    const robotRes = await fetch('/api/robot/status');
    const robotData = await robotRes.json();
    setRobotStatus({ connected: robotData.connected, checking: false });
  } catch {
    setRobotStatus({ connected: false, checking: false });
  }

  // 检查相机
  setCameraStatus(prev => ({ ...prev, checking: true }));
  try {
    const camerasRes = await fetch('/api/cameras');
    const camerasData = await camerasRes.json();
    const hasLocalCamera = camerasData.cameras?.some((c: any) => c.type === 'realsense');
    setCameraStatus({ connected: !!hasLocalCamera, checking: false });
  } catch {
    setCameraStatus({ connected: false, checking: false });
  }
}, []);
```

### 5.3 自动检查触发（TemplateBuilder.tsx 第 210-214 行）

```typescript
useEffect(() => {
  if (currentStep === 'collect') {
    checkDeviceStatus();
  }
}, [currentStep, checkDeviceStatus]);
```

### 5.4 按钮逻辑（TemplateBuilder.tsx 第 1465-1483 行）

```typescript
<button
  onClick={startCollection}
  disabled={poseList.length === 0 || !robotStatus.connected || !cameraStatus.connected}
  className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
>
  {poseList.length === 0 ? (
    <><AlertCircle size={20} />请先生成位姿</>
  ) : !robotStatus.connected || !cameraStatus.connected ? (
    <><AlertCircle size={20} />设备未就绪</>
  ) : (
    <><Play size={20} />开始采集</>
  )}
</button>
```

---

## 七、Robot.py 与 robot_client.py

### 6.1 文件位置

```
robot/
├── fairino/                    # 官方 SDK
│   └── Robot.py               # 包含 RPC 类
└── robot_client.py             # 客户端封装
```

### 6.2 重要提示

**Robot.py 导入方式**：
```python
# 正确方式
from Robot import RPC

# 错误方式（用户常见错误）
from fairino import Robot
robot = Robot.RPC("192.168.58.4")  # ❌ 这是错误的
```

**robot_client.py 使用方式**：
```python
from robot_client import RobotClient

robot = RobotClient(ip="192.168.58.4")
success, msg = robot.connect()
print(f"连接结果: {msg}")  # "成功连接到 192.168.58.4" 或 "无法连接到..."

robot.is_connected()  # 返回 bool
robot.get_status()    # 返回 dict
robot.disconnect()    # 断开连接
```

### 6.3 连接状态检查

```python
# robot_client.py 内部逻辑
self._robot = RPC(self.ip)  # 创建 RPC 实例
time.sleep(0.5)
self._is_connected = RPC.is_connect  # 检查类变量
```

---

## 八、文件清单

| 文件路径 | 说明 |
|---------|------|
| `components/TemplateBuilder.tsx` | 前端主组件，包含 6 步 UI 和安全检查逻辑 |
| `backend/routes/robotRoutes.js` | 机械臂状态 API，调用 robot_client.py |
| `backend/routes/cameraRoutes.js` | 相机列表 API |
| `robot/robot_client.py` | 机械臂客户端封装，简化 RPC 使用 |
| `robot/fairino/Robot.py` | 飞科林官方 SDK，包含 RPC 类和所有机器人控制方法 |

---

## 九、注意事项

### 8.1 机械臂配置

- **默认 IP**：`192.168.58.4`
- **端口**：8080（RPC 初始化参数，但实际连接使用 20003/20004 端口）
- **状态检查**：`RPC.is_connect` 类变量

### 8.2 相机配置

- **RealSense 检测**：通过 `GET /api/cameras` 返回的 `type === 'realsense'` 判断
- **局部相机**：在 TemplateBuilder 中使用的相机是"局部相机"（双目相机）

### 8.3 位姿生成

- 位姿计算在步骤 3 调用 `generatePoses()` 函数
- 使用球面坐标公式计算每个采样点的位置
- 生成后 `poseList.length > 0`，才能进入步骤 5

### 8.4 路径问题

- **robot 目录**：独立于 `algorithm/template/`
- **fairino SDK**：位于 `robot/fairino/`
- **robot_client.py**：位于 `robot/robot_client.py`，导入时需指定 fairino 路径

### 8.5 依赖项

前端：
- React 19
- Framer Motion
- @react-three/fiber
- @react-three/drei
- three

后端：
- Express
- Python 3（用于 RPC 调用）

---

## 十、验证方式

### 9.1 单元测试

```bash
# 测试 robot_client.py
cd E:/robot/robot_system/robot
python robot_client.py
```

### 9.2 API 测试

```bash
# 检查机械臂状态
curl http://localhost:3000/api/robot/status

# 检查相机列表
curl http://localhost:3000/api/cameras
```

### 9.3 前端测试

1. 启动前端 `npm run dev`
2. 进入"模板库"页面
3. 完成步骤 1-4，进入步骤 5
4. 检查"设备状态检查"指示器是否显示正确状态
5. 在设备未连接时，"开始采集"按钮应禁用并显示"设备未就绪"

---

## 十一、常见问题

### Q: 按钮显示"设备未就绪"但机械臂已连接？
检查 `/api/robot/status` 返回的 `connected` 字段是否为 `true`。

### Q: 相机状态一直显示"检查中..."？
可能是 API 请求超时或相机服务未启动。

### Q: 如何修改机械臂 IP？
修改 `robot/robot_client.py` 第 96 行：
```python
robot = RobotClient(ip="192.168.58.4")  # 修改为实际 IP
```

同时修改 `backend/routes/robotRoutes.js` 第 16 行：
```javascript
robot = RobotClient(ip='192.168.58.4')  # 保持一致
```

---

## 十二、TemplateBuilder 组件接口

### 11.1 Props

```typescript
interface TemplateBuilderProps {
  username?: string;
  onNavigateToTrain?: () => void;
}
```

### 11.2 核心状态

| 状态 | 类型 | 说明 |
|------|------|------|
| currentStep | `string` | 当前步骤 |
| poseList | `PosePoint[]` | 生成的位姿列表 |
| isCollecting | `boolean` | 是否正在采集 |
| collectionProgress | `number` | 采集进度 (0-100) |
| annotationSessions | `AnnotationSession[]` | 标注历史记录 |
| clusterResult | `{centerCount, simGroups}` | 聚类结果 |

### 11.3 位姿生成算法

```typescript
// 球面坐标采样
for (const radius of radiusList) {
  for (let th = step; th <= thetaMax; th += step) {
    for (let ph = 0; ph < 360; ph += step) {
      const x = centerX + radius * Math.sin(thRad) * Math.cos(phRad);
      const y = centerY + radius * Math.sin(thRad) * Math.sin(phRad);
      const z = centerZ + radius * Math.cos(thRad);
    }
  }
}
```

### 11.4 坐标变换

```typescript
// 机械臂坐标 → Three.js 场景坐标
const SCALE = 0.003;
const toScene = (x: number, y: number, z: number): [number, number, number] => [
  (x - centerX) * SCALE,
  (z - centerZ) * SCALE,
  -(y - centerY) * SCALE,
];
```

### 11.5 3D 可视化

**视角模式**：

| 模式 | 说明 |
|------|------|
| sphere | 球面视角，默认 |
| top | 俯视图 |
| front | 侧视图 |

**图例**：

| 元素 | 颜色 | 说明 |
|------|------|------|
| 目标物体 | 琥珀色 | 球心位置 |
| 安全起点 | 靛蓝色 | 相机安全位置 |
| 采样点 | 粉色 | 所有采集位姿 |
| 选中点 | 红色 | 高亮显示 |

---

## 十三、相关文档

| 文件 | 说明 |
|------|------|
| [components/template-builder.md](./components/template-builder.md) | 组件级接口文档 |
| [components/TemplateBuilder.tsx](../../components/TemplateBuilder.tsx) | 组件源码 |
