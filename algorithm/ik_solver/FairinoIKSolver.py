import json
import math
import sys
import time


DEFAULT_SEED = [0.0, -90.0, 90.0, -90.0, -90.0, 0.0]
DEFAULT_JOINT_LIMITS = [(-175.0, 175.0)] * 6


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def require_numeric_list(value, name, length=6):
    if isinstance(value, dict):
        keys = ("x", "y", "z", "rx", "ry", "rz") if name == "target_pose" else ("j1", "j2", "j3", "j4", "j5", "j6")
        value = [value.get(key) for key in keys]

    if not isinstance(value, list) or len(value) < length:
        raise ValueError(f"{name} 必须是长度为 {length} 的数字数组")

    result = [float(item) for item in value[:length]]
    if not all(math.isfinite(item) for item in result):
        raise ValueError(f"{name} 包含无效数字")
    return result


def rotation_matrix_from_zyx_euler(rx_deg, ry_deg, rz_deg, np):
    rx, ry, rz = np.radians([rx_deg, ry_deg, rz_deg])
    cx, sx = np.cos(rx), np.sin(rx)
    cy, sy = np.cos(ry), np.sin(ry)
    cz, sz = np.cos(rz), np.sin(rz)
    return np.array([
        [cy * cz, cz * sx * sy - cx * sz, cx * cz * sy + sx * sz],
        [cy * sz, cx * cz + sx * sy * sz, cx * sy * sz - cz * sx],
        [-sy, cy * sx, cx * cy],
    ])


def fairino_f5_fk(joint_angles_deg):
    """Forward kinematics for Fairino F5. Returns position and rotation matrix."""
    import numpy as np

    d1, a2, a3, d4, d5, d6 = 152.0, -425.0, -395.0, 130.0, 102.0, 100.0
    t = np.radians(joint_angles_deg)

    def dh(theta, d, a, alpha):
        c, s = np.cos, np.sin
        return np.array([
            [c(theta), -s(theta) * c(alpha), s(theta) * s(alpha), a * c(theta)],
            [s(theta), c(theta) * c(alpha), -c(theta) * s(alpha), a * s(theta)],
            [0, s(alpha), c(alpha), d],
            [0, 0, 0, 1],
        ])

    transform = (
        dh(t[0], d1, 0, np.pi / 2)
        @ dh(t[1], 0, a2, 0)
        @ dh(t[2], 0, a3, 0)
        @ dh(t[3], d4, 0, np.pi / 2)
        @ dh(t[4], d5, 0, -np.pi / 2)
        @ dh(t[5], d6, 0, 0)
    )

    return np.array([transform[0, 3], transform[1, 3], transform[2, 3]]), transform[:3, :3]


