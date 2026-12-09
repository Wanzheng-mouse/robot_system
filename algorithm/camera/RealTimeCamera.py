import cv2
import time
import sys
import gc
import json
import numpy as np

# 尝试导入 RealSense SDK
try:
    import pyrealsense2 as rs
    HAS_REALSENSE = True
except ImportError:
    HAS_REALSENSE = False

def get_available_cameras():
    """枚举系统可用的相机，返回列表[(index, name, type), ...]"""
    cameras = []

    # 先检测 RealSense 双目相机
    if HAS_REALSENSE:
        context = rs.context()
        devices = context.query_devices()
        for i, device in enumerate(devices):
            name = device.get_info(rs.camera_info.name)
            serial = device.get_info(rs.camera_info.serial_number)
            cameras.append((i, f"RealSense-{serial[:8]}", "realsense", {"serial": serial, "name": name}))

    # 检测 OpenCV 单目相机
    for i in range(10):
        cap = cv2.VideoCapture(i)
        if cap.isOpened():
            backend = "Unknown"
            try:
                backend = cap.getBackendName()
            except Exception:
                pass
            name = f"{backend}-Camera{i}"
            cameras.append((i, name, "webcam", {"backend": backend}))
            cap.release()
    return cameras

def stream_realsense(serial=None, stream_type="color"):
    """RealSense 双目视频流"""
    pipeline = rs.pipeline()
    config = rs.config()

    if serial:
        config.enable_device(serial)

    # 根据 stream_type 选择流
    if stream_type == "color":
        config.enable_stream(rs.stream.color, 640, 480, rs.format.bgr8, 30)
    elif stream_type == "depth":
        config.enable_stream(rs.stream.depth, 640, 480, rs.format.z16, 30)

    pipeline.start(config)

    try:
        frame_count = 0
        encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), 80]

        while True:
            frames = pipeline.wait_for_frames()
            if stream_type == "color":
                frame = frames.get_color_frame()
            elif stream_type == "depth":
                frame = frames.get_depth_frame()
            else:
                frame = frames.get_color_frame()

            if not frame:
                continue

            frame = np.asanyarray(frame.as_frame().get_data())

            # 如果是深度图，转换为灰度图
            if stream_type == "depth":
                frame = cv2.convertScaleAbs(frame, alpha=0.03)

            frame = cv2.resize(frame, (640, 480))

            success, encoded = cv2.imencode('.jpg', frame, encode_params)
            if not success:
                continue

            jpg_bytes = encoded.tobytes()

            sys.stdout.buffer.write(len(jpg_bytes).to_bytes(4, 'little'))
            sys.stdout.buffer.write(jpg_bytes)
            sys.stdout.buffer.flush()

            frame_count += 1
            if frame_count % 30 == 0:
                gc.collect()

            time.sleep(0.05)

    except KeyboardInterrupt:
        pass
    finally:
        pipeline.stop()
        gc.collect()

def stream_camera(camera_index=0):
    cap = cv2.VideoCapture(camera_index)
    if not cap.isOpened():
        sys.stderr.write(f"ERROR:Could not open camera {camera_index}\n")
        sys.stderr.flush()
        return

    try:
        frame_count = 0
        # JPEG 质量 80
        encode_params = [int(cv2.IMWRITE_JPEG_QUALITY), 80]

        while True:
            ret, frame = cap.read()
            if not ret:
                break

            # 缩小尺寸提高性能
            frame = cv2.resize(frame, (640, 480))

            # 编码为 JPEG 二进制
            success, encoded = cv2.imencode('.jpg', frame, encode_params)
            if not success:
                continue

            # 转为字节串
            jpg_bytes = encoded.tobytes()

            # 输出二进制：帧长度(4字节) + 帧数据
            sys.stdout.buffer.write(len(jpg_bytes).to_bytes(4, 'little'))
            sys.stdout.buffer.write(jpg_bytes)
            sys.stdout.buffer.flush()

            del frame
            del encoded

            # 每30帧GC一次
            frame_count += 1
            if frame_count % 30 == 0:
                gc.collect()

            # 控制帧率约 20 FPS
            time.sleep(0.05)

    except KeyboardInterrupt:
        pass
    finally:
        cap.release()
        gc.collect()

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == '--list':
        cameras = get_available_cameras()
        print(json.dumps({"cameras": cameras}), flush=True)
        sys.exit(0)

    # 解析参数格式: --realsense <serial> <stream_type> 或 <camera_index>
    if len(sys.argv) > 1 and sys.argv[1] == '--realsense':
        if len(sys.argv) > 2:
            serial = sys.argv[2]
            stream_type = sys.argv[3] if len(sys.argv) > 3 else "color"
        else:
            serial = None
            stream_type = "color"
        stream_realsense(serial, stream_type)
    else:
        camera_idx = 0
        if len(sys.argv) > 1:
            try:
                camera_idx = int(sys.argv[1])
            except ValueError:
                pass
        stream_camera(camera_idx)