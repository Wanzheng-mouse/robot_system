import React from 'react';
import { AlertOctagon, AlertTriangle, Cpu, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { RoleType } from '../types';
import type { RobotAlarm } from '../hooks/useRobotSafety';

interface SafetyBannerProps {
  estop: boolean;
  connected: boolean | null;
  simulated?: boolean;
  simSwitching?: boolean;
  alarm: RobotAlarm | null;
  userRole: RoleType;
  onResetEstop: () => void;
  onClearAlarm: () => void;
  onRetry: () => void;
  onToggleSimulation?: (enabled: boolean) => void;
}

const SafetyBanner: React.FC<SafetyBannerProps> = ({
  estop,
  connected,
  simulated = false,
  simSwitching = false,
  alarm,
  userRole,
  onResetEstop,
  onClearAlarm,
  onRetry,
  onToggleSimulation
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
          <p className="text-sm font-black">机械臂离线 · 真机运动功能已锁定</p>
          <p className="text-xs text-amber-600 mt-0.5">
            当前仅可查看状态或在示教页开启本地 3D 预览；管理员/工程师也可启动后端仿真模式进行全链路示教演练。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canOperate && onToggleSimulation && (
            <button
              type="button"
              onClick={() => onToggleSimulation(true)}
              disabled={simSwitching}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 transition-all disabled:opacity-50"
            >
              {simSwitching ? <Loader2 size={13} className="animate-spin" /> : <Cpu size={13} />}
              {simSwitching ? '正在启动仿真…' : '启动仿真模式'}
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            disabled={simSwitching}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/80 border border-amber-200 text-xs font-black hover:bg-white transition-all disabled:opacity-50"
          >
            <RefreshCw size={13} /> 重试连接
          </button>
        </div>
      </div>
    );
  }

  if (simulated && connected === true) {
    return (
      <div className="mx-4 mt-3 rounded-[20px] border border-indigo-200/80 bg-indigo-50/80 backdrop-blur-xl shadow-lg shadow-indigo-500/10 px-5 py-2.5 flex flex-wrap items-center gap-3 text-indigo-800" role="status">
        <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
          <Cpu size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">仿真机械臂模式运行中 · 已与真机隔离</p>
          <p className="text-xs text-indigo-600 mt-0.5">
            所有示教点动、关节运动、路点与轨迹均在后端仿真适配器执行，不会驱动真实机械臂。
          </p>
        </div>
        {canOperate && onToggleSimulation && (
          <button
            type="button"
            onClick={() => onToggleSimulation(false)}
            disabled={simSwitching}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/90 border border-indigo-200 text-indigo-700 text-xs font-black hover:bg-white transition-all disabled:opacity-50 shrink-0"
          >
            {simSwitching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {simSwitching ? '正在切换…' : '切回真机模式'}
          </button>
        )}
      </div>
    );
  }

  return null;
};

export default SafetyBanner;
