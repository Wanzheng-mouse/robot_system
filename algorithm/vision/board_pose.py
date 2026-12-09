"""
标定板检测与位姿估计（ChArUco）

输入（stdin JSON）:
  { "imagePath": "...", "board": {...}, "intrinsics": {"fx":..,"fy":..,"cx":..,"cy":..,"width":..,"height":..} }

输出（stdout JSON）:
  { "success": true, "boardPose": 4x4, "cornerCount": n, "reprojRms": x, "foundRatio": r }
"""
import json
import os
import sys
import traceback

import cv2
import numpy as np


def camera_matrix_from(intrinsics):
    if not intrinsics:
        raise ValueError("缺少相机内参")
    if "K" in intrinsics:
        K = np.array(intrinsics["K"], dtype=np.float64)
        D = np.array(intrinsics.get("D", []), dtype=np.float64)
        return K, D
    fx = float(intrinsics["fx"])
    fy = float(intrinsics["fy"])
    cx = float(intrinsics["cx"])
    cy = float(intrinsics["cy"])
    K = np.array([[fx, 0, cx], [0, fy, cy], [0, 0, 1]], dtype=np.float64)
    D = np.array(intrinsics.get("D", []), dtype=np.float64)
    return K, D


def detect_charuco(image, board, K, D):
    dictionary_name = board.get("dictionary", "DICT_6X6_250")
    if not hasattr(cv2.aruco, dictionary_name):
        raise ValueError(f"未知 ArUco 字典: {dictionary_name}")
    dictionary = cv2.aruco.getPredefinedDictionary(getattr(cv2.aruco, dictionary_name))

    squares_x = int(board.get("squaresX", 8))
    squares_y = int(board.get("squaresY", 6))
    square_length = float(board.get("squareLength", 30))
    marker_length = float(board.get("markerLength", 22))

    charuco_board = cv2.aruco.CharucoBoard(
        (squares_x, squares_y), square_length, marker_length, dictionary
    )
    detector = cv2.aruco.CharucoDetector(charuco_board)
    charuco_corners, charuco_ids, _, _ = detector.detectBoard(image)

    if charuco_ids is None or len(charuco_ids) < 6:
        raise ValueError(f"标定板角点不足: {0 if charuco_ids is None else len(charuco_ids)}")

    object_points = charuco_board.getChessboardCorners()[charuco_ids.flatten()]
    image_points = charuco_corners.reshape(-1, 2)

    ok, rvec, tvec = cv2.solvePnP(
        object_points, image_points, K, D,
        flags=cv2.SOLVEPNP_IPPE
    )
    if not ok:
        raise ValueError("solvePnP 失败")

    projected, _ = cv2.projectPoints(object_points, rvec, tvec, K, D)
    diff = projected.reshape(-1, 2) - image_points
    rms = float(np.sqrt(np.mean(np.sum(diff ** 2, axis=1))))

    R, _ = cv2.Rodrigues(rvec)
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = R
    T[:3, 3] = tvec.reshape(3)

    total = max(1, squares_x * squares_y)
    return T, image_points.tolist(), len(charuco_ids), rms, len(charuco_ids) / total


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        image_path = payload.get("imagePath")
        if not image_path or not os.path.exists(image_path):
            raise ValueError(f"图片不存在: {image_path}")

        image = cv2.imread(image_path, cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError("图片读取失败")

        K, D = camera_matrix_from(payload.get("intrinsics"))
        board = payload.get("board") or {}
        T, corners, corner_count, rms, found_ratio = detect_charuco(image, board, K, D)

        print(json.dumps({
            "success": True,
            "boardPose": T.tolist(),
            "corners": corners,
            "cornerCount": corner_count,
            "reprojRms": rms,
            "foundRatio": found_ratio
        }, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
