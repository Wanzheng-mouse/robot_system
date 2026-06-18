/**
 * CameraSourcePicker —— 相机渲染模式选择器（阶段 3 引入）
 *
 * 双按钮 segmented control：⚡直连 vs 🐍后端
 *   - ⚡直连（direct）   = 浏览器原生 getUserMedia（<video> + MediaStream）
 *   - 🐍后端（backend）  = Python 后端采集 → WebSocket → createImageBitmap → <canvas>
 *
 * 默认 backend（保持现状 100% 兼容）
 *
 * 视觉风格与现有 selector 按钮（bg-slate-100 / text-emerald-600）保持一致
 *
 * 设计：
 *   - 受控组件（value + onChange 模式）
 *   - 父组件负责持久化（localStorage / 后端 binding）
 *   - 切换时父组件应显示 200-500ms loading 转圈，避免用户在设备未释放时再次切换
 */

import React from 'react';
import { Zap, Cpu } from 'lucide-react';
import type { CameraMode } from '../types/camera';

interface CameraSourcePickerProps {
  /** 当前模式 */
  value: CameraMode;
  /** 模式变更回调 */
  onChange: (mode: CameraMode) => void;
  /** 切换中（外部正在释放设备 / 等待连接），按钮 disabled */
  switching?: boolean;
  /** 附加 className */
  className?: string;
  /** 紧凑模式（小号按钮 + 无文字），用于选择器栏内嵌 */
  compact?: boolean;
}

const CameraSourcePicker: React.FC<CameraSourcePickerProps> = ({
  value,
  onChange,
  switching = false,
  className,
  compact = false,
}) => {
  const baseBtn = compact
    ? 'flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors'
    : 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-colors';

  const activeCls =
    'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm';
  const inactiveCls =
    'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200';

  return (
    <div
      className={`inline-flex items-center bg-slate-100 dark:bg-slate-800/80 rounded-xl p-1 ${
        className || ''
      }`}
      role="radiogroup"
      aria-label="相机渲染模式"
    >
      <button
        type="button"
        role="radio"
        aria-checked={value === 'direct'}
        disabled={switching}
        onClick={() => onChange('direct')}
        className={`${baseBtn} ${
          value === 'direct' ? activeCls : inactiveCls
        } ${switching ? 'opacity-50 cursor-not-allowed' : ''}`}
        title="浏览器原生 getUserMedia 直连（低延迟、低 CPU）"
      >
        <Zap size={compact ? 11 : 12} />
        {!compact && <span>直连</span>}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value === 'backend'}
        disabled={switching}
        onClick={() => onChange('backend')}
        className={`${baseBtn} ${
          value === 'backend' ? activeCls : inactiveCls
        } ${switching ? 'opacity-50 cursor-not-allowed' : ''}`}
        title="Python 后端采集 + WebSocket（支持算法 / RealSense / 工业相机）"
      >
        <Cpu size={compact ? 11 : 12} />
        {!compact && <span>后端</span>}
      </button>
    </div>
  );
};

export default CameraSourcePicker;
