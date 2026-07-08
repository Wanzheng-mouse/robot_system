# -*- coding: utf-8 -*-
"""
RGB + Depth 闭环采集脚本。

由后端 /api/template/collect 调用，接收前端生成的机械臂位姿列表：
  1. 连接机械臂和 RealSense 相机
  2. 按位姿移动机械臂
  3. 每个位姿采集一张 RGB 图和一张 Depth 深度图
  4. 用实际 TCP 位姿命名 RGB/Depth 同名文件
  5. 输出 JSON 结果给后端

注意：日志写 stderr，stdout 只输出最终 JSON，避免后端解析失败。
"""

import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np

try:
    import pyrealsense2 as rs
except ImportError as exc:
    rs = None
    REALSENSE_IMPORT_ERROR = exc
else:
    REALSENSE_IMPORT_ERROR = None


PROJECT_ROOT = Path(__file__).resolve().parents[2]
ROBOT_DIR = PROJECT_ROOT / "robot"
sys.path.insert(0, str(ROBOT_DIR))

from robot_client import RobotClient  # noqa: E402


def log(message: str) -> None:
    print(f"[TemplateCollect] {message}", file=sys.stderr, flush=True)


def output_json(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def safe_float(value, default=0.0) -> float:
    try:
        return float(value)
    except Exception:
        return default


def sanitize_pose(pose: dict) -> dict:
    """把前端 PosePoint 规整成采集脚本内部格式。"""
    return {
        "id": str(pose.get("id") or ""),
        "x": safe_float(pose.get("x")),
        "y": safe_float(pose.get("y")),
        "z": safe_float(pose.get("z")),
        "rx": safe_float(pose.get("rx"), 180.0),
        "ry": safe_float(pose.get("ry"), 0.0),
        "rz": safe_float(pose.get("rz"), 180.0),
        "is_safe_point": bool(pose.get("isSafePoint") or pose.get("is_safe_point")),
        "dist_label": str(pose.get("distLabel") or pose.get("dist_label") or ""),
    }


def infer_dist_label(pose: dict) -> str:
    """优先用前端传入的 distLabel；没有时从 id 的半径前缀推断 dist_x。"""
    if pose.get("dist_label"):
        return pose["dist_label"]

    pose_id = pose.get("id") or ""
    first = pose_id.split("_", 1)[0]
    try:
        radius = int(round(float(first)))
        return f"dist_{radius}"
    except Exception:
        return "dist_unknown"


def pose_to_name(timestamp: str, index: int, pose: list[float]) -> str:
    """
    文件名携带机械臂实际 TCP 位姿，供 depth2cloud.py 解析 robot_pose。

    使用实际 TCP 而不是规划位姿，是为了记录机械臂到位后的真实状态；
    RGB 和 Depth 必须使用同一个文件名，后续才能稳定匹配成同一个 sample。
    """
    x, y, z, rx, ry, rz = pose
    return (
        f"{timestamp}_{index:04d}"
        f"_x{x:.1f}_y{y:.1f}_z{z:.1f}"
        f"_rx{rx:.2f}_ry{ry:.2f}_rz{rz:.2f}.png"
    )


def write_png(path: str, image: np.ndarray) -> None:
    """兼容 Windows 中文路径的 PNG 写入。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError(f"PNG编码失败: {path}")
    encoded.tofile(path)


def start_realsense(serial: str | None, width: int, height: int, fps: int):
    if rs is None:
        raise RuntimeError(f"pyrealsense2 未安装或不可用: {REALSENSE_IMPORT_ERROR}")

    pipeline = rs.pipeline()
    config = rs.config()
    if serial:
        config.enable_device(serial)
    config.enable_stream(rs.stream.color, width, height, rs.format.bgr8, fps)
    config.enable_stream(rs.stream.depth, width, height, rs.format.z16, fps)
    profile = pipeline.start(config)
    align = rs.align(rs.stream.color)
    return pipeline, align, profile


def grab_aligned_frame(pipeline, align, discard_frames: int = 3):
    """丢弃几帧旧画面后，采集一组对齐到 color 的 RGB + Depth。"""
    for _ in range(max(0, discard_frames)):
        pipeline.wait_for_frames()
    frames = pipeline.wait_for_frames()
    aligned = align.process(frames)
    color_frame = aligned.get_color_frame()
    depth_frame = aligned.get_depth_frame()
    if not color_frame or not depth_frame:
        raise RuntimeError("RealSense 未返回完整 RGB + Depth 帧")
    color_img = np.asanyarray(color_frame.get_data())
    depth_img = np.asanyarray(depth_frame.get_data())
    return color_img, depth_img


def collect(payload: dict) -> dict:
    dataset_root = payload.get("dataset_root")
    if not dataset_root:
        raise ValueError("缺少 dataset_root")

    raw_poses = payload.get("poses") or []
    poses = [sanitize_pose(pose) for pose in raw_poses]
    sample_poses = [pose for pose in poses if not pose["is_safe_point"]]
    if not sample_poses:
        raise ValueError("位姿列表为空，无法采集")

    robot_ip = payload.get("robot_ip") or "192.168.58.4"
    speed = safe_float(payload.get("speed"), 30.0)
    settle_ms = int(payload.get("settle_ms") or 1200)
    width = int(payload.get("width") or 640)
    height = int(payload.get("height") or 480)
    fps = int(payload.get("fps") or 30)
    warmup_frames = int(payload.get("warmup_frames") or 30)
    discard_frames = int(payload.get("discard_frames") or 3)
    serial = payload.get("camera_serial") or None
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    dataset_root = os.path.abspath(dataset_root)
    os.makedirs(dataset_root, exist_ok=True)

    robot = RobotClient(ip=robot_ip)
    ok, message = robot.connect()
    if not ok:
        raise RuntimeError(message)

    pipeline = None
    records = []
    skipped = []

    try:
        pipeline, align, profile = start_realsense(serial, width, height, fps)
        for _ in range(max(0, warmup_frames)):
            pipeline.wait_for_frames()

        intr = profile.get_stream(rs.stream.color).as_video_stream_profile().get_intrinsics()
        intrinsics = {
            "width": intr.width,
            "height": intr.height,
            "fx": intr.fx,
            "fy": intr.fy,
            "cx": intr.ppx,
            "cy": intr.ppy,
            "model": str(intr.model),
            "coeffs": list(intr.coeffs),
        }

        plan_path = os.path.join(dataset_root, "collection_plan.json")
        with open(plan_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "created_at": timestamp,
                    "robot_ip": robot_ip,
                    "speed": speed,
                    "settle_ms": settle_ms,
                    "poses": poses,
                    "intrinsics": intrinsics,
                },
                f,
                ensure_ascii=False,
                indent=2,
            )

        for index, pose in enumerate(sample_poses, start=1):
            planned_pose = [pose["x"], pose["y"], pose["z"], pose["rx"], pose["ry"], pose["rz"]]
            log(f"{index}/{len(sample_poses)} 移动到 {planned_pose}")

            ok, move_msg = robot.move_to_position(*planned_pose, speed=speed)
            if not ok:
                skipped.append({"index": index, "pose": planned_pose, "error": move_msg})
                log(f"跳过位姿: {move_msg}")
                continue

            time.sleep(max(0, settle_ms) / 1000.0)

            tcp_ok, tcp_pose, tcp_msg = robot.get_tcp_position()
            actual_pose = [float(v) for v in tcp_pose[:6]] if tcp_ok and len(tcp_pose) >= 6 else planned_pose
            if not tcp_ok:
                log(f"读取 TCP 位姿失败，使用规划位姿命名: {tcp_msg}")

            color_img, depth_img = grab_aligned_frame(pipeline, align, discard_frames=discard_frames)
            dist_label = infer_dist_label(pose)
            # RGB 与 Depth 使用同名文件保存；depth2cloud.py 会通过同名关系找到对应深度图。
            filename = pose_to_name(timestamp, index, actual_pose)
            color_path = os.path.join(dataset_root, dist_label, "color", filename)
            depth_path = os.path.join(dataset_root, dist_label, "depth", filename)
            write_png(color_path, color_img)
            write_png(depth_path, depth_img)

            records.append(
                {
                    "index": index,
                    "pose_id": pose["id"],
                    "dist_label": dist_label,
                    "planned_pose": planned_pose,
                    "actual_pose": actual_pose,
                    "rgb": color_path,
                    "depth": depth_path,
                    "filename": filename,
                }
            )
            log(f"已保存 {filename}")

    finally:
        if pipeline is not None:
            pipeline.stop()
        robot.disconnect()

    summary_path = os.path.join(dataset_root, "collection_manifest.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "created_at": timestamp,
                "dataset_root": dataset_root,
                "total_requested": len(sample_poses),
                "total_collected": len(records),
                "total_skipped": len(skipped),
                "records": records,
                "skipped": skipped,
            },
            f,
            ensure_ascii=False,
            indent=2,
        )

    return {
        "success": True,
        "datasetRoot": dataset_root,
        "rgbCount": len(records),
        "depthCount": len(records),
        "skippedCount": len(skipped),
        "manifest": summary_path,
        "records": records,
        "skipped": skipped,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--stdin", action="store_true")
    args = parser.parse_args()

    try:
        raw = sys.stdin.read() if args.stdin else "{}"
        payload = json.loads(raw or "{}")
        output_json(collect(payload))
    except Exception as exc:
        import traceback

        output_json(
            {
                "success": False,
                "message": str(exc),
                "trace": traceback.format_exc(),
            }
        )


if __name__ == "__main__":
    main()
