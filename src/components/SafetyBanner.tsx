import React from 'react';
import { AlertOctagon, AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { RoleType } from '../types';
import type { RobotAlarm } from '../hooks/useRobotSafety';

interface SafetyBannerProps {
  estop: boolean;
  connected: boolean | null;
  alarm: RobotAlarm | null;
  userRole: RoleType;
  onResetEstop: () => void;
  onClearAlarm: () => void;
  onRetry: () => void;
}

const SafetyBanner: React.FC<SafetyBannerProps> = ({
  estop,
  connected,
  alarm,
  userRole,
  onResetEstop,
  onClearAlarm,
  onRetry
}) => {
  const canOperate = userRole === 'admin' || userRole === 'engineer';

  if (estop) {
    return (
      <div className="mx-4 mt-3 rounded-[20px] border border-rose-200/80 bg-rose-50/75 backdrop-blur-xl shadow-lg shadow-rose-500/10 px-5 py-3 flex flex-wrap items-center gap-3 text-rose-700" role="alert">
        <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
          <AlertOctagon size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">急停已触发 · 运动功能已锁定</p>
          <p className="text-xs text-rose-500 mt-0.5">
            所有运动指令将被拒绝。硬件急停需要物理复位；软件急停可由管理员复位后恢复。
          </p>
        </div>
        {canOperate && (
          <button
            onClick={onResetEstop}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-black hover:bg-rose-700 transition-all"
          >
            <RotateCcw size={13} /> 复位急停
          </button>
        )}
      </div>
    );
  }

  if (alarm) {
    const critical = alarm.level !== 'warning';
    return (
      <div
        className={`mx-4 mt-3 rounded-[20px] border backdrop-blur-xl shadow-lg px-5 py-3 flex flex-wrap items-center gap-3 ${
          critical
            ? 'border-rose-200/80 bg-rose-50/75 text-rose-700 shadow-rose-500/10'
            : 'border-amber-200/80 bg-amber-50/75 text-amber-700 shadow-amber-500/10'
        }`}
        role="alert"
      >
        <div className={`w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 ${critical ? 'bg-rose-600' : 'bg-amber-500'}`}>
          {critical ? <AlertOctagon size={18} /> : <AlertTriangle size={18} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">{alarm.message}</p>
          <p className="text-[10px] font-mono opacity-70 mt-0.5">
            {alarm.code} · {new Date(alarm.ts).toLocaleTimeString('zh-CN')}
          </p>
        </div>
        <button
          onClick={onRetry}
          className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/70 border border-black/10 text-xs font-black hover:bg-white transition-all"
        >
          <RefreshCw size={13} /> 重试
        </button>
        <button
          onClick={onClearAlarm}
          className="p-2 rounded-lg hover:bg-black/5 transition-colors"
          aria-label="关闭告警"
        >
          <X size={15} />
        </button>
      </div>
    );
  }

  if (connected === false) {
    return (
      <div className="mx-4 mt-3 rounded-[20px] border border-amber-200/80 bg-amber-50/75 backdrop-blur-xl shadow-lg shadow-amber-500/10 px-5 py-3 flex flex-wrap items-center gap-3 text-amber-700" role="alert">
        <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
          <AlertTriangle size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">机械臂离线 · 运动功能已锁定</p>
          <p className="text-xs text-amber-600 mt-0.5">当前仅可查看状态，检查网络/急停/配置中心 IP 后重试。</p>
        </div>
        <button
          onClick={onRetry}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/80 border border-amber-200 text-xs font-black hover:bg-white transition-all"
        >
          <RefreshCw size={13} /> 重试连接
        </button>
      </div>
    );
  }

  return null;
};

export default SafetyBanner;
