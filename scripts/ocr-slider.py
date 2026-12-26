#!/usr/bin/env python3
"""识别登录页滑块验证码的缺口位置，供场景脚本拖动滑块。

  … | python scripts/ocr-slider.py --stdin --json
  python scripts/ocr-slider.py --check

标准输入为 JSON：{"target": "<滑块小图 base64>", "background": "<背景图 base64>"}
输出 JSON：{"gap_left": 缺口左边缘像素, "bg_width": 背景图宽, "target_width": 滑块图宽, "confidence": …}
坐标是图片原始像素；场景脚本会按页面显示宽度换算成拖动距离。

退出码：0 成功；2 用法错误；3 缺少依赖；4 识别不可用。
识别结果只在内存中返回给调用方，不落盘、不打印。
"""
from __future__ import annotations

import argparse
import base64
import json
import sys
import time

EXIT_OK, EXIT_USAGE, EXIT_NO_ENGINE, EXIT_UNUSABLE = 0, 2, 3, 4


class SliderError(Exception):
    def __init__(self, message: str, code: int = EXIT_UNUSABLE):
        super().__init__(message)
        self.code = code


def fail(message: str, code: int) -> int:
    print(f"[FAIL] {message}", file=sys.stderr)
    return code


def load_engine():
    try:
        import cv2  # noqa: F401, PLC0415
        import ddddocr  # noqa: PLC0415
        import numpy as np  # noqa: F401, PLC0415
    except ModuleNotFoundError as e:
        raise SliderError(
            "缺少依赖：运行 pip install -r scripts/requirements-ocr.txt（需要 ddddocr、opencv-python、numpy）",
            EXIT_NO_ENGINE,
        ) from e
    return cv2, np, ddddocr.DdddOcr(det=False, ocr=False, show_ad=False)


def decode_png(cv, np, raw: base64, name: str):
    try:
        data = base64.b64decode(raw, validate=True)
    except Exception as e:
        raise SliderError(f"{name}图片不是有效的 base64", EXIT_UNUSABLE) from e
    img = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_UNCHANGED)
    if img is None:
        raise SliderError(f"{name}图片无法解码", EXIT_UNUSABLE)
    return data, img


def locate(cv, np, ocr, payload: dict) -> dict:
    target_raw = payload.get("target", "")
    bg_raw = payload.get("background", "")
    if not isinstance(target_raw, str) or not isinstance(bg_raw, str) or not target_raw or not bg_raw:
        raise SliderError("需要 target 和 background 两张图片", EXIT_USAGE)
    target_bytes, target_img = decode_png(cv, np, target_raw, "滑块")
    bg_bytes, bg_img = decode_png(cv, np, bg_raw, "背景")
    target_w = int(target_img.shape[1])
    bg_w = int(bg_img.shape[1])
    has_alpha = target_img.ndim == 3 and target_img.shape[2] == 4 and int(target_img[:, :, 3].min()) < 250
    # 透明背景的滑块图用边缘匹配；不透明的用简单模板匹配
    simple = not has_alpha
    result = ocr.slide_match(target_bytes, bg_bytes, simple_target=simple)
    center_x = result.get("target_x")
    if center_x is None:
        target = result.get("target") or []
        center_x = target[0] if target else None
    if center_x is None:
        raise SliderError("没有找到滑块缺口")
    gap_left = max(0, int(round(float(center_x) - target_w / 2)))
    return {
        "gap_left": gap_left,
        "bg_width": bg_w,
        "target_width": target_w,
        "confidence": round(float(result.get("confidence", 0.0)), 4),
        "simple_target": simple,
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="ocr-slider.py", description="识别滑块验证码缺口位置")
    parser.add_argument("--stdin", action="store_true", help="从标准输入读 JSON")
    parser.add_argument("--json", action="store_true", help="输出 JSON（默认只输出拖动像素）")
    parser.add_argument("--check", action="store_true", help="只检查依赖")
    args = parser.parse_args(argv)
    if not args.check and not args.stdin:
        return fail("只支持 --stdin 或 --check", EXIT_USAGE)

    started = time.time()
    try:
        if args.check:
            load_engine()
            print("[OK] 滑块验证码识别依赖就绪")
            return EXIT_OK
        raw = sys.stdin.buffer.read()
        if not raw.strip():
            raise SliderError("标准输入为空", EXIT_USAGE)
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            raise SliderError("标准输入不是 JSON 对象", EXIT_USAGE)
        cv, np, ocr = load_engine()
        result = locate(cv, np, ocr, payload)
    except SliderError as e:
        return fail(str(e), e.code)
    except Exception as e:  # ddddocr / OpenCV 对坏图抛的异常类型不固定
        return fail(f"识别失败（{type(e).__name__}）", EXIT_UNUSABLE)

    result["ms"] = int((time.time() - started) * 1000)
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(result["gap_left"])
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
