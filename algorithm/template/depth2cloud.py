# -*- coding: utf-8 -*-
"""
深度图转点云 + 模板库构建脚本

功能：根据聚类结果，将采集的 RGB 图像和深度图按聚类分组，
     深度图转为彩色点云(.ply)，构建分组的 RGB 模板库和点云模板库。

输入数据结构（cloude 采集格式）：
  dataset_{time}/
    dist_280/
      color/    ← RGB 图像 (*.png)
      depth/    ← 深度图像 (*.png, uint16 mm)
    dist_349/
      color/
      depth/
    dist_420/
      color/
      depth/

输出数据结构：
  template_lib/
    rgb/                  ← RGB 模板库（按聚类分组）
      cluster_0/          ← 每组合 RGB 原图
      cluster_1/
      ...
    pcd/                  ← 点云模板库（按聚类分组）
      cluster_0/          ← 每组合 .ply 彩色点云
        img_001.ply
        img_002.ply
      cluster_1/
      ...
    unmatched/            ← 未匹配到深度的 RGB 图像（调试用）

依赖：open3d, cv2, numpy
"""

import os
import sys
import json
import cv2
import numpy as np
from pathlib import Path


def output_json(data: dict):
    """向 stdout 输出 JSON 结果。"""
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def log(msg: str):
    """打印进度信息到 stderr（避免干扰 stdout JSON 输出）。"""
    print(f"[D2P] {msg}", file=sys.stderr)


def find_depth_for_rgb(
    rgb_path: str,
    dataset_root: str,
    depth_subdirs: list = None
) -> str | None:
    """
    根据 RGB 图像路径，在数据集中查找对应的深度图。

    匹配规则（按优先级）：
      1. 同名文件：rgb/xxx.png → depth/xxx.png
      2. 文件名包含相同时间戳标记

    参数：
        rgb_path:      RGB 图像的完整路径
        dataset_root:  数据集根目录 (dataset_{time})
        depth_subdirs: 深度图可能所在的子目录列表
    返回：
        深度图路径，或 None
    """
    rgb_name = Path(rgb_path).name                  # 例如: 20260408_123527_0001_x88.0....png
    rgb_stem = Path(rgb_path).stem

    if depth_subdirs is None:
        # 默认搜索所有 dist_*/depth 目录
        root = Path(dataset_root)
        depth_subdirs = sorted(set(
            str(d.parent) for d in root.rglob("depth") if d.is_dir()
        ))

    # 1) 优先同名匹配
    for sub in depth_subdirs:
        candidate = os.path.join(sub, rgb_name)
        if os.path.isfile(candidate):
            return candidate

    # 2) 文件名前缀模糊匹配（去掉路径中的位姿后缀部分）
    #    形如: 20260408_123527_0001_x88.0_y-595.0_z349.0_rx180.0_ry0.0_rz180.0.png
    #    查找 depth 目录下前缀相同的文件
    for sub in depth_subdirs:
        if not os.path.isdir(sub):
            continue
        for f in sorted(os.listdir(sub)):
            if f == rgb_name:
                return os.path.join(sub, f)
            # 比较去掉扩展名的文件名
            f_stem = os.path.splitext(f)[0]
            if f_stem == rgb_stem:
                return os.path.join(sub, f)

    return None


