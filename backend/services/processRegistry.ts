import { spawn, ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';

interface RegisteredProcess {
  key: string;
  pid: number;
  child: ChildProcess;
  spawnArgs: string[];
  startedAt: number;
}

class ProcessRegistry {
  private processes: Map<string, RegisteredProcess> = new Map();

  /**
   * 包装 spawn 调用，自动注册到注册中心
   * 用法：const child = processRegistry.spawn('detection', 'python', ['-u', 'detect.py'], { cwd: '...' })
   */
  spawn(
    category: string,
    command: string,
    args: string[] = [],
    options: object = {}
  ): ChildProcess {
    const key = `${category}:${randomUUID().slice(0, 8)}`;
    const child = spawn(command, args, options);

    const entry: RegisteredProcess = {
      key,
      pid: child.pid,
      child,
      spawnArgs: [command, ...args],
      startedAt: Date.now(),
    };

    this.processes.set(key, entry);

    // 进程退出时自动注销
    child.on('exit', () => {
      this.processes.delete(key);
    });

    child.on('error', () => {
      this.processes.delete(key);
    });

    return child;
  }

  /**
   * 手动注销（不杀进程，仅从注册表中移除）
   */
  unregister(key: string): void {
    this.processes.delete(key);
  }

  /**
   * 杀掉所有注册的子进程
   * 策略：先 SIGTERM，等 500ms 后对仍存活的进程 SIGKILL
   * 返回杀除结果摘要
   */
  async killAll(): Promise<{
    totalKilled: number;
    details: { key: string; pid: number; killedBy: 'SIGTERM' | 'SIGKILL' | 'already_dead' }[];
  }> {
    const entries = Array.from(this.processes.values());
    const details: { key: string; pid: number; killedBy: 'SIGTERM' | 'SIGKILL' | 'already_dead' }[] = [];

    if (entries.length === 0) {
      return { totalKilled: 0, details: [] };
    }

    // 第一步：SIGTERM 所有进程
    for (const entry of entries) {
      try {
        if (!entry.child.killed && entry.child.exitCode === null) {
          entry.child.kill('SIGTERM');
          details.push({ key: entry.key, pid: entry.pid, killedBy: 'SIGTERM' });
        } else {
          details.push({ key: entry.key, pid: entry.pid, killedBy: 'already_dead' });
        }
      } catch {
        details.push({ key: entry.key, pid: entry.pid, killedBy: 'already_dead' });
      }
    }

    // 等待 500ms 让进程优雅退出
    await new Promise((resolve) => setTimeout(resolve, 500));

    // 第二步：对仍存活的进程 SIGKILL
    for (const entry of entries) {
      try {
        if (!entry.child.killed && entry.child.exitCode === null) {
          entry.child.kill('SIGKILL');
          const detail = details.find((d) => d.key === entry.key);
          if (detail) detail.killedBy = 'SIGKILL';
        }
      } catch {
        // 进程已不存在，忽略
      }
    }

    // 清空注册表
    this.processes.clear();

    return { totalKilled: details.length, details };
  }

  /**
   * 列出当前所有活跃进程（调试用）
   */
  list(): { key: string; pid: number; spawnArgs: string[]; startedAt: number }[] {
    return Array.from(this.processes.values()).map((e) => ({
      key: e.key,
      pid: e.pid,
      spawnArgs: e.spawnArgs,
      startedAt: e.startedAt,
    }));
  }

  /**
   * 获取活跃进程数量
   */
  count(): number {
    return this.processes.size;
  }
}

// 导出单例
export const processRegistry = new ProcessRegistry();
