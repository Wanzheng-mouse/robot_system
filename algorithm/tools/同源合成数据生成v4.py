"""
同源合成数据生成器（v4）
基于 SAM 透明 PNG 素材贴图

流程：
  1. 从 assets_sam_obb/ 读取所有 SAM 抠出的透明 PNG 素材
  2. 从 output_*_OBB/ 读取标注好的图像作为画布
  3. 随机选 K 个素材贴到画布上，完全无重叠
  4. 生成精确标签
"""

import os
import cv2
import numpy as np
from pathlib import Path
import shutil
import random

# ============ 配置参数 =============
ASSETS_DIR = r"E:/robot/robot/image_data/assets_sam_obb"   # SAM 透明 PNG 素材目录
CANVAS_DIR = r"E:/robot/robot/image_data"                # 包含 output_*_OBB 的目录
OUTPUT_DIR = r"E:/robot/robot/image_data/output_synth_v4"
CLASS_ID = 1
USE_OBB = True

NUM_SYNTH_IMAGES = 1000
K_MIN = 1
K_MAX = 4
ROTATION_DEG = 30
SCALE_MIN = 0.5
SCALE_MAX = 1.2
ALLOW_OVERLAP = False       # 禁止重叠
MAX_ATTEMPTS = 50          # 找位置的最大尝试次数
CANVAS_W = 640              # 统一画布宽度（保持原始宽高比 640:480）
CANVAS_H = 480              # 统一画布高度（4:3 原始比例）
MARGIN = 30                # 贴图距画布边缘的最小像素

SPLIT_TRAIN = 0.80
SPLIT_VAL   = 0.10
SPLIT_TEST  = 0.10
RANDOM_SEED = 42
# ===================================


def load_assets():
    """加载所有 SAM 透明 PNG 素材"""
    assets = []
    if not os.path.exists(ASSETS_DIR):
        return assets
    for sub_dir in Path(ASSETS_DIR).iterdir():
        if not sub_dir.is_dir():
            continue
        for png_path in sub_dir.glob("*.png"):
            img = cv2.imread(str(png_path), cv2.IMREAD_UNCHANGED)
            if img is None or img.ndim != 3 or img.shape[2] != 4:
                continue
            alpha = img[:, :, 3]
            if alpha.sum() == 0:
                continue
            # 找非透明区域的真实边界（裁掉多余空白）
            coords = np.column_stack(np.where(alpha > 10))
            if len(coords) == 0:
                continue
            y_min, x_min = coords.min(axis=0)
            y_max, x_max = coords.max(axis=0)
            cropped = img[y_min:y_max+1, x_min:x_max+1]
            # 子文件夹名即为类别ID
            try:
                asset_cls = int(sub_dir.name)
            except ValueError:
                asset_cls = CLASS_ID
            assets.append({"rgba": cropped, "w": cropped.shape[1], "h": cropped.shape[0], "cls": asset_cls})
    return assets


def load_canvas_images():
    """加载所有 output_*_OBB 目录下的图像和标签，保留原始尺寸"""
    canvas_dir = [d for d in Path(CANVAS_DIR).iterdir()
                  if d.is_dir() and d.name.startswith("output") and d.name.endswith("_OBB")]
    canvases = []
    exts = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"}
    for d in canvas_dir:
        for img_path in d.rglob("*"):
            if img_path.suffix.lower() not in exts:
                continue
            if "debug" in img_path.parts:
                continue
            img = cv2.imread(str(img_path))
            if img is None:
                continue
            txt_path = img_path.with_suffix(".txt")
            labels = []
            if txt_path.exists():
                with open(txt_path, "r") as f:
                    for line in f:
                        line = line.strip()
                        if not line:
                            continue
                        labels.append(line)
            canvases.append({
                "image": img,
                "orig_w": img.shape[1],
                "orig_h": img.shape[0],
                "labels": labels
            })
    return canvases


