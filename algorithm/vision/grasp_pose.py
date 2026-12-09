"""
抓取位姿生成（A4）

输入 stdin JSON:
  {
    "depthPath": "...png",
    "maskPath": "...png" | null,       # 为空时可用 autoMask 从深度生成
    "autoMask": true,
    "intrinsics": {...},
    "extrinsics": 4x4,                 # T_base_cam
    "params": { gripperMinWidthMm, gripperMaxWidthMm, edgeMarginMm,
                approachDistanceMm, retreatDistanceMm, graspZOffsetMm,
                minScore, maxCandidates, workspace:{min:[x,y,z],max:[x,y,z]} }
  }

输出:
  { "success": true, "candidates": [...], "rejected": [...], "maskSource": "auto|provided" }
"""
import json
import os
import sys
import traceback

import cv2
import numpy as np
from scipy.spatial.transform import Rotation as Rot

sys.path.insert(0, os.path.dirname(__file__))
try:
    from transform import load_depth, camera_matrix, deproject, apply_transform, fit_plane
except Exception:  # noqa: BLE001
    load_depth = camera_matrix = deproject = apply_transform = fit_plane = None


DEFAULTS = {
    "gripperMinWidthMm": 10.0,
    "gripperMaxWidthMm": 80.0,
    "edgeMarginMm": 5.0,
    "approachDistanceMm": 80.0,
    "retreatDistanceMm": 100.0,
    "graspZOffsetMm": 0.0,
    "minScore": 0.3,
    "maxCandidates": 5,
    "minAreaPx": 800.0,
    "topDown": True,
    "workspace": {"min": [100.0, -500.0, -100.0], "max": [900.0, 500.0, 800.0]}
}


def norm_angle(angle):
    while angle > 90.0:
        angle -= 180.0
    while angle <= -90.0:
        angle += 180.0
    return angle


def make_mask_from_depth(depth, min_height_mm=20.0):
    valid = depth > 0
    if valid.sum() < 100:
        raise ValueError("深度有效点不足")
    median = float(np.median(depth[valid]))
    mask = ((depth > 0) & (depth < median - min_height_mm)).astype(np.uint8) * 255
    kernel = np.ones((5, 5), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel)
    return mask, median


