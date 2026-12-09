# 02 · 深度图接入与坐标变换（A2 / A3）

> 目标：把「像素」变成「机器人基坐标下的三维点」，并提供工作平面与变换自检。

---

## 1. 深度接入（A2）

### 1.1 相机与流

- 现有 `RealTimeCamera.py` 已支持 `--realsense <serial> depth`；前端仅暴露 color。
- 新增 `streamType: 'depth'` 的预览（`/ws/camera?type=realsense&serial=...&stream=depth`）。
- 深度帧格式：16-bit（`z16`），单位 mm；预览时用 colormap 转 8-bit 可视化。
- **彩色对齐**：使用 `rs.align(rs.stream.color)` 生成对齐后的深度帧，保证 depth 像素与 color 像素一一对应。

### 1.2 深度质量

每次抓帧计算：

| 指标 | 说明 |
|---|---|
| `validRatio` | ROI 内有效深度（0 < z < maxDepth）比例 |
| `noiseMm` | 局部 3×3 深度标准差中位数 |
| `holes` | 空洞比例 |
| `rangeMm` | 有效深度 min/max/median |

- `validRatio < 0.7` 或 `noiseMm > 3mm` 时给出 `DEPTH_LOW_QUALITY` 警告（不阻断，除非抓取规划配置要求）。
- 无效值（0、NaN、超过 `maxDepth`）统一标记，不允许进入坐标变换。

### 1.3 采集与缓存

扩展现有 `captureService`：

```json
// capture 元数据（vision.db depth_captures）
{
  "id": "uuid",
  "cameraKey": "realsense-<serial>",
  "colorPath": "backend/tmp/captures/xxx.jpg",
  "depthPath": "backend/tmp/captures/xxx.png",  // 16-bit PNG，单位 mm
  "aligned": true,
  "intrinsics": { "fx":..., "fy":..., "cx":..., "cy":..., "width":640, "height":480 },
  "depthScaleMm": 1.0,
  "quality": { "validRatio": 0.93, "noiseMm": 1.2 },
  "captureId": "uuid",
  "createdAt": "..."
}
```

- 同一 `captureId` 贯穿检测→选择→分割→位姿→抓取，保证像素对应。
- 深度文件 TTL 10 分钟，抓帧目录已有清理策略。
- Web 相机（非 RealSense）没有可靠深度：抓取规划直接返回 `DEPTH_UNAVAILABLE`（可配置回退到「平面假设 + 固定高度」，仅仿真/调试）。

### 1.4 API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/vision/depth/quality?captureId=` | 深度质量 |
| GET | `/api/vision/depth/frame/:captureId` | 返回 16-bit PNG（用于调试） |
| POST | `/api/vision/capture` | 主动抓一帧彩色+深度，返回 captureId |

---

## 2. 坐标变换服务（A3）

### 2.1 数学链路

```
像素 (u,v) + 深度 z_mm
  → 去畸变（可选）
  → 相机坐标 P_C = z * K⁻¹ * [u,v,1]              （单位 mm）
  → 基坐标   P_B = T_B_C · P_C                     （外参来自激活标定）
```

- `K` 来自标定版本；`T_B_C`：
  - Eye-to-Hand：激活的 `T_B_C`；
  - Eye-in-Hand：`T_B_C(t) = T_B_G(t) · T_G_C`（使用当前机器人位姿，必须与拍照时刻一致）。
- 姿态约定：外部接口使用 `mm + deg (RPY, XYZ 顺序)`；内部矩阵使用弧度。

### 2.2 工作平面拟合

用于桌面/料框平面约束（可选）：

1. 在 ROI（用户框选或目标周围 10cm）内采样 300–1000 个有效点，变换到基坐标；
2. RANSAC 拟合平面 `n·P + d = 0`（阈值 1.5mm）；
3. 输出法向量（朝向相机为正）、平面高度、内点比例、平面度（残差 RMS）；
4. 若 `内点比例 < 0.6` 或 `RMS > 2mm` → `TRANSFORM_NO_PLANE`。

