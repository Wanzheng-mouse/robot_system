"""
机械臂操作客户端 - 简化接口
用于模板库安全保护机制中的机械臂连接状态检查
"""
import math
import os
import sys
import time
from typing import Optional, Tuple, List

# 导入 Robot.py 中的 RPC 类
try:
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), 'fairino'))
    from Robot import RPC, RobotStatePkg
except ImportError as e:
    print(f"导入 Robot.py 失败: {e}")
    RPC = None


class RobotClient:
    """机械臂操作客户端"""

    def __init__(self, ip: str = "192.168.58.2", port: int = 8080):
        self.ip = ip
        self.port = port
        self._robot = None  # RPC instance
        self._is_connected = False
        # 无硬件联调模式：IPRIS_ROBOT_SIM=1 时不下发真实运动，用于开发/测试
        self._simulated = os.environ.get("IPRIS_ROBOT_SIM") == "1"
        self._sim_joints = [0.0] * 6
        self._sim_tcp = [0.0] * 6
        # 仿真持物状态：阶段 E 的抓取/放置附着与释放证据（仅仿真）。
        # 只有登记在仿真场景中的对象才可能被夹持或释放到放置区。
        self._sim_held_object = None
        self._sim_last_gripper = {}
        self._sim_objects = {}
        self._sim_placement_zone = None
        self._sim_grasp_tolerance_mm = 10.0
        self._sim_kinematics = None

    def connect(self) -> Tuple[bool, str]:
        """
        连接到机械臂

        Returns:
            Tuple[bool, str]: (是否成功, 状态信息)
        """
        if self._simulated:
            self._is_connected = True
            return True, "模拟模式已连接（未连接真实机械臂）"

        if RPC is None:
            return False, "Robot.py 未找到，请检查路径"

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
                return False, f"无法连接到 {self.ip}，请检查网络"

        except Exception as e:
            self._is_connected = False
            return False, f"连接异常: {str(e)}"

    def wait_motion_done(self, timeout: float = 60.0, poll: float = 0.05, cancel_event=None) -> Tuple[bool, str]:
        """
        轮询状态包中的 motion_done 到位信号，替代 sleep 等待。

        注意：Robot.py 的状态线程会持续替换 robot_state_pkg 对象，
        因此每轮都必须重新读取 self._robot.robot_state_pkg。
        """
        if self._simulated:
            return True, "模拟运动完成"
        if not self._robot:
            return False, "机械臂未连接"
        if getattr(self._robot, "robot_state_pkg", None) is None:
            return False, "未收到机器人状态数据，无法确认运动完成"

        timeout = max(1.0, float(timeout))
        deadline = time.time() + timeout
        command_time = time.time()

        while time.time() < deadline:
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"
            pkg = getattr(self._robot, "robot_state_pkg", None)
            if pkg is not None:
                motion_done = getattr(pkg, "motion_done", 1)
                # 至少等待 0.3s，避免把上一段运动的残留到位信号当作本次完成
                if motion_done == 1 and time.time() - command_time > 0.3:
                    return True, "运动完成"
            time.sleep(poll)

        return False, f"运动超时（{timeout}s），未收到到位信号"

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
        if self._simulated:
            return True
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
        """立即停止机械臂所有运动（法奥 SDK 使用 StopMotion / ImmStopJOG）"""
        if self._simulated:
            return True, "模拟急停已触发"
        if not self._robot or not self.is_connected():
            return False, "机械臂未连接"

        try:
            errors = []
            stop_err = self._robot.StopMotion()
            if stop_err not in (0, None):
                errors.append(f"StopMotion={stop_err}")
            if hasattr(self._robot, "ImmStopJOG"):
                jog_err = self._robot.ImmStopJOG()
                if jog_err not in (0, None):
                    errors.append(f"ImmStopJOG={jog_err}")
            if errors:
                return False, f"硬件停止返回错误码: {', '.join(errors)}"
            return True, "急停已触发"
        except Exception as e:
            return False, f"急停异常: {str(e)}"

    def get_joint_positions(self) -> Tuple[bool, List[float], str]:
        """获取当前关节角度"""
        if self._simulated:
            return True, list(self._sim_joints), "模拟数据"
        if not self._robot:
            return False, [], "机械臂未连接"

        try:
            joints = self._robot.GetActualJointPosDegree()
            return True, list(joints), "获取成功"
        except Exception as e:
            return False, [], f"获取关节角度失败: {str(e)}"

    def move_joints(self, j1: float, j2: float, j3: float, j4: float, j5: float, j6: float, speed: float = 50, timeout: float = 60.0, cancel_event=None) -> Tuple[bool, str]:
        """移动机械臂关节到目标角度，并等待到位信号"""
        if self._simulated:
            time.sleep(min(0.05, max(0.01, timeout / 200.0)))
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"
            self._sim_joints = [float(j1), float(j2), float(j3), float(j4), float(j5), float(j6)]
            # 关节变化必须同步 TCP，避免仿真状态出现「关节已动、TCP 仍旧」的不一致。
            self._sim_tcp = self.sim_forward_kinematics_tcp(self._sim_joints)
            return True, "模拟关节运动完成"
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # MoveJoints(j1, j2, j3, j4, j5, j6, speed, mode)
            self._robot.MoveJoints(float(j1), float(j2), float(j3), float(j4), float(j5), float(j6), float(speed), 0)
            ok, msg = self.wait_motion_done(timeout, cancel_event=cancel_event)
            if not ok:
                return False, f"关节运动失败: {msg}"
            return True, f"关节运动完成: {j1:.1f}°, {j2:.1f}°, {j3:.1f}°, {j4:.1f}°, {j5:.1f}°, {j6:.1f}°"
        except Exception as e:
            return False, f"关节运动失败: {str(e)}"

    def get_tcp_position(self) -> Tuple[bool, List[float], str]:
        """获取当前TCP位置 [x, y, z, rx, ry, rz]"""
        if self._simulated:
            return True, list(self._sim_tcp), "模拟数据"
        if not self._robot:
            return False, [], "机械臂未连接"

        try:
            pose = self._robot.GetActualTcpPose()
            return True, list(pose), "获取成功"
        except Exception as e:
            return False, [], f"获取TCP位置失败: {str(e)}"

    def move_to_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, speed: float = 50, timeout: float = 60.0, cancel_event=None) -> Tuple[bool, str]:
        """移动TCP到目标位置（直线运动），并等待到位信号"""
        if self._simulated:
            time.sleep(min(0.05, max(0.01, timeout / 200.0)))
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"
            self._sim_tcp = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            return True, "模拟直线运动完成"
        if not self._robot:
            return False, "机械臂未连接"

        try:
            # MoveLine(pose, speed, mode) - pose为[x,y,z,rx,ry,rz]
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            ok, msg = self.wait_motion_done(timeout, cancel_event=cancel_event)
            if not ok:
                return False, f"直线运动失败: {msg}"
            return True, f"直线运动完成: ({x:.1f}, {y:.1f}, {z:.1f})"
        except Exception as e:
            return False, f"直线运动失败: {str(e)}"

    @staticmethod
    def _distance3(a, b):
        return sum((float(a[i]) - float(b[i])) ** 2 for i in range(3)) ** 0.5

    def _sim_robot_model(self):
        """惰性导入规划同一运动模型：仅仿真需要，真机模式不加载 numpy。"""
        if self._sim_kinematics is None:
            planning_dir = os.path.abspath(os.path.join(
                os.path.dirname(__file__), '..', 'algorithm', 'planning'))
            if planning_dir not in sys.path:
                sys.path.insert(0, planning_dir)
            import robot_model  # noqa: F401  (延迟导入，避免真机环境依赖)
            self._sim_kinematics = robot_model
        return self._sim_kinematics

    def sim_forward_kinematics_tcp(self, joints_deg):
        """用规划同一模型对仿真关节（角度）正解，返回 [x,y,z,rx,ry,rz]（mm/deg）。"""
        model = self._sim_robot_model()
        joints_rad = [math.radians(float(v)) for v in joints_deg]
        frame = model.forward_kinematics(joints_rad)
        euler = model.matrix_to_euler_deg([row[:3] for row in frame["T"][:3]])
        position = frame["position"]
        return [
            float(position[0]), float(position[1]), float(position[2]),
            float(euler["rx"]), float(euler["ry"]), float(euler["rz"])
        ]

    def sim_check_joint_trajectory(self, waypoints, requested_tcp=None, tolerance_mm=2.0):
        """计算轨迹终点正解 TCP，并对请求 endTcp 做交叉校验（不执行动作）。

        请求 endTcp 不能直接成为证据；偏差超容差时拒绝执行。
        """
        if not isinstance(waypoints, (list, tuple)) or not waypoints:
            raise ValueError('轨迹为空')
        computed_tcp = self.sim_forward_kinematics_tcp(waypoints[-1])
        delta = None
        if isinstance(requested_tcp, (list, tuple)) and len(requested_tcp) == 6:
            delta = self._distance3(computed_tcp[:3], requested_tcp[:3])
            if delta > float(tolerance_mm):
                return {
                    'accepted': False,
                    'reason': 'END_TCP_MISMATCH',
                    'computedTcp': computed_tcp,
                    'endTcpDeltaMm': delta
                }
        return {
            'accepted': True,
            'reason': None,
            'computedTcp': computed_tcp,
            'endTcpDeltaMm': delta
        }

    def sim_execute_joint_trajectory(self, waypoints, requested_tcp=None, tolerance_mm=2.0,
                                     should_cancel=None, should_estop=None, step_delay_s=0.01):
        """按关节路点执行仿真轨迹：每个路点应用后立即用正解同步 TCP。

        - 请求 endTcp 只作交叉校验（不通过则在运动前拒绝）；
        - 取消/急停发生在路点之间：返回部分执行结果，关节与 TCP 停在最后应用的路点；
        - 任何时刻 _sim_joints 与 _sim_tcp 都对应同一关节状态。
        """
        checked = self.sim_check_joint_trajectory(waypoints, requested_tcp, tolerance_mm)
        if not checked['accepted']:
            return {**checked, 'executedWaypoints': 0, 'partial': False,
                    'finalJoints': list(self._sim_joints), 'computedTcp': list(self._sim_tcp)}
        executed = 0
        base = {
            'endTcpDeltaMm': checked.get('endTcpDeltaMm'),
            'partial': False
        }
        for waypoint in waypoints:
            if should_estop is not None and should_estop():
                return {
                    **base, 'accepted': False, 'reason': 'ROBOT_ESTOPPED',
                    'executedWaypoints': executed, 'partial': executed > 0,
                    'finalJoints': list(self._sim_joints), 'computedTcp': list(self._sim_tcp)
                }
            if should_cancel is not None and should_cancel():
                return {
                    **base, 'accepted': False, 'reason': 'ROBOT_CANCELLED',
                    'executedWaypoints': executed, 'partial': executed > 0,
                    'finalJoints': list(self._sim_joints), 'computedTcp': list(self._sim_tcp)
                }
            next_joints = [float(v) for v in waypoint]
            next_tcp = self.sim_forward_kinematics_tcp(next_joints)
            self._sim_joints = next_joints
            self._sim_tcp = next_tcp
            executed += 1
            if step_delay_s:
                time.sleep(step_delay_s)
        return {
            **base, 'accepted': True, 'reason': None,
            'executedWaypoints': executed,
            'finalJoints': list(self._sim_joints),
            'computedTcp': list(self._sim_tcp)
        }

    def sim_reset_scene(self, objects=None, placement_zone=None, grasp_tolerance_mm=10.0):
        """初始化仿真场景：未登记对象不得产生附着/释放证据。"""
        scene = {}
        for item in objects or []:
            object_id = str((item or {}).get("id") or "").strip()
            position = (item or {}).get("positionBaseMm")
            if not object_id:
                raise ValueError("场景对象缺少 id")
            if not isinstance(position, (list, tuple)) or len(position) != 3:
                raise ValueError(f"场景对象 {object_id} 缺少 positionBaseMm")
            scene[object_id] = {
                "position": [float(v) for v in position],
                "attached": False
            }
        zone = None
        if placement_zone:
            center = placement_zone.get("centerMm")
            if not isinstance(center, (list, tuple)) or len(center) != 3:
                raise ValueError("放置区缺少 centerMm")
            zone = {
                "center": [float(v) for v in center],
                "toleranceMm": float(placement_zone.get("toleranceMm", 20.0))
            }
        self._sim_objects = scene
        self._sim_placement_zone = zone
        self._sim_grasp_tolerance_mm = float(grasp_tolerance_mm)
        self._sim_held_object = None
        self._sim_last_gripper = {}
        return {"objectIds": sorted(scene.keys()), "placementZone": zone}

    def gripper_control(self, action: str, position: int = 0, object_id: Optional[str] = None) -> Tuple[bool, str]:
        """控制夹爪: 'open', 'close', 或 0-100 position"""
        if self._simulated:
            self._sim_last_gripper = {"action": action, "position": position}
            if action == "close":
                if not object_id:
                    self._sim_last_gripper["attachedObjectId"] = None
                else:
                    obj = self._sim_objects.get(str(object_id))
                    if obj is None:
                        self._sim_last_gripper.update({
                            "attachedObjectId": None,
                            "objectEvidenceReason": "OBJECT_NOT_IN_SIM_SCENE"
                        })
                    else:
                        distance = self._distance3(self._sim_tcp[:3], obj["position"])
                        self._sim_last_gripper["graspDistanceMm"] = round(distance, 3)
                        if distance <= self._sim_grasp_tolerance_mm:
                            obj["attached"] = True
                            self._sim_held_object = str(object_id)
                            self._sim_last_gripper["attachedObjectId"] = self._sim_held_object
                        else:
                            self._sim_last_gripper.update({
                                "attachedObjectId": None,
                                "objectEvidenceReason": "GRIPPER_NOT_AT_OBJECT"
                            })
            elif action == "open":
                released = self._sim_held_object
                release_position = [float(v) for v in self._sim_tcp[:3]]
                if released is None:
                    self._sim_last_gripper.update({
                        "releasedObjectId": None,
                        "objectEvidenceReason": "OBJECT_NOT_ATTACHED"
                    })
                else:
                    zone = self._sim_placement_zone
                    distance = self._distance3(release_position, zone["center"]) if zone else None
                    within = distance is not None and distance <= float(zone["toleranceMm"])
                    self._sim_last_gripper["placementDistanceMm"] = None if distance is None else round(distance, 3)
                    self._sim_last_gripper["withinPlacementZone"] = within
                    obj = self._sim_objects.get(released)
                    if obj is not None:
                        obj["attached"] = False
                        obj["placedPositionMm"] = release_position
                    if within:
                        self._sim_last_gripper["releasedObjectId"] = released
                    else:
                        self._sim_last_gripper.update({
                            "releasedObjectId": None,
                            "objectEvidenceReason": "OBJECT_NOT_IN_PLACEMENT_ZONE"
                        })
                self._sim_held_object = None
            return True, f"模拟夹爪动作: {action} {position}"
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

    def grasp_at_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, gripper_position: int = 50, speed: float = 30, timeout: float = 60.0, cancel_event=None) -> Tuple[bool, str]:
        """移动到目标位置并执行抓取（运动到位后再闭合夹爪）"""
        gripper_pos = max(0, min(100, int(gripper_position)))
        if self._simulated:
            time.sleep(0.2)
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"
            self._sim_tcp = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            return True, f"模拟抓取完成: ({x:.1f}, {y:.1f}, {z:.1f}), 夹爪位置: {gripper_pos}%"
        if not self._robot:
            return False, "机械臂未连接"

        try:
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            ok, msg = self.wait_motion_done(timeout, cancel_event=cancel_event)
            if not ok:
                return False, f"抓取失败: 移动到目标位姿{msg}"
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"

            self._robot.DO(1, gripper_pos / 100)
            time.sleep(0.3)  # 夹爪动作确认（DI 反馈接入后可替换）

            return True, f"抓取完成: ({x:.1f}, {y:.1f}, {z:.1f}), 夹爪位置: {gripper_pos}%"
        except Exception as e:
            return False, f"抓取失败: {str(e)}"

    def place_at_position(self, x: float, y: float, z: float, rx: float, ry: float, rz: float, speed: float = 30, timeout: float = 60.0, cancel_event=None) -> Tuple[bool, str]:
        """移动到目标位置并释放物品（运动到位后再打开夹爪）"""
        if self._simulated:
            time.sleep(0.2)
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"
            self._sim_tcp = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            return True, f"模拟放置完成: ({x:.1f}, {y:.1f}, {z:.1f})"
        if not self._robot:
            return False, "机械臂未连接"

        try:
            pose = [float(x), float(y), float(z), float(rx), float(ry), float(rz)]
            self._robot.MoveLine(pose, float(speed), 0)
            ok, msg = self.wait_motion_done(timeout, cancel_event=cancel_event)
            if not ok:
                return False, f"放置失败: 移动到目标位姿{msg}"
            if cancel_event is not None and cancel_event.is_set():
                return False, "已取消"

            self._robot.DO(1, 0)
            time.sleep(0.3)

            return True, f"放置完成: ({x:.1f}, {y:.1f}, {z:.1f})"
        except Exception as e:
            return False, f"放置失败: {str(e)}"

    def _waypoints_filename(self) -> str:
        """仿真与真机路点文件隔离，避免仿真路点污染真实机械臂路点数据。"""
        if self._simulated:
            return "waypoints_sim.dat"
        return f"waypoints_{self.ip.replace('.', '_')}.dat"

    def save_waypoint(self, name: str) -> Tuple[bool, str]:
        """保存当前位姿为路点"""
        if self._simulated:
            pose = list(self._sim_tcp)
            joints = list(self._sim_joints)
        elif not self._robot:
            return False, "机械臂未连接"
        else:
            try:
                pose = self._robot.GetActualTcpPose()
                joints = self._robot.GetActualJointPosDegree()
            except Exception as e:
                return False, f"保存路点失败: {str(e)}"

        try:
            timestamp = int(time.time() * 1000)
            waypoint_id = f"wp_{timestamp}"
            # 保存到本地文件（仿真与真机独立存储）
            with open(self._waypoints_filename(), "a", encoding="utf-8") as f:
                f.write(f"{waypoint_id}|{name}|{','.join(map(str, pose))}|{','.join(map(str, joints))}\n")
            return True, f"路点 '{name}' 已保存"
        except Exception as e:
            return False, f"保存路点失败: {str(e)}"

    def delete_waypoint(self, waypoint_id: str) -> Tuple[bool, str]:
        """删除指定路点"""
        import os
        filename = self._waypoints_filename()
        if not os.path.exists(filename):
            return False, "路点文件不存在"
        try:
            with open(filename, "r", encoding="utf-8") as f:
                lines = [line for line in f if line.strip()]
            kept = [line for line in lines if line.split('|', 1)[0] != waypoint_id]
            if len(kept) == len(lines):
                return False, "路点不存在"
            with open(filename, "w", encoding="utf-8") as f:
                f.writelines(kept)
            return True, f"路点 {waypoint_id} 已删除"
        except Exception as e:
            return False, f"删除路点失败: {str(e)}"

    def rename_waypoint(self, waypoint_id: str, new_name: str) -> Tuple[bool, str]:
        """重命名指定路点"""
        import os
        filename = self._waypoints_filename()
        if not os.path.exists(filename):
            return False, "路点文件不存在"
        name = (new_name or "").strip()
        if not name or "|" in name or "\n" in name or "\r" in name:
            return False, "路点名称无效"
        try:
            changed = False
            lines = []
            with open(filename, "r", encoding="utf-8") as f:
                for line in f:
                    if not line.strip():
                        continue
                    parts = line.rstrip("\n").split('|')
                    if parts[0] == waypoint_id:
                        parts[1] = name
                        changed = True
                    lines.append('|'.join(parts) + "\n")
            if not changed:
                return False, "路点不存在"
            with open(filename, "w", encoding="utf-8") as f:
                f.writelines(lines)
            return True, f"路点已重命名为 '{name}'"
        except Exception as e:
            return False, f"重命名路点失败: {str(e)}"

    def load_waypoints(self) -> Tuple[bool, List[dict], str]:
        """加载所有路点"""
        import os
        filename = self._waypoints_filename()
        if not os.path.exists(filename):
            return True, [], "无保存的路点"

        try:
            waypoints = []
            with open(filename, "r", encoding="utf-8") as f:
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

    def execute_trajectory(self, waypoint_ids: List[str], speed: float = 30, timeout: float = 60.0, cancel_event=None) -> Tuple[bool, str]:
        """按顺序执行多个路点的轨迹（每个路点等待到位信号）"""
        if not self._simulated and not self._robot:
            return False, "机械臂未连接"

        try:
            success, waypoints, msg = self.load_waypoints()
            if not success:
                return False, msg

            selected = [wp for wp in waypoints if wp["id"] in waypoint_ids]
            if not selected:
                return False, "未找到指定路点"

            for i, wp in enumerate(selected):
                if cancel_event is not None and cancel_event.is_set():
                    return False, "已取消"
                print(f"正在移动到路点 {i+1}/{len(selected)}: {wp['name']}")
                joints = wp["joints"]
                if self._simulated:
                    self._sim_joints = [float(v) for v in joints]
                    self._sim_tcp = self.sim_forward_kinematics_tcp(self._sim_joints)
                    time.sleep(0.1)
                    continue

                self._robot.MoveJoints(*joints, float(speed), 0)
                ok, wait_msg = self.wait_motion_done(timeout, cancel_event=cancel_event)
                if not ok:
                    return False, f"轨迹在路点 {i+1}/{len(selected)}（{wp['name']}）中断: {wait_msg}"

            return True, f"轨迹执行完成，共 {len(selected)} 个路点"
        except Exception as e:
            return False, f"轨迹执行失败: {str(e)}"

    def stop_motion(self) -> Tuple[bool, str]:
        """停止当前运动（软停止，不等同于急停）"""
        if self._simulated:
            return True, "模拟停止运动"
        if not self._robot:
            return False, "机械臂未连接"
        try:
            error = self._robot.StopMotion()
            if error not in (0, None):
                return False, f"停止运动失败，错误码: {error}"
            return True, "已发送停止指令"
        except Exception as e:
            return False, f"停止运动异常: {str(e)}"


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