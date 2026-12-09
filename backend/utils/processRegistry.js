import { spawnSync } from 'child_process';

/**
 * Python 子进程注册表
 *
 * 目标：
 *  - 记录所有由后端派生的 Python 子进程
 *  - 超时/退出时清理整个进程树（Windows 用 taskkill /T /F）
 *  - 服务退出时统一回收，避免孤儿进程占用相机/GPU
 */
const children = new Set();

export function trackProcess(proc) {
  if (!proc) return proc;
  children.add(proc);
  const cleanup = () => children.delete(proc);
  proc.once('exit', cleanup);
  proc.once('close', cleanup);
  proc.once('error', cleanup);
  return proc;
}

export function killProcessTree(proc, signal = 'SIGKILL') {
  if (!proc) return;
  try {
    if (process.platform === 'win32' && proc.pid) {
      spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
    } else if (proc.pid) {
      try {
        process.kill(-proc.pid, signal);
      } catch {
        proc.kill(signal);
      }
    } else {
      proc.kill(signal);
    }
  } catch {
    /* 进程可能已退出 */
  }
}

export function killAllProcesses() {
  for (const proc of [...children]) {
    killProcessTree(proc);
  }
  children.clear();
}

export function activeProcessCount() {
  return children.size;
}
