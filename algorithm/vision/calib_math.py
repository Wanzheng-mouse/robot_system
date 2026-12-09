"""
手眼标定数学工具

约定：
  A_i = T_base_tool（机器人基座→末端）
  B_i = T_cam_target（相机→标定板）
  eye-in-hand:  A_i · X · B_i = 常量，X = T_gripper_cam
  eye-to-hand:  A_i · K = Y · B_i，K = T_tool_target（板工装），Y = T_base_cam

合成数据自检可在无硬件时验证方向约定。
"""
import numpy as np
import cv2
from scipy.spatial.transform import Rotation as Rot


# ---------------------------------------------------------------------------
# 基础矩阵工具
# ---------------------------------------------------------------------------

def to_rt(T):
    T = np.asarray(T, dtype=np.float64)
    return T[:3, :3], T[:3, 3]


def make_T(R, t):
    T = np.eye(4, dtype=np.float64)
    T[:3, :3] = np.asarray(R, dtype=np.float64)
    T[:3, 3] = np.asarray(t, dtype=np.float64).reshape(3)
    return T


def inv_T(T):
    R, t = to_rt(T)
    return make_T(R.T, -R.T @ t)


def rotation_angle_deg(R1, R2):
    R = np.asarray(R2).T @ np.asarray(R1)
    cos = (np.trace(R) - 1.0) / 2.0
    cos = float(np.clip(cos, -1.0, 1.0))
    return float(np.degrees(np.arccos(cos)))


def average_transform(transforms):
    """旋转用四元数平均，平移取均值"""
    Rs = [np.asarray(T)[:3, :3] for T in transforms]
    ts = [np.asarray(T)[:3, 3] for T in transforms]
    quats = [Rot.from_matrix(R).as_quat() for R in Rs]
    q0 = quats[0]
    quats = [q if np.dot(q, q0) >= 0 else -q for q in quats]
    q_mean = np.mean(np.array(quats), axis=0)
    q_mean = q_mean / np.linalg.norm(q_mean)
    R_mean = Rot.from_quat(q_mean).as_matrix()
    t_mean = np.mean(np.array(ts), axis=0)
    return make_T(R_mean, t_mean)


def transform_metrics(transforms):
    """相对平均位姿的一致性误差（无真值时的精度估计）"""
    if not transforms:
        return {"translationRmsMm": None, "rotationRmsDeg": None}
    mean_T = average_transform(transforms)
    Rm, tm = to_rt(mean_T)
    dt = []
    dr = []
    for T in transforms:
        R, t = to_rt(T)
        dt.append(float(np.linalg.norm(t - tm)))
        dr.append(rotation_angle_deg(R, Rm))
    dt = np.array(dt)
    dr = np.array(dr)
    return {
        "translationRmsMm": float(np.sqrt(np.mean(dt ** 2))),
        "translationMaxMm": float(np.max(dt)),
        "rotationRmsDeg": float(np.sqrt(np.mean(dr ** 2))),
        "rotationMaxDeg": float(np.max(dr)),
        "sampleCount": int(len(transforms))
    }


# ---------------------------------------------------------------------------
# 求解
# ---------------------------------------------------------------------------

def _cv2_calibrate_handeye(samples, method="PARK"):
    Rg, tg, Rt, tt = [], [], [], []
    for s in samples:
        Ra, ta = to_rt(s["robot_pose"])
        Rb, tb = to_rt(s["board_pose"])
        Rg.append(Ra); tg.append(ta.reshape(3, 1))
        Rt.append(Rb); tt.append(tb.reshape(3, 1))

    method_map = {
        "TSAI": cv2.CALIB_HAND_EYE_TSAI,
        "PARK": cv2.CALIB_HAND_EYE_PARK,
        "HORAUD": cv2.CALIB_HAND_EYE_HORAUD,
        "ANDREFF": cv2.CALIB_HAND_EYE_ANDREFF,
        "DANIILIDIS": cv2.CALIB_HAND_EYE_DANIILIDIS,
    }
    flag = method_map.get(str(method).upper(), cv2.CALIB_HAND_EYE_PARK)
    R, t = cv2.calibrateHandEye(Rg, tg, Rt, tt, method=flag)
    return make_T(R, t.reshape(3))


