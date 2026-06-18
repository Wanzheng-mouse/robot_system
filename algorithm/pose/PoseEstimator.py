import base64
import json
import math
import os
import re
import sys

import cv2
import numpy as np


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, "..", ".."))
DEFAULT_IMAGE = os.path.join(
    PROJECT_ROOT,
    "algorithm",
    "training_output",
    "train_2026-03-27T07-47-10",
    "images",
    "test",
    "img_006.png",
)
DEFAULT_TEMPLATE_DIR = os.path.join(BASE_DIR, "templates")
MAX_MATCH_EDGE = 240


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def read_image(path, flags=cv2.IMREAD_COLOR):
    if not path or not os.path.exists(path):
        raise FileNotFoundError(f"图片不存在: {path}")
    image = cv2.imdecode(np.fromfile(path, dtype=np.uint8), flags)
    if image is None:
        raise ValueError(f"图片读取失败: {path}")
    return image


def bbox_from_target(target, image_shape):
    h, w = image_shape[:2]
    if isinstance(target, dict):
        coords = target.get("coords")
        polygon = target.get("polygon")
    else:
        coords = target
        polygon = None

    if polygon is not None:
        pts = np.array(polygon, dtype=np.float32).reshape(-1, 2)
        x1, y1 = pts.min(axis=0)
        x2, y2 = pts.max(axis=0)
    elif isinstance(coords, list) and coords and isinstance(coords[0], list):
        pts = np.array(coords, dtype=np.float32).reshape(-1, 2)
        x1, y1 = pts.min(axis=0)
        x2, y2 = pts.max(axis=0)
    elif isinstance(coords, list) and len(coords) >= 4:
        x1, y1, x2, y2 = coords[:4]
    else:
        x1, y1, x2, y2 = 0, 0, w - 1, h - 1

    x1 = int(max(0, min(float(x1), w - 1)))
    y1 = int(max(0, min(float(y1), h - 1)))
    x2 = int(max(0, min(float(x2), w - 1)))
    y2 = int(max(0, min(float(y2), h - 1)))
    if x2 <= x1 or y2 <= y1:
        raise ValueError("目标区域无效，无法估计姿态")
    return [x1, y1, x2, y2]


def decode_mask_base64(mask_base64, image_shape):
    if not mask_base64:
        return None
    if isinstance(mask_base64, str) and "," in mask_base64:
        mask_base64 = mask_base64.split(",", 1)[1]
    try:
        raw = base64.b64decode(mask_base64)
        data = np.frombuffer(raw, dtype=np.uint8)
        mask = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE)
    except Exception:
        return None
    if mask is None:
        return None
    h, w = image_shape[:2]
    if mask.shape[:2] != (h, w):
        mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
    return (mask > 127).astype(np.uint8)


def bbox_from_mask(mask, image_shape, fallback=None):
    if mask is None or not np.any(mask):
        if fallback is None:
            return bbox_from_target(None, image_shape)
        return bbox_from_target(fallback, image_shape)
    ys, xs = np.where(mask == 1)
    h, w = image_shape[:2]
    x1 = int(max(0, min(xs.min(), w - 1)))
    y1 = int(max(0, min(ys.min(), h - 1)))
    x2 = int(max(0, min(xs.max() + 1, w)))
    y2 = int(max(0, min(ys.max() + 1, h)))
    if x2 <= x1 or y2 <= y1:
        raise ValueError("分割区域无效，无法估计姿态")
    return [x1, y1, x2, y2]


def make_rect_mask(shape):
    return np.ones(shape, dtype=np.uint8)


def load_templates(template_dir, mask_suffix="_mask.png"):
    if not os.path.isdir(template_dir):
        return []

    image_extensions = (".png", ".jpg", ".jpeg", ".bmp")
    templates = []
    mask_suffix_lower = mask_suffix.lower()

    for root, _, files in os.walk(template_dir):
        for name in files:
            lower = name.lower()
            if not lower.endswith(image_extensions) or lower.endswith(mask_suffix_lower):
                continue

            image_path = os.path.join(root, name)
            mask_name = os.path.splitext(name)[0] + mask_suffix
            mask_path = os.path.join(root, mask_name)
            image = read_image(image_path, cv2.IMREAD_GRAYSCALE)
            mask = cv2.imread(mask_path, cv2.IMREAD_GRAYSCALE) if os.path.exists(mask_path) else None
            if mask is None:
                mask = make_rect_mask(image.shape)
            else:
                mask = cv2.threshold(mask, 127, 1, cv2.THRESH_BINARY)[1]
            templates.append({
                "name": os.path.relpath(image_path, template_dir),
                "path": image_path,
                "image": image,
                "mask": mask
            })
    return templates


