"""正运动学算法入口（阶段 C）。"""
import json
import sys

from robot_model import ROBOT_MODEL, forward_kinematics, matrix_to_euler_deg


def main():
    payload = json.load(sys.stdin) if sys.stdin.isatty() is False else {}
    joints = payload.get("joints", ROBOT_MODEL["homeJoints"])
    frame = forward_kinematics(joints)
    result = {
        **frame,
        "orientationDeg": matrix_to_euler_deg(frame["T"][:3][:3]),
        "modelId": ROBOT_MODEL["id"],
    }
    print(json.dumps({"success": True, "result": result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
