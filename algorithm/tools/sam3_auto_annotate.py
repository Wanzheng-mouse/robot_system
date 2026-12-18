#!/usr/bin/env python3
"""
IPRIS 简单场景自动标注流水线（基于 SAM 3）
流程：原始图像 → SAM3 分割 → 边界框提取 (HBB/OBB) → 绝对面积+IQR 动态异常过滤 → YOLO .txt 标签生成 → Mosaic 增强

用法：
  python sam3_auto_annotate.py <config.json>
"""

import json
import os
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np

os.environ.setdefault("YOLO_VERBOSE", "False")

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def atomic_write_json(path: Path, data: dict, non_fatal: bool = False):
    """Windows 安全的原子 JSON 写入：带重试退避，避免与后端轮询读锁冲突导致 [WinError 5]"""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    for attempt in range(10):
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(payload)
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.03 * (attempt + 1))
        except OSError:
            time.sleep(0.03 * (attempt + 1))
    # 重试仍被并发读锁占用时退化为直接覆盖写，并清理临时文件
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(payload)
    except OSError:
        if not non_fatal:
            raise
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def read_image_unicode(path: Path):
    """兼容中文路径读取图像"""
    raw = np.fromfile(str(path), dtype=np.uint8)
    if raw.size == 0:
        return None
    return cv2.imdecode(raw, cv2.IMREAD_COLOR)


def write_image_unicode(path: Path, image: np.ndarray, ext: str = ".jpg"):
    path.parent.mkdir(parents=True, exist_ok=True)
    ok, encoded = cv2.imencode(ext, image)
    if ok:
        encoded.tofile(str(path))
    return ok


def build_prompts(w: int, h: int, mode: str = "center"):
    cx, cy = w // 2, h // 2
    if mode == "cross5":
        dx = max(6, int(w * 0.05))
        dy = max(6, int(h * 0.05))
        pts = [
            [cx, cy],
            [max(0, cx - dx), cy],
            [min(w - 1, cx + dx), cy],
            [cx, max(0, cy - dy)],
            [cx, min(h - 1, cy + dy)],
        ]
        return pts, [1] * len(pts)
    return [[cx, cy]], [1]


def mask_to_hbb(mask: np.ndarray):
    coords = np.column_stack(np.where(mask > 0))
    if len(coords) == 0:
        raise ValueError("掩码为空")
    y_min, x_min = coords.min(axis=0)
    y_max, x_max = coords.max(axis=0)
    return int(x_min), int(y_min), int(x_max), int(y_max)


def mask_to_obb_pixels(mask: np.ndarray):
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise ValueError("掩码为空，无法计算 OBB")
    all_pts = np.vstack(contours)
    rect = cv2.minAreaRect(all_pts)
    box = cv2.boxPoints(rect).astype(np.float32)  # (4, 2)
    return box


def format_yolo_label(class_id: int, box_format: str, img_w: int, img_h: int,
                      hbb_px=None, obb_px=None) -> str:
    if box_format == "obb":
        pts = obb_px.copy().astype(np.float32)
        pts[:, 0] = np.clip(pts[:, 0] / float(img_w), 0.0, 1.0)
        pts[:, 1] = np.clip(pts[:, 1] / float(img_h), 0.0, 1.0)
        return f"{class_id} " + " ".join(f"{v:.6f}" for v in pts.flatten().tolist())
    x1, y1, x2, y2 = hbb_px
    xc = np.clip(((x1 + x2) / 2.0) / float(img_w), 0.0, 1.0)
    yc = np.clip(((y1 + y2) / 2.0) / float(img_h), 0.0, 1.0)
    bw = np.clip((x2 - x1) / float(img_w), 0.0, 1.0)
    bh = np.clip((y2 - y1) / float(img_h), 0.0, 1.0)
    return f"{class_id} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}"


def compute_iqr_bounds(areas: list, min_area: float, max_area: float, multiplier: float):
    """基于箱型图 (IQR) 法则计算动态面积安全区间"""
    in_abs = [a for a in areas if min_area <= a <= max_area]
    if not in_abs:
        return min_area, max_area, None
    arr = np.array(in_abs, dtype=np.float64)
    median = float(np.median(arr))
    if len(in_abs) < 4:
        # 样本数少于 4 时四分位统计不稳定，仅保留绝对面积阈值并输出中位数供参考
        return float(min_area), float(max_area), median
    q1 = float(np.percentile(arr, 25))
    q3 = float(np.percentile(arr, 75))
    iqr = max(q3 - q1, 1e-4)
    lower = max(min_area, q1 - multiplier * iqr)
    upper = min(max_area, q3 + multiplier * iqr)
    return float(lower), float(upper), median


