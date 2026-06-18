#!/usr/bin/env python3
"""快速验证权重文件是否可加载，验证其类型是否匹配预期"""
import sys
import json
import os

os.environ["YOLO_VERBOSE"] = "False"

def output(data):
    sys.stdout.write(json.dumps(data))
    sys.stdout.flush()

def validate(file_path, expected_type):
    if not os.path.exists(file_path):
        output({"success": False, "error": f"文件不存在: {file_path}", "valid": False})
        return

    try:
        if expected_type == "detection":
            from ultralytics import YOLO
            model = YOLO(file_path)
            # 用空白图片快速测试模型是否真正可用
            import numpy as np
            dummy = np.zeros((640, 640, 3), dtype=np.uint8)
            result = model.predict(dummy, verbose=False, conf=0.25)
            output({"success": True, "type": "detection", "valid": True})
        elif expected_type == "segment":
            from ultralytics import SAM
            model = SAM(file_path)
            # 用空白图片快速测试模型是否真正可用
            import numpy as np
            dummy = np.zeros((640, 640, 3), dtype=np.uint8)
            result = model.predict(dummy, verbose=False)
            output({"success": True, "type": "segment", "valid": True})
        else:
            output({"success": False, "error": f"未知类型: {expected_type}", "valid": False})
    except Exception as e:
        output({"success": False, "error": str(e), "valid": False})

if __name__ == "__main__":
    if len(sys.argv) < 3:
        output({"success": False, "error": "参数不足"})
    else:
        validate(sys.argv[1], sys.argv[2])
