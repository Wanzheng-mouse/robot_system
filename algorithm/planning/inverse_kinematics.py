"""数值逆运动学算法入口（阶段 C）。"""
import json
import math
import sys

import numpy as np

from robot_model import ROBOT_MODEL, forward_kinematics, pose_error, rad, rotation_matrix_from_euler, rotation_to_quaternion


def target_matrix(target):
    R = rotation_matrix_from_euler(target.get("orientationDeg", {"rx": 180, "ry": 0, "rz": 0}))
    T = np.eye(4)
    T[:3, :3] = R
    T[:3, 3] = target["positionBaseMm"]
    return T


def jacobian(joints, target):
    base = forward_kinematics(joints)
    J = np.zeros((6, len(joints)))
    eps = 1e-4
    for i in range(len(joints)):
        perturbed = list(joints)
        perturbed[i] += eps
        delta = pose_error(base["T"], forward_kinematics(perturbed)["T"]) / eps
        J[:, i] = delta[:6]
    return J


def solve(target, seed=None):
    target_T = target_matrix(target)
    seeds = [seed or ROBOT_MODEL["homeJoints"], ROBOT_MODEL["homeJoints"],
             [0, -0.4, 0.8, 0, 1.0, 0], [0, 0.4, -0.8, 0, 1.0, 0],
             [0, -0.8, 1.1, 0, 0.5, 0], [0, 0.2, 0.4, 0, 0.9, 0],
             [0.7, -0.5, 0.8, 0, 0.8, 0], [-0.7, 0.5, -0.8, 0, 0.8, 0],
             [1.2, -0.2, 0.6, 0, 1.2, 0], [-1.2, 0.2, -0.6, 0, 1.2, 0]]
    best = None
    for initial in seeds:
        joints = np.array([np.clip(value, rad(j["min"]), rad(j["max"]))
                           for value, j in zip(initial, ROBOT_MODEL["joints"])], dtype=float)
        iterations = 0
        for iterations in range(320):
            current = forward_kinematics(joints)
            error = pose_error(current["T"], target_T)
            if np.linalg.norm(error[:3]) < 0.5 and np.linalg.norm(error[3:]) < 0.002:
                break
            J = jacobian(joints, target_T)
            JJt = J @ J.T + np.eye(6) * 0.01
            try:
                step = np.linalg.solve(JJt, error)
            except np.linalg.LinAlgError:
                break
            dq = J.T @ step
            scale = min(1.0, 0.25 / max(float(np.max(np.abs(dq))), 1e-12))
            joints = np.array([np.clip(value + dq[i] * scale, rad(j["min"]), rad(j["max"]))
                               for i, (value, j) in enumerate(zip(joints, ROBOT_MODEL["joints"]))])
        current = forward_kinematics(joints)
        error = pose_error(current["T"], target_T)
        singular_values = np.linalg.svd(jacobian(joints, target_T), compute_uv=False)
        min_singular = float(np.min(singular_values))
        candidate = {
            "success": bool(np.linalg.norm(error[:3]) < 1.0 and np.linalg.norm(error[3:]) < 0.005
                            and min_singular >= 1e-3),
            "minSingularValue": min_singular,
            "joints": joints.tolist(),
            "positionErrorMm": float(np.linalg.norm(error[:3])),
            "orientationErrorRad": float(np.linalg.norm(error[3:])),
            "iterations": iterations + 1,
            "modelId": ROBOT_MODEL["id"],
            "quaternion": rotation_to_quaternion(np.asarray(current["T"], dtype=float)[:3, :3]),
            "reason": None,
        }
        if not best or candidate["positionErrorMm"] + candidate["orientationErrorRad"] * 100 < \
                best["positionErrorMm"] + best["orientationErrorRad"] * 100:
            best = candidate
    if not best["success"]:
        best["reason"] = "IK_SINGULAR" if best.get("minSingularValue", 1) < 1e-3 else "IK_NOT_CONVERGED"
    return best


def main():
    payload = json.load(sys.stdin)
    result = solve(payload["target"], payload.get("seed"))
    print(json.dumps({"success": True, "result": result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
