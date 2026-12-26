#!/usr/bin/env python3
"""识别注册页的图形算术验证码「请输入图案的值」，输出算式和答案。

  python scripts/ocr-register-captcha.py <图片文件>
  … | python scripts/ocr-register-captcha.py --stdin --json
  python scripts/ocr-register-captcha.py --check

输入可以是验证码画布本身，也可以是包含弹层的整页截图。
识别思路按 read_symbols.py：先找最大浅色题面，按五个字符等分；每格取主色描边。
数字格只交给 ddddocr。等号看上下两段横条，问号看上宽下窄的轮廓；
运算符去细线后按宽高比和四角分布判断。最后只计算「一位数字 运算符 一位数字 = ?」。

退出码：0 成功；2 用法错误；3 缺少依赖；4 识别不可用。
识别结果只在内存中返回给调用方，不落盘、不打印答案。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

EXIT_OK, EXIT_USAGE, EXIT_NO_ENGINE, EXIT_UNUSABLE = 0, 2, 3, 4
ALLOWED = ("0123456789", "+-×÷", "0123456789", "=", "?")
NORMALIZE_OP = str.maketrans("xX*/−", "×××÷-")


class CaptchaError(Exception):
    def __init__(self, message: str, code: int = EXIT_UNUSABLE):
        super().__init__(message)
        self.code = code


def fail(message: str, code: int) -> int:
    print(f"[FAIL] {message}", file=sys.stderr)
    return code


def load_engine():
    try:
        import cv2 as cv  # noqa: PLC0415
        import ddddocr  # noqa: PLC0415
        import numpy as np  # noqa: F401, PLC0415
    except ModuleNotFoundError as e:
        raise CaptchaError(
            "缺少依赖：运行 pip install -r scripts/requirements-ocr.txt "
            "（需要 ddddocr、opencv-python、numpy）",
            EXIT_NO_ENGINE,
        ) from e
    return cv, ddddocr.DdddOcr(show_ad=False)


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


def split_cells(cv, np, image):
    """按最大浅色矩形定位题面，保留中间一行，按五个字符等分。"""
    white = cv.inRange(image, (220,) * 3, (255,) * 3)
    contours, _ = cv.findContours(white, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    if not contours:
        raise CaptchaError("没找到验证码白色画布")
    boxes = [b for b in map(cv.boundingRect, contours) if b[2] >= 150 and 1.2 <= b[2] / max(1, b[3]) <= 1.9]
    if not boxes:
        raise CaptchaError("验证码题面比例或尺寸不合适")
    x, y, w, h = max(boxes, key=lambda b: b[2] * b[3])
    height = round(1000 * h / w)
    panel = cv.resize(image[y : y + h, x : x + w], (1000, height), interpolation=cv.INTER_AREA)
    mid = height // 2
    return [slot[:, 46:-46] for slot in np.hsplit(panel[mid - 62 : mid + 62], 5)]


def outline_mask(np, cell):
    """在每格中独立统计深色像素的主色，容许抗锯齿和压缩造成的色差。"""
    pixels = cell[cell.min(axis=2) < 180]
    if len(pixels) < 50:
        return np.zeros(cell.shape[:2], np.uint8)
    bins = (pixels.astype(np.int32) + 8) // 16
    ids = bins @ np.array([289, 17, 1], dtype=np.int32)
    dominant = np.array(np.unravel_index(np.bincount(ids).argmax(), (17, 17, 17))) * 16
    distance = np.linalg.norm(cell.astype(np.int32) - dominant, axis=2)
    return (distance < 32).astype(np.uint8) * 255


def inside_mask(cv, np, outline):
    """保留描边内的浅色笔画，并排除更深层的轮廓，如数字中心的孔。"""
    contours, tree = cv.findContours(outline, cv.RETR_TREE, cv.CHAIN_APPROX_SIMPLE)
    inside = np.zeros_like(outline)
    if tree is not None:
        for i, parent in enumerate(tree[0, :, 3]):
            if parent >= 0:
                color = 255 if tree[0, parent, 3] == -1 else 0
                cv.drawContours(inside, contours, i, color, cv.FILLED)
    return inside


def operator(cv, np, mask):
    """在第二格去除细线，用宽高比与四角的笔画分布区分运算符。"""
    kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, (7, 7))
    thick = cv.morphologyEx(mask, cv.MORPH_OPEN, kernel)
    _, labels, stats, _ = cv.connectedComponentsWithStats(thick)
    keep = stats[:, cv.CC_STAT_AREA] >= 100
    keep[0] = False
    core = keep[labels].astype(np.uint8)
    if cv.countNonZero(core) == 0:
        return None
    x, y, w, h = cv.boundingRect(core)
    if w < 30 or h < 8:
        return None
    if w > 1.65 * h:
        return "-"
    if not (0.7 <= w / h <= 1.35 and h >= 40):
        return None

    # 乘号的笔画向四角伸展，加号的笔画在横轴和纵轴上。
    glyph = core[y : y + h, x : x + w]
    corners = [
        view[: h // 4, : w // 4].mean()
        for view in (glyph, glyph[::-1], glyph[:, ::-1], glyph[::-1, ::-1])
    ]
    if np.median(corners) > 0.2:
        return "×"
    if max(corners) < 0.12 and np.count_nonzero(keep) <= 2:
        return "+"
    return None


def punctuation(cv, inside):
    """按形状检查等号的两条横线、问号的上半部分和下方的点。"""
    stats = cv.connectedComponentsWithStats(inside)[2][1:]
    parts = sorted((p for p in stats if p[4] >= 10), key=lambda p: -p[4])
    if len(parts) < 2:
        return None
    x, y, w, h, area = parts[0]
    u, v, a, b, _ = parts[1]
    if (
        w > 3 * h
        and a > 3 * b
        and abs(x - u) < w * 0.25
        and abs(y - v) > max(h, b)
        and 0.7 < a / w < 1.4
    ):
        return "="
    if h > 1.1 * w and w > 20:
        for u, v, a, b, size in parts[1:]:
            if (
                y + h < v < y + 1.5 * h
                and x < u + a / 2 < x + w
                and 0.5 < a / b < 2
                and size < 0.2 * area
            ):
                return "?"
    return None


def ink_runs(inside, min_width=8):
    """按行统计内部笔画宽度，把连续有笔画的行收成一段。"""
    widths = (inside > 0).sum(axis=1)
    runs = []
    start = None
    for i, width in enumerate(widths):
        if width >= min_width and start is None:
            start = i
        elif width < min_width and start is not None:
            runs.append((start, i, int(widths[start:i].max())))
            start = None
    if start is not None:
        runs.append((start, len(widths), int(widths[start:].max())))
    return runs


def is_equals(inside):
    """等号是上下两段横条，中间空开。下横条被噪声切短时，仍按两段横条认。"""
    runs = ink_runs(inside)
    if len(runs) != 2:
        return False
    (top0, top1, top_w), (bot0, bot1, bot_w) = runs
    top_h, bot_h = top1 - top0, bot1 - bot0
    gap = bot0 - top1
    return (
        top_h <= 18
        and bot_h <= 18
        and top_w >= 18
        and bot_w >= 18
        and top_w > top_h
        and bot_w > bot_h
        and gap >= 3
        and 0.45 < bot_w / top_w < 1.8
    )


def is_question(np, inside):
    """问号上宽下窄：上面是弯钩，下面收成竖笔。点和弯钩粘在一起时也按这个轮廓认。"""
    rows = np.where(inside.max(axis=1) > 0)[0]
    cols = np.where(inside.max(axis=0) > 0)[0]
    if len(rows) < 20 or len(cols) < 8:
        return False
    y0, y1 = int(rows[0]), int(rows[-1]) + 1
    x0, x1 = int(cols[0]), int(cols[-1]) + 1
    height, width = y1 - y0, x1 - x0
    if height < 1.3 * width:
        return False
    widths = (inside[y0:y1, x0:x1] > 0).sum(axis=1)
    upper = int(widths[: max(1, height // 2)].max())
    lower = int(np.median(widths[int(height * 0.65) :]))
    return upper >= 16 and 0 < lower <= 0.6 * upper


def recognize(cv, np, image, ocr):
    masks = [outline_mask(np, cell) for cell in split_cells(cv, np, image)]
    interiors = [inside_mask(cv, np, mask) for mask in masks]
    result = []
    for i, (mask, inside) in enumerate(zip(masks, interiors)):
        char = None
        if i == 1:
            char = operator(cv, np, mask)
        elif i == 3:
            marked = punctuation(cv, inside)
            char = "=" if marked == "=" or is_equals(inside) else None
        elif i == 4:
            marked = punctuation(cv, inside)
            char = "?" if marked == "?" or is_question(np, inside) else None
        # 数字格不走问号判断。空心的 5 会被旧规则认成问号，而 ddddocr 能读出 5。
        # 运算符格形状判断不出时仍用 ddddocr 兜底（如被噪声线覆盖的 +）。
        if char is None and i in (0, 1, 2) and cv.countNonZero(mask) > 50:
            data = cv.imencode(".png", 255 - mask)[1].tobytes()
            char = unicodedata.normalize("NFKC", ocr.classification(data)).strip()
            char = char.translate(NORMALIZE_OP)
        # 无法辨认用下划线表示，避免与图片中的真实问号混淆。
        result.append(char if char and len(char) == 1 and char in ALLOWED[i] else "_")
    return "".join(result)


def calculate(text: str) -> int | float:
    """只计算完整的单步算式。除法整除返回整数，否则返回浮点数。"""
    expr = unicodedata.normalize("NFKC", text).strip().translate(NORMALIZE_OP)
    match = re.fullmatch(r"([0-9])([+×÷-])([0-9])=\?", expr)
    if not match:
        raise CaptchaError("算式不完整或格式不支持")
    left, op, right = match.groups()
    a, b = int(left), int(right)
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "×":
        return a * b
    if b == 0:
        raise CaptchaError("算式除数为 0")
    return a // b if a % b == 0 else a / b


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="ocr-register-captcha.py", description="识别注册图形算术验证码")
    parser.add_argument("image", nargs="?", help="图片文件路径（--stdin 时省略）")
    parser.add_argument("--stdin", action="store_true", help="从标准输入读图片字节")
    parser.add_argument("--json", action="store_true", help="输出 JSON（默认只输出答案）")
    parser.add_argument("--min-conf", type=float, default=0.5, help="兼容旧参数，当前识别完整即视为达标")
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
        cv, ocr = load_engine()
        import numpy as np  # noqa: PLC0415

        image = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR) if data else None
        if image is None:
            raise CaptchaError("无法解码图片（支持 PNG / JPEG）")
        text = recognize(cv, np, image, ocr)
        value = calculate(text)
        if isinstance(value, float) and abs(value - round(value)) < 1e-9:
            value = int(round(value))
        elif isinstance(value, float):
            value = round(value, 4)
        confidence = 1.0
        if confidence < args.min_conf:
            raise CaptchaError("识别置信度低于阈值")
    except CaptchaError as e:
        return fail(str(e), e.code)
    except Exception as e:  # ddddocr / OpenCV 对坏图抛的异常类型不固定
        return fail(f"识别失败（{type(e).__name__}）", EXIT_UNUSABLE)

    result = {"text": text, "answer": str(value), "confidence": confidence, "engine": "pattern-captcha", "ms": int((time.time() - started) * 1000)}
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(result["answer"])
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