def depth_to_pointcloud(
    depth_path: str,
    rgb_path: str,
    output_ply: str,
    fx: float = 615.0,
    fy: float = 615.0,
    cx: float = 320.0,
    cy: float = 240.0,
    depth_scale: float = 1000.0,
    depth_trunc: float = 3000.0,
    sample_step: int = 1,
) -> dict:
    """
    将单张深度图和对应的 RGB 图转为彩色点云并保存为 PLY。

    参数：
        depth_path:   深度图路径 (uint16 PNG, 单位 mm)
        rgb_path:     RGB 图像路径
        output_ply:   输出 PLY 文件路径
        fx, fy:       相机焦距（像素）
        cx, cy:       相机主点（像素）
        depth_scale:  深度值缩放系数（mm→m 则为 1000.0）
        depth_trunc:  深度截断距离（mm），超过此距离的点被丢弃
        sample_step:  采样步长（1=全部像素, 2=隔行隔列）
    返回：
        {"success": True/False, "points": N, "output": path}
    """
    try:
        # 读取深度图（保持原始 uint16）
        depth_img = cv2.imread(depth_path, cv2.IMREAD_UNCHANGED)
        if depth_img is None:
            return {"success": False, "error": f"无法读取深度图: {depth_path}"}

        # 读取 RGB 图
        rgb_img = cv2.imread(rgb_path, cv2.IMREAD_COLOR)
        if rgb_img is None:
            return {"success": False, "error": f"无法读取RGB图: {rgb_path}"}

        height, width = depth_img.shape[:2]
        if rgb_img.shape[:2] != (height, width):
            # 如果尺寸不一致，缩放 RGB 匹配深度
            rgb_img = cv2.resize(rgb_img, (width, height))

        # 逐像素反投影生成点云
        points = []
        colors = []

        for v in range(0, height, sample_step):
            for u in range(0, width, sample_step):
                z_mm = float(depth_img[v, u])
                if z_mm <= 0 or z_mm > depth_trunc:
                    continue
                z = z_mm / depth_scale         # mm → m
                x = (u - cx) * z / fx
                y = (v - cy) * z / fy
                b, g, r = rgb_img[v, u].tolist()
                points.append((x, y, z))
                colors.append((r, g, b))

        if not points:
            return {"success": False, "error": "深度图中无有效点"}

        # 写入 ASCII PLY（彩色）
        os.makedirs(os.path.dirname(output_ply), exist_ok=True)
        with open(output_ply, "w", encoding="utf-8") as f:
            f.write("ply\n")
            f.write("format ascii 1.0\n")
            f.write(f"element vertex {len(points)}\n")
            f.write("property float x\n")
            f.write("property float y\n")
            f.write("property float z\n")
            f.write("property uchar red\n")
            f.write("property uchar green\n")
            f.write("property uchar blue\n")
            f.write("end_header\n")
            for (px, py, pz), (cr, cg, cb) in zip(points, colors):
                f.write(f"{px:.6f} {py:.6f} {pz:.6f} {cr} {cg} {cb}\n")

        return {"success": True, "points": len(points), "output": output_ply}

    except Exception as exc:
        return {"success": False, "error": str(exc)}


