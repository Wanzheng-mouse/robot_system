# -*- coding: utf-8 -*-
"""
图像聚类模块 — 将采集的多视角图像按形状相似度自动分组。

支持两种工作模式：
  模式 A（直接聚类）：对原始图像直接计算极坐标形状签名并聚类。
  模式 B（SAM 预处理聚类）：先用 SAM 分割目标物体 → 背景填充黑色 →
                           裁剪到目标区域 → 再聚类。
                           消除背景干扰，适用于复杂场景。

聚类算法核心思路：
  1. 对每张图像计算质心 → 360° 极坐标形状签名（getCurve）
  2. 用 Pearson 相关系数比较两条曲线的相似度（calMaxs）
  3. 多轮迭代：粗聚类（曲线相似度）→ 精细匹配（灰度模板匹配）
  4. 自动生成类心，将相似图像归入同一组
"""

import os
import cv2
import math
import numpy as np
import shutil
import tempfile
from scipy import stats
from math import sin, cos, radians, ceil
from pathlib import Path


# ================================================================
# 第一部分：SAM 分割预处理
# 功能：对原始采集图像执行 SAM（Segment Anything Model）分割，
#       将目标物体从背景中分离出来，背景置黑，并可裁剪到目标区域。
#       预处理后的图像只包含目标物体本身，消除背景干扰。
# ================================================================

def _get_sam_generator(checkpoint: str, model_type: str = "vit_h", device: str = "cuda"):
    """
    加载 SAM 模型的自动掩码生成器。

    使用 segment-anything 库的 SamAutomaticMaskGenerator，
    对整个图像自动生成所有候选分割掩码，无需人工提示点/框。

    参数：
        checkpoint: SAM 权重文件路径（.pth 格式）
        model_type: SAM 模型类型，可选 vit_h / vit_l / vit_b
        device:    推理设备，cuda 或 cpu
    返回：
        SamAutomaticMaskGenerator 实例
    """
    try:
        import torch
        from segment_anything import SamAutomaticMaskGenerator, sam_model_registry

        # 如果指定了 CUDA 但不可用，自动回退到 CPU
        if device == "cuda" and not torch.cuda.is_available():
            device = "cpu"

        sam = sam_model_registry[model_type](checkpoint=checkpoint)
        sam.to(device=device)
        return SamAutomaticMaskGenerator(
            model=sam,
            points_per_side=32,          # 采样密度：每边32个点，共1024个采样点
            pred_iou_thresh=0.88,        # 掩码质量阈值，低于此值的掩码被丢弃
            stability_score_thresh=0.95, # 稳定性阈值，过滤不稳定掩码
            min_mask_region_area=100,    # 最小掩码面积，过滤碎片噪点
        )
    except ImportError:
        raise ImportError("SAM 预处理需要安装 segment-anything: pip install segment-anything")


