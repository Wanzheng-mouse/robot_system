"""
合成彩色 + 深度抓帧（无硬件）

用法: python sim_depth.py '<JSON>'
  {"colorPath":"...jpg","depthPath":"...png","seed":42,"noiseMm":0.8}

生成 640x480 场景：背景渐变 + 一个方块目标；深度为平面 450mm + 目标 380mm。
"""
import json
import os
import sys
import traceback
from datetime import datetime, timezone

import cv2
import numpy as np


def depth_quality(depth_mm, max_depth):
    valid = (depth_mm > 0) & (depth_mm < max_depth)
    valid_ratio = float(valid.mean())
    values = depth_mm[valid].astype(np.float64)
    depth_f = depth_mm.astype(np.float32)
    med = cv2.medianBlur(depth_f, 5)
    noise = float(np.median(np.abs(depth_f[valid] - med[valid]))) if valid.sum() > 10 else None
    return {
        "validRatio": valid_ratio,
        "holes": 1.0 - valid_ratio,
        "minMm": float(np.percentile(values, 5)) if values.size else None,
        "medianMm": float(np.median(values)) if values.size else None,
        "maxMm": float(np.percentile(values, 95)) if values.size else None,
        "noiseMm": noise
    }


def main():
    try:
        payload = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
        color_path = payload.get("colorPath")
        depth_path = payload.get("depthPath")
        seed = int(payload.get("seed", 42))
        noise_mm = float(payload.get("noiseMm", 0.8))
        max_depth = float(payload.get("maxDepthMm", 3000))
        if not color_path or not depth_path:
            raise ValueError("缺少输出路径")

        captured_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        rng = np.random.default_rng(seed)
        w, h = 640, 480

        # 默认内参（与标定/抓取约定一致）
        fx = float(payload.get("fx", 600.0)); fy = float(payload.get("fy", 600.0))
        cx_in = float(payload.get("cx", 320.0)); cy_in = float(payload.get("cy", 240.0))

        # 可选：把已知基座系目标点经给定外参投影到该视角（两视角同目标、不同投影）
        target_base = payload.get("targetBaseMm")
        extrinsics = payload.get("extrinsics")
        projected = None
        if target_base and extrinsics:
            T = np.asarray(extrinsics, dtype=np.float64)
            p = np.asarray(target_base, dtype=np.float64)
            if p.shape[0] == 3:
                p = np.append(p, 1.0)
            p_cam = np.linalg.inv(T) @ p
            z_cam = float(p_cam[2])
            if z_cam <= 0 or z_cam >= max_depth:
                projected = {"rendered": False, "reason": "TARGET_OUT_OF_CAMERA", "zCamMm": z_cam}
            else:
                u = int(round(fx * p_cam[0] / z_cam + cx_in))
                v = int(round(fy * p_cam[1] / z_cam + cy_in))
                projected = {"rendered": True, "pixel": [u, v], "zCamMm": round(z_cam, 3)}

        # 彩色：渐变背景 + 目标方块
        yy, xx = np.mgrid[0:h, 0:w]
        color = np.zeros((h, w, 3), dtype=np.uint8)
        color[..., 0] = np.clip(40 + xx * 0.25, 0, 255)
        color[..., 1] = np.clip(60 + yy * 0.20, 0, 255)
        color[..., 2] = np.clip(100 + (xx + yy) * 0.12, 0, 255)

        # 目标位置：可选投影指定，否则保持原固定方块（兼容既有回归）
        half = 50
        if projected and projected.get("rendered"):
            cx, cy = projected["pixel"][0], projected["pixel"][1]
            z_obj = projected["zCamMm"]
        else:
            cx, cy = 320, 260
            z_obj = 380.0
        x0 = max(0, cx - half); x1 = min(w, cx + half + 1)
        y0 = max(0, cy - half); y1 = min(h, cy + half + 1)

        cv2.rectangle(color, (x0, y0), (x1, y1), (30, 180, 90), -1)
        cv2.circle(color, (cx, cy), 26, (220, 220, 60), -1)

        # 深度：平面 450mm，目标 380mm
        depth = np.full((h, w), 450.0, dtype=np.float32)
        depth[y0:y1, x0:x1] = float(z_obj)
        depth += rng.normal(0, noise_mm, size=(h, w)).astype(np.float32)

        # 空洞 3%
        holes = rng.random((h, w)) < 0.03
        depth[holes] = 0

        quality = depth_quality(depth, max_depth)

        os.makedirs(os.path.dirname(color_path), exist_ok=True)
        ok, buf = cv2.imencode(".jpg", color, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        if not ok:
            raise RuntimeError("彩色编码失败")
        with open(color_path, "wb") as fh:
            fh.write(buf.tobytes())

        depth_png = np.clip(depth, 0, 65535).astype(np.uint16)
        if not cv2.imwrite(depth_path, depth_png):
            raise RuntimeError("深度写入失败")

        intrinsics = {
            "fx": 600.0, "fy": 600.0, "cx": 320.0, "cy": 240.0,
            "width": w, "height": h, "D": [0, 0, 0, 0, 0]
        }
        print(json.dumps({
            "success": True,
            "intrinsics": intrinsics,
            "quality": quality,
            "depthScaleMm": 1.0,
            "simulated": True,
            "capturedAt": captured_at,
            "clock": "utc"
        }, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
