#!/usr/bin/env python
"""阶段 E 仿真轨迹证据自检（直接调用仿真适配器，不启动守护进程）。

验证要点：
1. 轨迹 TCP 必须由轨迹终点关节的正运动学得出，不能直接采用请求里的 endTcp；
2. 请求 endTcp 与正解偏差超容差时必须拒绝执行；
3. 对象附着/释放证据必须建立在正解 TCP 与场景物体/放置区的关系上。

退出码 0 表示全部通过；任何失败打印 FAIL 并以非零退出。
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ['IPRIS_ROBOT_SIM'] = '1'
sys.path.insert(0, os.path.join(ROOT, 'robot'))
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
except Exception:  # noqa: BLE001
    pass

from robot_client import RobotClient  # noqa: E402

failures = []


def check(ok, label, detail=None):
    if ok:
        print(f'PASS {label}', flush=True)
    else:
        failures.append(label)
        print(f'FAIL {label}: {detail!r}', flush=True)


client = RobotClient('127.0.0.1')
zero = [0.0] * 6
computed = client.sim_forward_kinematics_tcp(zero)
check(abs(computed[0]) < 1e-6 and abs(computed[1]) < 1e-6 and abs(computed[2] - 1060) < 1e-3,
      '全零关节正解 TCP = [0,0,1060]', computed)

mismatch = client.sim_check_joint_trajectory([zero, zero], [500, 0, 70, 180, 0, 0])
check(mismatch['accepted'] is False and mismatch['reason'] == 'END_TCP_MISMATCH'
      and mismatch['endTcpDeltaMm'] > 2,
      '请求 endTcp 与关节轨迹正解不一致时拒绝执行', mismatch)

accepted = client.sim_check_joint_trajectory([zero, zero], [0, 0, 1060, 180, 0, 0])
check(accepted['accepted'] is True and abs(accepted['computedTcp'][2] - 1060) < 1e-3,
      '正解 TCP 与请求一致时通过交叉校验', accepted)

# 场景与夹持：TCP 必须是正解值；未到达物体、未夹持、放置区外均不得产生证据。
client._sim_tcp = [0.0, 0.0, 1060.0, 180.0, 0.0, 0.0]
client.sim_reset_scene(
    objects=[{'id': 'obj-plan', 'positionBaseMm': [500, 0, 70]}],
    placement_zone={'centerMm': [500, 0, 70], 'toleranceMm': 20},
    grasp_tolerance_mm=10
)
client.gripper_control('close', 50, 'obj-plan')
check(client._sim_last_gripper.get('attachedObjectId') is None
      and client._sim_last_gripper.get('objectEvidenceReason') == 'GRIPPER_NOT_AT_OBJECT',
      '正解 TCP 未到达物体时不得产生附着证据', client._sim_last_gripper)

client.gripper_control('open', 0)
check(client._sim_last_gripper.get('releasedObjectId') is None
      and client._sim_last_gripper.get('objectEvidenceReason') == 'OBJECT_NOT_ATTACHED',
      '未夹持任何对象时打开不得产生释放证据', client._sim_last_gripper)

client.sim_reset_scene(
    objects=[{'id': 'obj-fk', 'positionBaseMm': [0, 0, 1060]}],
    placement_zone={'centerMm': [0, 0, 1060], 'toleranceMm': 5},
    grasp_tolerance_mm=10
)
client._sim_tcp = accepted['computedTcp']
client.gripper_control('close', 50, 'obj-fk')
distance = client._sim_last_gripper.get('graspDistanceMm')
check(client._sim_last_gripper.get('attachedObjectId') == 'obj-fk'
      and distance is not None and float(distance) < 1e-3,
      '正解 TCP 到达物体时产生附着证据', client._sim_last_gripper)

client.gripper_control('open', 0)
check(client._sim_last_gripper.get('releasedObjectId') == 'obj-fk'
      and client._sim_last_gripper.get('withinPlacementZone') is True,
      '放置区内释放产生释放证据', client._sim_last_gripper)

# 中途取消：关节与 TCP 必须同步到最后应用的路点，旧 TCP 位置的对象不再被夹持。
home_deg = [0.0, -20.0, 35.0, 0.0, 55.0, 0.0]
home_tcp = client.sim_forward_kinematics_tcp(home_deg)
client.sim_reset_scene(
    objects=[{'id': 'obj-old-tcp', 'positionBaseMm': [0, 0, 1060]}],
    placement_zone={'centerMm': [0, 0, 1060], 'toleranceMm': 20},
    grasp_tolerance_mm=10
)
client._sim_joints = [0.0] * 6
client._sim_tcp = client.sim_forward_kinematics_tcp([0.0] * 6)
cancel_calls = {'count': 0}


def should_cancel():
    cancel_calls['count'] += 1
    return cancel_calls['count'] > 1  # 第一个路点应用后取消


partial = client.sim_execute_joint_trajectory(
    [home_deg, home_deg], home_tcp, should_cancel=should_cancel, step_delay_s=0)
check(partial['accepted'] is False and partial['reason'] == 'ROBOT_CANCELLED'
      and partial['executedWaypoints'] == 1,
      '第一个路点后取消返回部分执行结果', partial)
check(client._sim_joints == [float(v) for v in home_deg]
      and abs(client._sim_tcp[0] - home_tcp[0]) < 1e-3
      and abs(client._sim_tcp[2] - home_tcp[2]) < 1e-3
      and abs(client._sim_tcp[2] - 1060.0) > 100.0,
      '取消后关节与 TCP 同步到最后应用路点（不再是旧 TCP）',
      {'joints': client._sim_joints, 'tcp': client._sim_tcp, 'expectedTcp': home_tcp})

client.gripper_control('close', 50, 'obj-old-tcp')
check(client._sim_last_gripper.get('attachedObjectId') is None
      and client._sim_last_gripper.get('objectEvidenceReason') == 'GRIPPER_NOT_AT_OBJECT',
      '取消后不得对旧 TCP 位置对象产生附着证据', client._sim_last_gripper)

client.sim_reset_scene(
    objects=[{'id': 'obj-new-tcp', 'positionBaseMm': home_tcp[:3]}],
    placement_zone={'centerMm': home_tcp[:3], 'toleranceMm': 5},
    grasp_tolerance_mm=10
)
client.gripper_control('close', 50, 'obj-new-tcp')
check(client._sim_last_gripper.get('attachedObjectId') == 'obj-new-tcp',
      '取消后的正解 TCP 状态可用于后续附着判定', client._sim_last_gripper)

# 仿真 move_joints 也必须同步 TCP，避免遗留陈旧 TCP 状态。
client.sim_reset_scene(objects=[], placement_zone=None)
client._sim_joints = [0.0] * 6
client._sim_tcp = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0]  # 故意写成陈旧值
client.move_joints(*home_deg)
check(abs(client._sim_tcp[0] - home_tcp[0]) < 1e-3
      and abs(client._sim_tcp[2] - home_tcp[2]) < 1e-3,
      '仿真 move_joints 同步正解 TCP', {'tcp': client._sim_tcp, 'expectedTcp': home_tcp})

sys.exit(1 if failures else 0)
