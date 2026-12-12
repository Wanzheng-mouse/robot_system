#!/usr/bin/env node
/**
 * IPRIS 一键开发启动器（同时启动后端与前端，自动为后端注入 conda sam 环境）
 *
 * 用法：
 *   npm run dev:all                        # 默认清爽模式（详细日志写入 backend/tmp/dev-*.log）
 *   npm run dev:all -- --verbose           # 终端实时打印前后端完整日志
 *   IPRIS_CONDA_ENV=yolo26 npm run dev:all # 临时切换其他 conda 环境
 *   node scripts/dev-all.mjs --dry-run     # 仅校验环境与端口配置，不启动服务
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveBackendPort } from '../config/backendPort.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const LOG_DIR = path.join(ROOT_DIR, 'backend', 'tmp');
const IS_WIN = process.platform === 'win32';
const CONDA_ENV_NAME = (process.env.IPRIS_CONDA_ENV || 'sam').trim();
const DRY_RUN = process.argv.includes('--dry-run');
const VERBOSE = process.argv.includes('--verbose') || process.env.IPRIS_DEV_VERBOSE === '1';

function pythonInEnv(envDir) {
  return path.join(envDir, IS_WIN ? 'python.exe' : path.join('bin', 'python'));
}

function findCondaEnvDir(envName) {
  if (process.env.CONDA_PREFIX && process.env.CONDA_DEFAULT_ENV === envName) {
    if (fs.existsSync(pythonInEnv(process.env.CONDA_PREFIX))) {
      return process.env.CONDA_PREFIX;
    }
  }

  const roots = new Set();
  if (process.env.CONDA_EXE) {
    roots.add(path.resolve(path.dirname(process.env.CONDA_EXE), '..'));
  }
  if (process.env.CONDA_PREFIX) {
    const parent = path.dirname(process.env.CONDA_PREFIX);
    roots.add(path.basename(parent) === 'envs' ? path.dirname(parent) : process.env.CONDA_PREFIX);
  }
  const home = os.homedir();
  for (const base of IS_WIN
    ? ['D:/Anaconda', 'D:/Miniconda3', 'C:/Anaconda3', 'C:/ProgramData/Anaconda3', path.join(home, 'anaconda3'), path.join(home, 'miniconda3')]
    : [path.join(home, 'anaconda3'), path.join(home, 'miniconda3'), '/opt/conda']) {
    roots.add(base);
  }
  for (const root of roots) {
    const candidate = path.join(root, 'envs', envName);
    if (fs.existsSync(pythonInEnv(candidate))) return candidate;
  }

  try {
    const out = execFileSync(IS_WIN ? 'conda.bat' : 'conda', ['info', '--envs', '--json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000
    });
    const parsed = JSON.parse(out);
    for (const dir of parsed.envs || []) {
      if (path.basename(dir).toLowerCase() === envName.toLowerCase() && fs.existsSync(pythonInEnv(dir))) {
        return dir;
      }
    }
  } catch {
    // 忽略探测异常，由外层统一报错
  }
  return null;
}

function buildBackendEnv(envDir, envName) {
  const env = { ...process.env };
  const pyExe = pythonInEnv(envDir);
  env.CONDA_PREFIX = envDir;
  env.CONDA_DEFAULT_ENV = envName;
  if (!env.IPRIS_PYTHON) env.IPRIS_PYTHON = pyExe;

  const extraPaths = IS_WIN
    ? [
        envDir,
        path.join(envDir, 'Library', 'mingw-w64', 'bin'),
        path.join(envDir, 'Library', 'usr', 'bin'),
        path.join(envDir, 'Library', 'bin'),
        path.join(envDir, 'Scripts'),
        path.join(envDir, 'bin')
      ]
    : [path.join(envDir, 'bin')];

  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = [...extraPaths.filter(p => fs.existsSync(p)), env[pathKey] || ''].filter(Boolean).join(path.delimiter);
  return { env, pyExe };
}

function attachOutput(stream, { logFile, prefix, tailLines, verbose }) {
  let buf = '';
  stream.on('data', chunk => {
    const text = chunk.toString();
    logFile.write(text);
    buf += text;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) {
        tailLines.push(line);
        if (tailLines.length > 15) tailLines.shift();
      }
      if (verbose) process.stdout.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buf) {
      if (buf.trim()) {
        tailLines.push(buf);
        if (tailLines.length > 15) tailLines.shift();
      }
      if (verbose) process.stdout.write(`${prefix} ${buf}\n`);
    }
  });
}

function isPortInUse(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ port, host: '127.0.0.1' });
    const done = result => { socket.destroy(); resolve(result); };
    socket.setTimeout(300);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function probeHttp(url) {
  return new Promise(resolve => {
    const req = http.get(url, { timeout: 1000 }, res => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitUntilReady(label, url, isStopped) {
  for (let i = 0; i < 60; i++) {
    if (isStopped()) return;
    if (await probeHttp(url)) {
      console.log(`  \x1b[32m✔\x1b[0m ${label}已就绪: ${url}`);
      return;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  if (!isStopped()) {
    console.log(`  \x1b[33m!\x1b[0m ${label}启动较慢，仍在后台初始化（可查看日志文件）`);
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  try {
    if (IS_WIN) {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
  }
}

async function main() {
  const backendPort = resolveBackendPort();
  const envDir = findCondaEnvDir(CONDA_ENV_NAME);
  if (!envDir) {
    console.error(`[启动失败] 未找到名为 "${CONDA_ENV_NAME}" 的 Conda 环境。`);
    console.error('请确认已安装该环境（conda env list），或通过环境变量 IPRIS_CONDA_ENV 指定其他环境名。');
    process.exit(1);
  }
  const { env: backendEnv, pyExe } = buildBackendEnv(envDir, CONDA_ENV_NAME);
  const backendLogPath = path.join(LOG_DIR, 'dev-backend.log');
  const frontendLogPath = path.join(LOG_DIR, 'dev-frontend.log');

  console.log('===============================================');
  console.log('  IPRIS 机械臂抓取系统 - 一键开发启动');
  console.log('===============================================');
  console.log(`  前端地址 : http://localhost:5173`);
  console.log(`  后端地址 : http://127.0.0.1:${backendPort}`);
  console.log(`  Conda环境: ${CONDA_ENV_NAME} (${pyExe})`);
  if (!VERBOSE) {
    console.log(`  详细日志 : backend/tmp/dev-backend.log | dev-frontend.log`);
    console.log('  实时日志 : 加 --verbose 参数可切换为终端输出');
  }
  console.log('  停止方式 : 按 Ctrl+C 同时关闭前后端');
  console.log('===============================================\n');

  if (DRY_RUN) {
    console.log('[dry-run] 环境与端口校验通过。');
    process.exit(0);
  }

  // 启动前先检测端口占用，避免探活命中已有进程并误报「已就绪」
  const [backendBusy, frontendBusy] = await Promise.all([
    isPortInUse(backendPort),
    isPortInUse(5173)
  ]);
  if (backendBusy || frontendBusy) {
    if (backendBusy) {
      console.error(`[启动失败] 后端端口 ${backendPort} 已被占用，请先关闭已有后端或通过 IPRIS_BACKEND_PORT 更换端口。`);
    }
    if (frontendBusy) {
      console.error('[启动失败] 前端端口 5173 已被占用，请先关闭已有前端服务。');
    }
    process.exit(1);
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const backendLog = fs.createWriteStream(backendLogPath, { flags: 'w' });
  const frontendLog = fs.createWriteStream(frontendLogPath, { flags: 'w' });
  const backendTail = [];
  const frontendTail = [];

  const spawnNpm = (script, env) => (IS_WIN
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm --silent run ${script}`], {
        cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], env
      })
    : spawn('npm', ['--silent', 'run', script], {
        cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], detached: true, env
      }));

  const backend = spawnNpm('dev:backend', backendEnv);
  const frontend = spawnNpm('dev', process.env);

  attachOutput(backend.stdout, { logFile: backendLog, prefix: '\x1b[36m[后端]\x1b[0m', tailLines: backendTail, verbose: VERBOSE });
  attachOutput(backend.stderr, { logFile: backendLog, prefix: '\x1b[36m[后端]\x1b[0m', tailLines: backendTail, verbose: VERBOSE });
  attachOutput(frontend.stdout, { logFile: frontendLog, prefix: '\x1b[35m[前端]\x1b[0m', tailLines: frontendTail, verbose: VERBOSE });
  attachOutput(frontend.stderr, { logFile: frontendLog, prefix: '\x1b[35m[前端]\x1b[0m', tailLines: frontendTail, verbose: VERBOSE });

  let shuttingDown = false;
  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[停止] 正在关闭前端与后端服务...');
    killTree(frontend);
    killTree(backend);
    backendLog.end();
    frontendLog.end();
    process.exit(code);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  if (!VERBOSE) {
    console.log('正在启动服务，请稍候...');
    void waitUntilReady('后端', `http://127.0.0.1:${backendPort}/api/health`, () => shuttingDown);
    void waitUntilReady('前端', 'http://127.0.0.1:5173', () => shuttingDown);
  }

  backend.on('exit', code => {
    if (!shuttingDown) {
      console.error(`\n[后端异常退出] 退出码 ${code ?? 0}，最近日志：`);
      for (const line of backendTail.slice(-10)) console.error(`  ${line}`);
      console.error(`完整日志见：${backendLogPath}`);
      shutdown(code || 1);
    }
  });
  frontend.on('exit', code => {
    if (!shuttingDown) {
      console.error(`\n[前端异常退出] 退出码 ${code ?? 0}，最近日志：`);
      for (const line of frontendTail.slice(-10)) console.error(`  ${line}`);
      console.error(`完整日志见：${frontendLogPath}`);
      shutdown(code || 1);
    }
  });
}

main();
