
export type TabKey = 'dashboard' | 'monitor' | 'trace' | 'teach' | 'config' | 'task' | 'log' | 'maintenance' | 'flow' | 'workpieces' | 'recipes';

export type ConfigSubKey = 'param' | 'model' | 'algorithm' | 'template' | 'calibration';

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
