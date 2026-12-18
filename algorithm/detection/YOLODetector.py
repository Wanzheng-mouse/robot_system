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


# v0.2.1 P0.1：权重路径去硬编码，允许环境变量覆盖，缺省相对脚本目录解析。
ALGORITHM_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_YOLO_WEIGHT = os.path.join(ALGORITHM_ROOT, "weights", "YOLO", "best.pt")
MODEL_PATHS = {
    "yolo26": os.environ.get("IPRIS_WEIGHT_YOLO") or DEFAULT_YOLO_WEIGHT,
    "XNet": os.environ.get("IPRIS_WEIGHT_XNET") or os.environ.get("IPRIS_WEIGHT_YOLO") or DEFAULT_YOLO_WEIGHT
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


def _predict_options(options=None):
    options = options or {}
    return {
        "verbose": False,
        "conf": float(options.get("conf", 0.25)),
        "iou": float(options.get("iou", 0.45)),
        "max_det": int(options.get("max_det", 300)),
        "imgsz": int(options.get("imgsz", 640)),
    }


def detect_yolov8(model, image_path, options=None):

    img = read_image(image_path)

    results = model(img, **_predict_options(options))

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

    # 可视化（仅展示类别标签，不展示置信度；confidence 仍保留在 detections 数据中）
    vis_img = results[0].plot(conf=False)

    success, buffer = cv2.imencode(".jpg", vis_img)

    if not success:
        raise Exception("图像编码失败")

    base64_img = base64.b64encode(buffer).decode("utf-8")

    return detections, base64_img


def detect_faster_rcnn(model, image_path, options=None):

    img = read_image(image_path)

    results = model(img, **_predict_options(options))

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

    # 可视化（仅展示类别标签，不展示置信度；confidence 仍保留在 detections 数据中）
    vis_img = results[0].plot(conf=False)

    success, buffer = cv2.imencode(".jpg", vis_img)

    if not success:
        raise Exception("图像编码失败")

    base64_img = base64.b64encode(buffer).decode("utf-8")

    return detections, base64_img


def parse_detect_options(argv):
    """解析可选的检测参数：--conf --iou --max-det --imgsz"""
    options = {"conf": 0.25, "iou": 0.45, "max_det": 300, "imgsz": 640}
    i = 3
    while i < len(argv):
        arg = argv[i]
        value = argv[i + 1] if i + 1 < len(argv) else None

        if arg == "--conf" and value is not None:
            options["conf"] = float(value)
            i += 2
        elif arg == "--iou" and value is not None:
            options["iou"] = float(value)
            i += 2
        elif arg == "--max-det" and value is not None:
            options["max_det"] = int(float(value))
            i += 2
        elif arg == "--imgsz" and value is not None:
            options["imgsz"] = int(float(value))
            i += 2
        else:
            i += 1
    return options


def main():

    try:

        if len(sys.argv) < 3:
            raise Exception("参数不足")

        image_path = sys.argv[1]
        model_name = sys.argv[2]
        # 第三个参数：可选的自定义权重路径（从数据库配置传入）
        custom_weight_path = (
            sys.argv[3]
            if len(sys.argv) > 3 and not str(sys.argv[3]).startswith("--")
            else None
        )

        options = parse_detect_options(sys.argv)

        model, actual_model = load_model(model_name, custom_weight_path)

        if actual_model == "yolo26":
            detections, base64_img = detect_yolov8(model, image_path, options)
        else:
            detections, base64_img = detect_faster_rcnn(model, image_path, options)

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