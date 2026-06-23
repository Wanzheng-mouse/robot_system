# RobotModel3D 组件

## 一、概述

Three.js 3D 机械臂可视化组件，在 TeachView 中实时渲染 6 轴机械臂模型，根据关节角度数据动态更新姿态。

**文件位置**：`components/RobotModel3D.tsx`（实际代码内嵌在 TeachView.tsx 中）

---

## 二、Props 接口

（内嵌组件，无独立 Props）

---

## 三、3D 模型结构

### 3.1 部件清单

| 部件 | 几何形状 | 材质 | 说明 |
|------|----------|------|------|
| 基座 (Base) | CylinderGeometry | 银白色金属 | 固定不动 |
| J1 旋转层 | CylinderGeometry | 浅灰色金属 | 绕 Y 轴旋转 |
| J2 肩部 | CylinderGeometry | 浅紫色发光 | 绕 X 轴旋转 |
| J3 肘部 | CylinderGeometry | 浅紫色发光 | 绕 X 轴旋转 |
| J4 腕部旋转 | CylinderGeometry | 亮白色金属 | 绕 Y 轴旋转 |
| J5 腕部俯仰 | CylinderGeometry | 亮白色金属 | 绕 X 轴旋转 |
| J6 末端工具 | CylinderGeometry + BoxGeometry | 粉红色发光 | 夹爪 |

### 3.2 旋转轴定义

```typescript
// 关节旋转方向
const rad = (deg: number) => (deg * Math.PI) / 180;

<Group rotation={[0, rad(joints[0]), 0]}>           // J1: 绕 Y 轴
  <Group rotation={[rad(joints[1]), 0, 0]}>          // J2: 绕 X 轴
    <Group rotation={[rad(joints[2]), 0, 0]}>        // J3: 绕 X 轴
      <Group rotation={[0, rad(joints[3]), 0]}>      // J4: 绕 Y 轴
        <Group rotation={[rad(joints[4]), 0, 0]}>     // J5: 绕 X 轴
          <Group rotation={[0, rad(joints[5]), 0]}>  // J6: 绕 Y 轴
```

---

## 四、灯光系统

```typescript
<AmbientLight intensity={0.4} />
<HemisphereLight args={['#e0e7ff', '#f1f5f9', 0.6]} />
<PointLight position={[10, 15, 10]} intensity={2.0} castShadow color="#c7d2fe" />
<DirectionalLight position={[-5, 10, 5]} intensity={1.0} castShadow color="#e0e7ff" />
<SpotLight position={[0, 20, 0]} angle={0.4} penumbra={0.8} intensity={1.5} castShadow />
```

| 灯光类型 | 作用 |
|----------|------|
| AmbientLight | 环境光，整体照明 |
| HemisphereLight | 半球光，模拟天空/地面反射 |
| PointLight | 点光源，增强侧面照明 |
| DirectionalLight | 方向光，主光源 |
| SpotLight | 聚光灯，顶层聚焦 |

---

## 五、材质配置

```typescript
const baseMaterial = <MeshStandardMaterial color="#e2e8f0" metalness={0.95} roughness={0.05} />;
const bodyMaterial = <MeshStandardMaterial color="#f1f5f9" metalness={0.93} roughness={0.06} />;
const activeMaterial = <MeshStandardMaterial color="#c7d2fe" metalness={0.9} roughness={0.08} emissive="#a5b4fc" emissiveIntensity={0.35} />;
const wristMaterial = <MeshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.05} />;
const toolMaterial = <MeshStandardMaterial color="#fecdd3" metalness={0.88} roughness={0.08} emissive="#fda4af" emissiveIntensity={0.3} />;
```

| 材质类型 | 特点 | 用于 |
|----------|------|------|
| baseMaterial | 银白金属，高光泽 | 基座 |
| bodyMaterial | 浅灰金属 | J1, J3 |
| activeMaterial | 浅紫发光 | J2, J3 关节 |
| wristMaterial | 亮白金属 | J4, J5 |
| toolMaterial | 粉红发光 | J6 末端工具 |

---

## 六、相关配置

### 6.1 OrbitControls

```typescript
<OrbitControls makeDefault enableDamping dampingFactor={0.1} minDistance={5} maxDistance={25} />
```

- 鼠标拖动旋转视角
- 阻尼效果使运动更平滑
- 距离限制 5~25

### 6.2 Grid 地面

```typescript
<Grid
  infiniteGrid
  fadeDistance={40}
  sectionColor="#c7d2fe"
  cellColor="#eef2ff"
  sectionSize={5}
  cellSize={1}
/>
```

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| TeachView.tsx | `components/TeachView.tsx` | RobotModel 内嵌位置 |
| index.css | `index.css` | 主题颜色变量 |