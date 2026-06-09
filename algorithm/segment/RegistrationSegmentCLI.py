import base64
import copy
import json
import os
import sys


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def read_payload():
    if len(sys.argv) >= 2 and sys.argv[1] == "--stdin":
        text = sys.stdin.read()
        return json.loads(text or "{}")

    if len(sys.argv) < 5:
        raise ValueError(
            "Missing arguments: scene_pcd template_pcd intrinsic_json image_shape_json"
        )

    return {
        "scene_pcd": sys.argv[1],
        "template_pcd": sys.argv[2],
        "intrinsic": json.loads(sys.argv[3]),
        "image_shape": json.loads(sys.argv[4]),
    }


def encode_visual(mask, image_path=None):
    import cv2

    if image_path and os.path.exists(image_path):
        image = cv2.imread(image_path)
        if image is not None and image.shape[:2] == mask.shape[:2]:
            overlay = image.copy()
            overlay[mask > 0] = [0, 255, 0]
            visual = cv2.addWeighted(overlay, 0.4, image, 0.6, 0)
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(visual, contours, -1, (0, 255, 0), 2)
            ok, buffer = cv2.imencode(".jpg", visual)
            mime = "image/jpeg"
        else:
            ok, buffer = cv2.imencode(".png", mask)
            mime = "image/png"
    else:
        ok, buffer = cv2.imencode(".png", mask)
        mime = "image/png"

    if not ok:
        raise RuntimeError("Failed to encode segmentation visual")

    return f"data:{mime};base64,{base64.b64encode(buffer).decode('utf-8')}"


def normalize_path(value):
    if not isinstance(value, str) or not value.strip():
        return ""
    return os.path.abspath(os.path.expanduser(value.strip()))


class RegistrationSegmentation:
    """
    Point-cloud registration based segmentation.

    Pipeline:
    FPFH -> RANSAC -> GICP -> neighbor pairing -> camera projection -> mask refine.
    """

    def __init__(
        self,
        voxel_size=0.003,
        ransac_distance=0.01,
        gicp_distance=0.005,
        pair_distance=0.003,
        kernel_size=15,
    ):
        self.voxel_size = voxel_size
        self.ransac_distance = ransac_distance
        self.gicp_distance = gicp_distance
        self.pair_distance = pair_distance
        self.kernel_size = kernel_size

    def _log(self, *args):
        print(*args, file=sys.stderr)

    def preprocess(self, pcd):
        pcd_down = pcd.voxel_down_sample(self.voxel_size)
        pcd_down.estimate_normals(
            o3d.geometry.KDTreeSearchParamHybrid(
                radius=self.voxel_size * 2,
                max_nn=30,
            )
        )
        fpfh = o3d.pipelines.registration.compute_fpfh_feature(
            pcd_down,
            o3d.geometry.KDTreeSearchParamHybrid(
                radius=self.voxel_size * 5,
                max_nn=100,
            ),
        )
        return pcd_down, fpfh

    def ransac_registration(self, source, target, source_fpfh, target_fpfh):
        return o3d.pipelines.registration.registration_ransac_based_on_feature_matching(
            source,
            target,
            source_fpfh,
            target_fpfh,
            mutual_filter=True,
            max_correspondence_distance=self.ransac_distance,
            estimation_method=o3d.pipelines.registration.TransformationEstimationPointToPoint(False),
            ransac_n=4,
            checkers=[
                o3d.pipelines.registration.CorrespondenceCheckerBasedOnDistance(
                    self.ransac_distance
                )
            ],
            criteria=o3d.pipelines.registration.RANSACConvergenceCriteria(
                400000,
                1000,
            ),
        )

    def gicp_registration(self, source, target, init_transform):
        return o3d.pipelines.registration.registration_generalized_icp(
            source,
            target,
            max_correspondence_distance=self.gicp_distance,
            init=init_transform,
        )

    def register(self, template_pcd, scene_pcd):
        source_down, source_fpfh = self.preprocess(template_pcd)
        target_down, target_fpfh = self.preprocess(scene_pcd)

        self._log("RANSAC coarse registration...")
        ransac_result = self.ransac_registration(
            source_down,
            target_down,
            source_fpfh,
            target_fpfh,
        )
        self._log("RANSAC fitness:", ransac_result.fitness)

        self._log("GICP fine registration...")
        gicp_result = self.gicp_registration(
            template_pcd,
            scene_pcd,
            ransac_result.transformation,
        )
        self._log("GICP fitness:", gicp_result.fitness)

        aligned_template = copy.deepcopy(template_pcd)
        aligned_template.transform(gicp_result.transformation)

        return aligned_template, gicp_result

    def find_neighbor_pairs(self, aligned_template, scene_pcd):
        template_pts = np.asarray(aligned_template.points)
        scene_pts = np.asarray(scene_pcd.points)

        if len(template_pts) == 0 or len(scene_pts) == 0:
            return np.array([], dtype=np.int64)

        tree = cKDTree(scene_pts)
        neighbors = tree.query_ball_point(template_pts, r=self.pair_distance)

        matched_scene_indices = []
        for ids in neighbors:
            if len(ids) > 0:
                matched_scene_indices.extend(ids)

        matched_scene_indices = np.unique(matched_scene_indices)
        self._log("matched scene points:", len(matched_scene_indices))

        return matched_scene_indices

    def project_to_mask(self, scene_pcd, point_indices, intrinsic, image_shape):
        mask = np.zeros(image_shape, dtype=np.uint8)
        points = np.asarray(scene_pcd.points)

        if len(point_indices) == 0:
            return mask

        selected_points = points[point_indices]
        fx = intrinsic[0, 0]
        fy = intrinsic[1, 1]
        cx = intrinsic[0, 2]
        cy = intrinsic[1, 2]

        for pt in selected_points:
            x, y, z = pt
            if z <= 0:
                continue

            u = int(fx * x / z + cx)
            v = int(fy * y / z + cy)

            if 0 <= u < image_shape[1] and 0 <= v < image_shape[0]:
                mask[v, u] = 255

        return mask

    def refine_mask(self, mask):
        kernel = np.ones((self.kernel_size, self.kernel_size), np.uint8)
        mask = cv2.dilate(mask, kernel, iterations=2)
        mask = cv2.erode(mask, kernel, iterations=2)
        return mask

    def largest_component(self, mask):
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(
            mask,
            connectivity=8,
        )

        if num_labels <= 1:
            return mask

        largest = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
        output = np.zeros_like(mask)
        output[labels == largest] = 255
        return output

    def segment(self, scene_pcd, template_pcd, intrinsic, image_shape):
        aligned_template, reg_result = self.register(template_pcd, scene_pcd)
        matched_indices = self.find_neighbor_pairs(aligned_template, scene_pcd)
        mask = self.project_to_mask(
            scene_pcd,
            matched_indices,
            intrinsic,
            image_shape,
        )
        mask = self.refine_mask(mask)
        mask = self.largest_component(mask)
        return mask, reg_result