def rescale_label_to_new_canvas(line, orig_w, orig_h, new_w, new_h):
    """
    将原标签的归一化坐标按比例转换到新画布尺寸
    原标签是相对于 orig_w/orig_h 的归一化坐标
    转成相对于 new_w/new_h 的归一化坐标
    """
    parts = [float(x) for x in line.split()]
    if len(parts) < 9:
        return None
    cls_id = int(parts[0])
    # coords 仍是相对于 orig_w/orig_h 的（因为标签文件就是用原图尺寸归一化的）
    coords = parts[1:9]
    # 转为新画布的归一化坐标：直接除以 new_w/new_h（因为 coords 已经是像素级相对值了）
    # 实际上原标签是相对于 orig_w/orig_h 的归一化坐标，所以要：
    # new_coord = orig_coord * orig_size / new_size
    new_coords = []
    for i, v in enumerate(coords):
        size = orig_w if i % 2 == 0 else orig_h
        new_size = new_w if i % 2 == 0 else new_h
        new_coords.append(v / size * new_size)
    return f"{cls_id} " + " ".join([f"{v:.6f}" for v in new_coords])


def paste_asset(canvas, rgba_asset, x, y, scale, angle):
    """
    将 RGBA 素材旋转缩放后贴到 canvas，返回4个角点坐标（float32）
    角点是基于素材自身坐标系的4个角，经旋转平移后的画布坐标
    """
    h, w = rgba_asset.shape[:2]

    # 缩放
    new_w = max(2, int(w * scale))
    new_h = max(2, int(h * scale))
    resized = cv2.resize(rgba_asset, (new_w, new_h), interpolation=cv2.INTER_AREA)

    # 素材自身4个角点
    pts = np.array([[0.0, 0.0],
                    [float(new_w), 0.0],
                    [float(new_w), float(new_h)],
                    [0.0, float(new_h)]], dtype=np.float32)

    # 旋转
    if abs(angle) > 0.5:
        M = cv2.getRotationMatrix2D((new_w / 2, new_h / 2), angle, 1.0)
        cos_a = abs(M[0, 0]); sin_a = abs(M[0, 1])
        rot_w = int(new_h * sin_a + new_w * cos_a)
        rot_h = int(new_h * cos_a + new_w * sin_a)
        M[0, 2] += (rot_w - new_w) / 2
        M[1, 2] += (rot_h - new_h) / 2
        resized = cv2.warpAffine(resized, M, (rot_w, rot_h),
                                 borderMode=cv2.BORDER_CONSTANT,
                                 borderValue=(0, 0, 0, 0))
        ones = np.ones((4, 1), dtype=np.float32)
        pts_homo = np.hstack([pts, ones])
        pts = pts_homo.dot(M.T).astype(np.float32)
        new_w, new_h = rot_w, rot_h

    # 边界检查
    if x < 0 or y < 0 or x + new_w > canvas.shape[1] or y + new_h > canvas.shape[0]:
        return None, None, None, None

    # Alpha blending
    rgb = resized[:, :, :3].astype(np.float32)
    alpha = resized[:, :, 3].astype(np.float32) / 255.0
    for c in range(3):
        canvas[y:y+new_h, x:x+new_w, c] = (
            canvas[y:y+new_h, x:x+new_w, c].astype(np.float32) * (1 - alpha) +
            rgb[:, :, c] * alpha
        ).astype(np.uint8)

    # 角点平移到画布位置
    pts[:, 0] += x
    pts[:, 1] += y

    # 估算旋转后的外接矩形（用于碰撞检测）
    rect = cv2.minAreaRect(pts)
    box = cv2.boxPoints(rect)
    bx, by = box.min(axis=0)
    bw = box[:, 0].max() - bx
    bh = box[:, 1].max() - by

    return pts, new_w, new_h, (bx, by, bw, bh)