def normalized_cross_correlation(window, template, mask, search_window_mask=None):
    if window.shape != template.shape:
        return -1.0
    valid = mask == 1
    if search_window_mask is not None:
        valid = valid & (search_window_mask == 1)
    if not np.any(valid):
        return -1.0

    t = template.astype(np.float32)
    w = window.astype(np.float32)
    t_vals = t[valid]
    w_vals = w[valid]
    t_centered = t_vals - float(np.mean(t_vals))
    w_centered = w_vals - float(np.mean(w_vals))
    denom = math.sqrt(float(np.sum(t_centered ** 2) * np.sum(w_centered ** 2)))
    if denom == 0:
        return 0.0
    return float(np.sum(t_centered * w_centered) / denom)


def match_template(search_gray, template_gray, template_mask, search_mask=None):
    sh, sw = search_gray.shape[:2]
    th, tw = template_gray.shape[:2]
    if th > sh or tw > sw:
        scale = min(sw / max(tw, 1), sh / max(th, 1))
        new_w = max(1, int(tw * scale))
        new_h = max(1, int(th * scale))
        template_gray = cv2.resize(template_gray, (new_w, new_h), interpolation=cv2.INTER_AREA)
        template_mask = cv2.resize(template_mask, (new_w, new_h), interpolation=cv2.INTER_NEAREST)
        th, tw = template_gray.shape[:2]

    if th <= 0 or tw <= 0 or th > sh or tw > sw:
        return -1.0, (0, 0), (tw, th)

    # 模板库数量较多时，全尺寸滑窗匹配会接近后端 120s 超时；先缩小 ROI 做粗匹配以控制计算量。
    match_scale = min(1.0, MAX_MATCH_EDGE / max(sh, sw))
    if match_scale < 1.0:
        scaled_w = max(1, int(round(sw * match_scale)))
        scaled_h = max(1, int(round(sh * match_scale)))
        scaled_tw = max(1, int(round(tw * match_scale)))
        scaled_th = max(1, int(round(th * match_scale)))
        search_for_match = cv2.resize(search_gray, (scaled_w, scaled_h), interpolation=cv2.INTER_AREA)
        template_for_match = cv2.resize(template_gray, (scaled_tw, scaled_th), interpolation=cv2.INTER_AREA)
        mask_for_match = cv2.resize(template_mask, (scaled_tw, scaled_th), interpolation=cv2.INTER_NEAREST)
        search_mask_for_match = (
            cv2.resize(search_mask, (scaled_w, scaled_h), interpolation=cv2.INTER_NEAREST)
            if search_mask is not None else None
        )
    else:
        search_for_match = search_gray
        template_for_match = template_gray
        mask_for_match = template_mask
        search_mask_for_match = search_mask

    mask = (template_mask > 0).astype(np.uint8)
    if not np.any(mask):
        mask = None

    # 使用 OpenCV 底层实现替代 Python 双重循环，保留 mask 约束并显著降低逐像素计算开销。
    result = cv2.matchTemplate(
        search_for_match.astype(np.float32),
        template_for_match.astype(np.float32),
        cv2.TM_CCORR_NORMED,
        mask=(mask_for_match > 0).astype(np.uint8) if mask is not None else None
    )
    result = np.nan_to_num(result, nan=-1.0, posinf=-1.0, neginf=-1.0)

    if search_mask_for_match is not None:
        # 分割 mask 存在时，只保留与目标区域有交集的滑窗位置，避免背景窗口参与最佳匹配。
        valid_mask = (search_mask_for_match > 0).astype(np.uint8)
        sth, stw = template_for_match.shape[:2]
        window_sum = cv2.boxFilter(
            valid_mask,
            ddepth=cv2.CV_32S,
            ksize=(stw, sth),
            normalize=False,
            anchor=(0, 0),
            borderType=cv2.BORDER_CONSTANT
        )
        valid_windows = window_sum[:result.shape[0], :result.shape[1]] > 0
        result = np.where(valid_windows, result, -1.0)

    _, best_score, _, best_xy = cv2.minMaxLoc(result)
    if match_scale < 1.0:
        # 粗匹配坐标映射回原始 ROI，后续返回的 match_box 仍使用原图坐标系。
        best_xy = (
            int(round(best_xy[0] / match_scale)),
            int(round(best_xy[1] / match_scale))
        )
        best_xy = (
            max(0, min(best_xy[0], sw - tw)),
            max(0, min(best_xy[1], sh - th))
        )
    return float(best_score), best_xy, (tw, th)


def estimate_rotation_from_name(filename):
    basename = os.path.basename(filename)
    pose = {"rx": 0.0, "ry": 0.0, "rz": 0.0}

    for axis in ("rx", "ry", "rz"):
        match = re.search(rf"{axis}[_-]?(-?\d+(?:\.\d+)?)", basename, re.IGNORECASE)
        if match:
            pose[axis] = float(match.group(1))

    axis_match = re.search(r"^(x|y|z|z_fix|xy)[_-]?(-?\d+(?:\.\d+)?)", basename, re.IGNORECASE)
    if axis_match:
        axis, value = axis_match.group(1).lower(), float(axis_match.group(2))
        if axis == "x":
            pose["rx"] = value
        elif axis == "y":
            pose["ry"] = value
        else:
            pose["rz"] = value

    angle_match = re.search(r"(?:angle|rot|pose)[_-]?(-?\d+(?:\.\d+)?)", basename, re.IGNORECASE)
    if angle_match and pose == {"rx": 0.0, "ry": 0.0, "rz": 0.0}:
        pose["rz"] = float(angle_match.group(1))

    return pose


