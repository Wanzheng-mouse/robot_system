import math
import numpy as np
import pandas as pd
import cv2
import pyrealsense2 as rs
import os
import time
import sys
from datetime import datetime
import open3d as o3d
from fairino import Robot

# ================================================================
# 路径配置
# ================================================================
current_time = datetime.now().strftime("%Y%m%d_%H%M%S")
BASE_DIR = rf"E:\grade1\project\project\fairino-python-sdk-master\windows\fairino-data\dataset_{current_time}"
os.makedirs(BASE_DIR, exist_ok=True)
print(f"📁 本次采集数据主目录: {BASE_DIR}")

# ================================================================
# 机械臂 / 轨迹参数
# ================================================================
ROBOT_IP  = "192.168.58.4"
CENTER    = np.array([88.0, -595.0, 0.0])
UP        = np.array([0.0, 0.0, 1.0])

STEP      = 15
THETA_MAX = 45

TOP_POSE   = [88.0, -595.0, 349.0, 180.0, 0.0, 180.0]
RADII_LIST = [280.0, 349.0, 420.0]

for r in RADII_LIST:
    os.makedirs(os.path.join(BASE_DIR, f"dist_{int(r)}", "color"), exist_ok=True)
    os.makedirs(os.path.join(BASE_DIR, f"dist_{int(r)}", "depth"), exist_ok=True)

# ================================================================
# 相机参数
# ================================================================
WIDTH, HEIGHT, FPS = 640, 480, 30
CX, CY = 320.0, 240.0


# ================================================================
# 数学核心：FR 机械臂 RPY 外旋约定
# desc_pos 格式：[X, Y, Z, Rx, Ry, Rz]
# RPY 外旋定义：R = Rz(rz) · Ry(ry) · Rx(rx)
# ================================================================

def build_camera_rotmat(pos: np.ndarray, center: np.ndarray) -> np.ndarray:
    """构建使相机 Z 轴严格指向 center 的旋转矩阵。"""
    z_cam = center - pos
    z_cam /= np.linalg.norm(z_cam)

    x_cam = np.cross(UP, z_cam)
    norm_x = np.linalg.norm(x_cam)
    if norm_x < 1e-6:
        x_cam = np.cross(np.array([1.0, 0.0, 0.0]), z_cam)
        norm_x = np.linalg.norm(x_cam)
    x_cam /= norm_x

    y_cam = np.cross(z_cam, x_cam)
    y_cam /= np.linalg.norm(y_cam)

    return np.column_stack([x_cam, y_cam, z_cam])


def rotmat_to_RPY(R: np.ndarray):
    """旋转矩阵 → RPY 外旋角 (rx, ry, rz)，单位：度。R = Rz·Ry·Rx"""
    sy = math.hypot(R[0, 0], R[1, 0])
    if sy > 1e-6:
        rx = math.atan2( R[2, 1],  R[2, 2])
        ry = math.atan2(-R[2, 0],  sy)
        rz = math.atan2( R[1, 0],  R[0, 0])
    else:
        rx = math.atan2(-R[1, 2],  R[1, 1])
        ry = math.atan2(-R[2, 0],  sy)
        rz = 0.0
    return (round(math.degrees(rx), 4),
            round(math.degrees(ry), 4),
            round(math.degrees(rz), 4))


def RPY_to_rotmat(rx_d, ry_d, rz_d) -> np.ndarray:
    """RPY 外旋 → 旋转矩阵，R = Rz·Ry·Rx"""
    rx, ry, rz = map(math.radians, [rx_d, ry_d, rz_d])
    Rx = np.array([[1,           0,            0],
                   [0,  math.cos(rx), -math.sin(rx)],
                   [0,  math.sin(rx),  math.cos(rx)]])
    Ry = np.array([[ math.cos(ry), 0, math.sin(ry)],
                   [0,             1, 0],
                   [-math.sin(ry), 0, math.cos(ry)]])
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0],
                   [math.sin(rz),  math.cos(rz), 0],
                   [0,             0,             1]])
    return Rz @ Ry @ Rx


