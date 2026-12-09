"""
坐标变换与平面拟合（A3）

stdin JSON:
  transform:
    {"mode":"transform","depthPath":"...png","pixel":[u,v],"depthMm":450,
     "intrinsics":{...},"extrinsics":4x4}
  plane_fit:
    {"mode":"plane_fit","depthPath":"...png","roi":[x,y,w,h]|null,
     "thresholdMm":1.5,"maxPoints":5000,"intrinsics":{...},"extrinsics":4x4}
  self_test:
    {"mode":"self_test","intrinsics":{...},"extrinsics":4x4}

stdout JSON: {"success":true, ...}
"""
import json
import os
import sys
import traceback

import cv2
import numpy as np


def camera_matrix(intrinsics):
    if not intrinsics:
        raise ValueError("缺少相机内参")
    fx = float(intrinsics["fx"])
    fy = float(intrinsics["fy"])
    cx = float(intrinsics["cx"])
    cy = float(intrinsics["cy"])
    return fx, fy, cx, cy


def load_depth(path):
    if not path or not os.path.exists(path):
        raise ValueError(f"深度图不存在: {path}")
    depth = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if depth is None:
        raise ValueError("深度图读取失败")
    depth = np.asarray(depth, dtype=np.float64)
    if depth.ndim == 3:
        depth = depth[..., 0]
    return depth


def deproject(u, v, z, K):
    fx, fy, cx, cy = K
    x = (u - cx) / fx * z
    y = (v - cy) / fy * z
    return np.array([x, y, z], dtype=np.float64)


def apply_transform(points, T):
    T = np.asarray(T, dtype=np.float64)
    R = T[:3, :3]
    t = T[:3, 3]
    return points @ R.T + t


def pixel_to_base(u, v, z, K, T):
    Pc = deproject(u, v, z, K)
    Pb = apply_transform(Pc.reshape(1, 3), T)[0]
    return Pc, Pb


