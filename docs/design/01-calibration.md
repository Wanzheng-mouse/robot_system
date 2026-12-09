# 01 · 手眼标定与标定中心（A1 / G5）

> 目标：建立「相机坐标系 ↔ 机器人基坐标系」的可靠映射，为深度变换与抓取位姿提供外参。
> 本文只做设计；精度指标需在硬件就绪后按 [07](07-simulation-and-acceptance.md) 验收。

---

## 1. 支持场景

| 配置 | 相机安装 | 标定板安装 | 求解目标 |
|---|---|---|---|
| **Eye-to-Hand**（推荐：全局相机） | 固定在工作台/支架 | 固定在机器人末端（或夹爪工装） | `T_base_cam`（相机→基座） |
| **Eye-in-Hand**（局部相机） | 固定在机器人末端 | 固定在工作台 | `T_gripper_cam`（相机→末端） |

配置项来自 `config.vision.cameraRig`（新增）：`eye_to_hand | eye_in_hand | hybrid`。
同一相机只能激活一个外参版本；切换配置需重新标定。

## 2. 坐标系与记号

| 记号 | 含义 |
|---|---|
| `B` | 机器人基坐标系 |
| `G` | 末端法兰/工具坐标系（TCP） |
| `C` | 相机光学坐标系（OpenCV：x右、y下、z前） |
| `T` | 标定板坐标系 |
| `T_A_B` | B→A 的齐次变换（4×4），即点在 B 中的坐标左乘得到 A 中坐标 |

> 约定：机器人 SDK 返回的 TCP 位姿统一转换为 `T_B_G`（位置 mm，姿态 RPY→R）。
> 相机内参 `K`、畸变 `D` 存标定版本；图像去畸变后参与 PnP。

## 3. 标定板

推荐 **ChArUco**（`DICT_6X6_250`，8×6 方格，方格 30mm，标记 22mm）：

- 部分遮挡仍可识别，角点亚像素精度高；
- 每帧输出角点 + ID，便于异常检测；
- 备选：ArUco 单板（快速但精度略低）、棋盘格（需完整可见）。

板参数存 `calibration_sessions.board_params`，示例：

```json
{ "type": "charuco", "dictionary": "DICT_6X6_250",
  "squaresX": 8, "squaresY": 6, "squareLength": 30, "markerLength": 22 }
```

---

## 4. 数据模型（vision.db）

```sql
CREATE TABLE calibration_sessions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  camera_key    TEXT NOT NULL,              -- 序列号或 index
  rig_type      TEXT NOT NULL,              -- eye_to_hand | eye_in_hand
  board_params  TEXT NOT NULL,              -- JSON
  intrinsics    TEXT,                       -- JSON {K,D,width,height}
  tool_target   TEXT,                       -- JSON，eye-to-hand 的 T_G_T（可空=联合求解）
  status        TEXT NOT NULL DEFAULT 'collecting', -- collecting|solved|active|archived
  operator      TEXT NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE calibration_samples (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    INTEGER NOT NULL,
  seq           INTEGER NOT NULL,
  robot_pose    TEXT NOT NULL,              -- JSON T_B_G（位置 mm + R 3x3）
  board_pose    TEXT NOT NULL,              -- JSON T_C_T
  corners       TEXT,                       -- JSON 角点像素
  image_path    TEXT,
  depth_path    TEXT,
  quality       TEXT,                       -- JSON {reprojRms, cornerCount, coverage}
  created_at    TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES calibration_sessions(id) ON DELETE CASCADE
);

CREATE TABLE calibrations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id    INTEGER NOT NULL,
  camera_key    TEXT NOT NULL,
  rig_type      TEXT NOT NULL,
  extrinsics    TEXT NOT NULL,              -- eye-to-hand: T_B_C；eye-in-hand: T_G_C
  intrinsics    TEXT NOT NULL,
  metrics       TEXT NOT NULL,              -- JSON
  sample_count  INTEGER NOT NULL,
  version       INTEGER NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 0,
  operator      TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_calib_active ON calibrations(camera_key, is_active);
```

- 同一 `camera_key` 仅允许一条 `is_active=1`；激活时事务内先清零。
- 删除会话不删除已激活的标定版本；版本永久保留，支持回滚。

---

## 5. 采集要求

