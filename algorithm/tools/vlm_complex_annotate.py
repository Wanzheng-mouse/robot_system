#!/usr/bin/env python3
"""
IPRIS 复杂场景自动标注脚本（Agnes 3.0 Flash 多图分轮底座 + 可选本地 SAM3 框提示精修 OBB）

核心机制：
  1. 支持 OpenAI 兼容多模态接口（默认 Agnes 3.0 Flash: https://apihub.agnes-ai.cn/v1, model=agnes-3.0-flash）
  2. 严格按每轮最多 5 张图（batch_size 1..5，默认 5）打包请求，交替注入 image_id 文本与 Base64 图像，防止多图错位
  3. 要求模型直接输出每张图所有目标的 [xmin, ymin, xmax, ymax]（0-1000 归一化）检测框 JSON
  4. 容错解析：自动剥离 Markdown 代码块、纠正颠倒坐标、裁剪越界、过滤退化框、同类别 NMS 去重
  5. 轮次容错：429/5xx/超时指数退避重试；单轮缺失部分图时自动降级单图补跑
  6. 断点续跑：每轮原子写入 _vlm_auto/cache.json 与 progress.json（Windows WinError 5 重试安全）
  7. 默认直接导出标准 YOLO HBB 标签（.txt + classes.txt）；可选开启本地 SAM3 框提示精修为高精度 OBB 旋转框
"""

import os
import sys
import io
import re
import json
import time
import math
import base64
import argparse
import traceback
import urllib.request
import urllib.error
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}

# 为不同类别分配高对比度 BGR 颜色（用于调试叠加图）
PALETTE_BGR = [
    (235, 99, 79),    # Indigo/Blue
    (129, 185, 16),   # Emerald
    (11, 158, 245),   # Amber
    (94, 63, 244),    # Rose
    (246, 92, 139),   # Violet
    (212, 182, 6),    # Cyan
    (22, 115, 249),   # Orange
    (153, 72, 236),   # Pink
]


def atomic_write_json(path: Path, data: dict, retries: int = 8):
    """Windows 安全原子写 JSON：规避前端并发读 progress.json 引发的 [WinError 5] 拒绝访问"""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    last_err = None
    for attempt in range(retries):
        try:
            with open(tmp_path, "w", encoding="utf-8") as f:
                f.write(payload)
            os.replace(str(tmp_path), str(path))
            return
        except PermissionError as e:
            last_err = e
            time.sleep(0.03 * (attempt + 1))
        except OSError as e:
            last_err = e
            time.sleep(0.03 * (attempt + 1))
    # 兜底直接覆写，避免仅因临时文件锁崩溃
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(payload)
    except Exception:
        if last_err:
            raise last_err


def imread_unicode(img_path: Path):
    data = np.fromfile(str(img_path), dtype=np.uint8)
    if data.size == 0:
        return None
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def imwrite_unicode(out_path: Path, img_bgr, ext: str = ".jpg", quality: int = 88):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    params = [int(cv2.IMWRITE_JPEG_QUALITY), quality] if ext.lower() in (".jpg", ".jpeg") else []
    ok, buf = cv2.imencode(ext, img_bgr, params)
    if ok:
        buf.tofile(str(out_path))
    return ok


def encode_image_base64(img_path: Path, max_side: int = 1024, quality: int = 85):
    """读取图片并等比缩放至长边 <= max_side，返回 (data_uri, orig_w, orig_h)"""
    with Image.open(img_path if isinstance(img_path, io.BytesIO) else str(img_path)) as im:
        im = im.convert("RGB")
        orig_w, orig_h = im.size
        scale = min(1.0, float(max_side) / float(max(orig_w, orig_h))) if max_side > 0 else 1.0
        if scale < 1.0:
            new_w = max(1, int(round(orig_w * scale)))
            new_h = max(1, int(round(orig_h * scale)))
            im = im.resize((new_w, new_h), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=quality)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{b64}", orig_w, orig_h


