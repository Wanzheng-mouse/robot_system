import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

import { PYTHON_CMD } from './pythonEnv.js';
import { trackProcess, killProcessTree } from './processRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');

/**
 * 执行 Python 脚本并通过 stdin 传入 JSON，返回解析后的 JSON。
 * 适用于阶段 1 新增的视觉服务（标定已有自己的实现）。
 */
export function runPythonJsonFile(scriptPath, payload = {}, { timeoutMs = 60000, cwd = PROJECT_ROOT } = {}) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', scriptPath], {
        cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });
      trackProcess(proc);
    } catch (err) {
      return reject(new Error(`无法启动 Python: ${err.message}`));
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      killProcessTree(proc);
      finish(reject, new Error(`Python 执行超时 (${timeoutMs / 1000}s)`));
    }, timeoutMs);

    proc.stdin.on('error', () => {});
    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();

    proc.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });
    proc.on('error', (err) => finish(reject, new Error(`Python 启动失败: ${err.message}`)));
    proc.on('close', (code) => {
      if (settled) return;
      const text = stdout.trim();
      let result = null;
      try {
        result = text ? JSON.parse(text) : null;
      } catch {
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start >= 0 && end > start) {
          try { result = JSON.parse(text.slice(start, end + 1)); } catch { /* ignore */ }
        }
      }
      if (!result) {
        console.error('[PythonRunner] stderr:', stderr.slice(-500));
        return finish(reject, new Error(stderr.trim().slice(-300) || `Python 未返回 JSON (exit ${code})`));
      }
      if (result.success === false) {
        return finish(reject, new Error(result.message || 'Python 执行失败'));
      }
      finish(resolve, result);
    });
  });
}