def solve_eye_in_hand(samples, method="PARK"):
    """返回 X = T_gripper_cam"""
    X = _cv2_calibrate_handeye(samples, method)

    # 一致性：A_i · X · B_i 应为常量（T_base_target）
    recon = []
    for s in samples:
        A = np.asarray(s["robot_pose"], dtype=np.float64)
        B = np.asarray(s["board_pose"], dtype=np.float64)
        recon.append(A @ X @ B)

    metrics = transform_metrics(recon)
    metrics["method"] = f"handeye_{method}"
    return X, metrics


def solve_eye_to_hand(samples, method="PARK", tool_target=None, refine=False):
    """
    返回 Y = T_base_cam 与可选的 K = T_tool_target。

    推导：
        A_i · K = Y · B_i
        对 i,j: A_j⁻¹A_i · K = K · B_j⁻¹B_i  → K 可由 calibrateHandEye 求出
        Y_i = A_i · K · B_i⁻¹，再做平均
    """
    if tool_target is not None:
        K = np.asarray(tool_target, dtype=np.float64)
        K_metrics = {"source": "provided"}
    else:
        # eye-to-hand 的相对方程为 A_j⁻¹A_i·K = K·B_j⁻¹B_i，
        # 与 OpenCV 求解 A_j⁻¹A_i·X = X·B_j·B_i⁻¹ 的形式相比，
        # 需要对板位姿取逆：calibrateHandEye(A, B⁻¹) 得到 K = T_tool_target。
        samples_for_k = [
            {
                "robot_pose": s["robot_pose"],
                "board_pose": inv_T(np.asarray(s["board_pose"], dtype=np.float64)).tolist()
            }
            for s in samples
        ]
        K = _cv2_calibrate_handeye(samples_for_k, method)
        K_metrics = {"source": "solved"}

    Ys = []
    for s in samples:
        A = np.asarray(s["robot_pose"], dtype=np.float64)
        B = np.asarray(s["board_pose"], dtype=np.float64)
        Ys.append(A @ K @ inv_T(B))

    Y = average_transform(Ys)

    if refine:
        try:
            from scipy.optimize import least_squares
            Y = _refine_eye_to_hand(samples, Y, K, fix_tool_target=tool_target is not None)
        except Exception as exc:  # noqa: BLE001
            K_metrics["refineError"] = str(exc)

    # 残差：A_i K vs Y B_i
    dt, dr = [], []
    for s in samples:
        A = np.asarray(s["robot_pose"], dtype=np.float64)
        B = np.asarray(s["board_pose"], dtype=np.float64)
        T1 = A @ K
        T2 = Y @ B
        dt.append(np.linalg.norm(T1[:3, 3] - T2[:3, 3]))
        dr.append(rotation_angle_deg(T1[:3, :3], T2[:3, :3]))

    dt = np.array(dt, dtype=np.float64)
    dr = np.array(dr, dtype=np.float64)
    metrics = {
        "translationRmsMm": float(np.sqrt(np.mean(dt ** 2))),
        "translationMaxMm": float(np.max(dt)),
        "rotationRmsDeg": float(np.sqrt(np.mean(dr ** 2))),
        "rotationMaxDeg": float(np.max(dr)),
        "sampleCount": int(len(samples)),
        "method": f"handeye_{method}",
        "toolTarget": K_metrics
    }
    return Y, K, metrics


