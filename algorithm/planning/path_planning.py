"""确定性关节路径规划与轨迹回放（阶段 C）。"""
import hashlib
import json
import math
import sys

import numpy as np

from robot_model import ROBOT_MODEL, SIM_SCENE, forward_kinematics, rad


def _point_in_box(point, box, radius):
    return all(box["min"][i] - radius <= point[i] <= box["max"][i] + radius for i in range(3))


def check_joint_path(start, goal, scene=None, samples=24):
    boxes = (scene or SIM_SCENE).get("boxes", [])
    radius = ROBOT_MODEL["linkRadiusMm"]
    min_clearance = float("inf")
    for step in range(samples + 1):
        t = step / samples
        joints = [a + (b - a) * t for a, b in zip(start, goal)]
        for index, (value, joint) in enumerate(zip(joints, ROBOT_MODEL["joints"])):
            if value < rad(joint["min"]) - 1e-9 or value > rad(joint["max"]) + 1e-9:
                return {"safe": False, "reason": f"JOINT_LIMIT_{joint['id']}", "minClearanceMm": 0}
        frame = forward_kinematics(joints)
        points = frame["points"] + [frame["position"]]
        for j in range(len(points) - 1):
            for k in range(13):
                s = k / 12
                point = [points[j][i] + (points[j + 1][i] - points[j][i]) * s for i in range(3)]
                for box in boxes:
                    if _point_in_box(point, box, radius):
                        return {"safe": False, "reason": f"COLLISION_{box.get('id', 'box')}", "minClearanceMm": 0}
                    distance = min(max(box["min"][i] - point[i], 0, point[i] - box["max"][i]) for i in range(3))
                    min_clearance = min(min_clearance, distance - radius)
    return {"safe": True, "minClearanceMm": None if min_clearance == float("inf") else min_clearance}