def fairino_f5_ik(target_pose, seed, lambda_eff=0.0, joint_limits=None, maxiter=1000):
    """
    Inverse kinematics using L-BFGS-B with optional efficiency regularization.

    Objective:
        ||fk(q).position - target.position||^2
        + orientation_weight * orientation_error
        + lambda_eff * ||q - seed||^2
    """
    import numpy as np

    target_pose = require_numeric_list(target_pose, "target_pose")
    seed = require_numeric_list(seed, "seed")
    target_pos = np.array(target_pose[:3], dtype=float)
    target_rotation = rotation_matrix_from_zyx_euler(*target_pose[3:], np)
    limits = joint_limits or DEFAULT_JOINT_LIMITS

    def cost(joints):
        pos, rotation = fairino_f5_fk(joints)
        pos_err = np.sum((pos - target_pos) ** 2)
        ori_err = 3.0 - np.trace(target_rotation.T @ rotation)
        pose_cost = pos_err + 500.0 * ori_err
        efficiency_cost = float(lambda_eff) * np.sum((joints - seed) ** 2)
        return pose_cost + efficiency_cost

    try:
        from scipy.optimize import minimize

        result = minimize(
            cost,
            np.array(seed, dtype=float),
            method="L-BFGS-B",
            bounds=limits,
            options={"maxiter": int(maxiter)},
        )
        if not result.success:
            return None
        solution = [float(joint) for joint in result.x]
        iterations = int(result.nit)
        solver = "L-BFGS-B"
    except ModuleNotFoundError:
        fallback = damped_least_squares_ik(
            target_pos,
            target_rotation,
            np.array(seed, dtype=float),
            limits,
            int(maxiter),
            float(lambda_eff),
            np,
        )
        if fallback is None:
            return None
        solution = [float(joint) for joint in fallback["joints"]]
        iterations = int(fallback["iterations"])
        solver = "DLS"

    if solution is None:
        return None

    final_pos, final_rotation = fairino_f5_fk(np.array(solution, dtype=float))
    pos_err = np.linalg.norm(final_pos - target_pos)
    angle_arg = np.clip((np.trace(target_rotation.T @ final_rotation) - 1) / 2, -1, 1)
    ori_err = np.degrees(np.arccos(angle_arg))
    motion = np.sum(np.abs(np.array(solution) - np.array(seed, dtype=float)))

    return {
        "joints": [round(joint, 4) for joint in solution],
        "pos_err": float(pos_err),
        "ori_err": float(ori_err),
        "motion": float(motion),
        "iterations": iterations,
        "lambda": float(lambda_eff),
        "solver": solver,
    }


def orientation_error_vector(target_rotation, current_rotation, np):
    error = 0.5 * (
        np.cross(current_rotation[:, 0], target_rotation[:, 0])
        + np.cross(current_rotation[:, 1], target_rotation[:, 1])
        + np.cross(current_rotation[:, 2], target_rotation[:, 2])
    )
    return error


def damped_least_squares_ik(target_pos, target_rotation, seed, limits, maxiter, lambda_eff, np):
    joints = np.array(seed, dtype=float)
    lower = np.array([item[0] for item in limits], dtype=float)
    upper = np.array([item[1] for item in limits], dtype=float)
    joints = np.clip(joints, lower, upper)
    ori_weight = 180.0
    damping = 8.0
    delta = 1e-3
    best_joints = joints.copy()
    best_cost = float("inf")

    for iteration in range(max(1, maxiter)):
        pos, rotation = fairino_f5_fk(joints)
        pos_error = target_pos - pos
        ori_error = orientation_error_vector(target_rotation, rotation, np)
        error = np.concatenate([pos_error, ori_weight * ori_error])
        regularization_error = math.sqrt(max(lambda_eff, 0.0)) * (np.array(seed, dtype=float) - joints)

        pos_cost = float(np.sum(pos_error ** 2))
        ori_cost = float(np.sum((ori_weight * ori_error) ** 2))
        reg_cost = float(lambda_eff * np.sum((joints - seed) ** 2))
        current_cost = pos_cost + ori_cost + reg_cost
        if current_cost < best_cost:
            best_cost = current_cost
            best_joints = joints.copy()

        if np.linalg.norm(pos_error) < 0.5 and np.linalg.norm(ori_error) < math.radians(0.5):
            return {"joints": joints, "iterations": iteration + 1}

        jacobian = np.zeros((6, 6), dtype=float)
        for index in range(6):
            moved = joints.copy()
            moved[index] = min(upper[index], moved[index] + delta)
            pos2, rotation2 = fairino_f5_fk(moved)
            pos_error2 = target_pos - pos2
            ori_error2 = orientation_error_vector(target_rotation, rotation2, np)
            error2 = np.concatenate([pos_error2, ori_weight * ori_error2])
            jacobian[:, index] = (error2 - error) / delta

        augmented_jacobian = jacobian
        augmented_error = error
        if lambda_eff > 0:
            augmented_jacobian = np.vstack([jacobian, math.sqrt(lambda_eff) * np.eye(6)])
            augmented_error = np.concatenate([error, regularization_error])

        lhs = augmented_jacobian.T @ augmented_jacobian + (damping ** 2) * np.eye(6)
        rhs = -augmented_jacobian.T @ augmented_error
        try:
            step = np.linalg.solve(lhs, rhs)
        except np.linalg.LinAlgError:
            step = np.linalg.lstsq(lhs, rhs, rcond=None)[0]

        step = np.clip(step, -8.0, 8.0)
        candidate = np.clip(joints + step, lower, upper)
        candidate_pos, candidate_rotation = fairino_f5_fk(candidate)
        candidate_pos_error = target_pos - candidate_pos
        candidate_ori_error = orientation_error_vector(target_rotation, candidate_rotation, np)
        candidate_cost = (
            float(np.sum(candidate_pos_error ** 2))
            + float(np.sum((ori_weight * candidate_ori_error) ** 2))
            + float(lambda_eff * np.sum((candidate - seed) ** 2))
        )

        if candidate_cost <= current_cost:
            joints = candidate
            damping = max(1.0, damping * 0.7)
        else:
            damping = min(80.0, damping * 1.8)

    return {"joints": best_joints, "iterations": maxiter}


