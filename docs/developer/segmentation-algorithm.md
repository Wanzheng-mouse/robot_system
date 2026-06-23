# 目标分割算法文档

## 一、概述

目标分割算法用于在视觉引导系统中，根据目标检测框（bbox）对目标物体进行精确分割，提取出目标区域的mask，为后续机械臂抓取提供精确的形状信息。

---

## 二、系统架构

```
┌─────────────────────────────────────────────────────────────┐
│                        前端 (React)                          │
│  MonitorView → 选择分割方法(SAM/GrabCut) → 发送分割请求       │
└─────────────────────────────────────────────────────────────┘
                            ↓ HTTP POST /api/detection/segment
┌─────────────────────────────────────────────────────────────┐
│                     后端 (Node.js)                          │
│  detectionRoutes.js → 路由处理 → 调用Python脚本               │
└─────────────────────────────────────────────────────────────┘
                            ↓ spawn python
┌─────────────────────────────────────────────────────────────┐
│                    Python 算法层                            │
│  TargetSegment.py → SAM/GrabCut 分割 → 返回结果              │
└─────────────────────────────────────────────────────────────┘
```

---

## 三、分割方法

### 3.1 SAM (Segment Anything Model)

#### 版本信息
- **模型版本**: SAM 3.x (sam3.pt)
- **模型路径**: `algorithm/weights/SAM/sam3.pt`
- **基础模型**: Meta Segment Anything Model
- **加载方式**: `from ultralytics import SAM`

#### 算法原理

SAM 是一个基于 Transformer 的图像分割模型，能够根据输入的提示（如 bbox）生成精确的分割掩码。

#### 分割流程（伪代码）

```
function SAM_Segment(image, bbox):
    # 1. 加载SAM模型
    model = SAM(weight_path)

    # 2. 准备边界框输入
    box = [x1, y1, x2, y2]  # 标准化bbox格式

    # 3. 模型推理
    results = model.predict(image_path, bboxes=[box])

    # 4. 提取mask
    mask = results[0].masks.data[0]  # 获取第一个mask
    mask = (mask > 0.5).astype("uint8")  # 二值化

    # 5. 尺度归一化
    if mask.shape != original_image.shape:
        mask = cv2.resize(mask, (w, h))

    return mask
```

#### 适用场景
- 复杂形状目标的精确分割
- 精度要求高的抓取任务
- 有足够计算资源的场景

---

### 3.2 GrabCut

#### 版本信息
- **算法来源**: OpenCV
- **函数**: `cv2.grabCut()`
- **依赖库**: opencv-python

#### 算法原理

GrabCut 是一种基于图的分割算法，使用 Gibbs 能量函数进行前景/背景建模，通过迭代优化完成分割。

#### 分割流程（伪代码）

```
function GrabCut_Segment(image, bbox):
    # 1. 初始化mask
    mask = np.zeros(image.shape[:2], uint8)
    bgdModel = np.zeros((1, 65), float64)  # 背景模型
    fgdModel = np.zeros((1, 65), float64)  # 前景模型

    # 2. 定义矩形区域
    rect = (x1, y1, x2-x1, y2-y1)

    # 3. GrabCut迭代分割
    cv2.grabCut(image, mask, rect, bgdModel, fgdModel, 5, GC_INIT_WITH_RECT)

    # 4. 提取前景mask
    mask = np.where((mask == 2) | (mask == 0), 0, 1).astype("uint8")

    return mask
```

#### 适用场景
- 简单形状目标的快速分割
- 计算资源有限的场景
- 实时性要求高的场景

---

## 四、输入输出规范

### 4.1 输入格式

| 字段 | 类型 | 必填 | 描述 |
|------|------|------|------|
| box | Array | 是 | 边界框坐标，支持两种格式 |

#### Box 格式

**格式1 - 标准bbox**:
```
[x1, y1, x2, y2]
示例: [100, 100, 300, 400]
```

**格式2 - 多边形polygon**:
```
[[x1, y1], [x2, y2], [x3, y3], ...]
示例: [[100, 100], [300, 100], [300, 400], [100, 400]]
```

### 4.2 输出格式

| 字段 | 类型 | 描述 |
|------|------|------|
| success | boolean | 操作是否成功 |
| mask_area | integer | mask覆盖的像素面积 |
| visual_summary | string | Base64编码的分割结果图像 |
| method | string | 实际使用的分割方法 |
| error | string | 错误信息（失败时返回） |

---

## 五、视觉结果生成

分割完成后，算法会生成可视化结果：

1. **原图叠加**: 绿色半透明 overlay 覆盖在分割区域
2. **轮廓绘制**: 绿色轮廓线标识分割边界
3. **边界框**: 红色矩形框标识输入bbox

---

## 六、版本与配置

### 6.1 当前系统版本

| 组件 | 版本 | 说明 |
|------|------|------|
| SAM | 3.x | 模型文件 sam3.pt |
| Ultralytics | 最新稳定版 | SAM模型加载框架 |
| OpenCV | 最新稳定版 | GrabCut算法支持 |

### 6.2 模型路径配置

```
algorithm/weights/SAM/sam3.pt
```

### 6.3 默认参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| 分割方法 | SAM | 可选: SAM, GrabCut |
| SAM阈值 | 0.5 | mask二值化阈值 |
| GrabCut迭代次数 | 5 | 迭代优化次数 |

---

## 七、注意事项

### 7.1 模型加载

- SAM 模型文件较大（约 375MB），首次加载可能需要数秒
- 推荐在服务启动时预加载模型
- 注意确保模型路径正确，文件存在

### 7.2 输入校验

- bbox 坐标必须在图像范围内
- polygon 点数至少为 3 个
- 坐标顺序为 [x1, y1, x2, y2]（左上右下）
- 使用前建议对坐标进行边界裁剪

### 7.3 性能考量

- SAM 分割精度高但速度较慢（约 0.5-2秒/帧）
- GrabCut 速度快但精度较低（约 0.1-0.3秒/帧）
- 大图像分割可能超时，建议设置 5 分钟超时

### 7.4 结果处理

- 返回的 mask 是二值图像（0/1）
- 可通过 `np.sum(mask)` 计算分割面积
- visual_summary 是 JPEG 格式 Base64 编码

### 7.5 异常处理

- 图像读取失败时返回错误
- 无效 bbox 格式时返回错误
- SAM 模型加载失败时自动切换到 GrabCut

---

## 八、算法对比

| 特性 | SAM | GrabCut |
|------|-----|---------|
| 分割精度 | 高 | 中 |
| 处理速度 | 慢 | 快 |
| 模型依赖 | 需要 | 不需要 |
| 内存占用 | 大 | 小 |
| 复杂形状 | 优秀 | 一般 |
| 实时性 | 较差 | 良好 |
| 批量处理 | 支持 | 支持 |

---

## 九、相关文档

| 文档 | 路径 | 说明 |
|------|------|------|
| 自动标注方案 | `docs/developer/auto-annotation.md` | 基于 SAM 的 YOLO 数据集自动化标注 |
| 模板库模块 | `docs/developer/template-builder.md` | TemplateBuilder 技术文档 |