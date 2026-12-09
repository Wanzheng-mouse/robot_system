import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import {
  Search, Filter, Download, Terminal, AlertTriangle, Info,
  CheckCircle, Bug, ChevronLeft, ChevronRight, ChevronDown, RefreshCw,
  Calendar, Tag, Activity, X, Loader2, Wifi, WifiOff,
  Pause, Play, Copy, ExternalLink,
  PieChart as PieIcon, BarChart3, Clock, ArrowUpRight,
  Database, Layers, Hash
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  PieChart, Pie, Cell, BarChart, Bar
} from 'recharts';
import { FixedSizeList as VirtualList, type ListChildComponentProps } from 'react-window';
import { RoleType, SystemMode } from '../types';
import useLogLogic, { LogEntry, TimeRange, RANGE_MAP, SubTypeStat } from '../hooks/useLogLogic';

// ============================================================================
// 常量与样式工具
// ============================================================================

type Density = 'compact' | 'comfortable';

const DENSITY_STORAGE_KEY = 'logview.density';
const ROW_HEIGHT: Record<Density, number> = { compact: 44, comfortable: 60 };

// 统一调色板（与 useLogLogic 中的 event_type / level 对应）
const LEVEL_META: Record<string, { label: string; color: string; icon: React.FC<{ size?: number; className?: string }> }> = {
  error:   { label: '错误', color: 'rose',    icon: ({ size = 12, className }) => <Bug size={size} className={className} /> },
  warn:    { label: '警告', color: 'amber',   icon: ({ size = 12, className }) => <AlertTriangle size={size} className={className} /> },
  success: { label: '成功', color: 'emerald', icon: ({ size = 12, className }) => <CheckCircle size={size} className={className} /> },
  debug:   { label: '调试', color: 'slate',   icon: ({ size = 12, className }) => <Hash size={size} className={className} /> },
  info:    { label: '信息', color: 'blue',    icon: ({ size = 12, className }) => <Info size={size} className={className} /> }
};

// event_type 配色（与原 LogView 保持一致，迁移为对象映射）
const EVENT_TYPE_META: Record<string, { label: string; color: string; pieColor: string }> = {
  system:    { label: '系统',   color: 'slate',   pieColor: '#64748b' },
  robot:     { label: '机械臂', color: 'blue',    pieColor: '#3b82f6' },
  task:      { label: '任务',   color: 'violet',  pieColor: '#8b5cf6' },
  algorithm: { label: '算法',   color: 'emerald', pieColor: '#10b981' },
  alarm:     { label: '告警',   color: 'rose',    pieColor: '#f43f5e' },
  user:      { label: '用户',   color: 'amber',   pieColor: '#f59e0b' }
};

const LEVEL_BADGE: Record<string, string> = {
  error:   'text-rose-300 border-rose-500/30 bg-rose-500/15',
  warn:    'text-amber-300 border-amber-500/30 bg-amber-500/15',
  success: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/15',
  debug:   'text-slate-300 border-slate-500/30 bg-slate-500/15',
  info:    'text-blue-300 border-blue-500/30 bg-blue-500/15'
};

const LEVEL_BAR: Record<string, string> = {
  error:   'bg-rose-500',
  warn:    'bg-amber-500',
  success: 'bg-emerald-500',
  debug:   'bg-slate-500',
  info:    'bg-blue-500'
};

const EVENT_TYPE_BADGE: Record<string, string> = {
  system:    'bg-slate-500/20 text-slate-300 border-slate-500/30',
  robot:     'bg-blue-500/20 text-blue-300 border-blue-500/30',
  task:      'bg-violet-500/20 text-violet-300 border-violet-500/30',
  algorithm: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  alarm:     'bg-rose-500/20 text-rose-300 border-rose-500/30',
  user:      'bg-amber-500/20 text-amber-300 border-amber-500/30'
};

// V3: 浅色风格 tooltip（匹配 dashboard 卡片白底）
const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  background: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 8,
  color: '#1e293b',
  fontSize: 12,
  boxShadow: '0 4px 16px rgba(15, 23, 42, 0.10)',
  padding: '8px 12px'
};
const CHART_TOOLTIP_LABEL_STYLE: React.CSSProperties = {
  color: '#64748b',
  fontSize: 10,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  marginBottom: 4,
  fontWeight: 700
};
// v2.2.0:Recharts tooltip 走 z-popover (60) token(wrapperStyle 必须是 React.CSSProperties)
const CHART_TOOLTIP_WRAPPER_STYLE: React.CSSProperties = { outline: 'none', zIndex: 60 };

// ============================================================================
// 通用小组件
// ============================================================================

const SectionHeader: React.FC<{ icon: React.ReactNode; title: string; subtitle?: string; right?: React.ReactNode }> = ({ icon, title, subtitle, right }) => (
  <div className="flex items-center justify-between mb-4">
    <div className="flex items-center gap-2.5">
      <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600">{icon}</div>
      <div>
        <h3 className="text-sm font-bold text-slate-800 leading-none">{title}</h3>
        {subtitle && <p className="text-[11px] text-slate-400 mt-1">{subtitle}</p>}
      </div>
    </div>
    {right}
  </div>
);

const Card: React.FC<{ children: React.ReactNode; className?: string; density?: Density }> = ({ children, className = '', density }) => {
  // V3: 按 density 切换卡片内边距（compact=p-3, comfortable=p-5）
  const basePad = density === 'compact' ? 'p-3' : 'p-5';
  return (
    <div className={`ds-card ${basePad} ${className}`} style={{ overflow: 'visible' }}>{children}</div>
  );
};

const EmptyState: React.FC<{ icon: React.ReactNode; title: string; hint?: string; height?: number }> = ({ icon, title, hint, height = 220 }) => (
  <div className="flex flex-col items-center justify-center text-slate-400" style={{ height }}>
    {icon}
    <p className="text-sm font-semibold mt-2">{title}</p>
    {hint && <p className="text-[11px] text-slate-400 mt-1">{hint}</p>}
  </div>
);

// ============================================================================
// JSON 语法高亮（自实现，无外部依赖）
// ============================================================================