- 样本数：**最少 12，推荐 20–30**。
- 位姿多样性：
  - 标定板相对相机旋转覆盖 ±30°（绕 X/Y）与 ±45°（绕 Z）；
  - 平移覆盖画面 70% 区域（四角 + 中心）；
  - 板距变化 ≥ 2 个档位；
  - 末端姿态至少 6 种（覆盖不同关节构型）。
- 质量门限（单样本）：
  - 角点识别数 ≥ 板角点的 60%；
  - `solvePnP` 重投影 RMS ≤ 1.5px；
  - 图像无运动模糊（Laplacian 方差阈值可配置）。
- 异常样本可单独删除并重采。

---

## 6. 求解算法

### 6.1 相机内参

- 优先使用出厂/历史内参（存 `intrinsics`）；
- 若未知，执行一次棋盘格内参标定（G5 内置步骤 0），输出 `K,D`。

### 6.2 每样本板位姿

```
corners = detect_charuco(image, board)
ok, rvec, tvec = solvePnP(board_object_points, corners, K, D, flags=SOLVEPNP_IPPE)
T_C_T = [R(rvec) | tvec]
```

### 6.3 Eye-in-Hand

未知 `X = T_G_C`。对样本 i：`A_i = T_B_G`（机器人），`B_i = T_C_T`（相机）。

```
A_i · X · B_i = T_B_T（常量）
=> A_j⁻¹ A_i · X = X · B_j B_i⁻¹
```

用 OpenCV `calibrateHandEye(R_gripper2base, t_gripper2base, R_target2cam, t_target2cam)`
求解，方法可选 `TSAI / PARK / HORAUD / ANDREFF / DANIILIDIS`（默认 `PARK`）。
结果为 `T_G_C`；机器人基坐标下的相机位姿按 `T_B_C = T_B_G · T_G_C` 计算（随 Tool 变化，不用于全局相机）。

### 6.4 Eye-to-Hand

未知 `Y = T_B_C`；标定板固定在末端，`K = T_G_T` 为常量（可由工装图纸给出）。

- `K` 已知：每个样本 `Y_i = A_i · K · B_i⁻¹`，用旋转平均 + 平移中位数得到 `Y`。
- `K` 未知（默认）：
  1. 用 `K₀ = I` 或粗测值初始化 `Y₀`；
  2. 以 `Y, K` 为变量，最小化目标函数：
     ```
     e_i = ‖ (A_i · K) − (Y · B_i) ‖_F   （旋转用测地距离，平移用 mm）
     ```
  3. 用 `scipy.optimize.least_squares`（`loss='soft_l1'`）联合优化；
  4. 可选：用 OpenCV 交换角色求解作为初值（必须在合成数据上先验证方向约定）。

> 实现注意：`calibrateHandEye` 的输出方向与配置强相关，代码中必须内置
> 「合成数据自检」：用已知真值生成样本，验证求解误差 < 0.1mm/0.01° 后才允许处理真实数据。

### 6.5 误差评估

对每个样本，用求解结果重投影板角点：

```
err_i = RMS( project(K, T_C_T_pred, board_points) − observed_corners )
```

输出指标（存 `calibrations.metrics`）：

```json
{
  "reprojRmsPx": 0.42,
  "translationRmsMm": 0.63,
  "translationMaxMm": 1.42,
  "rotationRmsDeg": 0.21,
  "rotationMaxDeg": 0.55,
  "outliers": [3, 11],
  "sampleCount": 22,
  "method": "joint_least_squares"
}
```

质量门槛（默认，可配置）：

| 指标 | 通过 |
|---|---|
| 重投影 RMS | ≤ 1.0 px |
| 平移 RMS | ≤ 1.0 mm |
| 旋转 RMS | ≤ 0.5° |
| 平移最大残差 | ≤ 3.0 mm |
| 内点比例 | ≥ 85% |

不通过时状态为 `solved` 但不可激活，需重采或剔除离群样本。

### 6.6 离群剔除

- 计算每个样本的平移/旋转残差；
- 用中位数 + 3×MAD 标记离群；
- UI 展示残差柱状图，支持手动剔除后重新求解（至少保留 12 个内点）。

---

## 7. API 设计