def try_place(canvas_w, canvas_h, est_w, est_h, placed, attempts=50):
    """找不重叠的位置"""
    for _ in range(attempts):
        x = random.randint(MARGIN, max(MARGIN + 1, canvas_w - est_w - MARGIN))
        y = random.randint(MARGIN, max(MARGIN + 1, canvas_h - est_h - MARGIN))

        xi = x; yi = y
        xj = x + est_w; yj = y + est_h

        overlap = False
        for (px, py, pw, ph) in placed:
            pxi = px; pyi = py
            pxj = px + pw; pyj = py + ph
            xi2 = max(xi, pxi); yi2 = max(yi, pyi)
            xj2 = min(xj, pxj); yj2 = min(yj, pyj)
            if xi2 < xj2 and yi2 < yj2:
                overlap = True
                break

        if not overlap:
            return x, y
    return None


def compute_label(pts, canvas_w, canvas_h, cls_id):
    """生成 OBB 8点标签"""
    rect = cv2.minAreaRect(pts)
    box = cv2.boxPoints(rect)
    box[:, 0] /= canvas_w
    box[:, 1] /= canvas_h
    return f"{cls_id} " + " ".join([f"{v:.6f}" for v in box.flatten()])


def synthesize_one(canvas_img, assets, k, canvas_w, canvas_h):
    """将 K 个素材贴到 canvas_img 上，禁止重叠，返回合成图与新标签列表"""
    placed = []   # (x, y, est_w, est_h)  估算的外接矩形
    labels = []

    chosen = random.choices(assets, k=k)

    for asset in chosen:
        scale = random.uniform(SCALE_MIN, SCALE_MAX)
        angle = random.uniform(-ROTATION_DEG, ROTATION_DEG)

        placed_success = False
        for _ in range(MAX_ATTEMPTS):
            pos = try_place(canvas_w, canvas_h, asset["w"], asset["h"], placed, MAX_ATTEMPTS)
            if pos is None:
                break

            x, y = pos
            pts, new_w, new_h, bbox = paste_asset(canvas_img, asset["rgba"], x, y, scale, angle)
            if pts is None:
                continue

            # 用旋转后的实际外接矩形做碰撞检测，确保无重叠
            r_rect = cv2.minAreaRect(pts)
            r_box = cv2.boxPoints(r_rect)
            rx, ry = r_box.min(axis=0)
            rw = float(r_box[:, 0].max() - rx)
            rh = float(r_box[:, 1].max() - ry)

            overlap = False
            for (px, py, pw, ph) in placed:
                xi = max(rx, px); yi = max(ry, py)
                xj = min(rx + rw, px + pw); yj = min(ry + rh, py + ph)
                if xi < xj and yi < yj:
                    overlap = True
                    break

            if not overlap:
                placed.append((rx, ry, rw, rh))
                lbl = compute_label(pts, canvas_w, canvas_h, asset["cls"])
                labels.append(lbl)
                placed_success = True
                break

    return canvas_img, labels


