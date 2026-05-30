# Skeleton 组件

## 一、概述

骨架屏组件，提供加载过程中的占位动画效果，提升用户体验。

**文件位置**：`components/Skeleton.tsx`

---

## 二、组件变体

### 2.1 Skeleton

基础骨架屏组件，带有呼吸动画。

```typescript
interface SkeletonProps {
  className?: string;
}
```

### 2.2 SessionListSkeleton

训练会话列表骨架屏，显示 3 条模拟记录。

### 2.3 ModelListSkeleton

模型列表骨架屏，显示 3 条模拟模型记录。

### 2.4 TaskListSkeleton

任务列表骨架屏，显示 3 条模拟任务卡片。

---

## 三、动画效果

```typescript
animate={{ opacity: [0.4, 1, 0.4] }}
transition={{ duration: 1.5, repeat: Infinity }}
```

| 参数 | 值 | 说明 |
|------|------|------|
| opacity | 0.4 → 1 → 0.4 | 透明度循环 |
| duration | 1.5s | 单次循环时长 |
| repeat | Infinity | 无限循环 |

---

## 四、使用场景

| 组件 | 使用位置 |
|------|----------|
| SessionListSkeleton | AlgorithmTrainingPanel |
| ModelListSkeleton | ConfigView |
| TaskListSkeleton | TaskView |

---

## 五、相关文件

| 文件 | 说明 |
|------|------|
| AlgorithmTrainingPanel.tsx | 训练会话列表加载态 |
| ConfigView.tsx | 模型列表加载态 |
| TaskView.tsx | 任务列表加载态 |