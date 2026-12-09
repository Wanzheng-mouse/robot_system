"""仿真机器人模型与通用矩阵/正运动学工具（阶段 C）。

本文件只提供共享模型和数学原语；逆解与路径规划分别位于独立算法文件。
"""
import math

import numpy as np

ROBOT_MODEL = {
    "id": "ipris-sim-6r-v1",
    "version": "1",
    "units": "mm/rad",
    "joints": [
        {"id": "j1", "offset": [0, 0, 180], "axis": "z", "min": -170, "max": 170},
        {"id": "j2", "offset": [0, 0, 0], "axis": "y", "min": -120, "max": 120},
        {"id": "j3", "offset": [0, 0, 300], "axis": "y", "min": -150, "max": 150},
        {"id": "j4", "offset": [0, 0, 300], "axis": "x", "min": -180, "max": 180},
        {"id": "j5", "offset": [0, 0, 100], "axis": "y", "min": -180, "max": 180},
        {"id": "j6", "offset": [0, 0, 100], "axis": "z", "min": -180, "max": 180},
    ],
    "tool": {"offset": [0, 0, 80], "radiusMm": 35},
    "linkRadiusMm": 35,
    "homeJoints": [math.radians(v) for v in [0, -20, 35, 0, 55, 0]],
}

SIM_SCENE = {"id": "sim-cell-v1", "version": "1", "boxes": [], "tableZ": 0}


def rad(value):
    return float(value) * math.pi / 180.0


def deg(value):
    return float(value) * 180.0 / math.pi


def translate(offset):
    T = np.eye(4)
    T[:3, 3] = offset
    return T


def rotate(axis, angle):
    T = np.eye(4)
    c, s = math.cos(angle), math.sin(angle)
    if axis == "x":
        T[1:3, 1:3] = [[c, -s], [s, c]]
    elif axis == "y":
        T[0, 0], T[0, 2], T[2, 0], T[2, 2] = c, s, -s, c
    else:
        T[0:2, 0:2] = [[c, -s], [s, c]]
    return T


def rotation_matrix_from_euler(orientation):
    return (rotate("z", rad(orientation.get("rz", 0)))
            @ rotate("y", rad(orientation.get("ry", 0)))
            @ rotate("x", rad(orientation.get("rx", 0))))[:3, :3]


def matrix_to_euler_deg(R):
    R = np.asarray(R, dtype=float)
    ry = math.asin(max(-1.0, min(1.0, float(R[0, 2]))))
    rx = math.atan2(-float(R[1, 2]), float(R[2, 2]))
    rz = math.atan2(-float(R[0, 1]), float(R[0, 0]))
    return {"rx": deg(rx), "ry": deg(ry), "rz": deg(rz)}


def rotation_to_quaternion(R):
    R = np.asarray(R, dtype=float)
    trace = float(np.trace(R))
    if trace > 0:
        s = math.sqrt(trace + 1.0) * 2
        w, x, y, z = 0.25 * s, (R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = math.sqrt(1 + R[0, 0] - R[1, 1] - R[2, 2]) * 2
        w, x, y, z = (R[2, 1] - R[1, 2]) / s, 0.25 * s, (R[0, 1] + R[1, 0]) / s, (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[2, 2]:
        s = math.sqrt(1 + R[1, 1] - R[0, 0] - R[2, 2]) * 2
        w, x, y, z = (R[0, 2] - R[2, 0]) / s, (R[0, 1] + R[1, 0]) / s, 0.25 * s, (R[1, 2] + R[2, 1]) / s
    else:
        s = math.sqrt(1 + R[2, 2] - R[0, 0] - R[1, 1]) * 2
        w, x, y, z = (R[1, 0] - R[0, 1]) / s, (R[0, 2] + R[2, 0]) / s, (R[1, 2] + R[2, 1]) / s, 0.25 * s
    return [x, y, z, w]


def rotation_vector(R):
    R = np.asarray(R, dtype=float)
    angle = math.acos(max(-1.0, min(1.0, (float(np.trace(R)) - 1) / 2)))
    if angle < 1e-8:
        return np.zeros(3)
    return np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]) * angle / (2 * math.sin(angle))


def forward_kinematics(joints, model=ROBOT_MODEL):
    T = np.eye(4)
    points = []
    for i, joint in enumerate(model["joints"]):
        T = T @ translate(joint["offset"]) @ rotate(joint["axis"], float(joints[i]))
        points.append(T[:3, 3].tolist())
    tip = (T @ translate(model["tool"]["offset"]))[:3, 3].tolist()
    T = T @ translate(model["tool"]["offset"])
    return {
        "T": T.tolist(),
        "position": tip,
        "points": points,
        "quaternion": rotation_to_quaternion(T[:3, :3]),
    }


def pose_error(current, target):
    pos = np.asarray(target, dtype=float)[:3, 3] - np.asarray(current, dtype=float)[:3, 3]
    Rc = np.asarray(current, dtype=float)[:3, :3]
    Rt = np.asarray(target, dtype=float)[:3, :3]
    return np.concatenate([pos, rotation_vector(Rt @ Rc.T)])
