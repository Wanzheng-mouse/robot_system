"""
生成合成标定样本（无硬件调试用）

用法: python sim_calibration.py '<JSON>'
  {"count":20,"rigType":"eye_to_hand","seed":42,"noiseT":0.5,"noiseR":0.2}

输出: {"success":true,"samples":[...],"truth":{...}}
"""
import json
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(__file__))

try:
    from calib_math import generate_samples
except Exception as exc:  # noqa: BLE001
    print(json.dumps({"success": False, "message": f"依赖导入失败: {exc}"}, ensure_ascii=False))
    sys.exit(1)


def main():
    try:
        payload = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
        count = int(payload.get("count", 20))
        rig_type = payload.get("rigType", payload.get("rig_type", "eye_to_hand"))
        seed = int(payload.get("seed", 42))
        noise_t = float(payload.get("noiseT", 0.5))
        noise_r = float(payload.get("noiseR", 0.2))
        truth = payload.get("truthExtrinsics")
        tool_target = payload.get("truthToolTarget")
        import numpy as np
        true_extrinsics = np.asarray(truth, dtype=np.float64) if truth is not None else None
        true_tool_target = np.asarray(tool_target, dtype=np.float64) if tool_target is not None else None

        samples, truth_payload = generate_samples(
            rig_type=rig_type,
            count=count,
            seed=seed,
            noise_t_mm=noise_t,
            noise_r_deg=noise_r,
            true_extrinsics=true_extrinsics,
            true_tool_target=true_tool_target
        )
        print(json.dumps({
            "success": True,
            "samples": samples,
            "truth": truth_payload,
            "count": count,
            "rigType": rig_type
        }, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
