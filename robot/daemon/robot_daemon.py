#!/usr/bin/env python
"""
常驻机器人守护进程（B1）

协议：stdin/stdout JSON lines
  命令: {"id":"...", "action":"move_joints", "params":{...}}
  响应: {"type":"response","id":"...","ok":true,"data":{...}}
  状态: {"type":"state","ts":"...","data":{...}}  5Hz
  日志: 全部走 stderr（避免污染协议）

特性：
  - 单 worker 串行执行命令
  - emergency_stop / cancel 可中断当前运动等待
  - 状态包采样（关节/TCP/急停/碰撞）
  - 仿真模式 IPRIS_ROBOT_SIM=1
"""
import argparse
import json
import os
import queue
import sys
import threading
import time
import traceback
from datetime import datetime, timezone

# ---------------------------------------------------------------------------
# 保护协议通道：fd 1 只给 JSON 协议，所有 print 走 stderr
# ---------------------------------------------------------------------------
_PROTO_FD = os.dup(1)
os.dup2(2, 1)
sys.stdout = sys.stderr
_PROTO = os.fdopen(_PROTO_FD, 'w', buffering=1, encoding='utf-8')
_WRITE_LOCK = threading.Lock()

# Windows 下 sys.stdin 默认可能按 GBK 解码；协议固定为 UTF-8 JSON Lines
try:
    sys.stdin.reconfigure(encoding='utf-8', errors='replace')
except Exception:  # noqa: BLE001
    pass


def emit(obj):
    line = json.dumps(obj, ensure_ascii=False)
    with _WRITE_LOCK:
        _PROTO.write(line + '\n')
        _PROTO.flush()


# ---------------------------------------------------------------------------
# 导入机器人客户端（其依赖 Robot.py 的 print 已被重定向到 stderr）
# ---------------------------------------------------------------------------
ROBOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROBOT_DIR)
try:
    from robot_client import RobotClient
except Exception as exc:  # noqa: BLE001
    emit({"type": "fatal", "message": f"导入 RobotClient 失败: {exc}"})
    raise