def main():
    try:
        global cv2, np, o3d, cKDTree

        import cv2
        import numpy as np
        import open3d as o3d
        from scipy.spatial import cKDTree

        payload = read_payload()

        scene_path = normalize_path(payload.get("scene_pcd") or payload.get("scenePcdPath"))
        template_path = normalize_path(payload.get("template_pcd") or payload.get("templatePcdPath"))
        image_path = normalize_path(payload.get("image_path") or payload.get("imagePath"))

        if not os.path.exists(scene_path):
            output({"success": False, "error": f"scene_pcd not found: {scene_path}"})
            return

        if not os.path.exists(template_path):
            output({"success": False, "error": f"template_pcd not found: {template_path}"})
            return

        intrinsic = np.asarray(payload.get("intrinsic"), dtype=np.float64)
        if intrinsic.shape != (3, 3):
            output({"success": False, "error": "intrinsic must be a 3x3 matrix"})
            return

        image_shape = payload.get("image_shape") or payload.get("imageShape")
        if (
            not isinstance(image_shape, list)
            or len(image_shape) != 2
            or int(image_shape[0]) <= 0
            or int(image_shape[1]) <= 0
        ):
            output({"success": False, "error": "image_shape must be [height, width]"})
            return
        image_shape = (int(image_shape[0]), int(image_shape[1]))

        scene_pcd = o3d.io.read_point_cloud(scene_path)
        template_pcd = o3d.io.read_point_cloud(template_path)

        if len(scene_pcd.points) == 0:
            output({"success": False, "error": f"scene_pcd has no points: {scene_path}"})
            return

        if len(template_pcd.points) == 0:
            output({"success": False, "error": f"template_pcd has no points: {template_path}"})
            return

        params = payload.get("params") or {}
        segmentor = RegistrationSegmentation(
            voxel_size=float(params.get("voxel_size", 0.003)),
            ransac_distance=float(params.get("ransac_distance", 0.01)),
            gicp_distance=float(params.get("gicp_distance", 0.005)),
            pair_distance=float(params.get("pair_distance", 0.003)),
            kernel_size=int(params.get("kernel_size", 15)),
        )

        mask, result = segmentor.segment(scene_pcd, template_pcd, intrinsic, image_shape)
        mask_area = int(np.count_nonzero(mask))
        visual_summary = encode_visual(mask, image_path)

        output(
            {
                "success": True,
                "mode": "目标分割",
                "result": "分割成功",
                "method": "Registration",
                "mask_area": mask_area,
                "fitness": float(result.fitness),
                "rmse": float(result.inlier_rmse),
                "metric": (
                    f"Mask面积: {mask_area} px | "
                    f"Fitness: {float(result.fitness):.4f} | "
                    f"RMSE: {float(result.inlier_rmse):.6f}"
                ),
                "visual_summary": visual_summary,
                "transform": np.asarray(result.transformation).tolist(),
            }
        )
    except Exception as exc:
        import traceback

        output(
            {
                "success": False,
                "error": str(exc),
                "trace": traceback.format_exc(),
            }
        )


if __name__ == "__main__":
    main()
