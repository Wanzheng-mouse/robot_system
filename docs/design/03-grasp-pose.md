# 03 · 抓取位姿生成（A4）

> 目标：从分割掩码 + 深度生成可直接下发给机器人的抓取位姿（含接近/撤退位姿与评分）。

---

## 1. 输入与输出

**输入**

| 字段 | 来源 | 说明 |
|---|---|---|
| `captureId` | 视觉链路 | 同一帧的彩色/深度/内参 |
| `mask` | 目标分割 | 与 captureId 对齐的二值掩码（PNG/base64） |
| `calibration` | A1 | `T_B_C`（或 `T_B_G` + `T_G_C`） |
| `plane`（可选） | A3 | 工作平面法向/高度 |
| `params` | 算法参数「抓取点选择」 | 夹爪范围、安全偏移、评分权重 |

**输出**

```json
{
  "success": true,
  "data": {
    "candidates": [
      {
        "id": "g1",
        "score": 0.92,
        "positionBaseMm": [421.3, -88.2, 301.5],
        "orientationDeg": { "rx": 180.0, "ry": 0.0, "rz": 37.5 },
        "rotationMatrix": [[...]],
        "graspWidthMm": 46.2,
        "approach": [0, 0, -1],
        "preGraspPose": { "positionBaseMm": [...], "orientationDeg": {...} },
        "retreatPose": { "positionBaseMm": [...], "orientationDeg": {...} },
        "source": { "maskAreaPx": 10240, "pointCount": 3211, "angleDeg": 37.5 },
        "warnings": []
      }
    ],
    "rejected": [ { "reason": "GRASP_OUT_OF_WORKSPACE", "detail": "..." } ]
  }
}
```

---

## 2. 算法流程

```
mask → 最大轮廓 → 去噪/孔洞填充
     → 有效深度点云（ROI=掩码内） → 离群剔除
     → 主方向（PCA / minAreaRect）
     → 抓取中心、宽度、角度
     → 位姿组合（位置 + approach）
     → 碰撞/工作空间/夹爪宽度过滤
     → 评分排序
```

### 2.1 掩码处理

- 取最大连通域；面积 `< minAreaPx`（默认 800）→ `GRASP_NO_CANDIDATE`；
- 形态学闭运算（3×3）填充小孔；
- 距离变换 → 边界距离图，用于评分（远离边界更好抓）。

### 2.2 抓取中心与方向

两种方法，取评分更高者：

1. **minAreaRect**：`cv2.minAreaRect(contour)` → 中心、宽高、角度；短边 = 夹爪闭合方向。
2. **PCA**：点云协方差主方向 → 角度；中心为掩码质心与点云中位数的加权。

- 角度归一化到 `[-90°, 90°)`；夹爪宽度 = 短边长度 + 2×`edgeMarginMm`（默认 5mm）。
- 夹爪范围来自配置：`gripper.minWidthMm` / `maxWidthMm`（默认 10–80mm）；超出 → 候选剔除。

### 2.3 位置（基坐标）

```
p_pixel = 掩码内有效深度点的像素中位数（抗遮挡）
z = 该像素深度（或掩码内有效深度中位数）
P_B = T_B_C · deproject(p_pixel, z)
```

- 若提供平面：`P_B.z = plane.heightMm + graspZOffsetMm`（默认 0），减少深度噪声影响。
- 目标表面存在高度差时，使用「抓取点局部平面」拟合（ROI 3×3cm）替代全局平面。

### 2.4 姿态

顶抓（默认）：

```
approach = 平面法向（若平面可信）或 -Z_base
R_grasp = R_align(approach) · R_z(yaw)
```

- `yaw` 由 2.2 的主方向决定；夹爪开合方向垂直于 yaw。
- 输出 RPY（XYZ 顺序，deg），并同时给出 R 矩阵，前端/机器人按约定取用。
- 支持配置 `graspMode: top | normal | custom`；非顶抓模式需工具坐标系支持（阶段 2）。

### 2.5 接近/撤退位姿

```
preGrasp = grasp + approach * approachDistanceMm   (默认 80mm)
retreat  = grasp + approach * retreatDistanceMm    (默认 100mm)
```

- 所有位姿需通过工作空间检查（`workspace.min/max` 来自配置）。
- 若 preGrasp 越界 → 尝试降低 approachDistance 或剔除候选。