def build_template_library(
    dataset_root: str,
    cluster_result_dir: str,
    output_dir: str,
    fx: float = 615.0,
    fy: float = 615.0,
    cx: float = 320.0,
    cy: float = 240.0,
    depth_scale: float = 1000.0,
    depth_trunc: float = 3000.0,
    sample_step: int = 1,
    progress_callback=None,
) -> dict:
    """
    根据聚类结果构建 RGB 模板库 + 点云模板库。

    流程：
      1. 解析聚类结果目录（center/ 类心, sim/ 分组）
      2. 将每个聚类的 RGB 图像复制到 rgb/cluster_N/
      3. 查找每张 RGB 对应的深度图
      4. 深度图 → 彩色点云，保存到 pcd/cluster_N/
      5. 统计并返回结果

    参数：
        dataset_root:      数据集根目录（包含 dist_*/color, dist_*/depth）
        cluster_result_dir: 聚类结果目录（包含 center/ 和 sim/）
        output_dir:        输出目录（将创建 rgb/ 和 pcd/ 子目录）
        fx, fy, cx, cy:    相机内参（默认 RealSense D435 640×480）
        depth_scale:        深度缩放（mm→m 为 1000.0）
        depth_trunc:        深度截断（mm），超过此值丢弃
        sample_step:        采样步长（1=全分辨率, 2=1/4点数）
        progress_callback:  进度回调 fn(step_name, current, total)
    返回：
        {"success": True, "clusters": N, "total_rgb": X, "total_pcd": Y, ...}
    """
    if progress_callback is None:
        progress_callback = lambda *a: None

    # ---- 步骤1: 扫描聚类结果 ----
    sim_dir = os.path.join(cluster_result_dir, "sim")
    center_dir = os.path.join(cluster_result_dir, "center")

    if not os.path.isdir(sim_dir):
        return {"success": False, "error": f"聚类结果目录不存在: {sim_dir}"}

    # 获取所有聚类分组（sim/ 下的子目录）
    cluster_names = sorted([
        d for d in os.listdir(sim_dir)
        if os.path.isdir(os.path.join(sim_dir, d))
    ])
    if not cluster_names:
        return {"success": False, "error": "聚类结果为空，无分组"}

    log(f"发现 {len(cluster_names)} 个聚类分组: {cluster_names}")

    # 构建 sim/ 下每张图像到聚类名称的映射
    # sim/group_name/img.png → 记录 (img.png → group_name)
    rgb_to_cluster = {}
    for cname in cluster_names:
        group_path = os.path.join(sim_dir, cname)
        for f in os.listdir(group_path):
            if f.lower().endswith(('.png', '.jpg', '.jpeg', '.bmp')):
                rgb_to_cluster[f] = cname

    log(f"共 {len(rgb_to_cluster)} 张 RGB 图像参与分组")

    # ---- 步骤2: 收集数据集中的所有 RGB 和 Depth 路径 ----
    # 扫描所有 dist_*/color 下的 RGB 图像
    rgb_files = []
    for color_dir in Path(dataset_root).rglob("color"):
        if color_dir.is_dir():
            for ext in ("*.png", "*.jpg", "*.jpeg", "*.bmp"):
                for f in color_dir.glob(ext):
                    rgb_files.append(str(f))

    log(f"数据集中共 {len(rgb_files)} 张 RGB 图像")

    # 构建 depth 查找表: 文件名 → 深度图路径
    depth_map = {}
    for depth_dir in Path(dataset_root).rglob("depth"):
        if depth_dir.is_dir():
            for ext in ("*.png", "*.tiff", "*.tif"):
                for f in depth_dir.glob(ext):
                    depth_map[f.name] = str(f)

    log(f"数据集中共 {len(depth_map)} 张深度图")

    # ---- 步骤3: 按聚类分组处理 ----
    total_rgb = 0
    total_pcd = 0
    total_skipped_depth = 0
    cluster_stats = {}

    for idx, cname in enumerate(cluster_names):
        progress_callback("cluster", idx + 1, len(cluster_names))
        group_path = os.path.join(sim_dir, cname)
        rgb_out_dir = os.path.join(output_dir, "rgb", cname)
        pcd_out_dir = os.path.join(output_dir, "pcd", cname)
        os.makedirs(rgb_out_dir, exist_ok=True)
        os.makedirs(pcd_out_dir, exist_ok=True)

        cluster_rgb = 0
        cluster_pcd = 0
        cluster_depth_fail = 0

        for fname in sorted(os.listdir(group_path)):
            if not fname.lower().endswith(('.png', '.jpg', '.jpeg', '.bmp')):
                continue

            # 3a: 找到原始 RGB 文件并复制到模板库
            src_rgb_path = os.path.join(group_path, fname)
            dst_rgb_path = os.path.join(rgb_out_dir, fname)
            # 如果文件不在 group_path（已被move），从名称反查原始位置
            if not os.path.isfile(src_rgb_path):
                # 在数据集中搜索同名文件
                src_rgb_path = None
                for rgb_f in rgb_files:
                    if os.path.basename(rgb_f) == fname:
                        src_rgb_path = rgb_f
                        break
                if src_rgb_path is None:
                    # 回退：在聚类前可能是copy而非move
                    src_rgb_path = os.path.join(center_dir, fname)
                    if not os.path.isfile(src_rgb_path):
                        for c in cluster_names:
                            test = os.path.join(sim_dir, c, fname)
                            if os.path.isfile(test):
                                src_rgb_path = test
                                break

            if src_rgb_path and os.path.isfile(src_rgb_path):
                # 用文件内容复制（避免依赖move后的路径）
                img_data = cv2.imdecode(
                    np.fromfile(src_rgb_path, dtype=np.uint8),
                    cv2.IMREAD_COLOR
                )
                if img_data is not None:
                    cv2.imencode(".png", img_data)[1].tofile(dst_rgb_path)
                    cluster_rgb += 1

            # 3b: 查找对应的深度图并转为点云
            depth_path = depth_map.get(fname)
            if depth_path is None:
                # 尝试模糊匹配
                stem = os.path.splitext(fname)[0]
                for dname, dpath in depth_map.items():
                    if os.path.splitext(dname)[0] == stem:
                        depth_path = dpath
                        break

            if depth_path:
                ply_name = os.path.splitext(fname)[0] + ".ply"
                ply_out = os.path.join(pcd_out_dir, ply_name)
                # 获取对应的RGB源路径用于着色（优先用原始RGB）
                color_src = dst_rgb_path if os.path.isfile(dst_rgb_path) else src_rgb_path
                result = depth_to_pointcloud(
                    depth_path=depth_path,
                    rgb_path=color_src if color_src and os.path.isfile(color_src) else depth_path,
                    output_ply=ply_out,
                    fx=fx, fy=fy, cx=cx, cy=cy,
                    depth_scale=depth_scale,
                    depth_trunc=depth_trunc,
                    sample_step=sample_step,
                )
                if result["success"]:
                    cluster_pcd += 1
                else:
                    cluster_depth_fail += 1
            else:
                cluster_depth_fail += 1

        cluster_stats[cname] = {
            "rgb": cluster_rgb,
            "pcd": cluster_pcd,
            "depth_fail": cluster_depth_fail,
        }
        total_rgb += cluster_rgb
        total_pcd += cluster_pcd
        total_skipped_depth += cluster_depth_fail

        log(f"  [{cname}] RGB={cluster_rgb}, PCD={cluster_pcd}, Depth缺失={cluster_depth_fail}")

    return {
        "success": True,
        "clusters": len(cluster_names),
        "cluster_names": cluster_names,
        "total_rgb": total_rgb,
        "total_pcd": total_pcd,
        "total_skipped_depth": total_skipped_depth,
        "cluster_stats": cluster_stats,
        "output": {
            "rgb_lib": os.path.join(output_dir, "rgb"),
            "pcd_lib": os.path.join(output_dir, "pcd"),
        },
    }


