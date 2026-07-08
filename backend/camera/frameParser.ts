/**
 * 流式帧解析器（仅用于 Python Worker → Node 进程间通信）
 *
 * 链路分段：
 *   Python → Node (内部 v1): [4B len][JPEG]
 *   Python → Node (内部 v2): [4B len][1B tag][JPEG payload]
 *   Node → Browser (WS):      纯 JPEG ArrayBuffer（绝不暴露 4B 长度头）
 *
 * 防护策略：
 *   1. MAX_FRAME_BYTES = 5MB：防止异常 4B 长度头导致 buffer 异常增长
 *   2. JPEG 魔数校验：payload 前 2 字节必须 FF D8
 *   3. 连续 32 次错误：彻底重置 buf
 *   4. frameSize <= 0：视为错误，丢同步
 */

import { Buffer } from 'buffer';

/** 帧最大字节数（5MB）— 与 Python 端 frame_protocol.MAX_FRAME_BYTES 对齐 */
export const FRAME_MAX_BYTES = 5 * 1024 * 1024;

/** JPEG 文件魔数（SOI 标记） */
const JPEG_SOI_BYTE_0 = 0xFF;
const JPEG_SOI_BYTE_1 = 0xD8;

/** 已知 streamType tag（与 Python 端 frame_protocol 对齐） */
export type StreamTypeTag =
  | 0x00  // default (v1 兼容)
  | 0x01  // color
  | 0x02  // depth_colormap
  | 0x03  // aligned_depth_colormap
  | 0x04  // color_depth
  | 0x05  // processed
  // 0x10+ 是 raw 流（z16/pointcloud/raw_ir），不在本阶段支持
  ;

/** 错误连续上限：达到后彻底重置 buf（避免错误状态蔓延） */
const MAX_CONSECUTIVE_ERRORS = 32;

export interface ParsedFrame {
  streamType: StreamTypeTag;
  payload: Buffer;
}

export class FrameParser {
  private buf: Buffer = Buffer.alloc(0);
  private errorCount = 0;
  private expectTag: boolean;

  /**
   * @param expectTag false = v1 协议（[4B len][JPEG]）；true = v2 协议（[4B len][1B tag][JPEG]）
   */
  constructor(expectTag: boolean = false) {
    this.expectTag = expectTag;
  }

  /**
   * 推入一段数据，解析出所有完整帧
   * 返回的帧已剥掉内部协议头（4B 长度 / 1B tag），payload 即裸 JPEG
   */
  push(chunk: Buffer): ParsedFrame[] {
    // 累积到内部 buf（避免每次都 concat 小块）
    if (this.buf.length === 0) {
      this.buf = chunk;
    } else {
      this.buf = Buffer.concat([this.buf, chunk]);
    }

    const frames: ParsedFrame[] = [];
    let offset = 0;

    while (offset + 4 <= this.buf.length) {
      const len = this.buf.readUInt32LE(offset);

      // 硬限制：frameSize 异常 → 丢同步，避免 buffer 异常增长
      if (len <= 0 || len > FRAME_MAX_BYTES) {
        offset += 1;
        this.errorCount += 1;
        if (this.errorCount > MAX_CONSECUTIVE_ERRORS) {
          // 彻底重置（避免错误状态蔓延）
          this.buf = Buffer.alloc(0);
          this.errorCount = 0;
          return frames;
        }
        continue;
      }

      // v2 协议多 1B tag
      const headerSize = this.expectTag ? 5 : 4;
      if (offset + headerSize + len > this.buf.length) {
        // 数据未到齐，等下一批
        break;
      }

      // 解析 1B tag（v2）或默认 0x00（v1）
      const tagOffset = offset + 4;
      const tag: StreamTypeTag = this.expectTag
        ? (this.buf.readUInt8(tagOffset) as StreamTypeTag)
        : 0x00;

      // 提取 payload
      const payloadStart = offset + headerSize;
      const payload = Buffer.from(
        this.buf.subarray(payloadStart, payloadStart + len)
      );

      // JPEG 魔数校验：payload 前 2 字节必须 FF D8
      if (payload.length < 2 ||
          payload[0] !== JPEG_SOI_BYTE_0 ||
          payload[1] !== JPEG_SOI_BYTE_1) {
        console.warn(
          `[frameParser] invalid JPEG magic: ${payload[0]?.toString(16) ?? 'N/A'} ${payload[1]?.toString(16) ?? 'N/A'} (expect ff d8)`
        );
        offset += 1;
        this.errorCount += 1;
        if (this.errorCount > MAX_CONSECUTIVE_ERRORS) {
          this.buf = Buffer.alloc(0);
          this.errorCount = 0;
          return frames;
        }
        continue;
      }

      frames.push({ streamType: tag, payload });
      offset += headerSize + len;
      this.errorCount = 0;
    }

    // 保留未消费的数据
    if (offset > 0) {
      this.buf = this.buf.subarray(offset);
    }

    return frames;
  }

  /** 重置解析器状态 */
  reset(): void {
    this.buf = Buffer.alloc(0);
    this.errorCount = 0;
  }
}
