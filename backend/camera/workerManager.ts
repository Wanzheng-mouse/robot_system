/**
 * 单流 Worker 管理器
 *
 * 阶段 1：latestFrame 缓存 + 引用计数 + 退避重启 + IDLE_KILL 按类型分级
 * 阶段 2 之后：双目/深度相机会改用 stereoWorkerManager
 *
 * 关键特性：
 *   - latestFrame 缓存：acquire 时若帧未过期（maxAgeMs），立即重发避免黑屏
 *   - 退避重启：进程崩了 2/4/8/16/30s 指数退避
 *   - IDLE_KILL 按相机类型分级：webcam 8s / realsense 20s / orbbec 25s / hikrobot 30s
 *   - backpressure：客户端 bufferedAmount > 512KB 静默丢帧
 *   - forceShutdown：主动释放 worker，跳过 idleKillMs 延迟
 *   - intentionalShutdown：区分主动释放和异常崩溃，避免误触发 BACKOFF
 *   - Windows 进程树：taskkill /T /F
 */

import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import { WebSocket } from 'ws';
import { FrameParser } from './frameParser';
import { processRegistry } from '../services/processRegistry.js';

/** 相机流类型（阶段 1 单流版本；阶段 4 会扩展为多流） */
export type StreamType = 'color_jpeg';

/** 内部：每个流对应的客户端集合 + 最新帧 */
interface StreamSlot {
  latestFrame?: Buffer;
  latestTimestamp?: number;
  clients: Set<WebSocket>;
}

export interface WorkerSpec {
  workerKey: string;            // 如 "webcam:0" 或 "realsense:123456-color"
  cmd: string;                  // "python"
  args: string[];               // Python 启动参数
  streamTypes: StreamType[];    // 该 worker 能产出哪些流
  expectTag?: boolean;          // false = v1 协议；true = v2 协议
}

/** IDLE_KILL 按相机类型分级（环境变量可覆盖） */
const IDLE_KILL_BY_TYPE: Record<string, number> = {
  'webcam:': Number(process.env.CAMERA_IDLE_KILL_WEBCAM_MS ?? 8_000),
  'realsense:': Number(process.env.CAMERA_IDLE_KILL_REALSENSE_MS ?? 20_000),
  'orbbec:': Number(process.env.CAMERA_IDLE_KILL_ORBBEC_MS ?? 25_000),
  'hikrobot:': Number(process.env.CAMERA_IDLE_KILL_HIKROBOT_MS ?? 30_000),
};
const IDLE_KILL_DEFAULT = Number(process.env.CAMERA_IDLE_KILL_MS ?? 15_000);

/** backpressure 阈值：客户端缓冲超过此值则静默丢帧 */
const BACKPRESSURE_THRESHOLD = 512 * 1024;

/** latestFrame 过期时间：超过此时间的帧不再重发给新客户端（避免假实时） */
const LATEST_FRAME_MAX_AGE_MS = Number(process.env.CAMERA_LATEST_FRAME_MAX_AGE_MS ?? 1_000);

/** 退避重启上限 */
const BACKOFF_MAX_MS = 30_000;

export class CameraWorker extends EventEmitter {
  public spec: WorkerSpec;
  public proc?: ChildProcess;
  private parser: FrameParser;
  private streams: Map<StreamType, StreamSlot> = new Map();
  private retries = 0;
  private shuttingDown = false;
  private intentionalShutdown = false;
  private restartTimer?: NodeJS.Timeout;
  private idleTimer?: NodeJS.Timeout;

  constructor(spec: WorkerSpec) {
    super();
    this.spec = spec;
    this.parser = new FrameParser(spec.expectTag ?? false);
    for (const t of spec.streamTypes) {
      this.streams.set(t, { clients: new Set() });
    }
    console.log(
      `[worker ${spec.workerKey}] created, idleKillMs=${this.idleKillMs} (type=${this.workerType})`
    );
  }

  /** 私有：内部统计客户端数 */
  private totalClientCount(): number {
    let n = 0;
    for (const slot of this.streams.values()) {
      n += slot.clients.size;
    }
    return n;
  }

  /** 公开 getter：路由可读但不能改 */
  public getActiveClientCount(): number {
    return this.totalClientCount();
  }

  private get workerType(): string {
    for (const prefix of Object.keys(IDLE_KILL_BY_TYPE)) {
      if (this.spec.workerKey.startsWith(prefix)) return prefix.replace(':', '');
    }
    return 'default';
  }

  private get idleKillMs(): number {
    for (const [prefix, ms] of Object.entries(IDLE_KILL_BY_TYPE)) {
      if (this.spec.workerKey.startsWith(prefix)) return ms;
    }
    return IDLE_KILL_DEFAULT;
  }

  /** 公开 API：外部调用此方法释放 ws，不直接访问 streams */
  public releaseClient(ws: WebSocket, streamTypes: StreamType[]): void {
    for (const streamType of streamTypes) {
      const slot = this.streams.get(streamType);
      slot?.clients.delete(ws);
    }
    // 引用计数：所有 streamType 的 clients 加和为 0 → 启动 idleKillMs 延迟杀
    if (this.totalClientCount() === 0 && !this.idleTimer) {
      this.idleTimer = setTimeout(() => this.shutdown(), this.idleKillMs);
    }
  }

