import type { LogEntry } from '../../hooks/useLogLogic';

/**
 * 根据日志条目生成简短标题，用于列表项展示。
 * 优先级：event_data.taskName → algo_name → event_type 映射 → category。
 */
export const buildTitle = (entry: LogEntry): string => {
  const taskName = entry.event_data?.taskName;
  if (typeof taskName === 'string' && taskName.trim()) {
    return `任务：${taskName}`;
  }
  if (entry.algo_name) {
    return `算法：${entry.algo_name}`;
  }
  if (entry.event_type === 'alarm') {
    return '设备告警';
  }
  if (entry.event_type === 'task') {
    return '任务事件';
  }
  if (entry.event_type === 'algorithm') {
    return '算法事件';
  }
  if (entry.event_type === 'robot') {
    return '机械臂事件';
  }
  return entry.category || '系统事件';
};

/**
 * 相对时间格式化（zh-CN）。
 *  < 1 min  → "刚刚"
 *  < 1 h    → "X 分钟前"
 *  < 1 day  → "X 小时前"
 *  < 7 day  → "X 天前"
 *  ≥ 7 day  → "M-D HH:mm"
 */
export const formatRelativeTime = (iso: string): string => {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '--';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};
