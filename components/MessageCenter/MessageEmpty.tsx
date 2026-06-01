import React from 'react';
import { BellOff, Loader2 } from 'lucide-react';

export const MessageEmpty: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center py-12 px-6 text-center">
    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-50 to-violet-50 flex items-center justify-center mb-3">
      <BellOff size={26} className="text-indigo-300" />
    </div>
    <p className="text-sm font-semibold text-slate-700">暂无消息</p>
    <p className="text-[11px] text-slate-400 mt-1">告警和任务事件会实时推送到这里</p>
  </div>
);

export const MessageEmptyLoading: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center py-12 px-6 text-center">
    <Loader2 size={24} className="text-indigo-400 animate-spin mb-3" />
    <p className="text-[11px] text-slate-500">加载中…</p>
  </div>
);
