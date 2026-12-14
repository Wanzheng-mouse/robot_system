import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import vlm_complex_annotate as vlm


class ReferenceTest(unittest.TestCase):
    def test_request_budget(self):
        calls = []

        def chat(url, key, model, items):
            calls.append(sum(i["type"] == "image_url" for i in items))
            n = sum(i.get("text", "").startswith("【img_") for i in items)
            if len(calls) == 1 and n > 1:
                n -= 1  # force a single-image retry
            return json.dumps({"results": [
                {"image_id": iid, "boxes": [{"label": "whale", "box_2d": [220, 220, 740, 740]}]}
                for iid in ["ref_1"] + ["img_" + str(j) for j in range(n)]]})

        with tempfile.TemporaryDirectory() as tmp, patch.object(vlm, 'call_vlm_chat', chat):
            for i in range(7):
                Image.new("RGB", (64, 64)).save(Path(tmp) / f"{i}.png")
            png = base64.b64encode((Path(tmp) / "0.png").read_bytes()).decode()
            refs = [dict(label="whale", hash=str(i), png=png) for i in range(5)]
            cfg = dict(batch_dir=tmp, class_names=["whale"], api_key="dummy", request_delay=0, references=refs[:2])
            vlm.run_job(cfg)
            self.assertEqual(calls, [5, 3, 5, 3])
            calls.clear()
            vlm.run_job(cfg)
            self.assertFalse(calls)
            vlm.run_job(dict(cfg, references=refs[:4]))
            self.assertEqual(calls, [5]*7)
            with self.assertRaises(ValueError):
                vlm.run_job(dict(cfg, references=refs))


if __name__ == "__main__":
    unittest.main()