def reference_mosaic(tiles, class_names):
    if not 2 <= len(tiles) <= 16:
        raise ValueError("拼图需要 2–16 张示意图")
    cols = math.ceil(math.sqrt(len(tiles)))
    rows = math.ceil(len(tiles) / cols)
    side = 1536 // cols
    sheet = Image.new("RGB", (cols * side, rows * side), "#e2e8f0")
    draw = ImageDraw.Draw(sheet)
    legend, keys = [], []
    for i, tile in enumerate(tiles):
        if tile["label"] not in class_names:
            raise ValueError("拼图类别不在所选目标中")
        x, y = i % cols * side, i // cols * side
        with Image.open(io.BytesIO(base64.b64decode(tile["png"], validate=True))) as im:
            im.thumbnail((side - 12, side - 48), Image.Resampling.LANCZOS)
            sheet.paste(im.convert("RGB"), (x + (side - im.width) // 2, y + (side - 36 - im.height) // 2))
        draw.rectangle((x + 2, y + side - 36, x + side - 3, y + side - 3), fill="#1e293b")
        # Scale the built-in font without depending on installed system fonts.
        number = Image.new("L", (24, 16))
        ImageDraw.Draw(number).text((1, 0), str(i + 1), font=ImageFont.load_default(), fill=255)
        stamp = number.resize((48, 32))
        sheet.paste("white", (x + 10, y + side - 36, x + 58, y + side - 4), stamp)
        legend.append(f"{i+1}={tile['label']}")
        keys.append([tile["label"], tile["hash"]])
    out = io.BytesIO()
    sheet.save(out, format="JPEG", quality=92)
    uri = "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode("ascii")
    prompt = "【仅供参考，不输出检测框】下图为工件样例拼图，按从左到右、从上到下的格子编号对应类别：" + "；".join(legend)
    return uri, prompt, ["mosaic-v1", keys]


def build_prompt_text(class_names, scene_hint: str, image_ids):
    cls_str = ", ".join(class_names)
    hint_block = f"\n场景补充说明：{scene_hint.strip()}" if scene_hint and scene_hint.strip() else ""
    ids_str = ", ".join(image_ids)
    return (
        "你是一个高精度的工业视觉目标检测标注专家。请仔细分析下面按顺序给出的每一张图片，"
        "找出所有属于以下目标类别的物体并输出紧贴物体边缘的矩形检测框。\n"
        f"目标类别白名单（label 必须严格取自以下列表）：[{cls_str}]{hint_block}\n"
        f"本轮共有 {len(image_ids)} 张图片，编号依次为：{ids_str}。\n"
        "请严格按照以下 JSON 格式输出（不要输出任何解释文字或额外文本）：\n"
        "{\n"
        '  "results": [\n'
        "    {\n"
        '      "image_id": "img_0",\n'
        '      "boxes": [\n'
        '        {"label": "类别名", "box_2d": [xmin, ymin, xmax, ymax]}\n'
        "      ]\n"
        "    }\n"
        "  ]\n"
        "}\n"
        "重要约束：\n"
        "1. 必须为本轮的每一张图片（" + ids_str + "）都输出一条记录；如果某张图没有目标，该图的 boxes 输出空数组 []。\n"
        "2. box_2d 必须为 [xmin, ymin, xmax, ymax]，采用 0 到 1000 的归一化整数坐标（0 表示最左/最上，1000 表示最右/最下）。\n"
        "3. 每个目标只输出一个最紧贴的框，避免重复框和背景误检。"
    )


def call_vlm_chat(base_url: str, api_key: str, model: str, content_items: list, timeout: int = 120):
    """使用标准库 urllib 调用 OpenAI 兼容 /chat/completions 接口"""
    url = base_url.rstrip("/")
    if not url.endswith("/chat/completions"):
        url = f"{url}/chat/completions"

    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": "You are a precise object detection annotation engine. Always respond with valid JSON only."
            },
            {
                "role": "user",
                "content": content_items
            }
        ],
        "temperature": 0.1,
        "max_tokens": 4096
    }

    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw)
            choices = data.get("choices") or []
            if not choices:
                raise RuntimeError(f"模型未返回 choices: {raw[:300]}")
            msg = choices[0].get("message") or {}
            content = msg.get("content", "")
            if isinstance(content, list):
                parts = []
                for p in content:
                    if isinstance(p, dict) and p.get("type") == "text":
                        parts.append(str(p.get("text", "")))
                content = "\n".join(parts)
            return str(content)
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code}: {err_body or e.reason}")
    except urllib.error.URLError as e:
        raise RuntimeError(f"网络请求失败: {e.reason}")


def extract_json_object(text: str):
    """从 VLM 文本输出中容错提取 JSON 对象/数组"""
    cleaned = (text or "").strip()
    # 剥离 ```json ... ``` 代码块
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()

    try:
        return json.loads(cleaned)
    except Exception:
        pass

    # 尝试定位最外层 { ... } 或 [ ... ]
    first_obj = cleaned.find("{")
    last_obj = cleaned.rfind("}")
    if first_obj != -1 and last_obj > first_obj:
        try:
            return json.loads(cleaned[first_obj:last_obj + 1])
        except Exception:
            pass

    first_arr = cleaned.find("[")
    last_arr = cleaned.rfind("]")
    if first_arr != -1 and last_arr > first_arr:
        try:
            return json.loads(cleaned[first_arr:last_arr + 1])
        except Exception:
            pass

    raise ValueError(f"无法解析模型返回的 JSON：{cleaned[:240]}")


