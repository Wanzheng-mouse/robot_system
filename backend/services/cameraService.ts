/**
 * 相机 WebSocket 服务
 *
 * 阶段 1 重构：从"裸 spawn + frameBuffer 累积"改为委托给 workerManager
 *   - latestFrame 缓存 + maxAgeMs 断线重连首帧
 *   - 引用计数 + 退避重启 + IDLE_KILL 按类型分级
 *   - backpressure：bufferedAmount > 512KB 静默丢帧
 *   - Node → Browser 永远只发裸 JPEG（不暴露 4B 长度头）
 *
 * 兼容：旧 /ws/camera?id=&type=&serial=&stream= 协议不变
 *       旧 spawn 参数不变
 *       旧 CameraStream.tsx 仍可工作
 */

import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
import { CameraWorker, WorkerSpec } from '../camera/workerManager';
import { deviceRegistry } from '../camera/deviceRegistry';
import { bindingRegistry } from '../camera/bindingRegistry';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ConnectionMeta {
  workerKey: string;
  streamType: 'color_jpeg';
}

/** WS → ConnectionMeta 映射（用户反馈：WeakMap 便于 GC） */
const wsMeta = new WeakMap<WebSocket, ConnectionMeta>();

/** workerKey → CameraWorker 实例（共享同一 streamKey） */
const workers: Map<string, CameraWorker> = new Map();

class CameraService {
  private wss: WebSocketServer | null = null;
  private pythonCmd: string = process.platform === 'win32' ? 'python' : 'python3';
  private pythonScriptPath: string = path.join(
    __dirname,
    '../../algorithm/camera/RealTimeCamera.py'
  );

