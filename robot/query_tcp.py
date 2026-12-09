"""
查询机器人 TCP 位姿（供标定采样使用）

用法: python query_tcp.py '{"ip":"192.168.58.4"}'
输出: {"success":true,"pose":4x4,"tcp":[...],"message":"..."}
"""
import json
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(__file__))

try:
    import numpy as np
    from scipy.spatial.transform import Rotation as Rot
    from robot_client import RobotClient
except Exception as exc:  # noqa: BLE001
    print(json.dumps({"success": False, "message": f"依赖导入失败: {exc}"}, ensure_ascii=False))
    sys.exit(1)


def main():
    try:
        payload = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
        ip = payload.get("ip", "192.168.58.4")

        robot = RobotClient(ip=ip)
        ok, message = robot.connect()
        if not ok:
            print(json.dumps({"success": False, "message": message}, ensure_ascii=False))
            return

        success, tcp, msg = robot.get_tcp_position()
        if not success or len(tcp) < 6:
            print(json.dumps({"success": False, "message": msg or "获取 TCP 失败"}, ensure_ascii=False))
            return

        x, y, z, rx, ry, rz = [float(v) for v in tcp[:6]]
        # Fairino 约定：RPY(deg)。此处按 XYZ 外旋处理，若现场约定不同只需改这一处。
        R = Rot.from_euler("xyz", [rx, ry, rz], degrees=True).as_matrix()
        T = np.eye(4, dtype=np.float64)
        T[:3, :3] = R
        T[:3, 3] = [x, y, z]

        print(json.dumps({
            "success": True,
            "pose": T.tolist(),
            "tcp": [x, y, z, rx, ry, rz],
            "message": msg
        }, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
