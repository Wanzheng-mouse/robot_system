import math
import numpy as np
import pandas as pd
import cv2
import pyrealsense2 as rs
import os
import time
import sys
from datetime import datetime

# ================================================================
# 强制依赖检查
# ================================================================
try:
    import open3d as o3d
except ImportError:
    print("❌ 未安装 open3d，请运行: pip install open3d")
    sys.exit(1)

try:
    from fairino import Robot
    HAS_FAIRINO = True
except ImportError:
    print("⚠️  fairino 未安装，以模拟模式运行。")
    HAS_FAIRINO = False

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

# ★ TOP_POSE 格式统一为 [X, Y, Z, Rx, Ry, Rz]，与 FR 机械臂 desc_pos 协议一致
TOP_POSE   = [88.0, -595.0, 349.0, 180.0, 0.0, 180.0]
RADII_LIST = [280.0, 349.0, 420.0]

for r in RADII_LIST:
    os.makedirs(os.path.join(BASE_DIR, f"dist_{int(r)}", "color"),  exist_ok=True)
    os.makedirs(os.path.join(BASE_DIR, f"dist_{int(r)}", "depth"),  exist_ok=True)

# ================================================================
# 相机参数 & 全局颜色阈值
# ================================================================
WIDTH, HEIGHT, FPS = 640, 480, 30
CX, CY = 320.0, 240.0

TARGET_LOWER = np.array([5,  100,  80], dtype=np.uint8)
TARGET_UPPER = np.array([25, 255, 255], dtype=np.uint8)


# ================================================================
# ★ 数学核心：统一使用 FR 机械臂的 RPY 外旋约定
#    desc_pos 格式：[X, Y, Z, Rx, Ry, Rz]
#    RPY 外旋定义：R = Rz(rz) · Ry(ry) · Rx(rx)  （外旋等价于内旋反序）
# ================================================================

def build_camera_rotmat(pos: np.ndarray, center: np.ndarray) -> np.ndarray:
    """
    构建使相机 Z 轴严格指向 center 的旋转矩阵。
    因为示教器已定义工具坐标系1（相机光心为TCP），
    此矩阵直接就是工具末端在世界坐标系中的姿态矩阵。
    """
    z_cam = center - pos
    z_cam /= np.linalg.norm(z_cam)

    x_cam = np.cross(UP, z_cam)
    norm_x = np.linalg.norm(x_cam)
    if norm_x < 1e-6:
        # 相机在正上方奇点时换备用 up 向量
        x_cam = np.cross(np.array([1.0, 0.0, 0.0]), z_cam)
        norm_x = np.linalg.norm(x_cam)
    x_cam /= norm_x

    y_cam = np.cross(z_cam, x_cam)
    y_cam /= np.linalg.norm(y_cam)

    return np.column_stack([x_cam, y_cam, z_cam])  # 列：[X轴 | Y轴 | Z轴]


# ★ 修复：提取 RPY 外旋欧拉角（X→Y→Z），与 FR desc_pos [Rx,Ry,Rz] 对应
def rotmat_to_RPY(R: np.ndarray):
    """
    旋转矩阵 → RPY 外旋角 (rx, ry, rz)，单位：度
    对应 FR 机械臂 desc_pos 中的 [Rx, Ry, Rz]。
    公式：R = Rz·Ry·Rx（外旋 X→Y→Z）
    """
    sy = math.hypot(R[0, 0], R[1, 0])
    if sy > 1e-6:
        rx = math.atan2( R[2, 1],  R[2, 2])
        ry = math.atan2(-R[2, 0],  sy)
        rz = math.atan2( R[1, 0],  R[0, 0])
    else:
        # Gimbal lock：ry = ±90°
        rx = math.atan2(-R[1, 2],  R[1, 1])
        ry = math.atan2(-R[2, 0],  sy)
        rz = 0.0
    return (round(math.degrees(rx), 4),
            round(math.degrees(ry), 4),
            round(math.degrees(rz), 4))


# ★ 修复：RPY 外旋角 → 旋转矩阵（用于可视化校验）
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
    """数值稳定性检查：旋转矩阵 → 欧拉角 → 旋转矩阵，误差应极小"""
    rx, ry, rz = rotmat_to_RPY(R)
    R2 = RPY_to_rotmat(rx, ry, rz)
    return np.max(np.abs(R - R2)) < math.radians(tol_deg)


def _z_axis_aligned(R: np.ndarray, pos: np.ndarray,
                    center: np.ndarray, tol_deg=2.0) -> bool:
    """验证旋转矩阵的 Z 列（相机光轴）是否指向 center"""
    z_cam  = R[:, 2]
    to_ctr = center - pos
    to_ctr /= np.linalg.norm(to_ctr)
    cos_ang = np.clip(np.dot(z_cam, to_ctr), -1.0, 1.0)
    return math.degrees(math.acos(cos_ang)) < tol_deg