  public init(server: any, validateSession?: (req: any) => Promise<boolean>): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req: any, socket: any, head: any) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.pathname !== '/ws/camera') return;

      // 认证校验：未登录则拒绝 WebSocket 升级
      if (validateSession) {
        validateSession(req).then((ok) => {
          if (!ok) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
          this.wss?.handleUpgrade(req, socket, head, (ws) => {
            this.wss?.emit('connection', ws, req);
          });
        }).catch(() => {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
        });
      } else {
        this.wss?.handleUpgrade(req, socket, head, (ws) => {
          this.wss?.emit('connection', ws, req);
        });
      }
    });

    this.wss.on('connection', (ws: WebSocket, req) => {
      this.handleConnection(ws, req);
    });

    this.wss.on('error', (err) => {
      console.error('[CameraService] WebSocketServer error:', err.message);
    });
  }

  /** 新客户端连接 */
  private handleConnection(ws: WebSocket, req: any): void {
    const url = new URL(req.url || '', 'http://localhost');
    const cameraIdStr = url.searchParams.get('id');
    const cameraType = url.searchParams.get('type') || 'webcam';
    const serial = url.searchParams.get('serial') || undefined;
    const streamType = url.searchParams.get('stream') || 'color';

    // 阶段 1 单流：所有 RealSense 流都映射为 color_jpeg
    // 阶段 4 会改用 stereoWorkerManager 支持多流
    let workerKey: string;
    let displayStream: 'color_jpeg';
    if (cameraType === 'realsense' && serial) {
      workerKey = `realsense:${serial}`;
      displayStream = 'color_jpeg';
    } else {
      const idx = cameraIdStr ? parseInt(cameraIdStr) : 0;
      workerKey = `webcam:${idx}`;
      displayStream = 'color_jpeg';
    }

    console.log(
      `[CameraService] Client connected, workerKey: ${workerKey}, type: ${cameraType}, serial: ${serial}, stream: ${streamType}`
    );

    // 设置 wsMeta（close handler 中需要 workerKey）
    wsMeta.set(ws, { workerKey, streamType: displayStream });

    // 获取或创建 worker
    let worker = workers.get(workerKey);
    if (!worker) {
      worker = this.createWorker(workerKey, cameraType, cameraIdStr, serial, streamType);
      workers.set(workerKey, worker);
    }

    // acquire 引用计数 + 断线重连首帧缓存
    worker.acquire(displayStream, ws);

    ws.on('close', (code, reasonBuf) => {
      this.handleClientClose(ws, code, reasonBuf);
    });

    ws.on('error', (err) => {
      console.error('[CameraService] Client error:', err.message);
    });
  }

  /** 创建 worker（按类型分 webcam / realsense） */
  private createWorker(
    workerKey: string,
    cameraType: string,
    cameraIndex: string | null,
    serial: string | undefined,
    streamType: string
  ): CameraWorker {
    let args: string[];
    if (cameraType === 'realsense') {
      // 阶段 1：仍用 RealTimeCamera.py（阶段 4 切到 camera_worker.py）
      args = ['-u', this.pythonScriptPath, '--realsense', serial || '', streamType || 'color'];
    } else {
      const idx = cameraIndex ? parseInt(cameraIndex) : 0;
      args = ['-u', this.pythonScriptPath, String(idx)];
    }

    const spec: WorkerSpec = {
      workerKey,
      cmd: this.pythonCmd,
      args,
      streamTypes: ['color_jpeg'],   // 阶段 1 单流
      expectTag: false,              // 阶段 1 走 v1 协议
    };

    const worker = new CameraWorker(spec);

    // worker 完全 shutdown 后从 map 中删除
    worker.on('exit', (code) => {
      if (worker.getActiveClientCount() === 0) {
        workers.delete(workerKey);
        console.log(`[CameraService] worker ${workerKey} removed from pool`);
      }
    });

    return worker;
  }

  /** WS close handler：用户反馈：主流程在 close handler 中释放 */
  private handleClientClose(ws: WebSocket, code: number, reasonBuf: Buffer): void {
    const meta = wsMeta.get(ws);
    if (!meta) return;

    const worker = workers.get(meta.workerKey);
    if (worker) {
      worker.releaseClient(ws, [meta.streamType]);
    }

    console.log(
      `[CameraService] Client disconnected, workerKey: ${meta.workerKey}, code: ${code}`
    );

    wsMeta.delete(ws);
  }

  /**
   * HTTP 兜底：主动释放 worker
   * 主流程是 WS close handler；HTTP 仅作为手动调试/管理员兜底
   * 用户反馈：响应 reason 字段 + 拒绝时 409
   */
  public async releaseWorker(opts: {
    type: string;
    index?: number;
    serial?: string;
  }): Promise<{ success: boolean; reason: string; key: string; killed?: boolean; activeClients?: number }> {
    let key: string | undefined;
    if (opts.type === 'realsense' && opts.serial) {
      key = `realsense:${opts.serial}`;
    } else if (opts.type === 'webcam' && opts.index !== undefined) {
      key = `webcam:${opts.index}`;
    } else {
      return {
        success: false,
        reason: 'missing_params',
        key: '',
      };
    }

    const w = workers.get(key);
    if (!w) {
      return { success: false, reason: 'worker_not_found', key };
    }

    if (w.getActiveClientCount() > 0) {
      return {
        success: false,
        reason: 'active_clients_exist',
        key,
        activeClients: w.getActiveClientCount(),
      };
    }

    const killed = w.forceShutdown('manual-release');
    return {
      success: true,
      reason: killed ? 'released' : 'already_releasing',
      key,
      killed,
      activeClients: w.getActiveClientCount(),
    };
  }

  /** 获取当前所有 worker 状态（用于调试 / 监控） */
  public getWorkerStatus(): Array<{ key: string; activeClients: number; workerType: string }> {
    return Array.from(workers.entries()).map(([key, w]) => ({
      key,
      activeClients: w.getActiveClientCount(),
      workerType: key.split(':')[0],
    }));
  }

  /** 让外部直接访问 deviceRegistry 单例（避免 import 路径繁琐） */
  public getDeviceRegistry() {
    return deviceRegistry;
  }

  /**
   * 列出相机并合并 bindingRegistry 字段（阶段 3 引入）
   *
   * 输出每项新增字段：
   *   - deviceId:    string | null   来自 bindingRegistry（用户绑定 / 启发式匹配 / 都没有时 null）
   *   - boundByUser: boolean         true = 用户主动绑定
   *   - cameraType:  'opencv-webcam' | 'realsense' | ...   （CameraSourceType）
   *
   * 前端用此接口做 CameraSource 合并。
   */
  public async listCamerasWithBindings(): Promise<
    Array<{
      index: number;
      name: string;
      type: string;           // 原始 'webcam' | 'realsense'
      info: Record<string, any>;
      deviceId: string | null;
      boundByUser: boolean;
      cameraType: string;     // 'opencv-webcam' | 'realsense' | ...
      serial: string | null;
    }>
  > {
    const devices = await deviceRegistry.list();
    return devices.map((d) => {
      // 优先用 bindingRegistry（已绑定的）
      const binding = bindingRegistry.lookupByOpencvIndex(d.index);
      // cameraType 映射：
      //   d.type === 'realsense' → 'realsense'
      //   d.type === 'webcam'    → 'opencv-webcam'
      const cameraType = d.type === 'realsense' ? 'realsense' : 'opencv-webcam';
      return {
        index: d.index,
        name: d.name,
        type: d.type,
        info: d.info,
        deviceId: binding?.deviceId ?? null,
        boundByUser: binding?.boundByUser ?? false,
        cameraType,
        serial: binding?.serial ?? d.info?.serial ?? null,
      };
    });
  }

  /**
   * 优雅关停：关闭所有 WebSocket 连接和 worker 进程
   */
  shutdown(): void {
    console.log('[CameraService] 开始关停...');
    this.wss?.clients?.forEach((ws) => {
      try { ws.close(); } catch { /* ignore */ }
    });
    this.wss?.close();
    workers.forEach((worker, key) => {
      try { worker.forceShutdown('server shutdown'); } catch { /* ignore */ }
    });
    workers.clear();
    console.log('[CameraService] 已关停');
  }
}

export const cameraService = new CameraService();
export { workers };