const JsonView: React.FC<{ data: unknown; className?: string }> = ({ data, className = '' }) => {
  const json = useMemo(() => JSON.stringify(data, null, 2) || 'null', [data]);
  const tokens = useMemo(() => {
    const result: Array<{ type: string; text: string }> = [];
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([\{\}\[\],])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(json)) !== null) {
      if (m[1] !== undefined) {
        result.push({ type: m[2] ? 'key' : 'string', text: m[1] + (m[2] || '') });
      } else if (m[3] !== undefined) {
        result.push({ type: m[3] === 'null' ? 'null' : 'boolean', text: m[3] });
      } else if (m[4] !== undefined) {
        result.push({ type: 'number', text: m[4] });
      } else if (m[5] !== undefined) {
        result.push({ type: 'punct', text: m[5] });
      }
    }
    return result;
  }, [json]);

  const colorMap: Record<string, string> = {
    key: 'text-indigo-300',
    string: 'text-emerald-300',
    number: 'text-amber-300',
    boolean: 'text-violet-300',
    null: 'text-rose-300',
    punct: 'text-slate-500'
  };

  return (
    <pre className={`text-[11px] leading-relaxed font-mono overflow-x-auto overflow-y-auto max-h-72 whitespace-pre-wrap break-all ${className}`}>
      {tokens.map((t, i) => (
        <span key={i} className={colorMap[t.type]}>{t.text}</span>
      ))}
    </pre>
  );
};

// ============================================================================
// 1. 统计卡（克制白底风）
// ============================================================================

