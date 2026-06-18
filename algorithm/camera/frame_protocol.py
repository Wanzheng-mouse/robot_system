"""
帧协议编解码（仅用于 Python Worker → Node 进程间通信）

链路分段协议：
  Python Worker → Node (内部, v1): [4B len][JPEG]
  Python Worker → Node (内部, v2): [4B len][1B tag][JPEG payload]
  Node → Browser (WS):              纯 JPEG ArrayBuffer（绝不暴露 4B 长度头）

硬性规则：
  - Python 的 stdout **只能** 通过 write_frame() 写帧协议字节流
  - 所有日志必须走 log() → stderr
  - 禁止 print() / sys.stdout.buffer.write() 直接写（避免污染帧流）
"""
import struct
import sys
from typing import Optional

# 4 字节小端无符号整数（帧长度）
LEN_FMT = struct.Struct("<I")

# 1 字节 streamType tag（v2 协议才有）
TAG_V2 = struct.Struct("<B")

# 5MB 硬上限（防止异常 4B 长度头导致 buffer 异常增长）
MAX_FRAME_BYTES = 5 * 1024 * 1024

# 已知 streamType tag 列表（v2 协议）
TAG_COLOR = 0x01
TAG_DEPTH_COLORMAP = 0x02
TAG_ALIGNED_DEPTH_COLORMAP = 0x03
TAG_COLOR_DEPTH = 0x04
TAG_PROCESSED = 0x05
# 0x10+ 是 raw 流（z16/pointcloud/raw_ir），不在本阶段实现


def write_frame(payload: bytes, stream_type: Optional[int] = None) -> None:
    """
    统一写帧入口：所有 Python → Node 帧输出都走这里

    - payload: 单个 JPEG 字节流
    - stream_type: None (v1 协议) 或 0x01-0x05 (v2 协议)
    - 禁止在其它位置直接用 sys.stdout.buffer.write 写帧
    """
    if not isinstance(payload, (bytes, bytearray, memoryview)):
        raise TypeError(f"payload must be bytes-like, got {type(payload)}")
    if len(payload) > MAX_FRAME_BYTES:
        raise ValueError(
            f"frame too large: {len(payload)} > MAX_FRAME_BYTES ({MAX_FRAME_BYTES})"
        )

    if stream_type is None:
        # v1 协议：[4B len][JPEG]
        sys.stdout.buffer.write(LEN_FMT.pack(len(payload)))
    else:
        # v2 协议：[4B len][1B tag][JPEG payload]
        # 长度字段包含 tag 字节本身
        sys.stdout.buffer.write(LEN_FMT.pack(len(payload) + 1))
        sys.stdout.buffer.write(TAG_V2.pack(stream_type & 0xFF))

    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def log(msg: str) -> None:
    """
    所有日志必须走 stderr，**绝对不要 print()**

    原因：stdout 必须保持纯净，只输出帧协议；否则 Node 端 frameParser
    会把日志文本当成帧头解析，导致整个流错乱。
    """
    sys.stderr.write(f"[camera-worker] {msg}\n")
    sys.stderr.flush()


def log_error(msg: str, exc: Optional[BaseException] = None) -> None:
    """错误日志：与 log() 同样走 stderr"""
    if exc is not None:
        import traceback
        sys.stderr.write(f"[camera-worker] ERROR: {msg}\n{traceback.format_exc()}\n")
    else:
        sys.stderr.write(f"[camera-worker] ERROR: {msg}\n")
    sys.stderr.flush()
