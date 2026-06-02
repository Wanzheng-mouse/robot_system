import { WebSocketServer, WebSocket } from 'ws';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface CameraStream {
  process: ChildProcess;
  frameBuffer: Buffer;
  clients: Set<WebSocket>;
  _cameraIndex?: number;
  _cameraType?: string;
  _serial?: string;
  _streamType?: string;
  _frameCount?: number;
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

      let streamKey = cameraIdStr;
      if (cameraType === 'realsense' && serial) {
        streamKey = `realsense-${serial}-${streamType}`;
      }

      console.log('[CameraService] Client connected, cameraId:', cameraIdStr, 'type:', cameraType, 'serial:', serial, 'stream:', streamType);

      let stream = this.cameraStreams.get(streamKey);
      if (!stream) {
        stream = this.startCameraStream(streamKey, cameraIdStr, cameraType, serial, streamType);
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

  private startCameraStream(key: string, cameraIndex: string, cameraType: string, serial?: string, streamType?: string): CameraStream {
    const pythonScriptPath = path.join(__dirname, '../../algorithm/camera/RealTimeCamera.py');
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
    console.log('[CameraService] Starting camera process:', pythonCmd, pythonScriptPath, 'key:', key);

    const stream: CameraStream = {
      process: null as any,
      frameBuffer: Buffer.alloc(0),
      clients: new Set(),
      _cameraIndex: parseInt(cameraIndex),
      _cameraType: cameraType,
      _serial: serial,
      _streamType: streamType,
      _frameCount: 0
    };

    let args: string[];
    if (cameraType === 'realsense') {
      args = ['-u', pythonScriptPath, '--realsense', serial || '', streamType || 'color'];
    } else {
      args = ['-u', pythonScriptPath, cameraIndex];
    }

    const pythonProcess = spawn(pythonCmd, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    stream.process = pythonProcess;

    // Binary data processing
    pythonProcess.stdout?.on('data', (data: Buffer) => {
      stream.frameBuffer = Buffer.concat([stream.frameBuffer, data]);

      // Parse frames: 4-byte length header + JPEG data
      while (stream.frameBuffer.length >= 4) {
        const frameSize = stream.frameBuffer.readUInt32LE(0);

        if (stream.frameBuffer.length >= 4 + frameSize) {
          const jpgData = stream.frameBuffer.slice(4, 4 + frameSize);
          stream.frameBuffer = stream.frameBuffer.slice(4 + frameSize);

          // Check for valid JPEG (starts with FFD8)
          if (jpgData[0] === 0xFF && jpgData[1] === 0xD8) {
            this.broadcastFrame(stream, jpgData);
          } else {
            console.warn(`[CameraService] [key ${key}] Invalid JPEG data, length: ${frameSize}`);
          }
        } else {
          break;
        }
      }
    });

    pythonProcess.stderr?.on('data', (data: Buffer) => {
      // Only print text content
      const text = data.toString('utf-8', 0, 200);
      const isText = !/[^\x20-\x7E\t\n\r]/.test(text);
      if (isText && text.trim()) {
        if (text.startsWith('ERROR:')) {
          console.error(`[CameraService] [key ${key}]`, text.trim());
        } else {
          console.log(`[CameraService] [key ${key}]`, text.trim());
        }
      }
    });

    pythonProcess.on('close', (code) => {
      console.log(`[CameraService] [key ${key}] Process exited, code:`, code);
      if (stream.clients.size > 0) {
        console.log(`[CameraService] [key ${key}] Restarting in 2 seconds...`);
        setTimeout(() => {
          if (stream.clients.size > 0) {
            const newStream = this.startCameraStream(key, cameraIndex, cameraType, serial, streamType);
            newStream.clients = stream.clients;
            this.cameraStreams.set(key, newStream);
          }
        }, 2000);
      }
    });

    pythonProcess.on('error', (err) => {
      console.error(`[CameraService] [key ${key}] Failed to start:`, err.message);
    });

    return stream;
  }

  private stopCameraStream(key: string) {
    const stream = this.cameraStreams.get(key);
    if (!stream) return;

    console.log('[CameraService] Stopping camera process, key:', key);
    try {
      stream.process.kill('SIGTERM');
    } catch (e) {
      console.error('[CameraService] Failed to stop process:', e);
    }
  }

  private broadcastFrame(stream: CameraStream, jpgData: Buffer) {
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
}

export const cameraService = new CameraService();