const StatCard: React.FC<{
  label: string;
  value: number;
  icon: React.ReactNode;
  accent: 'indigo' | 'rose' | 'amber' | 'emerald' | 'blue';
  delta?: number;
}> = ({ label, value, icon, accent, delta }) => {
  const accentBar: Record<typeof accent, string> = {
    indigo: 'bg-indigo-500',
    rose: 'bg-rose-500',
    amber: 'bg-amber-500',
    emerald: 'bg-emerald-500',
    blue: 'bg-blue-500'
  };
  const accentText: Record<typeof accent, string> = {
    indigo: 'text-indigo-600',
    rose: 'text-rose-600',
    amber: 'text-amber-600',
    emerald: 'text-emerald-600',
    blue: 'text-blue-600'
  };
  return (
    <div className="ds-card ds-card-hover relative p-4 transition-all">
      <div className="flex items-center justify-between mb-3">
        <div className={`w-9 h-9 rounded-xl glass-surface flex items-center justify-center ${accentText[accent]}`}>{icon}</div>
        <div className="flex items-center gap-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${accentBar[accent]}`} />
          {delta !== undefined && (
            <div className={`flex items-center gap-0.5 text-[10px] font-semibold ${delta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
              <ArrowUpRight size={11} className={delta < 0 ? 'rotate-180' : ''} />
              {Math.abs(delta)}%
            </div>
          )}
        </div>
      </div>
      <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">{label}</p>
      <p className="text-3xl font-black text-slate-800 mt-1 tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
};

// ============================================================================
// 2. 趋势折线图（带 time range tabs）
// ============================================================================

const TrendLineChart: React.FC<{
  data: { date: string; total: number; successCount: number; warnCount: number; errorCount: number }[];
  timeRange: TimeRange;
  onChangeRange: (r: TimeRange) => void;
  density: Density;
}> = ({ data, timeRange, onChangeRange, density }) => {
  const { granularity, days, label } = RANGE_MAP[timeRange];
  const granularityLabel = granularity === 'day' ? '按日' : granularity === 'week' ? '按周' : '按月';

  // X 轴 tickFormatter 根据 granularity 自适应
  const formatTick = (v: string) => {
    if (granularity === 'month') return v;            // 'YYYY-MM'
    if (granularity === 'week')  return v;            // 'YYYY-WW'
    return v.length >= 10 ? v.slice(5) : v;           // 'MM-DD'
  };

  // 数据点 > 20 时自适应 interval，避免重叠（30d 档 30 点 → 11 个均匀 tick）
  const interval = data.length > 20 ? Math.ceil(data.length / 12) : 0;

  return (
    <Card className="pr-7" density={density}>
      <SectionHeader
        icon={<Activity size={15} className="text-indigo-600" strokeWidth={2.5} />}
        title="日志趋势分析"
        subtitle={`${days}天 · ${granularityLabel} · 共 ${data.length} 个数据点`}
        right={
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg" role="tablist" aria-label="时间范围">
            {(['24h', '7d', '30d', '90d', '365d'] as TimeRange[]).map(r => (
              <button
                key={r}
                role="tab"
                aria-selected={timeRange === r}
                onClick={() => onChangeRange(r)}
                aria-label={`切换到 ${RANGE_MAP[r].label}`}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all ${
                  timeRange === r ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {RANGE_MAP[r].label}
              </button>
            ))}
          </div>
        }
      />
      {data.length > 0 ? (
        <ResponsiveContainer width="100%" height={density === 'compact' ? 176 : 240}>
          <LineChart data={data} margin={{ top: 5, right: 32, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
              tickFormatter={formatTick}
              axisLine={{ stroke: 'var(--border)' }}
              tickLine={false}
              interval={interval}
              minTickGap={16}
              padding={{ left: 8, right: 24 }}
            />
            <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} allowDecimals={false} axisLine={false} tickLine={false} />
            <Tooltip
              contentStyle={CHART_TOOLTIP_STYLE}
              labelStyle={CHART_TOOLTIP_LABEL_STYLE}
              wrapperStyle={CHART_TOOLTIP_WRAPPER_STYLE}
              itemStyle={{ fontSize: 11, padding: '1px 0' }}
              cursor={{ stroke: '#cbd5e1', strokeWidth: 1, strokeDasharray: '3 3' }}
            />
            <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
            <Line type="monotone" dataKey="total"        name="总日志" stroke="#6366f1" strokeWidth={2} dot={{ r: 3, fill: '#6366f1', strokeWidth: 0 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="successCount" name="成功"   stroke="#10b981" strokeWidth={2} dot={{ r: 3, fill: '#10b981', strokeWidth: 0 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="warnCount"    name="警告"   stroke="#f59e0b" strokeWidth={2} dot={{ r: 3, fill: '#f59e0b', strokeWidth: 0 }} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="errorCount"   name="错误"   stroke="#ef4444" strokeWidth={2} dot={{ r: 3, fill: '#ef4444', strokeWidth: 0 }} activeDot={{ r: 5 }} />
          </LineChart>
        </ResponsiveContainer>
      ) : (
        <EmptyState
          icon={<Activity size={28} className="text-slate-300" />}
          title={`暂无 ${label} 趋势数据`}
          hint="数据将在系统运行后显示"
        />
      )}
    </Card>
  );
};

// ============================================================================
// 3. 事件类型环形图（V2：联动 sub_type + 软背景 chip）
// ============================================================================

// sub_type 调色板（按 sort_order 索引取色，循环）
const SUB_TYPE_PIE_COLORS = [
  '#6366f1', // indigo-500
  '#8b5cf6', // violet-500
  '#10b981', // emerald-500
  '#f59e0b', // amber-500
  '#f43f5e', // rose-500
  '#0ea5e9', // sky-500
  '#d946ef', // fuchsia-500
  '#84cc16'  // lime-500
];

const EventTypeDonut: React.FC<{
  mode: 'event_type' | 'sub_type';
  data: { event_type?: string; sub_type?: string; count: number }[];
  total: number;
  title: string;       // "事件类型分布" 或 "算法 · 子分类分布"
  centerLabel: string; // "总日志" 或 "该类型"
  onClearFilter?: () => void; // 选中 event_type 时显示「× 清除选择」
  density: Density;
}> = ({ mode, data, total, title, centerLabel, onClearFilter, density }) => {
  const enriched = useMemo(() => {
    return data
      .filter(d => d.count > 0)
      .map((d, i) => {
        const key = mode === 'event_type' ? d.event_type! : d.sub_type!;
        return {
          key,
          name: mode === 'event_type'
            ? (EVENT_TYPE_META[key]?.label || key)
            : key, // sub_type 名称由 LogView 传入前已解析为 label_zh
          value: d.count,
          color: mode === 'event_type'
            ? (EVENT_TYPE_META[key]?.pieColor || '#94a3b8')
            : SUB_TYPE_PIE_COLORS[i % SUB_TYPE_PIE_COLORS.length]
        };
      });
  }, [data, mode]);

  // 派生软背景色（hex + alpha 12）
  const softBg = (color: string) => `${color}1A`; // ~10% alpha

  return (
    <Card density={density}>
      <SectionHeader
        icon={<PieIcon size={15} className="text-violet-600" strokeWidth={2.5} />}
        title={title}
        subtitle={`共 ${enriched.length} 项`}
        right={onClearFilter && (
          <button
            onClick={onClearFilter}
            className="flex items-center gap-1 text-[10px] font-semibold text-slate-400 hover:text-rose-500 transition-colors"
            aria-label="清除事件类型筛选"
          >
            <X size={11} /> 清除选择
          </button>
        )}
      />
      {enriched.length > 0 ? (
        <div className="relative">
          <ResponsiveContainer width="100%" height={density === 'compact' ? 140 : 180}>
            <PieChart>
              <Pie
                data={enriched}
                dataKey="value"
                nameKey="name"
                innerRadius={50}
                outerRadius={75}
                paddingAngle={2}
                stroke="none"
              >
                {enriched.map((entry, i) => (
                  <Cell key={i} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                wrapperStyle={CHART_TOOLTIP_WRAPPER_STYLE}
                itemStyle={{ fontSize: 11 }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none" style={{ marginTop: '-15px' }}>
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{centerLabel}</p>
            <p className="text-2xl font-bold text-slate-800 tabular-nums">{total.toLocaleString()}</p>
          </div>
        </div>
      ) : (
        <EmptyState
          icon={<PieIcon size={28} className="text-slate-300" />}
          title="暂无数据"
          height={density === 'compact' ? 140 : 180}
        />
      )}
      {/* V2: chip 视觉 — 软背景 + 强调色文字 + 数值 monospace 块 */}
      <div className="mt-3 max-h-[140px] overflow-y-auto space-y-1" role="list" aria-label={title}>
        {enriched.map(d => (
          <div
            key={d.key}
            role="listitem"
            className="group flex items-stretch rounded-md overflow-hidden border border-slate-200 hover:shadow-sm hover:border-slate-300 transition-all"
            style={{ background: softBg(d.color) }}
          >
            <span className="w-1 shrink-0" style={{ background: d.color }} />
            <div className="flex-1 px-2 py-1 min-w-0 flex items-center">
              <span
                className="text-[10px] font-bold truncate"
                style={{ color: d.color }}
                title={d.name}
              >
                {d.name}
              </span>
            </div>
            <span className="px-2 py-1 bg-white/80 backdrop-blur-sm text-[10px] font-mono font-semibold text-slate-700 tabular-nums border-l border-slate-200">
              {d.value}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
};

// ============================================================================
// 4. Top 分类条形图
// ============================================================================

const CategoryBarChart: React.FC<{ data: { category: string; count: number; errorCount: number }[]; density: Density }> = ({ data, density }) => {
  const top = useMemo(() => data.slice(0, 8), [data]);
  const max = useMemo(() => Math.max(1, ...top.map(d => d.count)), [top]);

  return (
    <Card density={density}>
      <SectionHeader
        icon={<BarChart3 size={15} className="text-emerald-600" strokeWidth={2.5} />}
        title="分类 TOP 排行"
        subtitle={`前 ${top.length} 个分类（按日志数）`}
      />
      {top.length > 0 ? (
        <div className={density === 'compact' ? 'space-y-1.5' : 'space-y-2.5'}>
          {top.map(d => {
            const widthPct = (d.count / max) * 100;
            const errPct = d.count > 0 ? (d.errorCount / d.count) * 100 : 0;
            return (
              <div key={d.category}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[12px] font-medium text-slate-700 truncate" title={d.category}>{d.category}</span>
                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    {d.errorCount > 0 && (
                      <span className="text-[10px] font-semibold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded">
                        ⚠ {d.errorCount}
                      </span>
                    )}
                    <span className="text-[11px] font-bold text-slate-800 tabular-nums">{d.count}</span>
                  </div>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden relative">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-400 to-teal-500 rounded-full transition-all duration-500"
                    style={{ width: `${widthPct}%` }}
                  />
                  {errPct > 0 && (
                    <div
                      className="absolute top-0 left-0 h-full bg-rose-500/70 rounded-full"
                      style={{ width: `${widthPct * errPct / 100}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<BarChart3 size={28} className="text-slate-300" />}
          title="暂无分类数据"
        />
      )}
    </Card>
  );
};

// ============================================================================
// 5. 24h 时段柱图
// ============================================================================