def match_class_id(raw_label: str, class_names: list):
    """将模型输出的 label 映射到白名单 class_id（支持大小写与子串容错）"""
    if not raw_label:
        return None
    clean = str(raw_label).strip().lower()
    # 精确匹配
    for idx, name in enumerate(class_names):
        if name.strip().lower() == clean:
            return idx
    # 去空格/下划线匹配
    norm_clean = re.sub(r"[\s_\-]+", "", clean)
    for idx, name in enumerate(class_names):
        if re.sub(r"[\s_\-]+", "", name.strip().lower()) == norm_clean:
            return idx
    # 包含匹配（仅当唯一命中）
    hits = [idx for idx, name in enumerate(class_names) if name.strip().lower() in clean or clean in name.strip().lower()]
    if len(hits) == 1:
        return hits[0]
    # 若仅定义了 1 个类别且模型输出了泛化词（object/target），兜底映射到 0
    if len(class_names) == 1 and clean in ("object", "target", "item", "workpiece", "目标", "工件"):
        return 0
    return None


def compute_iou(a, b):
    ix1 = max(a[0], b[0])
    iy1 = max(a[1], b[1])
    ix2 = min(a[2], b[2])
    iy2 = min(a[3], b[3])
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(0.0, (b[2] - b[0]) * (b[3] - b[1]))
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def normalize_and_filter_boxes(raw_boxes: list, class_names: list, nms_iou: float = 0.65):
    """解析、归一化(0-1)、过滤退化框并执行同类别 NMS 去重"""
    parsed = []
    for item in raw_boxes or []:
        if not isinstance(item, dict):
            continue
        label = item.get("label") or item.get("class") or item.get("name") or item.get("category") or ""
        cls_id = match_class_id(label, class_names)
        if cls_id is None:
            continue

        coords = item.get("box_2d") or item.get("bbox") or item.get("box") or item.get("coordinates")
        if not isinstance(coords, (list, tuple)) or len(coords) < 4:
            continue
        try:
            c0, c1, c2, c3 = [float(coords[i]) for i in range(4)]
        except Exception:
            continue

        # 兼容 0..1 与 0..1000 两种尺度
        max_val = max(abs(c0), abs(c1), abs(c2), abs(c3))
        if max_val <= 1.05:
            x1, y1, x2, y2 = c0, c1, c2, c3
        else:
            x1, y1, x2, y2 = c0 / 1000.0, c1 / 1000.0, c2 / 1000.0, c3 / 1000.0

        # 纠正颠倒并裁剪到 [0, 1]
        x1, x2 = min(x1, x2), max(x1, x2)
        y1, y2 = min(y1, y2), max(y1, y2)
        x1 = max(0.0, min(1.0, x1))
        y1 = max(0.0, min(1.0, y1))
        x2 = max(0.0, min(1.0, x2))
        y2 = max(0.0, min(1.0, y2))

        bw = x2 - x1
        bh = y2 - y1
        area = bw * bh
        # 过滤过小噪点框与异常全图框
        if bw < 0.01 or bh < 0.01 or area > 0.95:
            continue

        parsed.append({
            "class_id": cls_id,
            "class_name": class_names[cls_id],
            "box": [round(x1, 6), round(y1, 6), round(x2, 6), round(y2, 6)],
            "area": area
        })

    # 同类别 NMS 去重（按面积从大到小保留主框）
    kept = []
    for cls_id in sorted(set(p["class_id"] for p in parsed)):
        cls_items = sorted([p for p in parsed if p["class_id"] == cls_id], key=lambda x: x["area"], reverse=True)
        selected = []
        for cand in cls_items:
            if any(compute_iou(cand["box"], prev["box"]) >= nms_iou for prev in selected):
                continue
            selected.append(cand)
        kept.extend(selected)

    result = []
    for idx, item in enumerate(kept):
        x1, y1, x2, y2 = item["box"]
        cx = round((x1 + x2) / 2.0, 6)
        cy = round((y1 + y2) / 2.0, 6)
        w = round(x2 - x1, 6)
        h = round(y2 - y1, 6)
        result.append({
            "box_id": idx,
            "class_id": item["class_id"],
            "class_name": item["class_name"],
            "box": item["box"],  # [x1, y1, x2, y2] 0..1
            "yolo_hbb": f"{item['class_id']} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}",
            "yolo_obb": None,
            "obb_points": None,
            "removed": False
        })
    return result


