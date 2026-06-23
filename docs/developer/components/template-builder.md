# TemplateBuilder 组件

## 一、概述

模板构建系统，用于自动化数据采集流程。包括目标选择、位姿生成、3D 预览、数据采集、图像聚类和自动标注。

**文件位置**：`components/TemplateBuilder.tsx`

---

## 二、工作流程

```
选择目标 → 设置范围 → 生成位姿 → 预览位姿 → 开始采集 → 图像聚类 → 自动标注
```

| 步骤 | 名称 | 功能 |
|------|------|------|
| 1 | target | 选择目标物体颜色 |
| 2 | range | 设置球心坐标和采样参数 |
| 3 | generate | 根据参数生成采集位姿 |
| 4 | preview | 3D 可视化预览位姿分布 |
| 5 | collect | 执行数据采集 |
| 6 | cluster | 图像相似性聚类 |
| 7 | annotate | SAM 自动标注 |

---

## 三、核心功能

### 3.1 位姿生成算法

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

### 3.2 坐标变换

```typescript
// 机械臂坐标 → Three.js 场景坐标
const SCALE = 0.003;
const toScene = (x: number, y: number, z: number): [number, number, number] => [
  (x - centerX) * SCALE,
  (z - centerZ) * SCALE,
  -(y - centerY) * SCALE,
];
```

### 3.3 颜色阈值

支持 11 种预设颜色（红色、橙色、黄色、绿色、青色、蓝色、紫色、粉色、白色、灰色、黑色），每种预设对应 HSV 颜色空间的上下界。

---

## 四、Props 接口

```typescript
interface TemplateBuilderProps {
  username?: string;
  onNavigateToTrain?: () => void;
}
```

---

## 五、关键状态

| 状态 | 类型 | 说明 |
|------|------|------|
| currentStep | `string` | 当前步骤 |
| poseList | `PosePoint[]` | 生成的位姿列表 |
| isCollecting | `boolean` | 是否正在采集 |
| collectionProgress | `number` | 采集进度 (0-100) |
| annotationSessions | `AnnotationSession[]` | 标注历史记录 |
| clusterResult | `{centerCount, simGroups}` | 聚类结果 |
| robotStatus | `{connected, checking}` | 机械臂状态 |
| cameraStatus | `{connected, checking}` | 相机状态 |

---

## 六、3D 可视化

### 6.1 视角模式

| 模式 | 说明 |
|------|------|
| sphere | 球面视角，默认 |
| top | 俯视图 |
| front | 侧视图 |

### 6.2 图例

| 元素 | 颜色 | 说明 |
|------|------|------|
| 目标物体 | 琥珀色 | 球心位置 |
| 安全起点 | 靛蓝色 | 相机安全位置 |
| 采样点 | 粉色 | 所有采集位姿 |
| 选中点 | 红色 | 高亮显示 |

---

## 七、API 调用

| 功能 | API | 方法 |
|------|------|------|
| 聚类 | `/api/template/cluster` | POST |
| 设备状态 | `/api/robot/status` | GET |
| 相机列表 | `/api/cameras` | GET |

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| template-builder.md | `docs/developer/template-builder.md` | 顶层技术文档 |
| cluster.py | `algorithm/template/cluster.py` | 聚类算法 |
| TemplateBuilder.tsx | `components/TemplateBuilder.tsx` | 组件源码 |