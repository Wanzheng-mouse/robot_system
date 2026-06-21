import React, { useState, useEffect, useRef } from 'react';
import {
  PlusCircle, Target, Package, Layers, PlayCircle, CheckCircle2,
  Clock, MoreHorizontal, Zap, ListChecks, Lock, AlertCircle,
  ChevronDown, Search, X, Loader2, Trash2, RefreshCw,
  ChevronLeft, ChevronRight, PauseCircle, XCircle, Filter,
  Activity, TrendingUp, BarChart2, RotateCcw, SlidersHorizontal, Cpu, Download,
  Eye, Info
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { RoleType, SystemMode } from '../types';
import useTaskLogic, { TaskType, TaskStatus, TaskPriority, TaskItem } from '../hooks/useTaskLogic';
import TaskDetailPanel from './TaskDetailPanel';
import StatusBadge from './StatusBadge';
import PriorityBadge from './PriorityBadge';
import EmptyState from './EmptyState';
import PageHeader from './PageHeader';

interface TaskViewProps {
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

// 状态徽章已抽到 StatusBadge 组件；列表/详情中统一使用
// PRIORITY_MAP 仅用于活动 Hero 卡的"优先级: 高/普通/低"文字展示
const PRIORITY_MAP: Record<TaskPriority, { label: string; color: string }> = {
  high:   { label: '高',   color: 'var(--danger)' },
  normal: { label: '普通', color: 'var(--text-muted)' },
  low:    { label: '低',   color: 'var(--text-muted)' }
};

const TaskView: React.FC<TaskViewProps> = ({
  userRole,
  systemMode,
  username = '未知'
}) => {
  const isAdmin = userRole === 'admin';
  const isMaintenance = systemMode === 'MAINTENANCE';

  const {
    tasks, stats, loading, currentTask,
    total, totalPages, queryParams,
    fetchTasks, fetchStats,
    createTask, startTask, pauseTask, resumeTask, cancelTask, completeTask, retryTask,
    deleteTask, goToPage,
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
  const taskNameInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
  const [cancelConfirm, setCancelConfirm] = useState<number | null>(null);
  const [keywordInput, setKeywordInput] = useState('');
  const [tab, setTab] = useState<'all' | 'pending' | 'running' | 'completed' | 'failed'>('all');
  const [detailTaskId, setDetailTaskId] = useState<number | null>(null);

  // 初始化加载（使用 ref 打破循环依赖）
  const fetchTasksRef = useRef(fetchTasks);
  fetchTasksRef.current = fetchTasks;

  useEffect(() => {
    const map: Record<string, string> = {
      all: '',
      pending: 'pending',
      running: 'running',
      completed: 'completed',
      failed: 'failed'
    };
    setStatusFilter(map[tab] || '');
    fetchTasksRef.current({ status: map[tab] || '', page: 1 });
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

  const handleStart = async (id: number) => {
    await startTask(id);
  };

  const handlePause = async (id: number) => {
    await pauseTask(id);
  };

  const handleResume = async (id: number) => {
    await resumeTask(id);
  };

  const handleCancel = async (id: number) => {
    await cancelTask(id, '用户在面板中取消');
    setCancelConfirm(null);
  };

  const handleComplete = async (id: number) => {
    await completeTask(id);
  };

  const handleRetry = async (id: number) => {
    await retryTask(id);
  };

  const handleDelete = async (id: number) => {
    await deleteTask(id);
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
      进度: task.progress,
      重试次数: task.retry_count,
      描述: task.description || '',
      创建时间: task.created_at,
      启动时间: task.started_at || '',
      完成时间: task.completed_at || '',
      取消时间: task.cancelled_at || '',
      错误信息: task.error_msg || ''
    }));

    let content: string;
    let filename: string;
    let mimeType: string;

    if (format === 'json') {
      content = JSON.stringify(dataToExport, null, 2);
      filename = `task_records_${Date.now()}.json`;
      mimeType = 'application/json';
    } else {
      const headers = ['ID,名称,类型,目标,状态,优先级,进度,重试次数,描述,创建时间,启动时间,完成时间,取消时间,错误信息'];
      const rows = dataToExport.map(row =>
        `${row.ID},"${row.名称}","${row.类型}","${row.目标}","${row.状态}","${row.优先级}",${row.进度},${row.重试次数},"${(row.描述 || '').replace(/"/g, '""')}","${row.创建时间}","${row.启动时间}","${row.完成时间}","${row.取消时间}","${row.错误信息.replace(/"/g, '""')}"`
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

  // 操作按钮组（根据 status 动态）
  const renderActions = (task: TaskItem) => {
    const buttons: React.ReactNode[] = [];

    // 详情按钮（所有状态都有）
    buttons.push(
      <button
        key="detail"
        onClick={() => setDetailTaskId(task.id)}
        title="查看详情"
        className="p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--primary)] hover:bg-[var(--surface)]"
      >
        <Eye size={14} />
      </button>
    );

    if (task.status === 'pending') {
      buttons.push(
        <button
          key="start"
          onClick={() => handleStart(task.id)}
          disabled={isMaintenance}
          title="启动"
          className="p-1.5 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
        >
          <PlayCircle size={14} />
        </button>
      );
      buttons.push(
        <button
          key="cancel-pending"
          onClick={() => setCancelConfirm(task.id)}
          title="取消"
          className="p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]"
        >
          <XCircle size={14} />
        </button>
      );
    }

    if (task.status === 'running') {
      buttons.push(
        <button
          key="pause"
          onClick={() => handlePause(task.id)}
          disabled={isMaintenance}
          title="暂停"
          className="p-1.5 rounded-lg transition-all disabled:opacity-40"
          style={{ background: 'var(--warning-bg)', color: 'var(--warning)' }}
        >
          <PauseCircle size={14} />
        </button>
      );
      buttons.push(
        <button
          key="complete"
          onClick={() => handleComplete(task.id)}
          disabled={isMaintenance}
          title="确认完成"
          className="p-1.5 rounded-lg transition-all disabled:opacity-40"
          style={{ background: 'var(--success-bg)', color: 'var(--success)' }}
        >
          <CheckCircle2 size={14} />
        </button>
      );
      buttons.push(
        <button
          key="cancel"
          onClick={() => setCancelConfirm(task.id)}
          disabled={isMaintenance}
          title="取消"
          className="p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]"
        >
          <XCircle size={14} />
        </button>
      );
    }

    if (task.status === 'paused') {
      buttons.push(
        <button
          key="resume"
          onClick={() => handleResume(task.id)}
          disabled={isMaintenance}
          title="继续"
          className="p-1.5 rounded-lg transition-all disabled:opacity-40"
          style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
        >
          <PlayCircle size={14} />
        </button>
      );
      buttons.push(
        <button
          key="cancel-paused"
          onClick={() => setCancelConfirm(task.id)}
          disabled={isMaintenance}
          title="取消"
          className="p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]"
        >
          <XCircle size={14} />
        </button>
      );
    }

    if (task.status === 'failed' || task.status === 'cancelled') {
      if (isAdmin) {
        buttons.push(
          <button
            key="retry"
            onClick={() => handleRetry(task.id)}
            disabled={isMaintenance}
            title="重试"
            className="p-1.5 rounded-lg transition-all disabled:opacity-40"
            style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}
          >
            <RotateCcw size={14} />
          </button>
        );
      }
    }

    // 删除按钮（completed/failed/cancelled/pending 允许删除；running/paused 不允许）
    if (task.status !== 'running' && task.status !== 'paused' && isAdmin) {
      buttons.push(
        <button
          key="delete"
          onClick={() => setDeleteConfirm(task.id)}
          title="删除"
          className="p-1.5 rounded-lg transition-all text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)]"
        >
          <Trash2 size={14} />
        </button>
      );
    }

    return buttons;
  };

  // 统计数字（含 paused/cancelled）
  const statCards = [
    { label: '总任务', value: stats.total, icon: BarChart2, color: 'var(--text)', bg: 'var(--surface)', border: 'var(--border)' },
    { label: '待执行', value: stats.pending, icon: Clock, color: 'var(--text-muted)', bg: 'var(--surface)', border: 'var(--border)' },
    { label: '执行中', value: stats.running, icon: Activity, color: 'var(--primary)', bg: 'var(--primary-bg)', border: 'var(--primary-border)' },
    { label: '已完成', value: stats.completed, icon: CheckCircle2, color: 'var(--success)', bg: 'var(--success-bg)', border: 'var(--success-border)' },
    { label: '已失败', value: stats.failed + (stats.cancelled || 0), icon: XCircle, color: 'var(--danger)', bg: 'var(--danger-bg)', border: 'var(--danger-border)' }
  ];

  return (
    <div className="max-w-[1600px] mx-auto w-full px-6 space-y-6">
      {/* 页面标题 */}
      <PageHeader
        icon={ListChecks}
        eyebrow="Task Management"
        title="任务管理"
        subtitle="创建、监控与追踪机器人执行任务的完整生命周期"
      />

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
              <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">{card.label}</span>
            </div>
            <p className={`text-2xl font-black ${card.color}`}>{card.value}</p>
          </motion.div>
        ))}
      </div>

      {/* 任务列表区域 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 左侧：发布新任务 */}
        <div className="lg:col-span-1 space-y-6">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
            {!isAdmin ? (
              <div className="flex items-center gap-3 p-4">
                <div className="w-9 h-9 bg-slate-100 dark:bg-slate-800 rounded-xl flex items-center justify-center">
                  <Lock size={16} className="text-slate-400 dark:text-slate-500" />
                </div>
                <div>
                  <p className="font-bold text-slate-700 dark:text-slate-200 text-sm">发布新任务</p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">仅管理员可操作</p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <PlusCircle size={14} style={{ color: 'var(--primary)' }} />
                  创建新任务
                </h3>

                <input
                  ref={taskNameInputRef}
                  type="text"
                  required
                  placeholder="任务名称..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm text-slate-800 dark:text-slate-100 focus:outline-none focus:border-indigo-300 dark:focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/30"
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
                            ? 'border-[var(--primary)] bg-[var(--primary-bg)] text-[var(--primary)]'
                            : 'bg-white dark:bg-slate-800 border-slate-100 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-600'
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
                    className="bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl px-2 py-2 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-indigo-300 dark:focus:border-indigo-500"
                    value={formData.target}
                    onChange={e => setFormData({ ...formData, target: e.target.value })}
                  >
                    <option value="Zone-A">区域 A</option>
                    <option value="Zone-B">区域 B</option>
                    <option value="Zone-C">区域 C</option>
                    <option value="Loading">输送线</option>
                  </select>
                  <select
                    className="bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl px-2 py-2 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-indigo-300 dark:focus:border-indigo-500"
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

          {/* 快捷操作说明（可折叠） */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
            <button
              onClick={() => setShowHelp(!showHelp)}
              aria-expanded={showHelp}
              className="w-full flex items-center justify-between p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Info size={14} className="text-slate-400 dark:text-slate-500" />
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">操作说明</span>
                <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium">（点击展开）</span>
              </div>
              <ChevronDown
                size={14}
                className={`text-slate-400 dark:text-slate-500 transition-transform ${showHelp ? 'rotate-180' : ''}`}
              />
            </button>
            <AnimatePresence>
              {showHelp && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="overflow-hidden"
                >
                  <div className="px-4 pb-4 pt-2 space-y-3 border-t border-slate-100 dark:border-slate-800">
                    {[
                      { icon: PlayCircle, label: '启动任务', desc: '将任务投入执行队列', color: 'var(--primary)' },
                      { icon: PauseCircle, label: '暂停/继续', desc: '暂停后可恢复执行', color: 'var(--warning)' },
                      { icon: CheckCircle2, label: '确认完成', desc: '任务执行成功后标记完成', color: 'var(--success)' },
                      { icon: XCircle, label: '取消任务', desc: '主动取消任务（区别于失败）', color: 'var(--danger)' },
                      { icon: RotateCcw, label: '重试任务', desc: '对失败/取消的任务重新执行', color: 'var(--primary)' },
                      { icon: Trash2, label: '删除任务', desc: '从数据库中永久删除任务', color: 'var(--text-muted)' }
                    ].map((op) => (
                      <div key={op.label} className="flex items-center gap-3">
                        <op.icon size={14} style={{ color: op.color }} />
                        <div>
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{op.label}</span>
                          <span className="text-xs text-slate-400 dark:text-slate-500 ml-2">{op.desc}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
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
                className="bg-gradient-to-br from-indigo-900 to-violet-900 rounded-2xl p-8 text-white relative overflow-hidden shadow-sm border border-white/10"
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
                        <div className={`w-2 h-2 rounded-full animate-pulse`} style={{
                          backgroundColor: currentTask.status === 'paused' ? 'var(--warning)' : 'var(--primary)'
                        }} />
                        <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--primary-light)' }}>
                          {currentTask.status === 'paused' ? '已暂停任务' : '活动任务'}
                        </span>
                        {currentTask.retry_count > 0 && (
                          <span className="px-2 py-0.5 bg-amber-500/20 text-amber-200 rounded-full text-[10px] font-bold">
                            第 {currentTask.retry_count + 1} 次执行
                          </span>
                        )}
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
                      <div className="text-xs font-semibold uppercase tracking-wider mt-1" style={{ color: 'var(--primary-light)' }}>
                        {currentTask.status === 'paused' ? '已暂停' : '执行进度'}
                      </div>
                      <div className="w-32 h-1.5 rounded-full mt-2 overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.1)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-700"
                          style={{ width: `${currentTask.progress || 0}%`, backgroundColor: 'var(--primary-light)' }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {currentTask.status === 'running' && (
                      <>
                        <button
                          onClick={() => handlePause(currentTask.id)}
                          disabled={isMaintenance}
                          className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ background: 'white', color: 'var(--warning)' }}
                        >
                          <PauseCircle size={16} />
                          暂停
                        </button>
                        <button
                          onClick={() => handleComplete(currentTask.id)}
                          disabled={isMaintenance}
                          className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ background: 'var(--success)', color: 'white' }}
                        >
                          <CheckCircle2 size={16} />
                          确认完成
                        </button>
                        <button
                          onClick={() => setCancelConfirm(currentTask.id)}
                          disabled={isMaintenance}
                          className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ background: 'var(--danger)', color: 'white' }}
                        >
                          <XCircle size={16} />
                          取消
                        </button>
                      </>
                    )}
                    {currentTask.status === 'paused' && (
                      <>
                        <button
                          onClick={() => handleResume(currentTask.id)}
                          disabled={isMaintenance}
                          className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ background: 'white', color: 'var(--primary)' }}
                        >
                          <PlayCircle size={16} />
                          继续执行
                        </button>
                        <button
                          onClick={() => setCancelConfirm(currentTask.id)}
                          disabled={isMaintenance}
                          className="px-6 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                          style={{ background: 'var(--danger)', color: 'white' }}
                        >
                          <XCircle size={16} />
                          取消
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => setDetailTaskId(currentTask.id)}
                      className="px-4 py-2.5 rounded-xl font-bold transition-all flex items-center gap-2 ml-auto"
                      style={{ background: 'rgba(255,255,255,0.1)', color: 'white' }}
                    >
                      <Eye size={14} />
                      详情
                    </button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 任务列表卡片 */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
            {/* 列表头部 */}
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <ListChecks size={16} style={{ color: 'var(--primary)' }} />
                <h3 className="font-bold text-slate-700 dark:text-slate-200 text-sm">作业队列</h3>
                <span className="text-xs text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 rounded-full">{total} 条</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                  <input
                    type="text"
                    placeholder="搜索..."
                    value={keywordInput}
                    onChange={e => setKeywordInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSearch()}
                    className="pl-9 pr-8 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:focus:ring-indigo-500/30 w-40"
                  />
                  {keywordInput && (
                    <button onClick={handleClearSearch} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300">
                      <X size={12} />
                    </button>
                  )}
                </div>
                <button
                  onClick={() => { fetchTasks(); fetchStats(); }}
                  className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
                <div className="flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 pl-2">
                  <button
                    onClick={() => exportTasks('csv')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/50 rounded-lg transition-colors"
                    title="导出 CSV"
                  >
                    <Download size={11} />CSV
                  </button>
                  <button
                    onClick={() => exportTasks('json')}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/30 hover:bg-violet-100 dark:hover:bg-violet-950/50 border border-violet-200 dark:border-violet-800/50 rounded-lg transition-colors"
                    title="导出 JSON"
                  >
                    <Download size={11} />JSON
                  </button>
                </div>
              </div>
            </div>

            {/* Tab 切换 */}
            <div className="px-6 border-b border-slate-100 dark:border-slate-800 flex gap-1 overflow-x-auto">
              {(['all', 'pending', 'running', 'completed', 'failed'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`px-4 py-2.5 text-xs font-bold transition-all border-b-2 whitespace-nowrap ${
                    tab === t
                      ? 'border-b-2'
                      : 'text-slate-400 dark:text-slate-500 border-transparent hover:text-slate-600 dark:hover:text-slate-300'
                  }`}
                  style={tab === t ? { color: 'var(--primary)', borderColor: 'var(--primary)' } : undefined}
                >
                  {{ all: '全部', pending: '待执行', running: '执行中', completed: '已完成', failed: '失败/取消' }[t]}
                </button>
              ))}
            </div>

            {/* 任务列表 */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <div className="flex flex-col items-center justify-center py-16 gap-3">
                  <div className="w-10 h-10 border-2 border-indigo-200 dark:border-indigo-800 border-t-indigo-600 dark:border-t-indigo-400 rounded-full animate-spin" />
                  <span className="text-sm text-slate-400 dark:text-slate-500">正在加载任务数据...</span>
                </div>
              ) : tasks.length === 0 ? (
                <EmptyState
                  type={tab}
                  isAdmin={isAdmin}
                  onCreate={() => taskNameInputRef.current?.focus()}
                />
              ) : (
                tasks.map((task) => {
                  const typeInfo = getTypeInfo(task.type);
                  const TypeIcon = typeInfo.icon;
                  const isActive = task.status === 'running' || task.status === 'paused';

                  return (
                    <div
                      key={task.id}
                      className="p-4 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors group cursor-pointer"
                      onClick={() => setDetailTaskId(task.id)}
                    >
                      <div className="flex items-center gap-4">
                        {/* 图标 */}
                        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${typeInfo.bg}`}>
                          <TypeIcon size={22} className={typeInfo.color} />
                        </div>

                        {/* 信息 */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-bold text-slate-800 dark:text-slate-100 truncate">{task.name}</h4>
                            <StatusBadge status={task.status} size="sm" />
                            {task.priority === 'high' && <PriorityBadge priority={task.priority} />}
                            {task.retry_count > 0 && (
                              <span className="px-1.5 py-0.5 rounded text-xs font-semibold" style={{ background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                                第 {task.retry_count + 1} 次
                              </span>
                            )}
                            {task.paused_duration_ms > 0 && (
                              <span className="px-1.5 py-0.5 rounded text-xs font-semibold" style={{ background: 'var(--surface)', color: 'var(--text-muted)' }}>
                                累计暂停 {Math.round(task.paused_duration_ms / 1000)}s
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1 text-xs text-slate-400 dark:text-slate-500 font-medium">
                            <span>{typeInfo.label}</span>
                            <div className="w-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700" />
                            <span>{task.target}</span>
                            <div className="w-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700" />
                            <span>{task.created_at}</span>
                            {task.operator && (
                              <>
                                <div className="w-1 h-1 rounded-full bg-slate-200 dark:bg-slate-700" />
                                <span>操作员: {task.operator}</span>
                              </>
                            )}
                          </div>
                          {task.error_msg && (
                            <p className="text-xs mt-1 flex items-center gap-1" style={{ color: 'var(--danger)' }}>
                              <AlertCircle size={10} /> {task.error_msg}
                            </p>
                          )}
                        </div>

                        {/* 进度条（运行中/暂停中） */}
                        {isActive && (
                          <div className="w-24 shrink-0">
                            <div className="flex justify-between text-xs mb-1" style={{ color: 'var(--text-muted)' }}>
                              <span>进度</span>
                              <span className="font-black" style={{ color: task.status === 'paused' ? 'var(--warning)' : 'var(--primary)' }}>
                                {task.progress}%
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border)' }}>
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${task.progress}%`,
                                  backgroundColor: task.status === 'paused' ? 'var(--warning)' : 'var(--primary)'
                                }}
                              />
                            </div>
                          </div>
                        )}

                        {/* 操作按钮 - 点击行不冒泡 */}
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {renderActions(task)}
                        </div>
                      </div>

                      {/* 取消确认弹窗 */}
                      <AnimatePresence>
                        {cancelConfirm === task.id && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-4 p-4 bg-amber-50 dark:bg-amber-950/20 border border-amber-100 dark:border-amber-800/50 rounded-2xl flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <AlertCircle size={16} className="text-amber-600 dark:text-amber-400" />
                                <span className="text-sm font-bold text-amber-800 dark:text-amber-200">确认取消任务 "{task.name}"？取消后可重试。</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setCancelConfirm(null)}
                                  className="px-4 py-2 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-700/50 text-amber-700 dark:text-amber-300 rounded-xl text-xs font-bold hover:bg-amber-100 dark:hover:bg-amber-950/30 transition-all"
                                >
                                  不取消
                                </button>
                                <button
                                  onClick={() => handleCancel(task.id)}
                                  className="px-4 py-2 bg-amber-500 text-white rounded-xl text-xs font-bold hover:bg-amber-600 transition-all"
                                >
                                  确认取消
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* 删除确认弹窗 */}
                      <AnimatePresence>
                        {deleteConfirm === task.id && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-4 p-4 bg-rose-50 dark:bg-rose-950/20 border border-rose-100 dark:border-rose-800/50 rounded-2xl flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <AlertCircle size={16} className="text-rose-500 dark:text-rose-400" />
                                <span className="text-sm font-bold text-rose-700 dark:text-rose-200">确认删除任务 "{task.name}"？此操作不可恢复。</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => setDeleteConfirm(null)}
                                  className="px-4 py-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-700/50 text-rose-600 dark:text-rose-300 rounded-xl text-xs font-bold hover:bg-rose-100 dark:hover:bg-rose-950/30 transition-all"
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
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs text-slate-400 dark:text-slate-500 font-medium">
                  共 {total} 条，第 {queryParams.page} / {totalPages} 页
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goToPage(queryParams.page - 1)}
                    disabled={queryParams.page <= 1}
                    className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300 px-3">
                    {queryParams.page} / {totalPages}
                  </span>
                  <button
                    onClick={() => goToPage(queryParams.page + 1)}
                    disabled={queryParams.page >= totalPages}
                    className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 任务详情侧栏 */}
      <TaskDetailPanel
        taskId={detailTaskId}
        onClose={() => setDetailTaskId(null)}
        userRole={userRole}
        systemMode={systemMode}
      />
    </div>
  );
};

export default TaskView;