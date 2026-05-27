"""
基于 SAM 3 的 YOLO 数据集自动化标注 (完全版)
特性：中心点自动提示 + IQR动态异常过滤 + 图像/标签严格成对输出
输入：未标注的原始图像数据集
输出：完美配对的图像文件与符合YOLO格式的.txt标注文件
"""

import os
import cv2
import numpy as np
from PIL import Image
from pathlib import Path
import torch
import shutil

# ============ 1. 全局配置参数 ============
INPUT_DIR = r"E:/robot/robot/image_data/color_4"          # 输入：原始图像文件夹
OUTPUT_DIR = r"E:/robot/robot/image_data/output_4_OBB"        # 输出：最终交付给 YOLO 训练的文件夹
SAM3_CHECKPOINT = r"E://robot//robot//weight//SAM//sam3.pt"    # SAM 3 模型权重路径
CLASS_ID = 3                                            # 默认类别ID（子文件夹名会覆盖此值）

# ============ 2. 标注框过滤参数 ============
# (1) 绝对面积阈值：过滤常识上的致命错误（相对于全图比例）
MIN_ABSOLUTE_AREA = 0.01 # 最小框：不能小于全图的 0.5% (防止只抠到一个噪点)
MAX_ABSOLUTE_AREA = 0.90   # 最大框：不能大于全图的 90%  (防止把整个背景当目标)

# (2) 动态统计学系数：基于箱型图(IQR)法则，自动寻找"正常大小"的区间
IQR_MULTIPLIER = 1.5       # 标准放宽系数，如果你物体远近变化极大，可调整为 2.0

# (3) 输出格式：HBB（水平包围框） 或 OBB（旋转包围框）
USE_OBB = True           # True = 输出 OBB 格式，False = 输出 HBB 格式

ASSETS_DIR = r"E:/robot/robot/image_data/assets_sam_obb"  # 中间产物：SAM抠出的透明PNG素材（可选）


# ============ 步骤1：加载 SAM 3 模型 ============
def load_sam_model():
    from sam3.model_builder import build_sam3_image_model
    from sam3.model.sam3_image_processor import Sam3Processor

    device = "cuda" if torch.cuda.is_available() else "cpu"

    print("Loading SAM 3 model ...")
    sam3_model = build_sam3_image_model(
        checkpoint_path=SAM3_CHECKPOINT,
        device=device,
        enable_inst_interactivity=True
    )
    sam3_processor = Sam3Processor(sam3_model, device=device)
    print(f"SAM 3 loaded successfully. Device: {device}\n")

    return sam3_model, sam3_processor, device


# ============ 步骤2：SAM 3 分割（中心点提示） ============
def segment_with_center_point(sam3_model, sam3_processor, image):
    H, W = image.shape[:2]

    # 取图像正中心作为提示点
    center_x, center_y = W // 2, H // 2
    input_point = np.array([[center_x, center_y]])
    input_label = np.array([1])  # 1 = 前景正向提示

    pil_image = Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
    inference_state = sam3_processor.set_image(pil_image)

    # 模型推理
    masks, scores, logits = sam3_model.predict_inst(
        inference_state,
        point_coords=input_point,
        point_labels=input_label,
        multimask_output=True,
    )

    if len(masks) == 0:
        raise ValueError(f"在中心点 ({center_x}, {center_y}) 未检测到有效目标")

    # 处理张量与提取最优掩码
    if isinstance(masks, torch.Tensor):
        masks = masks.cpu().numpy()
    if isinstance(scores, torch.Tensor):
        scores = scores.cpu().numpy()

    scores_flat = scores.flatten()
    best_idx = int(np.argmax(scores_flat))
    
    if masks.ndim == 4:     # (batch, masks, H, W)
        mask = masks[0, min(best_idx, masks.shape[1] - 1)]
    elif masks.ndim == 3:   # (masks, H, W)
        mask = masks[min(best_idx, masks.shape[0] - 1)]
    else:
        mask = masks

    mask_bool = mask > 0.5

    # 尺寸对齐
    if mask_bool.shape != (H, W):
        mask_bool = cv2.resize(
            mask_bool.astype(np.uint8),
            (W, H),
            interpolation=cv2.INTER_NEAREST
        ).astype(bool)

    return mask_bool.astype(np.uint8)


# ============ 步骤3：边界框计算 ============
def mask_to_bbox(mask):
    coords = np.column_stack(np.where(mask > 0))
    if len(coords) == 0:
        raise ValueError("掩码为空")
    y_min, x_min = coords.min(axis=0)
    y_max, x_max = coords.max(axis=0)
    return int(x_min), int(y_min), int(x_max), int(y_max)


# ============ 步骤4：YOLO 格式转换 ============
def bbox_to_yolo(x_min, y_min, x_max, y_max, img_w, img_h, cls_id):
    x_center = (x_min + x_max) / 2.0
    y_center = (y_min + y_max) / 2.0
    width = x_max - x_min
    height = y_max - y_min
    return cls_id, x_center / img_w, y_center / img_h, width / img_w, height / img_h


