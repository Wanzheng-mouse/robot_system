
export type TabKey = 'monitor' | 'teach' | 'config' | 'task' | 'log';

export type ConfigSubKey = 'param' | 'model' | 'algorithm' | 'template' | 'user';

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
  username: string;
  displayName: string;
  role: RoleType;
}