def estimate_pose(
    image_path,
    target=None,
    template_dir=DEFAULT_TEMPLATE_DIR,
    mask_suffix="_mask.png",
    method="ImageSimilarity",
    segmentation=None
):
    image = read_image(image_path)
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    segmentation = segmentation if isinstance(segmentation, dict) else {}
    segment_mask = decode_mask_base64(segmentation.get("mask_base64"), image.shape)
    x1, y1, x2, y2 = bbox_from_mask(segment_mask, image.shape, target) if segment_mask is not None else bbox_from_target(target, image.shape)
    search_gray = gray[y1:y2, x1:x2]
    search_mask = segment_mask[y1:y2, x1:x2] if segment_mask is not None else None

    templates = load_templates(template_dir, mask_suffix)
    if not templates:
        raise FileNotFoundError(
            f"姿态估计模板库为空: {template_dir}。请放入模板图片及对应的 {mask_suffix} mask 文件。"
        )

    matches = []
    for template in templates:
        score, (mx, my), (mw, mh) = match_template(search_gray, template["image"], template["mask"], search_mask)
        matches.append({**template, "score": score, "match": [mx, my, mw, mh]})
    best = max(matches, key=lambda item: item["score"])
    mx, my, mw, mh = best["match"]
    best_name = best["name"]
    score = best["score"]
    rotation = estimate_rotation_from_name(best_name)
    px1, py1, px2, py2 = x1 + mx, y1 + my, x1 + mx + mw, y1 + my + mh

    cx = (px1 + px2) / 2.0
    cy = (py1 + py2) / 2.0
    pose = {
        "x": round(cx, 2),
        "y": round(cy, 2),
        "z": 0.0,
        "rx": round(rotation["rx"], 2),
        "ry": round(rotation["ry"], 2),
        "rz": round(rotation["rz"], 2),
    }

    vis = image.copy()
    if segment_mask is not None:
        overlay = vis.copy()
        overlay[segment_mask == 1] = [0, 255, 0]
        cv2.addWeighted(overlay, 0.25, vis, 0.75, 0, vis)
    cv2.rectangle(vis, (px1, py1), (px2, py2), (255, 0, 255), 2)
    cv2.drawMarker(vis, (int(cx), int(cy)), (0, 255, 255), cv2.MARKER_CROSS, 24, 2)
    cv2.putText(
        vis,
        f"POSE NCC={score:.3f} RX={pose['rx']:.1f} RY={pose['ry']:.1f} RZ={pose['rz']:.1f}",
        (px1, max(24, py1 - 10)),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.65,
        (255, 0, 255),
        2,
    )
    ok, buffer = cv2.imencode(".jpg", vis)
    if not ok:
        raise ValueError("姿态估计可视化编码失败")
    visual_summary = "data:image/jpeg;base64," + base64.b64encode(buffer).decode("utf-8")

    return {
        "success": True,
        "mode": "姿态估计",
        "result": "姿态估计成功",
        "method": method,
        "pose": pose,
        "best_template": best_name,
        "similarity": round(float(score), 4),
        "match_box": [int(px1), int(py1), int(px2), int(py2)],
        "pose_source": "segmentation_mask" if segment_mask is not None else "target_box",
        "segmentation_mask_area": segmentation.get("mask_area"),
        "metric": (
            f"相似度: {score * 100:.1f}% | "
            f"位置: ({pose['x']}, {pose['y']}) | "
            f"RX: {pose['rx']} deg | "
            f"RY: {pose['ry']} deg | "
            f"RZ: {pose['rz']} deg | "
            f"估计方法: {method}"
        ),
        "visual_summary": visual_summary,
    }


def main():
    try:
        payload = {}
        if "--stdin" in sys.argv:
            raw = sys.stdin.read()
            payload = json.loads(raw) if raw.strip() else {}

        image_path = payload.get("image_path") or (sys.argv[1] if len(sys.argv) >= 2 and sys.argv[1] != "--stdin" else DEFAULT_IMAGE)
        template_dir = payload.get("template_dir") or DEFAULT_TEMPLATE_DIR
        mask_suffix = payload.get("mask_suffix") or "_mask.png"
        method = payload.get("method") or "ImageSimilarity"
        target = payload.get("target") or payload.get("box")
        segmentation = payload.get("segmentation") or payload.get("segment_result") or payload.get("segmentResult")

        output(estimate_pose(
            image_path,
            target=target,
            template_dir=template_dir,
            mask_suffix=mask_suffix,
            method=method,
            segmentation=segmentation
        ))
    except Exception as exc:
        output({"success": False, "message": str(exc), "error": str(exc)})


if __name__ == "__main__":
    main()