  /** 引用计数：+1 时确保进程；acquire 时立即补帧（断线重连首帧缓存） */
  public acquire(streamType: StreamType, ws: WebSocket): void {
    const slot = this.streams.get(streamType);
    if (!slot) throw new Error(`unknown streamType ${streamType}`);
    slot.clients.add(ws);
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    this.ensureRunning();

    // 断线重连首帧缓存 + maxAgeMs：仅当帧未过期才发送（避免假实时）
    if (
      slot.latestFrame &&
      slot.latestTimestamp &&
      Date.now() - slot.latestTimestamp < LATEST_FRAME_MAX_AGE_MS
    ) {
      this.safeSend(ws, slot.latestFrame);
    }
  }

  public ensureRunning(): void {
    if (!this.proc) {
      this.spawn();
    }
  }

  private spawn(): void {
    console.log(
      `[worker ${this.spec.workerKey}] spawning: ${this.spec.cmd} ${this.spec.args.join(' ')}`
    );
    const proc = processRegistry.spawn('camera', this.spec.cmd, this.spec.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    this.parser.reset();
    this.retries = 0;

    proc.stdout?.on('data', (chunk: Buffer) => this.onStdout(chunk));
    proc.stderr?.on('data', (s: Buffer) => this.onStderr(s));
    proc.on('close', (code) => this.onExit(code));
    proc.on('error', (err) => {
      console.error(`[worker ${this.spec.workerKey}] spawn error:`, err.message);
    });
  }

  private onStdout(chunk: Buffer): void {
    // 解析 4B 长度 + payload（v1）/ [4B len][1B tag][payload]（v2）
    // 剥离内部协议头，payload 即裸 JPEG
    const frames = this.parser.push(chunk);
    for (const { payload } of frames) {
      // 阶段 1 单流：所有帧都路由到 streams.get("color_jpeg")
      const slot = this.streams.get('color_jpeg');
      if (!slot) continue;
      slot.latestFrame = payload;
      slot.latestTimestamp = Date.now();
      for (const ws of slot.clients) {
        this.safeSend(ws, payload);
      }
    }
  }

  private onStderr(s: Buffer): void {
    // 持续消费 stderr，避免管道阻塞
    const text = s.toString('utf-8', 0, Math.min(s.length, 500));
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    for (const line of lines) {
      const isText = !/[^\x20-\x7E\t]/.test(line);
      if (!isText) continue;
      if (line.toUpperCase().includes('ERROR')) {
        console.error(`[worker ${this.spec.workerKey}]`, line);
      } else {
        console.log(`[worker ${this.spec.workerKey}]`, line);
      }
    }
  }

  /** 进程退出处理：区分"主动释放"和"异常崩溃"，且无客户端时不再重启 */
  private onExit(code: number | null): void {
    this.proc = undefined;
    this.parser.reset();
    // 主动释放场景：跳过 BACKOFF 重启
    if (this.intentionalShutdown) {
      this.intentionalShutdown = false;
      console.log(`[worker ${this.spec.workerKey}] intentional shutdown, no restart`);
      this.emit('exit', code);
      return;
    }
    // 异常退出但已无客户端 → 不重启
    if (this.totalClientCount() === 0) {
      console.log(
        `[worker ${this.spec.workerKey}] abnormal exit (code=${code}) but no active clients, no restart`
      );
      this.emit('exit', code);
      return;
    }
    // 异常崩溃 + 仍有客户端 → 进入 BACKOFF 重启
    const delay = Math.min(2_000 * 2 ** this.retries, BACKOFF_MAX_MS);
    this.retries += 1;
    console.warn(
      `[worker ${this.spec.workerKey}] exit=${code}, retry in ${delay}ms (attempt ${this.retries})`
    );
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      this.spawn();
    }, delay);
  }

  /** 主动释放 worker：跳过 idleTimer，立即 kill */
  public forceShutdown(reason: string): boolean {
    if (this.totalClientCount() > 0) {
      console.log(
        `[worker ${this.spec.workerKey}] skip forceShutdown: still has ${this.totalClientCount()} active clients`
      );
      return false;
    }
    this.intentionalShutdown = true;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = undefined;
    }
    console.log(`[worker ${this.spec.workerKey}] forceShutdown: ${reason}`);
    this.shutdown();
    return true;
  }

  /** shutdown：调用 killProcessTree 释放进程树 */
  private shutdown(): void {
    this.shuttingDown = true;
    if (this.proc) {
      this.killProcessTree(this.proc);
    }
  }

  /** 平台分支的进程终止 */
  private killProcessTree(proc: ChildProcess): void {
    if (!proc.pid) return;
    if (process.platform === 'win32') {
      try {
        spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch (e) {
        console.warn(`[worker] taskkill failed, fallback to proc.kill:`, e);
        try {
          proc.kill('SIGKILL');
        } catch {}
      }
    } else {
      try {
        proc.kill('SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {}
      }, 1_000);
    }
  }

  /** backpressure：客户端积压 > 512KB 静默丢帧 */
  private safeSend(ws: WebSocket, payload: Buffer): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > BACKPRESSURE_THRESHOLD) return;
    try {
      // Node → Browser 永远只发裸 JPEG ArrayBuffer（不带 4B 长度头）
      ws.send(payload);
    } catch (e) {
      // 静默忽略单个客户端的发送错误
    }
  }
}
