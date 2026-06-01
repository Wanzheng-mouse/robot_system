import { AlertCircle, AlertTriangle, Info, CheckCircle, Bug, type LucideIcon } from 'lucide-react';
import type { LogEntry } from '../../hooks/useLogLogic';

export interface LevelStyle {
  icon: LucideIcon;
  iconBg: string;
  iconColor: string;
  text: string;     // 列表项标题文字色
  label: string;    // 中文
  labelEn: string;  // 英文
  toastType: 'error' | 'warning' | 'info' | 'success';
}

export const LEVEL_STYLES: Record<LogEntry['level'], LevelStyle> = {
  error: {
    icon: AlertCircle,
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-500',
    text: 'text-rose-700',
    label: '错误',
    labelEn: 'ERROR',
    toastType: 'error',
  },
  warn: {
    icon: AlertTriangle,
    iconBg: 'bg-amber-50',
    iconColor: 'text-amber-500',
    text: 'text-amber-700',
    label: '警告',
    labelEn: 'WARN',
    toastType: 'warning',
  },
  info: {
    icon: Info,
    iconBg: 'bg-indigo-50',
    iconColor: 'text-indigo-500',
    text: 'text-indigo-700',
    label: '信息',
    labelEn: 'INFO',
    toastType: 'info',
  },
  success: {
    icon: CheckCircle,
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-500',
    text: 'text-emerald-700',
    label: '成功',
    labelEn: 'SUCCESS',
    toastType: 'success',
  },
  debug: {
    icon: Bug,
    iconBg: 'bg-slate-100',
    iconColor: 'text-slate-500',
    text: 'text-slate-700',
    label: '调试',
    labelEn: 'DEBUG',
    toastType: 'info',
  },
};
