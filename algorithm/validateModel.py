#!/usr/bin/env python3
"""验证权重文件是否可加载并提取模型元数据（可检测类别列表、类别数与任务类型）"""
import sys
import json
import os
from pathlib import Path

os.environ["YOLO_VERBOSE"] = "False"

# 确保项目内置 XNet / OARS-net 自定义模块可被反序列化
_ROOT = Path(__file__).resolve().parent.parent
_XNET_DIR = _ROOT / "XNet"
if _XNET_DIR.is_dir() and str(_XNET_DIR) not in sys.path:
    sys.path.insert(0, str(_XNET_DIR))


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False))
    sys.stdout.flush()


def _normalize_names(raw_names):
    """将 dict({0: 'a', 1: 'b'}) 或 list(['a', 'b']) 规范为有序类别名数组"""
    if isinstance(raw_names, dict):
        items = sorted(raw_names.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else str(kv[0]))
        return [str(v).strip() for _, v in items if str(v).strip()]
    if isinstance(raw_names, (list, tuple)):
        return [str(v).strip() for v in raw_names if str(v).strip()]
    return []


def _extract_meta_from_yolo(model):
    raw_names = getattr(model, "names", None)
    if not raw_names and hasattr(model, "model"):
        raw_names = getattr(model.model, "names", None)
    class_names = _normalize_names(raw_names)
    task = str(getattr(model, "task", "") or "").lower()
    if not task and hasattr(model, "overrides") and isinstance(model.overrides, dict):
        task = str(model.overrides.get("task", "") or "").lower()
    box_format = "OBB" if task == "obb" else ("MASK" if task == "segment" else "HBB")
    return {
        "class_names": class_names,
        "num_classes": len(class_names),
        "task": task,
        "box_format": box_format,
    }


def inspect_only(file_path):
    """轻量读取权重元数据（不执行推理），提取 class_names / num_classes / task"""
    if not os.path.exists(file_path):
        output({"success": False, "error": f"文件不存在: {file_path}"})
        return
    ext = os.path.splitext(file_path)[1].lower()
    if ext not in (".pt", ".pth"):
        output({
            "success": True,
            "class_names": [],
            "num_classes": 0,
            "task": "",
            "note": f"{ext} 格式暂不支持自动读取内部类别表"
        })
        return
    try:
        import torch
        ckpt = torch.load(file_path, map_location="cpu", weights_only=False)
        raw_names = None
        task = ""
        if isinstance(ckpt, dict):
            # 标准 Ultralytics / YOLO / OARS-net checkpoint 结构
            for key in ("ema", "model"):
                obj = ckpt.get(key)
                if obj is not None and hasattr(obj, "names") and getattr(obj, "names"):
                    raw_names = getattr(obj, "names")
                    break
            if raw_names is None and "names" in ckpt:
                raw_names = ckpt.get("names")
            train_args = ckpt.get("train_args") or {}
            if isinstance(train_args, dict):
                task = str(train_args.get("task", "") or "").lower()
        elif hasattr(ckpt, "names"):
            raw_names = getattr(ckpt, "names")

        class_names = _normalize_names(raw_names)
        if not class_names:
            # 兜底通过 YOLO 包装器尝试读取
            try:
                from ultralytics import YOLO
                model = YOLO(file_path)
                meta = _extract_meta_from_yolo(model)
                output({"success": True, **meta})
                return
            except Exception:
                pass

        box_format = "OBB" if task == "obb" else ("MASK" if task == "segment" else ("HBB" if class_names else ""))
        output({
            "success": True,
            "class_names": class_names,
            "num_classes": len(class_names),
            "task": task,
            "box_format": box_format,
        })
    except Exception as e:
        output({"success": False, "error": str(e), "class_names": [], "num_classes": 0})


def validate(file_path, expected_type):
    if not os.path.exists(file_path):
        output({"success": False, "error": f"文件不存在: {file_path}", "valid": False})
        return

    try:
        if expected_type == "detection":
            from ultralytics import YOLO
            model = YOLO(file_path)
            meta = _extract_meta_from_yolo(model)
            # 用空白图片快速测试模型是否真正可用
            import numpy as np
            dummy = np.zeros((640, 640, 3), dtype=np.uint8)
            model.predict(dummy, verbose=False, conf=0.25)
            output({"success": True, "type": "detection", "valid": True, **meta})
        elif expected_type == "segment":
            from ultralytics import SAM
            model = SAM(file_path)
            import numpy as np
            dummy = np.zeros((640, 640, 3), dtype=np.uint8)
            model.predict(dummy, verbose=False)
            output({"success": True, "type": "segment", "valid": True, "class_names": [], "num_classes": 0, "task": "segment", "box_format": "MASK"})
        else:
            output({"success": False, "error": f"未知类型: {expected_type}", "valid": False})
    except Exception as e:
        output({"success": False, "error": str(e), "valid": False})


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--inspect":
        inspect_only(sys.argv[2])
    elif len(sys.argv) < 3:
        output({"success": False, "error": "参数不足"})
    else:
        validate(sys.argv[1], sys.argv[2])
