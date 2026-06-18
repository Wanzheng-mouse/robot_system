/**
 * 相机枚举注册表（带内存缓存）
 *
 * 阶段 1：替换 cameraRoutes.js 中每次请求都 spawn `python -u RealTimeCamera.py --list` 的逻辑
 *   - 首次请求 spawn Python 枚举相机
 *   - 缓存结果 15s（env 可覆盖）
 *   - 二次访问 < 1ms
 *
 * 阶段 3+：在枚举结果基础上叠加 deviceId ↔ OpenCV index 映射缓存
 */

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { processRegistry } from '../services/processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DeviceEntry {
  index: number;
  name: string;
  type: string;             // 'webcam' | 'realsense'
  info: Record<string, any>;
  cachedAt: number;
}

/** 缓存 TTL（默认 15s，env 可覆盖） */
const TTL_MS = Number(process.env.CAMERA_ENUM_TTL_MS ?? 15_000);

/** spawn 超时（10s） */
const ENUM_TIMEOUT_MS = 10_000;

export class DeviceRegistry {
  private cache: DeviceEntry[] | null = null;
  private inflight?: Promise<DeviceEntry[]>;

  /**
   * 获取可用相机列表（带缓存）
   * - 命中缓存：直接返回
   * - 未命中：spawn Python 枚举，缓存结果
   * - 正在枚举：复用 inflight Promise（避免并发重复 spawn）
   */
  public async list(): Promise<DeviceEntry[]> {
    // 命中缓存
    if (
      this.cache &&
      this.cache.length > 0 &&
      Date.now() - this.cache[0].cachedAt < TTL_MS
    ) {
      return this.cache;
    }
    // 正在枚举：复用
    if (this.inflight) {
      return this.inflight;
    }
    // 启动枚举
    this.inflight = this.spawnList().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  /** 强制清空缓存（外部可调，例如阶段 3 检测到 USB 拔插） */
  public invalidate(): void {
    this.cache = null;
  }

  /** spawn `python -u RealTimeCamera.py --list` 解析 JSON */
  private async spawnList(): Promise<DeviceEntry[]> {
    const pythonScriptPath = path.join(
      __dirname,
      '../../algorithm/camera/RealTimeCamera.py'
    );
    const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';

    return new Promise<DeviceEntry[]>((resolve) => {
      const proc = processRegistry.spawn('camera', pythonCmd, ['-u', pythonScriptPath, '--list']);
      let stdout = '';
      let stderr = '';
      let resolved = false;

      const timeout = setTimeout(() => {
        if (resolved) return;
        resolved = true;
        try {
          proc.kill();
        } catch {}
        console.warn('[DeviceRegistry] enum timeout, returning []');
        resolve([]);
      }, ENUM_TIMEOUT_MS);

      proc.stdout.on('data', (data) => {
        if (resolved) return;
        stdout += data.toString();
        // 增量解析：拿到完整 JSON 立即 resolve
        try {
          const result = this.parseCameraListOutput(stdout);
          const entries = this.toEntries(result);
          if (entries.length > 0 || this.looksComplete(stdout)) {
            resolved = true;
            clearTimeout(timeout);
            try {
              proc.kill();
            } catch {}
            this.cache = entries;
            resolve(entries);
          }
        } catch {
          // 还未完整，继续收集
        }
      });

      proc.stderr.on('data', (data) => {
        if (resolved) return;
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeout);
        if (code === 0) {
          try {
            const result = this.parseCameraListOutput(stdout);
            const entries = this.toEntries(result);
            this.cache = entries;
            resolve(entries);
          } catch (e) {
            console.error('[DeviceRegistry] parse error:', (e as Error).message);
            resolve([]);
          }
        } else {
          console.error(
            `[DeviceRegistry] enum failed: code=${code}, stderr=${stderr.slice(0, 200)}`
          );
          resolve([]);
        }
      });

      proc.on('error', (err) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeout);
        console.error('[DeviceRegistry] spawn error:', err.message);
        resolve([]);
      });
    });
  }

  /** 提取首个完整 JSON 对象（手写 state machine，避免依赖大库） */
  private parseCameraListOutput(output: string): { cameras: any[] } {
    const text = output.trim();
    const jsonStart = text.indexOf('{"cameras"');
    if (jsonStart === -1) {
      throw new Error(`Camera JSON not found in output: ${text.slice(0, 200)}`);
    }
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = jsonStart; i < text.length; i++) {
      const ch = text[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      if (depth === 0) {
        return JSON.parse(text.slice(jsonStart, i + 1));
      }
    }
    throw new Error(`Incomplete camera JSON output: ${text.slice(jsonStart, jsonStart + 200)}`);
  }

  /** 简单判断：JSON 看起来已经完整（粗略） */
  private looksComplete(stdout: string): boolean {
    return /}\s*$/.test(stdout.trim());
  }

  private toEntries(result: { cameras?: any[] }): DeviceEntry[] {
    const now = Date.now();
    return (result.cameras || []).map((cam: any[]) => ({
      index: cam[0],
      name: cam[1],
      type: cam[2] || 'webcam',
      info: cam[3] || {},
      cachedAt: now,
    }));
  }
}

/** 全局单例 */
export const deviceRegistry = new DeviceRegistry();
