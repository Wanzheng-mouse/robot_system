import React, { useEffect, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Clock, Activity, CheckCircle2, XCircle, AlertCircle,
  RotateCcw, PauseCircle, PlayCircle, Loader2,
  RefreshCw, Target, Package, Layers, Cpu, ChevronDown, ChevronRight,
  Server, Hash, User, FileText
} from 'lucide-react';
import { RoleType, SystemMode } from '../types';
import useTaskLogic, { TaskItem, TaskStep } from '../hooks/useTaskLogic';

interface TaskDetailPanelProps {
  taskId: number | null;
  onClose: () => void;
  userRole: RoleType;
  systemMode: SystemMode;
}

const STATUS_LABEL: Record<string, { label: string; color: string; bg: string; dot: string }> = {
  pending:   { label: '待执行', color: 'var(--text-muted)',  bg: 'var(--surface)',           dot: 'var(--text-muted)' },
  running:   { label: '执行中', color: 'var(--primary)',     bg: 'var(--primary-bg)',       dot: 'var(--primary)' },
  paused:    { label: '已暂停', color: 'var(--warning)',     bg: 'var(--warning-bg)',       dot: 'var(--warning)' },
  completed: { label: '已完成', color: 'var(--success)',     bg: 'var(--success-bg)',       dot: 'var(--success)' },
  failed:    { label: '已失败', color: 'var(--danger)',      bg: 'var(--danger-bg)',         dot: 'var(--danger)' },
  cancelled: { label: '已取消', color: 'var(--text-muted)',  bg: 'var(--surface)',           dot: 'var(--text-muted)' }
};

const STEP_STATUS_ICON: Record<string, any> = {
  pending: Clock,
  running: Loader2,
  completed: CheckCircle2,
  failed: XCircle
};

const STEP_STATUS_COLOR: Record<string, string> = {
  pending: 'text-slate-400',
  running: 'text-indigo-500',
  completed: 'text-emerald-500',
  failed: 'text-rose-500'
};

/**
 * 格式化 paused_duration_ms 为可读字符串
 */
const formatDuration = (ms: number): string => {
  if (!ms || ms <= 0) return '0s';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remainSec = sec % 60;
  if (min < 60) return `${min}m ${remainSec}s`;
  const hr = Math.floor(min / 60);
  const remainMin = min % 60;
  return `${hr}h ${remainMin}m`;
};

/**
 * 计算步骤耗时（started_at → completed_at）
 */
const formatStepDuration = (step: TaskStep): string => {
  if (!step.started_at) return '--';
  const start = new Date(step.started_at.replace(/-/g, '/')).getTime();
  const end = step.completed_at ? new Date(step.completed_at.replace(/-/g, '/')).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return '--';
  return formatDuration(end - start);
};

