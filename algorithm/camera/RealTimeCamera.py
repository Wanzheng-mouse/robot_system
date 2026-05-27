import cv2
import time
import sys
import gc

def get_available_cameras():
    """枚举系统可用的相机，返回列表[(index, name), ...]"""
    cameras = []
    for i in range(10):
        cap = cv2.VideoCapture(i)
        if cap.isOpened():
            name = f"Camera {i}"
            try:
                backend = cap.getBackendName()
                name = f"{backend}-Camera{i}"
            except:
                pass
            cameras.append((i, name))
            cap.release()
    return cameras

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
        import json
        print(json.dumps({"cameras": cameras}), flush=True)
        sys.exit(0)

    camera_idx = 0
    if len(sys.argv) > 1:
        try:
            camera_idx = int(sys.argv[1])
        except ValueError:
            pass

    stream_camera(camera_idx)