# ============ 步骤4.5：OBB 旋转框计算 (YOLO 官方标准 8 点格式) ============
def mask_to_obb(mask, img_w, img_h):
    """
    从掩码计算最小面积旋转包围框 (OBB)。
    Ultralytics YOLO OBB 官方标准格式: class_id x1 y1 x2 y2 x3 y3 x4 y4
    即 4 个角点的归一化坐标，共 8 个数值。
    """
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if len(contours) == 0:
        raise ValueError("掩码为空，无法计算 OBB")

    all_points = np.vstack(contours)
    rect = cv2.minAreaRect(all_points)

    # 获取旋转矩形的 4 个顶点坐标，形状为 (4, 2)
    box = cv2.boxPoints(rect)

    # 归一化到 [0, 1] 之间
    box[:, 0] /= img_w  # 归一化所有 x
    box[:, 1] /= img_h  # 归一化所有 y

    # 展平为一维数组 [x1, y1, x2, y2, x3, y3, x4, y4]
    return box.flatten().tolist()


# ============ 步骤5：单个子文件夹的两遍数据处理 ============
def process_single_folder(sub_dir, output_base, sam3_model, sam3_processor, prefix=""):
    """对一个子文件夹独立执行两遍处理流水线，自动深入一层查找图像"""
    image_extensions = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"}

    # 递归查找实际图像文件（深入一层）
    def find_images(directory):
        files = [f for f in Path(directory).iterdir() if f.suffix.lower() in image_extensions]
        if files:
            return files, Path(directory).name
        subdirs = [d for d in Path(directory).iterdir() if d.is_dir() and not d.name.startswith(".")]
        for sd in subdirs:
            result, name = find_images(sd)
            if result:
                return result, name
        return [], None

    image_files, actual_folder_name = find_images(sub_dir)

    if len(image_files) == 0:
        return 0, 0

    display_prefix = f"[{prefix}] " if prefix else ""
    folder_name = actual_folder_name or Path(sub_dir).name
    # 子文件夹名即为类别ID，若不是纯数字则使用默认 CLASS_ID
    try:
        asset_cls = int(Path(sub_dir).name)
    except ValueError:
        asset_cls = CLASS_ID

    print(f"\n  📂 {folder_name}  ({len(image_files)} 张图像)  → 类别 {asset_cls}")

    all_data = []

    # --- 第一遍：分割与特征收集 ---
    for idx, img_path in enumerate(image_files):
        try:
            image = cv2.imread(str(img_path))
            if image is None: continue

            mask = segment_with_center_point(sam3_model, sam3_processor, image)
            x_min, y_min, x_max, y_max = mask_to_bbox(mask)
            img_h, img_w = image.shape[:2]

            norm_w = (x_max - x_min) / img_w
            norm_h = (y_max - y_min) / img_h
            norm_area = norm_w * norm_h

            all_data.append({
                "img_path": img_path, "image": image, "mask": mask,
                "x_min": x_min, "y_min": y_min, "x_max": x_max, "y_max": y_max,
                "img_w": img_w, "img_h": img_h, "norm_area": norm_area
            })
            print(f"    ✅ {display_prefix}[{idx + 1}/{len(image_files)}] {img_path.name}  [面积={norm_area:.4f}]")
        except Exception as e:
            print(f"    ❌ {display_prefix}[{idx + 1}/{len(image_files)}] {img_path.name}  分割失败: {e}")

    if len(all_data) == 0:
        print(f"    ⚠️  {display_prefix}未提取到有效数据")
        return 0, 0

    # --- 统计过滤区间计算（当前子文件夹独立） ---
    valid_data_pass1 = [d for d in all_data if MIN_ABSOLUTE_AREA <= d["norm_area"] <= MAX_ABSOLUTE_AREA]

    if len(valid_data_pass1) == 0:
        print(f"    ⚠️  {display_prefix}所有图像未通过绝对面积过滤")
        return 0, len(all_data)

    norm_areas = np.array([d["norm_area"] for d in valid_data_pass1])
    Q1 = np.percentile(norm_areas, 25)
    Q3 = np.percentile(norm_areas, 75)
    IQR = Q3 - Q1

    area_lower = max(MIN_ABSOLUTE_AREA, Q1 - IQR_MULTIPLIER * IQR)
    area_upper = min(MAX_ABSOLUTE_AREA, Q3 + IQR_MULTIPLIER * IQR)

    print(f"    📊 面积中位数: {np.median(norm_areas):.4f}  |  安全区间: [{area_lower:.4f}, {area_upper:.4f}]")

    # --- 第二遍：筛选与输出 ---
    sub_output_dir = Path(output_base) / folder_name
    sub_debug_dir = sub_output_dir / "debug"
    sub_output_dir.mkdir(parents=True, exist_ok=True)
    sub_debug_dir.mkdir(parents=True, exist_ok=True)

    success_count = 0
    outlier_count = 0

    for item in all_data:
        norm_area = item["norm_area"]
        img_path = item["img_path"]

        if norm_area < area_lower or norm_area > area_upper:
            outlier_count += 1
            reason = "过小(噪点)" if norm_area < area_lower else "过大(背景)"
            print(f"    🚫 {display_prefix}{img_path.name}  [{reason} 面积={norm_area:.4f}]")
            continue

        output_txt_path = sub_output_dir / f"{img_path.stem}.txt"

        if USE_OBB:
            obb_points = mask_to_obb(item["mask"], item["img_w"], item["img_h"])
            obb_str = " ".join([f"{val:.6f}" for val in obb_points])
            with open(output_txt_path, "w") as f:
                f.write(f"{asset_cls} {obb_str}\n")
        else:
            yolo_label = bbox_to_yolo(item["x_min"], item["y_min"], item["x_max"], item["y_max"], item["img_w"], item["img_h"], asset_cls)
            with open(output_txt_path, "w") as f:
                f.write(f"{yolo_label[0]} {yolo_label[1]:.6f} {yolo_label[2]:.6f} {yolo_label[3]:.6f} {yolo_label[4]:.6f}\n")

        output_img_path = sub_output_dir / img_path.name
        shutil.copy(str(img_path), str(output_img_path))

        debug_image = item["image"].copy()
        if USE_OBB:
            y_coords, x_coords = np.where(item["mask"] > 0)
            coords = np.column_stack((x_coords, y_coords))
            obb_rect = cv2.minAreaRect(coords)
            box = cv2.boxPoints(obb_rect)
            box = np.int32(box)
            cv2.drawContours(debug_image, [box], 0, (0, 255, 0), 2)
        else:
            cv2.rectangle(debug_image, (item["x_min"], item["y_min"]), (item["x_max"], item["y_max"]), (0, 255, 0), 2)
        cv2.circle(debug_image, (item["img_w"] // 2, item["img_h"] // 2), 5, (0, 0, 255), -1)
        cv2.imwrite(str(sub_debug_dir / img_path.name), debug_image)

        success_count += 1

        # 同时将 SAM 分割掩码抠出的透明 PNG 保存为素材，按类别ID分目录
        asset_cls = CLASS_ID
        try:
            asset_cls = int(Path(sub_dir).name)
        except ValueError:
            pass
        asset_dir = Path(ASSETS_DIR) / str(asset_cls)
        asset_dir.mkdir(parents=True, exist_ok=True)
        mask_u8 = (item["mask"] * 255).astype(np.uint8)
        b, g, r = cv2.split(item["image"])
        rgba = cv2.merge([b, g, r, mask_u8])
        cv2.imwrite(str(asset_dir / f"{img_path.stem}.png"), rgba)

    return success_count, outlier_count


# ============ 步骤5.5：多文件夹批量处理入口 ============
def process_dataset(image_dir, output_dir, sam3_model, sam3_processor):
    os.makedirs(output_dir, exist_ok=True)

    # 获取所有子文件夹（排除隐藏文件夹）
    sub_dirs = [d for d in Path(image_dir).iterdir() if d.is_dir() and not d.name.startswith(".")]

    print(f"\n🔍 共发现 {len(sub_dirs)} 个子文件夹，将逐一独立处理\n")
    for d in sorted(sub_dirs):
        all_files = list(d.iterdir())
        img_files = [f for f in all_files if f.suffix.lower() in {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"}]
        print(f"   📂 {d.name}  ({len(img_files)} 张图像)")
        if len(img_files) == 0 and len(all_files) > 0:
            print(f"      ⚠️  该目录下有 {len(all_files)} 个文件/文件夹，但都不是图像，示例: {[f.name for f in all_files[:5]]}")

    if len(sub_dirs) == 0:
        # 没有子文件夹，直接当作单文件夹处理
        total_success, total_outlier = process_single_folder(image_dir, output_dir, sam3_model, sam3_processor)
    else:
        total_success = 0
        total_outlier = 0

        for idx, sub_dir in enumerate(sorted(sub_dirs)):
            s, o = process_single_folder(sub_dir, output_dir, sam3_model, sam3_processor, prefix=f"{idx + 1}/{len(sub_dirs)}")
            total_success += s
            total_outlier += o

    fmt_name = "OBB" if USE_OBB else "HBB"
    print(f"\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    print(f"  🎉 全部完成！  标注格式: {fmt_name}")
    print(f"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
    print(f"  ✅ 有效图像: {total_success} 张")
    print(f"  🚫 异常剔除: {total_outlier} 张")
    print(f"  📁 输出路径: {output_dir}")
    print(f"━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n")



# ============ 程序入口 ============
if __name__ == "__main__":
    sam3_model, sam3_processor, device = load_sam_model()
    process_dataset(INPUT_DIR, OUTPUT_DIR, sam3_model, sam3_processor)