# ================================================================
# ★ 位姿生成：移除随机 roll，统一存储格式 [X,Y,Z,Rx,Ry,Rz]
# ================================================================
def generate_poses():
    """
    在球面上均匀采样，每个采样点：
      1. 由球坐标求相机光心位置 pos
      2. build_camera_rotmat 求使 Z 轴对准球心的旋转矩阵 R
      3. rotmat_to_RPY 提取 FR 机械臂格式的欧拉角 (rx, ry, rz)
      4. 存储为 [X, Y, Z, Rx, Ry, Rz]，与 desc_pos 完全一致

    注意：tool=1 已将相机光心定义为 TCP，
          因此 pos 直接就是要发给机械臂的笛卡尔位置。
    """
    # ★ 移除 random.seed(42) —— 不再需要随机扰动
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

                # 构建"Z 轴指向球心"的旋转矩阵
                R = build_camera_rotmat(pos, CENTER)

                # ★ 不叠加任何随机 roll（R_roll 已删除）
                #   随机 roll 会将 Z 轴转离球心，是物体偏心的直接原因

                # 数值稳定性检查
                if not _euler_roundtrip_ok(R):
                    skipped += 1
                    continue
                # 验证 Z 轴确实对准球心
                if not _z_axis_aligned(R, pos, CENTER):
                    skipped += 1
                    continue

                # ★ 提取 RPY 外旋角，存储格式 [X,Y,Z,Rx,Ry,Rz]
                rx, ry, rz = rotmat_to_RPY(R)
                pose_list.append({
                    "is_safe_pt": False,
                    "pose": [round(x, 3), round(y, 3), round(z, 3),
                             rx, ry, rz],          # ★ 顺序：Rx Ry Rz
                    "dist_label": dist_label
                })

    if skipped:
        print(f"ℹ️  共跳过 {skipped} 个奇点位姿")
    return pose_list


def save_planned_poses_to_excel(pose_list, save_dir):
    records = [{"Index": i + 1,
                "Distance": p.get("dist_label", "safe"),
                "X(mm)":   p["pose"][0], "Y(mm)":  p["pose"][1],
                "Z(mm)":   p["pose"][2],
                "Rx(deg)": p["pose"][3],            # ★ 列名对应修正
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
        x, y, z, rx, ry, rz = item["pose"]   # ★ 解包顺序与存储一致
        frame = o3d.geometry.TriangleMesh.create_coordinate_frame(size=50.0)
        R = RPY_to_rotmat(rx, ry, rz)         # ★ 使用修正后的逆变换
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
    """
    pose_fr 格式：[X, Y, Z, Rx, Ry, Rz]
    ★ 与 generate_poses 存储格式完全一致，不再做任何顺序翻转。
    """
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
# 视觉处理：颜色自动学习
# ================================================================
def get_auto_hsv_range(hsv_image, cx, cy, window_size=15):
    x1, x2 = int(cx - window_size), int(cx + window_size)
    y1, y2 = int(cy - window_size), int(cy + window_size)
    roi     = hsv_image[max(0, y1):min(HEIGHT, y2), max(0, x1):min(WIDTH, x2)]

    if roi.size == 0:
        return TARGET_LOWER, TARGET_UPPER

    h_med = np.median(roi[:, :, 0])
    s_med = np.median(roi[:, :, 1])
    v_med = np.median(roi[:, :, 2])

    if s_med < 45:
        lower = np.array([0,   0,              max(20, v_med - 60)], dtype=np.uint8)
        upper = np.array([180, min(255, s_med + 60), min(255, v_med + 60)], dtype=np.uint8)
    else:
        lower = np.array([max(0,   h_med - 15), max(30, s_med - 60), max(50, v_med - 70)], dtype=np.uint8)
        upper = np.array([min(180, h_med + 15), 255,                  255               ], dtype=np.uint8)

    return lower, upper


def preview_and_align_center(pipeline, align, robot):
    global TARGET_LOWER, TARGET_UPPER
    print("\n" + "=" * 60)
    print("  目标颜色锁定模式")
    print("=" * 60)

    if robot is not None:
        print("👉 机械臂移动至 TOP_POSE ...")
        # ★ TOP_POSE 已是 [X,Y,Z,Rx,Ry,Rz]，直接使用，无需翻转
        if move_J_to(robot, [float(v) for v in TOP_POSE]):
            time.sleep(4.0)
        else:
            print("❌ TOP_POSE 移动失败，请检查机械臂状态。")
            sys.exit(1)

    print("👀 将目标物体移至【黄色方框】中心，按 Enter 锁定颜色，按 q 退出")
    WIN = "Color Learner - Press ENTER to start"
    cv2.namedWindow(WIN, cv2.WINDOW_AUTOSIZE)

    while True:
        frames = pipeline.wait_for_frames()
        af     = align.process(frames)
        cf     = af.get_color_frame()
        if not cf:
            continue

        img     = np.asanyarray(cf.get_data())
        h, w    = img.shape[:2]
        cx, cy  = w // 2, h // 2
        hsv     = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)

        temp_lower, temp_upper = get_auto_hsv_range(hsv, cx, cy)
        mask    = cv2.inRange(hsv, temp_lower, temp_upper)
        overlay = img.copy()

        cv2.rectangle(overlay, (cx - 15, cy - 15), (cx + 15, cy + 15), (0, 255, 255), 2)
        cv2.line(overlay, (cx - 40, cy), (cx + 40, cy), (0, 255, 0), 2)
        cv2.line(overlay, (cx, cy - 40), (cx, cy + 40), (0, 255, 0), 2)

        img_show = cv2.addWeighted(overlay, 0.4,
                                   cv2.bitwise_and(overlay, overlay, mask=mask), 0.6, 0)
        cv2.putText(img_show, f"HSV range H:{temp_lower[0]}-{temp_upper[0]}", (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 255, 255), 2)
        cv2.putText(img_show, "Aim at object → ENTER to lock", (10, 58),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 255, 0), 2)

        cv2.imshow(WIN, img_show)
        key = cv2.waitKey(1)
        if key == 13:
            TARGET_LOWER, TARGET_UPPER = temp_lower, temp_upper
            print(f"✅ 颜色已锁定  Lower={TARGET_LOWER}  Upper={TARGET_UPPER}")
            break
        elif key in (ord('q'), ord('Q')):
            pipeline.stop()
            cv2.destroyAllWindows()
            sys.exit(0)

    cv2.destroyAllWindows()