def _euler_roundtrip_ok(R: np.ndarray, tol_deg=0.05) -> bool:
    """数值稳定性检查：旋转矩阵 → 欧拉角 → 旋转矩阵，误差应极小。"""
    rx, ry, rz = rotmat_to_RPY(R)
    R2 = RPY_to_rotmat(rx, ry, rz)
    return np.max(np.abs(R - R2)) < math.radians(tol_deg)


def _z_axis_aligned(R: np.ndarray, pos: np.ndarray,
                    center: np.ndarray, tol_deg=2.0) -> bool:
    """验证旋转矩阵的 Z 列（相机光轴）是否指向 center。"""
    z_cam  = R[:, 2]
    to_ctr = center - pos
    to_ctr /= np.linalg.norm(to_ctr)
    cos_ang = np.clip(np.dot(z_cam, to_ctr), -1.0, 1.0)
    return math.degrees(math.acos(cos_ang)) < tol_deg


# ================================================================
# 位姿生成：存储格式 [X, Y, Z, Rx, Ry, Rz]
# ================================================================
def generate_poses():
    pose_list = [{"is_safe_pt": True, "pose": TOP_POSE, "dist_label": "safe"}]
    skipped   = 0

    for radius in RADII_LIST:
        dist_label = f"dist_{int(radius)}"
        for theta in range(STEP, THETA_MAX + 1, STEP):
            for phi in range(0, 360, STEP):
                th = math.radians(theta)
                ph = math.radians(phi)

                x = CENTER[0] + radius * math.sin(th) * math.cos(ph)
                y = CENTER[1] + radius * math.sin(th) * math.sin(ph)
                z = CENTER[2] + radius * math.cos(th)
                pos = np.array([x, y, z])

                R = build_camera_rotmat(pos, CENTER)

                if not _euler_roundtrip_ok(R):
                    skipped += 1
                    continue
                if not _z_axis_aligned(R, pos, CENTER):
                    skipped += 1
                    continue

                rx, ry, rz = rotmat_to_RPY(R)
                pose_list.append({
                    "is_safe_pt": False,
                    "pose": [round(x, 3), round(y, 3), round(z, 3), rx, ry, rz],
                    "dist_label": dist_label
                })

    if skipped:
        print(f"ℹ️  共跳过 {skipped} 个奇点位姿")
    return pose_list


def save_planned_poses_to_excel(pose_list, save_dir):
    records = [{"Index": i + 1,
                "Distance": p.get("dist_label", "safe"),
                "X(mm)":   p["pose"][0],
                "Y(mm)":   p["pose"][1],
                "Z(mm)":   p["pose"][2],
                "Rx(deg)": p["pose"][3],
                "Ry(deg)": p["pose"][4],
                "Rz(deg)": p["pose"][5]}
               for i, p in enumerate(pose_list)]
    path = os.path.join(save_dir, "planned_trajectory_poses.xlsx")
    pd.DataFrame(records).to_excel(path, index=False)
    print(f"📁 规划位姿已保存至: {path}")


def visualize_poses(pose_data_list, center):
    print("\n🔍 启动 3D 可视化窗口（蓝色 Z 轴应全部指向红色球心）")
    geometries = []

    sphere = o3d.geometry.TriangleMesh.create_sphere(radius=15.0)
    sphere.translate(center)
    sphere.paint_uniform_color([1.0, 0.0, 0.0])
    geometries.append(sphere)
    geometries.append(
        o3d.geometry.TriangleMesh.create_coordinate_frame(size=100.0, origin=[0, 0, 0]))

    for item in pose_data_list:
        if item["is_safe_pt"]:
            continue
        x, y, z, rx, ry, rz = item["pose"]
        frame = o3d.geometry.TriangleMesh.create_coordinate_frame(size=50.0)
        R = RPY_to_rotmat(rx, ry, rz)
        frame.rotate(R, center=(0, 0, 0))
        frame.translate((x, y, z))
        geometries.append(frame)

    o3d.visualization.draw_geometries(
        geometries, window_name="确认位姿：蓝色Z轴应全部指向红色球心")


