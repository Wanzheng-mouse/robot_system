# AlgorithmTrainingPanel 组件

## 一、概述

算法训练流水线面板，提供完整的目标检测模型训练功能，包括数据上传、参数配置、训练监控、模型管理。

**文件位置**：`components/AlgorithmTrainingPanel.tsx`

**依赖 hooks**：
- useTrainingLogic

---

## 二、训练流程

```
┌─────────────────────────────────────────────────────────────────┐
│  数据上传 → 参数配置 → 开始训练 → 实时监控 → 完成训练 → 模型部署  │
└─────────────────────────────────────────────────────────────────┘
```

---

## 三、核心功能

### 3.1 数据管理

| 功能 | 说明 |
|------|------|
| 上传图片 | 支持 JPG/PNG/BMP/WebP，批量拖拽上传 |
| 上传标注 | JSON 格式标注文件 |
| 预览图片 | 缩略图预览已上传图片 |
| 清空数据 | 删除当前批次所有数据 |

### 3.2 训练参数

| 参数 | 范围 | 默认值 | 说明 |
|------|------|--------|------|
| Epoch | 1~1000 | 100 | 训练轮数 |
| Batch Size | 1~128 | 16 | 每批图片数量 |

### 3.3 实时监控

```typescript
// SSE 实时推送训练进度
const subscribeToProgress = useCallback((callback: (data: any) => void) => {
  const eventSource = new EventSource('/api/training/sse');

  eventSource.onmessage = (event) => {
    const data = JSON.parse(event.data);
    callback(data);
  };

  eventSource.onerror = () => {
    // SSE 断开时自动切换到轮询模式
  };

  return () => eventSource.close();
}, []);
```

### 3.4 模型激活

```typescript
// 激活训练好的模型，使其进入候选池
await activateModel(modelId);
```

---

## 四、状态管理

| 状态 | 类型 | 说明 |
|------|------|------|
| imageList | `string[]` | 已上传图片列表 |
| isLoadingImages | `boolean` | 加载中状态 |
| sessions | `TrainingSession[]` | 训练历史记录 |
| trainedModels | `TrainedModel[]` | 已训练模型列表 |
| epochs | `number` | Epoch 设置 |
| batchSize | `number` | Batch Size 设置 |
| isTraining | `boolean` | 是否正在训练 |
| trainingProgress | `number` | 训练进度 (0-100) |

---

## 五、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| useTrainingLogic.ts | `hooks/useTrainingLogic.ts` | 训练逻辑 Hook |
| trainingRoutes.js | `backend/routes/trainingRoutes.js` | 训练 API |
| trainingModel.js | `backend/db/trainingModel.js` | 训练数据访问层 |