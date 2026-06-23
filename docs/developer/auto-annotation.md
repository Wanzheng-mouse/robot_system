# 基于 SAM 3 的 YOLO 数据集自动化标注方案

## 一、 方案核心逻辑与前提假设

* **前提条件**：采集的图像$I$中仅包含目标物体，且物体主体大致位于图像几何中心。背景尽可能相对干净。
* **输入**：未标注的原始图像数据集。
* **输出**：符合 YOLO 格式的 `.txt` 标注文件（格式：`class_id x_center y_center width height`，坐标归一化）。
* **核心引擎**：SAM 3（Segment Anything Model 3）。

## 二、 详细步骤与数学推导

### 步骤 1：自动生成 SAM 3 提示词 (Prompt Generation)
由于已知目标物体位于图像中央，我们可以直接利用图像的中心点作为 SAM 3 的正向提示点（Positive Point Prompt），引导模型进行分割。

设输入图像$I$的宽度为$W$，高度为$H$。则中心点坐标$P_c$定义为：
$$P_c = \left( \frac{W}{2}, \frac{H}{2} \right)$$

### 步骤 2：利用 SAM 3 进行目标分割 (Segmentation)
将图像$I$和提示点$P_c$输入到 SAM 3 模型中。SAM 3 会输出多个层级的掩码（Mask），我们选取置信度最高（或面积最大）的掩码作为目标掩码$M$。

$M$可以表示为一个与原图尺寸相同的二值矩阵，其中1表示属于目标物体（前景），0表示属于背景：
$$M_{i,j} = \begin{cases} 1, & \text{如果像素}(i,j)\text{属于目标} \\ 0, & \text{如果像素}(i,j)\text{属于背景} \end{cases}$$
其中$i \in [0, W-1]$，$j \in [0, H-1]$。

### 步骤 3：外接轮廓提取与最小外接矩形计算 (Bounding Box Extraction)
提取掩码$M$中值为1的所有像素点的连通域轮廓。假设提取到的目标最大外轮廓点集为$C$：
$$C = \{ (x_1, y_1), (x_2, y_2), \dots, (x_N, y_N) \}$$

因为标准的 YOLO 训练需要的是**正交（平行于坐标轴）的边界框（Axis-Aligned Bounding Box, AABB）**，我们需要计算点集$C$的最小外接正交矩形。
计算该矩形的左上角坐标$(x_{\min}, y_{\min})$和右下角坐标$(x_{\max}, y_{\max})$：
$$x_{\min} = \min_{(x,y) \in C} x$$
$$x_{\max} = \max_{(x,y) \in C} x$$
$$y_{\min} = \min_{(x,y) \in C} y$$
$$y_{\max} = \max_{(x,y) \in C} y$$

*(注：如果你训练的是 YOLO-OBB 旋转框模型，则需要计算最小面积旋转矩形，即计算协方差矩阵并求解特征向量，常规目标检测则直接使用上述公式即可。)*

### 步骤 4：YOLO 标签格式转换 (Label Normalization)
YOLO 要求的标签格式是归一化后的中心点坐标和宽高。根据上一步得到的像素级边界框，进行归一化计算：

1.  **计算框的中心点绝对坐标**：
    $$X_{\text{abs}} = \frac{x_{\min} + x_{\max}}{2}$$
    $$Y_{\text{abs}} = \frac{y_{\min} + y_{\max}}{2}$$
2.  **计算框的绝对宽高**：
    $$W_{\text{abs}} = x_{\max} - x_{\min}$$
    $$H_{\text{abs}} = y_{\max} - y_{\min}$$
3.  **对图像尺寸$(W, H)$进行归一化**：
    $$x_c = \frac{X_{\text{abs}}}{W}, \quad y_c = \frac{Y_{\text{abs}}}{H}$$
    $$w = \frac{W_{\text{abs}}}{W}, \quad h = \frac{H_{\text{abs}}}{H}$$

最终，每一张图片将生成一行文本：
$$\text{Class\_ID} \quad x_c \quad y_c \quad w \quad h$$
由于数据集中只有一类目标，$\text{Class\_ID}$固定为0。

---

## 三、 工程化实现的优化建议 (防翻车指南)

虽然理论推导非常完美，但在实际代码编写和批量处理时，可能会遇到少数异常情况。为了保证你不用“手工修补”自动标注的数据，建议在流水线中加入以下异常拦截机制：

1.  **有效性校验 (Sanity Check)**：
    * **面积过滤**：如果生成的边界框面积占全图面积的比例小于 1% 或大于 95%，大概率是 SAM 3 分割失败（捕获了噪点或把整个背景当成了目标），该图片应自动被剔除或移动到“需人工复核”文件夹。
    * **长宽比过滤**：如果你知道目标物体的大致形状（例如长条形），可以设置一个合理的宽高比阈值。
2.  **多点 Prompt 增强 (Multi-point Prompt)**：
    如果目标物体中心恰好是镂空的（例如甜甜圈或杯子），单一的中心点可能会落在背景上。工程实现时，可以生成一个以中心点为圆心的小十字星点阵（例如上下左右各偏移一定像素），将这几个点全作为 SAM 3 的正向提示点，分割鲁棒性会呈指数级上升。
3.  **边缘微调 (Padding)**：
    SAM 分割出的轮廓通常是非常贴合目标的边缘的（Pixel-perfect）。但在训练 YOLO 时，稍微带一点点背景上下文（Context）有助于模型学习。可以在计算出极值坐标后，向外扩张 1% 到 2% 的像素，再进行归一化。

## 四、 代码执行流图示（伪逻辑）

```text
1. 遍历 dataset_dir 中的所有图像
2. 对于每一张 image:
    3. 获取 image 的 W, H
    4. 设定 SAM3 Prompt: points=[[W/2, H/2]], labels=[1]
    5. Mask = SAM3_Predictor(image, Prompt)
    6. 如果 Mask 为空 -> 记录 Error 并跳过
    7. Contours = OpenCV.findContours(Mask)
    8. x_min, y_min, w_box, h_box = OpenCV.boundingRect(Contours)
    9. 应用 YOLO 归一化公式生成 (xc, yc, w, h)
    10. 写入 dataset_labels/image_name.txt: "0 xc yc w h"
11. 标注完成，进入 YOLO 训练阶段

---

## 五、相关文档

| 文档 | 路径 | 说明 |
|------|------|------|
| 目标分割算法 | `docs/developer/segmentation-algorithm.md` | SAM/GrabCut 分割算法说明 |
| 模板库模块 | `docs/developer/template-builder.md` | TemplateBuilder 技术文档 |