所有接口需登录；写操作 `admin/engineer`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/calibration/config` | 可用相机列表、标定板预设、当前激活外参 |
| POST | `/api/calibration/sessions` | 创建会话 `{cameraKey, rigType, boardParams, toolTarget?}` |
| GET | `/api/calibration/sessions/:id` | 会话 + 样本列表 + 质量 |
| POST | `/api/calibration/sessions/:id/samples` | 采集样本（内部调用抓帧+板检测+读取机器人位姿） |
| DELETE | `/api/calibration/sessions/:id/samples/:sampleId` | 删除样本 |
| POST | `/api/calibration/sessions/:id/solve` | 求解 `{method, optimizeToolTarget}` |
| POST | `/api/calibration/sessions/:id/activate` | 激活标定版本 |
| GET | `/api/calibration/versions?cameraKey=` | 版本列表 |
| POST | `/api/calibration/versions/:id/rollback` | 回滚激活 |
| POST | `/api/calibration/verify` | 验证：给定像素/深度 → 基坐标；或让机器人空跑到目标点 |

采集请求/响应示例：

```json
// POST samples 响应
{ "success": true, "data": {
  "sampleId": 12, "seq": 12,
  "robotPose": { "positionMm": [420.1, -80.2, 300.5], "rotation": [[...]] },
  "boardPose": { "positionMm": [...], "rotation": [[...]] },
  "quality": { "reprojRms": 0.51, "cornerCount": 35, "coverage": 0.74 }
}}
```

错误：`CALIB_ROBOT_NOT_READY`（机器人离线）、`CALIB_BOARD_NOT_FOUND`、`CALIB_LOW_QUALITY`（可强制采集需 `force:true`）、`CALIB_NOT_ENOUGH_SAMPLES`。

---

## 8. 标定中心 UI（G5）

路由：`系统 → 标定中心`（admin/engineer）。四步向导：

```
┌ 标定中心 ─────────────────────────────────────────────────────────┐
│ ① 准备          ② 采集           ③ 求解            ④ 验证/保存     │
├───────────────┬───────────────────────────────┬───────────────────┤
│ 设备检查       │ 实时画面 + 板识别框            │ 误差统计图         │
│ ● 相机在线     │ 机器人位姿表 (X/Y/Z/Rx/…)      │ 样本残差柱状图     │
│ ● 机器人在线   │ [采集样本] 已采 12 / 推荐 20    │ 内点/离群标记      │
│ ● 标定板识别   │ 样本缩略图列表（可删除）        │ [求解] [剔除离群]  │
│ 配置：eye-to-hand│ 姿态多样性提示（旋转覆盖不足） │ 结果：T_B_C 4×4    │
└───────────────┴───────────────────────────────┴───────────────────┘
```

交互要点：

- 采集按钮一次只触发一帧，避免机器人运动模糊；
- 每个样本显示机器人 TCP 位姿与板位姿，异常值红色；
- 求解后展示质量门槛通过/不通过；不通过禁止激活；
- 激活前二次确认；激活写审计日志；
- 支持导出标定结果 JSON / 图像包，便于离线复算。

---

## 9. 仿真模式

`IPRIS_VISION_SIM=1` 时：

- 使用合成场景：随机生成机器人位姿 `T_B_G` 与固定外参真值 `T_B_C`/`T_G_C`；
- 由真值反向生成板位姿 `T_C_T` + 高斯噪声（位置 0.5mm、角度 0.2°）；
- 板检测返回合成角点（可选加像素噪声）；
- 求解流程与真实完全一致，用于验证数学方向与误差评估；
- 合成真值仅用于测试断言，不出现在生产响应中。

---

## 10. 验收标准（硬件就绪后执行）

1. 20 个样本求解，内点比例 ≥ 85%，平移 RMS ≤ 1.0mm，旋转 RMS ≤ 0.5°。
2. 验证：选择画面上 5 个不同位置的目标，系统输出的基坐标与手动示教点对比，平均误差 ≤ 2.0mm。
3. 重启服务后激活标定自动加载，无需重新标定。
4. 切换相机/配置后旧标定自动失效并提示。
5. 所有标定操作有审计记录（谁、何时、误差、版本）。

---

## 11. 实现顺序

1. `vision.db` + `calibrationModel`（表/版本/激活）。
2. 相机抓帧（彩色/深度）与板检测脚本（ChArUco）。
3. 机器人位姿读取（依赖 B1 常驻服务）。
4. 求解脚本 + 合成数据自检（无硬件即可完成）。
5. 标定中心 UI（G5）。
6. 激活/回滚/审计。
7. 硬件验收（延后）。
