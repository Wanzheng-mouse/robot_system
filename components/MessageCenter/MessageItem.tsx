import React from 'react';
import { motion } from 'framer-motion';
import type { LogEntry } from '../../hooks/useLogLogic';
import { LEVEL_STYLES } from './messageLevels';
import { buildTitle, formatRelativeTime } from './format';

interface MessageItemProps {
  entry: LogEntry;
  lastReadMessageAt: string;
  onClick?: (entry: LogEntry) => void;
}

const MessageItem: React.FC<MessageItemProps> = ({ entry, lastReadMessageAt, onClick }) => {
  const style = LEVEL_STYLES[entry.level];
  const Icon = style.icon;
  const entryTs = new Date(entry.timestamp).getTime();
  const lastReadTs = new Date(lastReadMessageAt).getTime();
  const isUnread = !Number.isNaN(entryTs) && !Number.isNaN(lastReadTs) && entryTs > lastReadTs;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={`group px-4 py-3 flex items-start gap-3 cursor-pointer border-b border-slate-100/70 transition-colors ${
        isUnread ? 'bg-indigo-50/30 hover:bg-indigo-50/50' : 'bg-white hover:bg-slate-50/60'
      }`}
      onClick={() => onClick?.(entry)}
    >
      {/* 左侧 level icon */}
      <div className={`w-8 h-8 rounded-lg ${style.iconBg} ${style.iconColor} flex items-center justify-center shrink-0`}>
        <Icon size={15} />
      </div>

      {/* 中部内容 */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className={`text-[10px] font-bold uppercase tracking-wider ${style.text}`}>
            {style.labelEn}
          </span>
          <span className="text-[10px] text-slate-400 font-mono">·</span>
          <span className="text-[10px] text-slate-500 font-mono">
            {formatRelativeTime(entry.timestamp)}
          </span>
          {isUnread && (
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 ml-auto shrink-0" />
          )}
        </div>
        <p className="text-[12.5px] font-semibold text-slate-800 leading-snug truncate">
          {buildTitle(entry)}
        </p>
        <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5 line-clamp-1">
          {entry.message}
        </p>
      </div>
    </motion.div>
  );
};

export default MessageItem;