def solve_from_payload(payload):
    target_pose = (
        payload.get("target_pose")
        or payload.get("pose")
        or payload.get("targetPose")
    )
    seed = payload.get("seed") or payload.get("current_joints") or payload.get("joints") or DEFAULT_SEED
    lambda_eff = float(payload.get("lambda_eff", payload.get("lambda", 0.0)))
    maxiter = int(payload.get("maxiter", 1000))

    joint_limits = payload.get("joint_limits")
    if joint_limits is not None:
        if not isinstance(joint_limits, list) or len(joint_limits) != 6:
            raise ValueError("joint_limits 必须包含 6 个 [min, max] 数组")
        joint_limits = [(float(item[0]), float(item[1])) for item in joint_limits]

    start = time.time()
    result = fairino_f5_ik(target_pose, seed, lambda_eff, joint_limits, maxiter)
    elapsed_ms = (time.time() - start) * 1000

    if result is None:
        return {
            "success": False,
            "mode": "求逆解",
            "result": "求逆解失败",
            "message": "未找到满足约束的逆解",
            "target_pose": target_pose,
            "seed": seed,
            "lambda_eff": lambda_eff,
            "elapsed_ms": round(elapsed_ms, 2),
        }

    metric = (
        f"位置误差: {result['pos_err']:.4f} mm | "
        f"姿态误差: {result['ori_err']:.4f} deg | "
        f"关节总运动: {result['motion']:.2f} deg | "
        f"迭代: {result['iterations']} | "
        f"求解器: {result['solver']}"
    )

    return {
        "success": True,
        "mode": "求逆解",
        "result": "求逆解成功",
        "target_pose": target_pose,
        "seed": seed,
        "joints": result["joints"],
        "pos_err": result["pos_err"],
        "ori_err": result["ori_err"],
        "motion": result["motion"],
        "iterations": result["iterations"],
        "lambda_eff": result["lambda"],
        "solver": result["solver"],
        "elapsed_ms": round(elapsed_ms, 2),
        "metric": metric,
    }


def main():
    try:
        payload = {}
        if "--stdin" in sys.argv:
            raw = sys.stdin.read()
            payload = json.loads(raw) if raw.strip() else {}
        elif len(sys.argv) >= 2:
            payload["target_pose"] = json.loads(sys.argv[1])
            if len(sys.argv) >= 3:
                payload["seed"] = json.loads(sys.argv[2])
            if len(sys.argv) >= 4:
                payload["lambda_eff"] = float(sys.argv[3])

        output(solve_from_payload(payload))
    except ModuleNotFoundError as exc:
        output({
            "success": False,
            "mode": "求逆解",
            "result": "求逆解失败",
            "message": f"缺少 Python 依赖: {exc.name}，请安装 numpy 和 scipy",
            "error": str(exc),
        })
    except Exception as exc:
        output({
            "success": False,
            "mode": "求逆解",
            "result": "求逆解失败",
            "message": str(exc),
            "error": str(exc),
        })


if __name__ == "__main__":
    main()