def main():
    """
    命令行入口，通过 --stdin 或命令行参数接收输入。

    stdin JSON 格式：
    {
      "dataset_root":     "E:/data/dataset_20260408_123527",
      "cluster_result_dir": "E:/data/dataset_20260408_123527_preprocessed",
      "output_dir":       "E:/data/template_lib",
      "fx": 615.0, "fy": 615.0, "cx": 320.0, "cy": 240.0,
      "depth_scale": 1000.0,
      "depth_trunc": 3000.0,
      "sample_step": 1
    }
    """
    try:
        payload = {}
        if "--stdin" in sys.argv:
            raw = sys.stdin.read()
            payload = json.loads(raw or "{}")
        elif len(sys.argv) >= 2:
            payload = json.loads(sys.argv[1])

        dataset_root = payload.get("dataset_root", "")
        cluster_result_dir = payload.get("cluster_result_dir", "")
        output_dir = payload.get("output_dir", "")

        if not dataset_root:
            output_json({"success": False, "error": "缺少 dataset_root 参数"})
            return
        if not cluster_result_dir:
            output_json({"success": False, "error": "缺少 cluster_result_dir 参数"})
            return
        if not output_dir:
            output_json({"success": False, "error": "缺少 output_dir 参数"})
            return

        # 如果 cluster_result_dir 不存在 _preprocessed 后缀，尝试自动补充
        if not os.path.isdir(cluster_result_dir):
            if os.path.isdir(cluster_result_dir + "_preprocessed"):
                cluster_result_dir = cluster_result_dir + "_preprocessed"

        result = build_template_library(
            dataset_root=dataset_root,
            cluster_result_dir=cluster_result_dir,
            output_dir=output_dir,
            fx=float(payload.get("fx", 615.0)),
            fy=float(payload.get("fy", 615.0)),
            cx=float(payload.get("cx", 320.0)),
            cy=float(payload.get("cy", 240.0)),
            depth_scale=float(payload.get("depth_scale", 1000.0)),
            depth_trunc=float(payload.get("depth_trunc", 3000.0)),
            sample_step=int(payload.get("sample_step", 1)),
        )
        output_json(result)

    except Exception as exc:
        import traceback
        output_json({
            "success": False,
            "error": str(exc),
            "trace": traceback.format_exc()
        })


if __name__ == "__main__":
    main()