const HourlyBarChart: React.FC<{ data: { hour: number; total: number; errorCount: number }[]; density: Density }> = ({ data, density }) => {
  const max = useMemo(() => Math.max(1, ...data.map(d => d.total)), [data]);

  return (
    <Card density={density}>
      <SectionHeader
        icon={<Clock size={15} className="text-blue-600" strokeWidth={2.5} />}
        title="24 小时时段分布"
        subtitle="最近 24 小时 · 识别运维高峰"
      />
      {data.length > 0 ? (
        <ResponsiveContainer width="100%" height={density === 'compact' ? 150 : 200}>
          <BarChart data={data} margin={{ top: 5, right: 5, left: -25, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="hour"
              tick={{ fontSize: 9, fill: 'var(--text-muted)' }}
              tickFormatter={(v) => `${v}h`}
              axisLine={{ stroke: 'var(--border)' }}
              tickLine={false}
              interval={2}
            />
            <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} allowDecimals={false} axisLine={false} tickLine={false} />
            <Tooltip
              contentStyle={CHART_TOOLTIP_STYLE}
              labelStyle={CHART_TOOLTIP_LABEL_STYLE}
              wrapperStyle={CHART_TOOLTIP_WRAPPER_STYLE}
              itemStyle={{ fontSize: 11, padding: '1px 0' }}
              cursor={{ fill: 'rgba(99,102,241,0.06)' }}
              labelFormatter={(v) => `${v}:00 - ${v}:59`}
            />
            <Bar dataKey="total" name="日志数" fill="#6366f1" radius={[3, 3, 0, 0]} />
            <Bar dataKey="errorCount" name="错误数" fill="#ef4444" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      ) : (
        <EmptyState
          icon={<Clock size={28} className="text-slate-300" />}
          title="暂无时段数据"
        />
      )}
    </Card>
  );
};

// ============================================================================
// 6. 详情 Drawer
// ============================================================================

const DetailDrawer: React.FC<{ log: LogEntry | null; onClose: () => void; onCopy: (msg: string) => Promise<boolean> }> = ({ log, onClose, onCopy }) => {
  // 复制反馈：成功 / 失败都要可见，2 秒后回到常态。
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialogRef = useDialogFocus<HTMLElement>(Boolean(log), onClose, false);

  React.useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const handleCopyClick = async () => {
    if (!log) return;
    const ok = await onCopy(JSON.stringify(log.event_data, null, 2));
    setCopyState(ok ? 'copied' : 'failed');
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyState('idle'), 2000);
  };

  return (
    <AnimatePresence>
      {log && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="ds-drawer-scrim fixed inset-0 bg-black/30"
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.aside
            ref={dialogRef}
            tabIndex={-1}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 220 }}
            className="fixed right-0 top-0 bottom-0 w-[480px] max-w-[92vw] bg-slate-900 border-l border-slate-700 shadow-2xl z-side-drawer flex flex-col"
            role="dialog"
            aria-label="日志详情"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center">
                  <Layers size={15} className="text-slate-300" strokeWidth={2.5} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-100 text-sm">日志详情</h3>
                  <p className="text-[10px] text-slate-500 mt-0.5 font-medium">ID #{log.id}</p>
                </div>
              </div>
              <button
                onClick={onClose}
                data-dialog-close
                aria-label="关闭详情"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              >
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3 scrollbar-thin">
              {/* 级别 + 事件类型 chip 大版 */}
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-bold ${LEVEL_BADGE[log.level]}`}>
                  {LEVEL_META[log.level]?.icon({ size: 12 })} {LEVEL_META[log.level]?.label}
                </span>
                <span className={`inline-block px-2.5 py-1 rounded-md border text-xs font-semibold ${EVENT_TYPE_BADGE[log.event_type] || 'bg-slate-500/20 text-slate-300'}`}>
                  {EVENT_TYPE_META[log.event_type]?.label || log.event_type}
                </span>
              </div>

              {/* 字段双列 */}
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="时间" value={log.timestamp} mono />
                <Field label="操作员" value={log.operator || 'system'} />
                <Field label="分类" value={log.category} />
                {log.algo_name && <Field label="算法" value={`${log.algo_name}${log.algo_mode ? ` / ${log.algo_mode}` : ''}`} />}
                {log.algo_result && <Field label="结果" value={log.algo_result} />}
                {log.algo_metric && <Field label="指标" value={log.algo_metric} mono />}
              </div>

              <div className="bg-slate-800/50 rounded-xl p-3">
                <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider mb-1.5">消息</p>
                <p className="text-[13px] text-slate-200 leading-relaxed">{log.message}</p>
              </div>

              {/* 事件数据 JSON */}
              <div className="bg-slate-800/50 rounded-xl p-3">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">事件数据 (JSON)</p>
                  <button
                    onClick={handleCopyClick}
                    className={`flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded transition-colors ${
                      copyState === 'copied'
                        ? 'text-emerald-300 bg-emerald-500/15'
                        : copyState === 'failed'
                          ? 'text-rose-300 bg-rose-500/15'
                          : 'text-indigo-300 hover:text-indigo-200 bg-indigo-500/10 hover:bg-indigo-500/20'
                    }`}
                    aria-label="复制 JSON"
                  >
                    <Copy size={10} />
                    {copyState === 'copied' ? '已复制 ✓' : copyState === 'failed' ? '复制失败' : '复制'}
                  </button>
                </div>
                <JsonView data={log.event_data} />
              </div>

              {/* 算法图片 */}
              {log.algo_image && (
                <div className="bg-slate-800/50 rounded-xl p-3">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">算法结果图片</p>
                    <a
                      href={`data:image/jpeg;base64,${log.algo_image}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20 rounded transition-colors"
                    >
                      <ExternalLink size={10} /> 新窗口打开
                    </a>
                  </div>
                  <img src={`data:image/jpeg;base64,${log.algo_image}`} alt="算法结果" className="w-full rounded-lg border border-slate-700" />
                </div>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
};

const Field: React.FC<{ label: string; value: string; mono?: boolean }> = ({ label, value, mono }) => (
  <div className="bg-slate-800/50 rounded-xl p-3">
    <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider mb-1">{label}</p>
    <p className={`text-[12px] text-slate-200 break-all ${mono ? 'font-mono' : ''}`}>{value}</p>
  </div>
);

// ============================================================================
// 7. 日志行（虚拟滚动项）
// ============================================================================

