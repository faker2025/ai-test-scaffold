#!/usr/bin/env python3
"""识别注册页的图形算术验证码（「请输入图案的值」），输出算式和答案。

  python scripts/ocr-register-captcha.py <图片文件>
  … | python scripts/ocr-register-captcha.py --stdin --json
  python scripts/ocr-register-captcha.py --check

输入可以是验证码画布本身，也可以是包含弹层的整页截图：脚本会先找最大的浅色画布区域。
识别思路：用笔画粗细把粗线符号和细线/圆环噪声分开，按颜色抠出每个符号，
数字交给 ddddocr，运算符按几何形状判断，最后安全求值。

退出码：0 成功；2 用法错误；3 缺少依赖；4 识别不可用（结构不符合算式）。
识别结果只在内存中返回给调用方，不落盘、不打印答案。
"""

from __future__ import annotations

import argparse
import ast
import json
import re
import sys
import time
from pathlib import Path

EXIT_OK, EXIT_USAGE, EXIT_NO_ENGINE, EXIT_UNUSABLE = 0, 2, 3, 4
OCR_DIGIT_CONFUSION = {
    "o": "0", "O": "0", "D": "0", "Q": "0",
    "l": "1", "I": "1", "i": "1", "|": "1",
    "Z": "2", "z": "2",
    "S": "5", "s": "5",
    "G": "6", "b": "6",
    "T": "7",
    "B": "8",
    "g": "9", "q": "9",
}
OCR_OPERATOR_EXACT = {
    "×": "*", "*": "*",
    "+": "+", "＋": "+",
    "-": "-", "－": "-", "—": "-", "─": "-",
    "÷": "/", "/": "/",
}
OCR_OPERATOR_LETTER = {"x": "*", "X": "*"}


class CaptchaError(Exception):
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
        raise CaptchaError(
            "缺少依赖：运行 pip install -r scripts/requirements-ocr.txt "
            "（需要 ddddocr、opencv-python、numpy）",
            EXIT_NO_ENGINE,
        ) from e
    # beta 模型对轮廓字体更稳；默认模型只在 beta 认不出数字时按需加载
    return [ddddocr.DdddOcr(show_ad=False, beta=True)]


_FALLBACK_ENGINE = None


def fallback_engine():
    global _FALLBACK_ENGINE
    if _FALLBACK_ENGINE is None:
        import ddddocr  # noqa: PLC0415
        _FALLBACK_ENGINE = ddddocr.DdddOcr(show_ad=False)
    return _FALLBACK_ENGINE


def read_image_bytes(args: argparse.Namespace) -> bytes:
    if args.stdin:
        data = sys.stdin.buffer.read()
        if not data:
            raise CaptchaError("标准输入为空", EXIT_USAGE)
        return data
    path = Path(args.image).expanduser()
    if not path.is_file():
        raise CaptchaError(f"图片文件不存在：{path}", EXIT_USAGE)
    return path.read_bytes()


def decode_image(cv2, np, data: bytes):
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise CaptchaError("无法解码图片（支持 PNG / JPEG）", EXIT_UNUSABLE)
    return img


def find_canvas(cv2, np, img):
    """从整页截图里找到验证码白色画布；已经是画布时直接返回原图。"""
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    white = (gray > 200).astype(np.uint8)
    kx = max(3, int(w * 0.015)) | 1
    ky = max(3, int(h * 0.015)) | 1
    closed = cv2.morphologyEx(white, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (kx, ky)))
    n, _labels, stats, _ = cv2.connectedComponentsWithStats(closed, 4)
    best = None
    for i in range(1, n):
        x, y, cw, ch, area = stats[i]
        if cw < w * 0.25 or ch < h * 0.15:
            continue
        aspect = cw / max(1, ch)
        if not (1.0 <= aspect <= 3.5):
            continue
        if best is None or area > best[0]:
            best = (area, int(x), int(y), int(cw), int(ch))
    if best is None:
        return img
    _, x, y, cw, ch = best
    if cw >= w * 0.98 and ch >= h * 0.98:
        return img
    return img[y : y + ch, x : x + cw]


def safe_eval(expr: str) -> float:
    """只允许数字和四则运算的 AST 求值，不用 eval。"""
    node = ast.parse(expr, mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)):
            return n.value
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.UAdd, ast.USub)):
            v = ev(n.operand)
            return v if isinstance(n.op, ast.UAdd) else -v
        if isinstance(n, ast.BinOp) and isinstance(n.op, (ast.Add, ast.Sub, ast.Mult, ast.Div)):
            a, b = ev(n.left), ev(n.right)
            if isinstance(n.op, ast.Add):
                return a + b
            if isinstance(n.op, ast.Sub):
                return a - b
            if isinstance(n.op, ast.Mult):
                return a * b
            if b == 0:
                raise CaptchaError("算式除数为 0")
            return a / b
        raise CaptchaError("算式包含不支持的符号")

    return ev(node)


