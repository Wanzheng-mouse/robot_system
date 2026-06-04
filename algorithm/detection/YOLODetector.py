import sys
import json
import cv2
import base64
import os
import logging
import numpy as np
import torch
import torchvision.transforms as T

# 关闭 YOLO 日志
os.environ["YOLO_VERBOSE"] = "False"
logging.getLogger("ultralytics").setLevel(logging.ERROR)
from ultralytics import YOLO


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, "..", ".."))
DEFAULT_YOLO_WEIGHT = os.path.join(PROJECT_ROOT, "algorithm", "weights", "YOLO", "best.pt")

MODEL_PATHS = {
    "yolo26": DEFAULT_YOLO_WEIGHT,
    "XNet": DEFAULT_YOLO_WEIGHT
}

def output(data):
     """只向 stdout 输出 JSON"""
     sys.stdout.write(json.dumps(data))
     sys.stdout.flush()



def load_model(model_name, custom_weight_path=None):

    # 优先使用自定义路径（从数据库配置传入）
    if custom_weight_path and os.path.exists(custom_weight_path):
        model = YOLO(custom_weight_path)
        return model, model_name

    if model_name == "yolo26":
        model = YOLO(MODEL_PATHS["yolo26"])
        return model, "yolo26"

    elif model_name == "XNet":
        model = YOLO(MODEL_PATHS["XNet"])
        return model, "XNet"

    else:
        raise Exception(f"不支持的模型类型: {model_name}")


def read_image(image_path):

    if not os.path.exists(image_path):
        raise Exception(f"图片不存在: {image_path}")

    img = cv2.imdecode(np.fromfile(image_path, dtype=np.uint8), cv2.IMREAD_COLOR)

    if img is None:
        raise Exception(f"图片读取失败: {image_path}")

    return img


def detect_yolov8(model, image_path):

    img = read_image(image_path)

    results = model(img, verbose=False)

    detections = []

    for r in results:

        # ===== OBB 模型 =====
        if r.obb is not None:

            polys = r.obb.xyxyxyxy.cpu().numpy()
            classes = r.obb.cls.cpu().numpy()
            confs = r.obb.conf.cpu().numpy()

            for i in range(len(polys)):

                detections.append({
                    "type": "obb",
                    "polygon": polys[i].tolist(),   # 8点坐标
                    "confidence": round(float(confs[i]), 3),
                    "class": int(classes[i]),
                    "label": model.names[int(classes[i])]
                })

    # 可视化
    vis_img = results[0].plot()

    success, buffer = cv2.imencode(".jpg", vis_img)

    if not success:
        raise Exception("图像编码失败")

    base64_img = base64.b64encode(buffer).decode("utf-8")

    return detections, base64_img


def detect_faster_rcnn(model, image_path):

    img = read_image(image_path)

    results = model(img, verbose=False)

    detections = []

    for r in results:

        # ===== OBB 模型 =====
        if r.obb is not None:

            polys = r.obb.xyxyxyxy.cpu().numpy()
            classes = r.obb.cls.cpu().numpy()
            confs = r.obb.conf.cpu().numpy()

            for i in range(len(polys)):

                detections.append({
                    "type": "obb",
                    "polygon": polys[i].tolist(),   # 8点坐标
                    "confidence": round(float(confs[i]), 3),
                    "class": int(classes[i]),
                    "label": model.names[int(classes[i])]
                })

    # 可视化
    vis_img = results[0].plot()

    success, buffer = cv2.imencode(".jpg", vis_img)

    if not success:
        raise Exception("图像编码失败")

    base64_img = base64.b64encode(buffer).decode("utf-8")

    return detections, base64_img


def main():

    try:

        if len(sys.argv) < 3:
            raise Exception("参数不足")

        image_path = sys.argv[1]
        model_name = sys.argv[2]
        # 第三个参数：可选的自定义权重路径（从数据库配置传入）
        custom_weight_path = sys.argv[3] if len(sys.argv) > 3 else None

        model, actual_model = load_model(model_name, custom_weight_path)

        if actual_model == "yolo26":
            detections, base64_img = detect_yolov8(model, image_path)
        else:
            detections, base64_img = detect_faster_rcnn(model, image_path)

        result = {
            "success": True,
            "results": detections,
            "visual_summary": base64_img,
            "model_used": actual_model
        }

        output(result)

    except Exception as e:

        output({
            "success": False,
            "message": str(e)
        })


if __name__ == "__main__":
    main()
