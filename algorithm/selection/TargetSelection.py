
import json
import cv2
import base64
import numpy as np
import sys
import os
import logging

# 屏蔽 ultralytics 的默认控制台输出
logging.getLogger("ultralytics").setLevel(logging.CRITICAL)

class TargetSelector:
    def __init__(self):
        # 不再需要初始化检测器，因为我们使用已有的检测结果
        pass

    def calculate_gray_centroid(self, image, box):
        """
        计算目标的灰度重心
        box: [x1, y1, x2, y2]
        """
        x1, y1, x2, y2 = map(int, box)
        # 确保坐标在图像范围内
        h, w = image.shape[:2]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w, x2), min(h, y2)
        
        roi = image[y1:y2, x1:x2]
        if roi.size == 0:
            return ((x1 + x2) / 2, (y1 + y2) / 2)
            
        gray_roi = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
        
        # 计算矩
        M = cv2.moments(gray_roi)
        if M["m00"] != 0:
            cx = int(M["m10"] / M["m00"])
            cy = int(M["m01"] / M["m00"])
            return (x1 + cx, y1 + cy)
        else:
            # 如果全黑，返回几何中心
            return ((x1 + x2) / 2, (y1 + y2) / 2)

    def _visualize_selection(self, image, selected, all_detections, selected_idx=None, show_other_boxes=True, show_target_index=True):
        """
        可视化选中目标（通用方法）
        selected: 选中的目标
        all_detections: 所有检测结果
        selected_idx: 选中的索引（用于标注编号）
        show_other_boxes: 是否绘制其他未选中目标的检测框
        show_target_index: 是否绘制目标编号（如 #1）
        """
        vis_img = image.copy()
        
        # 可选：绘制所有未选中的目标（灰色边框）
        if show_other_boxes:
            for i, det in enumerate(all_detections):
                if det is selected:
                    continue
                if det["type"] == "box":
                    x1, y1, x2, y2 = map(int, det["coords"])
                    cv2.rectangle(vis_img, (x1, y1), (x2, y2), (128, 128, 128), 2)
                    # 可选：标注编号
                    if show_target_index:
                        cv2.putText(vis_img, f"#{i+1}", (x1, y1 - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (128, 128, 128), 2)
                else:
                    polygon_data = det.get("polygon") or det.get("coords")
                    pts = np.array(polygon_data).reshape(-1, 2).astype(np.int32)
                    cv2.polylines(vis_img, [pts], True, (128, 128, 128), 2)
                    if show_target_index:
                        cv2.putText(vis_img, f"#{i+1}", (int(pts[0][0]), int(pts[0][1]) - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (128, 128, 128), 2)
        
        # 绘制选中的目标（红色粗边框，不绘制 SELECTED 文字；仅在开启显示编号时绘制 #序号）
        if selected["type"] == "box":
            x1, y1, x2, y2 = map(int, selected["coords"])
            cv2.rectangle(vis_img, (x1, y1), (x2, y2), (0, 0, 255), 3)
            if show_target_index and selected_idx is not None:
                cv2.putText(vis_img, f"#{selected_idx+1}", (x1, y1 - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)
        else:
            polygon_data = selected.get("polygon") or selected.get("coords")
            pts = np.array(polygon_data).reshape(-1, 2).astype(np.int32)
            cv2.polylines(vis_img, [pts], True, (0, 0, 255), 3)
            if show_target_index and selected_idx is not None:
                cv2.putText(vis_img, f"#{selected_idx+1}", (int(pts[0][0]), int(pts[0][1]) - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)
        
        _, buffer = cv2.imencode('.jpg', vis_img)
        img_base64 = base64.b64encode(buffer).decode('utf-8')
        return f"data:image/jpeg;base64,{img_base64}"

    def select_target_from_detections(self, image_path, detections, manual_index=None, strategy='gray_centroid', show_other_boxes=True, show_target_index=True):
        """
        基于已有的检测结果进行目标选择（不再重新检测）
        image_path: 图片路径
        detections: 已有的检测结果列表
        manual_index: 手动选择的目标索引（None表示自动选择）
        """
        if not os.path.exists(image_path):
            return {"success": False, "error": f"图片不存在: {image_path}"}

        if not detections:
            return {"success": False, "error": "未提供任何检测结果"}

        # 读取图像
        image = cv2.imread(image_path)
        if image is None:
            return {"success": False, "error": "无法读取图片"}

        if len(detections) == 1:
            # 只有一个目标，直接选中
            selected = detections[0]
            selected["is_selected"] = True
            visual_summary = self._visualize_selection(image, selected, detections, selected_idx=0, show_other_boxes=show_other_boxes, show_target_index=show_target_index)
            return {
                "success": True,
                "selected_target": selected,
                "selected_index": 0,
                "all_targets": detections,
                "selection_mode": "manual" if manual_index is not None else "auto",
                "visual_summary": visual_summary
            }

        # 手动选择模式
        if manual_index is not None:
            if manual_index < 0 or manual_index >= len(detections):
                return {"success": False, "error": f"手动选择索引 {manual_index} 超出范围 (0-{len(detections)-1})"}
            
            selected = detections[manual_index]
            selected["is_selected"] = True
            visual_summary = self._visualize_selection(image, selected, detections, selected_idx=manual_index, show_other_boxes=show_other_boxes, show_target_index=show_target_index)
            return {
                "success": True,
                "selected_target": selected,
                "selected_index": manual_index,
                "all_targets": detections,
                "selection_mode": "manual",
                "visual_summary": visual_summary
            }

        def bbox_of(det):
            if det.get("type") == "box":
                return list(map(float, det.get("coords", [])))
            polygon_data = det.get("polygon") or det.get("coords")
            if polygon_data is None:
                return None
            pts = np.array(polygon_data).reshape(-1, 2)
            x1, y1 = pts.min(axis=0)
            x2, y2 = pts.max(axis=0)
            return [float(x1), float(y1), float(x2), float(y2)]

        # 自动选择模式：根据策略挑选目标
        if strategy == 'confidence':
            confidences = [float(det.get('confidence') or 0) for det in detections]
            best_idx = int(np.argmax(confidences))
        elif strategy == 'largest':
            areas = []
            for det in detections:
                bb = bbox_of(det)
                areas.append((bb[2] - bb[0]) * (bb[3] - bb[1]) if bb and len(bb) == 4 else 0)
            best_idx = int(np.argmax(areas))
        elif strategy == 'center':
            h, w = image.shape[:2]
            cx0, cy0 = w / 2.0, h / 2.0
            distances = []
            for det in detections:
                bb = bbox_of(det)
                if not bb or len(bb) != 4:
                    distances.append(float('inf'))
                    continue
                cx = (bb[0] + bb[2]) / 2.0
                cy = (bb[1] + bb[3]) / 2.0
                distances.append((cx - cx0) ** 2 + (cy - cy0) ** 2)
            best_idx = int(np.argmin(distances))
        else:
            # 默认：灰度重心离群原则
            centroids = []
            for det in detections:
                if det["type"] == "box":
                    coords = det["coords"]
                else:
                    # 兼容 polygon 和 coords 两种字段名
                    polygon_data = det.get("polygon") or det.get("coords")
                    if polygon_data is None:
                        return {"success": False, "error": "检测结果缺少 polygon 或 coords 字段"}
                    pts = np.array(polygon_data).reshape(-1, 2)
                    x1, y1 = pts.min(axis=0)
                    x2, y2 = pts.max(axis=0)
                    coords = [x1, y1, x2, y2]

                centroid = self.calculate_gray_centroid(image, coords)
                centroids.append(centroid)
                det["centroid"] = centroid

            num_targets = len(detections)
            dist_sums = []
            for i in range(num_targets):
                current_dist_sum = 0
                for j in range(num_targets):
                    if i == j: continue
                    d = np.sqrt((centroids[i][0] - centroids[j][0])**2 + (centroids[i][1] - centroids[j][1])**2)
                    current_dist_sum += d
                dist_sums.append(current_dist_sum)

            best_idx = int(np.argmax(dist_sums))

        selected = detections[best_idx]
        selected["is_selected"] = True

        visual_summary = self._visualize_selection(image, selected, detections, selected_idx=best_idx, show_other_boxes=show_other_boxes, show_target_index=show_target_index)

        return {
            "success": True,
            "selected_target": selected,
            "selected_index": best_idx,
            "all_targets": detections,
            "selection_mode": "auto",
            "strategy": strategy,
            "visual_summary": visual_summary
        }


if __name__ == "__main__":
    try:
        if len(sys.argv) < 2:
            sys.stdout.write(json.dumps({"success": False, "error": "Missing image path argument"}))
            sys.exit(1)

        img_path = sys.argv[1]
        selector = TargetSelector()

        # 检查是否通过 stdin 传递数据（--stdin 标志）
        if '--stdin' in sys.argv:
            # 从 stdin 读取 JSON 数据
            stdin_data = sys.stdin.read()
            try:
                payload = json.loads(stdin_data)
            except json.JSONDecodeError as e:
                sys.stdout.write(json.dumps({"success": False, "error": f"stdin JSON解析失败: {str(e)}"}))
                sys.exit(1)

            detections = payload.get("detections", [])
            manual_index = payload.get("manual_index", None)
            strategy = payload.get("strategy") or ("manual" if manual_index is not None else "gray_centroid")
            show_other_boxes = bool(payload.get("show_other_boxes", True))
            show_target_index = bool(payload.get("show_target_index", True))

            if not detections:
                sys.stdout.write(json.dumps({"success": False, "error": "检测结果为空"}))
                sys.exit(0)

            result = selector.select_target_from_detections(
                img_path,
                detections,
                manual_index=manual_index,
                strategy=strategy,
                show_other_boxes=show_other_boxes,
                show_target_index=show_target_index,
            )
        elif len(sys.argv) >= 3:
            # 兼容旧方式：通过命令行参数传递
            detections_json = sys.argv[2]
            try:
                detections = json.loads(detections_json)
            except json.JSONDecodeError as e:
                sys.stdout.write(json.dumps({"success": False, "error": f"检测结果JSON解析失败: {str(e)}"}))
                sys.exit(1)

            if not detections:
                sys.stdout.write(json.dumps({"success": False, "error": "检测结果为空"}))
                sys.exit(0)

            manual_index = None
            if len(sys.argv) >= 5:
                try:
                    manual_index = int(sys.argv[4])
                except ValueError:
                    pass

            result = selector.select_target_from_detections(
                img_path,
                detections,
                manual_index=manual_index,
                strategy="manual" if manual_index is not None else "gray_centroid",
            )
        else:
            result = {"success": False, "error": "缺少检测结果参数，请先执行目标检测"}

        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.flush()
    except Exception as e:
        import traceback
        sys.stdout.write(json.dumps({"success": False, "error": f"CLI Error: {str(e)}", "trace": traceback.format_exc()}))
