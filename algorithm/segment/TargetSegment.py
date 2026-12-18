import json
import cv2
import base64
import numpy as np
import sys
import os
import logging

logging.getLogger("ultralytics").setLevel(logging.CRITICAL)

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

    def segment_target(self, image_path, box, method='SAM', sam_threshold=0.5, grabcut_iterations=5):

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

                    mask2 = (mask2 > float(sam_threshold)).astype("uint8")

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
        applied_method = 'GrabCut' if method == 'GrabCut' or mask2 is None else 'SAM'
        if applied_method == 'GrabCut':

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
                    int(grabcut_iterations),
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

        _, mask_buffer = cv2.imencode(".png", (mask2 * 255).astype(np.uint8))
        mask_base64 = base64.b64encode(mask_buffer).decode("utf-8")

        return {
            "success": True,
            "mode": "目标分割",
            "result": "分割成功",
            "method": method,
            "applied_method": applied_method,
            "mask_area": int(np.sum(mask2)),
            "metric": f"Mask面积: {int(np.sum(mask2))} px | 方法: {method}",
            "visual_summary": f"data:image/jpeg;base64,{img_base64}",
            "mask_base64": f"data:image/png;base64,{mask_base64}"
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
        default_sam_weight = os.environ.get("IPRIS_WEIGHT_SAM") or os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "weights", "SAM", "sam3.pt")
        weight_path = sys.argv[4] if len(sys.argv) >= 5 else default_sam_weight

        # 可选参数：--sam-threshold 0.5 --grabcut-iterations 5
        sam_threshold = 0.5
        grabcut_iterations = 5
        i = 5
        while i < len(sys.argv):
            arg = sys.argv[i]
            value = sys.argv[i + 1] if i + 1 < len(sys.argv) else None
            if arg == '--sam-threshold' and value is not None:
                sam_threshold = float(value)
                i += 2
            elif arg == '--grabcut-iterations' and value is not None:
                grabcut_iterations = int(float(value))
                i += 2
            else:
                i += 1

        segmenter = TargetSegmenter(weight_path)

        result = segmenter.segment_target(
            img_path,
            box,
            method=method,
            sam_threshold=sam_threshold,
            grabcut_iterations=grabcut_iterations,
        )

        sys.stdout.write(json.dumps(result))

        sys.stdout.flush()

    except Exception as e:

        import traceback

        sys.stdout.write(json.dumps({
            "success": False,
            "error": str(e),
            "trace": traceback.format_exc()
        }))