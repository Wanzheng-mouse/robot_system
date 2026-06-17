"""
机械臂操作客户端 - 简化接口
用于模板库安全保护机制中的机械臂连接状态检查
"""
import sys
import time
from typing import Optional, Tuple, List

# 导入 Robot.py 中的 RPC 类
IMPORT_ERROR = None
try:
    import os
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'fairino'))
    from Robot import RPC, RobotStatePkg
except ImportError as e:
    IMPORT_ERROR = e
    RPC = None


class RobotClient:
    """机械臂操作客户端"""

    def __init__(self, ip: str = "192.168.58.4", port: int = 8080):
        self.ip = ip
        self.port = port
        self._robot = None  # RPC instance
        self._is_connected = False

    def _normalize_joint_result(self, raw) -> List[float]:
        """Normalize Fairino SDK joint payloads to exactly J1-J6 degrees."""
        if isinstance(raw, tuple):
            raw = list(raw)

        if isinstance(raw, list):
            # Common SDK shape: [err_code, [j1, j2, j3, j4, j5, j6]]
            if len(raw) >= 2 and isinstance(raw[0], (int, float)) and isinstance(raw[1], (list, tuple)):
                if int(raw[0]) != 0:
                    raise RuntimeError(f"SDK返回错误码: {raw[0]}")
                values = list(raw[1])
            # Some versions return [err_code, j1, j2, j3, j4, j5, j6].
            elif len(raw) == 7 and isinstance(raw[0], (int, float)) and int(raw[0]) == 0:
                values = raw[1:]
            else:
                values = raw
        else:
            raise RuntimeError(f"无法识别的关节数据格式: {raw!r}")

        if len(values) < 6:
            raise RuntimeError(f"关节数据不足6个: {values!r}")

        return [float(v) for v in values[:6]]

    def connect(self) -> Tuple[bool, str]:
        """
        连接到机械臂

        Returns:
            Tuple[bool, str]: (是否成功, 状态信息)
        """
        if RPC is None:
            detail = f": {IMPORT_ERROR}" if IMPORT_ERROR else ""
            return False, f"法奥 SDK 未加载，缺少 robot/fairino/Robot.py{detail}"

        try:
            # 创建 RPC 实例 - RPC(ip) 会自动连接
            self._robot = RPC(self.ip)

            # 等待连接初始化完成
            time.sleep(0.5)

            # 检查类变量 is_connect
            self._is_connected = RPC.is_connect

            if self._is_connected:
                return True, f"成功连接到 {self.ip}"
            else:
                return False, f"无法连接到 {self.ip}，请检查机械臂电源、网线、控制器 IP 和网络连通性"

        except Exception as e:
            self._is_connected = False
            return False, f"连接异常: {str(e)}"

    def disconnect(self) -> bool:
        """断开机械臂连接"""
        try:
            if self._robot:
                self._robot.close()
                self._robot = None
            self._is_connected = False
            return True
        except Exception:
            self._is_connected = False
            return False

    def is_connected(self) -> bool:
        """检查机械臂是否已连接"""
        if self._robot and RPC:
            self._is_connected = RPC.is_connect
        return self._is_connected

    def get_status(self) -> dict:
        """获取机械臂详细状态"""
        return {
            "connected": self.is_connected(),
            "ip": self.ip,
            "port": self.port,
            "robot_instance": self._robot is not None
        }

    def reconnect(self, max_retries: int = 3) -> Tuple[bool, str]:
        """重新连接机械臂"""
        for attempt in range(max_retries):
            success, msg = self.connect()
            if success:
                return True, msg
            if attempt < max_retries - 1:
                time.sleep(1)
        return False, f"重连失败，已尝试 {max_retries} 次"

    def emergency_stop(self) -> Tuple[bool, str]:
        """立即停止机械臂所有运动"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # 调用 Robot.py 的停止运动方法（StopMotion 通过 XML-RPC 向控制器下发停止指令）
            self._robot.StopMotion()
            return True, "急停已触发"
        except Exception as e:
            return False, f"急停异常: {str(e)}"

    def get_joint_positions(self) -> Tuple[bool, List[float], str]:
        """获取当前关节角度"""
        if not self._robot:
            return False, [], "机械臂未连接"

        try:
            raw = self._robot.GetActualJointPosDegree()
            joints = self._normalize_joint_result(raw)
            return True, joints, "获取成功"
        except Exception as e:
            return False, [], f"获取关节角度失败: {str(e)}"

    def move_joints(self, j1: float, j2: float, j3: float, j4: float, j5: float, j6: float, speed: float = 50) -> Tuple[bool, str]:
        """移动机械臂关节到目标角度"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # MoveJoints(j1, j2, j3, j4, j5, j6, speed, mode)
            self._robot.MoveJoints(float(j1), float(j2), float(j3), float(j4), float(j5), float(j6), float(speed), 0)
            return True, f"关节运动已启动: {j1:.1f}°, {j2:.1f}°, {j3:.1f}°, {j4:.1f}°, {j5:.1f}°, {j6:.1f}°"
        except Exception as e:
            return False, f"关节运动失败: {str(e)}"

    def get_tcp_position(self) -> Tuple[bool, List[float], str]:
        """获取当前TCP位置 [x, y, z, rx, ry, rz]"""
        if not self._robot:
            return False, [], "机械臂未连接"

        try:
            pose = self._robot.GetActualTcpPose()
            return True, list(pose), "获取成功"
        except Exception as e:
            return False, [], f"获取TCP位置失败: {str(e)}"

    def move_to_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, speed: float = 50) -> Tuple[bool, str]:
        """移动TCP到目标位置（直线运动）"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # MoveLine(pose, speed, mode) - pose为[x,y,z,rx,ry,rz]
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            return True, f"直线运动已启动: ({x:.1f}, {y:.1f}, {z:.1f})"
        except Exception as e:
            return False, f"直线运动失败: {str(e)}"

    def gripper_control(self, action: str, position: int = 0) -> Tuple[bool, str]:
        """控制夹爪: 'open', 'close', 或 0-100 position"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            if action == 'open':
                self._robot.DO(1, 0)  # 假设 DO1 控制夹爪
                return True, "夹爪已打开"
            elif action == 'close':
                self._robot.DO(1, 1)
                return True, "夹爪已关闭"
            else:
                # 位置控制
                pos = max(0, min(100, int(position)))
                self._robot.DO(1, pos / 100)
                return True, f"夹爪位置: {pos}%"
        except Exception as e:
            return False, f"夹爪控制失败: {str(e)}"

    def grasp_at_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, gripper_position: int = 50, speed: float = 30) -> Tuple[bool, str]:
        """移动到目标位置并执行抓取"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # 1. 移动到目标位置
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            time.sleep(1)  # 等待运动到目标位置

            # 2. 等待运动完成
            time.sleep(1)

            # 3. 闭合夹爪执行抓取
            gripper_pos = max(0, min(100, int(gripper_position)))
            self._robot.DO(1, gripper_pos / 100)
            time.sleep(0.5)

            return True, f"抓取完成: ({x:.1f}, {y:.1f}, {z:.1f}), 夹爪位置: {gripper_pos}%"
        except Exception as e:
            return False, f"抓取失败: {str(e)}"

    def place_at_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, speed: float = 30) -> Tuple[bool, str]:
        """移动到目标位置并释放物品"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # 1. 移动到目标位置
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            time.sleep(1)  # 等待运动到目标位置

            # 2. 等待运动完成
            time.sleep(1)

            # 3. 打开夹爪释放物品
            self._robot.DO(1, 0)
            time.sleep(0.5)

            return True, f"放置完成: ({x:.1f}, {y:.1f}, {z:.1f})"
        except Exception as e:
            return False, f"放置失败: {str(e)}"

    def save_waypoint(self, name: str) -> Tuple[bool, str]:
        """保存当前位姿为路点"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            pose = self._robot.GetActualTcpPose()
            joints = self._robot.GetActualJointPosDegree()
            timestamp = int(time.time())
            waypoint_id = f"wp_{timestamp}"
            # 保存到本地文件
            with open(f"waypoints_{self.ip.replace('.', '_')}.dat", "a") as f:
                f.write(f"{waypoint_id}|{name}|{','.join(map(str, pose))}|{','.join(map(str, joints))}\n")
            return True, f"路点 '{name}' 已保存"
        except Exception as e:
            return False, f"保存路点失败: {str(e)}"

    def load_waypoints(self) -> Tuple[bool, List[dict], str]:
        """加载所有路点"""
        import os
        filename = f"waypoints_{self.ip.replace('.', '_')}.dat"
        if not os.path.exists(filename):
            return True, [], "无保存的路点"

        try:
            waypoints = []
            with open(filename, "r") as f:
                for line in f:
                    parts = line.strip().split('|')
                    if len(parts) >= 4:
                        waypoints.append({
                            "id": parts[0],
                            "name": parts[1],
                            "tcp": [float(x) for x in parts[2].split(',')],
                            "joints": [float(x) for x in parts[3].split(',')]
                        })
            return True, waypoints, f"加载了 {len(waypoints)} 个路点"
        except Exception as e:
            return False, [], f"加载路点失败: {str(e)}"

    def execute_trajectory(self, waypoint_ids: List[str], speed: float = 30) -> Tuple[bool, str]:
        """按顺序执行多个路点的轨迹"""
        if not self._robot:
            return False, "机械臂未连接"

        try:
            success, waypoints, msg = self.load_waypoints()
            if not success:
                return False, msg

            selected = [wp for wp in waypoints if wp["id"] in waypoint_ids]
            if not selected:
                return False, "未找到指定路点"

            for i, wp in enumerate(selected):
                print(f"正在移动到路点 {i+1}/{len(selected)}: {wp['name']}")
                joints = wp["joints"]
                self._robot.MoveJoints(*joints, float(speed), 0)
                time.sleep(1)  # 等待运动完成

            return True, f"轨迹执行完成，共 {len(selected)} 个路点"
        except Exception as e:
            return False, f"轨迹执行失败: {str(e)}"


# ==================== 独立测试 ====================
if __name__ == "__main__":
    robot = RobotClient(ip="192.168.58.4")

    print("=" * 40)
    print("机械臂连接测试")
    print("=" * 40)

    success, msg = robot.connect()
    print(f"连接结果: {msg}")

    print(f"当前状态: {robot.get_status()}")

    robot.disconnect()
    print("已断开连接")