### 2.6 评分

```
score = w1 * maskScore
      + w2 * rectangularity
      + w3 * borderDistanceScore
      + w4 * depthQuality
      + w5 * widthScore
      - w6 * planeDeviationPenalty
```

| 项 | 定义 |
|---|---|
| maskScore | min(1, area / maxArea) |
| rectangularity | minAreaRect 面积 / 掩码面积（越接近 1 越好） |
| borderDistanceScore | 抓取中心到掩码边界距离 / 半宽 |
| depthQuality | 1 - 无效深度比例 |
| widthScore | 宽度在夹爪范围内的居中程度 |
| planeDeviation | 目标点到拟合平面的偏差 |

默认权重 `0.25/0.2/0.15/0.15/0.15/0.1`，来自「抓取点选择」节点参数。

### 2.7 过滤与排序

- 剔除：宽度超限、越界、接近方向被遮挡（可选：沿 approach 做简单射线点云检查）、评分低于 `minScore`（默认 0.3）。
- 返回前 `maxCandidates`（默认 5）个候选，按分数降序。
- 每个候选附带拒绝原因（用于调试面板）。

---

## 3. 参数（并入算法参数 schema）

`ALGORITHM_SCHEMAS['抓取点选择']` 扩展：

| 参数 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `gripperMinWidthMm` | 10 | 0–200 | 夹爪最小闭合宽度 |
| `gripperMaxWidthMm` | 80 | 0–200 | 夹爪最大张开宽度 |
| `edgeMarginMm` | 5 | 0–30 | 宽度安全余量 |
| `approachDistanceMm` | 80 | 10–300 | 接近段长度 |
| `retreatDistanceMm` | 100 | 10–300 | 撤退段长度 |
| `graspZOffsetMm` | 0 | -20–20 | 抓取高度补偿 |
| `minScore` | 0.3 | 0–1 | 候选最低评分 |
| `maxCandidates` | 5 | 1–10 | 返回候选数 |
| `graspMode` | top | top/normal | 抓取姿态模式 |

配置中心提供全局默认（`config.grasp`），节点参数覆盖全局。

---

## 4. API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/grasp/plan` | 生成候选 `{captureId, maskBase64|maskPath, params?}` |
| POST | `/api/grasp/preview` | 返回可视化图像（候选框/方向/评分） |
| GET | `/api/grasp/params` | 当前参数与默认值 |

错误：`GRASP_NO_CANDIDATE`、`GRASP_OUT_OF_WORKSPACE`、`GRASP_WIDTH_LIMIT`、`GRASP_DEPTH_MISSING`。

权限：读 admin/engineer/operator；写参数 admin/engineer。

---

## 5. 前端

- 监控页「抓取调试」卡片：候选列表、分数、宽度、坐标；
- 画布叠加：抓取中心十字、夹爪开合方向线、接近方向箭头、pre/retreat 点；
- 点击候选可「空跑验证」（仅预览，不动机器人）与「加入任务队列」；
- 参数入口复用「参数设置 → 抓取点选择」。

---

## 6. 仿真

- `IPRIS_VISION_SIM=1`：合成掩码/深度（方块、圆柱、随机旋转），已知真值位姿；
- 校验：候选位置误差 ≤ 2mm，角度误差 ≤ 3°（合成无噪声时更严）；
- 无深度相机时，可配置 `grasp.requireDepth=false` 仅用平面假设（仅仿真/调试，响应标注 `degraded:true`）。

---

## 7. 验收标准（硬件就绪后执行）

1. 对标准测试件（3 种尺寸、4 个角度）生成候选，位置误差 ≤ 3mm，角度误差 ≤ 5°。
2. 夹爪宽度与实际抓取成功率正相关；宽度超限时正确拒绝。
3. 候选排序与人工选择一致率 ≥ 80%（20 次测试）。
4. 规划耗时 ≤ 300ms（CPU，640×480）。
5. 仿真合成数据位置误差 ≤ 2mm、角度 ≤ 3°。

---

## 8. 实现顺序

1. 扩展抓取点选择参数 schema。
2. `grasp_pose.py`（掩码→候选，纯几何，可先用合成数据）。
3. `graspService` + API。
4. 前端候选可视化与调试面板。
5. 与任务引擎 A5 对接。
6. 硬件验收（延后）。
