"""
单帧抓取脚本

用法: python capture_frame.py '<JSON 参数>'
参数: {"index": 0, "type": "webcam"|"realsense", "serial": "...", "output": "保存路径"}

成功时 stdout 输出 {"success": true, "width": W, "height": H}
失败时 stdout 输出 {"success": false, "message": "..."} 并以非 0 退出
"""
import json
import os
import sys

import cv2
import numpy as np


def fail(message):
    print(json.dumps({"success": False, "message": message}, ensure_ascii=False), flush=True)
    sys.exit(1)


def capture_realsense(params):
    serial = params.get("serial")
    if not serial:
        fail("RealSense 缺少序列号")

    try:
        import pyrealsense2 as rs
    except ImportError:
        fail("当前 Python 环境缺少 pyrealsense2，无法使用 RealSense")

    pipeline = rs.pipeline()
    config = rs.config()
    config.enable_device(serial)
    config.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 30)

    try:
        pipeline.start(config)
        frames = pipeline.wait_for_frames(5000)
        color = frames.get_color_frame()
        if not color:
            fail("未获取到 RealSense 图像帧")
        return np.asanyarray(color.get_data())
    except Exception as exc:  # noqa: BLE001
        fail(f"RealSense 取帧失败: {exc}")
    finally:
        try:
            pipeline.stop()
        except Exception:  # noqa: BLE001
            pass


def capture_webcam(params):
    try:
        index = int(params.get("index", -1))
    except (TypeError, ValueError):
        index = -1

    if index < 0:
        fail("未选择有效相机")

    cap = cv2.VideoCapture(index)
    if not cap.isOpened():
        fail(f"打不开相机 {index}（可能被占用或驱动异常）")

    try:
        # 预热几帧，等待自动曝光稳定
        for _ in range(3):
            cap.read()
        ok, frame = cap.read()
        if not ok or frame is None:
            fail(f"相机 {index} 读取失败")
        return frame
    finally:
        cap.release()


def main():
    if len(sys.argv) < 2:
        fail("缺少参数")

    try:
        params = json.loads(sys.argv[1])
    except Exception as exc:  # noqa: BLE001
        fail(f"参数解析失败: {exc}")

    output = params.get("output")
    if not output:
        fail("缺少输出路径")

    camera_type = params.get("type", "webcam")
    frame = capture_realsense(params) if camera_type == "realsense" else capture_webcam(params)

    try:
        frame = cv2.resize(frame, (640, 480))
        ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
        if not ok:
            fail("JPEG 编码失败")

        out_dir = os.path.dirname(output)
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(output, "wb") as fh:
            fh.write(encoded.tobytes())

        print(json.dumps({
            "success": True,
            "width": int(frame.shape[1]),
            "height": int(frame.shape[0]),
        }), flush=True)
    except Exception as exc:  # noqa: BLE001
        fail(f"保存图像失败: {exc}")


if __name__ == "__main__":
    main()
