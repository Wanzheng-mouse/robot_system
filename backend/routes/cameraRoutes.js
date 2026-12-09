import { Router } from 'express';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { PYTHON_CMD } from '../utils/pythonEnv.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const router = Router();

function parseCameraListOutput(output) {
  const text = output.trim();
  const jsonStart = text.indexOf('{"cameras"');

  if (jsonStart === -1) {
    throw new Error(`Camera JSON not found in output: ${text.slice(0, 200)}`);
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = jsonStart; i < text.length; i += 1) {
    const char = text[i];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;

    if (depth === 0) {
      return JSON.parse(text.slice(jsonStart, i + 1));
    }
  }

  throw new Error(`Incomplete camera JSON output: ${text.slice(jsonStart, jsonStart + 200)}`);
}

/**
 * GET /api/cameras
 * 获取系统可用相机列表（通过 OpenCV 枚举）
 */
router.get('/cameras', async (req, res) => {
  const pythonScriptPath = path.join(__dirname, '../../algorithm/camera/RealTimeCamera.py');

  try {
    const output = await new Promise((resolve, reject) => {
      const proc = spawn(PYTHON_CMD, ['-u', pythonScriptPath, '--list'], {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });
      let stdout = '';
      let stderr = '';
      let resolved = false;

      // Timeout after 10 seconds
      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          proc.kill();
          reject(new Error('Camera detection timeout'));
        }
      }, 10000);

      proc.stdout.on('data', (data) => {
        if (!resolved) {
          stdout += data.toString();
          // Try to parse incrementally if we get complete JSON
          try {
            parseCameraListOutput(stdout);
            resolved = true;
            clearTimeout(timeout);
            resolve(stdout);
          } catch (e) {
            // Not complete yet, continue collecting
          }
        }
      });
      proc.stderr.on('data', (data) => {
        if (!resolved) stderr += data.toString();
      });
      proc.on('close', (code) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          if (code === 0) resolve(stdout);
          else reject(new Error(stderr || `Exit code ${code}`));
        }
      });
      proc.on('error', (err) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          reject(err);
        }
      });
    });

    const result = parseCameraListOutput(output);
    // 转换相机列表格式，添加类型信息
    const cameras = (result.cameras || []).map(cam => ({
      index: cam[0],
      name: cam[1],
      type: cam[2] || 'webcam',
      info: cam[3] || {}
    }));
    res.json({ success: true, cameras });
  } catch (err) {
    console.error('[CameraRoutes] 枚举相机失败:', err.message);
    res.json({ success: false, cameras: [], error: err.message });
  }
});

export default router;
