import React from 'react';
import { TaskPriority } from '../hooks/useTaskLogic';

/**
 * 优先级徽章：high / normal / low
 * high 走 danger 语义；normal/low 走 muted（视觉上不抢眼）
 */
const STYLES: Record<TaskPriority, { color: string; bg: string; label: string }> = {
  high:   { color: 'var(--danger)',     bg: 'var(--danger-bg)',  label: '高优先' },
  normal: { color: 'var(--text-muted)', bg: 'var(--surface)',    label: '普通' },
  low:    { color: 'var(--text-muted)', bg: 'var(--surface)',    label: '低优先' }
};

const PriorityBadge: React.FC<{ priority: TaskPriority }> = ({ priority }) => {
  const s = STYLES[priority] ?? STYLES.normal;
  return (
    <span
      className="px-1.5 py-0.5 rounded text-xs font-semibold"
      style={{ color: s.color, background: s.bg }}
    >
      {s.label}
    </span>
  );
};

export default PriorityBadge;