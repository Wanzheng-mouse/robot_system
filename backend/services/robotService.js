import { spawn } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

import { PYTHON_CMD } from '../utils/pythonEnv.js';
import { trackProcess, killProcessTree } from '../utils/processRegistry.js';
import * as configModel from '../db/configModel.js';
import * as logModel from '../db/logModel.js';
import { assertMotionAllowed, activeRunModes } from './executionMode.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DAEMON_SCRIPT = path.resolve(__dirname, '../../robot/daemon/robot_daemon.py');

const PRIORITY = { estop: 0, cancel: 1, query: 2, motion: 3, io: 4 };
const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const UNCONFIRMED_COMMAND_ERRORS = new Set(['ROBOT_TIMEOUT', 'ROBOT_UNCONFIRMED']);
const SAFETY_ACTIONS = new Set(['cancel', 'emergency_stop', 'reset_estop', 'status', 'connect']);

export class RobotService {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.stopping = false;
    this.pending = new Map();
    this.queue = [];
    this.sequence = 0;
    this.inFlight = null;
    this.lastState = null;
    this.lastStateSampleAt = null;
    this.lastStateAt = 0;
    this.hello = null;
    this.wss = null;
    this.clients = new Set();
    this.restartTimer = null;
    this.restartDelay = 1000;
    this.watchdogTimer = null;
    this.estopPending = false;
    this.watchdogSec = 10;
    this.commandResults = new Map();
    this.commandInflight = new Map();
    this.queueFrozen = false;
    this.sentCommands = 0;
    this.sentByAction = Object.create(null);
    this.simulated = process.env.IPRIS_ROBOT_SIM === '1';
  }

  isReady() {
    return Boolean(this.proc && this.ready && !this.stopping);
  }

  getState() {
    if (!this.lastState) return null;
    // ts 只能是守护进程状态帧顶层时间；缺失时保持 null，不用接收时间冒充。
    return {
      ...this.lastState,
      ts: this.lastStateSampleAt,
      receivedAt: this.lastStateAt,
      clock: this.lastStateSampleAt ? 'utc' : null
    };
  }

  async init(server) {
    this.stopping = false;
    await this.start();
    if (server) this.attachWebSocket(server);
    this.startWatchdog();
  }

  async start() {
    if (this.proc || this.stopping) return;
    const ip = await configModel.getRobotIp().catch(() => process.env.ROBOT_IP || '192.168.58.4');

    let proc;
    try {
      proc = spawn(PYTHON_CMD, ['-u', DAEMON_SCRIPT, '--ip', String(ip), '--state-hz', '5'], {
        cwd: path.resolve(__dirname, '../..'),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          IPRIS_ROBOT_SIM: this.simulated ? '1' : '0'
        }
      });
      trackProcess(proc);
    } catch (err) {
      console.error('[RobotService] 无法启动守护进程:', err.message);
      return;
    }

    this.proc = proc;
    this.ready = true;
    this.lastState = null;
    // 启动宽限：Python 导入 Robot.py/torch 可能超过 2s，不能让它刚启动就被看门狗判定失联
    this.lastStateAt = Date.now();
    console.log(`[RobotService] 守护进程已启动 (pid=${proc.pid}, ip=${ip}, simulated=${this.simulated})`);
    // 把配置中心的安全参数下发给 daemon（软限位/工作空间/断连与碰撞策略）
    this.applySafetyConfig().catch((err) => {
      console.warn('[RobotService] 应用安全配置失败:', err.message);
    });

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => this.handleLine(line));

    proc.stderr.on('data', (data) => {
      const text = data.toString('utf-8').trim();
      if (text) console.log('[RobotDaemon]', text.slice(0, 800));
    });

    proc.on('error', (err) => {
      console.error('[RobotService] 守护进程错误:', err.message);
    });

    proc.on('close', (code) => this.handleDaemonClose(code, proc));
  }

  handleDaemonClose(code = null, closedProc = null) {
    if (closedProc && this.proc !== closedProc) {
      // 已被 stopDaemon() 主动替换的旧进程退出，不触发崩溃告警
      return;
    }
    console.warn(`[RobotService] 守护进程退出 (code=${code})`);
    this.ready = false;
    this.proc = null;
    this.inFlight = null;
    this.freezeQueue();
    this.rejectAll(Object.assign(new Error('机器人守护进程已退出，在途命令结果未知'), {
      code: 'ROBOT_UNCONFIRMED'
    }));
    this.broadcastOffline();
    this.emitAlarm('ROBOT_DAEMON_DOWN', '机器人守护进程退出，运动功能已锁定', 'critical');
    if (!this.stopping) this.scheduleRestart();
  }

  handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      console.warn('[RobotService] 忽略非 JSON 输出:', line.slice(0, 200));
      return;
    }

    if (msg.type === 'state') {
      this.lastState = msg.data || null;
      // 守护进程状态帧顶层 ts 是机器人状态采样时刻，不能用接收时间代替。
      this.lastStateSampleAt = typeof msg.ts === 'string' && msg.ts ? msg.ts : null;
      this.lastStateAt = Date.now();
      this.restartDelay = 1000;
      this.broadcast({ type: 'state', ts: this.lastStateSampleAt, payload: this.lastState });
      return;
    }

    if (msg.type === 'hello') {
      this.hello = msg.data;
      console.log('[RobotService] daemon hello:', msg.data);
      return;
    }

    if (msg.type === 'fatal') {
      console.error('[RobotService] daemon fatal:', msg.message);
      return;
    }

    if (msg.type === 'response') {
      const task = this.pending.get(msg.id);
      if (!task) return; // 超时/取消后的迟到响应
      this.pending.delete(msg.id);
      if (task.timer) clearTimeout(task.timer);

      if (msg.ok) {
        task.resolve(msg.data || {});
      } else {
        const error = new Error(msg.error?.message || msg.data?.message || '机器人命令失败');
        error.code = msg.error?.code || 'ROBOT_ERROR';
        error.data = msg.data;
        task.reject(error);
      }

      if (this.inFlight?.id === msg.id) {
        this.inFlight = null;
        this.pump();
      }
      return;
    }

    if (msg.type === 'alarm') {
      const alarm = {
        code: msg.code || 'ROBOT_ALARM',
        message: msg.message || '机器人安全告警',
        level: msg.level || 'critical',
        ts: msg.ts || new Date().toISOString()
      };
      console.warn('[RobotService] 安全告警:', alarm);
      this.broadcast({ type: 'alarm', ts: alarm.ts, payload: alarm });
      logModel.write({
        event_type: 'alarm',
        level: alarm.level === 'warning' ? 'warn' : 'error',
        category: '安全',
        message: alarm.message,
        operator: 'robot',
        event_data: { code: alarm.code, level: alarm.level }
      }).catch((err) => console.warn('[RobotService] 写安全日志失败:', err.message));
      return;
    }

    if (msg.type === 'log') {
      console.log('[RobotDaemon]', msg.message);
    }
  }

  emitAlarm(code, message, level = 'critical') {
    const alarm = { code, message, level, ts: new Date().toISOString() };
    this.broadcast({ type: 'alarm', ts: alarm.ts, payload: alarm });
    logModel.write({
      event_type: 'alarm',
      level: level === 'warning' ? 'warn' : 'error',
      category: '安全',
      message,
      operator: 'robot',
      event_data: { code, level }
    }).catch(() => {});
  }

  async applySafetyConfig() {
    try {
      const cfg = await configModel.getConfig();
      const safety = cfg.data?.safety || {};
      this.watchdogSec = Math.max(3, Number(safety.watchdogSec) || 10);
      if (!this.isReady()) return;
      await this.execute('set_safety', {
        softLimitEnabled: safety.softLimitEnabled !== false,
        jointLimitDeg: Number(safety.jointLimitDeg) || 175,
        workspace: {
          min: [
            Number(safety.workspaceXMin ?? 0),
            Number(safety.workspaceYMin ?? -600),
            Number(safety.workspaceZMin ?? -200)
          ],
          max: [
            Number(safety.workspaceXMax ?? 1000),
            Number(safety.workspaceYMax ?? 600),
            Number(safety.workspaceZMax ?? 1000)
          ]
        },
        disconnectPolicy: safety.disconnectPolicy || 'stop',
        collisionAction: safety.collisionAction || 'stop',
        emergencyStopEnabled: safety.emergencyStopEnabled !== false
      }, { timeoutMs: 10000, priority: 'query' });
    } catch (err) {
      console.warn('[RobotService] 应用安全配置失败:', err.message);
    }
  }

  scheduleRestart() {
    if (this.stopping || this.restartTimer || this.proc) return;
    const delay = this.restartDelay;
    console.log(`[RobotService] ${delay}ms 后重启守护进程...`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, delay);
    this.restartDelay = Math.min(30000, this.restartDelay * 2);
  }

  startWatchdog() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (!this.proc || this.stopping) return;
      const age = this.lastStateAt ? Date.now() - this.lastStateAt : Infinity;
      if (age > Math.max(3, this.watchdogSec) * 1000) {
        console.warn('[RobotService] 状态心跳超时，重启守护进程');
        this.emitAlarm('ROBOT_WATCHDOG', `状态心跳超过 ${this.watchdogSec}s，正在重启机器人服务`, 'critical');
        this.restart();
      }
    }, 2000);
  }

  pruneCommandResults() {
    const ttl = num(process.env.IPRIS_COMMAND_DEDUPE_TTL_MS, 10 * 60_000);
    const now = Date.now();
    for (const [key, entry] of this.commandResults) {
      // 未确认命令不会因 TTL 自动消失，必须由人工确认解除。
      if (entry.status !== 'unknown' && now - entry.at > ttl) this.commandResults.delete(key);
    }
  }

  freezeQueue() {
    this.queueFrozen = true;
  }

  unfreezeIfSafe() {
    if (this.unconfirmedCommands().length === 0) this.queueFrozen = false;
  }

  commandStats() {
    return {
      sentCommands: this.sentCommands,
      sentByAction: { ...this.sentByAction },
      queueLength: this.queue.length,
      inflight: Boolean(this.inFlight),
      knownResults: this.commandResults.size,
      unconfirmed: this.unconfirmedCommands().length,
      queueFrozen: this.queueFrozen
    };
  }

  getCommandStatus(commandId) {
    if (!commandId) return null;
    this.pruneCommandResults();
    if (this.commandInflight.has(commandId)) return { status: 'inflight' };
    const entry = this.commandResults.get(commandId);
    return entry ? { status: entry.status, at: entry.at, value: entry.value ?? null } : null;
  }

  unconfirmedCommands() {
    return [...this.commandResults.entries()]
      .filter(([, entry]) => entry.status === 'unknown')
      .map(([commandId, entry]) => ({ commandId, at: entry.at }));
  }

  confirmCommand(commandId, status) {
    const entry = this.commandResults.get(commandId);
    if (!entry || entry.status !== 'unknown') return false;
    this.commandResults.set(commandId, {
      ...entry, status: status === 'succeeded' ? 'confirmed_succeeded' : 'confirmed_failed',
      confirmedAt: Date.now()
    });
    // 解冻由路由在持久化状态确认无未知命令后统一决定。
    return true;
  }

  /** 入队执行命令；commandId 相同且未确认时不重发，已成功时复用结果 */
  execute(action, params = {}, {
    timeoutMs = 60000, priority = 'motion', executionMode, runId, commandId
  } = {}) {
    if (commandId) {
      this.pruneCommandResults();
      const inflight = this.commandInflight.get(commandId);
      if (inflight) return inflight;
      const cached = this.commandResults.get(commandId);
      if (cached?.status === 'unknown') {
        return Promise.reject(Object.assign(
          new Error('运动命令结果未确认，禁止重发；请先确认设备实际状态'),
          { code: 'ROBOT_UNCONFIRMED', commandId }
        ));
      }
      if (cached?.status === 'succeeded') return Promise.resolve(cached.value);
    }
    if (!this.isReady()) {
      return Promise.reject(Object.assign(new Error('机器人服务未就绪'), { code: 'ROBOT_SERVICE_NOT_READY' }));
    }
    const explicitModes = executionMode === undefined || executionMode === null ? [] : [executionMode];
    try {
      assertMotionAllowed(action, {
        executionModes: [...activeRunModes(), ...explicitModes],
        simulated: Boolean(this.lastState?.simulated)
      });
    } catch (error) {
      return Promise.reject(error);
    }
    const id = commandId || crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      this.sequence += 1;
      const task = {
        id,
        action,
        params,
        resolve,
        reject,
        timeoutMs,
        priority: PRIORITY[priority] ?? PRIORITY.motion,
        seq: this.sequence,
        timer: null,
        // 只保存显式传入的模式；活动 run 在发送前重新读取，避免用过期的入队上下文。
        explicitModes
      };
      this.queue.push(task);
      this.pump();
    });
    if (commandId) {
      this.commandInflight.set(commandId, promise);
      promise.then(value => {
        this.commandInflight.delete(commandId);
        this.commandResults.set(commandId, { status: 'succeeded', value, at: Date.now() });
      }, error => {
        this.commandInflight.delete(commandId);
        const status = UNCONFIRMED_COMMAND_ERRORS.has(error?.code) ? 'unknown' : 'failed';
        this.commandResults.set(commandId, {
          status, at: Date.now(), error: error?.message || '命令失败',
          code: error?.code || 'ROBOT_COMMAND_FAILED'
        });
      });
    }
    return promise;
  }

  checkDispatch(task) {
    try {
      // 发送前重新读取活动 run：排队期间新建的 validation run 也必须拦住旧命令。
      assertMotionAllowed(task.action, {
        executionModes: [...activeRunModes(), ...(task.explicitModes ?? [])],
        simulated: Boolean(this.lastState?.simulated)
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  }

  pump() {
    if (!this.isReady() || this.inFlight || this.estopPending) return;
    while (this.queue.length > 0) {
      this.queue.sort((a, b) => (a.priority - b.priority) || (a.seq - b.seq));
      const task = this.queue.shift();
      if (this.queueFrozen && !SAFETY_ACTIONS.has(task.action)) {
        task.reject(Object.assign(new Error('存在未确认运动命令，队列已冻结'), {
          code: 'ROBOT_QUEUE_FROZEN', commandId: task.id
        }));
        continue;
      }
      const allowed = this.checkDispatch(task);
      if (!allowed.ok) {
        task.reject(allowed.error);
        continue;
      }
      this.inFlight = task;

      task.timer = setTimeout(() => {
        if (this.pending.get(task.id) !== task) return;
        this.pending.delete(task.id);
        const err = Object.assign(new Error(`机器人命令超时 (${task.timeoutMs / 1000}s)`), { code: 'ROBOT_TIMEOUT', commandId: task.id });
        this.freezeQueue();
        task.reject(err);
        if (this.inFlight?.id === task.id) this.inFlight = null;
        this.sendRaw({ id: crypto.randomUUID(), action: 'cancel', params: {} });
        this.pump();
      }, task.timeoutMs);

      this.pending.set(task.id, task);
      this.sendRaw({ id: task.id, action: task.action, params: task.params });
      return;
    }
  }

  sendRaw(payload) {
    if (!this.proc?.stdin || this.proc.killed) return false;
    try {
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
      this.sentCommands += 1;
      const action = payload?.action || 'unknown';
      this.sentByAction[action] = (this.sentByAction[action] || 0) + 1;
      return true;
    } catch (err) {
      console.error('[RobotService] 写入守护进程失败:', err.message);
      return false;
    }
  }

  rejectQueue(code, message) {
    for (const task of this.queue) {
      if (task.timer) clearTimeout(task.timer);
      task.reject(Object.assign(new Error(message), { code }));
    }
    this.queue = [];
  }

  async emergencyStop() {
    if (!this.isReady()) {
      throw Object.assign(new Error('机器人服务未就绪'), { code: 'ROBOT_SERVICE_NOT_READY' });
    }
    // 急停优先：清空未下发的运动队列
    this.rejectQueue('ROBOT_ESTOPPED', '急停已触发，排队命令已取消');
    this.estopPending = true;
    const id = crypto.randomUUID();
    const promise = new Promise((resolve, reject) => {
      const task = { id, resolve, reject, timer: null };
      task.timer = setTimeout(() => {
        this.pending.delete(id);
        this.estopPending = false;
        this.pump();
        reject(Object.assign(new Error('急停超时'), { code: 'ROBOT_TIMEOUT' }));
      }, 15000);
      this.pending.set(id, task);
    });
    this.sendRaw({ id, action: 'emergency_stop', params: {} });
    try {
      const data = await promise;
      this.emitAlarm('ESTOP_TRIGGERED', data.message || '急停已触发', 'critical');
      return data;
    } finally {
      this.estopPending = false;
      this.pump();
    }
  }

  async resetEstop() {
    return this.execute('reset_estop', {}, { timeoutMs: 10000, priority: 'estop' });
  }

  async cancelCurrent() {
    // 清空尚未下发的队列
    this.rejectQueue('ROBOT_CANCELLED', '已取消排队命令');
    const target = this.inFlight;
    if (target) {
      const task = this.pending.get(target.id);
      if (task) {
        this.pending.delete(target.id);
        if (task.timer) clearTimeout(task.timer);
        task.reject(Object.assign(new Error('已取消'), { code: 'ROBOT_CANCELLED' }));
      }
      this.inFlight = null;
    }
    const id = crypto.randomUUID();
    const cancelPromise = new Promise((resolve, reject) => {
      const task = {
        id,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.pending.delete(id);
          reject(Object.assign(new Error('取消请求超时'), { code: 'ROBOT_TIMEOUT' }));
        }, 5000)
      };
      this.pending.set(id, task);
    });
    this.sendRaw({ id, action: 'cancel', params: {} });
    try {
      await cancelPromise;
    } catch {
      /* 忽略取消指令本身的错误 */
    }
    this.pump();
    return { success: true, message: '已请求取消当前运动' };
  }

  async requestConnect() {
    try {
      const data = await this.execute('connect', {}, { timeoutMs: 20000, priority: 'query' });
      return {
        success: Boolean(data.success),
        connected: Boolean(data.connected),
        message: data.message || ''
      };
    } catch (err) {
      return { success: false, connected: false, message: err.message };
    }
  }

  async getStatus() {
    if (this.lastState) {
      const connected = Boolean(this.lastState.connected);
      return {
        success: connected,
        connected,
        estop: Boolean(this.lastState.estop),
        simulated: Boolean(this.lastState.simulated),
        message: connected ? 'Robot is connected' : 'Robot is not connected'
      };
    }
    if (!this.isReady()) {
      return { success: false, connected: false, message: '机器人服务未启动' };
    }
    try {
      const data = await this.execute('status', {}, { timeoutMs: 10000, priority: 'query' });
      return {
        success: Boolean(data.connected),
        connected: Boolean(data.connected),
        estop: Boolean(data.estop),
        message: data.message || ''
      };
    } catch (err) {
      return { success: false, connected: false, message: err.message };
    }
  }

  async getJoints() {
    if (this.lastState?.joints?.length === 6) {
      return { success: true, joints: this.lastState.joints, message: '状态推送' };
    }
    try {
      const data = await this.execute('joints', {}, { timeoutMs: 12000, priority: 'query' });
      return { success: Boolean(data.success), joints: data.joints || [], message: data.message || '' };
    } catch (err) {
      return { success: false, joints: [], message: err.message };
    }
  }

  async getTcp() {
    if (this.lastState?.tcp?.length === 6) {
      return { success: true, pose: this.lastState.tcp, message: '状态推送' };
    }
    try {
      const data = await this.execute('tcp', {}, { timeoutMs: 12000, priority: 'query' });
      return { success: Boolean(data.success), pose: data.pose || [], message: data.message || '' };
    } catch (err) {
      return { success: false, pose: [], message: err.message };
    }
  }

  attachWebSocket(server) {
    this.wss = new WebSocketServer({ noServer: true });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.pathname !== '/ws/robot') return;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws) => {
      this.clients.add(ws);
      ws.send(JSON.stringify({
        type: 'hello',
        payload: { hello: this.hello, state: this.lastState }
      }));
      if (this.lastState) {
        ws.send(JSON.stringify({
          type: 'state',
          ts: new Date(this.lastStateAt).toISOString(),
          payload: this.lastState
        }));
      }
      ws.on('close', () => this.clients.delete(ws));
      ws.on('error', () => this.clients.delete(ws));
    });
  }

  broadcast(message) {
    const text = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try { client.send(text); } catch { /* ignore */ }
      }
    }
  }

  broadcastOffline() {
    this.lastState = {
      ...(this.lastState || {}),
      connected: false,
      estop: Boolean(this.lastState?.estop),
      joints: [],
      tcp: []
    };
    this.lastStateAt = Date.now();
    this.broadcast({ type: 'state', ts: new Date().toISOString(), payload: this.lastState });
  }

  rejectAll(error) {
    for (const [id, task] of this.pending) {
      if (task.timer) clearTimeout(task.timer);
      task.reject(error);
      this.pending.delete(id);
    }
    this.queue = [];
  }

  stopDaemon() {
    if (!this.proc) return;
    const proc = this.proc;
    const hadUnfinished = Boolean(this.inFlight && !SAFETY_ACTIONS.has(this.inFlight.action))
      || this.pending.size > 0
      || this.unconfirmedCommands().length > 0;
    this.ready = false;
    this.proc = null;
    this.inFlight = null;
    // 仅在存在在途或未确认命令时冻结队列；空载主动重启（如切换仿真/应用 IP）不误冻结
    if (hadUnfinished) {
      this.freezeQueue();
    }
    this.rejectAll(Object.assign(new Error('机器人服务已停止，在途命令结果未知'), {
      code: 'ROBOT_UNCONFIRMED'
    }));
    try {
      proc.stdin.write(`${JSON.stringify({ id: crypto.randomUUID(), action: 'shutdown' })}\n`);
    } catch { /* ignore */ }
    setTimeout(() => killProcessTree(proc), 800);
  }

  async restart() {
    console.log('[RobotService] 重启守护进程...');
    this.stopDaemon();
    this.restartDelay = 1000;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    // 通过 restartTimer 统一管理，避免 close 事件再排一个重复重启
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, 1000);
  }

  async setSimulated(enabled, operator = 'system') {
    if (activeRunModes().length > 0) {
      throw new Error('当前存在运行中的算法任务，禁止切换仿真/真机模式');
    }
    if (this.unconfirmedCommands().length > 0 || this.queueFrozen) {
      throw new Error('存在未确认运动命令，请先人工确认后再切换仿真/真机模式');
    }
    const next = Boolean(enabled);
    if (this.simulated === next && this.isReady() && this.lastState && Boolean(this.lastState.simulated) === next) {
      return {
        success: true,
        simulated: next,
        connected: Boolean(this.lastState.connected),
        estop: Boolean(this.lastState.estop),
        message: next ? '当前已处于仿真机械臂模式' : '当前已处于真实机械臂模式'
      };
    }

    this.simulated = next;
    this.lastState = null;
    logModel.write({
      event_type: 'mode',
      level: 'info',
      category: '安全',
      message: next ? '切换至仿真机械臂模式（仅仿真适配器运行，不驱动真机）' : '切回真实机械臂模式',
      operator,
      event_data: { simulated: next }
    }).catch(() => {});

    await this.restart();

    // 等待新守护进程上报首个与目标模式一致的状态帧（最多约 10 秒）
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (this.lastState && Boolean(this.lastState.simulated) === next) {
        return {
          success: true,
          simulated: next,
          connected: Boolean(this.lastState.connected),
          estop: Boolean(this.lastState.estop),
          message: next
            ? '已启动仿真机械臂模式（所有示教指令仅在仿真适配器中执行，不驱动真机）'
            : (this.lastState.connected ? '已切回真实机械臂模式并连接成功' : '已切回真实机械臂模式（当前真机未连接）')
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    return {
      success: true,
      simulated: next,
      connected: Boolean(this.lastState?.connected),
      estop: Boolean(this.lastState?.estop),
      message: next ? '仿真守护进程正在启动，请稍候查看状态' : '已切换为真机模式，守护进程正在重连'
    };
  }

  async shutdown() {
    this.stopping = true;
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.stopDaemon();
    this.clients.clear();
    if (this.wss) {
      try { this.wss.close(); } catch { /* ignore */ }
      this.wss = null;
    }
  }
}

export const robotService = new RobotService();