def pick_candidate(mask, depth, K, T, params):
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    contours = [c for c in contours if cv2.contourArea(c) >= params["minAreaPx"]]
    if not contours:
        raise ValueError(f"掩码内没有足够大的目标（最小面积 {params['minAreaPx']}px）")

    contour = max(contours, key=cv2.contourArea)
    area = float(cv2.contourArea(contour))
    (cx, cy), (rw, rh), rect_angle = cv2.minAreaRect(contour)

    # 夹爪开合方向 = 矩形的短边方向
    if rw <= rh:
        short_px, yaw = rw, rect_angle
    else:
        short_px, yaw = rh, rect_angle + 90.0
    yaw = norm_angle(float(yaw))

    # 掩码内有效深度中值
    mask_bool = mask > 0
    valid_depths = depth[mask_bool & (depth > 0)]
    if valid_depths.size < 10:
        raise ValueError("目标区域内有效深度不足")
    z_mm = float(np.median(valid_depths))

    Kx = K
    Pc = deproject(cx, cy, z_mm, Kx)
    Pb = apply_transform(Pc.reshape(1, 3), T)[0].astype(np.float64)

    # 用背景点拟合平面（可选），提升 Z 与顶抓法向的稳定性
    plane = None
    try:
        bg = (mask == 0) & (depth > 0)
        ys, xs = np.where(bg)
        if len(xs) > 200:
            step = max(1, len(xs) // 4000)
            xs = xs[::step]; ys = ys[::step]
            zs = depth[ys, xs].astype(np.float64)
            fx, fy, ccx, ccy = Kx
            Pcs = np.stack([(xs - ccx) / fx * zs, (ys - ccy) / fy * zs, zs], axis=1)
            Pbs = apply_transform(Pcs, T)
            plane = fit_plane(Pbs, threshold=1.5)
    except Exception:
        plane = None

    # 抓取点 Z 使用目标表面深度（不要用桌面平面 Z 覆盖，否则会落到桌面）
    Pb[2] = Pb[2] + params["graspZOffsetMm"]
    if plane:
        approach = np.array(plane["normal"], dtype=np.float64)
        if approach[2] < 0:
            approach = -approach
    else:
        approach = np.array([0.0, 0.0, 1.0])  # 顶抓：基座 +Z 向上，接近方向向下
    approach = approach / np.linalg.norm(approach)
    approach_dir = -approach  # 从上方靠近

    # 3D 宽度：沿夹爪开合方向投影
    ys, xs = np.where(mask_bool)
    if len(xs) > 4000:
        idx = np.random.default_rng(42).choice(len(xs), size=4000, replace=False)
        xs = xs[idx]; ys = ys[idx]
    zs = depth[ys, xs].astype(np.float64)
    valid = zs > 0
    xs = xs[valid]; ys = ys[valid]; zs = zs[valid]
    fx, fy, ccx, ccy = Kx
    Pcs = np.stack([(xs - ccx) / fx * zs, (ys - ccy) / fy * zs, zs], axis=1)
    Pbs = apply_transform(Pcs, T)
    jaw_dir = np.array([np.cos(np.radians(yaw)), np.sin(np.radians(yaw)), 0.0])
    proj = Pbs @ jaw_dir
    width_mm = float(proj.max() - proj.min()) + 2.0 * params["edgeMarginMm"]
    if not np.isfinite(width_mm) or width_mm <= 0:
        width_mm = short_px * z_mm / float(fx) + 2.0 * params["edgeMarginMm"]

    # 姿态：顶抓（绕 Z 的 yaw + 绕 X 180°）
    Rz = Rot.from_euler("z", yaw, degrees=True)
    Rx = Rot.from_euler("x", 180.0, degrees=True)
    rotation = (Rz * Rx).as_matrix()
    rpy = (Rz * Rx).as_euler("xyz", degrees=True)

    pre = Pb - approach_dir * params["approachDistanceMm"]
    retreat = Pb - approach_dir * params["retreatDistanceMm"]

    # 评分
    rect = area / max(1.0, rw * rh)
    area_score = min(1.0, area / max(1.0, params["minAreaPx"] * 10.0))
    border = min(cx, cy, mask.shape[1] - cx, mask.shape[0] - cy)
    border_score = min(1.0, border / max(1.0, min(mask.shape[:2]) * 0.15))
    depth_score = float(np.mean(valid)) if len(valid) else 0.0
    mid = (params["gripperMinWidthMm"] + params["gripperMaxWidthMm"]) / 2.0
    span = max(1.0, (params["gripperMaxWidthMm"] - params["gripperMinWidthMm"]) / 2.0)
    width_score = max(0.0, 1.0 - abs(width_mm - mid) / span)
    score = 0.3 * rect + 0.2 * area_score + 0.2 * border_score + 0.15 * depth_score + 0.15 * width_score

    candidate = {
        "id": "cand-1",
        "score": float(score),
        "positionBaseMm": Pb.tolist(),
        "orientationDeg": {"rx": float(rpy[0]), "ry": float(rpy[1]), "rz": float(rpy[2])},
        "rotationMatrix": rotation.tolist(),
        "graspWidthMm": float(width_mm),
        "approach": approach.tolist(),
        "preGraspPose": {
            "positionBaseMm": pre.tolist(),
            "orientationDeg": {"rx": float(rpy[0]), "ry": float(rpy[1]), "rz": float(rpy[2])}
        },
        "retreatPose": {
            "positionBaseMm": retreat.tolist(),
            "orientationDeg": {"rx": float(rpy[0]), "ry": float(rpy[1]), "rz": float(rpy[2])}
        },
        "source": {
            "maskAreaPx": int(area),
            "minAreaRect": {"widthPx": float(rw), "heightPx": float(rh), "angleDeg": float(rect_angle)},
            "yawDeg": yaw,
            "depthMm": z_mm,
            "plane": plane
        }
    }
    return candidate


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        params = {**DEFAULTS, **(payload.get("params") or {})}
        params["workspace"] = {**DEFAULTS["workspace"], **(params.get("workspace") or {})}

        depth = load_depth(payload.get("depthPath"))
        h, w = depth.shape[:2]
        mask_path = payload.get("maskPath")
        mask_source = "provided"

        if mask_path and os.path.exists(mask_path):
            mask = cv2.imread(mask_path, cv2.IMREAD_GRAYSCALE)
            if mask is None:
                raise ValueError("掩码读取失败")
            if mask.shape[:2] != (h, w):
                mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
            mask = (mask > 127).astype(np.uint8) * 255
            if int(np.count_nonzero(mask)) == 0:
                print(json.dumps({
                    "success": False,
                    "code": "GRASP_EMPTY_MASK",
                    "message": "掩膜没有有效前景像素",
                    "maskSource": mask_source
                }, ensure_ascii=False))
                return
        elif payload.get("autoMask", True):
            mask, _ = make_mask_from_depth(depth)
            mask_source = "auto_depth"
        else:
            raise ValueError("缺少分割掩码")

        fx, fy, cx, cy = camera_matrix(payload.get("intrinsics"))
        K = (fx, fy, cx, cy)
        T = np.asarray(payload.get("extrinsics"), dtype=np.float64)

        candle = pick_candidate(mask, depth, K, T, params)

        # 过滤：夹爪宽度 / 工作空间 / 评分
        rejected = []
        if not (params["gripperMinWidthMm"] <= candle["graspWidthMm"] <= params["gripperMaxWidthMm"]):
            rejected.append({"reason": "GRASP_WIDTH_LIMIT", "detail": f"宽度 {candle['graspWidthMm']:.1f}mm 超出范围"})
        ws = params["workspace"]
        p = candle["positionBaseMm"]
        if not (ws["min"][0] <= p[0] <= ws["max"][0] and ws["min"][1] <= p[1] <= ws["max"][1] and ws["min"][2] <= p[2] <= ws["max"][2]):
            rejected.append({"reason": "GRASP_OUT_OF_WORKSPACE", "detail": f"位置 {p} 超出工作空间"})
        if candle["score"] < params["minScore"]:
            rejected.append({"reason": "GRASP_LOW_SCORE", "detail": f"评分 {candle['score']:.2f} < {params['minScore']}"})

        if rejected:
            print(json.dumps({
                "success": False,
                "message": rejected[0]["reason"],
                "rejected": rejected,
                "maskSource": mask_source
            }, ensure_ascii=False))
            return

        print(json.dumps({
            "success": True,
            "candidates": [candle],
            "rejected": [],
            "maskSource": mask_source,
            "params": {
                "gripperMinWidthMm": params["gripperMinWidthMm"],
                "gripperMaxWidthMm": params["gripperMaxWidthMm"],
                "approachDistanceMm": params["approachDistanceMm"]
            }
        }, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