平面用途：

- 抓取点 Z 使用平面高度 + 安全偏移；
- 姿态的 approach 方向可取平面法向（顶抓）；
- 碰撞/工作空间检查的基准。

### 2.3 掩码点云与目标中心

- 分割掩码 → 有效深度像素集合；
- 变换到基坐标得到目标点云；
- 计算中心（中位数/均值 + 去离群）、包围盒、主方向（PCA）；
- 目标中心作为抓取位姿的位置初值。

### 2.4 自检接口

`GET /api/vision/transform/self-test`：

1. 生成相机坐标系下 5 个已知点（角点/中心）；
2. 用当前标定与 K 往返变换 `P_C → P_B → P_C`；
3. 返回最大/平均误差（目标 < 0.01mm，纯数学）；
4. 若激活标定分辨率/相机不匹配 → `TRANSFORM_CALIB_MISMATCH`。

真实精度验收（延后）：用标定板角点/已知工装点对比手动示教坐标，目标 ≤ 2mm。

### 2.5 API

| 方法 | 路径 | 请求/响应 |
|---|---|---|
| POST | `/api/vision/transform` | `{captureId, pixel:[u,v], depthMm?, cameraKey?}` → `{pointBaseMm, pointCamMm, frame:"base"}` |
| POST | `/api/vision/plane/fit` | `{captureId, roi?, maxDepthMm?}` → `{normal, offset, inlierRatio, rmsMm, points}` |
| GET | `/api/vision/transform/self-test` | 数学自检 |
| GET | `/api/vision/calibration/active?cameraKey=` | 当前外参摘要（前端显示是否可抓取） |

错误：`DEPTH_INVALID_PIXEL`、`TRANSFORM_NO_CALIBRATION`、`TRANSFORM_NO_PLANE`、`TRANSFORM_CALIB_MISMATCH`。

---

## 3. 前端设计

### 3.1 监控页

- 相机面板增加 `彩色 / 深度` 切换（仅 RealSense）；
- 深度预览叠加质量角标：`有效 93% · 噪声 1.2mm`；
- 检测/分割结果可切换叠加显示（彩色图 + 掩码 + 深度小数点云可选）。

### 3.2 抓取调试面板（监控页右侧或示教页）

```
目标 #3   类别: 电子元件   置信度 0.94
像素 (312, 205)  深度 452mm
基坐标 X 421.3  Y -88.2  Z 301.5  (mm)
平面: 内点 82% · RMS 0.8mm · Z=299.9mm
[复制坐标] [空跑验证] [加入抓取队列]
```

---

## 4. 仿真模式

`IPRIS_VISION_SIM=1`：

- 合成 640×480 彩色图（几何图形/纹理）与对应 16-bit 深度图（平面 + 方块目标 + 高斯噪声）；
- 内参与外参真值固定，可注入噪声；
- 掩码由合成几何直接生成（或跑真实分割，取决于场景复杂度）；
- 用于验证：像素→基坐标闭环、平面拟合、抓取位姿、任务全流程。

---

## 5. 验收标准（硬件就绪后执行）

1. 深度有效区域 ≥ 90%（正常光照、目标在 300–800mm）。
2. 平面拟合 RMS ≤ 1.5mm，内点 ≥ 80%。
3. 已知点坐标误差 ≤ 2mm（与手动示教对比，10 个点平均）。
4. 相机/机器人任一离线时接口返回明确错误码，不产生错误坐标。
5. 同一 captureId 下像素与深度严格对齐（误差 < 1px）。

---

## 6. 实现顺序

1. `depth_captures` 表 + captureService 彩色/深度抓帧。
2. RealTimeCamera 对齐深度与前端流切换。
3. `transform.py`（像素→基坐标、平面拟合）+ 自检。
4. `visionRoutes` 接口。
5. 前端深度预览与坐标调试面板。
6. 合成场景 + 自检（无硬件可完成）。
7. 硬件精度验收（延后）。
