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
  _frameCount?: number;
}

class CameraService {
  private wss: WebSocketServer | null = null;
  private cameraStreams: Map<number, CameraStream> = new Map();

  public init(server: any) {
    this.wss = new WebSocketServer({ server, path: '/ws/camera' });

    this.wss.on('connection', (ws: WebSocket, req) => {
      const url = new URL(req.url || '', 'http://localhost');
      const cameraIdStr = url.searchParams.get('id');
      const cameraIndex = cameraIdStr ? parseInt(cameraIdStr, 10) : 0;

      if (isNaN(cameraIndex)) {
        console.error('[CameraService] Invalid cameraId:', cameraIdStr);
        ws.close();
        return;
      }

      console.log('[CameraService] Client connected, cameraIndex:', cameraIndex);

      let stream = this.cameraStreams.get(cameraIndex);
      if (!stream) {
        stream = this.startCameraStream(cameraIndex);
        this.cameraStreams.set(cameraIndex, stream);
      }
      stream.clients.add(ws);

      ws.on('close', () => {
        console.log('[CameraService] Client disconnected, cameraIndex:', cameraIndex);
        stream?.clients.delete(ws);
        if (stream && stream.clients.size === 0) {
          this.stopCameraStream(cameraIndex);
          this.cameraStreams.delete(cameraIndex);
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

  private startCameraStream(cameraIndex: number): CameraStream {
    const pythonScriptPath = path.join(__dirname, '../../algorithm/camera/RealTimeCamera.py');
    const pythonCmd = process.platform === 'win32' ? 'D:\\Anaconda3\\envs\\roboter_arm\\python.exe' : 'python3';
    console.log('[CameraService] Starting camera process:', pythonCmd, pythonScriptPath, 'cameraIndex:', cameraIndex);

    const stream: CameraStream = {
      process: null as any,
      frameBuffer: Buffer.alloc(0),
      clients: new Set(),
      _cameraIndex: cameraIndex,
      _frameCount: 0
    };

    const pythonProcess = spawn(pythonCmd, ['-u', pythonScriptPath, cameraIndex.toString()], {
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
            console.warn(`[CameraService] [camera ${cameraIndex}] Invalid JPEG data, length: ${frameSize}`);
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
          console.error(`[CameraService] [camera ${cameraIndex}]`, text.trim());
        } else {
          console.log(`[CameraService] [camera ${cameraIndex}]`, text.trim());
        }
      }
    });

    pythonProcess.on('close', (code) => {
      console.log(`[CameraService] [camera ${cameraIndex}] Process exited, code:`, code);
      if (stream.clients.size > 0) {
        console.log(`[CameraService] [camera ${cameraIndex}] Restarting in 2 seconds...`);
        setTimeout(() => {
          if (stream.clients.size > 0) {
            const newStream = this.startCameraStream(cameraIndex);
            newStream.clients = stream.clients;
            this.cameraStreams.set(cameraIndex, newStream);
          }
        }, 2000);
      }
    });

    pythonProcess.on('error', (err) => {
      console.error(`[CameraService] [camera ${cameraIndex}] Failed to start:`, err.message);
    });

    return stream;
  }

  private stopCameraStream(cameraIndex: number) {
    const stream = this.cameraStreams.get(cameraIndex);
    if (!stream) return;

    console.log('[CameraService] Stopping camera process, cameraIndex:', cameraIndex);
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
      console.log(`[CameraService] [camera ${stream._cameraIndex}] Sent ${stream._frameCount} frames, size: ${jpgData.length} bytes`);
    }
  }
}

export const cameraService = new CameraService();