# ================================================================
# 主控采集流程
# ================================================================
# ================================================================
# 主控采集流程
# ================================================================
def collect_dataset(pose_list):
    robot = None
    if HAS_FAIRINO:
        robot = Robot.RPC(ROBOT_IP)
        if robot:
            setup_robot_safety(robot)

    pipeline = rs.pipeline()
    cfg      = rs.config()
    cfg.enable_stream(rs.stream.color, WIDTH, HEIGHT, rs.format.bgr8, FPS)
    cfg.enable_stream(rs.stream.depth, WIDTH, HEIGHT, rs.format.z16,  FPS)
    profile  = pipeline.start(cfg)
    align    = rs.align(rs.stream.color)

    # 给传感器预热时间
    for _ in range(30):
        pipeline.wait_for_frames()

    global CX, CY
    intr = (profile.get_stream(rs.stream.color)
            .as_video_stream_profile()
            .get_intrinsics())
    CX, CY = intr.ppx, intr.ppy

    preview_and_align_center(pipeline, align, robot)

    def grab_fresh():
        # 清空缓存帧，确保抓取到的是机械臂停稳后的最新画面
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

            if robot:
                if not move_J_to(robot, pose_fr):
                    continue
                # 延长一点稳定时间，让相机自动曝光(AE)适应新的光线角度
                time.sleep(1.0)

                # 移动期间持续刷新画面(可选)
                t0 = time.time()
                while time.time() - t0 < 0.5:
                    cf_tmp, _ = grab_fresh()
                    if cf_tmp:
                        img_tmp = np.asanyarray(cf_tmp.get_data())
                        cv2.circle(img_tmp, (int(CX), int(CY)), 8, (0, 0, 255), 2)
                        cv2.imshow("Vision Debug", img_tmp)
                        cv2.waitKey(10)
            else:
                time.sleep(0.05)

            if is_safe:
                continue

            cf, df = grab_fresh()
            if not cf or not df:
                print("  ❌ 获取画面失败，跳过。")
                continue

            color_img = np.asanyarray(cf.get_data())
            depth_img = np.asanyarray(df.get_data())

            # 调试画面：绘制图像中心准星
            dbg = color_img.copy()
            cv2.circle(dbg, (int(CX), int(CY)), 8,  (0, 0, 255), 2)
            cv2.line(dbg, (int(CX)-20, int(CY)), (int(CX)+20, int(CY)), (0, 0, 255), 2)
            cv2.line(dbg, (int(CX), int(CY)-20), (int(CX), int(CY)+20), (0, 0, 255), 2)
            cv2.imshow("Vision Debug", dbg)
            cv2.waitKey(100)

            # ★ 修复：加入全局索引 i 和 XYZ 坐标，确保文件名 100% 绝对唯一
            name = f"{i:04d}_x{x:.1f}_y{y:.1f}_z{z:.1f}_rx{rx:.2f}_ry{ry:.2f}_rz{rz:.2f}.png"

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