def parse_round_response(raw_text: str, image_ids: list, class_names: list, nms_iou: float, strict_ids=False):
    """解析一轮（最多 5 张）的 JSON 返回，返回 dict: image_id -> list[box_dict]"""
    obj = extract_json_object(raw_text)
    entries = []
    if isinstance(obj, dict):
        if isinstance(obj.get("results"), list):
            entries = obj["results"]
        elif isinstance(obj.get("images"), list):
            entries = obj["images"]
        else:
            # 兼容直接以 {"img_0": [...], "img_1": [...]} 形式返回
            for iid in image_ids:
                if iid in obj and isinstance(obj[iid], list):
                    entries.append({"image_id": iid, "boxes": obj[iid]})
    elif isinstance(obj, list):
        entries = obj

    by_id = {}
    for idx, entry in enumerate(entries):
        if not isinstance(entry, dict):
            continue
        iid = str(entry.get("image_id") or entry.get("id") or "").strip()
        if strict_ids and iid not in image_ids:
            continue
        if not iid and idx < len(image_ids):
            iid = image_ids[idx]
        if iid not in image_ids:
            # 容错匹配数字索引，例如 "0" -> "img_0"
            m = re.search(r"(\d+)", iid)
            if m:
                cand = f"img_{m.group(1)}"
                if cand in image_ids:
                    iid = cand
        if iid in image_ids:
            raw_boxes = entry.get("boxes") or entry.get("detections") or entry.get("objects") or []
            by_id[iid] = normalize_and_filter_boxes(raw_boxes, class_names, nms_iou=nms_iou)
    return by_id