def _canonical(value):
    if isinstance(value, dict):
        return {key: _canonical(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_canonical(item) for item in value]
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        rounded = round(float(value), 9)
        return 0.0 if rounded == 0 else rounded
    return value


def _trajectory_hash(trajectory):
    payload = json.dumps(_canonical(trajectory), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def validate_scene(scene):
    if not isinstance(scene, dict) or not scene.get("id") or not scene.get("version") \
            or not isinstance(scene.get("boxes"), list):
        return "SCENE_REQUIRED"
    return None


def _scene_hash(scene):
    return hashlib.sha256(json.dumps(_canonical(scene), sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _robot_model_hash():
    return hashlib.sha256(json.dumps(_canonical(ROBOT_MODEL), sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def joint_limit_reason(joints):
    for value, joint in zip(joints, ROBOT_MODEL["joints"]):
        if value < rad(joint["min"]) - 1e-9 or value > rad(joint["max"]) + 1e-9:
            return f"JOINT_LIMIT_{joint['id']}"
    return None


def plan(start, goal, scene=None, samples=24, target_position_mm=None, target_version=None):
    invalid_scene = validate_scene(scene)
    if invalid_scene:
        return {"success": False, "reason": invalid_scene, "trajectory": None}
    invalid_joint = joint_limit_reason(start) or joint_limit_reason(goal)
    if invalid_joint:
        return {"success": False, "reason": invalid_joint, "trajectory": None}
    direct = check_joint_path(start, goal, scene, samples)
    selected = {"kind": "direct", **direct} if direct["safe"] else None
    attempts = [{"kind": "direct", **direct}]
    if not selected:
        offsets = [
            [0.35, 0, 0, 0, 0, 0], [-0.35, 0, 0, 0, 0, 0],
            [0, 0.35, 0, 0, 0, 0], [0, -0.35, 0, 0, 0, 0],
            [0, 0, 0.4, 0, 0, 0], [0, 0, -0.4, 0, 0, 0],
        ]
        for offset in offsets:
            via = [a + (b - a) * 0.5 + o * 0.5 for a, b, o in zip(start, goal, offset)]
            first = check_joint_path(start, via, scene, samples)
            second = check_joint_path(via, goal, scene, samples)
            attempts.append({"kind": "via", "safe": first["safe"] and second["safe"], "via": via})
            if first["safe"] and second["safe"]:
                selected = {"kind": "via", "via": via, "safe": True}
                break
    if not selected:
        state = 0x2f6e2b1

        def random():
            nonlocal state
            state = (1664525 * state + 1013904223) & 0xFFFFFFFF
            return state / 0x100000000

        for _ in range(600):
            via = [rad(j["min"]) + random() * (rad(j["max"]) - rad(j["min"])) for j in ROBOT_MODEL["joints"]]
            if not check_joint_path(start, via, scene, samples)["safe"]:
                continue
            if not check_joint_path(via, goal, scene, samples)["safe"]:
                continue
            selected = {"kind": "sampled-via", "via": via, "safe": True}
            break
    if not selected:
        return {"success": False, "reason": "PATH_BLOCKED", "attempts": attempts, "trajectory": None}
    waypoints = [start, selected["via"], goal] if selected.get("via") else [start, goal]
    goal_frame = forward_kinematics(goal)
    goal_position = goal_frame["position"]
    goal_rotation = np.asarray(goal_frame["T"], dtype=float)[:3, :3].tolist()
    trajectory = {
        "robotModelId": ROBOT_MODEL["id"],
        "robotModelVersion": ROBOT_MODEL["version"],
        "robotModelHash": _robot_model_hash(),
        "sceneId": (scene or SIM_SCENE).get("id", SIM_SCENE["id"]),
        "sceneVersion": scene["version"],
        "sceneHash": _scene_hash(scene),
        "planner": "direct-v1" if selected["kind"] == "direct"
                   else "sampled-via-v1" if selected["kind"] == "sampled-via" else "via-joint-v1",
        "waypoints": waypoints,
        "samplesPerSegment": samples,
        "minClearanceMm": selected.get("minClearanceMm"),
        "collisionFree": True,
        # 绑定该轨迹规划的目标：末端位置、末端姿态（旋转矩阵，约定无关）与目标版本。
        # 消费侧据此核对「当前目标」（位置+姿态+版本），任一改变即拒绝旧轨迹。
        "targetJoints": [round(v, 9) for v in goal],
        "targetPositionMm": [round(v, 4) for v in goal_position],
        "targetRotationMatrix": [[round(v, 6) for v in row] for row in goal_rotation],
        "targetVersion": target_version if target_version is not None else "auto",
    }
    if target_position_mm is not None:
        trajectory["requestTargetMm"] = [round(float(v), 4) for v in target_position_mm]
    trajectory["hash"] = _trajectory_hash(trajectory)
    return {"success": True, "reason": None, "trajectory": trajectory}


def _rot_angle_deg(m1, m2):
    """两个 3x3 旋转矩阵之间的测地角（度），约定无关：acos((trace(R1^T R2)-1)/2)。"""
    R = np.asarray(m1, dtype=float) @ np.asarray(m2, dtype=float).T
    c = (float(np.trace(R)) - 1.0) / 2.0
    c = max(-1.0, min(1.0, c))
    return math.degrees(math.acos(c))


def replay(trajectory, scene=None, expected_target=None, target_tolerance_mm=2.0):
    if validate_scene(scene):
        return False
    if trajectory.get("robotModelId") != ROBOT_MODEL["id"] \
            or str(trajectory.get("robotModelVersion")) != str(ROBOT_MODEL["version"]) \
            or trajectory.get("robotModelHash") != _robot_model_hash():
        return False
    if trajectory.get("sceneId") != scene.get("id") \
            or str(trajectory.get("sceneVersion")) != str(scene.get("version")) \
            or trajectory.get("sceneHash") != _scene_hash(scene):
        return False
    copy = {k: v for k, v in trajectory.items() if k != "hash"}
    if _trajectory_hash(copy) != trajectory.get("hash"):
        return False
    waypoints = trajectory.get("waypoints")
    if not isinstance(waypoints, list) or len(waypoints) < 2:
        return False
    for start, goal in zip(waypoints, waypoints[1:]):
        result = check_joint_path(start, goal, scene, int(trajectory.get("samplesPerSegment", 24)))
        if not result["safe"]:
            return False
    # 消费侧目标一致性：若提供了当前目标，末端必须仍落在此目标容差内，否则旧轨迹拒绝。
    if expected_target is not None:
        terminal = forward_kinematics_position(waypoints[-1])
        dist = sum((terminal[i] - float(expected_target[i])) ** 2 for i in range(3)) ** 0.5
        if dist > float(target_tolerance_mm):
            return False
    return True


def _finite(values, count=None):
    """数值有限性：NaN/inf 一律视为无效目标。"""
    for v in (values if count is None else values[:count]):
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            return False
        if not math.isfinite(float(v)):
            return False
    return True


def _rotation_matrix(current_target):
    """当前目标的旋转矩阵（约定无关）；缺省/无效（NaN/inf、非 3x3、非正交、det≠1）返回 None。

    必须通过几何校验：正交（R·Rᵀ≈I）且 det≈+1。拒绝缩放矩阵（如 2R）、反射矩阵与任意九元素数组。
    """
    pose = current_target.get("rotationMatrix") if isinstance(current_target, dict) else None
    if pose is None:
        return None
    try:
        matrix = np.asarray(pose, dtype=float)
    except (ValueError, TypeError):
        return None
    if matrix.shape == (9,):
        matrix = matrix.reshape(3, 3)
    elif matrix.shape != (3, 3):
        return None
    if not np.all(np.isfinite(matrix)):
        return None
    # 几何校验用 1e-3 容差：既接受 6 位小数舍入的合法旋转，也拒绝缩放（det=8）、反射（det=-1）与任意九元素数组。
    if abs(float(np.linalg.det(matrix)) - 1.0) > 1e-3:  # 排除缩放/反射（det 必须 ≈ +1）
        return None
    if float(np.linalg.norm(matrix @ matrix.T - np.eye(3))) > 1e-3:  # 必须正交
        return None
    return matrix


def _version_of(current_target):
    """当前目标版本；仅接受非空字符串，否则 None。"""
    if isinstance(current_target, dict):
        value = current_target.get("version")
        if isinstance(value, str) and value:
            return value
    return None


def consume(trajectory, scene, current_target, target_tolerance_mm=2.0, orientation_tolerance_deg=2.0):
    """消费侧门控（fail-closed）：一条轨迹只有在「提供了有效且一致地当前目标」时才可被使用。

    当前目标为必需输入，且必须同时提供：
      - position：有限的位置三元组；
      - rotationMatrix：有效的 3x3 旋转矩阵（不得缺省或含 NaN/inf，姿态校验不可被绕过）；
      - version：目标更新版本（每次目标变化应产生可区分版本，据此使旧轨迹失效）。
    拒绝原因：
      - 缺位置 / 结构不合法 → CONSUME_TARGET_REQUIRED；位置非有限 → CONSUME_TARGET_NOT_FINITE。
      - 缺旋转矩阵 / 旋转矩阵无效（NaN/inf/非 3x3/det≠1）→ CONSUME_ROTATION_INVALID。
      - 缺目标版本 → CONSUME_VERSION_REQUIRED。
      - 版本/场景/哈希/限位/碰撞任一不通过 → TRAJ_INVALID。
      - 轨迹未绑定目标版本/姿态（历史或残缺轨迹）→ TRAJ_BINDING_REQUIRED（可读但不可消费）。
      - 当前目标版本与轨迹绑定版本不一致 → TRAJ_TARGET_VERSION_MISMATCH（即便 <2mm 也拒绝）。
      - 姿态（旋转矩阵测地角）超差或末端位置偏离超容差 → TRAJ_STALE_TARGET。
    消费入口（path_plan 处理器）必须走本门控，而不是可省略目标的裸 replay()。
    """
    position = current_target.get("position") if isinstance(current_target, dict) else current_target
    if not isinstance(position, (list, tuple)) or len(position) != 3:
        return {"usable": False, "reason": "CONSUME_TARGET_REQUIRED", "distanceMm": None}
    if not _finite(position, 3):
        return {"usable": False, "reason": "CONSUME_TARGET_NOT_FINITE", "distanceMm": None}

    target_rotation = _rotation_matrix(current_target)
    if target_rotation is None:
        return {"usable": False, "reason": "CONSUME_ROTATION_INVALID", "distanceMm": None}

    version = _version_of(current_target)
    if version is None:
        return {"usable": False, "reason": "CONSUME_VERSION_REQUIRED", "distanceMm": None}

    # 完整版本/几何/碰撞校验（裸回放），再做目标一致性。
    if not replay(trajectory, scene):
        return {"usable": False, "reason": "TRAJ_INVALID", "distanceMm": None}
    waypoints = trajectory.get("waypoints")
    if not isinstance(waypoints, list) or len(waypoints) < 2:
        return {"usable": False, "reason": "TRAJ_INVALID", "distanceMm": None}

    # 轨迹必须绑定「目标版本」与「目标姿态」才允许消费。剥离绑定字段的历史/残缺轨迹
    # 判为「可读但不可消费」，不得绕过目标一致性校验（即便重算哈希使几何回放通过）。
    if trajectory.get("targetVersion") is None or trajectory.get("targetRotationMatrix") is None:
        return {"usable": False, "reason": "TRAJ_BINDING_REQUIRED", "distanceMm": None}

    # 目标版本一致性：版本改变即拒绝（可识别 <2mm 的目标更新）。
    if str(version) != str(trajectory["targetVersion"]):
        return {"usable": False, "reason": "TRAJ_TARGET_VERSION_MISMATCH", "distanceMm": None}

    terminal = forward_kinematics_position(waypoints[-1])
    dist = sum((terminal[i] - float(position[i])) ** 2 for i in range(3)) ** 0.5
    orientation_delta = _rot_angle_deg(trajectory["targetRotationMatrix"], target_rotation)
    if orientation_delta > float(orientation_tolerance_deg):
        return {"usable": False, "reason": "TRAJ_STALE_TARGET",
                "distanceMm": round(dist, 4), "orientationDeltaDeg": round(orientation_delta, 4)}
    if dist > float(target_tolerance_mm):
        return {"usable": False, "reason": "TRAJ_STALE_TARGET",
                "distanceMm": round(dist, 4), "orientationDeltaDeg": orientation_delta}
    return {"usable": True, "reason": None,
            "distanceMm": round(dist, 4), "orientationDeltaDeg": orientation_delta}


def forward_kinematics_position(joints):
    frame = forward_kinematics(joints)
    return frame["position"]


def trajectory_fresh(trajectory, target_position_mm, position_tolerance_mm=2.0):
    """机械性地判断一条轨迹是否仍对应当前目标：末端关节解出的位置须落在目标容差内。
    微调改变目标后，旧轨迹的末端位置不再匹配 → 返回 False，消费方必须拒绝旧轨迹并重规划。"""
    waypoints = trajectory.get("waypoints") if isinstance(trajectory, dict) else None
    if not isinstance(waypoints, list) or len(waypoints) < 2:
        return {"fresh": False, "reason": "TRAJ_NO_ENDPOINT"}
    terminal = forward_kinematics_position(waypoints[-1])
    target = list(target_position_mm)
    delta = [terminal[i] - target[i] for i in range(3)]
    distance = float(sum(v * v for v in delta) ** 0.5)
    return {
        "fresh": distance <= float(position_tolerance_mm),
        "terminalPositionMm": [round(v, 4) for v in terminal],
        "targetPositionMm": [round(v, 4) for v in target],
        "distanceMm": round(distance, 4),
        "toleranceMm": float(position_tolerance_mm),
        "reason": None if distance <= float(position_tolerance_mm) else "TRAJ_STALE_TARGET"
    }


def main():
    payload = json.load(sys.stdin)
    if payload.get("mode") == "consume":
        # 消费侧 fail-closed 门控：必须提供有效且一致地当前目标（位置+姿态+版本）；
        # 缺少或非有限即拒绝，旧轨迹不得沿用。
        print(json.dumps({"success": True, "result": consume(
            payload["trajectory"], payload.get("scene"),
            payload.get("currentTarget"), payload.get("targetToleranceMm", 2.0),
            payload.get("orientationToleranceDeg", 2.0)
        )}, ensure_ascii=False))
        return
    if payload.get("mode") == "replay":
        expected = payload.get("expectedTarget")
        tol = payload.get("targetToleranceMm", 2.0)
        print(json.dumps({"success": True, "result": {
            "replay": replay(payload["trajectory"], payload.get("scene"), expected, tol)
        }}, ensure_ascii=False))
        return
    if payload.get("mode") == "fresh":
        print(json.dumps({"success": True, "result": trajectory_fresh(
            payload["trajectory"], payload.get("target"), payload.get("toleranceMm", 2.0)
        )}, ensure_ascii=False))
        return
    if payload.get("mode") == "check":
        start = payload.get("start") or ROBOT_MODEL["homeJoints"]
        print(json.dumps({"success": True, "result": check_joint_path(
            start, payload["goal"], payload.get("scene"), int(payload.get("samples", 24))
        )}, ensure_ascii=False))
        return
    if payload.get("mode") == "hash":
        print(json.dumps({"success": True, "result": {
            "hash": _trajectory_hash(payload["trajectory"])
        }}, ensure_ascii=False))
        return
    start = payload.get("start") or ROBOT_MODEL["homeJoints"]
    result = plan(start, payload["goal"], payload.get("scene"), int(payload.get("samples", 24)),
                  target_position_mm=payload.get("requestTarget"), target_version=payload.get("targetVersion"))
    print(json.dumps({"success": True, "result": result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