# ================================================================
# 机械臂安全配置
# ================================================================
def setup_robot_safety(robot):
    print("\n🛡️ 配置安全防护...")
    try:
        robot.ClearError()
        robot.ResetAllError()
        time.sleep(0.5)
        print("   [状态重置] 历史错误已清除。")
    except Exception:
        pass

    res_limit = robot.GetJointSoftLimitDeg(1)
    if isinstance(res_limit, tuple) and res_limit[0] == 0:
        vals = res_limit[1] if isinstance(res_limit[1], list) else res_limit[1:]
        if len(vals) >= 12:
            n_limits = [vals[0], vals[2], vals[4], vals[6], vals[8],  vals[10]]
            p_limits = [vals[1], vals[3], vals[5], vals[7], vals[9],  vals[11]]
            robot.SetLimitNegative(n_limits)
            robot.SetLimitPositive(p_limits)
            print("   [关节限位] 软限位已激活。")
    print("✅ 安全防护部署完毕\n")


def move_J_to(robot, pose_fr) -> bool:
    """pose_fr 格式：[X, Y, Z, Rx, Ry, Rz]"""
    ik = robot.GetInverseKin(0, pose_fr, -1)
    if not (isinstance(ik, tuple) and len(ik) >= 2 and ik[0] == 0):
        print(f"      ❌ IK 逆解失败: {ik}")
        return False
    j_pos    = [float(j) for j in ik[1]]
    err      = robot.MoveJ(joint_pos=j_pos, tool=1, user=0,
                           desc_pos=pose_fr, vel=40.0, acc=40.0, ovl=100.0)
    err_code = err[0] if isinstance(err, tuple) else err
    if err_code != 0:
        print(f"      ❌ MoveJ 失败，错误码: {err_code}")
        return False
    return True


# ================================================================
# 初始对准预览：将机械臂移至 TOP_POSE 并显示实时画面
# ================================================================
def preview_top_pose(pipeline, align, robot):
    print("\n" + "=" * 60)
    print("  初始位姿预览")
    print("=" * 60)

    if robot is not None:
        print("👉 机械臂移动至 TOP_POSE ...")
        if move_J_to(robot, [float(v) for v in TOP_POSE]):
            time.sleep(4.0)
        else:
            print("❌ TOP_POSE 移动失败，请检查机械臂状态。")
            sys.exit(1)

    print("👀 确认画面正常后按 Enter 继续，按 q 退出")
    WIN = "Preview - Press ENTER to start"
    cv2.namedWindow(WIN, cv2.WINDOW_AUTOSIZE)

    while True:
        frames = pipeline.wait_for_frames()
        af     = align.process(frames)
        cf     = af.get_color_frame()
        if not cf:
            continue

        img    = np.asanyarray(cf.get_data())
        h, w   = img.shape[:2]
        cx, cy = w // 2, h // 2

        cv2.line(img, (cx - 40, cy), (cx + 40, cy), (0, 255, 0), 2)
        cv2.line(img, (cx, cy - 40), (cx, cy + 40), (0, 255, 0), 2)
        cv2.putText(img, "ENTER to confirm / Q to quit", (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 255, 0), 2)

        cv2.imshow(WIN, img)
        key = cv2.waitKey(1)
        if key == 13:
            print("✅ 预览确认完毕，开始采集。")
            break
        elif key in (ord('q'), ord('Q')):
            pipeline.stop()
            cv2.destroyAllWindows()
            sys.exit(0)

    cv2.destroyAllWindows()