def refine_boxes_with_sam(img_bgr, boxes: list, sam_model):
    """可选：使用本地 SAM3/SAM 权重对 Agnes 粗框做 Box-Prompt 精分割，提取 OBB 旋转框"""
    if not boxes or sam_model is None:
        return boxes
    h, w = img_bgr.shape[:2]
    pixel_boxes = []
    for b in boxes:
        x1, y1, x2, y2 = b["box"]
        # 外扩 3% 边距防止粗框轻微裁边
        pad_x = (x2 - x1) * 0.03
        pad_y = (y2 - y1) * 0.03
        px1 = max(0, int(round((x1 - pad_x) * w)))
        py1 = max(0, int(round((y1 - pad_y) * h)))
        px2 = min(w - 1, int(round((x2 + pad_x) * w)))
        py2 = min(h - 1, int(round((y2 + pad_y) * h)))
        pixel_boxes.append([px1, py1, px2, py2])

    try:
        preds = sam_model.predict(img_bgr, bboxes=pixel_boxes, verbose=False)
        if not preds or preds[0].masks is None:
            return boxes
        masks_data = preds[0].masks.data.cpu().numpy()
        for i, b in enumerate(boxes):
            if i >= len(masks_data):
                break
            mask_bin = (masks_data[i] > 0.5).astype(np.uint8)
            if mask_bin.shape[0] != h or mask_bin.shape[1] != w:
                mask_bin = cv2.resize(mask_bin, (w, h), interpolation=cv2.INTER_NEAREST)
            contours, _ = cv2.findContours(mask_bin, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if not contours:
                continue
            largest = max(contours, key=cv2.contourArea)
            if cv2.contourArea(largest) < 25:
                continue
            rect = cv2.minAreaRect(largest)
            pts = cv2.boxPoints(rect)  # 4x2
            norm_pts = []
            for px, py in pts:
                nx = max(0.0, min(1.0, float(px) / float(w)))
                ny = max(0.0, min(1.0, float(py) / float(h)))
                norm_pts.append([round(nx, 6), round(ny, 6)])
            coords_str = " ".join(f"{pt[0]:.6f} {pt[1]:.6f}" for pt in norm_pts)
            b["obb_points"] = norm_pts
            b["yolo_obb"] = f"{b['class_id']} {coords_str}"
            # 同时更新紧致外接 HBB
            xs = [pt[0] for pt in norm_pts]
            ys = [pt[1] for pt in norm_pts]
            nx1, nx2, ny1, ny2 = min(xs), max(xs), min(ys), max(ys)
            b["box"] = [round(nx1, 6), round(ny1, 6), round(nx2, 6), round(ny2, 6)]
            b["yolo_hbb"] = f"{b['class_id']} {(nx1 + nx2)/2:.6f} {(ny1 + ny2)/2:.6f} {(nx2 - nx1):.6f} {(ny2 - ny1):.6f}"
    except Exception:
        # 精修失败时保留原始 Agnes 检测框，不中断整批任务
        pass
    return boxes


def draw_debug_overlay(img_bgr, boxes: list, use_obb: bool = False):
    """绘制高可读性检测框调试图（彩色框 + 类别名 + 框编号）"""
    vis = img_bgr.copy()
    h, w = vis.shape[:2]
    thickness = max(2, int(round(min(h, w) / 280.0)))
    font_scale = max(0.48, min(0.85, min(h, w) / 900.0))

    for b in boxes:
        if b.get("removed"):
            continue
        cls_id = int(b.get("class_id", 0))
        color = PALETTE_BGR[cls_id % len(PALETTE_BGR)]
        label_text = f"#{b.get('box_id', 0) + 1} {b.get('class_name', cls_id)}"

        if use_obb and b.get("obb_points"):
            pts = np.array([[int(round(p[0] * w)), int(round(p[1] * h))] for p in b["obb_points"]], dtype=np.int32)
            cv2.polylines(vis, [pts], isClosed=True, color=color, thickness=thickness)
            tx, ty = int(pts[:, 0].min()), max(18, int(pts[:, 1].min()) - 6)
        else:
            x1, y1, x2, y2 = b["box"]
            px1, py1 = int(round(x1 * w)), int(round(y1 * h))
            px2, py2 = int(round(x2 * w)), int(round(y2 * h))
            cv2.rectangle(vis, (px1, py1), (px2, py2), color, thickness)
            tx, ty = px1, max(18, py1 - 6)

        (tw, th), _ = cv2.getTextSize(label_text, cv2.FONT_HERSHEY_SIMPLEX, font_scale, 2)
        cv2.rectangle(vis, (tx, max(0, ty - th - 6)), (min(w, tx + tw + 8), ty + 4), color, -1)
        cv2.putText(vis, label_text, (tx + 4, ty - 2), cv2.FONT_HERSHEY_SIMPLEX, font_scale, (255, 255, 255), 1, cv2.LINE_AA)

    return vis


def export_yolo_labels(batch_dir: Path, items: list, class_names: list, box_format: str):
    """根据最终 items（跳过 removed 或整图 excluded）写入每张图对应的 .txt 及批次 classes.txt"""
    use_obb = (box_format == "obb")
    exported_files = 0
    exported_boxes = 0

    for item in items:
        rel_path = item.get("rel_path") or item.get("filename")
        img_path = batch_dir / rel_path
        txt_path = img_path.with_suffix(".txt")
        if item.get("excluded") or item.get("status") == "failed":
            if txt_path.exists():
                try:
                    txt_path.unlink()
                except Exception:
                    pass
            continue

        lines = []
        for b in item.get("boxes") or []:
            if b.get("removed"):
                continue
            if use_obb and b.get("yolo_obb"):
                lines.append(b["yolo_obb"])
            elif use_obb:
                # HBB 4 角点转轴对齐 OBB（兼容 OARS-net / YOLO-OBB 训练）
                x1, y1, x2, y2 = b["box"]
                lines.append(f"{b['class_id']} {x1:.6f} {y1:.6f} {x2:.6f} {y1:.6f} {x2:.6f} {y2:.6f} {x1:.6f} {y2:.6f}")
            else:
                lines.append(b["yolo_hbb"])

        if lines:
            with open(txt_path, "w", encoding="utf-8") as f:
                f.write("\n".join(lines) + "\n")
            exported_files += 1
            exported_boxes += len(lines)
        else:
            # 负样本（无目标）：写空 txt 或清理旧 txt
            with open(txt_path, "w", encoding="utf-8") as f:
                f.write("")

    with open(batch_dir / "classes.txt", "w", encoding="utf-8") as f:
        f.write("\n".join(class_names) + "\n")

    return exported_files, exported_boxes


def collect_batch_images(batch_dir: Path):
    """收集批次根目录及 1 级类别子目录中的原始图片（跳过 _sam3_auto / _vlm_auto / _mosaic）"""
    found = []
    for entry in sorted(batch_dir.iterdir()):
        if entry.name.startswith("_"):
            continue
        if entry.is_file() and entry.suffix.lower() in IMAGE_EXTS:
            found.append((entry.name, entry))
        elif entry.is_dir():
            for sub in sorted(entry.iterdir()):
                if sub.is_file() and sub.suffix.lower() in IMAGE_EXTS:
                    rel = f"{entry.name}/{sub.name}"
                    found.append((rel, sub))
    return found


def run_job(cfg: dict):
    batch_dir = Path(cfg["batch_dir"])
    out_dir = batch_dir / "_vlm_auto"
    debug_dir = out_dir / "debug"
    progress_path = out_dir / "progress.json"
    report_path = out_dir / "report.json"
    cache_path = out_dir / "cache.json"
    out_dir.mkdir(parents=True, exist_ok=True)
    debug_dir.mkdir(parents=True, exist_ok=True)

    base_url = str(cfg.get("base_url") or "https://apihub.agnes-ai.cn/v1").strip()
    api_key = str(cfg.get("api_key") or "").strip()
    model_name = str(cfg.get("model") or "agnes-3.0-flash").strip()
    class_names = [str(c).strip() for c in (cfg.get("class_names") or []) if str(c).strip()]
    if not class_names:
        class_names = ["target"]
    scene_hint = str(cfg.get("scene_hint") or "").strip()
    references = cfg.get("references") or []
    if len(references) > 4:
        raise ValueError("每轮最多 4 张参考图，至少留 1 张待标注图")
    round_size = max(1, min(5 - len(references), int(cfg.get("round_size") or 5)))
    max_side = max(320, min(2048, int(cfg.get("max_side") or 1024)))
    request_delay = max(0.0, min(10.0, float(cfg.get("request_delay") if cfg.get("request_delay") is not None else 0.8)))
    nms_iou = max(0.2, min(0.95, float(cfg.get("nms_iou") or 0.65)))
    box_format = "obb" if str(cfg.get("box_format") or "hbb").lower() == "obb" else "hbb"
    use_sam_refine = bool(cfg.get("use_sam_refine", False))
    sam_weights_path = str(cfg.get("sam_weights_path") or "").strip()
    resume = bool(cfg.get("resume", True))
    mock_mode = bool(cfg.get("mock_mode", False))

    started_at = time.time()
    images = collect_batch_images(batch_dir)
    total_images = len(images)

    completed_rounds = []
    def write_progress(status, phase, current, total, current_round, total_rounds, message, detected_boxes=0):
        pct = round((current / total) * 100.0, 1) if total > 0 else 0.0
        atomic_write_json(progress_path, {
            "status": status,
            "phase": phase,
            "current": current,
            "total": total,
            "percent": pct,
            "current_round": current_round,
            "total_rounds": total_rounds,
            "round_size": round_size,
            "completed_rounds": completed_rounds,
            "preview_run": str(started_at),
            "detected_boxes": detected_boxes,
            "message": message,
            "model": model_name,
            "elapsed_sec": round(time.time() - started_at, 1)
        })

    if total_images == 0:
        write_progress("failed", "init", 0, 0, 0, 0, "当前批次未找到任何原始图像")
        print(json.dumps({"success": False, "error": "当前批次未找到任何原始图像"}, ensure_ascii=False))
        return 1

    ref_items, ref_keys = [], []
    for ref in references:
        if "tiles" in ref:
            uri, prompt, key = reference_mosaic(ref["tiles"], class_names)
            ref_keys.append(key)
            ref_items.extend([{"type": "text", "text": prompt},
                              {"type": "image_url", "image_url": {"url": uri}}])
            continue
        if ref["label"] not in class_names:
            raise ValueError("参考图类别不在所选目标中")
        raw = base64.b64decode(ref["png"], validate=True)
        uri, _, _ = encode_image_base64(io.BytesIO(raw), max_side=max_side)
        ref_keys.append([ref["label"], ref["hash"]])
        ref_items.extend([
            {"type": "text", "text": "【仅供参考，不输出检测框】类别：" + ref["label"]},
            {"type": "image_url", "image_url": {"url": uri}}
        ])
    context = dict(references=ref_keys, model=model_name, scene=scene_hint, endpoint=base_url,
                   format=box_format, refine=use_sam_refine, nms=nms_iou, size=max_side, mock=mock_mode,
                   workpieces=cfg.get("workpieces", []))

    # 加载断点续跑缓存
    cache_map = {}
    if resume and cache_path.exists():
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict) and loaded.get("class_names") == class_names and loaded.get("context") == context:
                    cache_map = {k: v for k,v in (loaded.get("items") or {}).items()
                                 if not v.get("error") and not v.get("failed")}
        except Exception:
            cache_map = {}

    pending = [(rel, p) for (rel, p) in images if rel not in cache_map]
    total_rounds = max(1, math.ceil(len(pending) / round_size)) if pending else 0
    done_count = total_images - len(pending)
    total_boxes = sum(len((cache_map[r].get("boxes") or [])) for r in cache_map)

    write_progress(
        "running", "packing", done_count, total_images, 0, total_rounds,
        f"共 {total_images} 张图（已缓存 {done_count} 张），待执行 {total_rounds} 轮（每轮最多 {round_size} 张）",
        total_boxes
    )

    # 可选加载本地 SAM3 精修模型
    sam_model = None
    if use_sam_refine and sam_weights_path and os.path.exists(sam_weights_path):
        try:
            write_progress("running", "refine", done_count, total_images, 0, total_rounds, "正在加载本地 SAM 分割模型用于 OBB 精修...", total_boxes)
            from ultralytics import SAM
            sam_model = SAM(sam_weights_path)
        except Exception:
            sam_model = None

    def infer_subset(subset_items, round_idx_label):
        """对 subset_items（1..5 张）发起一次 Agnes 3.0 Flash 多图请求"""
        if mock_mode:
            mock_out = {}
            for idx, (rel, _) in enumerate(subset_items):
                iid = f"img_{idx}"
                cid = idx % len(class_names)
                mock_out[iid] = normalize_and_filter_boxes(
                    [{"label": class_names[cid], "box_2d": [220, 220, 740, 740]}],
                    class_names,
                    nms_iou=nms_iou
                )
            return mock_out, None

        image_ids = [f"img_{i}" for i in range(len(subset_items))]
        if len(references) + len(image_ids) > 5:
            raise ValueError("Agnes 单轮合计不能超过 5 张图片")
        content_items = list(ref_items)
        if references:
            content_items.append({"type":"text","text":"以上图片仅展示各类别的外观。仅标注下方带 img_ 编号的图片，严格原样返回 image_id。"})
        content_items.append({"type": "text", "text": build_prompt_text(class_names, scene_hint, image_ids)})
        for idx, (rel, img_path) in enumerate(subset_items):
            data_uri, ow, oh = encode_image_base64(img_path, max_side=max_side)
            content_items.append({"type": "text", "text": f"【img_{idx}】文件：{Path(rel).name}（原始尺寸 {ow}x{oh}）"})
            content_items.append({"type": "image_url", "image_url": {"url": data_uri}})

        last_err = None
        for attempt in range(3):
            try:
                raw_text = call_vlm_chat(base_url, api_key, model_name, content_items)
                parsed = parse_round_response(raw_text, image_ids, class_names, nms_iou=nms_iou, strict_ids=bool(references))
                return parsed, None
            except Exception as e:
                last_err = str(e)
                if attempt < 2:
                    time.sleep(2.0 * (attempt + 1))
        return {}, last_err

    # 按每轮最多 round_size（默认 5）张迭代执行
    for r_idx in range(total_rounds):
        chunk = pending[r_idx * round_size : (r_idx + 1) * round_size]
        round_no = r_idx + 1
        write_progress(
            "running", "vlm_infer", done_count, total_images, round_no, total_rounds,
            f"正在执行第 {round_no}/{total_rounds} 轮（本轮 {len(chunk)} 张）· 调用 {model_name}...",
            total_boxes
        )

        round_map, round_err = infer_subset(chunk, f"R{round_no}")

        # 缺失图片自动降级单图补跑
        for idx, (rel, img_path) in enumerate(chunk):
            iid = f"img_{idx}"
            if iid not in round_map:
                write_progress(
                    "running", "vlm_infer", done_count, total_images, round_no, total_rounds,
                    f"第 {round_no}/{total_rounds} 轮单图补跑：{Path(rel).name}...",
                    total_boxes
                )
                single_map, single_err = infer_subset([(rel, img_path)], f"R{round_no}-S{idx}")
                if "img_0" in single_map:
                    round_map[iid] = single_map["img_0"]
                else:
                    round_map[iid] = None
                    if not round_err:
                        round_err = single_err

        # 本轮解析后绘制调试图并原子写入缓存
        write_progress(
            "running", "postprocess", done_count, total_images, round_no, total_rounds,
            f"第 {round_no}/{total_rounds} 轮完成推理，正在整理检测框与调试预览图...",
            total_boxes
        )
        for idx, (rel, img_path) in enumerate(chunk):
            iid = f"img_{idx}"
            boxes = round_map.get(iid)
            img_bgr = imread_unicode(img_path)
            if boxes is None or img_bgr is None:
                cache_map[rel] = {
                    "rel_path": rel,
                    "filename": Path(rel).name,
                    "status": "failed",
                    "error": round_err or "未能解析模型返回或图像读取失败",
                    "boxes": [],
                    "box_count": 0,
                    "excluded": False,
                    "debug_file": ""
                }
            else:
                if use_sam_refine and sam_model is not None and boxes:
                    boxes = refine_boxes_with_sam(img_bgr, boxes, sam_model)
                safe_dbg = re.sub(r"[^a-zA-Z0-9._\-]", "_", rel) + ".jpg"
                vis = draw_debug_overlay(img_bgr, boxes, use_obb=(box_format == "obb" and use_sam_refine))
                imwrite_unicode(debug_dir / safe_dbg, vis, ext=".jpg")
                cache_map[rel] = {
                    "rel_path": rel,
                    "filename": Path(rel).name,
                    "status": "passed" if len(boxes) > 0 else "empty",
                    "error": "",
                    "boxes": boxes,
                    "box_count": len(boxes),
                    "excluded": False,
                    "debug_file": safe_dbg
                }
                total_boxes += len(boxes)
            done_count += 1

        # 原子持久化缓存（断点续跑）
        atomic_write_json(cache_path, {
            "context": context,
            "model": model_name,
            "class_names": class_names,
            "box_format": box_format,
            "items": cache_map
        })

        # Publish a read-only snapshot only after the round's debug files and cache are committed.
        completed_rounds.append([
            {key: cache_map[rel][key] for key in ("rel_path", "debug_file", "box_count", "status")}
            for rel, _ in chunk
        ])
        write_progress("running", "round_ready", done_count, total_images, round_no, total_rounds,
                       f"第 {round_no}/{total_rounds} 轮结果已就绪", total_boxes)
        if round_no < total_rounds and request_delay > 0 and not mock_mode:
            time.sleep(request_delay)

    # 汇总报告并导出 YOLO 标签
    write_progress("running", "export", done_count, total_images, total_rounds, total_rounds, "正在导出 YOLO 标签与 classes.txt...", total_boxes)

    ordered_items = [cache_map[rel] for (rel, _) in images if rel in cache_map]
    exported_files, exported_boxes = export_yolo_labels(batch_dir, ordered_items, class_names, box_format)

    passed_count = sum(1 for it in ordered_items if it.get("status") == "passed" and not it.get("excluded"))
    empty_count = sum(1 for it in ordered_items if it.get("status") == "empty" and not it.get("excluded"))
    failed_count = sum(1 for it in ordered_items if it.get("status") == "failed")
    class_counts = {c: 0 for c in class_names}
    for it in ordered_items:
        if it.get("excluded"):
            continue
        for b in it.get("boxes") or []:
            if not b.get("removed"):
                cn = b.get("class_name")
                if cn in class_counts:
                    class_counts[cn] += 1

    report = {
        "mode": "vlm_complex",
        "references": ref_keys,
        "workpieces": cfg.get("workpieces", []),
        "model": model_name,
        "base_url": base_url,
        "box_format": box_format,
        "use_sam_refine": use_sam_refine,
        "round_size": round_size,
        "class_names": class_names,
        "summary": {
            "total": total_images,
            "passed": passed_count,
            "empty": empty_count,
            "failed": failed_count,
            "exported_files": exported_files,
            "exported_boxes": exported_boxes,
            "class_counts": class_counts,
            "elapsed_sec": round(time.time() - started_at, 1)
        },
        "items": ordered_items
    }
    atomic_write_json(report_path, report)
    write_progress(
        "completed", "completed", total_images, total_images, total_rounds, total_rounds,
        f"复杂场景自动标注完成：成功 {passed_count} 张（共 {exported_boxes} 个目标框），无目标 {empty_count} 张，失败 {failed_count} 张",
        exported_boxes
    )
    print(json.dumps({"success": True, "summary": report["summary"]}, ensure_ascii=False))
    return 0


