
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

const STATUS_MAP: Record<TaskStatus, { label: string; color: string; bg: string }> = {
  pending:     { label: '待执行', color: 'var(--text-muted)', bg: 'var(--surface)' },
  queued:      { label: '排队中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  running:     { label: '执行中', color: 'var(--primary)', bg: 'var(--primary-bg)' },
  pausing:     { label: '暂停中', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  paused:      { label: '已暂停', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  cancelling:  { label: '取消中', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  cancelled:   { label: '已取消', color: 'var(--danger)', bg: 'var(--danger-bg)' },
  interrupted: { label: '已中断', color: 'var(--warning)', bg: 'var(--warning-bg)' },
  completed:   { label: '已完成', color: 'var(--success)', bg: 'var(--success-bg)' },
  failed:      { label: '已失败', color: 'var(--danger)', bg: 'var(--danger-bg)' }
};

const PRIORITY_MAP: Record<TaskPriority, { label: string; color: string }> = {
  high:   { label: '高', color: 'text-rose-600' },
  normal: { label: '普通', color: 'text-slate-500' },
  low:    { label: '低', color: 'text-slate-300' }
};

/** 重试后只展示最新一次尝试的步骤，避免旧步骤重复堆叠 */
function latestAttemptSteps(task: any): any[] {
  const steps: any[] = task?.steps || [];
  if (steps.length === 0) return [];
  const latest = Math.max(...steps.map((s: any) => Number(s.attempt) || 1));
  return steps.filter((s: any) => (Number(s.attempt) || 1) === latest);
}

const TaskView: React.FC<TaskViewProps> = ({
  currentTask: parentCurrentTask,
  history,
  onStartTask,
  userRole,
  systemMode,
  username = '未知'
}) => {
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
  // 空态「创建一个任务」直接聚焦左侧已存在的创建表单，避免两套入口。
  // 原 showCreateForm / showFilters 两个状态只写不读（按钮点了没反应），已移除：
  // 状态筛选由页签承担、关键字筛选由搜索框承担，不再保留无面板可展开的筛选按钮。
  const createNameRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
  const [statusFilter, setLocalStatusFilter] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [tab, setTab] = useState<'all' | 'pending' | 'running' | 'completed'>('all');
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTask, setDetailTask] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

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
        name: formData.name || `任务 ${Date.now()}`,
        type: formData.type,
        target: formData.target,
        priority: formData.priority,
        description: formData.description
      });
      if (ok) {
        setFormData({ name: '', type: 'grasp', target: 'Zone-A', priority: 'normal', description: '' });
        setTab('pending');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fetchDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/tasks/${id}`);
      const data = await res.json();
      if (data.success) {
        setDetailTask(data.data || data.task || data);
      }
    } catch {
      /* ignore */
    } finally {
      setDetailLoading(false);
    }
  };

  const openDetail = async (id: number) => {
    setDetailOpen(true);
    await fetchDetail(id);
  };

  const refreshList = () => fetchTasksRef.current({ status: statusFilter, page: queryParams.page });

  const handleStart = async (id: number) => {
    const task = tasks.find(t => t.id === id);
    if (task) {
      await startTask(id, username);
      await refreshList();
      await fetchDetail(id);
    }
  };

  const handleTaskAction = async (action: 'pause' | 'resume' | 'cancel' | 'retry', id: number) => {
    try {
      const res = await fetch(`/api/tasks/${id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (!data.success) {
        window.alert(data.error || data.message || '操作失败');
        return;
      }
      await refreshList();
      await fetchDetail(id);
    } catch {
      window.alert('操作失败');
    }
  };

  // 列表自动刷新：存在排队/运行/暂停任务时。
  // 第二参数 isAutoRefresh=true 走后台刷新分支（refreshing），不再触发整屏 loading 骨架。
  useEffect(() => {
    const hasActive = tasks.some((task) => ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(task.status));
    if (!hasActive) return;
    const timer = setInterval(() => {
      fetchTasksRef.current({ status: statusFilter, page: queryParams.page }, true);
    }, 3000);
    return () => clearInterval(timer);
  }, [tasks, statusFilter, queryParams.page]);

  // 详情自动刷新
  useEffect(() => {
    if (!detailOpen || !detailTask) return;
    const active = ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(detailTask.status);
    if (!active) return;
    const timer = setInterval(() => fetchDetail(detailTask.id), 1500);
    return () => clearInterval(timer);
  }, [detailOpen, detailTask?.id, detailTask?.status]);

  const handleComplete = async (id: number) => {
    await completeTask(id, username);
  };

  const handleFail = async (id: number) => {
    await failTask(id, '手动终止', username);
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
      名称: task.name,
      类型: task.type,
      目标: task.target,
      状态: task.status,
      优先级: task.priority || 'normal',
      描述: task.description || '',
      创建时间: task.created_at
    }));

    let content: string;
    let filename: string;
    let mimeType: string;

    if (format === 'json') {
      content = JSON.stringify(dataToExport, null, 2);
      filename = `task_records_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = ['ID,名称,类型,目标,状态,优先级,描述,创建时间'];
      const rows = dataToExport.map(row =>
        `${row.ID},"${row.名称}","${row.类型}","${row.目标}","${row.状态}","${row.优先级}","${(row.描述 || '').replace(/"/g, '""')}","${row.创建时间}"`
      );
      content = [headers.join('\n'), ...rows].join('\n');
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
    { label: '总任务', value: stats.total, icon: BarChart2, color: 'var(--text)' },
    { label: '待执行', value: stats.pending, icon: Clock, color: 'var(--text-muted)' },
    { label: '执行中', value: stats.running, icon: Activity, color: 'var(--primary)' },
    { label: '已完成', value: stats.completed, icon: CheckCircle2, color: 'var(--success)' },
    { label: '失败', value: stats.failed, icon: XCircle, color: 'var(--danger)' }
  ];

  return (
    <div className="ds-page space-y-5">
      {/* 顶部统计卡片 */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {statCards.map((card, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className="glass-surface ds-card-hover rounded-[20px] p-4"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <card.icon size={13} style={{ color: card.color }} />
              <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{card.label}</span>
            </div>
            <p className="text-2xl font-black" style={{ color: card.color }}>{card.value}</p>
          </motion.div>
        ))}
      </div>

      {/* 任务列表区域 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* 左侧：发布新任务 */}
        <div className="lg:col-span-1 space-y-3">
          <div className="ds-card">
            {!isAdmin ? (
              <div className="flex items-center gap-3 p-4">
                <div className="w-9 h-9 bg-slate-100 rounded-xl flex items-center justify-center">
                  <Lock size={16} className="text-slate-400" />
                </div>
                <div>
                  <p className="font-bold text-slate-700 text-sm">发布新任务</p>
                  <p className="text-xs text-slate-400">仅管理员可操作</p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-700 flex items-center gap-2">
                  <PlusCircle size={14} style={{ color: 'var(--primary)' }} />
                  创建新任务
                </h3>

                <input
                  ref={createNameRef}
                  type="text"
                  required
                  placeholder="任务名称..."
                  aria-label="任务名称"
                  className="ds-input w-full px-3 py-2.5 text-sm"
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
                    <option value="Zone-A">区域 A</option>
                    <option value="Zone-B">区域 B</option>
                    <option value="Zone-C">区域 C</option>
                    <option value="Loading">输送线</option>
                  </select>
                  <select
                    className="bg-slate-50 border border-slate-100 rounded-xl px-2 py-2 text-xs text-slate-700 focus:outline-none focus:border-indigo-300"
                    value={formData.priority}
                    onChange={e => setFormData({ ...formData, priority: e.target.value as TaskPriority })}
                  >
                    <option value="high">高优先级</option>
                    <option value="normal">普通</option>
                    <option value="low">低优先级</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={submitting || isMaintenance}
                  className="w-full py-2 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{ background: 'var(--primary)', color: 'white' }}
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <PlusCircle size={14} />}
                  {submitting ? '创建中...' : '创建任务'}
                </button>
              </form>
            )}
          </div>

          {/* 快捷操作说明 */}
          <div className="bg-white rounded-2xl p-5 border-0 shadow-lg shadow-indigo-600/20">
            <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">操作说明</h4>
            <div className="space-y-3">
              {[
                { icon: PlayCircle, label: '启动任务', desc: '任务入队，由后端 worker 自动执行', color: 'var(--primary)' },
                { icon: PauseCircle, label: '暂停 / 继续', desc: '在步骤边界暂停，继续时从断点恢复', color: 'text-amber-500' },
                { icon: XCircle, label: '取消任务', desc: '中止在途运动并回写取消状态', color: 'text-rose-500' },
                { icon: RotateCcw, label: '重试 / 恢复', desc: '失败或取消后重试，中断后可恢复执行', color: 'text-indigo-500' },
                { icon: Trash2, label: '删除任务', desc: '从数据库中永久删除任务记录', color: 'text-slate-400' }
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
                <div className="absolute top-0 right-0 p-12 text-white/5 pointer-events-none">
                  <Zap size={180} strokeWidth={1} />
                </div>
                <div className="relative z-elevated">
                  <div className="flex items-start justify-between mb-5">
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-2 h-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--primary)' }} />
                        <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--primary-light)' }}>活动任务</span>
                      </div>
                      <h3 className="text-2xl font-black tracking-tight">{currentTask.name}</h3>
                      <div className="flex items-center gap-3 mt-2 text-indigo-200/70 text-xs">
                        <span className="px-2 py-0.5 bg-white/10 rounded-full">{getTypeInfo(currentTask.type).label}</span>
                        <span>目标: {currentTask.target}</span>
                        <span className={PRIORITY_MAP[currentTask.priority]?.color || ''}>
                          优先级: {PRIORITY_MAP[currentTask.priority]?.label || '普通'}
                        </span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-4xl font-black tabular-nums">{currentTask.progress || 0}%</div>
                      <div className="text-xs font-semibold uppercase tracking-wider mt-1" style={{ color: 'var(--primary-light)' }}>执行进度</div>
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
                      {isMaintenance ? '维护中' : '确认完成'}
                    </button>
                    <button
                      onClick={() => handleFail(currentTask.id)}
                      disabled={isMaintenance}
                      className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      style={{ background: 'var(--danger)', color: 'white' }}
                    >
                      <XCircle size={16} />
                      终止
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 任务列表卡片 */}
          <div className="ds-card">
            {/* 列表头部 */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <ListChecks size={16} style={{ color: 'var(--primary)' }} />
                <h3 className="font-bold text-slate-700 text-sm">作业队列</h3>
                <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded-full">{total} 条</span>
              </div>
              <div className="flex items-center gap-2">
                {/* 搜索 */}
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="搜索..."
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
                  onClick={() => { fetchTasks(); fetchStats(); }}
                  className="p-2 rounded-xl bg-slate-50 border border-slate-100 text-slate-500 hover:bg-slate-100 transition-all"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <button
                    onClick={() => exportTasks('csv')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-emerald-600 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                    title="导出 CSV"
                  >
                    <Download size={11} />CSV
                  </button>
                  <button
                    onClick={() => exportTasks('json')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-violet-600 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg transition-colors"
                    title="导出 JSON"
                  >
                    <Download size={11} />JSON
                  </button>
                </div>
              </div>
            </div>

            {/* Tab 切换：Liquid Glass 分段控件 */}
            <div className="px-6 py-3">
              <div className="glass-segment w-fit max-w-full overflow-x-auto">
                {(['all', 'pending', 'running', 'completed'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTab(t)}
                    aria-pressed={tab === t}
                    className={`px-4 py-2 text-xs font-bold whitespace-nowrap transition-all ${
                      tab === t ? 'text-slate-800' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {{ all: '全部', pending: '待执行', running: '执行中', completed: '已完成' }[t]}
                    {t !== 'all' && (
                      <span className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full ${
                        t === 'pending' ? 'bg-slate-200/70 text-slate-600' :
                        t === 'running' ? 'bg-indigo-100 text-indigo-600' :
                        'bg-emerald-100 text-emerald-600'
                      }`}>
                        {stats[t as keyof typeof stats] || 0}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* 任务列表 */}
            <div className="divide-y divide-slate-100/80">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <div className="w-10 h-10 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
                  <span className="text-sm text-slate-400">正在加载任务数据...</span>
                </div>
              ) : tasks.length === 0 ? (
                <div className="py-16 text-center">
                  <div className="w-14 h-14 bg-slate-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Package size={28} className="text-slate-300" />
                  </div>
                  <p className="text-slate-500 font-semibold text-sm mb-1">暂无任务数据</p>
                  <p className="text-slate-400 text-xs">
                    {tab === 'all' ? '创建新任务开始使用' : `当前没有"${tab === 'pending' ? '待执行' : tab === 'running' ? '执行中' : '已完成'}"的任务`}
                  </p>
                  {isAdmin && tab === 'all' && (
                    <button
                      onClick={() => {
                        // 复用左侧已有的创建表单，滚动过去并聚焦任务名称
                        createNameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        createNameRef.current?.focus();
                      }}
                      className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold transition-colors"
                      style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                    >
                      创建一个任务
                    </button>
                  )}
                </div>
              ) : (
                tasks.map((task) => {
                  const typeInfo = getTypeInfo(task.type);
                  const statusInfo = getStatusInfo(task.status);
                  const TypeIcon = typeInfo.icon;
                  const isPending = task.status === 'pending';
                  const isCompleted = task.status === 'completed';
                  const isRetryable = ['failed', 'cancelled'].includes(task.status);
                  const isResumable = task.status === 'interrupted';
                  const showProgress = ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(task.status);

                  return (
                    <div key={task.id} className="p-4 hover:bg-slate-50/50 transition-colors group">
                      <div className="flex items-center gap-4">
                        {/* 图标 */}
                        <div
                          className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: typeInfo.bg }}
                        >
                          <TypeIcon size={22} style={{ color: typeInfo.color }} />
                        </div>

                        {/* 信息 */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-slate-800 truncate">{task.name}</h4>
                            <span
                              className="px-2 py-0.5 rounded-full text-xs font-semibold"
                              style={{ backgroundColor: statusInfo.bg, color: statusInfo.color }}
                            >
                              {statusInfo.label}
                            </span>
                            {task.priority === 'high' && (
                              <span className="px-1.5 py-0.5 bg-rose-100 text-rose-600 rounded text-xs font-semibold">高优先</span>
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
                                <span>操作员: {task.operator}</span>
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
                        {showProgress && (
                          <div className="w-24 shrink-0">
                            <div className="flex justify-between text-xs mb-1" style={{ color: 'var(--text-muted)' }}>
                              <span>进度</span><span className="font-black" style={{ color: 'var(--primary)' }}>{task.progress}%</span>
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
                          <button
                            onClick={() => openDetail(task.id)}
                            title="任务详情"
                            className="p-1.5 rounded-lg transition-all"
                            style={{ background: 'var(--surface)', color: 'var(--text-muted)' }}
                          >
                            <Activity size={14} />
                          </button>
                          {isPending && (
                            <>
                              <button
                                onClick={() => handleStart(task.id)}
                                disabled={isMaintenance}
                                title="启动"
                                className="p-1.5 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                                style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                              >
                                <PlayCircle size={14} />
                              </button>
                              <button
                                onClick={() => setDeleteConfirm(task.id)}
                                title="删除"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--text-muted)' }}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--danger-bg)'; e.currentTarget.style.color = 'var(--danger)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                          {(task.status === 'queued' || task.status === 'running') && (
                            <>
                              <button
                                onClick={() => handleTaskAction('pause', task.id)}
                                title="暂停"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ background: 'var(--warning-bg)', color: 'var(--warning)' }}
                              >
                                <PauseCircle size={14} />
                              </button>
                              <button
                                onClick={() => handleTaskAction('cancel', task.id)}
                                title="取消"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--danger)' }}
                              >
                                <XCircle size={14} />
                              </button>
                            </>
                          )}
                          {task.status === 'pausing' && (
                            <button
                              onClick={() => handleTaskAction('cancel', task.id)}
                              title="取消"
                              className="p-1.5 rounded-lg transition-all"
                              style={{ color: 'var(--danger)' }}
                            >
                              <XCircle size={14} />
                            </button>
                          )}
                          {task.status === 'paused' && (
                            <>
                              <button
                                onClick={() => handleTaskAction('resume', task.id)}
                                title="继续"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ background: 'var(--success-bg)', color: 'var(--success)' }}
                              >
                                <PlayCircle size={14} />
                              </button>
                              <button
                                onClick={() => handleTaskAction('cancel', task.id)}
                                title="取消"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--danger)' }}
                              >
                                <XCircle size={14} />
                              </button>
                            </>
                          )}
                          {isRetryable && (
                            <>
                              <button
                                onClick={() => handleTaskAction('retry', task.id)}
                                title="重试"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
                              >
                                <RotateCcw size={14} />
                              </button>
                              <button
                                onClick={() => setDeleteConfirm(task.id)}
                                title="删除"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                          {isResumable && (
                            <>
                              <button
                                onClick={() => handleTaskAction('resume', task.id)}
                                title="恢复执行"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ background: 'var(--success-bg)', color: 'var(--success)' }}
                              >
                                <PlayCircle size={14} />
                              </button>
                              <button
                                onClick={() => setDeleteConfirm(task.id)}
                                title="删除"
                                className="p-1.5 rounded-lg transition-all"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                          {isCompleted && (
                            <button
                              onClick={() => setDeleteConfirm(task.id)}
                              title="删除"
                              className="p-1.5 rounded-lg transition-all"
                              style={{ color: 'var(--text-muted)' }}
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
                                <span className="text-sm font-bold text-rose-700">确认删除任务 "{task.name}"？此操作不可恢复。</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setDeleteConfirm(null)}
                                  className="px-4 py-2 bg-white border border-rose-200 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-100 transition-all"
                                >
                                  取消
                                </button>
                                <button
                                  onClick={() => handleDelete(task.id)}
                                  className="px-4 py-2 bg-rose-500 text-white rounded-xl text-xs font-bold hover:bg-rose-600 transition-all"
                                >
                                  确认删除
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
                  共 {total} 条，第 {queryParams.page} / {totalPages} 页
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

      {/* C2：任务详情 / 步骤时间线 */}
      <AnimatePresence>
        {detailOpen && (
          <motion.div
            className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-8"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setDetailOpen(false)}
          >
            <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" />
            <motion.div
              className="relative w-full max-w-2xl max-h-[86vh] ds-card flex flex-col overflow-hidden"
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
            >
              {detailTask ? (
                <>
                  <div className="shrink-0 px-7 py-5 border-b border-slate-100 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-lg font-black text-slate-800 truncate">{detailTask.name}</h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-black ${getStatusInfo(detailTask.status).bg}`}
                          style={{ color: getStatusInfo(detailTask.status).color }}
                        >
                          {getStatusInfo(detailTask.status).label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        任务 #{detailTask.id} · 创建 {detailTask.created_at}
                      </p>
                    </div>
                    <button
                      onClick={() => setDetailOpen(false)}
                      className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 transition-all shrink-0"
                    >
                      <X size={18} />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto px-7 py-5 space-y-5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="ds-kpi">
                        <p className="ds-kpi-label">进度</p>
                        <p className="ds-kpi-value">{detailTask.progress ?? 0}%</p>
                      </div>
                      <div className="ds-kpi">
                        <p className="ds-kpi-label">尝试</p>
                        <p className="ds-kpi-value">{detailTask.attempts ?? 0}/{detailTask.max_retries ?? 0}</p>
                      </div>
                      <div className="ds-kpi">
                        <p className="ds-kpi-label">当前步骤</p>
                        <p className="ds-kpi-value">{detailTask.current_step ?? 0}/10</p>
                      </div>
                      <div className="ds-kpi">
                        <p className="ds-kpi-label">错误码</p>
                        <p className="ds-kpi-value text-sm">{detailTask.error_code || '—'}</p>
                      </div>
                    </div>

                    {detailTask.error_msg && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-bold">
                        {detailTask.error_msg}
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-sm font-black text-slate-700">执行步骤</h4>
                        <span className="text-xs text-slate-400">
                          {detailLoading ? '同步中…' : `${latestAttemptSteps(detailTask).length} 步`}
                        </span>
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {latestAttemptSteps(detailTask).length === 0 ? (
                          <div className="ds-empty py-8">
                            <Package size={22} />
                            <span className="ds-empty-desc">暂无步骤，等待 worker 领取</span>
                          </div>
                        ) : latestAttemptSteps(detailTask).map((step: any) => (
                          <div key={step.id} className="flex items-start gap-3 p-3 rounded-xl border border-slate-100 bg-slate-50/50">
                            <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-black ${
                              step.status === 'completed' ? 'bg-emerald-100 text-emerald-600'
                                : step.status === 'failed' ? 'bg-rose-100 text-rose-600'
                                  : step.status === 'running' ? 'bg-indigo-100 text-indigo-600'
                                    : 'bg-slate-100 text-slate-400'
                            }`}>
                              {step.step_order}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-slate-700">{step.step_name}</span>
                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-400 uppercase">
                                  {step.step_type || 'step'}
                                </span>
                                <span className="text-[10px] font-bold text-slate-400">
                                  {step.status === 'completed' ? '成功'
                                    : step.status === 'failed' ? '失败'
                                      : step.status === 'running' ? '执行中' : '等待'}
                                </span>
                                {step.duration_ms != null && (
                                  <span className="text-[10px] text-slate-400 mono">{Math.round(step.duration_ms)}ms</span>
                                )}
                              </div>
                              {step.error_code && (
                                <p className="text-[10px] text-rose-500 mt-1 font-mono">
                                  {step.error_code}: {(() => {
                                    try { return JSON.parse(step.result_data || '{}').message || ''; } catch { return ''; }
                                  })()}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 px-7 py-4 border-t border-slate-100 flex items-center justify-end gap-2">
                    {detailTask.status === 'pending' && (
                      <button onClick={() => handleStart(detailTask.id)} className="ds-btn ds-btn-primary ds-btn-sm">启动</button>
                    )}
                    {(detailTask.status === 'running' || detailTask.status === 'queued') && (
                      <button onClick={() => handleTaskAction('pause', detailTask.id)} className="ds-btn ds-btn-warning ds-btn-sm">暂停</button>
                    )}
                    {(detailTask.status === 'paused' || detailTask.status === 'interrupted') && (
                      <button onClick={() => handleTaskAction('resume', detailTask.id)} className="ds-btn ds-btn-success ds-btn-sm">
                        {detailTask.status === 'interrupted' ? '恢复执行' : '继续'}
                      </button>
                    )}
                    {['failed', 'cancelled'].includes(detailTask.status) && (
                      <button onClick={() => handleTaskAction('retry', detailTask.id)} className="ds-btn ds-btn-primary ds-btn-sm">重试</button>
                    )}
                    {['queued', 'running', 'paused', 'pausing'].includes(detailTask.status) && (
                      <button onClick={() => handleTaskAction('cancel', detailTask.id)} className="ds-btn ds-btn-danger ds-btn-sm">取消</button>
                    )}
                  </div>
                </>
              ) : (
                <div className="p-10 ds-empty">
                  <Loader2 className="animate-spin" size={24} />
                  <span className="ds-empty-desc">加载任务详情…</span>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default TaskView;
