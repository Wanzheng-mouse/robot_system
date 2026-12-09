import { WebSocketServer, WebSocket } from 'ws';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';
import { setLatestFrame } from './frameCache.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_FRAME_SIZE = 20 * 1024 * 1024; // 20MB，防止错误帧头把缓冲区撑爆
const JPEG_SOI = Buffer.from([0xff, 0xd8]);

interface CameraStream {
  process: ChildProcess;
  frameBuffer: Buffer;
  clients: Set<WebSocket>;
  _key?: string;
  _cameraIndex?: number;
  _cameraType?: string;
  _serial?: string;
  _streamType?: string;
  _frameCount?: number;
  _stopping?: boolean;
  _restartTimer?: ReturnType<typeof setTimeout> | null;
  _lastErrorSentAt?: number;
}

class CameraService {
  private wss: WebSocketServer | null = null;
  private cameraStreams: Map<string, CameraStream> = new Map();

  public init(server: any) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req: any, socket: any, head: any) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.pathname !== '/ws/camera') return;

      this.wss?.handleUpgrade(req, socket, head, (ws) => {
        this.wss?.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws: WebSocket, req) => {
      const url = new URL(req.url || '', 'http://localhost');
      const cameraIdStr = url.searchParams.get('id');
      const cameraType = url.searchParams.get('type') || 'webcam';
      const serial = url.searchParams.get('serial');
      const streamType = url.searchParams.get('stream') || 'color';

      // 参数校验：无效请求直接关闭，避免后端 spawn 出诡异进程
      const parsedId = Number(cameraIdStr);
      if (cameraType === 'realsense') {
        if (!serial) {
          ws.close(1008, 'RealSense 缺少序列号');
          return;
        }
      } else if (!Number.isFinite(parsedId) || parsedId < 0) {
        ws.close(1008, '相机索引无效');
        return;
      }

      const streamKey = cameraType === 'realsense'
        ? `realsense-${serial}-${streamType}`
        : String(parsedId);

      console.log('[CameraService] Client connected, cameraId:', cameraIdStr, 'type:', cameraType, 'serial:', serial, 'stream:', streamType);

      let stream = this.cameraStreams.get(streamKey);
      if (!stream) {
        stream = this.startCameraStream(streamKey, cameraIdStr || '', cameraType, serial || undefined, streamType);
        this.cameraStreams.set(streamKey, stream);
      }
      stream.clients.add(ws);

      ws.on('close', () => {
        console.log('[CameraService] Client disconnected, key:', streamKey);
        stream?.clients.delete(ws);
        if (stream && stream.clients.size === 0) {
          this.stopCameraStream(streamKey);
          this.cameraStreams.delete(streamKey);
        }
      });

      ws.on('error', (err) => {
        console.error('[CameraService] Client error:', err.message);
      });
    });

    this.wss.on('error', (err) => {
      console.error('[CameraService] WebSocketServer error:', err.message);
    });
  }

  /** 供顶部状态栏 / 系统自检读取的相机服务摘要 */
  public getStatus() {
    const streams = [...this.cameraStreams.values()];
    return {
      streams: streams.length,
      clients: streams.reduce((sum, stream) => sum + stream.clients.size, 0),
      frames: streams.reduce((sum, stream) => sum + (stream._frameCount || 0), 0),
      cameras: streams.map((stream) => ({
        type: stream._cameraType || 'webcam',
        index: stream._cameraIndex,
        serial: stream._serial,
        stream: stream._streamType || 'color',
        clients: stream.clients.size,
        frames: stream._frameCount || 0
      }))
    };
  }

  private startCameraStream(key: string, cameraIndex: string, cameraType: string, serial?: string, streamType?: string): CameraStream {
    const pythonScriptPath = path.join(__dirname, '../../algorithm/camera/RealTimeCamera.py');
    console.log('[CameraService] Starting camera process:', PYTHON_CMD, pythonScriptPath, 'key:', key);

    const stream: CameraStream = {
      process: null as any,
      frameBuffer: Buffer.alloc(0),
      clients: new Set(),
      _key: key,
      _cameraIndex: parseInt(cameraIndex),
      _cameraType: cameraType,
      _serial: serial,
      _streamType: streamType,
      _frameCount: 0,
      _stopping: false,
      _restartTimer: null
    };

    const args = cameraType === 'realsense'
      ? ['-u', pythonScriptPath, '--realsense', serial || '', streamType || 'color']
      : ['-u', pythonScriptPath, cameraIndex];

    const pythonProcess = spawn(PYTHON_CMD, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    trackProcess(pythonProcess);

    stream.process = pythonProcess;

    // 二进制帧解析：4 字节小端长度 + JPEG 数据
    pythonProcess.stdout?.on('data', (data: Buffer) => {
      stream.frameBuffer = Buffer.concat([stream.frameBuffer, data]);

      // eslint-disable-next-line no-constant-condition
      while (true) {
        if (stream.frameBuffer.length < 4) break;

        const frameSize = stream.frameBuffer.readUInt32LE(0);

        // 帧头异常（非帧数据混入 stdout）：尝试重新同步到 JPEG SOI
        if (frameSize === 0 || frameSize > MAX_FRAME_SIZE) {
          const soiIndex = stream.frameBuffer.indexOf(JPEG_SOI);
          if (soiIndex === 0) {
            // 数据本身以 JPEG 开头但没有长度头：跳过 4 字节继续尝试
            stream.frameBuffer = stream.frameBuffer.slice(4);
            console.warn(`[CameraService] [key ${key}] 帧长度异常(${frameSize})，尝试重新同步`);
            continue;
          }
          if (soiIndex > 0) {
            stream.frameBuffer = stream.frameBuffer.slice(soiIndex);
            console.warn(`[CameraService] [key ${key}] 丢弃 ${soiIndex} 字节非帧数据并重新同步`);
            continue;
          }
          // 找不到 SOI：清空缓冲，避免内存无限增长
          stream.frameBuffer = Buffer.alloc(0);
          console.warn(`[CameraService] [key ${key}] 未找到 JPEG 起始标记，清空缓冲`);
          break;
        }

        if (stream.frameBuffer.length < 4 + frameSize) break;

        const jpgData = stream.frameBuffer.slice(4, 4 + frameSize);
        stream.frameBuffer = stream.frameBuffer.slice(4 + frameSize);

        if (jpgData[0] === 0xff && jpgData[1] === 0xd8) {
          this.broadcastFrame(stream, jpgData);
        } else {
          console.warn(`[CameraService] [key ${key}] Invalid JPEG data, length: ${frameSize}`);
        }
      }
    });

    pythonProcess.stderr?.on('data', (data: Buffer) => {
      const text = data.toString('utf-8', 0, 400);
      const isText = !/[^\x20-\x7E\t\n\r]/.test(text);
      if (!isText || !text.trim()) return;

      if (text.startsWith('ERROR:')) {
        const message = text.replace('ERROR:', '').trim();
        console.error(`[CameraService] [key ${key}]`, message);
        this.broadcastError(stream, message);
      } else {
        console.log(`[CameraService] [key ${key}]`, text.trim());
      }
    });

    pythonProcess.on('close', (code) => {
      console.log(`[CameraService] [key ${key}] Process exited, code:`, code);

      if (stream._stopping) return;
      if (stream.clients.size === 0) return;

      this.broadcastError(stream, '相机进程异常退出，正在重试…');

      stream._restartTimer = setTimeout(() => {
        if (stream.clients.size === 0) return;
        if (stream._stopping) return;
        const newStream = this.startCameraStream(key, cameraIndex, cameraType, serial, streamType);
        newStream.clients = stream.clients;
        this.cameraStreams.set(key, newStream);
      }, 2000);
    });

    pythonProcess.on('error', (err) => {
      console.error(`[CameraService] [key ${key}] Failed to start:`, err.message);
      this.broadcastError(stream, `相机启动失败: ${err.message}`);
    });

    return stream;
  }

  private stopCameraStream(key: string) {
    const stream = this.cameraStreams.get(key);
    if (!stream) return;

    stream._stopping = true;
    if (stream._restartTimer) {
      clearTimeout(stream._restartTimer);
      stream._restartTimer = null;
    }

    console.log('[CameraService] Stopping camera process, key:', key);
    killProcessTree(stream.process);
  }

  private broadcastFrame(stream: CameraStream, jpgData: Buffer) {
    // 记录最新帧，供检测取帧复用（避免设备被预览独占）
    if (stream._key) {
      setLatestFrame(stream._key, jpgData);
    }

    for (const client of stream.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(jpgData);
        } catch (e) {
          console.error('[CameraService] Failed to send frame:', e);
        }
      }
    }
    // Log every 60 frames
    stream._frameCount = (stream._frameCount || 0) + 1;
    if (stream._frameCount % 60 === 0) {
      console.log(`[CameraService] [key ${stream._cameraType}-${stream._serial || stream._cameraIndex}] Sent ${stream._frameCount} frames, size: ${jpgData.length} bytes`);
    }
  }

  /** 向前端发一条文本错误消息；限流，避免刷屏 */
  private broadcastError(stream: CameraStream, message: string) {
    const now = Date.now();
    if (stream._lastErrorSentAt && now - stream._lastErrorSentAt < 3000) return;
    stream._lastErrorSentAt = now;

    const payload = JSON.stringify({ type: 'error', message });
    for (const client of stream.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(payload);
        } catch {
          // ignore
        }
      }
    }
  }
}

export const cameraService = new CameraService();
