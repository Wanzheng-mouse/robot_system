"""平面工件姿态估计（阶段 C 基线）。

输入 stdin JSON:
  { depthPath, maskPath, intrinsics:{fx,fy,cx,cy}, extrinsics:4x4 }
输出：
  positionBaseMm, orientationDeg(rx,ry,rz), supportPoints, residualMm,
  degreesOfFreedom:"planar-3dof"
"""
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from transform import camera_matrix, deproject, load_depth, apply_transform  # noqa: E402


def main():
    payload = json.load(sys.stdin)
    depth = load_depth(payload["depthPath"])
    mask = cv2.imread(payload["maskPath"], cv2.IMREAD_GRAYSCALE)
    if mask is None:
        raise ValueError("POSE_MASK_INVALID")
    if mask.shape[:2] != depth.shape[:2]:
        raise ValueError("POSE_MASK_SIZE_MISMATCH")
    mask_pixels = int((mask > 0).sum())
    valid = (mask > 0) & (depth > 0)
    support = int(valid.sum())
    min_support = int(payload.get("minSupportPoints", 200))
    if support < min_support:
        raise ValueError("POSE_INSUFFICIENT_DEPTH")
    if mask_pixels <= 0 or support / mask_pixels < float(payload.get("minSupportRatio", 0.5)):
        raise ValueError("POSE_OCCLUDED")
    K = camera_matrix(payload["intrinsics"])
    ys, xs = np.nonzero(valid)
    # 深度图按毫米存储（与 grasp_pose.py 的 min_height_mm 约定一致）。
    zs = depth[valid].astype(np.float64)
    points_cam = deproject(xs, ys, zs, K).T
    points_base = apply_transform(points_cam, np.asarray(payload["extrinsics"], dtype=np.float64))
    center = np.mean(points_base, axis=0)
    centered = points_base - center
    xy = centered[:, :2]
    covariance = np.cov(xy, rowvar=False)
    eigenvalues, eigenvectors = np.linalg.eigh(covariance)
    major = eigenvectors[:, int(np.argmax(eigenvalues))]
    yaw = float(np.degrees(np.arctan2(major[1], major[0])))
    projected = xy @ major
    residual = float(np.mean(np.abs(projected - np.mean(projected))))
    return {
        "success": True,
        "positionBaseMm": [round(float(v), 3) for v in center],
        "orientationDeg": {"rx": 180.0, "ry": 0.0, "rz": round(yaw, 3)},
        "degreesOfFreedom": "planar-3dof",
        "supportPoints": int(valid.sum()),
        "residualMm": round(residual, 4),
        "algorithmVersion": "pose-planar-v1"
    }


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"success": False, "code": str(exc), "message": str(exc)}))
        sys.exit(1)