def classify_operator(np, mask, canvas_h: int) -> str:
    """按符号形状判断运算符（数字交给 OCR，不进这里）。"""
    mask = (mask > 0).astype(np.uint8) * 255
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        raise CaptchaError("运算符区域为空")
    crop = mask[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    h, w = crop.shape
    aspect = w / h
    if aspect >= 1.8 and h <= max(8, canvas_h * 0.08):
        return "-"
    rows = crop.sum(axis=1) / 255
    cols = crop.sum(axis=0) / 255
    cy, cx = h // 2, w // 2
    center = crop[max(0, cy - 2) : cy + 3, max(0, cx - 2) : cx + 3].mean() > 127
    if aspect < 0.65 and rows.max() > w * 0.6 and center:
        return "/"
    if aspect >= 0.65 and aspect <= 1.6 and center and rows.max() > w * 0.6 and cols.max() > h * 0.6:
        return "+"
    if aspect >= 0.65 and aspect <= 1.6 and center:
        return "*"
    raise CaptchaError("无法识别运算符")


def recognize(cv2, np, engines, data: bytes, min_conf: float) -> dict:
    img = decode_image(cv2, np, data)
    canvas = find_canvas(cv2, np, img)
    h, w = canvas.shape[:2]
    if h < 60 or w < 100:
        raise CaptchaError("验证码图片太小")
    # 小图放大到约 1086 宽，保证笔画粗细阈值和 OCR 都稳定
    if w < 800:
        scale = 1086 / w
        canvas = cv2.resize(canvas, (1086, int(round(h * scale))), interpolation=cv2.INTER_CUBIC)
        h, w = canvas.shape[:2]

    hsv = cv2.cvtColor(canvas, cv2.COLOR_BGR2HSV)
    fg = (np.min(canvas, axis=2) < 235).astype(np.uint8)
    dist = cv2.distanceTransform(fg, cv2.DIST_L2, 5)
    core = (dist >= h * 0.014).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(core, 8)

    comps = []
    min_area = max(6, w * h * 0.00012)
    for i in range(1, n):
        x, y, cw, ch, area = stats[i]
        if area < min_area:
            continue
        hs = hsv[labels == i]
        hue = int(np.median(hs[:, 0]))
        hd = np.minimum(np.abs(hs[:, 0].astype(int) - hue), 180 - np.abs(hs[:, 0].astype(int) - hue))
        if float((hd <= 20).mean()) < 0.65:
            continue  # 多色噪声线交叉形成的伪符号
        comps.append({"x": int(x), "y": int(y), "w": int(cw), "h": int(ch), "a": int(area), "hue": hue, "ids": [int(i)]})
    if len(comps) < 3:
        raise CaptchaError("没有检出足够的符号")

    # 同一个字形可能被拆成几段粗笔画（如 9 的上下圈、5 的横竖）；同色且相邻就合并成一个符号
    changed = True
    while changed:
        changed = False
        for a in range(len(comps)):
            A = comps[a]
            if A is None:
                continue
            for b in range(a + 1, len(comps)):
                B = comps[b]
                if B is None:
                    continue
                hd = abs(A["hue"] - B["hue"])
                if min(hd, 180 - hd) > 20:
                    continue
                xgap = max(A["x"], B["x"]) - min(A["x"] + A["w"], B["x"] + B["w"])
                ygap = max(A["y"], B["y"]) - min(A["y"] + A["h"], B["y"] + B["h"])
                if xgap <= w * 0.015 and ygap <= h * 0.015:
                    x0, y0 = min(A["x"], B["x"]), min(A["y"], B["y"])
                    x1, y1 = max(A["x"] + A["w"], B["x"] + B["w"]), max(A["y"] + A["h"], B["y"] + B["h"])
                    comps[a] = {
                        "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "a": A["a"] + B["a"],
                        "hue": A["hue"], "ids": A["ids"] + B["ids"],
                    }
                    comps[b] = None
                    changed = True
    comps = [c for c in comps if c is not None]
    if len(comps) < 3:
        raise CaptchaError("没有检出足够的符号")

    primary = max(comps, key=lambda c: c["a"])
    center_y = primary["y"] + primary["h"] / 2
    comps = [c for c in comps if abs((c["y"] + c["h"] / 2) - center_y) <= h * 0.065]
    comps.sort(key=lambda c: c["x"])
    if len(comps) < 3:
        raise CaptchaError("没有检出同一行的算式符号")
    # 同一个 x 位置只保留一个符号：和更大符号贴在一起的小块通常是同色/异色噪声交叉
    filtered = []
    for comp in comps:
        if filtered and comp["x"] - (filtered[-1]["x"] + filtered[-1]["w"]) <= w * 0.02:
            if comp["a"] > filtered[-1]["a"]:
                filtered[-1] = comp
            continue
        filtered.append(comp)
    comps = filtered
    if len(comps) < 3:
        raise CaptchaError("没有检出足够的算式符号")
    max_area = max(c["a"] for c in comps)
    comps = [
        c for c in comps
        if c["a"] >= max_area * 0.08
        and (c["h"] >= h * 0.045 or (c["w"] / max(1, c["h"]) >= 1.8 and c["h"] >= h * 0.012))
    ]
    if len(comps) < 3:
        raise CaptchaError("没有检出足够的算式符号")

    padded = max(8, int(h * 0.06))
    symbols = []
    for comp in comps:
        x, y, cw, ch, hue, ids = comp["x"], comp["y"], comp["w"], comp["h"], comp["hue"], comp["ids"]
        x0, y0 = max(0, x - padded), max(0, y - padded)
        x1, y1 = min(w, x + cw + padded), min(h, y + ch + padded)
        crop_hsv = hsv[y0:y1, x0:x1]
        dh = np.abs(crop_hsv[:, :, 0].astype(int) - hue)
        dh = np.minimum(dh, 180 - dh)
        color = ((dh < 20) & (crop_hsv[:, :, 1] > 45) & (crop_hsv[:, :, 2] < 250)).astype(np.uint8)
        # 只保留与当前粗笔画连通的颜色区域，去掉同色但不相连的噪声
        nn, ll, _ss, _ = cv2.connectedComponentsWithStats(color, 8)
        core_crop = np.isin(labels[y0:y1, x0:x1], ids)
        keep = set(np.unique(ll[core_crop])) - {0}
        if not keep:
            continue
        glyph = np.isin(ll, list(keep)).astype(np.uint8)
        binary = np.full(glyph.shape, 255, np.uint8)
        binary[glyph > 0] = 0
        up = cv2.resize(binary, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)
        ok, enc = cv2.imencode(".png", up)
        if not ok:
            raise CaptchaError("验证码符号编码失败")
        png_bytes = enc.tobytes()
        text = ""
        ocr_conf = 0.0
        digit = None
        hint_text = ""
        exact_hint = ""
        letter_hint = ""
        for engine in engines:
            result = engine.classification(png_bytes, probability=True)
            if isinstance(result, dict):
                t = str(result.get("text", "")).strip()
                c = float(result.get("confidence", 0.0))
            else:
                t = str(result).strip() if result is not None else ""
                c = 1.0
            d = t if re.fullmatch(r"\d+", t) else OCR_DIGIT_CONFUSION.get(t)
            if not hint_text and t:
                hint_text, text, ocr_conf = t, t, c
            if t in OCR_OPERATOR_EXACT:
                exact_hint = OCR_OPERATOR_EXACT[t]
            if t in OCR_OPERATOR_LETTER:
                letter_hint = OCR_OPERATOR_LETTER[t]
            if d:
                text, ocr_conf, digit = t, c, d
                break
        if digit is None and len(engines) == 1:
            fallback = fallback_engine()
            engines.append(fallback)
            result = fallback.classification(png_bytes, probability=True)
            if isinstance(result, dict):
                t = str(result.get("text", "")).strip()
                c = float(result.get("confidence", 0.0))
            else:
                t = str(result).strip() if result is not None else ""
                c = 1.0
            d = t if re.fullmatch(r"\d+", t) else OCR_DIGIT_CONFUSION.get(t)
            if not hint_text and t:
                hint_text, text, ocr_conf = t, t, c
            if t in OCR_OPERATOR_EXACT:
                exact_hint = OCR_OPERATOR_EXACT[t]
            if t in OCR_OPERATOR_LETTER:
                letter_hint = OCR_OPERATOR_LETTER[t]
            if d:
                text, ocr_conf, digit = t, c, d
        # 运算符只取符号自身最粗的笔画：同色噪声线更细，会在距离变换阈值处消失
        d_glyph = cv2.distanceTransform(glyph, cv2.DIST_L2, 5)
        shape = (d_glyph >= max(2.0, 0.6 * float(d_glyph.max()))).astype(np.uint8)
        symbols.append(
            {
                "text": text,
                "hint": hint_text or text,
                "exact_hint": exact_hint,
                "letter_hint": letter_hint,
                "digit": digit,
                "conf": ocr_conf,
                "bbox": (x, y, cw, ch),
                "shape": shape,
                "hue": hue,
            }
        )
    if len(symbols) < 3:
        raise CaptchaError("符号提取失败")

    # 最后一个符号通常是问号，倒数第二个是等号；保留前面的算式部分
    tokens: list[tuple[str, str | None, int]] = []
    digit_conf = []
    for idx, sym in enumerate(symbols[:-2], 1):
        if sym["digit"]:
            tokens.append(("digit", sym["digit"], idx))
            digit_conf.append(float(sym.get("conf", 0.8)))
            continue
        op = sym["exact_hint"] or None
        try:
            geo = classify_operator(np, sym["shape"], h)
            if not op:
                op = geo
        except CaptchaError as e:
            pass
        if not op:
            op = sym["letter_hint"] or None
        tokens.append(("op", op, idx) if op else ("unknown", None, idx))

    # 两侧的未知符号多为噪声；去掉后仍须是「数字 运算符 数字…」的合法结构
    while tokens and tokens[0][0] == "unknown":
        tokens.pop(0)
    while tokens and tokens[-1][0] == "unknown":
        tokens.pop()
    unknown = next((t for t in tokens if t[0] == "unknown"), None)
    if unknown:
        raise CaptchaError(f"无法识别运算符（算式第 {unknown[2]} 个符号，共检出 {len(symbols)} 个符号）")
    if not tokens or tokens[0][0] != "digit" or tokens[-1][0] != "digit":
        raise CaptchaError("算式结构不是「数字 运算符 数字」")
    if any(tokens[i][0] == "op" and tokens[i + 1][0] == "op" for i in range(len(tokens) - 1)):
        raise CaptchaError("算式里有连续两个运算符")
    if len(tokens) < 3 or not any(t[0] == "op" for t in tokens) or sum(t[0] == "digit" for t in tokens) < 2:
        raise CaptchaError("算式不完整，至少需要两个数字和一个运算符")
    expr_tokens = [str(t[1]) for t in tokens]
    if not expr_tokens or not any(t.isdigit() for t in expr_tokens):
        raise CaptchaError("算式里没有识别出数字")
    expr = "".join("×" if t == "*" else "÷" if t == "/" else t for t in expr_tokens)
    eval_expr = expr.replace("×", "*").replace("÷", "/")
    value = safe_eval(eval_expr)
    if isinstance(value, float) and abs(value - round(value)) < 1e-9:
        value = int(round(value))
    elif isinstance(value, float):
        value = round(value, 4)
    confidence = min(digit_conf) if digit_conf else 0.0
    if confidence < min_conf:
        raise CaptchaError(f"识别置信度 {confidence:.3f} 低于 {min_conf}")
    return {"text": expr, "answer": str(value), "confidence": round(confidence, 4), "engine": "pattern-captcha"}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="ocr-register-captcha.py", description="识别注册图形算术验证码")
    parser.add_argument("image", nargs="?", help="图片文件路径（--stdin 时省略）")
    parser.add_argument("--stdin", action="store_true", help="从标准输入读图片字节")
    parser.add_argument("--json", action="store_true", help="输出 JSON（默认只输出答案）")
    parser.add_argument("--min-conf", type=float, default=0.5, help="最低置信度，默认 0.5")
    parser.add_argument("--check", action="store_true", help="只检查依赖")
    args = parser.parse_args(argv)
    if not args.check and not args.stdin and not args.image:
        parser.print_usage(sys.stderr)
        return fail("需要图片路径或 --stdin", EXIT_USAGE)

    started = time.time()
    try:
        if args.check:
            load_engine()
            print("[OK] 注册图形验证码识别依赖就绪")
            return EXIT_OK
        # 先读完截图再加载模型：父进程写管道时不会因模型初始化慢而阻塞或 EPIPE
        data = read_image_bytes(args)
        ocr = load_engine()
        import cv2  # noqa: PLC0415
        import numpy as np  # noqa: PLC0415
        result = recognize(cv2, np, ocr, data, args.min_conf)
    except CaptchaError as e:
        return fail(str(e), e.code)
    except Exception as e:  # ddddocr / OpenCV 对坏图抛的异常类型不固定
        return fail(f"识别失败（{type(e).__name__}）", EXIT_UNUSABLE)

    result["ms"] = int((time.time() - started) * 1000)
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(result["text"])
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
