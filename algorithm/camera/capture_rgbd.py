"""
RealSense 彩色 + 深度抓帧（对齐）

用法: python capture_rgbd.py '<JSON>'
  {"serial":"...", "colorPath":"...jpg", "depthPath":"...png", "maxDepthMm":3000}

输出 JSON:
  {"success":true,"intrinsics":{...},"quality":{...},"depthScaleMm":1.0}
"""
import json
import os
import sys
import traceback
from datetime import datetime, timezone

import cv2
import numpy as np

try:
    import pyrealsense2 as rs
except ImportError:
    rs = None


def fail(message):
    print(json.dumps({"success": False, "message": message}, ensure_ascii=False))
    sys.exit(0)


def depth_quality(depth_mm, max_depth):
    valid = (depth_mm > 0) & (depth_mm < max_depth)
    valid_ratio = float(valid.mean()) if depth_mm.size else 0.0
    if valid.sum() > 10:
        values = depth_mm[valid].astype(np.float64)
        # 局部噪声近似：与 5x5 中值滤波的绝对差
        depth_f = depth_mm.astype(np.float32)
        med = cv2.medianBlur(depth_f, 5)
        noise = np.median(np.abs(depth_f[valid] - med[valid]))
        stats = {
            "minMm": float(np.percentile(values, 5)),
            "medianMm": float(np.median(values)),
            "maxMm": float(np.percentile(values, 95)),
            "noiseMm": float(noise)
        }
    else:
        stats = {"minMm": None, "medianMm": None, "maxMm": None, "noiseMm": None}
    return {
        "validRatio": valid_ratio,
        "holes": 1.0 - valid_ratio,
        **stats
    }


def main():
    try:
        payload = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
        if rs is None:
            fail("当前 Python 环境缺少 pyrealsense2")

        serial = payload.get("serial")
        color_path = payload.get("colorPath")
        depth_path = payload.get("depthPath")
        max_depth = float(payload.get("maxDepthMm", 3000))
        if not color_path or not depth_path:
            fail("缺少输出路径")

        pipeline = rs.pipeline()
        config = rs.config()
        if serial:
            config.enable_device(serial)
        config.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 30)
        config.enable_stream(rs.stream.depth, 640, 480, rs.format.z16, 30)

        align = rs.align(rs.stream.color)
        depth_scale = None

        pipeline.start(config)
        try:
            frames = None
            for _ in range(10):
                frames = pipeline.wait_for_frames(2000)
            captured_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            aligned = align.process(frames)
            color_frame = aligned.get_color_frame()
            depth_frame = aligned.get_depth_frame()
            if not color_frame or not depth_frame:
                fail("未获取到彩色/深度帧")

            color_img = np.asanyarray(color_frame.get_data())
            depth_raw = np.asanyarray(depth_frame.get_data()).astype(np.float64)
            depth_scale = depth_frame.get_units()  # 通常为米/单位
            depth_mm = depth_raw * depth_scale * 1000.0

            intr = color_frame.profile.as_video_stream_profile().intrinsics
            intrinsics = {
                "fx": float(intr.fx),
                "fy": float(intr.fy),
                "cx": float(intr.ppx),
                "cy": float(intr.ppy),
                "width": int(intr.width),
                "height": int(intr.height),
                "D": list(map(float, intr.coeffs))
            }
            quality = depth_quality(np.round(depth_mm).astype(np.uint16), max_depth)

            os.makedirs(os.path.dirname(color_path), exist_ok=True)
            ok_c, buf = cv2.imencode(".jpg", color_img, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
            if not ok_c:
                fail("彩色编码失败")
            with open(color_path, "wb") as fh:
                fh.write(buf.tobytes())

            depth_png = np.clip(depth_mm, 0, 65535).astype(np.uint16)
            if not cv2.imwrite(depth_path, depth_png):
                fail("深度写入失败")

            print(json.dumps({
                "success": True,
                "intrinsics": intrinsics,
                "quality": quality,
                "depthScaleMm": float(depth_scale * 1000.0) if depth_scale else 1.0,
                "capturedAt": captured_at,
                "clock": "utc"
            }, ensure_ascii=False))
        finally:
            pipeline.stop()
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