class RobotDaemon:
    def __init__(self, ip, state_hz=5):
        self.ip = ip
        self.state_hz = max(1, min(20, int(state_hz)))
        self.robot = RobotClient(ip=ip)
        self.abort_event = threading.Event()
        self.queue = queue.PriorityQueue()
        self.seq = 0
        self.current_id = None
        self.current_lock = threading.Lock()
        self.connect_lock = threading.Lock()
        self.estop = False
        self.hw_estop = False
        self.speed_percent = 100.0
        self.safety = {
            "softLimitEnabled": True,
            "jointLimitDeg": 175.0,
            "workspace": {"min": [0.0, -600.0, -200.0], "max": [1000.0, 600.0, 1000.0]},
            "disconnectPolicy": "stop",
            "collisionAction": "stop"
        }
        self._last_connected = None
        self._last_collision = 0
        self.running = True

    # ------------------------------------------------------------------
    # 基础
    # ------------------------------------------------------------------
    def connect(self):
        """串行化连接过程，避免初始连接与命令重连并发创建多个 RPC"""
        with self.connect_lock:
            if self.robot.is_connected():
                return True, "already connected"
            try:
                ok, msg = self.robot.connect()
                return bool(ok), msg
            except Exception as exc:  # noqa: BLE001
                return False, str(exc)

    def ensure_connected(self):
        if self.robot.is_connected():
            return True, "connected"
        return self.connect()

    def initial_connect(self):
        ok, msg = self.connect()
        print(f"[daemon] connect: {msg}", file=sys.stderr)

    def enqueue(self, cmd, priority):
        self.seq += 1
        self.queue.put((priority, self.seq, cmd))

    def _scale_speed(self, speed):
        """应用全局速度倍率（1%–100%）"""
        try:
            value = float(speed) * self.speed_percent / 100.0
        except Exception:  # noqa: BLE001
            value = float(speed)
        return max(1.0, min(100.0, value))

    def current_joints(self):
        robot = self.robot
        if getattr(robot, "_simulated", False):
            return [float(v) for v in robot._sim_joints]
        pkg = getattr(robot._robot, "robot_state_pkg", None) if robot._robot is not None else None
        if pkg is not None:
            return [float(v) for v in pkg.jt_cur_pos]
        success, joints, _ = robot.get_joint_positions()
        return [float(v) for v in joints] if success else None

    def current_tcp(self):
        robot = self.robot
        if getattr(robot, "_simulated", False):
            return [float(v) for v in robot._sim_tcp]
        pkg = getattr(robot._robot, "robot_state_pkg", None) if robot._robot is not None else None
        if pkg is not None:
            return [float(v) for v in pkg.tl_cur_pos]
        success, pose, _ = robot.get_tcp_position()
        return [float(v) for v in pose] if success else None

    def _safe_stop(self):
        try:
            self.robot.stop_motion()
        except Exception as exc:  # noqa: BLE001
            print(f"[daemon] stop_motion error: {exc}", file=sys.stderr)

    def _safe_estop(self):
        self.estop = True
        self.abort_event.set()
        try:
            _, msg = self.robot.emergency_stop()
            print(f"[daemon] emergency_stop: {msg}", file=sys.stderr)
        except Exception as exc:  # noqa: BLE001
            print(f"[daemon] emergency_stop error: {exc}", file=sys.stderr)

    def cancel_current(self):
        self.abort_event.set()
        threading.Thread(target=self._safe_stop, daemon=True).start()

    def emit_alarm(self, code, message, level="critical"):
        emit({
            "type": "alarm",
            "ts": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "level": level,
            "code": code,
            "message": message
        })

    def apply_policy(self, action):
        if action == "estop":
            if self.safety.get("emergencyStopEnabled", True):
                threading.Thread(target=self._safe_estop, daemon=True).start()
            else:
                threading.Thread(target=self._safe_stop, daemon=True).start()
        elif action == "stop":
            threading.Thread(target=self._safe_stop, daemon=True).start()

    def _check_joints(self, joints):
        if not self.safety.get("softLimitEnabled", True):
            return None
        try:
            limit = abs(float(self.safety.get("jointLimitDeg", 175.0)))
        except Exception:  # noqa: BLE001
            limit = 175.0
        for i, value in enumerate(joints):
            try:
                numeric = float(value)
            except Exception:  # noqa: BLE001
                continue
            if abs(numeric) > limit:
                return f"J{i + 1} 超出软限位 ±{limit:g}°"
        return None

    def _check_pose(self, pose):
        if not self.safety.get("softLimitEnabled", True):
            return None
        workspace = self.safety.get("workspace") or {}
        low = workspace.get("min") or [0, -600, -200]
        high = workspace.get("max") or [1000, 600, 1000]
        for index, label in enumerate(("X", "Y", "Z")):
            try:
                value = float(pose[index])
                lo = float(low[index])
                hi = float(high[index])
            except Exception:  # noqa: BLE001
                continue
            if value < lo or value > hi:
                return f"TCP {label} 超出工作空间 {lo:g}~{hi:g}mm"
        return None

    # ------------------------------------------------------------------
    # 命令分发
    # ------------------------------------------------------------------
    def action(self, action, params, cancel_event):
        robot = self.robot

        if action == "status":
            return {
                "success": True,
                "connected": bool(robot.is_connected()),
                "estop": bool(self.estop or self.hw_estop),
                "message": "Robot is connected" if robot.is_connected() else "Robot is not connected"
            }

        if action == "connect":
            # 主动连接（幂等：已连接直接返回）。不触发动作，用于"测试连接/应用 IP 后重连"。
            ok, msg = self.connect()
            return {"success": bool(ok), "connected": bool(ok), "message": msg}

        if action == "set_safety":
            data = params or {}
            self.safety["softLimitEnabled"] = bool(data.get("softLimitEnabled", True))
            try:
                self.safety["jointLimitDeg"] = abs(float(data.get("jointLimitDeg", 175)))
            except Exception:  # noqa: BLE001
                self.safety["jointLimitDeg"] = 175.0
            workspace = data.get("workspace") or {}
            low = workspace.get("min") or [0, -600, -200]
            high = workspace.get("max") or [1000, 600, 1000]
            try:
                self.safety["workspace"] = {
                    "min": [float(v) for v in low[:3]],
                    "max": [float(v) for v in high[:3]]
                }
            except Exception:  # noqa: BLE001
                self.safety["workspace"] = {
                    "min": [0.0, -600.0, -200.0],
                    "max": [1000.0, 600.0, 1000.0]
                }
            self.safety["disconnectPolicy"] = str(data.get("disconnectPolicy", "stop"))
            self.safety["collisionAction"] = str(data.get("collisionAction", "stop"))
            self.safety["emergencyStopEnabled"] = data.get("emergencyStopEnabled", True) is not False
            return {"success": True, "safety": self.safety}

        if action == "emergency_stop":
            if not self.safety.get("emergencyStopEnabled", True):
                return {"success": False, "message": "后端急停已在配置中心禁用，请使用硬件急停"}
            # 故障安全：先锁定软件急停与中止信号，再尝试下发硬件停止
            self.estop = True
            self.abort_event.set()
            ok, msg = robot.emergency_stop()
            return {
                "success": True,
                "estop": True,
                "hardwareStopped": bool(ok),
                "message": msg if ok else f"软件急停已锁定（{msg}）"
            }

        if action == "reset_estop":
            self.estop = False
            self.hw_estop = False
            self.abort_event.clear()
            return {"success": True, "message": "急停标志已复位（硬件急停需物理复位）"}

        if action == "stop":
            ok, msg = robot.stop_motion()
            return {"success": bool(ok), "message": msg}

        if action == "set_speed":
            try:
                percent = float(params.get("percent", 100))
            except Exception:  # noqa: BLE001
                percent = 100.0
            self.speed_percent = max(1.0, min(100.0, percent))
            return {"success": True, "speedPercent": self.speed_percent}

        if action in ("joints", "tcp", "waypoints", "move_joints", "move_tcp",
                      "jog", "grasp", "place", "execute_trajectory", "execute_joint_trajectory",
                      "save_waypoint", "gripper"):
            if self.estop:
                return {"success": False, "message": "急停状态下禁止运动"}
            ok, msg = self.ensure_connected()
            if not ok:
                return {"success": False, "message": f"机器人未连接: {msg}"}

        if action == "joints":
            success, joints, msg = robot.get_joint_positions()
            return {"success": bool(success), "joints": joints, "message": msg}

        if action == "tcp":
            success, pose, msg = robot.get_tcp_position()
            return {"success": bool(success), "pose": pose, "message": msg}

        if action == "waypoints":
            success, waypoints, msg = robot.load_waypoints()
            return {"success": bool(success), "waypoints": waypoints, "message": msg}

        if action == "move_joints":
            joints = params.get("joints") or []
            if len(joints) != 6:
                return {"success": False, "message": "joints 需要 6 个值"}
            limit_error = self._check_joints(joints)
            if limit_error:
                return {"success": False, "message": limit_error}
            success, msg = robot.move_joints(
                *joints,
                self._scale_speed(params.get("speed", 50)),
                timeout=float(params.get("motion_timeout", 60)),
                cancel_event=cancel_event
            )
            return {"success": bool(success), "message": msg}

        if action == "move_tcp":
            pose = params.get("pose") or []
            if len(pose) != 6:
                return {"success": False, "message": "pose 需要 6 个值"}
            limit_error = self._check_pose(pose)
            if limit_error:
                return {"success": False, "message": limit_error}
            success, msg = robot.move_to_position(
                *pose,
                self._scale_speed(params.get("speed", 50)),
                timeout=float(params.get("motion_timeout", 60)),
                cancel_event=cancel_event
            )
            return {
                "success": bool(success),
                "message": msg,
                "motionDone": bool(success) and bool(getattr(robot, "_simulated", False)),
                "source": "sim" if getattr(robot, "_simulated", False) else "controller"
            }

        if action == "sim_scene":
            # 阶段 E：仿真场景登记。只有登记过的对象才可能产生附着/释放证据。
            if not getattr(robot, "_simulated", False):
                return {"success": False, "message": "仅仿真适配器支持场景初始化"}
            try:
                summary = robot.sim_reset_scene(
                    objects=params.get("objects") or [],
                    placement_zone=params.get("placementZone") or None,
                    grasp_tolerance_mm=float(params.get("graspToleranceMm", 10.0))
                )
            except Exception as exc:  # noqa: BLE001
                return {"success": False, "message": f"仿真场景参数无效: {exc}"}
            return {
                "success": True,
                "message": f"仿真场景已初始化: {len(summary.get('objectIds', []))} 个对象",
                "scene": summary
            }

        if action == "execute_joint_trajectory":
            # 阶段 E：按规划器输出的关节轨迹执行；路点已由适配层转换为角度（机器人接口单位）。
            # 真机轨迹能力未核实，明确拒绝。
            if not getattr(robot, "_simulated", False):
                return {"success": False, "message": "真机关节轨迹执行能力未核实，仅仿真适配器支持"}
            waypoints = params.get("waypoints") or []
            if not isinstance(waypoints, list) or len(waypoints) < 2:
                return {"success": False, "message": "轨迹至少需要 2 个关节路点"}
            for wp in waypoints:
                if not isinstance(wp, (list, tuple)) or len(wp) != 6:
                    return {"success": False, "message": "关节路点必须为 6 个值"}
                limit_error = self._check_joints(wp)
                if limit_error:
                    return {"success": False, "message": limit_error}
            # TCP 必须由实际执行的关节正解得出；请求 endTcp 只作交叉校验。
            # 逐路点同步关节与 TCP，取消/急停后状态停在最后应用的路点，不留下「关节动、TCP 旧」的窗口。
            try:
                execution = robot.sim_execute_joint_trajectory(
                    waypoints, params.get("endTcp"), float(params.get("endTcpToleranceMm", 2.0)),
                    should_cancel=cancel_event.is_set, should_estop=lambda: self.estop)
            except Exception as exc:  # noqa: BLE001
                return {"success": False, "message": f"仿真关节轨迹执行失败: {exc}"}
            if not execution["accepted"]:
                reason = execution.get("reason")
                if reason == "END_TCP_MISMATCH":
                    delta = execution.get("endTcpDeltaMm")
                    delta_text = f"{delta:.3f}" if delta is not None else "未知"
                    return {
                        "success": False,
                        "message": f"请求 endTcp 与关节轨迹正解偏差 {delta_text}mm，拒绝执行",
                        "errorCode": "END_TCP_MISMATCH",
                        "computedTcp": execution.get("computedTcp"),
                        "endTcpDeltaMm": delta
                    }
                message = "急停状态下禁止运动" if reason == "ROBOT_ESTOPPED" else "轨迹执行已取消"
                return {
                    "success": False,
                    "message": message,
                    "errorCode": reason,
                    # 部分执行时关节与 TCP 已同步到最后应用的路点。
                    "finalJoints": execution.get("finalJoints"),
                    "tcp": execution.get("computedTcp"),
                    "executedWaypoints": execution.get("executedWaypoints"),
                    "partial": execution.get("partial")
                }
            return {
                "success": True,
                "message": f"模拟关节轨迹执行完成: {execution['executedWaypoints']} 个路点",
                "motionDone": True,
                "source": "sim",
                "waypointCount": len(waypoints),
                "executedWaypoints": execution["executedWaypoints"],
                "finalJoints": execution["finalJoints"],
                "tcp": execution["computedTcp"],
                "tcpSource": "sim-fk",
                "endTcpDeltaMm": execution["endTcpDeltaMm"]
            }

        if action == "gripper":
            gripper_action = str(params.get("action", "close"))
            position = int(params.get("position", 50))
            object_id = params.get("objectId")
            success, msg = robot.gripper_control(gripper_action, position, object_id)
            data = {
                "success": bool(success),
                "message": msg,
                "gripper": gripper_action,
                "position": position
            }
            sim_evidence = getattr(robot, "_sim_last_gripper", None)
            if getattr(robot, "_simulated", False) and isinstance(sim_evidence, dict):
                for key in ("attachedObjectId", "releasedObjectId", "graspDistanceMm",
                            "placementDistanceMm", "withinPlacementZone", "objectEvidenceReason"):
                    if key in sim_evidence:
                        data[key] = sim_evidence[key]
            return data

        if action == "jog":
            mode = params.get("mode", "joint")
            try:
                axis = int(params.get("axis", 0))
                direction = 1 if float(params.get("direction", 1)) >= 0 else -1
                step = abs(float(params.get("step", 1)))
            except Exception:  # noqa: BLE001
                return {"success": False, "message": "点动参数无效"}
            if axis < 0 or axis > 5:
                return {"success": False, "message": "轴索引必须是 0-5"}
            if step <= 0:
                return {"success": False, "message": "步长必须大于 0"}
            speed = self._scale_speed(params.get("speed", 20))
            timeout = float(params.get("motion_timeout", 30))

            if mode == "joint":
                current = self.current_joints()
                if not current or len(current) != 6:
                    return {"success": False, "message": "无法读取当前关节角"}
                target = list(current)
                target[axis] += direction * step
                limit_error = self._check_joints(target)
                if limit_error:
                    return {"success": False, "message": limit_error}
                ok, msg = robot.move_joints(*target, speed, timeout=timeout, cancel_event=cancel_event)
                return {
                    "success": bool(ok),
                    "message": msg,
                    "mode": "joint",
                    "axis": axis,
                    "speedUsed": speed,
                    "joints": target if ok else current
                }

            current = self.current_tcp()
            if not current or len(current) != 6:
                return {"success": False, "message": "无法读取当前 TCP 位姿"}
            target = list(current)
            target[axis] += direction * step
            limit_error = self._check_pose(target)
            if limit_error:
                return {"success": False, "message": limit_error}
            ok, msg = robot.move_to_position(*target, speed, timeout=timeout, cancel_event=cancel_event)
            return {
                "success": bool(ok),
                "message": msg,
                "mode": "cartesian",
                "axis": axis,
                "speedUsed": speed,
                "tcp": target if ok else current
            }

        if action == "grasp":
            pose = params.get("pose") or []
            if len(pose) != 6:
                return {"success": False, "message": "pose 需要 6 个值"}
            limit_error = self._check_pose(pose)
            if limit_error:
                return {"success": False, "message": limit_error}
            success, msg = robot.grasp_at_position(
                *pose,
                int(params.get("gripper_position", 50)),
                self._scale_speed(params.get("speed", 30)),
                timeout=float(params.get("motion_timeout", 60)),
                cancel_event=cancel_event
            )
            return {"success": bool(success), "message": msg}

        if action == "place":
            pose = params.get("pose") or []
            if len(pose) != 6:
                return {"success": False, "message": "pose 需要 6 个值"}
            limit_error = self._check_pose(pose)
            if limit_error:
                return {"success": False, "message": limit_error}
            success, msg = robot.place_at_position(
                *pose,
                self._scale_speed(params.get("speed", 30)),
                timeout=float(params.get("motion_timeout", 60)),
                cancel_event=cancel_event
            )
            return {"success": bool(success), "message": msg}

        if action == "execute_trajectory":
            ids = [str(v) for v in (params.get("waypoint_ids") or [])]
            success_wp, waypoints, wp_msg = robot.load_waypoints()
            if success_wp:
                selected = [wp for wp in waypoints if wp["id"] in ids]
                for wp in selected:
                    limit_error = self._check_joints(wp.get("joints") or [])
                    if limit_error:
                        return {"success": False, "message": f"路点 {wp.get('name', '')} {limit_error}"}
            success, msg = robot.execute_trajectory(
                ids,
                self._scale_speed(params.get("speed", 30)),
                timeout=float(params.get("motion_timeout", 60)),
                cancel_event=cancel_event
            )
            return {"success": bool(success), "message": msg}

        if action == "delete_waypoint":
            waypoint_id = str(params.get("waypoint_id") or "").strip()
            if not waypoint_id:
                return {"success": False, "message": "缺少路点 ID"}
            success, msg = robot.delete_waypoint(waypoint_id)
            return {"success": bool(success), "message": msg}

        if action == "rename_waypoint":
            waypoint_id = str(params.get("waypoint_id") or "").strip()
            name = str(params.get("name") or "").strip()
            if not waypoint_id:
                return {"success": False, "message": "缺少路点 ID"}
            success, msg = robot.rename_waypoint(waypoint_id, name)
            return {"success": bool(success), "message": msg}

        if action == "save_waypoint":
            name = params.get("name")
            joints = params.get("joints")
            if not name:
                return {"success": False, "message": "缺少路点名称"}
            if joints:
                limit_error = self._check_joints(joints)
                if limit_error:
                    return {"success": False, "message": limit_error}
                ok, msg = robot.move_joints(
                    *joints,
                    self._scale_speed(30),
                    timeout=float(params.get("motion_timeout", 60)),
                    cancel_event=cancel_event
                )
                if not ok:
                    return {"success": False, "message": msg}
            success, msg = robot.save_waypoint(name)
            return {"success": bool(success), "message": msg}

        return {"success": False, "message": f"未知动作: {action}"}

    # ------------------------------------------------------------------
    # Worker：串行执行
    # ------------------------------------------------------------------
    def worker(self):
        while self.running:
            try:
                priority, seq, cmd = self.queue.get(timeout=0.5)
            except queue.Empty:
                continue

            if cmd.get("action") == "__shutdown__":
                self.running = False
                break

            self.abort_event.clear()
            with self.current_lock:
                self.current_id = cmd.get("id")
            started = time.time()
            response = None

            try:
                data = self.action(cmd.get("action"), cmd.get("params") or {}, self.abort_event)
                ok = bool(data.get("success", True))
                response = {
                    "type": "response",
                    "id": cmd.get("id"),
                    "ok": ok,
                    "data": data,
                    "durationMs": int((time.time() - started) * 1000)
                }
                if not ok:
                    message = data.get("message") or "执行失败"
                    code = data.get("errorCode")
                    if not code:
                        if "取消" in message:
                            code = "ROBOT_CANCELLED"
                        elif "急停" in message:
                            code = "ROBOT_ESTOPPED"
                        else:
                            code = "ROBOT_ERROR"
                    response["error"] = {"code": code, "message": message}
            except Exception as exc:  # noqa: BLE001
                response = {
                    "type": "response",
                    "id": cmd.get("id"),
                    "ok": False,
                    "error": {"code": "ROBOT_ERROR", "message": str(exc)},
                    "trace": traceback.format_exc()
                }
            finally:
                with self.current_lock:
                    self.current_id = None

            if response:
                emit(response)

    # ------------------------------------------------------------------
    # 状态采样
    # ------------------------------------------------------------------
    def sample_state(self):
        robot = self.robot
        connected = False
        joints = []
        tcp = []
        robot_state = 0
        motion_done = 0
        safety = [0, 0]
        collision = 0

        try:
            connected = bool(robot.is_connected())
            if getattr(robot, "_simulated", False):
                connected = True
                joints = [float(v) for v in robot._sim_joints]
                tcp = [float(v) for v in robot._sim_tcp]
                robot_state = 1
                motion_done = 1
            elif connected and robot._robot is not None:
                pkg = getattr(robot._robot, "robot_state_pkg", None)
                if pkg is not None:
                    joints = [float(v) for v in pkg.jt_cur_pos]
                    tcp = [float(v) for v in pkg.tl_cur_pos]
                    robot_state = int(pkg.robot_state)
                    motion_done = int(pkg.motion_done)
                    safety = [int(pkg.safety_stop0_state), int(pkg.safety_stop1_state)]
                    collision = int(getattr(pkg, "collisionState", 0))
                    self.hw_estop = bool(getattr(pkg, "EmergencyStop", 0))
        except Exception as exc:  # noqa: BLE001
            print(f"[daemon] state error: {exc}", file=sys.stderr)

        estop = bool(self.estop or self.hw_estop or any(safety))
        return {
            "connected": connected,
            "estop": estop,
            "robotState": robot_state,
            "motionDone": motion_done,
            "joints": joints,
            "tcp": tcp,
            "safety": safety,
            "collision": collision,
            "currentCommandId": self.current_id,
            "queueLength": self.queue.qsize(),
            "speedPercent": self.speed_percent,
            "simulated": bool(getattr(robot, "_simulated", False))
        }

    def state_loop(self):
        interval = 1.0 / self.state_hz
        while self.running:
            data = self.sample_state()

            connected = bool(data.get("connected"))
            if self._last_connected is True and not connected:
                self.emit_alarm("ROBOT_DISCONNECTED", "机械臂连接丢失", "critical")
                self.apply_policy(self.safety.get("disconnectPolicy", "stop"))
            self._last_connected = connected

            collision = int(data.get("collision") or 0)
            if collision and not self._last_collision:
                self.emit_alarm("ROBOT_COLLISION", "检测到碰撞", "critical")
                self.apply_policy(self.safety.get("collisionAction", "stop"))
            self._last_collision = collision

            emit({
                "type": "state",
                "ts": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "data": data
            })
            time.sleep(interval)

    # ------------------------------------------------------------------
    # 主循环
    # ------------------------------------------------------------------
    def run(self):
        emit({
            "type": "hello",
            "data": {
                "ip": self.ip,
                "simulated": bool(getattr(self.robot, "_simulated", False)),
                "stateHz": self.state_hz
            }
        })

        # 仿真模式在启动阶段预热正解模型（numpy 首次导入不计入首个轨迹命令的超时预算）。
        if getattr(self.robot, "_simulated", False):
            try:
                self.robot._sim_robot_model()
                print("[daemon] sim kinematics preloaded", file=sys.stderr)
            except Exception as exc:  # noqa: BLE001
                print(f"[daemon] sim kinematics preload failed: {exc}", file=sys.stderr)

        # 先启动 worker / 状态线程，保证连接期间也有 5Hz 状态帧（connected=false）
        threading.Thread(target=self.worker, daemon=True).start()
        threading.Thread(target=self.state_loop, daemon=True).start()
        threading.Thread(target=self.initial_connect, daemon=True).start()

        try:
            for line in sys.stdin:
                line = line.strip()
                if not line:
                    continue
                try:
                    cmd = json.loads(line)
                except Exception as exc:  # noqa: BLE001
                    print(f"[daemon] bad command: {exc}", file=sys.stderr)
                    continue

                action = cmd.get("action")
                cid = cmd.get("id")

                if action == "shutdown":
                    emit({"type": "response", "id": cid, "ok": True, "data": {"success": True}})
                    self.running = False
                    self.abort_event.set()
                    self.queue.put((0, 0, {"action": "__shutdown__"}))
                    break

                if action == "cancel":
                    self.cancel_current()
                    emit({
                        "type": "response",
                        "id": cid,
                        "ok": True,
                        "data": {"success": True, "message": "已请求取消当前运动"}
                    })
                    continue

                if action == "emergency_stop":
                    self.abort_event.set()

                priority = 0 if action == "emergency_stop" else (
                    1 if action == "reset_estop" else (
                        2 if action in ("status", "joints", "tcp", "waypoints", "set_speed", "set_safety") else 3
                    )
                )
                self.enqueue({"id": cid, "action": action, "params": cmd.get("params") or {}}, priority)
        except KeyboardInterrupt:
            pass
        finally:
            self.running = False
            self.abort_event.set()
            try:
                if self.safety.get("disconnectPolicy") == "estop":
                    self.robot.emergency_stop()
                else:
                    self.robot.stop_motion()
            except Exception:  # noqa: BLE001
                pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--ip", default=os.environ.get("ROBOT_IP", "192.168.58.4"))
    parser.add_argument("--state-hz", type=int, default=5)
    args = parser.parse_args()

    daemon = RobotDaemon(args.ip, args.state_hz)
    daemon.run()


if __name__ == "__main__":
    main()