def _choose_object_mask(masks: list, image_shape: tuple, select: str = "largest") -> np.ndarray | None:
    """
    从 SAM 生成的所有候选掩码中，选出最可能属于目标物体的那个。

    SAM 会对整张图生成多个掩码（桌面、背景物体、目标物体等），
    需要根据选择策略过滤并选出真正的目标掩码。

    参数：
        masks:       SAM 返回的掩码列表，每项含 segmentation/area/bbox 等字段
        image_shape: 原始图像尺寸 (H, W, C)
        select:      选择策略
                     - "largest": 选面积最大的掩码（默认，适合单目标场景）
                     - "center":  选最靠近图像中心 + 面积较大的掩码
                     - "all":     合并所有有效掩码（多目标场景）
    返回：
        二值掩码 (H, W) 的 bool 数组，或 None
    """
    if not masks:
        return None

    height, width = image_shape[:2]
    image_area = height * width

    # 第一步：过滤无效掩码
    # 排除面积<=0 或面积>图像95%的掩码（后者通常是整个桌面/背景）
    candidates = []
    for item in masks:
        mask = item["segmentation"]
        area = int(item["area"])
        if area <= 0 or area > image_area * 0.95:
            continue
        candidates.append(item)

    if not candidates:
        return None

    # 第二步：根据策略选择目标掩码

    if select == "largest":
        # 策略A：选择面积最大的掩码（最常用）
        return max(candidates, key=lambda item: int(item["area"]))["segmentation"]

    if select == "center":
        # 策略B：综合考虑"靠近图像中心"和"面积较大"
        # 评分 = 面积归一化值 - 距离归一化值 + 包含中心点加分
        center_x, center_y = width / 2.0, height / 2.0

        def center_score(item: dict) -> float:
            x, y, w, h = item["bbox"]
            box_cx = x + w / 2.0
            box_cy = y + h / 2.0
            distance = ((box_cx - center_x) ** 2 + (box_cy - center_y) ** 2) ** 0.5
            normalized_distance = distance / ((width**2 + height**2) ** 0.5)
            area_ratio = float(item["area"]) / float(image_area)
            score = area_ratio - normalized_distance
            # 如果掩码的包围盒包含了图像中心点，增加权重
            if x <= center_x <= x + w and y <= center_y <= y + h:
                score += 0.5
            return score

        return max(candidates, key=center_score)["segmentation"]

    if select == "all":
        # 策略C：合并所有候选掩码（适用于多目标/零件场景）
        merged = np.zeros((height, width), dtype=bool)
        for item in candidates:
            merged |= item["segmentation"]
        return merged

    # 默认回退：选最大
    return max(candidates, key=lambda item: int(item["area"]))["segmentation"]


