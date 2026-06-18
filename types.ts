
export type TabKey = 'monitor' | 'teach' | 'config' | 'task' | 'log';

export type ConfigSubKey = 'param' | 'model' | 'algorithm' | 'template';

// 阶段 3 引入：相机相关共享类型 + 工具函数
// 重新导出以保持向后兼容（外部 import { CameraSource } from './types' 仍可用）
export * from './types/camera';

export type MonitorSubKey = 'video' | 'algorithm';

export interface Task {
  id: string | number;
  name: string;
  type: 'grasp' | 'place' | 'teach' | 'inspect';
  target: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'paused';
  timestamp: Date;
  result?: string;
  error_msg?: string;
  progress?: number;
  priority?: 'high' | 'normal' | 'low';
}

export interface LogEntry {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  timestamp: string;
  category: string;
}

export type RoleType = 'admin' | 'operator' | 'engineer';

export type SystemMode = 'PRODUCTION' | 'MAINTENANCE';

export interface User {
  userId: number;        // 后端会话关联键(v2.1.0 改密后端引入,无值时 fallback -1)
  username: string;
  displayName: string;
  role: RoleType;
}