def fit_plane(points, threshold=1.5, iterations=250, seed=42):
    if len(points) < 20:
        raise ValueError(f"有效点不足: {len(points)}")
    rng = np.random.default_rng(seed)
    best = None
    best_count = 0
    n = len(points)
    for _ in range(iterations):
        idx = rng.choice(n, size=3, replace=False)
        p0, p1, p2 = points[idx]
        normal = np.cross(p1 - p0, p2 - p0)
        norm = np.linalg.norm(normal)
        if norm < 1e-8:
            continue
        normal = normal / norm
        d = -float(np.dot(normal, p0))
        dist = np.abs(points @ normal + d)
        count = int(np.sum(dist < threshold))
        if count > best_count:
            best_count = count
            best = (normal, d, dist < threshold)

    if best is None:
        raise ValueError("平面拟合失败")

    normal, d, inliers = best
    inlier_points = points[inliers]
    centroid = inlier_points.mean(axis=0)
    _, _, vh = np.linalg.svd(inlier_points - centroid)
    normal = vh[-1]
    if np.dot(normal, centroid) + d < 0:
        normal = -normal
    d = -float(np.dot(normal, centroid))

    dist = np.abs(inlier_points @ normal + d)
    rms = float(np.sqrt(np.mean(dist ** 2)))
    if normal[2] < 0:
        normal = -normal
        d = -d

    return {
        "normal": normal.tolist(),
        "offset": d,
        "planeZ": float(np.mean(inlier_points[:, 2])),
        "inlierRatio": float(len(inlier_points) / n),
        "rmsMm": rms,
        "sampleCount": int(n),
        "inlierCount": int(len(inlier_points))
    }


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        mode = payload.get("mode", "transform")
        intrinsics = payload.get("intrinsics")
        extrinsics = payload.get("extrinsics")
        K = camera_matrix(intrinsics)
        T = np.asarray(extrinsics, dtype=np.float64) if extrinsics is not None else np.eye(4)

        if mode == "transform":
            depth_path = payload.get("depthPath")
            pixel = payload.get("pixel")
            if not pixel or len(pixel) != 2:
                raise ValueError("缺少像素坐标 pixel=[u,v]")
            u, v = float(pixel[0]), float(pixel[1])
            depth_mm = payload.get("depthMm")
            if depth_mm is None:
                depth = load_depth(depth_path)
                h, w = depth.shape[:2]
                ui, vi = int(round(u)), int(round(v))
                if ui < 0 or vi < 0 or ui >= w or vi >= h:
                    raise ValueError(f"像素超出范围: ({u},{v})")
                depth_mm = float(depth[vi, ui])
            depth_mm = float(depth_mm)
            if not np.isfinite(depth_mm) or depth_mm <= 0:
                raise ValueError(f"无效深度值: {depth_mm}")
            Pc, Pb = pixel_to_base(u, v, depth_mm, K, T)
            print(json.dumps({
                "success": True,
                "mode": "transform",
                "pixel": [u, v],
                "depthMm": depth_mm,
                "pointCamMm": Pc.tolist(),
                "pointBaseMm": Pb.tolist()
            }, ensure_ascii=False))
            return

        if mode == "plane_fit":
            depth_path = payload.get("depthPath")
            depth = load_depth(depth_path)
            h, w = depth.shape[:2]
            roi = payload.get("roi")
            if roi and len(roi) == 4:
                x, y, rw, rh = [int(v) for v in roi]
                x = max(0, min(x, w - 1)); y = max(0, min(y, h - 1))
                rw = max(1, min(rw, w - x)); rh = max(1, min(rh, h - y))
            else:
                x, y, rw, rh = 0, 0, w, h
            sub = depth[y:y + rh, x:x + rw]
            ys, xs = np.where((sub > 0) & (sub < 5000))
            if len(xs) < 20:
                raise ValueError("ROI 内有效深度点不足")
            us = xs.astype(np.float64) + x
            vs = ys.astype(np.float64) + y
            zs = sub[ys, xs].astype(np.float64)
            fx, fy, cx, cy = K
            Pc = np.stack([(us - cx) / fx * zs, (vs - cy) / fy * zs, zs], axis=1)
            Pb = apply_transform(Pc, T)
            max_points = int(payload.get("maxPoints", 5000))
            if len(Pb) > max_points:
                idx = np.random.default_rng(42).choice(len(Pb), size=max_points, replace=False)
                Pb = Pb[idx]
            plane = fit_plane(Pb, threshold=float(payload.get("thresholdMm", 1.5)))
            print(json.dumps({
                "success": True,
                "mode": "plane_fit",
                "roi": [x, y, rw, rh],
                **plane
            }, ensure_ascii=False))
            return

        if mode == "self_test":
            pixels = [(0, 0), (639, 0), (0, 479), (639, 479), (320, 240)]
            depths = [450.0, 600.0, 700.0, 500.0, 550.0]
            point_errors = []
            pixel_errors = []
            T_inv = np.linalg.inv(T)
            fx, fy, cx, cy = K
            for (u, v), z in zip(pixels, depths):
                Pc = deproject(u, v, z, K)
                Pb = apply_transform(Pc.reshape(1, 3), T)[0]
                Pc2 = apply_transform(Pb.reshape(1, 3), T_inv)[0]
                u2 = Pc2[0] / Pc2[2] * fx + cx
                v2 = Pc2[1] / Pc2[2] * fy + cy
                point_errors.append(float(np.linalg.norm(Pc - Pc2)))
                pixel_errors.append(float(np.hypot(u - u2, v - v2)))
            print(json.dumps({
                "success": True,
                "mode": "self_test",
                "maxPointErrorMm": max(point_errors),
                "meanPointErrorMm": float(np.mean(point_errors)),
                "maxPixelError": max(pixel_errors),
                "meanPixelError": float(np.mean(pixel_errors)),
                "samples": len(pixels)
            }, ensure_ascii=False))
            return

        raise ValueError(f"未知模式: {mode}")
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
