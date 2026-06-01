import React, { useState } from 'react';
import {
  Search, Filter, Download, Terminal, AlertTriangle, Info,
  CheckCircle, Bug, ChevronLeft, ChevronRight, RefreshCw,
  Calendar, Tag, Activity, X, Loader2, Wifi, WifiOff, ChevronUp, ChevronDown
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { RoleType, SystemMode } from '../types';
import useLogLogic from '../hooks/useLogLogic';

interface LogViewProps {
  userRole: RoleType;
  systemMode: SystemMode;
}

const levelOptions = [
  { value: 'all', label: '全部级别' },
  { value: 'debug', label: '调试', color: 'var(--text-muted)' },
  { value: 'info', label: '信息', color: 'var(--accent)' },
  { value: 'success', label: '成功', color: 'var(--success)' },
  { value: 'warn', label: '警告', color: 'var(--warning)' },
  { value: 'error', label: '错误', color: 'var(--danger)' }
];

const LogView: React.FC<LogViewProps> = ({ userRole, systemMode }) => {
  const {
    logs,
    categories,
    eventTypes,
    eventTypeRegistry,
    subTypeCache,
    stats,
    dailyStats,
    categoryStats,
    loading,
    totalPages,
    total,
    wsConnected,
    queryParams,
    updateQuery,
    goToPage,
    refresh,
    fetchDailyStats,
    fetchSubTypes
  } = useLogLogic();

  const [showFilters, setShowFilters] = useState(false);
  const [keywordInput, setKeywordInput] = useState('');
  const [selectedLog, setSelectedLog] = useState<typeof logs[0] | null>(null);

  const handleSearch = () => {
    updateQuery({ keyword: keywordInput, page: 1 });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSearch();
  };

  const handleClearKeyword = () => {
    setKeywordInput('');
    updateQuery({ keyword: '', page: 1 });
  };

  const handleEventTypeChange = (event_type: string) => {
    updateQuery({ event_type, page: 1 });
  };

  const handleSubTypeChange = (sub_type: string) => {
    updateQuery({ sub_type, page: 1 });
  };

  const handleLevelChange = (level: string) => {
    updateQuery({ level, page: 1 });
  };

  const handleCategoryChange = (category: string) => {
    updateQuery({ category, page: 1 });
  };

  const handleDateChange = (field: 'startDate' | 'endDate', value: string) => {
    updateQuery({ [field]: value, page: 1 });
  };

  const handleResetFilters = () => {
    setKeywordInput('');
    updateQuery({ event_type: 'all', sub_type: 'all', level: 'all', category: 'all', keyword: '', startDate: '', endDate: '', page: 1 });
  };

  const exportLogs = (format: 'json' | 'csv') => {
    const dataToExport = logs.map(log => ({
      时间: log.timestamp,
      类型: log.event_type,
      级别: log.level,
      分类: log.category,
      消息: log.message,
      操作员: log.operator || '',
      详情: JSON.stringify(log.event_data)
    }));

    let content: string;
    let filename: string;
    let mimeType: string;

    if (format === 'json') {
      content = JSON.stringify(dataToExport, null, 2);
      filename = `system_logs_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = ['时间,类型,级别,分类,消息,操作员,详情'];
      const rows = dataToExport.map(row =>
        `"${row.时间}","${row.类型}","${row.级别}","${row.分类}","${row.消息.replace(/"/g, '""')}","${row.操作员}","${row.详情.replace(/"/g, '""')}"`
      );
      content = [headers.join('\n'), ...rows].join('\n');
      filename = `system_logs_${Date.now()}.csv`;
      mimeType = 'text/csv';
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatTimestamp = (ts: string) => {
    if (!ts) return '--';
    try {
      const date = new Date(ts);
      const hh = String(date.getHours()).padStart(2, '0');
      const mm = String(date.getMinutes()).padStart(2, '0');
      const ss = String(date.getSeconds()).padStart(2, '0');
      const mon = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${mon}-${day} ${hh}:${mm}:${ss}`;
    } catch {
      return ts;
    }
  };

  const getLevelStyle = (level: string) => {
    switch(level) {
      case 'error': return 'text-rose-400 border-rose-500/20 bg-rose-500/10';
      case 'warn': return 'text-amber-400 border-amber-500/20 bg-amber-500/10';
      case 'success': return 'text-emerald-400 border-emerald-500/20 bg-emerald-500/10';
      case 'debug': return 'text-slate-400 border-slate-500/20 bg-slate-500/10';
      default: return 'text-blue-400 border-blue-500/20 bg-blue-500/10';
    }
  };

  const getLevelText = (level: string) => {
    switch(level) {
      case 'error': return '错误';
      case 'warn': return '警告';
      case 'success': return '成功';
      case 'debug': return '调试';
      case 'info': return '信息';
      default: return level;
    }
  };

  const getLevelIcon = (level: string) => {
    switch(level) {
      case 'error': return <Bug size={12} />;
      case 'warn': return <AlertTriangle size={12} />;
      case 'success': return <CheckCircle size={12} />;
      default: return <Info size={12} />;
    }
  };

  const getEventTypeColor = (type: string) => {
    switch(type) {
      case 'system': return 'bg-slate-500/20 text-slate-400';
      case 'robot': return 'bg-blue-500/20 text-blue-400';
      case 'task': return 'bg-violet-500/20 text-violet-400';
      case 'algorithm': return 'bg-emerald-500/20 text-emerald-400';
      case 'alarm': return 'bg-rose-500/20 text-rose-400';
      case 'user': return 'bg-amber-500/20 text-amber-400';
      default: return 'bg-slate-500/20 text-slate-400';
    }
  };

  const getEventTypeText = (type: string) => {
    const found = eventTypeRegistry.find(e => e.event_type === type);
    return found ? found.label_zh : type;
  };

  // 派生：当前 event_type 下的子分类列表
  const currentSubTypes = queryParams.event_type !== 'all'
    ? (subTypeCache[queryParams.event_type] || [])
    : [];

  const activeFilterCount = [
    queryParams.event_type !== 'all',
    queryParams.sub_type !== 'all',
    queryParams.level !== 'all',
    queryParams.category !== 'all',
    queryParams.keyword !== '',
    queryParams.startDate !== '',
    queryParams.endDate !== ''
  ].filter(Boolean).length;

  return (
    <div className="max-w-[1800px] mx-auto w-full h-full flex flex-col gap-4">
      {/* 搜索栏 */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm shrink-0">
        <div className="flex items-center gap-4">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input
              type="text"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="搜索日志内容..."
              className="w-full pl-12 pr-10 py-3 bg-slate-50 border border-slate-100 rounded-2xl font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all"
            />
            {keywordInput && (
              <button
                onClick={handleClearKeyword}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button
            onClick={handleSearch}
            className="flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white rounded-2xl font-bold hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-600/20"
          >
            <Search size={16} /> 搜索
          </button>
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-2 px-5 py-3 rounded-2xl font-bold transition-all border relative ${
              showFilters || activeFilterCount > 0
                ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Filter size={16} /> 筛选
            {activeFilterCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-indigo-600 text-white text-xs font-semibold rounded-full flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            onClick={refresh}
            className="flex items-center gap-2 px-5 py-3 bg-slate-50 text-slate-700 rounded-2xl font-bold hover:bg-slate-100 transition-all border border-slate-200"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
        </div>

        {/* 事件类型标签切换 */}
        <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider mr-2">事件类型:</span>
          {eventTypeRegistry.map(opt => (
            <button
              key={opt.event_type}
              onClick={() => handleEventTypeChange(opt.event_type)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                queryParams.event_type === opt.event_type
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {opt.label_zh}
            </button>
          ))}
        </div>

        {/* 筛选面板 */}
        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="mt-5 pt-5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                {/* 日志级别 */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Activity size={12} /> 日志级别
                  </label>
                  <select
                    value={queryParams.level}
                    onChange={(e) => handleLevelChange(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    {levelOptions.map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                {/* 操作类型 */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Tag size={12} /> 分类
                  </label>
                  <select
                    value={queryParams.category}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    <option value="all">全部类型</option>
                    {categories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>

                {/* 子分类（按当前 event_type 联动） */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Tag size={12} /> 子分类
                  </label>
                  <select
                    value={queryParams.sub_type}
                    onChange={(e) => handleSubTypeChange(e.target.value)}
                    disabled={queryParams.event_type === 'all' || currentSubTypes.length === 0}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="all">{queryParams.event_type === 'all' ? '先选事件类型' : '全部子分类'}</option>
                    {currentSubTypes.map(sub => (
                      <option key={sub.sub_type} value={sub.sub_type}>{sub.label_zh}</option>
                    ))}
                  </select>
                </div>

                {/* 开始日期 */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar size={12} /> 开始日期
                  </label>
                  <input
                    type="date"
                    value={queryParams.startDate}
                    onChange={(e) => handleDateChange('startDate', e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                {/* 结束日期 */}
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar size={12} /> 结束日期
                  </label>
                  <input
                    type="date"
                    value={queryParams.endDate}
                    onChange={(e) => handleDateChange('endDate', e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              {activeFilterCount > 0 && (
                <div className="mt-4 flex items-center justify-between">
                  <span className="text-xs text-slate-400">
                    已激活 {activeFilterCount} 个筛选条件，共 {total} 条记录
                  </span>
                  <button
                    onClick={handleResetFilters}
                    className="text-xs font-bold text-indigo-500 hover:text-indigo-700 transition-colors"
                  >
                    清除所有筛选
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 统计卡片 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 shrink-0">
        {[
          { label: '总日志数', value: stats?.total || 0, color: 'var(--text)', bg: 'var(--surface)', border: 'var(--border)' },
          { label: '错误', value: stats?.errorCount || 0, color: 'var(--danger)', bg: 'var(--danger-bg)', border: 'var(--danger-border)' },
          { label: '警告', value: stats?.warnCount || 0, color: 'var(--warning)', bg: 'var(--warning-bg)', border: 'var(--warning-border)' },
          { label: '成功', value: stats?.successCount || 0, color: 'var(--success)', bg: 'var(--success-bg)', border: 'var(--success-border)' }
        ].map((stat, i) => (
          <div key={i} className="rounded-2xl p-5 border" style={{ background: stat.bg, borderColor: stat.border }}>
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-1">{stat.label}</p>
            <p className="text-2xl font-bold" style={{ color: stat.color }}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* 每日统计曲线（始终渲染外壳，避免 layout shift） */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm shrink-0">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <Activity size={18} className="text-indigo-500" />
            <h3 className="font-bold text-slate-700">每日日志统计曲线</h3>
            <span className="text-xs font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
              近 7 天 · 实时更新
            </span>
          </div>
          <button
            onClick={() => fetchDailyStats(7, queryParams.event_type)}
            className="flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-slate-600 transition-colors"
          >
            <RefreshCw size={12} /> 刷新
          </button>
        </div>
        {dailyStats.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={dailyStats} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: '#94a3b8' }}
                tickFormatter={(val) => val.slice(5)}
              />
              <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} allowDecimals={false} />
              <Tooltip
                contentStyle={{
                  background: '#1e293b',
                  border: 'none',
                  borderRadius: 12,
                  color: '#e2e8f0',
                  fontSize: 12
                }}
                labelStyle={{ color: '#94a3b8', fontSize: 10 }}
                itemStyle={{ fontSize: 11 }}
              />
              <Legend
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
              />
              <Line type="monotone" dataKey="total"        name="总日志" stroke="#6366f1" strokeWidth={2} dot={{ r: 3, fill: '#6366f1' }} activeDot={{ r: 5 }} />
              <Line type="monotone" dataKey="successCount" name="成功"   stroke="#10b981" strokeWidth={2} dot={{ r: 3, fill: '#10b981' }} activeDot={{ r: 5 }} />
              <Line type="monotone" dataKey="warnCount"    name="警告"   stroke="#f59e0b" strokeWidth={2} dot={{ r: 3, fill: '#f59e0b' }} activeDot={{ r: 5 }} />
              <Line type="monotone" dataKey="errorCount"   name="错误"   stroke="#ef4444" strokeWidth={2} dot={{ r: 3, fill: '#ef4444' }} activeDot={{ r: 5 }} />
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className="h-[300px] flex items-center justify-center text-slate-400 text-sm">
            暂无统计数据
          </div>
        )}
      </div>

      {/* 日志控制台 — flex-1 吃掉所有剩余高度，min-h-0 让内部可滚动 */}
      <div className="bg-slate-900 rounded-3xl overflow-hidden border border-slate-800 shadow-2xl flex-1 min-h-0 flex flex-col">
        <div className="p-5 bg-slate-800/50 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Terminal size={20} className="text-emerald-500" />
            <h3 className="font-bold text-slate-200">系统诊断日志</h3>
            <span className="text-xs font-semibold text-slate-500 bg-slate-700/50 px-2 py-0.5 rounded-full">
              {total} 条记录
            </span>
          </div>
          <div className="flex items-center gap-4">
            {/* 实时连接状态 */}
            <div className="flex items-center gap-2">
              {wsConnected ? (
                <>
                  <Wifi size={14} className="text-emerald-400" />
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">实时监听</span>
                </>
              ) : (
                <>
                  <WifiOff size={14} className="text-slate-500" />
                  <span className="w-2 h-2 rounded-full bg-slate-500" />
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">离线</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 ml-4 border-l border-slate-700 pl-4">
              <button
                onClick={() => exportLogs('csv')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded-lg transition-colors"
                title="导出为 CSV"
              >
                <Download size={11} />CSV
              </button>
              <button
                onClick={() => exportLogs('json')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-violet-400 bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/20 rounded-lg transition-colors"
                title="导出为 JSON"
              >
                <Download size={11} />JSON
              </button>
            </div>
          </div>
        </div>

        <div className="p-2 space-y-0.5 flex-1 min-h-0 overflow-y-auto scrollbar-hide">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 size={24} className="text-indigo-400 animate-spin" />
              <span className="ml-3 text-sm text-slate-400">正在加载日志...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-slate-500">
              <Terminal size={40} className="text-slate-600 mb-4" />
              <p className="text-sm font-bold">暂无日志记录</p>
              <p className="text-xs text-slate-600 mt-1">系统运行日志将在此处实时展示</p>
            </div>
          ) : (
            logs.map((log) => (
              <div
                key={log.id}
                onClick={() => setSelectedLog(selectedLog?.id === log.id ? null : log)}
                className={`group flex items-start gap-3 p-3 rounded-xl hover:bg-slate-800/50 transition-colors cursor-pointer border ${
                  selectedLog?.id === log.id ? 'border-indigo-500/30 bg-slate-800/30' : 'border-transparent'
                }`}
              >
                <span className="text-xs font-semibold text-slate-600 mono pt-1 shrink-0 min-w-[120px]">
                  [{formatTimestamp(log.timestamp)}]
                </span>
                <span className={`px-2 py-0.5 rounded text-xs font-semibold uppercase tracking-wider shrink-0 ${getEventTypeColor(log.event_type)}`}>
                  {getEventTypeText(log.event_type)}
                </span>
                <div className={`px-2 py-0.5 rounded border text-xs font-semibold uppercase tracking-wider shrink-0 flex items-center gap-1 ${getLevelStyle(log.level)}`}>
                  {getLevelIcon(log.level)} {getLevelText(log.level)}
                </div>
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-semibold text-indigo-500/60 uppercase tracking-wider mr-2">[{log.category}]</span>
                  <span className="text-sm text-slate-300 font-medium leading-relaxed">{log.message}</span>
                  {log.operator && (
                    <span className="text-xs text-slate-600 ml-2">— {log.operator}</span>
                  )}
                </div>
                <div className="shrink-0">
                  {selectedLog?.id === log.id ? (
                    <ChevronUp size={14} className="text-slate-500" />
                  ) : (
                    <ChevronDown size={14} className="text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity" />
                  )}
                </div>

                {/* 展开的详情面板 */}
                <AnimatePresence>
                  {selectedLog?.id === log.id && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="w-full col-span-full border-t border-slate-700/50 mt-2 pt-2"
                    >
                      <div className="grid grid-cols-2 gap-4 text-xs">
                        <div className="bg-slate-800/50 rounded-xl p-3">
                          <p className="text-slate-500 mb-1">ID</p>
                          <p className="text-slate-300 font-mono">{log.id}</p>
                        </div>
                        <div className="bg-slate-800/50 rounded-xl p-3">
                          <p className="text-slate-500 mb-1">事件数据</p>
                          <pre className="text-slate-300 font-mono text-[10px] overflow-x-auto max-h-32">
                            {JSON.stringify(log.event_data, null, 2)}
                          </pre>
                        </div>
                        {log.algo_image && (
                          <div className="col-span-2 bg-slate-800/50 rounded-xl p-3">
                            <p className="text-slate-500 mb-1">算法图片</p>
                            <img src={`data:image/jpeg;base64,${log.algo_image}`} alt="algo result" className="max-w-xs rounded-lg" />
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))
          )}

          {/* 底部状态栏 */}
          <div className="p-3 border-t border-slate-800 mt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 text-emerald-500/50 italic text-xs mono">
                <span>{'>'}</span>
                <span className={wsConnected ? 'animate-pulse underline decoration-emerald-500/30' : ''}>
                  {wsConnected ? '正在监听遥测数据流...' : '等待连接实时推送...'}
                </span>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goToPage(1)}
                    disabled={queryParams.page <= 1}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs font-semibold text-slate-500 mono">
                    第 {queryParams.page} / {totalPages} 页
                  </span>
                  <button
                    onClick={() => goToPage(queryParams.page + 1)}
                    disabled={queryParams.page >= totalPages}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 日志详情侧边栏 (可选) */}
      <AnimatePresence>
        {selectedLog && (
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed right-0 top-0 bottom-0 w-96 bg-slate-800 border-l border-slate-700 shadow-2xl z-50 overflow-y-auto"
          >
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <h3 className="font-bold text-slate-200 text-lg">日志详情</h3>
                <button
                  onClick={() => setSelectedLog(null)}
                  className="p-2 rounded-lg hover:bg-slate-700 text-slate-400 hover:text-slate-200 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-900 rounded-xl p-3">
                    <p className="text-xs text-slate-500 mb-1">ID</p>
                    <p className="text-sm text-slate-200 font-mono">{selectedLog.id}</p>
                  </div>
                  <div className="bg-slate-900 rounded-xl p-3">
                    <p className="text-xs text-slate-500 mb-1">事件类型</p>
                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${getEventTypeColor(selectedLog.event_type)}`}>
                      {getEventTypeText(selectedLog.event_type)}
                    </span>
                  </div>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">时间</p>
                  <p className="text-sm text-slate-200 font-mono">{selectedLog.timestamp}</p>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">级别</p>
                  <div className={`inline-flex items-center gap-1.5 px-2 py-1 rounded ${getLevelStyle(selectedLog.level)}`}>
                    {getLevelIcon(selectedLog.level)} {getLevelText(selectedLog.level)}
                  </div>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">分类</p>
                  <p className="text-sm text-slate-200">{selectedLog.category}</p>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">消息</p>
                  <p className="text-sm text-slate-200 leading-relaxed">{selectedLog.message}</p>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">操作员</p>
                  <p className="text-sm text-slate-200">{selectedLog.operator || 'system'}</p>
                </div>

                <div className="bg-slate-900 rounded-xl p-3">
                  <p className="text-xs text-slate-500 mb-1">事件数据</p>
                  <pre className="text-xs text-slate-300 font-mono overflow-x-auto max-h-64">
                    {JSON.stringify(selectedLog.event_data, null, 2)}
                  </pre>
                </div>

                {selectedLog.algo_image && (
                  <div className="bg-slate-900 rounded-xl p-3">
                    <p className="text-xs text-slate-500 mb-2">算法结果图片</p>
                    <img src={`data:image/jpeg;base64,${selectedLog.algo_image}`} alt="algo result" className="w-full rounded-lg" />
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default LogView;