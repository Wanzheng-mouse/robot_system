import json
import cv2
import base64
import numpy as np
import sys
import os
import logging

logging.getLogger("ultralytics").setLevel(logging.CRITICAL)

MIN_MASK_AREA_PIXELS = 100
MIN_MASK_AREA_RATIO = 0.001

try:
    from ultralytics import SAM
except ImportError:
    SAM = None


class TargetSegmenter:
    def __init__(self, model_path):
        self.model = None

        if SAM and os.path.exists(model_path):
            try:
                self.model = SAM(model_path)
            except Exception as e:
                print(f"SAM load error: {e}", file=sys.stderr)

    def segment_target(self, image_path, box, method='SAM'):

        if not os.path.exists(image_path):
            return {"success": False, "error": f"Image not found: {image_path}"}

        image = cv2.imread(image_path)

        if image is None:
            return {"success": False, "error": "Image read failed"}

        h, w = image.shape[:2]

        # ---------------------------
        # polygon → bbox
        # ---------------------------
        try:
            if isinstance(box, list) and len(box) > 0 and isinstance(box[0], list):

                xs = [p[0] for p in box]
                ys = [p[1] for p in box]

                x1 = int(min(xs))
                y1 = int(min(ys))
                x2 = int(max(xs))
                y2 = int(max(ys))

            else:
                x1, y1, x2, y2 = map(int, box)

        except Exception as e:
            return {"success": False, "error": f"Invalid box format: {box}"}

        # ---------------------------
        # bbox 边界裁剪
        # ---------------------------
        x1 = max(0, min(x1, w - 1))
        y1 = max(0, min(y1, h - 1))
        x2 = max(0, min(x2, w - 1))
        y2 = max(0, min(y2, h - 1))

        if x2 <= x1 or y2 <= y1:
            return {"success": False, "error": "Invalid bbox coordinates"}

        mask2 = None

        # ---------------------------
        # 根据方法选择分割策略
        # ---------------------------
        if method == 'SAM' and self.model:

            try:
                results = self.model.predict(
                    image_path,
                    bboxes=[[x1, y1, x2, y2]],
                    verbose=False
                )

                if results and results[0].masks is not None:

                    mask2 = results[0].masks.data[0].cpu().numpy()

                    mask2 = (mask2 > 0.5).astype("uint8")

                    if mask2.shape[:2] != (h, w):
                        mask2 = cv2.resize(
                            mask2,
                            (w, h),
                            interpolation=cv2.INTER_NEAREST
                        )

            except Exception as e:
                print(f"SAM inference error: {e}", file=sys.stderr)

        # ---------------------------
        # GrabCut 方法
        # ---------------------------
        if method == 'GrabCut' or mask2 is None:

            mask = np.zeros(image.shape[:2], np.uint8)

            bgdModel = np.zeros((1, 65), np.float64)
            fgdModel = np.zeros((1, 65), np.float64)

            rect = (x1, y1, x2 - x1, y2 - y1)

            try:

                cv2.grabCut(
                    image,
                    mask,
                    rect,
                    bgdModel,
                    fgdModel,
                    5,
                    cv2.GC_INIT_WITH_RECT
                )

                mask2 = np.where(
                    (mask == 2) | (mask == 0),
                    0,
                    1
                ).astype("uint8")

            except:

                mask2 = np.zeros(image.shape[:2], np.uint8)
                mask2[y1:y2, x1:x2] = 1

        mask_area = int(np.sum(mask2))
        bbox_area = max(1, (x2 - x1) * (y2 - y1))
        min_mask_area = max(MIN_MASK_AREA_PIXELS, int(bbox_area * MIN_MASK_AREA_RATIO))
        if mask_area < min_mask_area:
            return {
                "success": False,
                "mode": "目标分割",
                "result": "分割失败",
                "method": method,
                "mask_area": mask_area,
                "min_mask_area": min_mask_area,
                "message": f"目标分割未得到有效前景，Mask面积 {mask_area} px 小于最小阈值 {min_mask_area} px",
                "error": "Segmentation mask too small",
                "metric": f"Mask面积: {mask_area} px | 最小阈值: {min_mask_area} px | 方法: {method}"
            }

        # ---------------------------
        # 可视化
        # ---------------------------
        vis_img = image.copy()

        overlay = vis_img.copy()

        overlay[mask2 == 1] = [0, 255, 0]

        cv2.addWeighted(
            overlay,
            0.4,
            vis_img,
            0.6,
            0,
            vis_img
        )

        contours, _ = cv2.findContours(
            mask2,
            cv2.RETR_EXTERNAL,
            cv2.CHAIN_APPROX_SIMPLE
        )
        contour_payload = []
        for contour in contours:
            area = float(cv2.contourArea(contour))
            if area <= 0:
                continue
            epsilon = 0.002 * cv2.arcLength(contour, True)
            approx = cv2.approxPolyDP(contour, epsilon, True)
            contour_payload.append({
                "area": round(area, 2),
                "points": approx.reshape(-1, 2).astype(int).tolist()
            })

        contour_payload.sort(key=lambda item: item["area"], reverse=True)
        ys, xs = np.where(mask2 == 1)
        mask_box = [
            int(xs.min()),
            int(ys.min()),
            int(xs.max()) + 1,
            int(ys.max()) + 1
        ]

        cv2.drawContours(
            vis_img,
            contours,
            -1,
            (0, 255, 0),
            2
        )

        cv2.rectangle(
            vis_img,
            (x1, y1),
            (x2, y2),
            (0, 0, 255),
            2
        )

        _, buffer = cv2.imencode(".jpg", vis_img)

        img_base64 = base64.b64encode(buffer).decode("utf-8")
        ok, mask_buffer = cv2.imencode(".png", (mask2 * 255).astype("uint8"))
        if not ok:
            return {
                "success": False,
                "mode": "目标分割",
                "result": "分割失败",
                "method": method,
                "mask_area": mask_area,
                "message": "目标分割 mask 编码失败",
                "error": "Mask encoding failed"
            }
        mask_base64 = base64.b64encode(mask_buffer).decode("utf-8")

        return {
            "success": True,
            "mode": "目标分割",
            "result": "分割成功",
            "method": method,
            "mask_area": mask_area,
            "min_mask_area": min_mask_area,
            "mask_box": mask_box,
            "mask_base64": mask_base64,
            "contours": contour_payload[:5],
            "metric": f"Mask面积: {mask_area} px | 方法: {method}",
            "visual_summary": f"data:image/jpeg;base64,{img_base64}"
        }


# ---------------------------
# main
# ---------------------------

if __name__ == "__main__":

    try:

        if len(sys.argv) < 3:

            sys.stdout.write(json.dumps({
                "success": False,
                "error": "Missing arguments (image_path, box[, method, weight_path])"
            }))

            sys.exit(0)

        img_path = sys.argv[1]

        box_str = sys.argv[2]

        box = json.loads(box_str)

        # 第三个参数为分割方法，默认 SAM
        method = sys.argv[3] if len(sys.argv) >= 4 else 'SAM'
        # 第四个参数为可选的自定义权重路径
        weight_path = sys.argv[4] if len(sys.argv) >= 5 else r"E:/robot/robot_system/algorithm/weights/SAM/sam3.pt"

        segmenter = TargetSegmenter(weight_path)

        result = segmenter.segment_target(img_path, box, method=method)

        sys.stdout.write(json.dumps(result))

        sys.stdout.flush()

    except Exception as e:

        import traceback

        sys.stdout.write(json.dumps({
            "success": False,
            "error": str(e),
            "trace": traceback.format_exc()
        }))