def test_connection(cfg: dict):
    """快速测试 Agnes / OpenAI 兼容节点连通性"""
    base_url = str(cfg.get("base_url") or "https://apihub.agnes-ai.cn/v1").strip()
    api_key = str(cfg.get("api_key") or "").strip()
    model_name = str(cfg.get("model") or "agnes-3.0-flash").strip()
    t0 = time.time()
    try:
        reply = call_vlm_chat(
            base_url,
            api_key,
            model_name,
            [{"type": "text", "text": "Reply with ONLY the JSON object: {\"ok\": true}"}],
            timeout=25
        )
        print(json.dumps({
            "success": True,
            "model": model_name,
            "base_url": base_url,
            "latency_ms": int((time.time() - t0) * 1000),
            "reply_preview": reply.strip()[:120]
        }, ensure_ascii=False))
        return 0
    except Exception as e:
        print(json.dumps({
            "success": False,
            "model": model_name,
            "base_url": base_url,
            "error": str(e)
        }, ensure_ascii=False))
        return 1


def main():
    parser = argparse.ArgumentParser(description="IPRIS VLM Complex Scene Auto Annotator (Agnes 3.0 Flash)")
    parser.add_argument("--config", required=True, help="JSON config file path")
    parser.add_argument("--test", action="store_true", help="Test VLM API connectivity only")
    args = parser.parse_args()

    try:
        with open(args.config, "r", encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception as e:
        print(json.dumps({"success": False, "error": f"读取配置失败: {e}"}, ensure_ascii=False))
        sys.exit(1)

    if args.test:
        sys.exit(test_connection(cfg))

    try:
        sys.exit(run_job(cfg))
    except Exception as e:
        err_msg = f"{e}\n{traceback.format_exc()[-500:]}"
        try:
            batch_dir = Path(cfg["batch_dir"])
            atomic_write_json(batch_dir / "_vlm_auto" / "progress.json", {
                "status": "failed",
                "phase": "error",
                "message": str(e),
                "error": err_msg
            })
        except Exception:
            pass
        print(json.dumps({"success": False, "error": str(e)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