def main():
    random.seed(RANDOM_SEED)
    np.random.seed(RANDOM_SEED)
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    # ---- 加载素材 ----
    print("📦 加载 SAM 透明 PNG 素材 ...")
    assets = load_assets()
    if not assets:
        print(f"⚠️  未找到素材，请先运行标注脚本生成: {ASSETS_DIR}")
        return
    print(f"   共加载 {len(assets)} 个透明 PNG 素材\n")

    # ---- 加载画布 ----
    print("🖼️  加载画布图像 ...")
    canvases = load_canvas_images()
    if not canvases:
        print(f"⚠️  未找到画布图像: {CANVAS_DIR}")
        return
    print(f"   共加载 {len(canvases)} 张画布\n")

    print(f"🚀 开始合成 {NUM_SYNTH_IMAGES} 张图像 ...\n")

    for i in range(NUM_SYNTH_IMAGES):
        if i % 200 == 0:
            print(f"   进度: {i}/{NUM_SYNTH_IMAGES}")

        canvas_obj = random.choice(canvases)
        canvas_img = canvas_obj["image"].copy()
        orig_labels = canvas_obj["labels"]
        orig_w = canvas_obj["orig_w"]
        orig_h = canvas_obj["orig_h"]

        # 缩放到统一画布尺寸
        canvas_img = cv2.resize(canvas_img, (CANVAS_W, CANVAS_H), interpolation=cv2.INTER_LINEAR)

        k = random.randint(K_MIN, K_MAX)
        k = min(k, len(assets))

        synth_img, new_labels = synthesize_one(canvas_img, assets, k, CANVAS_W, CANVAS_H)

        if not new_labels:
            continue

        # 合并：原画布标签（坐标已转为新画布尺寸）+ 新贴上去的目标标签
        final_labels = []
        for line in orig_labels:
            scaled = rescale_label_to_new_canvas(line, orig_w, orig_h, CANVAS_W, CANVAS_H)
            if scaled:
                final_labels.append(scaled)
        final_labels.extend(new_labels)

        out_name = f"synth_{i:06d}.png"
        cv2.imwrite(str(Path(OUTPUT_DIR) / out_name), synth_img)
        with open(str(Path(OUTPUT_DIR) / f"synth_{i:06d}.txt"), "w") as f:
            for lb in final_labels:
                f.write(lb + "\n")

    print(f"\n   ✅ 合成完成！\n")

    # ---- 划分 ----
    print("📊 划分数据集 ...")
    image_files = sorted([
        f for f in Path(OUTPUT_DIR).iterdir()
        if f.suffix.lower() in {".jpg", ".jpeg", ".png", ".bmp"}
    ])
    valid_pairs = [(f, f.with_suffix(".txt")) for f in image_files if f.with_suffix(".txt").exists()]
    random.shuffle(valid_pairs)

    n = len(valid_pairs)
    t_end = int(n * SPLIT_TRAIN)
    v_end = t_end + int(n * SPLIT_VAL)
    splits = {
        "train": valid_pairs[:t_end],
        "val":   valid_pairs[t_end:v_end],
        "test":  valid_pairs[v_end:],
    }

    print(f"   训练集: {len(splits['train'])}  验证集: {len(splits['val'])}  测试集: {len(splits['test'])}\n")

    for sp_name, pairs in splits.items():
        img_dir = Path(OUTPUT_DIR) / "images" / sp_name
        lbl_dir = Path(OUTPUT_DIR) / "labels" / sp_name
        os.makedirs(img_dir, exist_ok=True)
        os.makedirs(lbl_dir, exist_ok=True)
        for img_p, lbl_p in pairs:
            if img_p.exists():
                shutil.copy(str(img_p), str(img_dir / img_p.name))
            if lbl_p.exists():
                shutil.copy(str(lbl_p), str(lbl_dir / lbl_p.name))

    # ---- 自动收集所有类别 ----
    all_class_ids = set()
    for d in Path(CANVAS_DIR).iterdir():
        if not (d.is_dir() and d.name.startswith("output") and d.name.endswith("_OBB")):
            continue
        for txt_path in d.rglob("*.txt"):
            with open(txt_path, "r") as f:
                for line in f:
                    parts = line.strip().split()
                    if parts:
                        all_class_ids.add(int(parts[0]))
    if not all_class_ids:
        all_class_ids.add(CLASS_ID)
    sorted_classes = sorted(all_class_ids)
    class_names = {cid: f"class_{cid}" for cid in sorted_classes}

    yaml_path = Path(OUTPUT_DIR) / "dataset.yaml"
    fmt_name = "OBB" if USE_OBB else "HBB"
    names_list = ", ".join([f"'{cid}'" for cid in sorted_classes])
    yaml_text = f"""# YOLO {fmt_name} Dataset (auto-generated)
path: {OUTPUT_DIR}
train: images/train
val: images/val
test: images/test

nc: {len(sorted_classes)}
names: [{names_list}]
"""
    with open(yaml_path, "w") as f:
        f.write(yaml_text)

    print(f"""━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  🎉 完成！
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  📁 合成数据集: {OUTPUT_DIR}
  🎯 YAML:       {yaml_path}
  📊 训练: {len(splits['train'])}  验证: {len(splits['val'])}  测试: {len(splits['test'])}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
""")


if __name__ == "__main__":
    main()