const LogRow: React.FC<{
  log: LogEntry;
  style: React.CSSProperties;
  keyword: string;
  onClick: () => void;
  isActive: boolean;
  density: Density;
}> = ({ log, style, keyword, onClick, isActive, density }) => {
  // V3: 时间戳改为 MM-DD HH:MM:SS（日期 + 时间），跨日会话可定位
  const ts = useMemo(() => {
    if (!log.timestamp) return '--';
    try {
      const d = new Date(log.timestamp);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    } catch {
      return log.timestamp;
    }
  }, [log.timestamp]);

  // V3: 按 density 切换行内字号
  const tsSizeCls = density === 'compact' ? 'text-[10px]' : 'text-[11px]';
  const msgSizeCls = density === 'compact' ? 'text-[11px]' : 'text-[12px]';
  const rowPyCls = density === 'compact' ? 'py-1.5' : 'py-3';

  // 关键词高亮
  const messageNode = useMemo(() => {
    if (!keyword) return log.message;
    const lower = log.message.toLowerCase();
    const kLower = keyword.toLowerCase();
    const parts: React.ReactNode[] = [];
    let i = 0;
    while (i < log.message.length) {
      const idx = lower.indexOf(kLower, i);
      if (idx === -1) { parts.push(log.message.slice(i)); break; }
      if (idx > i) parts.push(log.message.slice(i, idx));
      parts.push(
        <mark key={idx} className="bg-amber-400/40 text-amber-100 px-0.5 rounded">
          {log.message.slice(idx, idx + keyword.length)}
        </mark>
      );
      i = idx + keyword.length;
    }
    return parts;
  }, [log.message, keyword]);

  const levelMeta = LEVEL_META[log.level] || LEVEL_META.info;
  const typeMeta = EVENT_TYPE_META[log.event_type] || { label: log.event_type };

  return (
    <div
      style={style}
      role="button"
      tabIndex={0}
      aria-haspopup="dialog"
      onClick={onClick}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      }}
      className={`group flex items-center gap-3 px-3 ${rowPyCls} cursor-pointer transition-colors border-l-2 ${
        isActive ? 'bg-indigo-500/10 border-indigo-400' : 'border-transparent hover:bg-slate-800/40'
      }`}
    >
      {/* 严重程度左侧色条 */}
      <div className={`w-1 h-3/5 rounded-sm shrink-0 ${LEVEL_BAR[log.level] || LEVEL_BAR.info}`} />

      {/* 时间戳 — V3: MM-DD HH:MM:SS */}
      <span className={`${tsSizeCls} font-mono text-slate-400 tabular-nums shrink-0 w-[88px]`}>{ts}</span>

      {/* 事件类型 chip */}
      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${EVENT_TYPE_BADGE[log.event_type] || 'bg-slate-500/20 text-slate-300 border-slate-500/30'}`}>
        {typeMeta.label}
      </span>

      {/* 级别 chip */}
      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border shrink-0 flex items-center gap-1 ${LEVEL_BADGE[log.level]}`}>
        {levelMeta.icon({ size: 10 })} {levelMeta.label}
      </span>

      {/* 分类 + 消息 */}
      <div className="flex-1 min-w-0 flex items-baseline gap-1.5">
        <span className="text-[11px] font-bold text-indigo-300/90 shrink-0">[{log.category}]</span>
        <span className={`${msgSizeCls} text-slate-300 truncate`} title={log.message}>{messageNode}</span>
      </div>

      {/* 操作员 */}
      {log.operator && (
        <span className="text-[10px] text-slate-500 shrink-0 hidden xl:inline">— {log.operator}</span>
      )}

      {/* 展开图标 */}
      <ChevronRight size={12} className="text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
    </div>
  );
};

// ============================================================================
// 8. 过滤 chip
// ============================================================================

interface VirtualLogData {
  logs: LogEntry[];
  keyword: string;
  selectedId?: LogEntry['id'];
  onClick: (log: LogEntry | null) => void;
  density: Density;
}

function VirtualLogRow({ index, style, data }: ListChildComponentProps<VirtualLogData>) {
  const log = data.logs[index];
  const selected = data.selectedId === log.id;
  return (
    <LogRow
      log={log}
      style={style}
      keyword={data.keyword}
      onClick={() => data.onClick(selected ? null : log)}
      isActive={selected}
      density={data.density}
    />
  );
}

const virtualLogKey = (index: number, data: VirtualLogData) => data.logs[index].id;

const FilterChip: React.FC<{ label: string; onRemove: () => void }> = ({ label, onRemove }) => (
  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 rounded-md text-[10px] font-semibold">
    {label}
    <button
      onClick={onRemove}
      aria-label={`移除筛选 ${label}`}
      className="hover:text-indigo-100 focus:outline-none"
    >
      <X size={10} />
    </button>
  </span>
);

// ============================================================================
// 主组件
// ============================================================================

interface LogViewProps {
  userRole?: RoleType;     // 保留供未来按角色显示删除/清空按钮
  systemMode: SystemMode;
}

