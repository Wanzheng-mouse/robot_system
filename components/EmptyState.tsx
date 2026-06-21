import React from 'react';
import { Package, Clock, Activity, XCircle, Inbox } from 'lucide-react';

type EmptyType = 'all' | 'pending' | 'running' | 'completed' | 'failed';

interface EmptyStateProps {
  type: EmptyType;
  onCreate?: () => void;
  isAdmin?: boolean;
}

interface EmptyConfig {
  Icon: typeof Package;
  title: string;
  desc: string;
  showCTA?: boolean;
}

const CONFIGS: Record<EmptyType, EmptyConfig> = {
  all:       { Icon: Package,  title: '暂无任务',         desc: '创建新任务开始使用',   showCTA: true  },
  pending:   { Icon: Clock,    title: '暂无待执行任务',   desc: '所有任务都已被处理' },
  running:   { Icon: Activity, title: '暂无运行中任务',   desc: '当前没有正在执行的任务' },
  completed: { Icon: Inbox,    title: '暂无已完成任务',   desc: '完成的任务会显示在这里' },
  failed:    { Icon: XCircle,  title: '全部正常运行',     desc: '没有失败或取消的任务' }
};

const EmptyState: React.FC<EmptyStateProps> = ({ type, onCreate, isAdmin }) => {
  const c: EmptyConfig = CONFIGS[type] ?? CONFIGS.all;
  const Icon = c.Icon;
  return (
    <div className="py-16 text-center">
      <div className="w-14 h-14 bg-slate-50 dark:bg-slate-800 rounded-2xl flex items-center justify-center mx-auto mb-4">
        <Icon size={28} className="text-slate-300 dark:text-slate-600" />
      </div>
      <p className="text-slate-500 dark:text-slate-400 font-semibold text-sm mb-1">{c.title}</p>
      <p className="text-slate-400 dark:text-slate-500 text-xs">{c.desc}</p>
      {c.showCTA && isAdmin && onCreate && (
        <button
          onClick={onCreate}
          className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold transition-colors hover:opacity-80"
          style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
        >
          创建一个任务
        </button>
      )}
    </div>
  );
};

export default EmptyState;