const TaskDetailPanel: React.FC<TaskDetailPanelProps> = ({
  taskId,
  onClose,
  userRole,
  systemMode
}) => {
  const isAdmin = userRole === 'admin';
  const isMaintenance = systemMode === 'MAINTENANCE';

  const {
    fetchTaskDetail,
    pauseTask, resumeTask, cancelTask, completeTask, failTask, retryTask, deleteTask
  } = useTaskLogic();

  const [task, setTask] = useState<TaskItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'cancel' | 'delete' | null>(null);

  const loadTask = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    try {
      const t = await fetchTaskDetail(taskId);
      setTask(t);
    } finally {
      setLoading(false);
    }
  }, [taskId, fetchTaskDetail]);

  useEffect(() => {
    loadTask();
  }, [loadTask]);

  // 自动刷新 running/paused 任务（5s 间隔）
  const refreshTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!task || (task.status !== 'running' && task.status !== 'paused')) return;
    refreshTimerRef.current = window.setInterval(() => loadTask(), 5000);
    return () => {
      if (refreshTimerRef.current) window.clearInterval(refreshTimerRef.current);
    };
  }, [task?.status, loadTask]);

  const toggleStep = (id: number) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAction = async (action: string, fn: () => Promise<boolean>) => {
    if (!task) return;
    setActionInProgress(action);
    try {
      const ok = await fn();
      if (ok) {
        await loadTask();
      }
    } finally {
      setActionInProgress(null);
      setConfirmAction(null);
    }
  };

  return (
    <AnimatePresence>
      {taskId && (
        <>
          {/* 背景遮罩 */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-modal-backdrop"
          />

          {/* 右侧滑出面板 */}
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'tween', duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="fixed right-0 top-0 bottom-0 w-full max-w-[560px] bg-white dark:bg-slate-950 shadow-2xl z-modal flex flex-col"
          >
            {/* 头部 */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-bg)' }}>
                  <FileText size={16} style={{ color: 'var(--primary)' }} />
                </div>
                <div>
                  <h2 className="font-bold text-slate-800 dark:text-slate-100">任务详情</h2>
                  <p className="text-xs text-slate-400">Task Detail · #{taskId}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={loadTask}
                  disabled={loading}
                  className="p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
                  title="刷新"
                >
                  <RefreshCw size={14} className={`text-slate-400 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={onClose}
                  className="p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
                  title="关闭"
                >
                  <X size={16} className="text-slate-400" />
                </button>
              </div>
            </div>

            {/* 内容滚动区 */}
            <div className="flex-1 overflow-y-auto">
              {loading && !task ? (
                <div className="flex flex-col items-center justify-center h-full gap-3">
                  <div className="w-10 h-10 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
                  <span className="text-sm text-slate-400">加载任务详情...</span>
                </div>
              ) : !task ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 p-8">
                  <AlertCircle size={40} className="text-slate-300" />
                  <p className="text-sm text-slate-400">任务不存在或已被删除</p>
                </div>
              ) : (
                <div className="p-6 space-y-5">
                  {/* 任务名称 + 状态徽章 */}
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <h3 className="text-xl font-black text-slate-800 dark:text-slate-100 flex-1">{task.name}</h3>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider whitespace-nowrap ${
                        STATUS_LABEL[task.status]?.bg || 'var(--surface)'
                      }`} style={{ color: STATUS_LABEL[task.status]?.color || 'var(--text-muted)' }}>
                        {STATUS_LABEL[task.status]?.label || task.status}
                      </span>
                    </div>
                    {task.description && (
                      <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">{task.description}</p>
                    )}
                  </div>

                  {/* 错误信息（failed 时显示） */}
                  {(task.status === 'failed' || task.status === 'cancelled') && task.error_msg && (
                    <div className={`p-4 rounded-2xl border ${
                      task.status === 'failed'
                        ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900'
                        : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                    }`}>
                      <div className="flex items-center gap-2 mb-1">
                        <AlertCircle size={14} className={task.status === 'failed' ? 'text-rose-500' : 'text-slate-400'} />
                        <span className={`text-xs font-bold uppercase tracking-wider ${
                          task.status === 'failed' ? 'text-rose-700 dark:text-rose-300' : 'text-slate-500'
                        }`}>
                          {task.status === 'failed' ? '失败原因' : '取消原因'}
                        </span>
                      </div>
                      <p className={`text-sm font-medium ${
                        task.status === 'failed' ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-400'
                      }`}>
                        {task.error_msg}
                      </p>
                    </div>
                  )}

                  {/* 进度条 */}
                  {(task.status === 'running' || task.status === 'paused') && (
                    <div>
                      <div className="flex justify-between text-xs mb-2">
                        <span className="font-bold text-slate-500">执行进度</span>
                        <span className="font-black tabular-nums" style={{
                          color: task.status === 'paused' ? 'var(--warning)' : 'var(--primary)'
                        }}>{task.progress}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-700"
                          style={{
                            width: `${task.progress}%`,
                            backgroundColor: task.status === 'paused' ? 'var(--warning)' : 'var(--primary)'
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* 元数据 */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl">
                      <div className="flex items-center gap-1.5 mb-1">
                        <Target size={11} className="text-slate-400" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">目标 / 类型</span>
                      </div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{task.target}</p>
                      <p className="text-xs text-slate-400">{task.type}</p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl">
                      <div className="flex items-center gap-1.5 mb-1">
                        <Hash size={11} className="text-slate-400" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">版本 / 重试</span>
                      </div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">v{task.version}</p>
                      <p className="text-xs text-slate-400">{task.retry_count > 0 ? `第 ${task.retry_count + 1} 次执行` : '首次执行'}</p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl">
                      <div className="flex items-center gap-1.5 mb-1">
                        <User size={11} className="text-slate-400" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">操作员</span>
                      </div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{task.operator || '系统'}</p>
                      <p className="text-xs text-slate-400">优先级: {task.priority}</p>
                    </div>
                    <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl">
                      <div className="flex items-center gap-1.5 mb-1">
                        <Clock size={11} className="text-slate-400" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">暂停累计</span>
                      </div>
                      <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                        {formatDuration(task.paused_duration_ms)}
                      </p>
                      <p className="text-xs text-slate-400">
                        {task.paused_at ? `自 ${task.paused_at} 起` : '无暂停'}
                      </p>
                    </div>
                  </div>

                  {/* 时间线 */}
                  <div>
                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">时间线</h4>
                    <div className="space-y-2 text-xs">
                      <TimelineRow label="创建时间" value={task.created_at} />
                      <TimelineRow label="启动时间" value={task.started_at || '--'} />
                      {task.paused_at && <TimelineRow label="暂停时间" value={task.paused_at} highlight="warning" />}
                      <TimelineRow label="完成时间" value={task.completed_at || '--'} />
                      {task.cancelled_at && <TimelineRow label="取消时间" value={task.cancelled_at} highlight="muted" />}
                    </div>
                  </div>

                  {/* 步骤时间轴 */}
                  <div>
                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">
                      执行步骤 ({task.steps?.length || 0})
                    </h4>
                    {(!task.steps || task.steps.length === 0) ? (
                      <div className="p-6 text-center bg-slate-50 dark:bg-slate-900 rounded-xl">
                        <p className="text-sm text-slate-400">暂无执行步骤</p>
                        <p className="text-xs text-slate-400 mt-1">步骤会在流水线执行时自动写入</p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {task.steps.map((step, idx) => {
                          const Icon = STEP_STATUS_ICON[step.status] || Clock;
                          const color = STEP_STATUS_COLOR[step.status] || 'text-slate-400';
                          const expanded = expandedSteps.has(step.id);
                          return (
                            <div
                              key={step.id}
                              className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden"
                            >
                              <button
                                onClick={() => toggleStep(step.id)}
                                className="w-full flex items-center gap-3 p-3 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors text-left"
                              >
                                {expanded ? <ChevronDown size={12} className="text-slate-400 shrink-0" /> : <ChevronRight size={12} className="text-slate-400 shrink-0" />}
                                <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                  step.status === 'completed' ? 'bg-emerald-50' :
                                  step.status === 'failed' ? 'bg-rose-50' :
                                  step.status === 'running' ? 'bg-indigo-50' : 'bg-slate-50'
                                }`}>
                                  <Icon size={12} className={`${color} ${step.status === 'running' ? 'animate-spin' : ''}`} />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                                      {idx + 1}. {step.step_name}
                                    </span>
                                    {step.status === 'running' && step.progress > 0 && (
                                      <span className="text-[10px] font-bold text-indigo-600">{step.progress}%</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] text-slate-400 mt-0.5">
                                    <span>{formatStepDuration(step)}</span>
                                    {step.pid && <><span>·</span><span className="font-mono">{step.pid}</span></>}
                                  </div>
                                </div>
                                {/* 步骤进度条 */}
                                {step.status === 'running' && (
                                  <div className="w-16 shrink-0">
                                    <div className="w-full h-1 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border)' }}>
                                      <div className="h-full rounded-full" style={{ width: `${step.progress}%`, backgroundColor: 'var(--primary)' }} />
                                    </div>
                                  </div>
                                )}
                              </button>
                              <AnimatePresence>
                                {expanded && (
                                  <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="overflow-hidden"
                                  >
                                    <div className="px-4 pb-3 pt-1 space-y-2 text-xs text-slate-500 border-t border-slate-100 dark:border-slate-800">
                                      <div className="grid grid-cols-2 gap-2 mt-2">
                                        <DetailItem label="状态" value={step.status} />
                                        <DetailItem label="进度" value={`${step.progress}%`} />
                                        <DetailItem label="开始" value={step.started_at || '--'} />
                                        <DetailItem label="完成" value={step.completed_at || '--'} />
                                        <DetailItem label="进程" value={step.pid || '--'} mono />
                                        <DetailItem label="结果" value={step.result || '--'} />
                                      </div>
                                      {step.error_msg && (
                                        <div className="mt-2 p-2 bg-rose-50 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900 rounded-lg">
                                          <p className="text-[10px] font-bold text-rose-700 mb-1">错误</p>
                                          <p className="text-rose-600 dark:text-rose-300">{step.error_msg}</p>
                                        </div>
                                      )}
                                      {step.result_payload && step.result_payload !== '{}' && (
                                        <div className="mt-2 p-2 bg-slate-50 dark:bg-slate-800 rounded-lg">
                                          <p className="text-[10px] font-bold text-slate-400 mb-1">payload</p>
                                          <pre className="text-[10px] text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-all font-mono">
                                            {(() => {
                                              try {
                                                return JSON.stringify(JSON.parse(step.result_payload), null, 2);
                                              } catch {
                                                return step.result_payload;
                                              }
                                            })()}
                                          </pre>
                                        </div>
                                      )}
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 底部操作按钮 */}
            {task && !loading && (
              <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 shrink-0 bg-slate-50/50 dark:bg-slate-900/50">
                {/* 二次确认条 */}
                <AnimatePresence>
                  {confirmAction && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="overflow-hidden mb-3"
                    >
                      <div className={`p-3 rounded-xl border text-xs font-bold ${
                        confirmAction === 'delete'
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : 'bg-amber-50 border-amber-200 text-amber-700'
                      }`}>
                        确认要{confirmAction === 'delete' ? '删除' : '取消'}此任务？
                        <div className="flex items-center gap-2 mt-2">
                          <button
                            onClick={() => setConfirmAction(null)}
                            className="px-3 py-1 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50"
                          >
                            放弃
                          </button>
                          <button
                            onClick={() => {
                              if (confirmAction === 'cancel') handleAction('cancel', () => cancelTask(task.id));
                              else if (confirmAction === 'delete') handleAction('delete', () => deleteTask(task.id));
                            }}
                            disabled={actionInProgress !== null}
                            className={`px-3 py-1 text-white rounded-lg ${
                              confirmAction === 'delete' ? 'bg-rose-500 hover:bg-rose-600' : 'bg-amber-500 hover:bg-amber-600'
                            }`}
                          >
                            确认{confirmAction === 'delete' ? '删除' : '取消'}
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex flex-wrap items-center gap-2">
                  {task.status === 'pending' && (
                    <>
                      <ActionButton
                        onClick={() => handleAction('start', () => Promise.resolve(true))}
                        icon={<PlayCircle size={14} />}
                        label="启动"
                        color="primary"
                        disabled={actionInProgress !== null || isMaintenance}
                        loading={actionInProgress === 'start'}
                      />
                      <ActionButton
                        onClick={() => setConfirmAction('cancel')}
                        icon={<XCircle size={14} />}
                        label="取消"
                        color="muted"
                        disabled={isMaintenance}
                      />
                      {isAdmin && (
                        <ActionButton
                          onClick={() => setConfirmAction('delete')}
                          icon={<Cpu size={14} />}
                          label="删除"
                          color="danger"
                        />
                      )}
                    </>
                  )}
                  {task.status === 'running' && (
                    <>
                      <ActionButton
                        onClick={() => handleAction('pause', () => pauseTask(task.id))}
                        icon={<PauseCircle size={14} />}
                        label="暂停"
                        color="warning"
                        disabled={isMaintenance}
                        loading={actionInProgress === 'pause'}
                      />
                      <ActionButton
                        onClick={() => handleAction('complete', () => completeTask(task.id))}
                        icon={<CheckCircle2 size={14} />}
                        label="完成"
                        color="success"
                        disabled={isMaintenance}
                        loading={actionInProgress === 'complete'}
                      />
                      <ActionButton
                        onClick={() => setConfirmAction('cancel')}
                        icon={<XCircle size={14} />}
                        label="取消"
                        color="muted"
                        disabled={isMaintenance}
                      />
                    </>
                  )}
                  {task.status === 'paused' && (
                    <>
                      <ActionButton
                        onClick={() => handleAction('resume', () => resumeTask(task.id))}
                        icon={<PlayCircle size={14} />}
                        label="继续"
                        color="primary"
                        disabled={isMaintenance}
                        loading={actionInProgress === 'resume'}
                      />
                      <ActionButton
                        onClick={() => setConfirmAction('cancel')}
                        icon={<XCircle size={14} />}
                        label="取消"
                        color="muted"
                        disabled={isMaintenance}
                      />
                    </>
                  )}
                  {(task.status === 'failed' || task.status === 'cancelled') && (
                    <>
                      {isAdmin && (
                        <ActionButton
                          onClick={() => handleAction('retry', () => retryTask(task.id))}
                          icon={<RotateCcw size={14} />}
                          label="重试"
                          color="primary"
                          disabled={isMaintenance}
                          loading={actionInProgress === 'retry'}
                        />
                      )}
                      <ActionButton
                        onClick={() => setConfirmAction('delete')}
                        icon={<Cpu size={14} />}
                        label="删除"
                        color="danger"
                      />
                    </>
                  )}
                  {task.status === 'completed' && isAdmin && (
                    <ActionButton
                      onClick={() => setConfirmAction('delete')}
                      icon={<Cpu size={14} />}
                      label="删除"
                      color="danger"
                    />
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

const TimelineRow: React.FC<{ label: string; value: string; highlight?: 'warning' | 'muted' }> = ({ label, value, highlight }) => (
  <div className="flex items-center justify-between py-1.5">
    <span className="text-slate-400 font-medium">{label}</span>
    <span className={`font-mono ${
      highlight === 'warning' ? 'text-amber-600 dark:text-amber-400 font-bold' :
      highlight === 'muted' ? 'text-slate-400' :
      'text-slate-700 dark:text-slate-200 font-semibold'
    }`}>{value}</span>
  </div>
);

const DetailItem: React.FC<{ label: string; value: string; mono?: boolean }> = ({ label, value, mono }) => (
  <div>
    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</span>
    <p className={`text-xs text-slate-700 dark:text-slate-200 mt-0.5 break-all ${mono ? 'font-mono' : 'font-medium'}`}>
      {value}
    </p>
  </div>
);

interface ActionButtonProps {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  color: 'primary' | 'warning' | 'success' | 'danger' | 'muted';
  disabled?: boolean;
  loading?: boolean;
}

const ActionButton: React.FC<ActionButtonProps> = ({ onClick, icon, label, color, disabled, loading }) => {
  const colors = {
    primary:  { bg: 'var(--primary)',      text: 'white',      hover: 'var(--primary)' },
    warning:  { bg: 'var(--warning)',      text: 'white',      hover: 'var(--warning)' },
    success:  { bg: 'var(--success)',      text: 'white',      hover: 'var(--success)' },
    danger:   { bg: 'var(--danger-bg)',    text: 'var(--danger)', hover: 'var(--danger-bg)' },
    muted:    { bg: 'var(--surface)',      text: 'var(--text-muted)', hover: 'var(--surface)' }
  };
  const c = colors[color];
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex-1 min-w-[80px] px-3 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
      style={{ background: c.bg, color: c.text }}
    >
      {loading ? <Loader2 size={12} className="animate-spin" /> : icon}
      {label}
    </button>
  );
};

export default TaskDetailPanel;