def draw_debug_overlay(image: np.ndarray, box_format: str, prompts: list,
                       hbb_px=None, obb_px=None, mask=None, rejected: bool = False,
                       tag: str = "") -> np.ndarray:
    vis = image.copy()
    if mask is not None:
        tint = np.zeros_like(vis)
        tint[:, :] = (0, 60, 230) if rejected else (40, 210, 90)
        mask_bool = mask > 0
        vis[mask_bool] = cv2.addWeighted(vis[mask_bool], 0.72, tint[mask_bool], 0.28, 0)
    color = (40, 40, 240) if rejected else (40, 220, 60)
    if box_format == "obb" and obb_px is not None:
        cv2.drawContours(vis, [np.int32(np.round(obb_px))], 0, color, 2)
    elif hbb_px is not None:
        cv2.rectangle(vis, (hbb_px[0], hbb_px[1]), (hbb_px[2], hbb_px[3]), color, 2)
    for px, py in prompts:
        cv2.circle(vis, (int(px), int(py)), 4, (0, 0, 255), -1)
        cv2.circle(vis, (int(px), int(py)), 6, (255, 255, 255), 1)
    if tag:
        cv2.rectangle(vis, (6, 6), (min(vis.shape[1] - 6, 12 + len(tag) * 9), 28), (15, 23, 42), -1)
        cv2.putText(vis, tag, (10, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.48,
                    (120, 140, 255) if rejected else (120, 255, 160), 1, cv2.LINE_AA)
    return vis


def draw_multi_debug_overlay(image: np.ndarray, box_format: str,
                             passed_insts: list, rejected_insts: list,
                             tag: str = "") -> np.ndarray:
    """绘制多目标（提示词分割）叠加调试图：通过目标按类别着色，剔除目标标红"""
    vis = image.copy()
    palette = [
        (40, 220, 60),
        (255, 165, 40),
        (240, 90, 210),
        (60, 210, 240),
        (120, 140, 255),
    ]
    for inst in passed_insts:
        color = palette[int(inst.get("cls_id", 0)) % len(palette)]
        mask = inst.get("mask")
        if mask is not None:
            tint = np.zeros_like(vis)
            tint[:, :] = color
            mask_bool = mask > 0
            vis[mask_bool] = cv2.addWeighted(vis[mask_bool], 0.72, tint[mask_bool], 0.28, 0)
        if box_format == "obb" and inst.get("obb_px") is not None:
            cv2.drawContours(vis, [np.int32(np.round(inst["obb_px"]))], 0, color, 2)
        elif inst.get("hbb_px") is not None:
            x1, y1, x2, y2 = inst["hbb_px"]
            cv2.rectangle(vis, (x1, y1), (x2, y2), color, 2)
        if inst.get("hbb_px") is not None:
            x1, y1, _, _ = inst["hbb_px"]
            conf_val = inst.get("conf")
            cap = f"{inst.get('label_name', 'obj')}" + (f" {conf_val:.2f}" if conf_val is not None else "")
            cv2.putText(vis, cap, (max(4, x1), max(16, y1 - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.45, color, 1, cv2.LINE_AA)

    for inst in rejected_insts:
        color = (40, 40, 240)
        mask = inst.get("mask")
        if mask is not None:
            tint = np.zeros_like(vis)
            tint[:, :] = (0, 50, 230)
            mask_bool = mask > 0
            vis[mask_bool] = cv2.addWeighted(vis[mask_bool], 0.75, tint[mask_bool], 0.25, 0)
        if box_format == "obb" and inst.get("obb_px") is not None:
            cv2.drawContours(vis, [np.int32(np.round(inst["obb_px"]))], 0, color, 2)
        elif inst.get("hbb_px") is not None:
            x1, y1, x2, y2 = inst["hbb_px"]
            cv2.rectangle(vis, (x1, y1), (x2, y2), color, 2)

    if tag:
        cv2.rectangle(vis, (6, 6), (min(vis.shape[1] - 6, 360), 30), (20, 24, 34), -1)
        cv2.putText(vis, tag, (12, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return vis


def transform_label_for_quadrant(label_line: str, box_format: str,
                                 qx: int, qy: int, qw: int, qh: int,
                                 canvas_w: int, canvas_h: int):
    """将单张源图归一化标签变换到 Mosaic 象限 (qx, qy, qw, qh) 内的全局归一化坐标"""
    parts = label_line.strip().split()
    if box_format == "obb":
        if len(parts) < 9:
            return None, None
        cls_id = int(float(parts[0]))
        coords = [float(v) for v in parts[1:9]]
        pts = np.array(coords, dtype=np.float32).reshape(4, 2)
        pts[:, 0] = np.clip(pts[:, 0] * qw + qx, 0.0, float(canvas_w))
        pts[:, 1] = np.clip(pts[:, 1] * qh + qy, 0.0, float(canvas_h))
        # 过滤退化小框
        if (pts[:, 0].max() - pts[:, 0].min()) < 4 or (pts[:, 1].max() - pts[:, 1].min()) < 4:
            return None, None
        norm = pts.copy()
        norm[:, 0] /= float(canvas_w)
        norm[:, 1] /= float(canvas_h)
        line = f"{cls_id} " + " ".join(f"{v:.6f}" for v in norm.flatten().tolist())
        return line, pts
    else:
        if len(parts) < 5:
            return None, None
        cls_id = int(float(parts[0]))
        xc, yc, bw, bh = [float(v) for v in parts[1:5]]
        x1 = np.clip((xc - bw / 2.0) * qw + qx, 0.0, float(canvas_w))
        y1 = np.clip((yc - bh / 2.0) * qh + qy, 0.0, float(canvas_h))
        x2 = np.clip((xc + bw / 2.0) * qw + qx, 0.0, float(canvas_w))
        y2 = np.clip((yc + bh / 2.0) * qh + qy, 0.0, float(canvas_h))
        if (x2 - x1) < 4 or (y2 - y1) < 4:
            return None, None
        nxc = ((x1 + x2) / 2.0) / float(canvas_w)
        nyc = ((y1 + y2) / 2.0) / float(canvas_h)
        nbw = (x2 - x1) / float(canvas_w)
        nbh = (y2 - y1) / float(canvas_h)
        line = f"{cls_id} {nxc:.6f} {nyc:.6f} {nbw:.6f} {nbh:.6f}"
        return line, (int(x1), int(y1), int(x2), int(y2))


def crop_rgba_asset(image_bgr: np.ndarray, mask: np.ndarray):
    """步骤 6：利用 SAM3 掩码生成 RGBA 透明素材并紧致裁剪（对齐 同源合成数据生成v4.py）"""
    mask_u8 = (mask > 0).astype(np.uint8) * 255
    coords = np.column_stack(np.where(mask_u8 > 10))
    if len(coords) == 0:
        return None
    y_min, x_min = coords.min(axis=0)
    y_max, x_max = coords.max(axis=0)
    b, g, r = cv2.split(image_bgr)
    rgba = cv2.merge([b, g, r, mask_u8])
    cropped = rgba[y_min:y_max + 1, x_min:x_max + 1]
    if cropped.shape[0] < 4 or cropped.shape[1] < 4:
        return None
    return cropped


def _parse_label_to_canvas_bbox(label_line: str, box_format: str, canvas_w: int, canvas_h: int):
    """将画布原标签解析为新画布像素坐标，用于防重叠碰撞预占与调试绘制"""
    parts = label_line.strip().split()
    if box_format == "obb" and len(parts) >= 9:
        vals = [float(v) for v in parts[1:9]]
        pts = np.array([[vals[i] * canvas_w, vals[i + 1] * canvas_h] for i in range(0, 8, 2)], dtype=np.float32)
        x1, y1 = float(pts[:, 0].min()), float(pts[:, 1].min())
        x2, y2 = float(pts[:, 0].max()), float(pts[:, 1].max())
        return (x1, y1, max(1.0, x2 - x1), max(1.0, y2 - y1)), pts
    if len(parts) >= 5:
        xc, yc, bw, bh = [float(v) for v in parts[1:5]]
        x1 = (xc - bw / 2.0) * canvas_w
        y1 = (yc - bh / 2.0) * canvas_h
        w_px = bw * canvas_w
        h_px = bh * canvas_h
        return (x1, y1, max(1.0, w_px), max(1.0, h_px)), (int(x1), int(y1), int(x1 + w_px), int(y1 + h_px))
    return None, None


def _rects_overlap(a, b, max_iou: float = 0.0):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    xi = max(ax, bx)
    yi = max(ay, by)
    xj = min(ax + aw, bx + bw)
    yj = min(ay + ah, by + bh)
    if xi >= xj or yi >= yj:
        return False
    if max_iou <= 0.0:
        return True
    inter = (xj - xi) * (yj - yi)
    union = aw * ah + bw * bh - inter
    return (inter / max(1e-6, union)) > max_iou


def generate_homologous_synth_sample(
    canvases: list,
    assets: list,
    box_format: str,
    k_min: int = 1,
    k_max: int = 4,
    scale_min: float = 0.5,
    scale_max: float = 1.2,
    rotation_deg: float = 30.0,
    canvas_w: int = 640,
    canvas_h: int = 480,
    margin: int = 30,
    max_attempts: int = 50,
):
    """
    步骤 7-8：同源透明素材合成（对齐 同源合成数据生成v4.py & SAM数据增强方法.md）
    1. 随机抽取同源标注画布（保留原图所有标签并预占碰撞区，避免新素材覆盖原目标）
    2. 随机抽取 K 个 SAM3 透明 PNG 素材，执行随机缩放与旋转仿射变换
    3. 碰撞检测无重叠定位 + Alpha 通道融合贴图
    4. 同步仿射变换 4 角点并归一化，生成精确 OBB / HBB YOLO 标签
    """
    base = random.choice(canvases)
    canvas = cv2.resize(base["image"], (canvas_w, canvas_h), interpolation=cv2.INTER_LINEAR)
    vis = canvas.copy()

    orig_lines = base.get("label_lines") or ([base["label_line"]] if base.get("label_line") else [])
    labels = list(orig_lines)
    placed = []
    source_files = [base["filename"]]

    # 预占原画布目标外接框并在调试图以绿色绘制原目标
    for ln in orig_lines:
        bbox, geom = _parse_label_to_canvas_bbox(ln, box_format, canvas_w, canvas_h)
        if bbox is not None:
            placed.append(bbox)
        if geom is not None:
            if box_format == "obb":
                cv2.drawContours(vis, [np.int32(np.round(geom))], 0, (40, 220, 60), 2)
            else:
                cv2.rectangle(vis, (geom[0], geom[1]), (geom[2], geom[3]), (40, 220, 60), 2)

    k = random.randint(max(1, k_min), max(1, k_max))
    # 多类别跨类均衡采样：优先混入不同类别的透明素材，生成真实混装场景
    assets_by_cls = {}
    for a in assets:
        assets_by_cls.setdefault(int(a.get("cls_id", 0)), []).append(a)
    cls_keys = list(assets_by_cls.keys())
    if len(cls_keys) > 1:
        random.shuffle(cls_keys)
        chosen_assets = [
            random.choice(assets_by_cls[cls_keys[i % len(cls_keys)]])
            for i in range(k)
        ]
    else:
        chosen_assets = random.choices(assets, k=k)

    paste_palette = [
        (255, 190, 40),
        (240, 90, 210),
        (60, 210, 240),
        (120, 140, 255),
        (40, 220, 160),
    ]

    for asset in chosen_assets:
        rgba = asset["rgba"]
        ah, aw = rgba.shape[:2]
        scale = random.uniform(scale_min, scale_max)
        angle = random.uniform(-rotation_deg, rotation_deg)

        new_w = max(8, int(aw * scale))
        new_h = max(8, int(ah * scale))
        # 若缩放后超出画布安全区域，自动等比收敛至画布 45% 以内保证可摆放
        max_side_w = max(16, int((canvas_w - 2 * margin) * 0.55))
        max_side_h = max(16, int((canvas_h - 2 * margin) * 0.55))
        if new_w > max_side_w or new_h > max_side_h:
            shrink = min(max_side_w / float(new_w), max_side_h / float(new_h))
            new_w = max(8, int(new_w * shrink))
            new_h = max(8, int(new_h * shrink))

        resized = cv2.resize(rgba, (new_w, new_h), interpolation=cv2.INTER_AREA)
        pts = np.array([
            [0.0, 0.0],
            [float(new_w), 0.0],
            [float(new_w), float(new_h)],
            [0.0, float(new_h)],
        ], dtype=np.float32)

        if abs(angle) > 0.5:
            M = cv2.getRotationMatrix2D((new_w / 2.0, new_h / 2.0), angle, 1.0)
            cos_a = abs(M[0, 0])
            sin_a = abs(M[0, 1])
            rot_w = max(8, int(new_h * sin_a + new_w * cos_a))
            rot_h = max(8, int(new_h * cos_a + new_w * sin_a))
            M[0, 2] += (rot_w - new_w) / 2.0
            M[1, 2] += (rot_h - new_h) / 2.0
            resized = cv2.warpAffine(
                resized, M, (rot_w, rot_h),
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=(0, 0, 0, 0),
            )
            ones = np.ones((4, 1), dtype=np.float32)
            pts = np.hstack([pts, ones]).dot(M.T).astype(np.float32)
            new_w, new_h = rot_w, rot_h

        if new_w + 2 * margin >= canvas_w or new_h + 2 * margin >= canvas_h:
            continue

        # 寻找无重叠摆放位置
        chosen_xy = None
        for _ in range(max_attempts):
            px = random.randint(margin, canvas_w - new_w - margin)
            py = random.randint(margin, canvas_h - new_h - margin)
            cand_rect = (float(px), float(py), float(new_w), float(new_h))
            if not any(_rects_overlap(cand_rect, p, max_iou=0.05) for p in placed):
                chosen_xy = (px, py, cand_rect)
                break

        if chosen_xy is None:
            continue

        px, py, cand_rect = chosen_xy
        rgb = resized[:, :, :3].astype(np.float32)
        alpha = resized[:, :, 3].astype(np.float32) / 255.0
        for c in range(3):
            roi = canvas[py:py + new_h, px:px + new_w, c].astype(np.float32)
            blended = (roi * (1.0 - alpha) + rgb[:, :, c] * alpha).astype(np.uint8)
            canvas[py:py + new_h, px:px + new_w, c] = blended
            vis[py:py + new_h, px:px + new_w, c] = blended

        pts_abs = pts.copy()
        pts_abs[:, 0] += float(px)
        pts_abs[:, 1] += float(py)
        placed.append(cand_rect)
        source_files.append(asset["filename"])

        paste_color = paste_palette[int(asset.get("cls_id", 0)) % len(paste_palette)]
        if box_format == "obb":
            rect = cv2.minAreaRect(pts_abs)
            box = cv2.boxPoints(rect).astype(np.float32)
            cv2.drawContours(vis, [np.int32(np.round(box))], 0, paste_color, 2)
            norm = box.copy()
            norm[:, 0] = np.clip(norm[:, 0] / float(canvas_w), 0.0, 1.0)
            norm[:, 1] = np.clip(norm[:, 1] / float(canvas_h), 0.0, 1.0)
            labels.append(f"{asset['cls_id']} " + " ".join(f"{v:.6f}" for v in norm.flatten().tolist()))
        else:
            x1 = float(np.clip(pts_abs[:, 0].min(), 0.0, canvas_w))
            y1 = float(np.clip(pts_abs[:, 1].min(), 0.0, canvas_h))
            x2 = float(np.clip(pts_abs[:, 0].max(), 0.0, canvas_w))
            y2 = float(np.clip(pts_abs[:, 1].max(), 0.0, canvas_h))
            cv2.rectangle(vis, (int(x1), int(y1)), (int(x2), int(y2)), paste_color, 2)
            xc = ((x1 + x2) / 2.0) / float(canvas_w)
            yc = ((y1 + y2) / 2.0) / float(canvas_h)
            bw = (x2 - x1) / float(canvas_w)
            bh = (y2 - y1) / float(canvas_h)
            labels.append(f"{asset['cls_id']} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}")

    return canvas, vis, labels, source_files


def generate_mosaic_sample(samples: list, box_format: str, canvas_w: int = 640, canvas_h: int = 480):
    """4 图 Mosaic 拼接增强，同步变换 HBB / OBB 标签与调试框"""
    chosen = [random.choice(samples) for _ in range(4)]
    cx = random.randint(int(canvas_w * 0.35), int(canvas_w * 0.65))
    cy = random.randint(int(canvas_h * 0.35), int(canvas_h * 0.65))
    quads = [
        (0, 0, cx, cy),
        (cx, 0, canvas_w - cx, cy),
        (0, cy, cx, canvas_h - cy),
        (cx, cy, canvas_w - cx, canvas_h - cy),
    ]
    canvas = np.zeros((canvas_h, canvas_w, 3), dtype=np.uint8)
    vis = np.zeros((canvas_h, canvas_w, 3), dtype=np.uint8)
    labels = []
    source_files = []

    for sample, (qx, qy, qw, qh) in zip(chosen, quads):
        img = sample["image"]
        resized = cv2.resize(img, (qw, qh), interpolation=cv2.INTER_AREA)
        canvas[qy:qy + qh, qx:qx + qw] = resized
        vis[qy:qy + qh, qx:qx + qw] = resized
        source_files.append(sample["filename"])
        raw_lines = sample.get("label_lines") or ([sample["label_line"]] if sample.get("label_line") else [])
        for raw_line in raw_lines:
            line, box_px = transform_label_for_quadrant(
                raw_line, box_format, qx, qy, qw, qh, canvas_w, canvas_h
            )
            if line:
                labels.append(line)
                if box_format == "obb" and box_px is not None:
                    cv2.drawContours(vis, [np.int32(np.round(box_px))], 0, (40, 220, 60), 2)
                elif box_px is not None:
                    cv2.rectangle(vis, (box_px[0], box_px[1]), (box_px[2], box_px[3]), (40, 220, 60), 2)

    # 在调试预览图画上淡淡的拼接十字线
    cv2.line(vis, (cx, 0), (cx, canvas_h), (255, 200, 80), 1, cv2.LINE_AA)
    cv2.line(vis, (0, cy), (canvas_w, cy), (255, 200, 80), 1, cv2.LINE_AA)
    return canvas, vis, labels, source_files


def _ensure_local_clip_tokenizer():
    """
    ultralytics SAM3SemanticPredictor 仅依赖 clip.simple_tokenizer.SimpleTokenizer。
    若环境未安装 GitHub CLIP 包，则自动挂载项目自带的 XNet/SAM/sam3 BPE 分词器，避免联网卡死。
    """
    try:
        import clip  # noqa: F401
        return
    except ImportError:
        pass

    import types
    repo_root = Path(__file__).resolve().parents[2]
    sam3_pkg_root = repo_root / "XNet" / "SAM"
    bpe_path = sam3_pkg_root / "sam3" / "assets" / "bpe_simple_vocab_16e6.txt.gz"
    if not bpe_path.exists():
        raise ImportError(
            "未安装 clip 包且未找到本地 BPE 词表（XNet/SAM/sam3/assets/bpe_simple_vocab_16e6.txt.gz）"
        )

    if str(sam3_pkg_root) not in sys.path:
        sys.path.insert(0, str(sam3_pkg_root))

    from sam3.model import tokenizer_ve

    bpe_str = str(bpe_path)

    class _SimpleTokenizerCompat(tokenizer_ve.SimpleTokenizer):
        def __init__(self, bpe_path_arg=bpe_str):
            super().__init__(bpe_path=bpe_path_arg)

    clip_mod = types.ModuleType("clip")
    st_mod = types.ModuleType("clip.simple_tokenizer")
    st_mod.SimpleTokenizer = _SimpleTokenizerCompat
    clip_mod.simple_tokenizer = st_mod
    sys.modules["clip"] = clip_mod
    sys.modules["clip.simple_tokenizer"] = st_mod


class Sam3Engine:
    """支持提示点分割（ultralytics SAM）与 SAM3 文本提示词概念分割（SAM3SemanticPredictor）"""

    def __init__(self, weights_path: str, prompt_type: str = "point", text_conf: float = 0.25):
        self.weights_path = weights_path
        self.prompt_type = prompt_type
        self.text_conf = float(text_conf)
        self.backend = None
        self.device = "cpu"
        self.model = None
        self.processor = None
        self.semantic_predictor = None

        if not os.path.exists(weights_path):
            raise FileNotFoundError(f"未找到 SAM3 权重文件：{weights_path}")

        import torch
        self.device = "cuda" if torch.cuda.is_available() else "cpu"

        if self.prompt_type == "text":
            _ensure_local_clip_tokenizer()
            from ultralytics.models.sam import SAM3SemanticPredictor
            overrides = dict(
                conf=self.text_conf,
                task="segment",
                mode="predict",
                model=weights_path,
                device=self.device,
                half=(self.device == "cuda"),
                imgsz=644,
                save=False,
                verbose=False,
            )
            self.semantic_predictor = SAM3SemanticPredictor(overrides=overrides)
            self.backend = "ultralytics-sam3-semantic"
            return

        try:
            from sam3.model_builder import build_sam3_image_model
            from sam3.model.sam3_image_processor import Sam3Processor
            self.model = build_sam3_image_model(
                checkpoint_path=weights_path,
                device=self.device,
                enable_inst_interactivity=True,
            )
            self.processor = Sam3Processor(self.model, device=self.device)
            self.backend = "sam3-native"
            return
        except ImportError:
            pass

        from ultralytics import SAM
        self.model = SAM(weights_path)
        self.backend = "ultralytics-sam"

    def segment_text(self, image_bgr: np.ndarray, text_prompts: list) -> list:
        """基于 SAM3 文本提示词进行开放词汇概念分割，支持单图多目标/多类别"""
        h, w = image_bgr.shape[:2]
        self.semantic_predictor.set_image(image_bgr)
        results = self.semantic_predictor(text=text_prompts)
        if not results:
            return []
        r = results[0]
        if r.masks is None or len(r.masks.data) == 0:
            return []

        masks_data = r.masks.data.cpu().numpy()
        cls_list = (
            [int(x) for x in r.boxes.cls.cpu().tolist()]
            if (r.boxes is not None and r.boxes.cls is not None)
            else [0] * len(masks_data)
        )
        conf_list = (
            [float(x) for x in r.boxes.conf.cpu().tolist()]
            if (r.boxes is not None and r.boxes.conf is not None)
            else [1.0] * len(masks_data)
        )

        instances = []
        for idx, raw_mask in enumerate(masks_data):
            mask_u8 = (raw_mask > 0.5).astype(np.uint8)
            if mask_u8.shape[:2] != (h, w):
                mask_u8 = cv2.resize(mask_u8, (w, h), interpolation=cv2.INTER_NEAREST)
            if not np.any(mask_u8 > 0):
                continue
            cid = cls_list[idx] if idx < len(cls_list) else 0
            cid = max(0, min(cid, len(text_prompts) - 1))
            conf_val = conf_list[idx] if idx < len(conf_list) else 1.0
            instances.append({
                "mask": mask_u8,
                "cls_id": cid,
                "conf": round(conf_val, 4),
                "label_name": text_prompts[cid],
            })
        return instances

    def segment(self, image_bgr: np.ndarray, image_path: Path, points: list, labels: list) -> np.ndarray:
        h, w = image_bgr.shape[:2]
        if self.backend == "sam3-native":
            import torch
            from PIL import Image
            pil_image = Image.fromarray(cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB))
            state = self.processor.set_image(pil_image)
            masks, scores, _ = self.model.predict_inst(
                state,
                point_coords=np.array(points),
                point_labels=np.array(labels),
                multimask_output=True,
            )
            if len(masks) == 0:
                raise ValueError("SAM3 未返回有效掩码")
            if isinstance(masks, torch.Tensor):
                masks = masks.cpu().numpy()
            if isinstance(scores, torch.Tensor):
                scores = scores.cpu().numpy()
            best_idx = int(np.argmax(scores.flatten()))
            if masks.ndim == 4:
                mask = masks[0, min(best_idx, masks.shape[1] - 1)]
            elif masks.ndim == 3:
                mask = masks[min(best_idx, masks.shape[0] - 1)]
            else:
                mask = masks
            mask_u8 = (mask > 0.5).astype(np.uint8)
        else:
            results = self.model.predict(
                str(image_path),
                points=[points],
                labels=[labels],
                device=self.device,
                verbose=False,
            )
            if not results or results[0].masks is None or len(results[0].masks.data) == 0:
                raise ValueError("SAM 未返回有效掩码")
            data = results[0].masks.data
            # 若返回多候选掩码，优先选择第一个（Ultralytics 按置信度排序）
            mask = data[0].cpu().numpy()
            mask_u8 = (mask > 0.5).astype(np.uint8)

        if mask_u8.shape[:2] != (h, w):
            mask_u8 = cv2.resize(mask_u8, (w, h), interpolation=cv2.INTER_NEAREST)
        return mask_u8


def run_pipeline(config: dict):
    t0 = time.time()
    batch_dir = Path(config["batch_dir"]).resolve()
    auto_dir = batch_dir / "_sam3_auto"
    debug_dir = auto_dir / "debug"
    mosaic_debug_dir = auto_dir / "mosaic_debug"
    assets_dir = auto_dir / "assets"
    progress_path = auto_dir / "progress.json"
    report_path = auto_dir / "report.json"

    class_id = int(config.get("class_id", 0))
    class_name = str(config.get("class_name", "workpiece")).strip() or "workpiece"
    box_format = "hbb" if str(config.get("box_format", "obb")).lower() == "hbb" else "obb"
    prompt_type = "text" if str(config.get("prompt_type", "point")).lower() == "text" else "point"
    prompt_mode = "cross5" if config.get("prompt_mode") == "cross5" else "center"
    raw_text_prompts = config.get("text_prompts", [])
    if isinstance(raw_text_prompts, str):
        text_prompts = [s.strip() for s in raw_text_prompts.replace("，", ",").split(",") if s.strip()]
    elif isinstance(raw_text_prompts, list):
        text_prompts = [str(s).strip() for s in raw_text_prompts if str(s).strip()]
    else:
        text_prompts = []
    text_conf = float(config.get("text_conf", 0.25))
    min_area = float(config.get("min_area", 0.01))
    max_area = float(config.get("max_area", 0.90))
    iqr_multiplier = float(config.get("iqr_multiplier", 1.5))
    enable_mosaic = bool(config.get("enable_mosaic", True))
    augment_mode = "grid4" if str(config.get("augment_mode", "copy_paste")).lower() == "grid4" else "copy_paste"
    mosaic_count = max(0, min(500, int(config.get("mosaic_count", 20))))
    k_min = max(1, min(8, int(config.get("k_min", 1))))
    k_max = max(k_min, min(10, int(config.get("k_max", 4))))
    scale_min = max(0.2, min(1.5, float(config.get("scale_min", 0.5))))
    scale_max = max(scale_min, min(2.0, float(config.get("scale_max", 1.2))))
    rotation_deg = max(0.0, min(180.0, float(config.get("rotation_deg", 30.0))))
    export_png = bool(config.get("export_png_assets", False))
    weights_path = str(config.get("weights_path", "")).strip()

    if prompt_type == "text" and len(text_prompts) == 0:
        raise ValueError("提示词分割模式下必须至少提供一个英文提示词（如 workpiece 或 metal gear）")

    # 类别映射表：提示词模式按提示词列表顺序映射为 0..N-1（单提示词时可沿用自定义类别名）
    if prompt_type == "text":
        if len(text_prompts) == 1 and class_name and class_name not in ("target", "workpiece"):
            class_names = [class_name]
        else:
            class_names = list(text_prompts)
    else:
        class_names = [class_name]

    def write_progress(status: str, phase: str, current: int, total: int, message: str, extra: dict = None):
        pct = round((current / total) * 100.0, 1) if total > 0 else 0.0
        payload = {
            "status": status,
            "phase": phase,
            "current": current,
            "total": total,
            "percent": min(100.0, max(0.0, pct)),
            "message": message,
            "started_at": t0,
            "updated_at": time.time(),
            "elapsed_sec": round(time.time() - t0, 1),
        }
        if extra:
            payload.update(extra)
        atomic_write_json(progress_path, payload, non_fatal=(status == "running"))

    auto_dir.mkdir(parents=True, exist_ok=True)
    debug_dir.mkdir(parents=True, exist_ok=True)
    mosaic_debug_dir.mkdir(parents=True, exist_ok=True)

    # 清理上次生成的 Mosaic 图像与标签（避免重复叠加到源图列表）
    for old_mosaic in list(batch_dir.glob("mosaic_*.jpg")) + list(batch_dir.glob("mosaic_*.txt")):
        try:
            old_mosaic.unlink()
        except OSError:
            pass
    for old_dbg in mosaic_debug_dir.glob("*"):
        try:
            old_dbg.unlink()
        except OSError:
            pass

    # 检测形态一：批次下是否存在类别子目录（非 _ / . 开头且包含图片）
    sub_dirs = [
        d for d in sorted(batch_dir.iterdir())
        if d.is_dir() and not d.name.startswith("_") and not d.name.startswith(".")
    ]
    subgroup_tasks = []
    discovered_classes = []  # [(cid, cname, subgroup_name)]
    for sd in sub_dirs:
        imgs = sorted(
            p for p in sd.iterdir()
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS and not p.name.startswith("mosaic_")
        )
        if not imgs:
            continue
        meta_path = sd / "_class_meta.json"
        meta = None
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                meta = None
        if meta and "classId" in meta:
            g_cid = int(meta["classId"])
            g_cname = str(meta.get("className") or sd.name).strip() or sd.name
        else:
            # 兼容 cls_0_gear 格式或直接以文件夹名作为类别名
            parts = sd.name.split("_", 2)
            if len(parts) == 3 and parts[0] == "cls" and parts[1].isdigit():
                g_cid = int(parts[1])
                g_cname = parts[2]
            else:
                g_cid = len(discovered_classes)
                g_cname = sd.name
        discovered_classes.append((g_cid, g_cname, sd.name))
        for p in imgs:
            subgroup_tasks.append({
                "img_path": p,
                "rel_path": f"{sd.name}/{p.name}",
                "subgroup": sd.name,
                "class_id": g_cid,
                "class_name": g_cname,
            })

    multi_subgroup_mode = len(subgroup_tasks) > 0
    if multi_subgroup_mode:
        # 规范化连续 class_id -> class_names 映射
        discovered_classes.sort(key=lambda x: x[0])
        max_cid = max(x[0] for x in discovered_classes)
        class_names = [f"class_{i}" for i in range(max_cid + 1)]
        for g_cid, g_cname, _ in discovered_classes:
            class_names[g_cid] = g_cname
        image_tasks = subgroup_tasks
    else:
        flat_imgs = sorted(
            p for p in batch_dir.iterdir()
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS and not p.name.startswith("mosaic_")
        )
        image_tasks = [
            {
                "img_path": p,
                "rel_path": p.name,
                "subgroup": None,
                "class_id": class_id,
                "class_name": class_names[0] if class_names else class_name,
            }
            for p in flat_imgs
        ]

    total_images = len(image_tasks)
    if total_images == 0:
        write_progress("failed", "loading_model", 0, 0, "批次目录下未找到可用原始图像")
        sys.exit(1)

    write_progress("running", "loading_model", 0, total_images,
                   "正在加载 SAM3 文本概念分割权重…" if prompt_type == "text" else "正在加载 SAM3 模型权重…")
    engine = Sam3Engine(weights_path, prompt_type=prompt_type, text_conf=text_conf)
    mode_desc = (
        f"多类别({len(discovered_classes)}类)·提示词" if (multi_subgroup_mode and prompt_type == "text")
        else f"多类别({len(discovered_classes)}类)·提示点" if multi_subgroup_mode
        else f"提示词 [{', '.join(text_prompts)}]" if prompt_type == "text"
        else f"提示点 ({prompt_mode})"
    )
    write_progress("running", "segmenting", 0, total_images,
                   f"SAM3 就绪（{engine.backend} / {engine.device} · {mode_desc}），开始逐张分割…")

    # 第一遍：逐张执行 SAM3 分割与边界框提取
    extracted = []
    failed_items = []
    live_previews = []
    for idx, task in enumerate(image_tasks, start=1):
        img_path = task["img_path"]
        rel_path = task["rel_path"]
        subgroup = task["subgroup"]
        t_cid = task["class_id"]
        t_cname = task["class_name"]
        write_progress(
            "running", "segmenting", idx - 1, total_images,
            f"正在分割与提框 [{idx}/{total_images}]：{rel_path}",
            extra={"live_previews": live_previews[:16], "latest_preview": live_previews[0] if live_previews else None}
        )
        image = read_image_unicode(img_path)
        if image is None:
            failed_items.append({
                "filename": img_path.name,
                "rel_path": rel_path,
                "subgroup": subgroup,
                "class_id": t_cid,
                "class_name": t_cname,
                "stem": img_path.stem,
                "status": "failed",
                "reason": "图像读取失败",
                "norm_area": 0.0,
                "instance_count": 0,
                "bbox_format": box_format,
                "label_line": "",
                "label_lines": [],
                "debug_file": None,
            })
            continue
        h, w = image.shape[:2]
        try:
            if prompt_type == "text":
                # 多类别子组模式：若提示词数量等于类别数则按类别取对应提示词，否则使用统一提示词并保留子组 class_id
                if multi_subgroup_mode:
                    if len(text_prompts) > t_cid and len(text_prompts) == len(class_names):
                        active_prompts = [text_prompts[t_cid]]
                    else:
                        active_prompts = text_prompts
                else:
                    active_prompts = text_prompts

                raw_insts = engine.segment_text(image, active_prompts)
                if not raw_insts:
                    raise ValueError(f"未匹配到提示词目标（{', '.join(active_prompts)}），可尝试降低置信度或换英文短语")
                inst_entries = []
                for inst in raw_insts:
                    m = inst["mask"]
                    hbb_px = mask_to_hbb(m)
                    obb_px = mask_to_obb_pixels(m) if box_format == "obb" else None
                    n_area = float((hbb_px[2] - hbb_px[0]) * (hbb_px[3] - hbb_px[1])) / float(max(1, w * h))
                    cid = t_cid if multi_subgroup_mode else inst["cls_id"]
                    l_name = t_cname if multi_subgroup_mode else (class_names[cid] if cid < len(class_names) else inst["label_name"])
                    l_line = format_yolo_label(cid, box_format, w, h, hbb_px=hbb_px, obb_px=obb_px)
                    inst_entries.append({
                        "mask": m,
                        "hbb_px": hbb_px,
                        "obb_px": obb_px,
                        "cls_id": cid,
                        "conf": inst["conf"],
                        "label_name": l_name,
                        "norm_area": n_area,
                        "label_line": l_line,
                    })
                extracted.append({
                    "img_path": img_path,
                    "filename": img_path.name,
                    "rel_path": rel_path,
                    "subgroup": subgroup,
                    "class_id": t_cid,
                    "class_name": t_cname,
                    "stem": img_path.stem,
                    "image": image,
                    "img_w": w,
                    "img_h": h,
                    "instances": inst_entries,
                    "prompts": [],
                })
                # 逐张实时生成预览图，便于前端在分割进行中即时展示每一轮效果
                try:
                    live_dbg_name = f"{subgroup}__{img_path.stem}.jpg" if subgroup else f"{img_path.stem}.jpg"
                    live_area = float(np.mean([x["norm_area"] for x in inst_entries]))
                    live_tag = f"LIVE [{t_cid}:{t_cname}] n={len(inst_entries)} area={live_area:.3f}"
                    live_img = draw_multi_debug_overlay(image, box_format, inst_entries, [], tag=live_tag)
                    if write_image_unicode(debug_dir / live_dbg_name, live_img, ".jpg"):
                        live_previews.insert(0, {
                            "filename": img_path.name,
                            "rel_path": rel_path,
                            "class_id": t_cid,
                            "class_name": t_cname,
                            "debug_file": live_dbg_name,
                            "norm_area": round(live_area, 5),
                            "instance_count": len(inst_entries),
                            "index": idx,
                        })
                        if len(live_previews) > 24:
                            del live_previews[24:]
                        write_progress(
                            "running", "segmenting", idx, total_images,
                            f"已完成分割 [{idx}/{total_images}]：{rel_path}",
                            extra={"live_previews": live_previews[:16], "latest_preview": live_previews[0]}
                        )
                except Exception:
                    pass
            else:
                prompts, prompt_labels = build_prompts(w, h, prompt_mode)
                mask = engine.segment(image, img_path, prompts, prompt_labels)
                hbb_px = mask_to_hbb(mask)
                obb_px = mask_to_obb_pixels(mask) if box_format == "obb" else None
                norm_area = float((hbb_px[2] - hbb_px[0]) * (hbb_px[3] - hbb_px[1])) / float(max(1, w * h))
                label_line = format_yolo_label(t_cid, box_format, w, h, hbb_px=hbb_px, obb_px=obb_px)
                extracted.append({
                    "img_path": img_path,
                    "filename": img_path.name,
                    "rel_path": rel_path,
                    "subgroup": subgroup,
                    "class_id": t_cid,
                    "class_name": t_cname,
                    "stem": img_path.stem,
                    "image": image,
                    "img_w": w,
                    "img_h": h,
                    "prompts": prompts,
                    "instances": [{
                        "mask": mask,
                        "hbb_px": hbb_px,
                        "obb_px": obb_px,
                        "cls_id": t_cid,
                        "conf": None,
                        "label_name": t_cname,
                        "norm_area": norm_area,
                        "label_line": label_line,
                    }],
                })
                # 逐张实时生成预览图，便于前端在分割进行中即时展示每一轮效果
                try:
                    live_dbg_name = f"{subgroup}__{img_path.stem}.jpg" if subgroup else f"{img_path.stem}.jpg"
                    live_tag = f"LIVE [{t_cid}:{t_cname}] area={norm_area:.3f}"
                    live_img = draw_debug_overlay(
                        image, box_format, prompts,
                        hbb_px=hbb_px, obb_px=obb_px, mask=mask,
                        rejected=False, tag=live_tag,
                    )
                    if write_image_unicode(debug_dir / live_dbg_name, live_img, ".jpg"):
                        live_previews.insert(0, {
                            "filename": img_path.name,
                            "rel_path": rel_path,
                            "class_id": t_cid,
                            "class_name": t_cname,
                            "debug_file": live_dbg_name,
                            "norm_area": round(norm_area, 5),
                            "instance_count": 1,
                            "index": idx,
                        })
                        if len(live_previews) > 24:
                            del live_previews[24:]
                        write_progress(
                            "running", "segmenting", idx, total_images,
                            f"已完成分割 [{idx}/{total_images}]：{rel_path}",
                            extra={"live_previews": live_previews[:16], "latest_preview": live_previews[0]}
                        )
                except Exception:
                    pass
        except Exception as exc:
            failed_items.append({
                "filename": img_path.name,
                "rel_path": rel_path,
                "subgroup": subgroup,
                "class_id": t_cid,
                "class_name": t_cname,
                "stem": img_path.stem,
                "status": "failed",
                "reason": f"分割失败: {exc}",
                "norm_area": 0.0,
                "instance_count": 0,
                "bbox_format": box_format,
                "label_line": "",
                "label_lines": [],
                "debug_file": None,
            })

    # 第二遍：按类别（cls_id）独立计算 IQR 动态面积安全区间，彻底避免多类物体尺寸差异导致误剔除
    write_progress("running", "filtering", total_images, total_images, "正在按类别独立计算 IQR 安全面积区间并过滤异常样本…")
    all_insts = [inst for item in extracted for inst in item["instances"]]
    insts_by_cls = {}
    for inst in all_insts:
        insts_by_cls.setdefault(int(inst["cls_id"]), []).append(inst)

    iqr_by_cls = {}
    per_class_stats = {}
    for cid, c_insts in sorted(insts_by_cls.items()):
        c_lower, c_upper, c_median = compute_iqr_bounds(
            [x["norm_area"] for x in c_insts], min_area, max_area, iqr_multiplier
        )
        c_in_abs = [x for x in c_insts if min_area <= x["norm_area"] <= max_area]
        c_avg_w = round(float(np.mean([x["hbb_px"][2] - x["hbb_px"][0] for x in c_in_abs])), 1) if c_in_abs else None
        c_avg_h = round(float(np.mean([x["hbb_px"][3] - x["hbb_px"][1] for x in c_in_abs])), 1) if c_in_abs else None
        iqr_by_cls[cid] = (c_lower, c_upper, c_median)
        per_class_stats[cid] = {
            "class_id": cid,
            "class_name": class_names[cid] if cid < len(class_names) else f"class_{cid}",
            "total": 0,
            "passed": 0,
            "rejected_area": 0,
            "rejected_iqr": 0,
            "median_area": round(c_median, 5) if c_median is not None else None,
            "area_lower": round(c_lower, 5),
            "area_upper": round(c_upper, 5),
            "avg_box_w": c_avg_w,
            "avg_box_h": c_avg_h,
        }

    # 汇总全局参考区间（兼容单类别展示）
    all_inst_areas = [inst["norm_area"] for inst in all_insts]
    area_lower, area_upper, median_area = compute_iqr_bounds(
        all_inst_areas, min_area, max_area, iqr_multiplier
    )
    in_abs_insts = [inst for inst in all_insts if min_area <= inst["norm_area"] <= max_area]
    avg_box_w = round(float(np.mean([inst["hbb_px"][2] - inst["hbb_px"][0] for inst in in_abs_insts])), 1) if in_abs_insts else None
    avg_box_h = round(float(np.mean([inst["hbb_px"][3] - inst["hbb_px"][1] for inst in in_abs_insts])), 1) if in_abs_insts else None

    # 写入全局统一类别映射表
    with open(batch_dir / "classes.txt", "w", encoding="utf-8") as cf:
        for cname in class_names:
            cf.write(f"{cname}\n")

    write_progress("running", "labeling", total_images, total_images, "正在输出 YOLO 标签、透明 PNG 素材与质检叠加图…")
    report_items = []
    passed_samples = []
    rgba_assets = []
    rejected_area = 0
    rejected_iqr = 0
    png_exported = 0

    for item in extracted:
        txt_path = item["img_path"].with_suffix(".txt")
        dbg_name = f"c{item['class_id']}__{item['stem']}.jpg" if item["subgroup"] else f"{item['stem']}.jpg"

        passed_insts = []
        rejected_insts = []
        reject_reasons = []
        for inst in item["instances"]:
            area = inst["norm_area"]
            cid = int(inst["cls_id"])
            c_lower, c_upper, _ = iqr_by_cls.get(cid, (area_lower, area_upper, median_area))
            if area < min_area or area > max_area:
                inst["reject_type"] = "area"
                rejected_insts.append(inst)
                reject_reasons.append("面积过小(噪点)" if area < min_area else "面积过大(背景)")
            elif area < c_lower or area > c_upper:
                inst["reject_type"] = "iqr"
                rejected_insts.append(inst)
                reject_reasons.append("IQR 偏小异常" if area < c_lower else "IQR 偏大异常")
            else:
                passed_insts.append(inst)

        cs = per_class_stats.get(int(item["class_id"]))
        if cs is not None:
            cs["total"] += 1

        if len(passed_insts) > 0:
            status = "passed"
            reason = f"保留 {len(passed_insts)} 个目标" + (f"（已过滤 {len(rejected_insts)} 个异常框）" if rejected_insts else "")
            rep_area = float(np.mean([x["norm_area"] for x in passed_insts]))
            out_lines = [x["label_line"] for x in passed_insts]
            if cs is not None:
                cs["passed"] += 1
        else:
            has_area_rej = any(x.get("reject_type") == "area" for x in rejected_insts)
            status = "rejected_area" if has_area_rej else "rejected_iqr"
            if has_area_rej:
                rejected_area += 1
                if cs is not None:
                    cs["rejected_area"] += 1
            else:
                rejected_iqr += 1
                if cs is not None:
                    cs["rejected_iqr"] += 1
            reason = reject_reasons[0] if reject_reasons else "面积异常"
            rep_area = float(np.mean([x["norm_area"] for x in rejected_insts])) if rejected_insts else 0.0
            out_lines = [x["label_line"] for x in rejected_insts]

        rejected = status != "passed"
        if prompt_type == "text":
            tag = f"{'REJECT' if rejected else 'OK'} [{item['class_id']}:{item['class_name']}] n={len(passed_insts)}/{len(item['instances'])} area={rep_area:.3f}"
            dbg_img = draw_multi_debug_overlay(
                item["image"], box_format, passed_insts, rejected_insts, tag=tag
            )
        else:
            first_inst = item["instances"][0]
            tag = f"{'REJECT' if rejected else 'OK'} [{item['class_id']}:{item['class_name']}] area={rep_area:.3f}"
            dbg_img = draw_debug_overlay(
                item["image"], box_format, item["prompts"],
                hbb_px=first_inst["hbb_px"], obb_px=first_inst["obb_px"], mask=first_inst["mask"],
                rejected=rejected, tag=tag,
            )
        write_image_unicode(debug_dir / dbg_name, dbg_img, ".jpg")

        if not rejected:
            with open(txt_path, "w", encoding="utf-8") as tf:
                tf.write("\n".join(out_lines) + "\n")
            passed_samples.append({
                "filename": item["rel_path"],
                "image": item["image"],
                "label_line": out_lines[0],
                "label_lines": out_lines,
            })
            # 只要开启导出 PNG 或开启同源透明素材合成，即提取裁剪后的 RGBA 透明零件素材
            need_rgba = export_png or (enable_mosaic and augment_mode == "copy_paste" and mosaic_count > 0)
            if need_rgba:
                for p_idx, inst in enumerate(passed_insts):
                    cropped_rgba = crop_rgba_asset(item["image"], inst["mask"])
                    if cropped_rgba is None:
                        continue
                    rgba_assets.append({
                        "rgba": cropped_rgba,
                        "cls_id": inst["cls_id"],
                        "filename": item["rel_path"],
                    })
                    if export_png:
                        cls_asset_dir = assets_dir / str(inst["cls_id"])
                        cls_asset_dir.mkdir(parents=True, exist_ok=True)
                        suffix = f"_{p_idx}" if len(passed_insts) > 1 else ""
                        if write_image_unicode(cls_asset_dir / f"{item['stem']}{suffix}.png", cropped_rgba, ".png"):
                            png_exported += 1
        else:
            if txt_path.exists():
                try:
                    txt_path.unlink()
                except OSError:
                    pass

        report_items.append({
            "filename": item["filename"],
            "rel_path": item["rel_path"],
            "subgroup": item["subgroup"],
            "class_id": item["class_id"],
            "class_name": item["class_name"],
            "stem": item["stem"],
            "status": status,
            "reason": reason,
            "norm_area": round(rep_area, 5),
            "instance_count": len(passed_insts) if not rejected else len(rejected_insts),
            "bbox_format": box_format,
            "label_line": "\n".join(out_lines),
            "label_lines": out_lines,
            "debug_file": dbg_name,
        })

    report_items.extend(failed_items)

    # 第三步：数据增强（默认：同源透明素材 Copy-Paste 合成；可选：4 图网格拼接）
    mosaic_items = []
    if enable_mosaic and mosaic_count > 0 and len(passed_samples) > 0:
        random.seed(42)
        use_copy_paste = (augment_mode == "copy_paste" and len(rgba_assets) > 0)
        aug_label = "同源透明素材合成" if use_copy_paste else "4 图 Mosaic 拼接"
        for idx in range(1, mosaic_count + 1):
            if idx == 1 or idx % 5 == 0 or idx == mosaic_count:
                write_progress(
                    "running", "mosaic", idx, mosaic_count,
                    f"正在生成{aug_label}图像 [{idx}/{mosaic_count}]…"
                )
            if use_copy_paste:
                canvas, vis, labels, source_files = generate_homologous_synth_sample(
                    passed_samples,
                    rgba_assets,
                    box_format,
                    k_min=k_min,
                    k_max=k_max,
                    scale_min=scale_min,
                    scale_max=scale_max,
                    rotation_deg=rotation_deg,
                )
            else:
                canvas, vis, labels, source_files = generate_mosaic_sample(passed_samples, box_format)
            stem = f"mosaic_{idx:04d}"
            img_name = f"{stem}.jpg"
            write_image_unicode(batch_dir / img_name, canvas, ".jpg")
            write_image_unicode(mosaic_debug_dir / img_name, vis, ".jpg")
            with open(batch_dir / f"{stem}.txt", "w", encoding="utf-8") as mf:
                mf.write("\n".join(labels) + ("\n" if labels else ""))
            mosaic_items.append({
                "filename": img_name,
                "stem": stem,
                "mode": "copy_paste" if use_copy_paste else "grid4",
                "label_lines": labels,
                "source_files": source_files,
                "debug_file": img_name,
            })

    report = {
        "batch": batch_dir.name,
        "engine": engine.backend,
        "device": engine.device,
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "duration_sec": round(time.time() - t0, 2),
        "config": {
            "class_id": class_id,
            "class_name": class_name,
            "class_names": class_names,
            "box_format": box_format,
            "prompt_type": prompt_type,
            "prompt_mode": prompt_mode,
            "text_prompts": text_prompts,
            "text_conf": text_conf,
            "min_area": min_area,
            "max_area": max_area,
            "iqr_multiplier": iqr_multiplier,
            "enable_mosaic": enable_mosaic,
            "augment_mode": augment_mode,
            "mosaic_count": mosaic_count,
            "k_min": k_min,
            "k_max": k_max,
            "scale_min": scale_min,
            "scale_max": scale_max,
            "rotation_deg": rotation_deg,
            "export_png_assets": export_png,
        },
        "stats": {
            "total": total_images,
            "passed": len(passed_samples),
            "rejected_area": rejected_area,
            "rejected_iqr": rejected_iqr,
            "failed": len(failed_items),
            "median_area": round(median_area, 5) if median_area is not None else None,
            "area_lower": round(area_lower, 5),
            "area_upper": round(area_upper, 5),
            "avg_box_w": avg_box_w,
            "avg_box_h": avg_box_h,
            "per_class": [per_class_stats[k] for k in sorted(per_class_stats.keys())],
            "mosaic_generated": len(mosaic_items),
            "png_exported": png_exported,
        },
        "items": report_items,
        "mosaic_items": mosaic_items,
    }
    atomic_write_json(report_path, report)
    write_progress(
        "completed", "completed", total_images, total_images,
        f"自动标注完成：通过 {len(passed_samples)}/{total_images} 张，IQR/面积过滤 {rejected_area + rejected_iqr} 张，Mosaic 增强 {len(mosaic_items)} 张",
        {"stats": report["stats"]},
    )
    print(json.dumps({"success": True, "stats": report["stats"]}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"success": False, "error": "缺少配置文件路径参数"}, ensure_ascii=False))
        sys.exit(1)
    cfg_path = Path(sys.argv[1])
    try:
        with open(cfg_path, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        run_pipeline(cfg)
    except Exception as exc:
        try:
            bdir = Path(cfg.get("batch_dir", "")).resolve()
            atomic_write_json(bdir / "_sam3_auto" / "progress.json", {
                "status": "failed",
                "phase": "failed",
                "current": 0,
                "total": 0,
                "percent": 0,
                "message": f"SAM3 自动标注失败：{exc}",
                "updated_at": time.time(),
            })
        except Exception:
            pass
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
