"""
手眼标定求解 CLI

输入（stdin JSON）:
  { "samples": [ {"robot_pose": 4x4, "board_pose": 4x4}, ... ],
    "rig_type": "eye_to_hand" | "eye_in_hand",
    "method": "PARK",
    "tool_target": 4x4 | null,
    "optimize_tool_target": true,
    "refine": true,
    "selftest": false }

输出（stdout JSON）:
  { "success": true, "extrinsics": 4x4, "toolTarget": 4x4|null, "metrics": {...} }
"""
import json
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(__file__))

try:
    import numpy as np
    from calib_math import (
        solve_eye_in_hand,
        solve_eye_to_hand,
        generate_samples,
        compare_transform,
    )
except Exception as exc:  # noqa: BLE001
    print(json.dumps({"success": False, "message": f"依赖导入失败: {exc}"}, ensure_ascii=False))
    sys.exit(1)


def _json_safe(value):
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, (np.floating, np.integer)):
        return value.item()
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    return value


def run_selftest(payload):
    rig_type = payload.get("rig_type", "eye_to_hand")
    count = int(payload.get("count", 20))
    seed = int(payload.get("seed", 42))
    samples, truth = generate_samples(rig_type=rig_type, count=count, seed=seed)
    payload = dict(payload)
    payload["samples"] = samples
    payload["rig_type"] = rig_type
    result = solve(payload)
    if not result.get("success"):
        return result
    est = np.array(result["extrinsics"], dtype=np.float64)
    true = np.array(truth["extrinsics"], dtype=np.float64)
    error = compare_transform(est, true)
    passed = error["translationErrorMm"] <= 1.0 and error["rotationErrorDeg"] <= 0.5
    result["selftest"] = {
        "passed": passed,
        "error": error,
        "truth_extrinsics": truth["extrinsics"]
    }
    return result


def solve(payload):
    samples = payload.get("samples") or []
    if len(samples) < 3:
        return {"success": False, "message": "样本数量不足（至少 3 个，推荐 12+）"}

    rig_type = payload.get("rig_type", "eye_to_hand")
    method = payload.get("method", "PARK")
    tool_target = payload.get("tool_target")
    optimize = bool(payload.get("optimize_tool_target", tool_target is None))
    refine = bool(payload.get("refine", True))

    if rig_type == "eye_in_hand":
        X, metrics = solve_eye_in_hand(samples, method=method)
        return {
            "success": True,
            "rigType": rig_type,
            "extrinsics": X.tolist(),
            "toolTarget": None,
            "metrics": metrics
        }

    Y, K, metrics = solve_eye_to_hand(
        samples,
        method=method,
        tool_target=None if optimize else tool_target,
        refine=refine
    )
    return {
        "success": True,
        "rigType": "eye_to_hand",
        "extrinsics": Y.tolist(),
        "toolTarget": K.tolist(),
        "metrics": metrics
    }


def main():
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"success": False, "message": f"输入 JSON 解析失败: {exc}"}, ensure_ascii=False))
        return

    try:
        result = run_selftest(payload) if payload.get("selftest") else solve(payload)
        print(json.dumps(_json_safe(result), ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({
            "success": False,
            "message": str(exc),
            "trace": traceback.format_exc()
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
