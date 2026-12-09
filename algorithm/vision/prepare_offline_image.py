"""Verify and normalize a single untrusted upload, never a caller-provided server pathname."""
import json
import sys
import warnings


def prepare(payload):
    from PIL import Image, ImageOps

    Image.MAX_IMAGE_PIXELS = 8_000_000
    warnings.simplefilter("error", Image.DecompressionBombWarning)
    try:
        formats = [payload["format"]]
        with Image.open(payload["input"], formats=formats) as probe:
            if probe.width > 4096 or probe.height > 4096 or probe.width * probe.height > Image.MAX_IMAGE_PIXELS:
                return {"success": True, "valid": False, "message": "图像超限：单边最多 4096 像素，总计最多 800 万像素"}
            if getattr(probe, "n_frames", 1) != 1:
                return {"success": True, "valid": False, "message": "请选择单帧 JPEG 或 PNG 图片"}
            probe.verify()
        with Image.open(payload["input"], formats=formats) as image:
            image.load()
            oriented = ImageOps.exif_transpose(image)
            rgb = oriented.convert("RGB")
            rgb.info.clear()  # Do not carry embedded EXIF or arbitrary metadata to previews.
            rgb.save(payload["output"], format="PNG", compress_level=3)
            return {"success": True, "valid": True, "width": rgb.width, "height": rgb.height}
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        return {"success": True, "valid": False, "message": "图像超限：总计最多 800 万像素"}
    except (OSError, ValueError, SyntaxError):
        return {"success": True, "valid": False, "message": "图片损坏，或文件内容与 JPEG / PNG 格式不符"}


if __name__ == "__main__":
    try:
        print(json.dumps(prepare(json.load(sys.stdin)), ensure_ascii=False))
    except ImportError:
        print(json.dumps({"success": False, "message": "算法 Python 环境缺少 Pillow"}, ensure_ascii=False))