# ================================================================
# 主控采集流程
# ================================================================
def collect_dataset(pose_list):
    robot = Robot.RPC(ROBOT_IP)
    setup_robot_safety(robot)

    pipeline = rs.pipeline()
    cfg      = rs.config()
    cfg.enable_stream(rs.stream.color, WIDTH, HEIGHT, rs.format.bgr8, FPS)
    cfg.enable_stream(rs.stream.depth, WIDTH, HEIGHT, rs.format.z16,  FPS)
    profile  = pipeline.start(cfg)
    align    = rs.align(rs.stream.color)

    for _ in range(30):
        pipeline.wait_for_frames()

    global CX, CY
    intr = (profile.get_stream(rs.stream.color)
            .as_video_stream_profile()
            .get_intrinsics())
    CX, CY = intr.ppx, intr.ppy

    preview_top_pose(pipeline, align, robot)

    def grab_fresh():
        for _ in range(3):
            pipeline.wait_for_frames()
        af = align.process(pipeline.wait_for_frames())
        return af.get_color_frame(), af.get_depth_frame()

    try:
        cv2.namedWindow("Vision Debug", cv2.WINDOW_AUTOSIZE)

        for i, item in enumerate(pose_list):
            is_safe    = item["is_safe_pt"]
            pose       = item["pose"]
            dist_label = item.get("dist_label", "safe")

            x, y, z, rx, ry, rz = pose
            pose_fr = [float(x), float(y), float(z),
                       float(rx), float(ry), float(rz)]

            tag = "🛡️ 安全点" if is_safe else "🎯 采样点"
            print(f"\n[{i + 1}/{len(pose_list)}] {tag}  →  {pose_fr}")

            if not move_J_to(robot, pose_fr):
                continue
            time.sleep(1.0)

            # 移动期间持续刷新画面
            t0 = time.time()
            while time.time() - t0 < 0.5:
                cf_tmp, _ = grab_fresh()
                if cf_tmp:
                    img_tmp = np.asanyarray(cf_tmp.get_data())
                    cv2.circle(img_tmp, (int(CX), int(CY)), 8, (0, 0, 255), 2)
                    cv2.imshow("Vision Debug", img_tmp)
                    cv2.waitKey(10)

            if is_safe:
                continue

            cf, df = grab_fresh()
            if not cf or not df:
                print("  ❌ 获取画面失败，跳过。")
                continue

            color_img = np.asanyarray(cf.get_data())
            depth_img = np.asanyarray(df.get_data())

            dbg = color_img.copy()
            cv2.circle(dbg, (int(CX), int(CY)), 8,  (0, 0, 255), 2)
            cv2.line(dbg, (int(CX)-20, int(CY)), (int(CX)+20, int(CY)), (0, 0, 255), 2)
            cv2.line(dbg, (int(CX), int(CY)-20), (int(CX), int(CY)+20), (0, 0, 255), 2)
            cv2.imshow("Vision Debug", dbg)
            cv2.waitKey(100)

            # 文件名含运行时间戳，确保跨运行绝对唯一
            name = (f"{current_time}_{i:04d}"
                    f"_x{x:.1f}_y{y:.1f}_z{z:.1f}"
                    f"_rx{rx:.2f}_ry{ry:.2f}_rz{rz:.2f}.png")

            rgb_dir   = os.path.join(BASE_DIR, dist_label, "color")
            depth_dir = os.path.join(BASE_DIR, dist_label, "depth")
            cv2.imwrite(os.path.join(rgb_dir,   name), color_img)
            cv2.imwrite(os.path.join(depth_dir, name), depth_img)
            print(f"  📸 已保存 [{dist_label}] {name}")

    finally:
        cv2.destroyAllWindows()
        pipeline.stop()
        print("\n✅ 采集流程结束！")


if __name__ == "__main__":
    print("=" * 60)
    print("  FR机械臂 眼在手 相机自动化数据集采集")
    print("=" * 60)

    pose_list = generate_poses()
    print(f"✅ 共生成 {len(pose_list)} 个动作点（含安全点）\n")

    save_planned_poses_to_excel(pose_list, BASE_DIR)
    visualize_poses(pose_list, CENTER)

    print("-" * 60)
    ans = input("⚠️  可视化确认完毕！急停按钮就位后输入 'y' 开始，其他键退出: ")

    if ans.lower() == 'y':
        collect_dataset(pose_list)
    else:
        print("已取消。安全第一！")