def _apply_black_background(image_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """
    将目标以外的背景区域全部填充为黑色 (0, 0, 0)。

    这是分割预处理的核心步骤：创建一张全黑画布，
    只将 mask 标记为 True 的像素从原图拷贝过来，
    其余区域保持黑色。

    参数：
        image_bgr: 原始 BGR 图像
        mask:      二值掩码，True=目标像素，False=背景
    返回：
        背景为黑色的目标图像
    """
    output = np.zeros_like(image_bgr)       # 创建全黑画布
    output[mask] = image_bgr[mask]          # 只拷贝目标区域的像素
    return output


def _crop_to_mask(image_bgr: np.ndarray, mask: np.ndarray, padding: int = 10) -> np.ndarray:
    """
    将图像裁剪到掩码的包围盒范围（带外扩边距）。

    对于聚类来说，裁剪后去除了大量黑色背景区域，
    使得 getCurve() 计算的形状签名更精确地反映物体轮廓。

    参数：
        image_bgr: 背景已黑化的图像
        mask:      二值掩码
        padding:   裁剪时向外扩展的像素数（避免裁掉物体边缘）
    返回：
        裁剪后的图像
    """
    ys, xs = np.where(mask)                       # 找到所有目标像素坐标
    if len(xs) == 0 or len(ys) == 0:
        return image_bgr                           # 无目标像素，返回原图

    height, width = image_bgr.shape[:2]
    # 计算裁剪边界（带 padding，不超出图像范围）
    x1 = max(0, int(xs.min()) - padding)
    y1 = max(0, int(ys.min()) - padding)
    x2 = min(width, int(xs.max()) + padding + 1)
    y2 = min(height, int(ys.max()) + padding + 1)
    return image_bgr[y1:y2, x1:x2]


def preprocess_with_sam(
    input_dir: str,
    output_dir: str,
    checkpoint: str,
    model_type: str = "vit_h",
    device: str = "cuda",
    select: str = "largest",
    crop: bool = True,
    crop_padding: int = 10,
) -> list:
    """
    批量预处理：对文件夹内所有图像执行 SAM 分割 → 背景黑化 → 裁剪。

    处理流程（每张图像）：
      原始图像 (BGR)
        → 转换为 RGB（SAM 要求）
        → SAM 自动生成所有候选掩码
        → 按 select 策略选出目标物体掩码
        → 背景填充黑色（非目标区域全部置零）
        → 裁剪到目标包围盒（可选，去掉多余黑边）
        → 保存到输出目录

    参数：
        input_dir:    原始图像文件夹路径
        output_dir:   预处理结果输出路径
        checkpoint:   SAM 模型权重 .pth 文件路径
        model_type:   SAM 模型类型 (vit_h / vit_l / vit_b)
        device:       推理设备 (cuda / cpu)
        select:       目标选择策略 (largest / center / all)
        crop:         是否裁剪到目标区域
        crop_padding: 裁剪外扩像素数
    返回：
        所有成功处理的图像路径列表
    """
    from pathlib import Path

    input_path = Path(input_dir)
    output_path = Path(output_dir)
    output_path.mkdir(parents=True, exist_ok=True)

    # 收集所有图像文件（支持 .jpg .png .bmp）
    image_exts = {".jpg", ".jpeg", ".png", ".bmp"}
    flat_images = [
        p for p in input_path.iterdir()
        if p.is_file() and p.suffix.lower() in image_exts
    ]
    color_images = [
        p
        for color_dir in input_path.rglob("color")
        if color_dir.is_dir()
        for p in color_dir.iterdir()
        if p.is_file() and p.suffix.lower() in image_exts
    ]
    image_files = sorted(flat_images + color_images)

    if not image_files:
        raise FileNotFoundError(f"输入文件夹无图像: {input_dir}")

    # 加载 SAM 模型（仅加载一次，处理所有图像共用）
    generator = _get_sam_generator(checkpoint, model_type, device)

    preprocessed = []
    for img_path in image_files:
        # 使用 imdecode + fromfile 支持中文路径
        image_bgr = cv2.imdecode(
            np.fromfile(str(img_path), dtype=np.uint8), cv2.IMREAD_COLOR
        )
        if image_bgr is None:
            print(f"[SKIP] 无法读取: {img_path}")
            continue

        # SAM 模型输入要求 RGB 格式
        image_rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        # 生成所有候选掩码
        masks = generator.generate(image_rgb)
        # 选出目标物体掩码
        obj_mask = _choose_object_mask(masks, image_bgr.shape, select)

        if obj_mask is None:
            print(f"[SKIP] 未检测到目标: {img_path}")
            continue

        # 步骤1：将非目标区域（背景）全部填充为黑色
        result = _apply_black_background(image_bgr, obj_mask)
        # 步骤2：裁剪到目标物体的包围盒区域（可选）
        if crop:
            result = _crop_to_mask(result, obj_mask, crop_padding)

        out_path = output_path / img_path.name
        # 使用 imencode + tofile 支持中文路径保存
        cv2.imencode(out_path.suffix, result)[1].tofile(str(out_path))
        preprocessed.append(str(out_path))
        print(f"[OK] {img_path.name} -> {out_path.name}")

    print(f"\n预处理完成: {len(preprocessed)}/{len(image_files)} 张")
    return preprocessed


# ================================================================
# 第二部分：形状签名与相似度计算
# 核心思想：将二维图像轮廓转化为一维极坐标曲线，
#          通过比较曲线的相似度来判断两个物体形状是否相同。
# ================================================================

def calculate_centroid(image):
    """
    计算图像的灰度质心坐标。

    质心 = Σ(像素坐标 × 灰度值) / Σ(灰度值)
    对于黑色背景 + 目标物体的图像，质心即目标物体的几何中心。
    如果整张图都是黑色（无目标），返回图像几何中心。
    """
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    y_indices = np.arange(h)
    x_indices = np.arange(w)
    X, Y = np.meshgrid(x_indices, y_indices)
    total_mass = np.sum(gray)
    if total_mass == 0:
        return w / 2, h / 2
    return np.sum(X * gray) / total_mass, np.sum(Y * gray) / total_mass


def getCurve(image):
    """
    计算图像的极坐标形状签名（360 个值的一维曲线）。

    算法：
      1. 计算图像质心作为极点
      2. 对 0°~359° 每个方向，从质心向外逐像素搜索
      3. 找到该方向上灰度值 > 0 的最远像素距离
      4. 360 个距离值组成形状签名曲线

    对于纯色物体在黑色背景上的图像：
      - 曲线的每个值代表该方向上物体边缘到质心的距离
      - 不同姿态下同一物体的曲线形状相似，可通过旋转匹配

    这种方法的优势：
      - 旋转不变性：旋转物体对应曲线平移，用 Pearson 相关可快速匹配
      - 对光照变化不敏感（只关心"有没有像素"，不关心像素值大小）
      - 计算速度快，适合大量图像的初步筛选
    """
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h_img, w_img = gray.shape

    obj_center = calculate_centroid(image)
    xc, yc = obj_center

    pList = []
    # 最大搜索半径 = 图像对角线的一半，确保覆盖整张图
    r_max = int(np.sqrt(w_img**2 + h_img**2) / 2)

    for theta in range(0, 360):
        pSum = 0
        rad = radians(theta)

        for r in range(1, r_max):
            # 当前扫描点的浮点坐标
            y = yc - r * sin(rad)
            x = xc + r * cos(rad)

            # 越过图像边界则停止该方向搜索
            if x < 0 or y < 0 or x >= w_img or y >= h_img:
                continue

            # 双线性插值获取精确的灰度值
            y1 = int(y)
            y2 = ceil(y)
            x1 = int(x)
            x2 = ceil(x)

            # 边界裁剪防止越界
            y1 = max(0, min(y1, h_img - 1))
            y2 = max(0, min(y2, h_img - 1))
            x1 = max(0, min(x1, w_img - 1))
            x2 = max(0, min(x2, w_img - 1))

            p11 = gray[y1, x1]
            p12 = gray[y2, x1]
            p21 = gray[y1, x2]
            p22 = gray[y2, x2]

            # 双线性插值公式
            if x1 == x2 and y1 != y2:
                pxy = (y2 - y) * p11 + (y - y1) * p12
            elif x1 != x2 and y1 == y2:
                pxy = (x2 - x) * p11 + (x - x1) * p21
            elif x1 != x2 and y1 != y2:
                pxy1 = (x2 - x) * p11 + (x - x1) * p21
                pxy2 = (x2 - x) * p12 + (x - x1) * p22
                pxy = (y2 - y) * pxy1 + (y - y1) * pxy2
            else:
                pxy = p11

            # 只记录非零像素（黑色背景=0 被自动忽略）
            # 取该方向上最远的非零像素距离
            if pxy > 0:
                if pSum < r:
                    pSum = r

        pList.append(pSum)
    return pList


def calMaxs(curve1, curve2):
    """
    计算两条形状签名曲线的最佳匹配相似度和旋转角度。

    方法：
      - 将 curve2 复制拼接为双倍长度（360→720）
      - 用 Pearson 相关系数在 360 个平移位置上逐一比较
      - 找到最大相关系数和对应的平移量（即旋转角度）

    Pearson 相关系数取值 [-1, 1]，值越接近 1 表示两条曲线形状越相似。
    平移 1 个位置 = 旋转 1°。

    返回：
        (最大相关系数, 最佳旋转角度)
    """
    c2_double = curve2 + curve2          # 拼接双倍长度实现循环匹配
    max_val, best_angle = -1, 0
    for i in range(360):
        s = stats.pearsonr(curve1, c2_double[i:i + 360])[0]
        if s > max_val:
            max_val, best_angle = s, i
    return max_val, best_angle


def expand_image_to_circle(image):
    """
    将图像扩展为正方形画布（边长 = 原图对角线），居中放置。

    目的：旋转操作不会裁掉图像的四个角。
    """
    h, w = image.shape[:2]
    radius = int(math.ceil(np.sqrt(h**2 + w**2) / 2))
    new_dim = 2 * radius
    new_img = np.zeros((new_dim, new_dim, 3), dtype=image.dtype)
    new_img[radius - h // 2:radius + h // 2, radius - w // 2:radius - w // 2 + w] = image
    return new_img, (radius, radius)


def square_300(image):
    """
    将图像裁剪/缩放为 300×300 的正方形，居中保留目标物体。

    步骤：
      1. 二值化（阈值20）分离前景/背景
      2. 找最大轮廓的包围盒
      3. 按包围盒裁剪，保持正方形比例居中放置
      4. 缩放到 300×300

    目的：归一化图像尺寸，使模板匹配结果可比。
    """
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    _, thresh = cv2.threshold(gray, 20, 255, cv2.THRESH_BINARY)
    contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return np.zeros((300, 300, 3), dtype=np.uint8)
    x, y, w, h = cv2.boundingRect(max(contours, key=cv2.contourArea))
    side = max(w, h)
    cx, cy = x + w // 2, y + h // 2
    x1, y1 = max(0, cx - side // 2), max(0, cy - side // 2)
    x2, y2 = min(image.shape[1], cx + side // 2), min(image.shape[0], cy + side // 2)
    crop = image[y1:y2, x1:x2]
    out = np.zeros((300, 300, 3), dtype=np.uint8)
    out[(300 - crop.shape[0]) // 2:(300 - crop.shape[0]) // 2 + crop.shape[0],
        (300 - crop.shape[1]) // 2:(300 - crop.shape[1]) // 2 + crop.shape[1]] = crop
    return out


def similarity_image(center_img, test_img, angle):
    """
    精细灰度相似度计算（用于曲线相似度不足以区分时的二次验证）。

    步骤：
      1. 将 test_img 按给定角度旋转
      2. 两张图像都归一化到 300×300
      3. 对齐质心
      4. 用 OpenCV 的归一化互相关模板匹配 (TM_CCORR_NORMED)
      5. 返回最大匹配得分

    这个方法比曲线匹配更精确（逐像素比较），但计算量更大，
    因此在聚类流程中作为精筛步骤使用。
    """
    c1 = calculate_centroid(center_img)
    exp_img, center = expand_image_to_circle(test_img)
    M = cv2.getRotationMatrix2D(center, angle, 1)
    rot_img = cv2.warpAffine(exp_img, M, (exp_img.shape[1], exp_img.shape[0]))
    norm_img = square_300(rot_img)
    c2 = calculate_centroid(norm_img)

    g1 = cv2.cvtColor(center_img, cv2.COLOR_BGR2GRAY)
    g2 = cv2.cvtColor(norm_img, cv2.COLOR_BGR2GRAY)
    ox, oy = int(c2[0] - c1[0]), int(c2[1] - c1[1])

    # 计算两图像的重叠区域
    s1x, s1y = max(0, -ox), max(0, -oy)
    e1x, e1y = min(g1.shape[1], g1.shape[1] - ox), min(g1.shape[0], g1.shape[0] - oy)
    s2x, s2y = max(0, ox), max(0, oy)
    e2x, e2y = min(g2.shape[1], g2.shape[1] + ox), min(g2.shape[0], g2.shape[0] + oy)

    # 模板匹配求最大相似度
    res = cv2.matchTemplate(g1[s1y:e1y, s1x:e1x], g2[s2y:e2y, s2x:e2x], cv2.TM_CCORR_NORMED)
    return cv2.minMaxLoc(res)[1]


# ================================================================
# 第三部分：聚类核心算法
# 基于形状签名的迭代式分层聚类
# ================================================================

def cluster_images(folder, t1, t2, t3, t4, output_folder=None):
    """
    对文件夹内的图像进行形状曲线聚类。

    聚类逻辑（多轮迭代）：
      第一张图 → 自动成为第一个类心 (center)
      后续每张图：
        1. 计算其形状曲线 (getCurve)
        2. 与所有已有类心比较曲线相似度 (calMaxs)
        3. 根据阈值判断：
           - 曲线相似度 < t1：差异太大 → 创建新类心
           - t1 ≤ 曲线相似度 ≤ t3：模糊区间 → 暂留待下一轮
           - 曲线相似度 > t3：做精细灰度匹配 (similarity_image)
             - 灰度相似度 > t2：归入该类心
             - 灰度相似度 < t4：创建新类心（精筛未过）
             - 中间区间：暂留待下一轮

    阈值动态调整：
      每轮 t1↑0.01, t2↓0.03, t3↓0.03, t4↑0.01
      逐渐放宽归类条件，确保最终所有图像都能归类。

    强制归类：
      第10轮起，所有剩余图像直接归入最佳匹配类心。

    参数：
        folder: 图像文件夹路径
        output_folder: 聚类结果输出目录。为空时沿用 folder，兼容旧脚本。
        t1:     粗类心阈值（曲线相似度低于此值 → 创建新类心）
        t2:     灰度归类阈值（灰度相似度高于此值 → 归入该类）
        t3:     曲线归类阈值（曲线相似度高于此值 → 进入精筛）
        t4:     精类心阈值（灰度相似度低于此值 → 创建新类心）
    """
    result_root = output_folder or folder
    # 创建输出目录结构
    #   result_root/center/  → 存放每个聚类中心的图像（类心）
    #   result_root/sim/     → 存放各聚类的成员图像（按类心名称分子目录）
    center_dir = os.path.join(result_root, "center")
    sim_dir = os.path.join(result_root, "sim")
    shutil.rmtree(center_dir, ignore_errors=True)
    shutil.rmtree(sim_dir, ignore_errors=True)
    os.makedirs(center_dir, exist_ok=True)
    os.makedirs(sim_dir, exist_ok=True)

    # 收集所有待处理图像
    image_exts = ('.jpg', '.png', '.bmp', '.jpeg')
    root_path = Path(folder)
    flat_images = [
        str(root_path / f)
        for f in os.listdir(folder)
        if f.lower().endswith(image_exts)
    ] if os.path.isdir(folder) else []
    color_images = [
        str(p)
        for color_dir in root_path.rglob("color")
        if color_dir.is_dir()
        for p in color_dir.iterdir()
        if p.is_file() and p.suffix.lower() in image_exts
    ]
    waiting = sorted(flat_images + color_images)
    if not waiting:
        raise FileNotFoundError(f"输入目录无可聚类 RGB 图像: {folder}")

    center_list = []     # 存储所有类心的文件路径
    round_idx = 1        # 当前迭代轮次

    while waiting:
        print(f"\n--- 第 {round_idx} 轮聚类 (待处理: {len(waiting)}) ---")
        new_waiting = []

        # === 动态阈值：每轮逐步放宽条件 ===
        # t1 逐渐升高 → 更容易创建新类心（上限 0.90）
        # t2 逐渐降低 → 更容易归入已有类心（下限 0.60）
        # t3 逐渐降低 → 更多图像进入精细匹配（下限 0.50）
        # t4 逐渐升高 → 更难通过精筛创建新类心（上限 0.85）
        cur_t1 = min(t1 + (round_idx - 1) * 0.01, 0.90)
        cur_t2 = max(t2 - (round_idx - 1) * 0.03, 0.60)
        cur_t3 = max(t3 - (round_idx - 1) * 0.03, 0.50)
        cur_t4 = min(t4 + (round_idx - 1) * 0.01, 0.85)

        for ip in waiting:
            img = cv2.imread(ip)
            if img is None:
                continue

            # 第一张图像 → 自动成为第一个类心
            if not center_list:
                name = os.path.splitext(os.path.basename(ip))[0]
                dst = os.path.join(center_dir, os.path.basename(ip))
                shutil.copy2(ip, dst)
                center_list.append(dst)
                os.makedirs(os.path.join(sim_dir, name), exist_ok=True)
                shutil.copy2(ip, os.path.join(sim_dir, name, os.path.basename(ip)))
                continue

            # === 步骤1：粗匹配 — 找最匹配的类心 ===
            # 计算当前图像的形状曲线，与所有类心的曲线逐一比较
            best_curve_sim, best_angle, best_cp = -1, 0, None
            i_curve = getCurve(img)
            for cp in center_list:
                c_img = cv2.imread(cp)
                sim, ang = calMaxs(getCurve(c_img), i_curve)
                if sim > best_curve_sim:
                    best_curve_sim, best_angle, best_cp = sim, ang, cp

            c_name = os.path.splitext(os.path.basename(best_cp))[0]

            # === 第10轮强制归类 ===
            # 防止死循环：第10轮起不再判断，直接归入最佳匹配类心
            if round_idx >= 10:
                shutil.copy2(ip, os.path.join(sim_dir, c_name, os.path.basename(ip)))
                print(f"[强制归类] {os.path.basename(ip)} -> {c_name}")
                continue

            # === 步骤2：根据阈值决策 ===

            if best_curve_sim < cur_t1:
                # 情况A：曲线相似度太低（与所有类心差异都大）
                # → 创建新类心
                new_c_name = os.path.splitext(os.path.basename(ip))[0]
                dst = os.path.join(center_dir, os.path.basename(ip))
                shutil.copy2(ip, dst)
                center_list.append(dst)
                os.makedirs(os.path.join(sim_dir, new_c_name), exist_ok=True)
                shutil.copy2(ip, os.path.join(sim_dir, new_c_name, os.path.basename(ip)))
                print(f"[新类心] {new_c_name}")

            elif best_curve_sim <= cur_t3:
                # 情况B：模糊区间（曲线相似度中等，不够确定）
                # → 暂留，进入下一轮用更宽松的阈值重新判断
                new_waiting.append(ip)

            else:
                # 情况C：曲线相似度高 → 进入精细灰度匹配确认
                gray_sim = similarity_image(cv2.imread(best_cp), img, best_angle)
                if gray_sim > cur_t2:
                    # 灰度匹配通过 → 确认归入该类心
                    shutil.copy2(ip, os.path.join(sim_dir, c_name, os.path.basename(ip)))
                    print(f"[归类] {os.path.basename(ip)} -> {c_name}")
                elif gray_sim < cur_t4:
                    # 灰度匹配差异大 → 虽然是同一形状但纹理不同，创建新类心
                    new_c_name = os.path.splitext(os.path.basename(ip))[0]
                    dst = os.path.join(center_dir, os.path.basename(ip))
                    shutil.copy2(ip, dst)
                    center_list.append(dst)
                    os.makedirs(os.path.join(sim_dir, new_c_name), exist_ok=True)
                    shutil.copy2(ip, os.path.join(sim_dir, new_c_name, os.path.basename(ip)))
                    print(f"[新类心-精] {new_c_name}")
                else:
                    # 灰度也在模糊区间 → 暂留待下一轮
                    new_waiting.append(ip)

        waiting = new_waiting
        if round_idx >= 15:    # 安全上限：最多15轮
            break
        round_idx += 1

    print(f"\n✅ 聚类任务圆满完成！结果目录: {result_root}")


# ================================================================
# 第四部分：完整流程入口（SAM 预处理 + 聚类）
# ================================================================

def cluster_with_sam_preprocess(
    input_folder: str,
    t1: float = 0.6,
    t2: float = 0.95,
    t3: float = 0.90,
    t4: float = 0.60,
    sam_checkpoint: str = "",
    sam_model_type: str = "vit_h",
    sam_device: str = "cuda",
    sam_select: str = "largest",
    sam_crop: bool = True,
    sam_crop_padding: int = 10,
    keep_preprocessed: bool = True,
    output_folder=None,
):
    """
    完整聚类流程（推荐入口）：原始图像 → SAM 分割预处理 → 聚类。

    与 cluster_images() 的区别：
      cluster_images() 直接对原始图像聚类，背景可能干扰形状签名。
      本函数先用 SAM 将目标物体从背景中分离（背景黑化+裁剪），
      消除背景干扰后再聚类，准确率更高。

    工作流程：
      步骤 1/2：SAM 分割预处理
        遍历输入文件夹的所有图像，
        对每张图像执行 SAM 分割 → 背景黑化 → (可选)裁剪到目标区域，
        结果保存到 {input_folder}_preprocessed 目录。

      步骤 2/2：聚类
        在预处理后的图像上执行 cluster_images()。

    参数：
        input_folder:       原始采集图像文件夹路径
        t1, t2, t3, t4:    聚类阈值（参见 cluster_images）
        sam_checkpoint:     SAM 模型权重 .pth 文件路径。为空字符串则跳过预处理，
                           直接对原始图像聚类（回退到 cluster_images）
        sam_model_type:     SAM 模型类型：vit_h（最强）/ vit_l / vit_b（最快）
        sam_device:         推理设备：cuda（GPU，推荐）/ cpu
        sam_select:         目标选择策略：
                            - "largest": 选面积最大的物体（默认，单目标场景）
                            - "center":  选靠图像中心的物体
                            - "all":     合并所有检测到的物体
        sam_crop:           是否裁剪到目标物体的包围盒（默认 True）
        sam_crop_padding:   裁剪边距像素数（默认 10）
        keep_preprocessed:  是否保留预处理结果（默认 True，存到 _preprocessed 子目录；
                            False 则使用临时目录，聚类完成后自动删除）
    """
    # 如果提供了 SAM 权重文件，先做分割预处理再聚类
    if sam_checkpoint and os.path.exists(sam_checkpoint):
        if keep_preprocessed:
            # 预处理结果保存在输入文件夹同级的 _preprocessed 目录
            preproc_dir = os.path.join(
                os.path.dirname(input_folder.rstrip("/\\")),
                os.path.basename(input_folder.rstrip("/\\")) + "_preprocessed"
            )
        else:
            # 不保留则使用系统临时目录
            preproc_dir = tempfile.mkdtemp(prefix="cluster_sam_")

        # ---- 步骤 1/2：SAM 分割预处理 ----
        print("=" * 50)
        print("  步骤 1/2: SAM 分割预处理")
        print("  原始图像 → SAM分割 → 背景黑化 → 裁剪目标")
        print("=" * 50)
        preprocess_with_sam(
            input_dir=input_folder,
            output_dir=preproc_dir,
            checkpoint=sam_checkpoint,
            model_type=sam_model_type,
            device=sam_device,
            select=sam_select,
            crop=sam_crop,
            crop_padding=sam_crop_padding,
        )

        # ---- 步骤 2/2：聚类 ----
        print(f"\n{'=' * 50}")
        print("  步骤 2/2: 聚类")
        print("  对预处理后的图像执行形状曲线聚类")
        print("=" * 50)
        cluster_images(preproc_dir, t1, t2, t3, t4, output_folder=output_folder or preproc_dir)

        if not keep_preprocessed:
            shutil.rmtree(preproc_dir, ignore_errors=True)
        else:
            print(f"\n预处理图像保留在: {preproc_dir}")
    else:
        # 未提供 SAM checkpoint → 回退到直接聚类
        print("未提供 SAM checkpoint，直接对原始图像聚类")
        cluster_images(input_folder, t1, t2, t3, t4, output_folder=output_folder or input_folder)


# ================================================================
# 命令行入口
# ================================================================

if __name__ == "__main__":
    # 原始采集图像文件夹（多视角拍摄的目标物体图像）
    IMAGE_FOLDER = r"D:/Nice_me/my_lab_project/cluster/cluster_ver_hor/1_300"
    # SAM 模型权重文件路径
    SAM_CHECKPOINT = r"E:\grade1\project\project\fairino-python-sdk-master\windows\cloude\sam_vit_h_4b8939.pth"

    # 聚类阈值配置
    # t1=0.6: 粗类心阈值（曲线相似度低于此值 → 创建新类心）
    # t2=0.95: 灰度归类阈值（灰度相似度高于此值 → 确认归入该类）
    # t3=0.90: 曲线归类阈值（曲线相似度高于此值 → 进入灰度精筛）
    # t4=0.60: 精类心阈值（灰度相似度低于此值 → 创建新类心）
    T1, T2, T3, T4 = 0.6, 0.95, 0.90, 0.60

    cluster_with_sam_preprocess(
        input_folder=IMAGE_FOLDER,
        t1=T1, t2=T2, t3=T3, t4=T4,
        sam_checkpoint=SAM_CHECKPOINT,
        sam_model_type="vit_h",
        sam_device="cuda",
        sam_select="largest",
        sam_crop=True,
        sam_crop_padding=10,
        keep_preprocessed=True,
    )