def _refine_eye_to_hand(samples, Y0, K0, fix_tool_target=False):
    from scipy.optimize import least_squares

    def unpack(x):
        Y = make_T(Rot.from_rotvec(x[0:3]).as_matrix(), x[3:6])
        if fix_tool_target:
            K = K0
        else:
            K = make_T(Rot.from_rotvec(x[6:9]).as_matrix(), x[9:12])
        return Y, K

    def residuals(x):
        Y, K = unpack(x)
        res = []
        for s in samples:
            A = np.asarray(s["robot_pose"], dtype=np.float64)
            B = np.asarray(s["board_pose"], dtype=np.float64)
            T1 = A @ K
            T2 = Y @ B
            res.extend((T1[:3, 3] - T2[:3, 3]).tolist())
            rv = Rot.from_matrix(T2[:3, :3].T @ T1[:3, :3]).as_rotvec()
            res.extend((rv * 100.0).tolist())  # 1rad ≈ 100mm 量纲
        return np.array(res)

    x0 = [*Rot.from_matrix(Y0[:3, :3]).as_rotvec(), *Y0[:3, 3]]
    if not fix_tool_target:
        x0 += [*Rot.from_matrix(K0[:3, :3]).as_rotvec(), *K0[:3, 3]]
    result = least_squares(residuals, np.array(x0), loss="soft_l1", max_nfev=300)
    Y, _ = unpack(result.x)
    return Y


# ---------------------------------------------------------------------------
# 合成数据
# ---------------------------------------------------------------------------

def _random_pose(rng, max_deg=35.0, trans_center=(400.0, 0.0, 300.0), trans_range=120.0):
    axis = rng.normal(size=3)
    axis = axis / np.linalg.norm(axis)
    angle = np.radians(rng.uniform(-max_deg, max_deg))
    R = Rot.from_rotvec(axis * angle).as_matrix()
    t = np.array(trans_center) + rng.uniform(-trans_range, trans_range, size=3)
    return make_T(R, t)


def generate_samples(rig_type="eye_to_hand", count=20, seed=42,
                     noise_t_mm=0.5, noise_r_deg=0.2,
                     true_extrinsics=None, true_tool_target=None):
    """生成带噪声的标定样本与真值（仅用于仿真/自检）"""
    rng = np.random.default_rng(int(seed))

    if true_extrinsics is None:
        # 相机俯视工作台：相机 Z 轴朝下，安装高度 450mm → 桌面在基座 Z≈0
        true_extrinsics = make_T(
            Rot.from_euler("xyz", [180.0, 0.0, 0.0], degrees=True).as_matrix(),
            [500.0, 0.0, 450.0]
        )
    if true_tool_target is None:
        true_tool_target = make_T(
            Rot.from_euler("xyz", [0.0, 0.0, 0.0], degrees=True).as_matrix(),
            [0.0, 0.0, 50.0]
        )

    samples = []
    for i in range(int(count)):
        A = _random_pose(rng)
        if rig_type == "eye_in_hand":
            # A · X · B = T_base_target
            T_bt = make_T(
                Rot.from_euler("xyz", [180.0, 0.0, 45.0], degrees=True).as_matrix(),
                [400.0, 100.0, 0.0]
            )
            B = inv_T(true_extrinsics) @ inv_T(A) @ T_bt
        else:
            # A · K = Y · B
            B = inv_T(true_extrinsics) @ A @ true_tool_target

        # 注入噪声（板位姿）
        Bn = B.copy()
        Bn[:3, 3] += rng.normal(0.0, noise_t_mm, size=3)
        dR = Rot.from_rotvec(rng.normal(0.0, np.radians(noise_r_deg), size=3)).as_matrix()
        Bn[:3, :3] = Bn[:3, :3] @ dR

        samples.append({
            "robot_pose": A.tolist(),
            "board_pose": Bn.tolist()
        })

    truth = {
        "extrinsics": true_extrinsics.tolist(),
        "toolTarget": true_tool_target.tolist(),
        "rigType": rig_type
    }
    return samples, truth


def compare_transform(T_est, T_true):
    Re, te = to_rt(T_est)
    Rt, tt = to_rt(T_true)
    return {
        "translationErrorMm": float(np.linalg.norm(te - tt)),
        "rotationErrorDeg": float(rotation_angle_deg(Re, Rt))
    }
