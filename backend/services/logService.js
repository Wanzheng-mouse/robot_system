/**
 * 统一日志服务
 * 提供标准化的日志写入接口，支持 WebSocket 实时推送
 */

import { WebSocketServer } from 'ws';
import * as logModel from '../db/logModel.js';

class LogService {
  constructor() {
    this.wss = null;
    this.clients = new Set();
  }

  /**
   * 初始化 WebSocket 服务
   * @param {import('http').Server} server - HTTP 服务器实例
   * @param {Function} [validateSession] - 会话校验函数 (req) => Promise<boolean>
   */
  init(server, validateSession) {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '', 'http://localhost');
      if (url.pathname !== '/ws/logs') return;

      // 认证校验：未登录则拒绝 WebSocket 升级
      if (validateSession) {
        validateSession(req).then((ok) => {
          if (!ok) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
          }
          this.wss.handleUpgrade(req, socket, head, (ws) => {
            this.wss.emit('connection', ws, req);
          });
        }).catch(() => {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
        });
      } else {
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.wss.emit('connection', ws, req);
        });
      }
    });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '', 'http://localhost');
      const filter = url.searchParams.get('event_type') || '';
      const subFilter = url.searchParams.get('sub_type') || '';

      console.log('[LogService] WebSocket 客户端连接', { filter, subFilter });

      // 为客户端添加过滤器
      ws._eventTypeFilter = filter ? filter.split(',').map(t => t.trim()) : [];
      ws._subTypeFilter = subFilter ? subFilter.split(',').map(s => s.trim()) : [];

      this.clients.add(ws);

      ws.on('close', () => {
        console.log('[LogService] WebSocket 客户端断开');
        this.clients.delete(ws);
      });

      ws.on('error', (err) => {
        console.error('[LogService] WebSocket 错误:', err.message);
        this.clients.delete(ws);
      });

      // 发送连接成功消息
      ws.send(JSON.stringify({
        type: 'connected',
        message: '日志实时推送已连接',
        timestamp: new Date().toISOString()
      }));
    });

    this.wss.on('error', (err) => {
      console.error('[LogService] WebSocketServer 错误:', err.message);
    });

    console.log('[LogService] WebSocket 日志服务已初始化');
  }

  /**
   * 广播日志到所有 WebSocket 客户端
   * @param {Object} log - 日志对象
   */
  broadcast(log) {
    if (!this.wss || this.clients.size === 0) return;

    const message = JSON.stringify({
      type: 'log',
      data: log
    });

    for (const client of this.clients) {
      if (client.readyState === 1) { // OPEN
        try {
          // 检查 event_type 过滤器
          if (client._eventTypeFilter && client._eventTypeFilter.length > 0) {
            if (!client._eventTypeFilter.includes(log.event_type)) {
              continue;
            }
          }
          // 检查 sub_type 过滤器
          if (client._subTypeFilter && client._subTypeFilter.length > 0) {
            const sub = log.sub_type || 'general';
            if (!client._subTypeFilter.includes(sub)) {
              continue;
            }
          }
          client.send(message);
        } catch (e) {
          console.error('[LogService] 发送 WebSocket 消息失败:', e.message);
        }
      }
    }
  }

  /**
   * 写入一条日志（内部用，请优先使用 writeTyped）
   * @param {Object} data - 日志数据
   */
  async write(data) {
    try {
      const result = await logModel.write(data);

      // 广播到 WebSocket 客户端
      const fullLog = {
        ...result,
        event_type: data.event_type,
        level: data.level,
        category: data.category,
        message: data.message,
        operator: data.operator,
        sub_type: data.sub_type || 'general',
        event_data: data.event_data
      };
      this.broadcast(fullLog);

      return result;
    } catch (error) {
      console.error('[LogService] 写入日志失败:', error);
      throw error;
    }
  }

  /**
   * 统一写入入口：基于注册表校验 sub_type、用 label_zh 作为规范 category
   * 任何写日志的调用方（路由、组件、Python 桥接）都应优先使用本方法
   *
   * @param {Object} opts
   * @param {string} opts.event_type
   * @param {string} [opts.sub_type='general']
   * @param {string} [opts.level]        - 缺省时从注册表 default_level 取
   * @param {string} [opts.category]     - 缺省时从注册表 label_zh 取
   * @param {string} opts.message
   * @param {string} [opts.operator]
   * @param {Object} [opts.event_data]
   */
  async writeTyped(opts) {
    const opts0 = opts || {};
    const {
      event_type,
      sub_type: requestedSub = 'general',
      message,
      operator,
      event_data = {}
    } = opts0;

    if (!event_type) {
      throw new Error('[writeTyped] event_type is required');
    }

    // 查询注册表以做规范化（失败/缺注册表时静默降级）
    let resolved = {
      sub_type: requestedSub,
      label_zh: opts0.category || '其他',
      default_level: opts0.level || 'info'
    };
    try {
      const subs = await logModel.getSubTypes(event_type);
      const hit = subs.find(s => s.sub_type === requestedSub);
      if (hit) {
        resolved = hit;
      } else {
        const gen = subs.find(s => s.sub_type === 'general');
        if (gen) {
          resolved = { ...gen, sub_type: 'general' };
        }
      }
    } catch (_) { /* 忽略 */ }

    return this.write({
      event_type,
      sub_type: resolved.sub_type,
      level: opts0.level || resolved.default_level || 'info',
      category: opts0.category || resolved.label_zh || '其他',
      message,
      operator: operator || 'system',
      event_data,
      algo_name: opts0.algo_name,
      algo_mode: opts0.algo_mode,
      algo_result: opts0.algo_result,
      algo_metric: opts0.algo_metric,
      algo_image: opts0.algo_image
    });
  }

  /**
   * 写入算法结果日志
   */
  async writeAlgorithmResult(data) {
    return this.writeTyped({
      event_type: 'algorithm',
      sub_type: data.sub_type || 'result',
      level: data.level || 'info',
      category: data.category,
      message: data.message || data.result || '',
      operator: data.operator || 'system',
      event_data: {
        algo_name: data.algo_name || data.category || '',
        algo_mode: data.mode || '',
        algo_result: data.result || '',
        algo_metric: data.metric || '',
        ...(data.event_data || {})
      },
      algo_name: data.algo_name,
      algo_mode: data.mode,
      algo_result: data.result,
      algo_metric: data.metric,
      algo_image: data.img_base64
    });
  }

  /**
   * 写入系统日志
   */
  async writeSystem(level, category, message, event_data = {}, sub_type = 'system') {
    return this.writeTyped({
      event_type: 'system',
      sub_type,
      level,
      category,
      message,
      operator: 'system',
      event_data
    });
  }

  /**
   * 写入机械臂日志
   */
  async writeRobot(level, action, message, robotInfo = {}, result = {}) {
    return this.writeTyped({
      event_type: 'robot',
      sub_type: 'control',
      level,
      message,
      operator: robotInfo.operator || 'system',
      event_data: {
        action,
        robot_ip: robotInfo.ip || '',
        ...result
      }
    });
  }

  /**
   * 写入任务日志
   */
  async writeTask(level, taskId, action, message, taskInfo = {}) {
    return this.writeTyped({
      event_type: 'task',
      sub_type: 'manage',
      level,
      message,
      operator: taskInfo.operator || 'system',
      event_data: {
        task_id: taskId,
        action,
        ...taskInfo
      }
    });
  }

  /**
   * 写入用户操作日志
   */
  async writeUser(action, message, username, userInfo = {}) {
    return this.writeTyped({
      event_type: 'user',
      sub_type: 'operate',
      level: 'info',
      message,
      operator: username,
      event_data: {
        action,
        ...userInfo
      }
    });
  }

  /**
   * 写入告警日志
   */
  async writeAlarm(level, alarmType, message, alarmInfo = {}) {
    return this.writeTyped({
      event_type: 'alarm',
      sub_type: 'fault',
      level: level || 'warn',
      category: alarmType,
      message,
      operator: 'system',
      event_data: alarmInfo
    });
  }

  /**
   * 优雅关停：关闭所有 WebSocket 客户端连接
   */
  shutdown() {
    console.log('[LogService] 开始关停...');
    this.clients?.forEach((ws) => {
      try { ws.close(); } catch { /* ignore */ }
    });
    this.clients?.clear();
    this.wss?.close();
    console.log('[LogService] 已关停');
  }
}

// 导出单例
export const logService = new LogService();
export default logService;
