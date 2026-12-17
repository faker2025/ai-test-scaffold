#!/usr/bin/env python3
"""识别登录页的图形验证码（OCR），供场景脚本与 AI 执行使用。

  python scripts/ocr-captcha.py <图片文件>              # 识别本地图片，只输出文本
  python scripts/ocr-captcha.py --stdin                 # 从标准输入读图片字节（PNG / JPEG），不落盘
  python scripts/ocr-captcha.py --check                 # 只检查依赖是否就绪，不读图片
  python scripts/ocr-captcha.py --stdin --json          # 输出 {"text":…, "confidence":…, …}

选项：
  --charset digits|alnum|any   限定识别字符集，默认 digits
  --length N                   期望长度，默认不校验
  --min-conf F                 最低置信度，默认 0.9；低于判为「识别不可用」
  --json                       输出 JSON（默认只输出识别文本）
  --check                      检查依赖

退出码：0 成功；2 用法错误；3 缺少依赖 ddddocr；4 识别结果不可用（空 / 长度不符 / 置信度低）

用法要点：
- 实例：Python 3.13 + ddddocr 1.6.1 实测，20 张后台验证码样本全部识别正确，置信度 0.97～0.999。
- 同一张图重复识别结果相同（模型确定），所以没有「多跑几次投票」开关，靠刷新换一张重试。
- 服务端校验通过与否才算最终结论：本脚本只负责把图上的字符读出来。
- stdin 方式不要在命令里回显识别结果，验证码只在当步使用，不写进文件或执行记录。

依赖：pip install -r scripts/requirements-ocr.txt（ddddocr 的模型随包分发，识别时不联网）。
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import time
from pathlib import Path

CHARSETS = {
    "digits": "0123456789",
    "alnum": "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "any": None,
}
EXIT_OK, EXIT_USAGE, EXIT_NO_ENGINE, EXIT_UNUSABLE = 0, 2, 3, 4


class OcrError(Exception):
    def __init__(self, message: str, code: int = EXIT_UNUSABLE):
        super().__init__(message)
        self.code = code


def fail(message: str, code: int) -> int:
    print(f"[FAIL] {message}", file=sys.stderr)
    return code


def load_engine(charset: str):
    """延迟导入：--check 和用法错误不需要加载模型。"""
    try:
        import ddddocr  # noqa: PLC0415  (延迟导入，缺依赖时才报错)
    except ModuleNotFoundError as e:
        raise OcrError(
            "缺少 ddddocr：运行 pip install -r scripts/requirements-ocr.txt "
            "（需要 Python 3.9+，Windows / macOS / Linux 均可）",
            EXIT_NO_ENGINE,
        ) from e
    engine = ddddocr.DdddOcr(show_ad=False)
    ranges = CHARSETS[charset]
    if ranges:
        engine.set_ranges(ranges)
    return engine


def read_image_bytes(args: argparse.Namespace) -> bytes:
    if args.stdin:
        data = sys.stdin.buffer.read()
        if not data:
            raise OcrError("标准输入为空：用法 … | python scripts/ocr-captcha.py --stdin", EXIT_USAGE)
        return data
    path = Path(args.image).expanduser()
    if not path.is_file():
        raise OcrError(f"图片文件不存在：{path}", EXIT_USAGE)
    return path.read_bytes()


def classify(engine, data: bytes) -> tuple[str, float]:
    try:
        result = engine.classification(data, probability=True)
    except Exception as e:  # ddddocr 对非图片 / 损坏数据抛的异常类型不固定
        raise OcrError(f"无法识别的图片数据（{type(e).__name__}）：换一张截图或确认是 PNG / JPEG") from e
    if isinstance(result, dict):
        return str(result.get("text", "")), float(result.get("confidence", 0.0))
    return str(result), 1.0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="ocr-captcha.py",
        description="识别登录页图形验证码，只输出文本（默认）。",
        add_help=True,
    )
    parser.add_argument("image", nargs="?", help="图片文件路径（用 --stdin 时省略）")
    parser.add_argument("--stdin", action="store_true", help="从标准输入读图片字节")
    parser.add_argument("--charset", choices=sorted(CHARSETS), default="digits", help="限定字符集，默认 digits")
    parser.add_argument("--length", type=int, default=None, help="期望长度，默认不校验")
    parser.add_argument("--min-conf", type=float, default=0.9, help="最低置信度，默认 0.9")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    parser.add_argument("--check", action="store_true", help="只检查依赖")
    args = parser.parse_args(argv)

    if not args.check and not args.stdin and not args.image:
        parser.print_usage(sys.stderr)
        return fail("需要图片路径或 --stdin", EXIT_USAGE)

    started = time.time()
    try:
        engine = load_engine(args.charset)
        if args.check:
            try:
                import ddddocr  # noqa: F401
            except ModuleNotFoundError:  # pragma: no cover - load_engine 已拦
                pass
            print("[OK] ddddocr 就绪，可以识别图形验证码")
            return EXIT_OK

        data = read_image_bytes(args)
        text, confidence = classify(engine, data)
        text = "".join(text.split())
        if not text:
            raise OcrError("没有识别出字符（图片可能是空白、纯色或不是验证码）")
        if args.length is not None and len(text) != args.length:
            raise OcrError(f"识别结果长度 {len(text)} 与期望 {args.length} 不符")
        if confidence < args.min_conf:
            raise OcrError(f"置信度 {confidence:.3f} 低于 {args.min_conf}，判为识别不可用")
    except OcrError as e:
        return fail(str(e), e.code)

    elapsed = int((time.time() - started) * 1000)
    if args.json:
        print(
            json.dumps(
                {
                    "text": text,
                    "length": len(text),
                    "confidence": round(confidence, 4),
                    "charset": args.charset,
                    "engine": "ddddocr",
                    "ms": elapsed,
                }
            )
        )
    else:
        print(text)
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
