import json
import os
import sys


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def normalize_path(value):
    if not isinstance(value, str) or not value.strip():
        return ""
    return os.path.abspath(os.path.expanduser(value.strip()))


def read_payload():
    if len(sys.argv) >= 2 and sys.argv[1] == "--stdin":
        text = sys.stdin.read()
        return json.loads(text or "{}")
    raise ValueError("ScenePointCloud.py expects --stdin JSON payload")


def box_to_bounds(box, width, height):
    if not isinstance(box, list) or not box:
        return 0, 0, width - 1, height - 1

    points = []
    if all(isinstance(v, (int, float)) for v in box) and len(box) >= 4:
        x, y, w, h = box[:4]
        points = [(x, y), (x + w, y + h)]
    else:
        for item in box:
            if isinstance(item, dict):
                x = item.get("x")
                y = item.get("y")
                if isinstance(x, (int, float)) and isinstance(y, (int, float)):
                    points.append((x, y))
            elif isinstance(item, list) and len(item) >= 2:
                x, y = item[:2]
                if isinstance(x, (int, float)) and isinstance(y, (int, float)):
                    points.append((x, y))

    if not points:
        return 0, 0, width - 1, height - 1

    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    x1 = max(0, int(min(xs)))
    y1 = max(0, int(min(ys)))
    x2 = min(width - 1, int(max(xs)))
    y2 = min(height - 1, int(max(ys)))
    return x1, y1, max(x1, x2), max(y1, y2)


def write_ascii_ply(path, points, colors):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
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
        for (x, y, z), (r, g, b) in zip(points, colors):
            f.write(f"{x:.6f} {y:.6f} {z:.6f} {int(r)} {int(g)} {int(b)}\n")


def main():
    try:
        import cv2
        import numpy as np

        payload = read_payload()
        image_path = normalize_path(payload.get("image_path") or payload.get("imagePath"))
        depth_path = normalize_path(payload.get("depth_path") or payload.get("depthPath"))
        output_pcd = normalize_path(payload.get("output_pcd") or payload.get("outputPcd"))

        if not output_pcd:
            output({"success": False, "error": "output_pcd is required"})
            return

        image = cv2.imread(image_path) if image_path else None
        if image is None:
            output({"success": False, "error": f"image_path not found or unreadable: {image_path}"})
            return

        height, width = image.shape[:2]
        intrinsic = np.asarray(payload.get("intrinsic"), dtype=np.float64)
        if intrinsic.shape != (3, 3):
            output({"success": False, "error": "intrinsic must be a 3x3 matrix"})
            return

        fx, fy = float(intrinsic[0, 0]), float(intrinsic[1, 1])
        cx, cy = float(intrinsic[0, 2]), float(intrinsic[1, 2])
        if fx == 0 or fy == 0:
            output({"success": False, "error": "invalid intrinsic focal length"})
            return

        depth = None
        source = "test_image_pseudo_depth"
        if depth_path and os.path.exists(depth_path):
            raw_depth = cv2.imread(depth_path, cv2.IMREAD_UNCHANGED)
            if raw_depth is not None:
                depth_scale = float(payload.get("depth_scale", 0.001))
                depth = raw_depth.astype(np.float32) * depth_scale
                source = "depth_image"

        if depth is None:
            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
            default_depth = float(payload.get("default_depth", 1.0))
            depth = default_depth + (0.5 - gray) * float(payload.get("pseudo_depth_variation", 0.08))

        x1, y1, x2, y2 = box_to_bounds(payload.get("box"), width, height)
        sample_step = max(1, int(payload.get("sample_step", 4)))
        points = []
        colors = []

        for v in range(y1, y2 + 1, sample_step):
            for u in range(x1, x2 + 1, sample_step):
                z = float(depth[v, u])
                if z <= 0 or not np.isfinite(z):
                    continue
                x = (u - cx) * z / fx
                y = (v - cy) * z / fy
                b, g, r = image[v, u]
                points.append((x, y, z))
                colors.append((r, g, b))

        if not points:
            output({"success": False, "error": "generated scene point cloud has no points"})
            return

        write_ascii_ply(output_pcd, points, colors)
        output(
            {
                "success": True,
                "scene_pcd": output_pcd,
                "points": len(points),
                "source": source,
                "bounds": [x1, y1, x2, y2],
            }
        )
    except Exception as exc:
        output({"success": False, "error": str(exc)})


if __name__ == "__main__":
    main()
