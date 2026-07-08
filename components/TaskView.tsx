import React, { useState, useEffect, useRef } from 'react';
import {
  PlusCircle, Target, Package, Layers, PlayCircle, CheckCircle2,
  Clock, MoreHorizontal, Zap, ListChecks, Lock, AlertCircle,
  ChevronDown, Search, X, Loader2, Trash2, RefreshCw,
  ChevronLeft, ChevronRight, PauseCircle, XCircle, Filter,
  Activity, TrendingUp, BarChart2, RotateCcw, SlidersHorizontal, Cpu, Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { RoleType, SystemMode } from '../types';
import useTaskLogic, { TaskType, TaskStatus, TaskPriority } from '../hooks/useTaskLogic';
import useModelManagement, { Model } from '../hooks/useModelManagement';
import { useTrainingLogic } from '../hooks/useTrainingLogic';
import AlgorithmTrainingPanel from './AlgorithmTrainingPanel';
import { useTranslation } from 'react-i18next';

interface TaskViewProps {
  currentTask: any;
  history: any[];
  onStartTask: (task: any) => void;
  userRole: RoleType;
  systemMode: SystemMode;
  username?: string;
}

const TASK_TYPE_MAP: Record<TaskType, { label: string; icon: any; color: string; bg: string }> = {
  grasp:   { label: '抓取', icon: Package,   color: 'var(--primary)', bg: 'var(--primary-bg)' },
  place:   { label: '堆叠', icon: Layers,   color: 'var(--camera-local)', bg: 'var(--camera-local-bg)' },
  inspect: { label: '扫描', icon: Target,  color: 'var(--accent)',   bg: 'var(--accent-bg)' },
  teach:   { label: '循环', icon: Clock,    color: 'var(--warning)',  bg: 'var(--warning-bg)' }
};

const STATUS_MAP: Record<TaskStatus, { label: string; color: string; bg: string; dot: string }> = {
  pending:   { label: '待执行', color: 'var(--text-muted)',  bg: 'var(--surface)', dot: 'var(--text-muted)' },
  running:   { label: '执行中', color: 'var(--primary)',  bg: 'var(--primary-bg)', dot: 'var(--primary)' },
  completed: { label: '已完成', color: 'var(--success)', bg: 'var(--success-bg)', dot: 'var(--success)' },
  failed:    { label: '已失败', color: 'var(--danger)',   bg: 'var(--danger-bg)',    dot: 'var(--danger)' },
  paused:    { label: '已暂停', color: 'var(--warning)',  bg: 'var(--warning-bg)',  dot: 'var(--warning)' }
};

const PRIORITY_MAP: Record<TaskPriority, { label: string; color: string }> = {
  high:   { label: '高', color: 'text-rose-600' },
  normal: { label: '普通', color: 'text-slate-500' },
  low:    { label: '低', color: 'text-slate-300' }
};

const TaskView: React.FC<TaskViewProps> = ({
  currentTask: parentCurrentTask,
  history,
  onStartTask,
  userRole,
  systemMode,
  username = '未知'
}) => {
  const { t } = useTranslation();
  const isAdmin = userRole === 'admin';
  const isOperator = userRole === 'operator';
  const isMaintenance = systemMode === 'MAINTENANCE';

  const {
    tasks, stats, loading, currentTask,
    total, totalPages, queryParams,
    fetchTasks, fetchStats,
    createTask, startTask, completeTask,
    failTask, deleteTask, goToPage,
    setStatusFilter, setKeyword
  } = useTaskLogic(username);

  // 表单状态
  const [formData, setFormData] = useState({
    name: '',
    type: 'grasp' as TaskType,
    target: 'Zone-A',
    priority: 'normal' as TaskPriority,
    description: ''
  });
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
  const [statusFilter, setLocalStatusFilter] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [tab, setTab] = useState<'all' | 'pending' | 'running' | 'completed'>('all');

  // 初始化加载（使用 ref 打破循环依赖）
  const fetchTasksRef = useRef(fetchTasks);
  fetchTasksRef.current = fetchTasks;

  useEffect(() => {
    const map: Record<string, string> = { all: '', pending: 'pending', running: 'running', completed: 'completed' };
    setLocalStatusFilter(map[tab]);
    fetchTasksRef.current({ status: map[tab], page: 1 });
  }, [tab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || submitting) return;
    setSubmitting(true);
    try {
      const ok = await createTask({
        name: formData.name || `${t('task.defaultTaskName')} ${Date.now()}`,
        type: formData.type,
        target: formData.target,
        priority: formData.priority,
        description: formData.description
      });
      if (ok) {
        setFormData({ name: '', type: 'grasp', target: 'Zone-A', priority: 'normal', description: '' });
        setShowCreateForm(false);
        setTab('pending');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStart = async (id: number) => {
    const task = tasks.find(t => t.id === id);
    if (task) {
      await startTask(id, username);
      onStartTask(task);
    }
  };

  const handleComplete = async (id: number) => {
    await completeTask(id, username);
  };

  const handleFail = async (id: number) => {
    await failTask(id, t('task.actions.manualTerminated'), username);
  };

  const handleDelete = async (id: number) => {
    await deleteTask(id, username);
    setDeleteConfirm(null);
  };

  const handleSearch = () => {
    setKeyword(keywordInput);
  };

  const handleClearSearch = () => {
    setKeywordInput('');
    setKeyword('');
  };

  const exportTasks = (format: 'json' | 'csv') => {
    const dataToExport = tasks.map(task => ({
      ID: task.id,
      [t('task.export.name')]: task.name,
      [t('task.export.type')]: task.type,
      [t('task.export.target')]: task.target,
      [t('task.export.status')]: task.status,
      [t('task.export.priority')]: task.priority || 'normal',
      [t('task.export.description')]: task.description || '',
      [t('task.export.createdAt')]: task.created_at
    }));

    let content: string;
    let filename: string;
    let mimeType: string;

    if (format === 'json') {
      content = JSON.stringify(dataToExport, null, 2);
      filename = `task_records_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = Object.keys(dataToExport[0] || {}).join(',');
      const rows = dataToExport.map(row =>
        Object.values(row).map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')
      );
      content = [headers, ...rows].join('\n');
      filename = `task_records_${Date.now()}.csv`;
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

  const getTypeInfo = (type: TaskType) => TASK_TYPE_MAP[type] || TASK_TYPE_MAP.grasp;
  const getStatusInfo = (status: TaskStatus) => STATUS_MAP[status] || STATUS_MAP.pending;

  // 统计数字
  const statCards = [
    { label: t('task.stats.total'), value: stats.total, icon: BarChart2, color: 'var(--text)', bg: 'var(--surface)', border: 'var(--border)' },
    { label: t('task.stats.pending'), value: stats.pending, icon: Clock, color: 'var(--text-muted)', bg: 'var(--surface)', border: 'var(--border)' },
    { label: t('task.stats.running'), value: stats.running, icon: Activity, color: 'var(--primary)', bg: 'var(--primary-bg)', border: 'var(--primary-border)' },
    { label: t('task.stats.completed'), value: stats.completed, icon: CheckCircle2, color: 'var(--success)', bg: 'var(--success-bg)', border: 'var(--success-border)' },
    { label: t('task.stats.failed'), value: stats.failed, icon: XCircle, color: 'var(--danger)', bg: 'var(--danger-bg)', border: 'var(--danger-border)' }
  ];

  return (
    <div className="max-w-[1400px] mx-auto px-2 space-y-3">
      {/* 顶部统计卡片 */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {statCards.map((card, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className={`${card.bg} ${card.border} rounded-2xl p-4 border`}
          >
            <div className="flex items-center gap-2 mb-1.5">
              <card.icon size={13} className={card.color} />
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{card.label}</span>
            </div>
            <p className={`text-2xl font-black ${card.color}`}>{card.value}</p>
          </motion.div>
        ))}
      </div>

      {/* 任务列表区域 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* 左侧：发布新任务 */}
        <div className="lg:col-span-1 space-y-3">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
            {!isAdmin ? (
              <div className="flex items-center gap-3 p-4">
                <div className="w-9 h-9 bg-slate-100 rounded-xl flex items-center justify-center">
                  <Lock size={16} className="text-slate-400" />
                </div>
                <div>
                  <p className="font-bold text-slate-700 text-sm">{t('task.createTask.title')}</p>
                  <p className="text-xs text-slate-400">{t('task.createTask.adminOnly')}</p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
                  <PlusCircle size={14} style={{ color: 'var(--primary)' }} />
                  {t('task.createTask.createNew')}
                </h3>

                <input
                  type="text"
                  required
                  placeholder={t('task.createTask.namePlaceholder')}
                  className="w-full bg-slate-50 border border-slate-100 rounded-xl px-3 py-2.5 text-sm text-slate-800 focus:outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                  value={formData.name}
                  onChange={e => setFormData({ ...formData, name: e.target.value })}
                />

                <div className="grid grid-cols-4 gap-1.5">
                  {(Object.entries(TASK_TYPE_MAP) as [TaskType, typeof TASK_TYPE_MAP.grasp][]).map(([type, info]) => {
                    const Icon = info.icon;
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => setFormData({ ...formData, type })}
                        className={`flex flex-col items-center gap-1 p-2 rounded-xl border transition-all ${
                          formData.type === type
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                            : 'bg-white border-slate-100 text-slate-500 hover:border-slate-300'
                        }`}
                      >
                        <Icon size={14} />
                        <span className="text-xs font-medium">{info.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    className="bg-slate-50 border border-slate-100 rounded-xl px-2 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-300"
                    value={formData.target}
                    onChange={e => setFormData({ ...formData, target: e.target.value })}
                  >
                    <option value="Zone-A">{t('task.createTask.zoneA')}</option>
                    <option value="Zone-B">{t('task.createTask.zoneB')}</option>
                    <option value="Zone-C">{t('task.createTask.zoneC')}</option>
                    <option value="Loading">{t('task.createTask.conveyor')}</option>
                  </select>
                  <select
                    className="bg-slate-50 border border-slate-100 rounded-xl px-2 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-300"
                    value={formData.priority}
                    onChange={e => setFormData({ ...formData, priority: e.target.value as TaskPriority })}
                  >
                    <option value="high">{t('task.createTask.highPriority')}</option>
                    <option value="normal">{t('task.createTask.normal')}</option>
                    <option value="low">{t('task.createTask.lowPriority')}</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={submitting || isMaintenance}
                  className="w-full py-2 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ background: 'var(--primary)', color: 'white' }}
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <PlusCircle size={14} />}
                  {submitting ? t('task.createTask.creating') : t('task.createTask.create')}
                </button>
              </form>
            )}
          </div>

          {/* 快捷操作说明 */}
          <div className="bg-white rounded-2xl p-5 border-0 shadow-lg shadow-indigo-600/20">
            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">{t('task.quickHelp.title')}</h4>
            <div className="space-y-3">
              {[
                { icon: PlayCircle, label: t('task.quickHelp.start'), desc: t('task.quickHelp.startDesc'), color: 'var(--primary)' },
                { icon: CheckCircle2, label: t('task.quickHelp.complete'), desc: t('task.quickHelp.completeDesc'), color: 'text-emerald-500' },
                { icon: PauseCircle, label: t('task.quickHelp.pause'), desc: t('task.quickHelp.pauseDesc'), color: 'text-amber-500' },
                { icon: XCircle, label: t('task.quickHelp.terminate'), desc: t('task.quickHelp.terminateDesc'), color: 'text-rose-500' },
                { icon: Trash2, label: t('task.quickHelp.delete'), desc: t('task.quickHelp.deleteDesc'), color: 'text-slate-400' }
              ].map((op) => (
                <div key={op.label} className="flex items-center gap-3">
                  <op.icon size={14} className={op.color} />
                  <div>
                    <span className="text-xs font-bold text-slate-700">{op.label}</span>
                    <span className="text-xs text-slate-400 ml-2">{op.desc}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 右侧：任务队列与历史 */}
        <div className="lg:col-span-2 space-y-3">
          {/* 正在运行的活动任务 */}
          <AnimatePresence>
            {currentTask && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="bg-gradient-to-br from-indigo-900 to-violet-900 rounded-2xl p-5 text-white relative overflow-hidden shadow-lg shadow-indigo-600/20"
              >
                <div
                  className="absolute top-0 right-0 p-12 pointer-events-none"
                  style={{ color: 'var(--decor-icon-color)' }}
                  aria-hidden="true"
                  role="presentation"
                >
                  <Zap size={180} strokeWidth={1} />
                </div>
                <div className="relative z-elevated">
                  <div className="flex items-start justify-between mb-5">
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--primary)' }} />
                        <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--primary-light)' }}>{t('task.activeTask.title')}</span>
                      </div>
                      <h3 className="text-2xl font-black tracking-tight">{currentTask.name}</h3>
                      <div className="flex items-center gap-3 mt-2 text-indigo-200/70 text-xs">
                        <span className="px-2 py-0.5 bg-white/10 rounded-full">{getTypeInfo(currentTask.type).label}</span>
                        <span>{t('task.activeTask.target')}: {currentTask.target}</span>
                        <span className={PRIORITY_MAP[currentTask.priority]?.color || ''}>
                          {t('task.activeTask.priority')}: {PRIORITY_MAP[currentTask.priority]?.label || t('task.activeTask.normal')}
                        </span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-4xl font-black tabular-nums">{currentTask.progress || 0}%</div>
                      <div className="text-xs font-semibold uppercase tracking-wider mt-1" style={{ color: 'var(--primary-light)' }}>{t('task.activeTask.progress')}</div>
                      <div className="w-32 h-1.5 rounded-full mt-2 overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.1)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-700"
                          style={{ width: `${currentTask.progress || 0}%`, backgroundColor: 'var(--primary-light)' }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => handleComplete(currentTask.id)}
                      disabled={isMaintenance}
                      className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{ background: 'white', color: 'var(--primary)' }}
                    >
                      <CheckCircle2 size={16} />
                      {isMaintenance ? t('task.activeTask.maintenance') : t('task.activeTask.complete')}
                    </button>
                    <button
                      onClick={() => handleFail(currentTask.id)}
                      disabled={isMaintenance}
                      className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{ background: 'var(--danger)', color: 'white' }}
                    >
                      <XCircle size={16} />
                      {t('task.activeTask.terminate')}
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 任务列表卡片 */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
            {/* 列表头部 */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <ListChecks size={16} style={{ color: 'var(--primary)' }} />
                <h3 className="font-bold text-slate-700 text-sm">{t('task.list.title')}</h3>
                <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded-full">{total} {t('task.list.items')}</span>
              </div>
              <div className="flex items-center gap-2">
                {/* 搜索 */}
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder={t('task.list.searchPlaceholder')}
                    value={keywordInput}
                    onChange={e => setKeywordInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSearch()}
                    className="pl-9 pr-8 py-2 bg-slate-50 border border-slate-100 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 w-40"
                  />
                  {keywordInput && (
                    <button onClick={handleClearSearch} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                      <X size={12} />
                    </button>
                  )}
                </div>
                <button
                  onClick={() => setShowFilters(!showFilters)}
                  className="p-2 rounded-xl border transition-all"
                  style={showFilters ? { background: 'var(--primary-bg)', borderColor: 'var(--primary-border)', color: 'var(--primary)' } : { background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  <Filter size={14} />
                </button>
                <button
                  onClick={() => { fetchTasks(); fetchStats(); }}
                  className="p-2 rounded-xl bg-slate-50 border border-slate-100 text-slate-500 hover:bg-slate-100 transition-all"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <button
                    onClick={() => exportTasks('csv')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-emerald-600 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                    title={t('task.list.exportCsv')}
                  >
                    <Download size={11} />CSV
                  </button>
                  <button
                    onClick={() => exportTasks('json')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-violet-600 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg transition-colors"
                    title={t('task.list.exportJson')}
                  >
                    <Download size={11} />JSON
                  </button>
                </div>
              </div>
            </div>

            {/* Tab 切换 */}
            <div className="px-6 border-b border-slate-100 flex gap-1">
              {(['all', 'pending', 'running', 'completed'] as const).map((tx) => (
                <button
                  key={tx}
                  onClick={() => setTab(tx)}
                  className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 ${
                    tab === tx
                      ? 'text-indigo-600 border-indigo-600'
                      : 'text-slate-400 border-transparent hover:text-slate-600'
                  }`}
                >
                  {{ all: t('task.tabs.all'), pending: t('task.tabs.pending'), running: t('task.tabs.running'), completed: t('task.tabs.completed') }[tx]}
                  {tx !== 'all' && (
                    <span className={`ml-1.5 text-xs px-1.5 py-0.5 rounded-full ${
                      tx === 'pending' ? 'bg-slate-100 text-slate-500' :
                      tx === 'running' ? 'bg-indigo-100 text-indigo-600' :
                      'bg-emerald-100 text-emerald-600'
                    }`}>
                      {stats[tx as keyof typeof stats] || 0}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* 任务列表 */}
            <div className="divide-y divide-slate-100">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <div className="w-10 h-10 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
                  <span className="text-sm text-slate-400">{t('task.list.loading')}</span>
                </div>
              ) : tasks.length === 0 ? (
                <div className="py-16 text-center">
                  <div className="w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Package size={28} className="text-slate-300" />
                  </div>
                  <p className="text-slate-500 font-semibold text-sm mb-1">{t('task.list.noTasks')}</p>
                  <p className="text-slate-400 text-xs">
                    {tab === 'all' ? t('task.list.noTasksHint') : t('task.list.noTasksFilter', { tab: tab === 'pending' ? t('task.tabs.pending') : tab === 'running' ? t('task.tabs.running') : t('task.tabs.completed') })}
                  </p>
                  {isAdmin && tab === 'all' && (
                    <button
                      onClick={() => setShowCreateForm(true)}
                      className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold transition-colors"
                      style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                    >
                      {t('task.list.createTask')}
                    </button>
                  )}
                </div>
              ) : (
                tasks.map((task) => {
                  const typeInfo = getTypeInfo(task.type);
                  const statusInfo = getStatusInfo(task.status);
                  const TypeIcon = typeInfo.icon;
                  const isRunning = task.status === 'running';
                  const isPending = task.status === 'pending';
                  const isCompleted = task.status === 'completed';
                  const isFailed = task.status === 'failed';

                  return (
                    <div key={task.id} className="p-4 hover:bg-slate-50/50 transition-colors group">
                      <div className="flex items-center gap-4">
                        {/* 图标 */}
                        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${typeInfo.bg}`}>
                          <TypeIcon size={22} className={typeInfo.color} />
                        </div>

                        {/* 信息 */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-slate-800 truncate">{task.name}</h4>
                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider ${statusInfo.bg}`}>
                              {statusInfo.label}
                            </span>
                            {task.priority === 'high' && (
                              <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 rounded text-xs font-semibold">{t('task.list.highPriority')}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1 text-xs text-slate-400 font-medium">
                            <span>{typeInfo.label}</span>
                            <div className="w-1 h-1 rounded-full bg-slate-200" />
                            <span>{task.target}</span>
                            <div className="w-1 h-1 rounded-full bg-slate-200" />
                            <span>{task.created_at}</span>
                            {task.operator && (
                              <>
                                <div className="w-1 h-1 rounded-full bg-slate-200" />
                                <span>{t('task.list.operator')}: {task.operator}</span>
                              </>
                            )}
                          </div>
                          {task.error_msg && (
                            <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                              <AlertCircle size={10} /> {task.error_msg}
                            </p>
                          )}
                        </div>

                        {/* 进度条（运行中） */}
                        {isRunning && (
                          <div className="w-24 shrink-0">
                            <div className="flex justify-between text-xs mb-1" style={{ color: 'var(--text-muted)' }}>
                              <span>{t('task.list.progress')}</span><span className="font-black" style={{ color: 'var(--primary)' }}>{task.progress}%</span>
                            </div>
                            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border)' }}>
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{ width: `${task.progress}%`, backgroundColor: 'var(--primary)' }}
                              />
                            </div>
                          </div>
                        )}

                        {/* 操作按钮 - 始终显示 */}
                        <div className="flex items-center gap-1 shrink-0">
                          {isPending && (
                            <>
                              <button
                                onClick={() => handleStart(task.id)}
                                disabled={isMaintenance}
                                title={t('task.actions.start')}
                                className="p-1.5 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                                style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                              >
                                <PlayCircle size={14} />
                              </button>
                              <button
                                onClick={() => setDeleteConfirm(task.id)}
                                title={t('task.actions.delete')}
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--text-muted)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--danger-bg)'; e.currentTarget.style.color = 'var(--danger)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                          {isRunning && (
                            <>
                              <button
                                onClick={() => handleComplete(task.id)}
                                disabled={isMaintenance}
                                title={t('task.actions.complete')}
                                className="p-1.5 rounded-lg transition-all disabled:opacity-40"
                                style={{ background: 'var(--success-bg)', color: 'var(--success)' }}
                              >
                                <CheckCircle2 size={14} />
                              </button>
                              <button
                                onClick={() => handleFail(task.id)}
                                disabled={isMaintenance}
                                title={t('task.actions.terminate')}
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--text-muted)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--danger-bg)'; e.currentTarget.style.color = 'var(--danger)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                              >
                                <XCircle size={14} />
                              </button>
                            </>
                          )}
                          {(isCompleted || isFailed) && (
                            <button
                              onClick={() => setDeleteConfirm(task.id)}
                              title={t('task.actions.delete')}
                              className="p-1.5 rounded-lg transition-all"
                              style={{ color: 'var(--text-muted)' }}
                              onMouseEnter={e => { e.currentTarget.style.background = 'var(--danger-bg)'; e.currentTarget.style.color = 'var(--danger)'; }}
                              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 删除确认弹窗 */}
                      <AnimatePresence>
                        {deleteConfirm === task.id && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-4 p-4 bg-rose-50 border border-rose-100 rounded-2xl flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <AlertCircle size={16} className="text-rose-500" />
                                <span className="text-sm font-bold text-rose-700">{t('task.deleteConfirm.message', { name: task.name })}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setDeleteConfirm(null)}
                                  className="px-4 py-2 bg-white border border-rose-200 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-100 transition-all"
                                >
                                  {t('task.deleteConfirm.cancel')}
                                </button>
                                <button
                                  onClick={() => handleDelete(task.id)}
                                  className="px-4 py-2 bg-rose-500 text-white rounded-xl text-xs font-bold hover:bg-rose-600 transition-all"
                                >
                                  {t('task.deleteConfirm.confirm')}
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })
              )}
            </div>

            {/* 分页 */}
            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between">
                <span className="text-xs text-slate-400 font-medium">
                  {t('task.pagination.info', { total, page: queryParams.page, totalPages })}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goToPage(queryParams.page - 1)}
                    disabled={queryParams.page <= 1}
                    className="p-2 rounded-xl bg-slate-50 border border-slate-100 text-slate-500 hover:bg-slate-100 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs font-bold text-slate-600 px-3">
                    {queryParams.page} / {totalPages}
                  </span>
                  <button
                    onClick={() => goToPage(queryParams.page + 1)}
                    disabled={queryParams.page >= totalPages}
                    className="p-2 rounded-xl bg-slate-50 border border-slate-100 text-slate-500 hover:bg-slate-100 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TaskView;