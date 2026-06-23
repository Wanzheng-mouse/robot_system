# ConfigView 组件

## 一、概述

系统配置页面，包含五个子模块：参数配置、标定管理、模型管理、模型训练（算法配置）、模板库。支持配置机械臂运动参数、管理检测/分割模型、执行 YOLO 训练流水线。

**文件位置**：`components/ConfigView.tsx`

**依赖组件**：
- AlgorithmTrainingPanel（算法训练流水线）
- TemplateBuilder（模板构建工具）

**依赖 hooks**：
- useModelManagement（模型管理）
- useTrainingLogic（训练逻辑）

---

## 二、Props 接口

```typescript
interface ConfigViewProps {
  userRole: RoleType;
  userName: string;
  systemMode: SystemMode;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| userRole | `RoleType` | 当前用户角色 |
| userName | `string` | 当前用户名（用于审计） |
| systemMode | `SystemMode` | 系统模式 |
| activeConfigSub | `ConfigSubKey` | 当前激活的子配置项 |
| onConfigSubChange | `(sub: ConfigSubKey) => void` | 子配置切换回调 |

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| activeDetection | `Model \| null` | `null` | 当前激活的检测模型 |
| activeSegment | `Model \| null` | `null` | 当前激活的分割模型 |
| gripForce | `number` | `45` | 夹爪闭合力矩 (10-100N) |
| maxSpeed | `number` | `1` | 最大运行速度 |
| collisionSensitivity | `number` | `1` | 碰撞感应灵敏度 |
| uploadingType | `'detection' \| 'segment' \| null` | `null` | 当前上传类型 |
| uploadProgress | `number` | `0` | 上传进度 (0-100) |
| deletingId | `number \| null` | `null` | 正在删除的模型 ID |

---

## 四、子模块结构

```typescript
const subTabs: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
  { key: 'param', label: '参数配置', icon: SlidersHorizontal },
  { key: 'calibration', label: '标定管理', icon: Crosshair },
  { key: 'model', label: '模型管理', icon: Layers },
  { key: 'algorithm', label: '模型训练', icon: Cpu },
  { key: 'template', label: '模板库', icon: Target }
];
```

### 4.1 参数配置 (param)

| 参数 | 范围 | 默认值 | 说明 |
|------|------|--------|------|
| 最大运行速度 | 0.2~2.0 m/s | 1.0 | 机械臂运动速度 |
| 夹爪闭合力矩 | 10~100 N | 45 | 抓取力度 |
| 碰撞感应灵敏度 | 0~2 | 1 | 安全敏感度 |

### 4.2 标定管理 (calibration)

管理手眼标定矩阵和 TCP 工具偏移参数。

| 子组件 | 说明 |
|--------|------|
| `HandEyeCalibration.tsx` | 手眼标定矩阵（4×4）查看与编辑，支持单元矩阵重置 |
| `TcpCalibration.tsx` | TCP 偏移（dx/dy/dz/rx/ry/rz）查看与编辑 |
| `CalibrationPanel.tsx` | 标定管理主页面，含状态总览和保存功能 |

配置项通过 `GET/PUT /api/config/hand_eye` 和 `GET/PUT /api/config/tcp_offset` 读写。

- `HandEyeCalibration` 的矩阵会随模板构建写入 `manifest.json`，用于姿态估计坐标系换算。
- `TcpCalibration` 的偏移用于机械臂 TCP 精度补偿。

### 4.3 模型管理 (model)

- 检测模型和分割模型分开管理
- 支持上传 .pt/.pth/.onnx/.engine/.bin 格式
- 激活模型作为当前使用模型

### 4.4 算法配置 (algorithm)

包含 AlgorithmTrainingPanel 组件，完整训练流水线。

### 4.5 模板配置 (template)

包含 TemplateBuilder 组件，用于数据采集。

---

## 五、核心功能实现

### 5.1 模型上传

```typescript
const handleUpload = useCallback(async (file: File, type: 'detection' | 'segment') => {
  setUploadingType(type);
  setUploadProgress(0);

  // 模拟上传进度
  let progress = 0;
  const interval = setInterval(() => {
    progress += Math.random() * 15 + 5;
    if (progress >= 90) clearInterval(interval);
    setUploadProgress(Math.min(progress, 89));
  }, 150);

  try {
    await uploadModel(file, type, file.name.replace(/\.[^.]+$/, ''), userName);
    clearInterval(interval);
    setUploadProgress(100);
    setUploadSuccess(`上传成功: ${file.name}`);
  } catch (err) {
    setUploadError(err.message || '上传失败');
  }
}, [uploadModel, fetchActiveModel, userName]);
```

### 5.2 模型激活/取消激活

```typescript
const handleActivate = async (model: Model) => {
  await activateModel(model.id, model.type, userName, userRole);
  await fetchAllModels();
  const active = await fetchActiveModel(model.type);
  if (model.type === 'detection') setActiveDetection(active);
  else setActiveSegment(active);
};
```

---

## 六、注意事项

### 6.1 权限控制

`isAdmin = userRole === 'admin'`，部分操作仅 Admin 可执行。

### 6.2 模型文件格式

仅支持 `.pt`, `.pth`, `.onnx`, `.engine`, `.bin` 格式，其他格式会提示错误。

### 6.3 双模型状态

需要同时维护 `activeDetection` 和 `activeSegment` 两个激活状态。

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| AlgorithmTrainingPanel.tsx | `components/AlgorithmTrainingPanel.tsx` | 训练流水线组件 |
| TemplateBuilder.tsx | `components/TemplateBuilder.tsx` | 模板构建组件 |
| CalibrationPanel.tsx | `components/calibration/CalibrationPanel.tsx` | 标定管理主页面 |
| HandEyeCalibration.tsx | `components/calibration/HandEyeCalibration.tsx` | 手眼标定编辑组件 |
| TcpCalibration.tsx | `components/calibration/TcpCalibration.tsx` | TCP 偏移编辑组件 |
| useModelManagement.ts | `hooks/useModelManagement.ts` | 模型管理 Hook |
| useTrainingLogic.ts | `hooks/useTrainingLogic.ts` | 训练逻辑 Hook |
| modelRoutes.js | `backend/routes/modelRoutes.js` | 模型管理 API |
| trainingRoutes.js | `backend/routes/trainingRoutes.js` | 训练 API |
| configRoutes.js | `backend/routes/configRoutes.js` | 配置 CRUD API |
| configModel.js | `backend/db/configModel.js` | 配置存储与校验 |