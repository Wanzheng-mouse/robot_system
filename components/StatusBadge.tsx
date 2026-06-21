import React from 'react';
import { TaskStatus } from '../hooks/useTaskLogic';

/**
 * 状态徽章：统一渲染 pending/running/paused/completed/failed/cancelled 6 种状态
 * 所有颜色走 var(--*) token，自动适配 dark mode
 */
const STATUS_STYLES: Record<TaskStatus, { color: string; bg: string; dot: string; label: string }> = {
  pending:   { color: 'var(--text-muted)', bg: 'var(--surface)',          dot: 'var(--text-muted)', label: '待执行' },
  running:   { color: 'var(--primary)',     bg: 'var(--primary-bg)',      dot: 'var(--primary)',     label: '执行中' },
  paused:    { color: 'var(--warning)',     bg: 'var(--warning-bg)',      dot: 'var(--warning)',     label: '已暂停' },
  completed: { color: 'var(--success)',     bg: 'var(--success-bg)',      dot: 'var(--success)',     label: '已完成' },
  failed:    { color: 'var(--danger)',      bg: 'var(--danger-bg)',        dot: 'var(--danger)',      label: '已失败' },
  cancelled: { color: 'var(--text-muted)', bg: 'var(--surface)',          dot: 'var(--text-muted)', label: '已取消' }
};

interface StatusBadgeProps {
  status: TaskStatus;
  size?: 'sm' | 'md';
  withDot?: boolean;
}

const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'sm', withDot = true }) => {
  const s = STATUS_STYLES[status] ?? STATUS_STYLES.pending;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-semibold uppercase tracking-wider ${
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
      }`}
      style={{ color: s.color, background: s.bg }}
    >
      {withDot && (
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{ background: s.dot }}
        />
      )}
      {s.label}
    </span>
  );
};

export default StatusBadge;