const LogView: React.FC<LogViewProps> = ({ userRole: _userRole, systemMode: _systemMode }) => {
  const {
    logs, categories, eventTypeRegistry, subTypeCache,
    stats, dailyStats, categoryStats, hourlyStats, eventTypeStats, subTypeStats,
    loading, totalPages, total,
    wsConnected, queryParams, updateQuery, goToPage, refresh,
    fetchHourlyStats, fetchSubTypes,
    timeRange, setRange,
    paused, setPaused
  } = useLogLogic();

  // -------------------------------------------------------------------------
  // 本地状态
  // -------------------------------------------------------------------------
  const [showFilters, setShowFilters] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [keywordInput, setKeywordInput] = useState('');
  const [selectedLog, setSelectedLog] = useState<LogEntry | null>(null);
  const [density, setDensity] = useState<Density>(() => {
    try {
      const stored = localStorage.getItem(DENSITY_STORAGE_KEY);
      return stored === 'compact' || stored === 'comfortable' ? stored : 'comfortable';
    } catch { return 'comfortable'; }
  });
  const [jumpPage, setJumpPage] = useState('');
  // 容器自适应高度（取代 V1 硬编码 460）
  const [listHeight, setListHeight] = useState(460);
  const listContainerRef = useRef<HTMLDivElement>(null);

  // 持久化密度
  useEffect(() => {
    try { localStorage.setItem(DENSITY_STORAGE_KEY, density); } catch {}
  }, [density]);

  // V2 修复：列表容器自适应高度（ResizObserver），替代硬编码 460
  useEffect(() => {
    if (!listContainerRef.current) return;
    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 100) setListHeight(Math.floor(h));
    });
    ro.observe(listContainerRef.current);
    return () => ro.disconnect();
  }, []);

  // V3.2: 自动滚动特性已移除，直接使用 logs 即可（V2 paused 仍在 hook 内部拦截 WS unshift）

  // 派生
  const currentSubTypes = queryParams.event_type !== 'all'
    ? (subTypeCache[queryParams.event_type] || [])
    : [];

  // 当前激活的过滤条件（用于 chip 展示）
  const activeFilters = useMemo(() => {
    const arr: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (queryParams.event_type !== 'all') {
      const t = eventTypeRegistry.find(e => e.event_type === queryParams.event_type);
      arr.push({ key: 'event_type', label: `类型: ${t?.label_zh || queryParams.event_type}`, onRemove: () => updateQuery({ event_type: 'all' }) });
    }
    if (queryParams.sub_type !== 'all') {
      arr.push({ key: 'sub_type', label: `子分类: ${queryParams.sub_type}`, onRemove: () => updateQuery({ sub_type: 'all' }) });
    }
    if (queryParams.level !== 'all') {
      arr.push({ key: 'level', label: `级别: ${LEVEL_META[queryParams.level]?.label || queryParams.level}`, onRemove: () => updateQuery({ level: 'all' }) });
    }
    if (queryParams.category !== 'all') {
      arr.push({ key: 'category', label: `分类: ${queryParams.category}`, onRemove: () => updateQuery({ category: 'all' }) });
    }
    if (queryParams.keyword) {
      arr.push({ key: 'keyword', label: `关键词: ${queryParams.keyword}`, onRemove: () => { setKeywordInput(''); updateQuery({ keyword: '' }); } });
    }
    if (queryParams.startDate) {
      arr.push({ key: 'startDate', label: `从: ${queryParams.startDate}`, onRemove: () => updateQuery({ startDate: '' }) });
    }
    if (queryParams.endDate) {
      arr.push({ key: 'endDate', label: `至: ${queryParams.endDate}`, onRemove: () => updateQuery({ endDate: '' }) });
    }
    return arr;
  }, [queryParams, eventTypeRegistry, updateQuery]);

  const activeFilterCount = activeFilters.length;

  // 导出
  const exportLogs = useCallback((format: 'json' | 'csv') => {
    const data = logs.map(log => ({
      时间: log.timestamp, 类型: log.event_type, 级别: log.level,
      分类: log.category, 消息: log.message, 操作员: log.operator || '',
      详情: JSON.stringify(log.event_data)
    }));
    let content: string, filename: string, mimeType: string;
    if (format === 'json') {
      content = JSON.stringify(data, null, 2);
      filename = `system_logs_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = ['时间,类型,级别,分类,消息,操作员,详情'];
      const escapeCell = (value: unknown) => {
        const text = String(value ?? '');
        const safe = /^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
        return '"' + safe.replace(/"/g, '""') + '"';
      };
      const rows = data.map(row => Object.values(row).map(escapeCell).join(','));
      content = [headers.join('\n'), ...rows].join('\n');
      filename = `system_logs_${Date.now()}.csv`;
      mimeType = 'text/csv';
    }
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [logs]);

  // 复制：返回是否成功，调用方据此给出可见反馈。
  // Clipboard API 不可用或被拒绝时回退到选区复制，避免静默失败。
  const handleCopy = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 落到下面的回退路径 */
    }

    const ta = document.createElement('textarea');
    const focused = document.activeElement;
    try {
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
  }, []);

  const handleResetFilters = () => {
    setKeywordInput('');
    updateQuery({ event_type: 'all', sub_type: 'all', level: 'all', category: 'all', keyword: '', startDate: '', endDate: '', page: 1 });
  };

  const handleJumpPage = () => {
    const p = parseInt(jumpPage, 10);
    if (p >= 1 && p <= totalPages) {
      goToPage(p);
      setJumpPage('');
    }
  };

  // V3.2: 自动滚动特性已移除（与 react-window 1.8.11 commit 写回竞态无法稳定工作）。
  // 当前新日志到达时不会自动滚屏；用户可使用「暂停/继续」按钮暂停 WS 数据接收。
  // 工具栏原 toggle 位置替换为静态「手动滚动模式」徽章（见下方工具栏渲染处）。

  // V2+V3: itemData 用 useMemo 避免引用变化引起子组件不必要重渲染；V3 增加 density；V3.2 使用 logs（移除 displayedLogs 派生）
  const virtualItemData = useMemo(() => ({
    logs,
    keyword: queryParams.keyword,
    selectedId: selectedLog?.id,
    onClick: setSelectedLog,
    density
  }), [logs, queryParams.keyword, selectedLog?.id, density]);

  // V2: 当前 event_type 的 label（用于环形图联动标题）
  const currentEventTypeLabel = useMemo(() => {
    if (queryParams.event_type === 'all') return null;
    return eventTypeRegistry.find(e => e.event_type === queryParams.event_type)?.label_zh || queryParams.event_type;
  }, [queryParams.event_type, eventTypeRegistry]);

  // V2: sub_type → label_zh 解析（环形图联动时使用）
  const resolvedSubTypeStats: SubTypeStat[] = useMemo(() => {
    if (queryParams.event_type === 'all' || !subTypeStats.length) return [];
    const subs = subTypeCache[queryParams.event_type] || [];
    return subTypeStats.map(s => ({
      sub_type: subs.find(x => x.sub_type === s.sub_type)?.label_zh || s.sub_type,
      count: s.count
    }));
  }, [subTypeStats, subTypeCache, queryParams.event_type]);

  // V2: 当前 event_type 该类型下的总日志数（环形图中心数字）
  const currentEventTypeTotal = useMemo(() => {
    if (queryParams.event_type === 'all') return stats?.total || 0;
    return subTypeStats.reduce((sum, s) => sum + s.count, 0);
  }, [queryParams.event_type, subTypeStats, stats]);

  // 当 event_type 变化时，懒加载子分类
  useEffect(() => {
    if (queryParams.event_type !== 'all') {
      fetchSubTypes(queryParams.event_type);
    }
  }, [queryParams.event_type, fetchSubTypes]);

  // 当 event_type 变化时刷新 hourly
  useEffect(() => {
    fetchHourlyStats(queryParams.event_type);
  }, [queryParams.event_type, fetchHourlyStats]);

  // -------------------------------------------------------------------------
  // 渲染
  // -------------------------------------------------------------------------
  return (
    <div className="ds-page ds-page-fill flex flex-col gap-4">
      {/* ============ 1. Hero 区 ============ */}
      <div className="flex items-end justify-between pt-1">
        <div>
          <h1 className="text-[26px] font-bold text-slate-800 flex items-center gap-3 tracking-tight">
            <span className="inline-block w-1 h-8 bg-gradient-to-b from-indigo-500 to-violet-500 rounded-full" />
            系统诊断日志
          </h1>
          <p className="text-[13px] text-slate-500 mt-2 ml-4 leading-relaxed">
            实时监控系统运行状态、用户操作与算法事件流
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* 密度切换 */}
          <div className="flex items-center gap-0.5 p-0.5 bg-white rounded-xl border border-slate-200 shadow-sm">
            <button
              onClick={() => setDensity('compact')}
              aria-label="紧凑模式"
              aria-pressed={density === 'compact'}
              className={`px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all ${
                density === 'compact' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              紧凑
            </button>
            <button
              onClick={() => setDensity('comfortable')}
              aria-label="舒适模式"
              aria-pressed={density === 'comfortable'}
              className={`px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all ${
                density === 'comfortable' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              舒适
            </button>
          </div>
          {/* 连接状态 */}
          <div className="flex items-center gap-2 px-3.5 py-1.5 bg-white rounded-xl border border-slate-200 shadow-sm">
            {wsConnected ? (
              <>
                <div className="relative">
                  <Wifi size={13} className="text-emerald-500" />
                  <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                </div>
                <span className="text-xs font-semibold text-emerald-700">实时监听</span>
              </>
            ) : (
              <>
                <WifiOff size={13} className="text-slate-400" />
                <span className="text-xs font-semibold text-slate-500">离线</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ============ 2. 工具栏 ============ */}
      <Card className="p-4">
        <div className="flex items-center gap-2.5">
          {/* 搜索框 */}
          <div className="relative flex-1 max-w-2xl">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') updateQuery({ keyword: keywordInput, page: 1 }); }}
              placeholder="搜索日志内容、操作员、分类..."
              className="w-full pl-10 pr-20 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all"
            />
            <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {keywordInput && (
                <button
                  onClick={() => { setKeywordInput(''); updateQuery({ keyword: '', page: 1 }); }}
                  className="p-0.5 text-slate-400 hover:text-slate-600 rounded"
                  aria-label="清空搜索"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
          <button
            onClick={() => updateQuery({ keyword: keywordInput, page: 1 })}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 transition-all shadow-sm shadow-indigo-600/20 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <Search size={14} /> 搜索
          </button>
          <button
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold transition-all border relative focus:outline-none focus:ring-2 focus:ring-indigo-500/40 ${
              showFilters || activeFilterCount > 0
                ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Filter size={14} /> 筛选
            {activeFilterCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 bg-indigo-600 text-white text-[10px] font-bold rounded-full min-w-[16px] text-center">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            onClick={refresh}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white text-slate-600 rounded-lg text-sm font-semibold hover:bg-slate-50 transition-all border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>

        {/* 事件类型 segmented control */}
        <div className="mt-3 flex items-center gap-1 border-t border-slate-100 pt-3 overflow-x-auto">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-2 shrink-0">事件类型</span>
          {eventTypeRegistry.map(opt => {
            const active = queryParams.event_type === opt.event_type;
            return (
              <button
                key={opt.event_type}
                onClick={() => updateQuery({ event_type: opt.event_type, page: 1 })}
                aria-pressed={active}
                className={`px-3 py-1 rounded-md text-[11px] font-semibold transition-all shrink-0 ${
                  active ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {opt.label_zh}
              </button>
            );
          })}
        </div>

        {/* 高级筛选面板 */}
        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {/* 日志级别 */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Activity size={10} /> 日志级别
                  </label>
                  <select
                    value={queryParams.level}
                    onChange={(e) => updateQuery({ level: e.target.value, page: 1 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all"
                  >
                    <option value="all">全部级别</option>
                    <option value="debug">调试</option>
                    <option value="info">信息</option>
                    <option value="success">成功</option>
                    <option value="warn">警告</option>
                    <option value="error">错误</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Tag size={10} /> 分类
                  </label>
                  <select
                    value={queryParams.category}
                    onChange={(e) => updateQuery({ category: e.target.value, page: 1 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all"
                  >
                    <option value="all">全部类型</option>
                    {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Tag size={10} /> 子分类
                  </label>
                  <select
                    value={queryParams.sub_type}
                    onChange={(e) => updateQuery({ sub_type: e.target.value, page: 1 })}
                    disabled={queryParams.event_type === 'all' || currentSubTypes.length === 0}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="all">{queryParams.event_type === 'all' ? '先选事件类型' : '全部子分类'}</option>
                    {currentSubTypes.map(sub => <option key={sub.sub_type} value={sub.sub_type}>{sub.label_zh}</option>)}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Calendar size={10} /> 开始日期
                  </label>
                  <input
                    type="date"
                    value={queryParams.startDate}
                    onChange={(e) => updateQuery({ startDate: e.target.value, page: 1 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Calendar size={10} /> 结束日期
                  </label>
                  <input
                    type="date"
                    value={queryParams.endDate}
                    onChange={(e) => updateQuery({ endDate: e.target.value, page: 1 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-300 focus:bg-white transition-all"
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>

      {/* ============ 5. 日志流（深色控制台） ============ */}
      <div className="bg-slate-900 rounded-2xl overflow-hidden border border-slate-800 shadow-xl flex-1 min-h-[460px] flex flex-col">
        {/* 顶部控制条 */}
        <div className="px-4 py-2.5 bg-slate-800/60 border-b border-slate-800 flex flex-wrap items-center justify-between shrink-0 gap-3">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 flex items-center justify-center">
              <Terminal size={13} className="text-emerald-400" strokeWidth={2.5} />
            </div>
            <div>
              <h3 className="font-bold text-slate-200 text-[12px] leading-none">日志流</h3>
              <p className="text-[10px] text-slate-500 mt-0.5">共 <span className="text-slate-300 font-semibold tabular-nums">{total.toLocaleString()}</span> 条</p>
            </div>
            {/* 暂停/继续 */}
            <button
              onClick={() => setPaused(!paused)}
              aria-label={paused ? '继续接收日志' : '暂停接收日志'}
              aria-pressed={paused}
              className={`ml-2 flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold transition-colors border ${
                paused
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30 hover:bg-amber-500/25'
                  : 'bg-slate-700/50 text-slate-400 border-slate-700 hover:bg-slate-700'
              }`}
            >
              {paused ? <Play size={10} /> : <Pause size={10} />}
              {paused ? '已暂停' : '监听中'}
            </button>
          </div>

          {/* 激活过滤 chips */}
          <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto">
            {activeFilters.length > 0 ? (
              activeFilters.map(f => <FilterChip key={f.key} label={f.label} onRemove={f.onRemove} />)
            ) : (
              <span className="text-[10px] text-slate-500 italic">显示全部日志</span>
            )}
          </div>

          {/* 右侧操作 */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* V3.2: 自动滚动特性已移除（与 react-window 1.8.11 commit 竞态无法稳定工作） */}
            <span
              className="px-2 py-1 text-[10px] font-semibold rounded-md bg-slate-700/50 text-slate-400 border border-slate-700 italic"
              title="请手动滚动查看新日志；V3.2 移除自动滚动特性"
            >
              手动滚动模式
            </span>
            <button
              onClick={() => exportLogs('csv')}
              disabled={!logs.length}
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded-md transition-colors"
              aria-label={`导出本页 ${logs.length} 条日志为 CSV`}
              title={`仅导出当前页的 ${logs.length} 条记录，全量导出尚未提供`}
            >
              <Download size={11} /> 导出本页 CSV（{logs.length} 条）
            </button>
            <button
              onClick={() => exportLogs('json')}
              disabled={!logs.length}
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/20 rounded-md transition-colors"
              aria-label={`导出本页 ${logs.length} 条日志为 JSON`}
              title={`仅导出当前页的 ${logs.length} 条记录，全量导出尚未提供`}
            >
              <Download size={11} /> 导出本页 JSON（{logs.length} 条）
            </button>
          </div>
        </div>

        {/* 列表区 — ref 绑到容器，配合 ResizeObserver 动态高度（V3.2 移除自动滚动后无 outerRef） */}
        <div ref={listContainerRef} className="flex-1 min-h-0 bg-slate-900/50">
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <Loader2 size={22} className="text-indigo-400 animate-spin" />
              <span className="ml-2.5 text-sm text-slate-400">正在加载日志...</span>
            </div>
          ) : logs.length === 0 ? (
            <EmptyState
              icon={<div className="w-14 h-14 rounded-2xl bg-slate-800/50 flex items-center justify-center"><Terminal size={22} className="text-slate-600" /></div>}
              title="暂无日志记录"
              hint="系统运行日志将在此处实时展示"
              height={undefined as any}
            />
          ) : (
            <VirtualList
              height={listHeight}
              itemCount={logs.length}
              itemSize={ROW_HEIGHT[density]}
              width="100%"
              itemData={virtualItemData}
              itemKey={virtualLogKey}
              className="scrollbar-thin"
            >
              {VirtualLogRow}
            </VirtualList>
          )}
        </div>

        {/* 底部状态栏 */}
        <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-800/40 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5 text-emerald-500/70 text-[10px] font-mono italic">
            <span className="text-emerald-500 font-bold">{'>'}</span>
            <span className={wsConnected && !paused ? 'animate-pulse' : ''}>
              {paused ? '已暂停 · 新日志缓存中...' : wsConnected ? '正在监听遥测数据流...' : '等待连接实时推送...'}
            </span>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => goToPage(1)}
                disabled={queryParams.page <= 1}
                aria-label="第一页"
                className="px-2 py-1 rounded-md bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed text-[10px] font-bold"
              >
                «
              </button>
              <button
                onClick={() => goToPage(queryParams.page - 1)}
                disabled={queryParams.page <= 1}
                aria-label="上一页"
                className="p-1 rounded-md bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft size={12} />
              </button>
              <span className="text-[10px] font-mono text-slate-500 px-1 tabular-nums">
                {queryParams.page} / {totalPages}
              </span>
              <button
                onClick={() => goToPage(queryParams.page + 1)}
                disabled={queryParams.page >= totalPages}
                aria-label="下一页"
                className="p-1 rounded-md bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight size={12} />
              </button>
              <div className="flex items-center gap-1 ml-2 pl-2 border-l border-slate-700">
                <span className="text-[10px] text-slate-500">跳转</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={jumpPage}
                  onChange={(e) => setJumpPage(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleJumpPage(); }}
                  className="ds-input-console w-12 px-1.5 py-0.5 text-[10px] font-mono"
                  aria-label="跳转到页码"
                />
                <button
                  onClick={handleJumpPage}
                  className="px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300 hover:text-indigo-200 bg-indigo-500/10 hover:bg-indigo-500/20 rounded transition-colors"
                >
                  Go
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <details className="ds-card p-4 shrink-0" onToggle={event => setShowAnalytics(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-semibold">日志统计与趋势</summary>
        {showAnalytics && <div className="mt-4 space-y-3">
          {/* ============ 3. 统计卡（4 列） ============ */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="总日志" value={stats?.total || 0} icon={<Database size={16} />} accent="indigo" />
            <StatCard label="错误" value={stats?.errorCount || 0} icon={<Bug size={16} />} accent="rose" />
            <StatCard label="警告" value={stats?.warnCount || 0} icon={<AlertTriangle size={16} />} accent="amber" />
            <StatCard label="成功" value={stats?.successCount || 0} icon={<CheckCircle size={16} />} accent="emerald" />
          </div>

          {/* ============ 4. 图表区 ============ */}
          {/* Row 1: 折线图 8 列 + 环形图 4 列 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-8">
              <TrendLineChart
                data={dailyStats}
                timeRange={timeRange}
                onChangeRange={(r) => setRange(r)}
                density={density}
              />
            </div>
            <div className="lg:col-span-4">
              <EventTypeDonut
                mode={queryParams.event_type === 'all' ? 'event_type' : 'sub_type'}
                data={queryParams.event_type === 'all'
                  ? eventTypeStats.map(s => ({ event_type: s.event_type, count: s.count }))
                  : resolvedSubTypeStats
                }
                total={currentEventTypeTotal}
                title={queryParams.event_type === 'all'
                  ? '事件类型分布'
                  : `${currentEventTypeLabel} · 子分类分布`
                }
                centerLabel={queryParams.event_type === 'all' ? '总日志' : '该类型'}
                onClearFilter={queryParams.event_type !== 'all' ? () => updateQuery({ event_type: 'all' }) : undefined}
                density={density}
              />
            </div>
          </div>

          {/* Row 2: 分类条形 6 列 + 时段柱图 6 列 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-6">
              <CategoryBarChart data={categoryStats} density={density} />
            </div>
            <div className="lg:col-span-6">
              <HourlyBarChart data={hourlyStats} density={density} />
            </div>
          </div>
        </div>}
      </details>

      {/* 详情抽屉 */}
      <DetailDrawer log={selectedLog} onClose={() => setSelectedLog(null)} onCopy={handleCopy} />
    </div>
  );
};

export default LogView;
