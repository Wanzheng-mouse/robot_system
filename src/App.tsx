import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import {
  Bell,
  Activity,
  LogOut,
  ChevronDown,
  Cpu,
  Box,
  Thermometer,
  Key,
  BellOff,
  Sun,
  Moon,
  Info,
  Package,
  Wifi,
  Square,
  Video,
  AlertTriangle,
  Server
} from 'lucide-react';
import { TabKey, Task, User, SystemMode, ConfigSubKey, MonitorSubKey } from './types';
import Sidebar from './components/Sidebar';
import MonitorView from './components/MonitorView';
import OperatorFlowView from './components/OperatorFlow/OperatorFlowView';
import AlgorithmRunsView from './components/AlgorithmRunsView';
import TeachView from './components/TeachView';
import ConfigView from './components/ConfigView';
import TaskView from './components/TaskView';
import ProductionCatalog from './components/Production/ProductionCatalog';
import { ProductionLinks, type LinkTarget } from './components/Production/links';
import LogView from './components/LogView';
import SystemMaintenanceView from './components/SystemMaintenanceView';
import LoginView from './components/LoginView';
import NoticeModal from './components/NoticeModal';
import { useMessageCenterController } from './components/MessageCenter';
import CentralCanvas, { type CanvasPanelKey } from './components/Canvas/CentralCanvas';
import { MessagePanel, PasswordPanel, LogoutConfirmPanel, AboutPanel } from './components/Canvas/Panels';
import { ToastProvider, useToast } from './components/Toast';
import SafetyBanner from './components/SafetyBanner';
import { useRobotSafety } from './hooks/useRobotSafety';

const tabLabelMap: Record<TabKey, string> = {
  monitor: '可视化监控',
  trace: '溯源记录',
  teach: '示教器控制',
  config: '系统配置',
  task: '任务管理',
  workpieces: '工件库',
  recipes: '工艺配方',
  log: '诊断日志',
  maintenance: '系统维护',
  flow: '算子流编排'
};

const readTraceLocation = () => {
  const value = new URLSearchParams(window.location.search).get('trace');
  if (value && /^legacy-[1-9]\d{0,15}$/.test(value)) return 'list';
  return value && (value === 'list' || /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) ? value : null;
};
const writeTraceLocation = (trace: string | null, replace = false) => {
  const url = new URL(window.location.href);
  if (trace) url.searchParams.set('trace', trace);
  else url.searchParams.delete('trace');
  if (url.href === window.location.href) return;
  window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
};

const configSubLabelMap: Record<ConfigSubKey, string> = {
  param: '参数配置',
  calibration: '标定中心',
  model: '模型管理',
  algorithm: '模型训练',
  template: '模板库'
};

// 公告数据版本号 - 修改此值即可让所有用户重新看到公告
const NOTICE_VERSION = '1.0.0';
// v2.3.0:应用版本号(关于面板 + 下拉 Footer 用,跟 commit tag 走)
const APP_VERSION = '2.2.0';
// v2.3.0:构建日期(live,每次启动时计算,反映本次构建时间)
const APP_BUILD_DATE = new Date().toISOString().slice(0, 10);

const roleLabelMap: Record<string, string> = {
  admin: '系统管理员',
  operator: '现场操作员',
  engineer: '技术工程师'
};

/**
 * 登录后主界面（挂在 <ToastProvider> 内部，使依赖 useToast() 的 hook 合法）。
 *
 * 为什么拆出 AppContent：useMessageCenterController 内部调用 useToast()，
 * 而 ToastContext 在 Provider 渲染前默认为 null。App 函数体顶层的 hook
 * 早于 <ToastProvider> 的渲染阶段执行，会触发 "useToast must be used
 * within ToastProvider" 错误。把所有依赖 Toast 的 hook 收敛到 Provider
 * 子树内的 AppContent 中即可解决。
 */
interface AppContentProps {
  user: User;
  setUser: React.Dispatch<React.SetStateAction<User | null>>;
  showNotice: boolean;
  setShowNotice: React.Dispatch<React.SetStateAction<boolean>>;
  lastReadNotice: string | null;
  setLastReadNotice: React.Dispatch<React.SetStateAction<string | null>>;
}

const AppContent: React.FC<AppContentProps> = ({
  user,
  setUser,
  showNotice,
  setShowNotice,
  lastReadNotice,
  setLastReadNotice,
}) => {
  const [showUserMenu, setShowUserMenu] = useState(false);
  // 中央画布当前激活面板：null = 关闭 | 'messages' | 'password' | 'logout' | 'about'
  const [activePanel, setActivePanel] = useState<CanvasPanelKey>(null);
  const [activeTab, setActiveTab] = useState<TabKey>(() => readTraceLocation() ? 'trace' : 'monitor');
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [pendingTaskFlowId, setPendingTaskFlowId] = useState<string | null>(null);
  const [traceLocation, setTraceLocation] = useState(readTraceLocation);
  const [monitorBusy, setMonitorBusy] = useState(false);
  const { warning } = useToast();
  const [activeConfigSub, setActiveConfigSub] = useState<ConfigSubKey>('param');
  const [activeMonitorSub, setActiveMonitorSub] = useState<MonitorSubKey>('video');
  const userMenuRef = useRef<HTMLDivElement>(null);
  const contentAreaRef = useRef<HTMLDivElement>(null);

  const openTrace = (id?: string) => {
    if (monitorBusy) { warning('请先完成或取消当前算法执行，再查看历史记录。'); return; }
    const destination = id || 'list';
    writeTraceLocation(destination);
    setTraceLocation(destination);
    setActiveTab('trace');
  };
  const catalogEditing = useRef(false);
  const [productionTarget, setProductionTarget] = useState<LinkTarget>();
  const selectTab = (tab: TabKey, link?: LinkTarget) => {
    if (monitorBusy && (tab === 'recipes' || tab === 'workpieces' || link)) {
      warning('请先完成或取消当前执行，再切换页面。');
      return;
    }
    if (tab !== activeTab && catalogEditing.current && !window.confirm('当前编辑尚未保存，确认离开并放弃更改？')) return;
    setProductionTarget(link);
    if (link?.tab === 'monitor') setActiveMonitorSub('algorithm');
    if (link?.tab === 'trace') { openTrace(link.runId); return; }
    if (link?.tab === 'flow') { openFlowEditor(link.flowId); return; }
    if (tab === 'trace') { openTrace(); return; }
    if (traceLocation) { writeTraceLocation(null); setTraceLocation(null); }
    if (tab === 'flow') setEditingFlowId(null);
    setActiveTab(tab);
  };
  const openFlowEditor = (flowId?: string) => {
    if (monitorBusy) { warning('请先完成或取消当前算法执行，再切换至算子流编排。'); return; }
    if (traceLocation) { writeTraceLocation(null); setTraceLocation(null); }
    setEditingFlowId(flowId ?? null);
    setActiveTab('flow');
  };
  const openTaskWithFlow = (flowId: string) => {
    setProductionTarget(undefined);
    if (traceLocation) { writeTraceLocation(null); setTraceLocation(null); }
    setPendingTaskFlowId(flowId);
    setActiveTab('task');
  };
  useEffect(() => {
    const onPopState = () => {
      const target = readTraceLocation();
      if (target && monitorBusy) { writeTraceLocation(null, true); return; }
      setTraceLocation(target);
      if (target) setActiveTab('trace');
      else setActiveTab(tab => tab === 'trace' ? 'monitor' : tab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [monitorBusy]);

  // v2.1.0:真主题切换(light/dark)+ localStorage 记忆
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const t = localStorage.getItem('ipris-theme');
      if (t === 'dark' || t === 'light') return t;
    } catch { /* noop */ }
    return 'light';
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('ipris-theme', theme); } catch { /* noop */ }
  }, [theme]);
  // 消息中心控制（常驻，确保 WS 连接持续 + 未读数实时更新）。
  // 此处调用合法，因为 AppContent 渲染在 <ToastProvider> 子树内，
  // ToastContext 已有值，useToast() 不会再抛 "must be used within ToastProvider"。
  const toast = useToast();
  const mc = useMessageCenterController();
  const [systemMode, setSystemMode] = useState<SystemMode>('PRODUCTION');
  const [currentTask, setCurrentTask] = useState<Task | null>(null);
  const [taskHistory, setTaskHistory] = useState<Task[]>([]);
  const [taskExecutionMode, setTaskExecutionMode] = useState<'idle' | 'executing' | 'paused'>('idle');
  const [systemStatus, setSystemStatus] = useState({
    health: 'healthy',
    connectivity: 100,
    temp: 42,
    cpu: 28,
    memory: 45,
    gpu: 12
  });
  const [backendOnline, setBackendOnline] = useState(true);
  const [systemSummary, setSystemSummary] = useState<{
    camera?: { ok: boolean; streams: number; clients: number };
    alerts?: { level: string; count24h: number };
  } | null>(null);

  // 机械臂连接与仿真模式状态
  const [robotConnected, setRobotConnected] = useState<boolean | null>(null);
  const [robotSimulated, setRobotSimulated] = useState(false);
  const [simSwitching, setSimSwitching] = useState(false);
  const robotCheckInFlightRef = useRef(false);
  // B4：实时安全状态（WS /ws/robot）
  const safety = useRobotSafety();

  // WS 状态优先于轮询结果
  useEffect(() => {
    if (safety.connected !== null) setRobotConnected(safety.connected);
    if (safety.state && typeof safety.state.simulated === 'boolean') {
      setRobotSimulated(safety.state.simulated);
    }
  }, [safety.connected, safety.state]);

  // 检测机械臂连接状态（防重入 + 超时保护）
  const checkRobotConnection = async () => {
    if (robotCheckInFlightRef.current) return;
    robotCheckInFlightRef.current = true;
    try {
      const res = await fetch('/api/robot/status', { signal: AbortSignal.timeout(12000) });
      const data = await res.json();
      if (res.ok && data.success !== false) {
        setRobotConnected(Boolean(data.connected));
        if (typeof data.simulated === 'boolean') setRobotSimulated(data.simulated);
      } else {
        setRobotConnected(false);
        if (typeof data?.simulated === 'boolean') setRobotSimulated(data.simulated);
      }
    } catch {
      setRobotConnected(false);
    } finally {
      robotCheckInFlightRef.current = false;
    }
  };

  // 受控切换后端仿真/真机守护进程模式（仅 admin/engineer，且与真机严格隔离）
  const handleToggleSimulation = async (enabled: boolean) => {
    if (simSwitching) return;
    setSimSwitching(true);
    try {
      const res = await fetch('/api/robot/simulation-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
        signal: AbortSignal.timeout(20000)
      });
      const text = await res.text();
      let data: any = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!res.ok || !data || data.success !== true) {
        const msg = res.status === 404
          ? '后端尚未加载仿真切换接口，请先重启后端服务'
          : (data?.message || `切换失败（HTTP ${res.status}）`);
        toast.error(msg);
        return;
      }
      setRobotSimulated(Boolean(data.simulated));
      setRobotConnected(Boolean(data.connected));
      safety.clearAlarm();
      toast.success(data.message || (enabled ? '已进入仿真机械臂模式' : '已切回真实机械臂模式'));
    } catch (err: any) {
      toast.error(err?.name === 'TimeoutError' ? '切换仿真模式超时，请稍后重试' : (err?.message || '切换仿真模式失败'));
    } finally {
      setSimSwitching(false);
    }
  };

  // 点击外部关闭用户菜单
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // ESC 键：仅负责关闭用户菜单；中央画布的 ESC 由 CentralCanvas 内部 effect 自管
  useEffect(() => {
    if (!showUserMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUserMenu(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showUserMenu]);

  // 获取真实系统指标
  useEffect(() => {
    if (!user) return;

    const fetchMetrics = async () => {
      try {
        const response = await fetch('/api/system/metrics', { credentials: 'include' });
        if (response.status === 401) {
          window.dispatchEvent(new CustomEvent('ipris:session-expired', {
            detail: '登录会话已失效（可能因后端重启或超时），请重新登录'
          }));
          return;
        }
        if (response.ok) {
          const data = await response.json();
          setBackendOnline(true);
          setSystemStatus(prev => ({
            ...prev,
            cpu: data.cpu,
            memory: data.memory,
            gpu: data.gpu,
            temp: data.temp
          }));
        } else {
          setBackendOnline(false);
        }
      } catch (error) {
        setBackendOnline(false);
        console.error('Failed to fetch system metrics:', error);
      }
    };

    fetchMetrics(); // 初始获取
    const interval = setInterval(fetchMetrics, 3000);
    return () => clearInterval(interval);
  }, [user]);

  // G1：顶部状态栏摘要（相机 / 最近 24h 告警）
  useEffect(() => {
    if (!user) return;

    const fetchSummary = async () => {
      try {
        const res = await fetch('/api/system/status', { credentials: 'include', signal: AbortSignal.timeout(8000) });
        if (res.status === 401) {
          window.dispatchEvent(new CustomEvent('ipris:session-expired', {
            detail: '登录会话已失效（可能因后端重启或超时），请重新登录'
          }));
          return;
        }
        const data = await res.json();
        if (res.ok && data.success) {
          setSystemSummary(data.data);
          setBackendOnline(true);
        }
      } catch {
        setBackendOnline(false);
      }
    };

    fetchSummary();
    const interval = setInterval(fetchSummary, 15000);
    return () => clearInterval(interval);
  }, [user]);

  // 检测机械臂连接状态 - 每15秒检测一次（后端 5 秒内缓存，多个标签页不会重复探测）
  useEffect(() => {
    if (!user) return;
    checkRobotConnection();
    const interval = setInterval(checkRobotConnection, 15000);
    return () => clearInterval(interval);
  }, [user]);

  const handleCreateTask = (newTask: Task) => {
    setCurrentTask(newTask);
    setTaskHistory(prev => [newTask, ...prev]);
  };

  const handleStartTask = (task: Task) => {
    // 启动任务执行：切换到 MonitorView 开始执行流程
    setCurrentTask(task);
    setTaskExecutionMode('executing');
    setActiveTab('monitor');
  };

  const handleCompleteTask = (success: boolean = true, errorMsg?: string) => {
    if (currentTask) {
      const updatedTask: Task = {
        ...currentTask,
        status: success ? 'completed' : 'failed',
        error_msg: errorMsg || ''
      };
      setCurrentTask(null);
      setTaskHistory(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t));
      setTaskExecutionMode('idle');
    }
  };

  const handlePauseTask = () => {
    setTaskExecutionMode('paused');
  };

  const handleResumeTask = () => {
    setTaskExecutionMode('executing');
  };

  const handleCancelTask = () => {
    if (currentTask) {
      const updatedTask: Task = {
        ...currentTask,
        status: 'failed',
        error_msg: '用户取消'
      };
      setCurrentTask(null);
      setTaskHistory(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t));
      setTaskExecutionMode('idle');
    }
  };

  const handleGlobalEstop = async () => {
    if (!window.confirm('确定执行紧急停止吗？所有运动将立即中止。')) return;
    try {
      const res = await fetch('/api/robot/emergency-stop', { method: 'POST' });
      const data = await res.json();
      if (!data.success) window.alert(data.message || '急停失败');
    } catch {
      window.alert('急停请求失败');
    }
  };

  const handleResetEstop = async () => {
    if (!window.confirm('确认复位软件急停标志？请确保现场安全、硬件急停已物理复位。')) return;
    try {
      const res = await fetch('/api/robot/reset-estop', { method: 'POST' });
      const data = await res.json();
      if (!data.success) window.alert(data.message || '复位失败');
      else safety.clearAlarm();
    } catch {
      window.alert('复位请求失败');
    }
  };

  const handleRetryRobot = () => {
    safety.clearAlarm();
    checkRobotConnection();
  };

  const renderContent = () => {
    if (!user) return null;
    switch (activeTab) {
      case 'monitor':
        return (
          <MonitorView
            currentTask={currentTask}
            history={taskHistory}
            systemStatus={systemStatus}
            userRole={user.role}
            username={user.username}
            systemMode={systemMode}
            onModeChange={setSystemMode}
            taskExecutionMode={taskExecutionMode}
            onTaskComplete={handleCompleteTask}
            onTaskPause={handlePauseTask}
            onTaskResume={handleResumeTask}
            onTaskCancel={handleCancelTask}
            activeMonitorSub={activeMonitorSub}
            onMonitorSubChange={setActiveMonitorSub}
            contentAreaRef={contentAreaRef}
            robotConnected={robotConnected}
            robotEstop={safety.estop}
            onOpenTrace={openTrace}
            onOpenFlow={user.role !== 'operator' ? openFlowEditor : undefined}
            onExecutionBusy={setMonitorBusy}
            onOpenCalibration={() => { setActiveConfigSub('calibration'); setActiveTab('config'); }}
            onOpenModelManagement={() => { setActiveConfigSub('model'); setActiveTab('config'); }}
          />
        );
      case 'trace':
        return <AlgorithmRunsView recordKey={traceLocation === 'list' ? null : traceLocation} onSelect={id => openTrace(id ?? undefined)} />;
      case 'teach':
        return (
          <TeachView
            userRole={user.role}
            systemMode={systemMode}
            robotConnected={robotConnected}
            robotSimulated={robotSimulated}
            simSwitching={simSwitching}
            onToggleSimulation={handleToggleSimulation}
            robotEstop={safety.estop}
          />
        );
      case 'config':
        return <ConfigView userRole={user.role} userName={user.username} systemMode={systemMode} activeConfigSub={activeConfigSub} onConfigSubChange={setActiveConfigSub} />;
      case 'recipes':
      case 'workpieces':
        return <ProductionCatalog key={activeTab} kind={activeTab} role={user.role} navigate={selectTab}
          maintenance={systemMode === 'MAINTENANCE'} editing={catalogEditing} />;
      case 'task':
        return (
          <TaskView
            currentTask={currentTask}
            history={taskHistory}
            userRole={user.role}
            systemMode={systemMode}
            username={user.username}
            onStartTask={handleStartTask}
            onOpenModelManagement={() => { setActiveConfigSub('model'); setActiveTab('config'); }}
            onOpenTrace={openTrace}
            onOpenFlow={user.role !== 'operator' ? openFlowEditor : undefined}
            initialFlowId={pendingTaskFlowId}
            onConsumedInitialFlow={() => setPendingTaskFlowId(null)}
          />
        );
      case 'log':
        return <LogView userRole={user.role} systemMode={systemMode} />;
      case 'maintenance':
        return <SystemMaintenanceView userRole={user.role} />;
      case 'flow':
        return (
          <OperatorFlowView
            onOpenTrace={openTrace}
            initialFlowId={editingFlowId}
            userRole={user.role}
            onCreateTaskFromFlow={user.role !== 'operator' ? openTaskWithFlow : undefined}
          />
        );
    }
  };

  // 权限检查：如果当前 Tab 不在用户角色允许范围内，重置到第一个允许的 Tab
  const allowedTabs = {
    admin: ['monitor', 'trace', 'teach', 'config', 'task', 'log', 'maintenance', 'flow', 'workpieces', 'recipes'],
    operator: ['monitor', 'trace', 'task', 'workpieces', 'recipes'],
    engineer: ['monitor', 'trace', 'teach', 'config', 'log', 'maintenance', 'flow', 'workpieces', 'recipes']
  };

  const currentAllowedTabs = allowedTabs[user.role] || [];
  if (!currentAllowedTabs.includes(activeTab)) {
    setActiveTab(currentAllowedTabs[0] as TabKey);
  }

  const userInitial = user.displayName ? user.displayName.substring(0, 1) : user.username.substring(0, 1).toUpperCase();

  // 未读公告：版本号不同则视为未读
  const hasUnreadNotice = lastReadNotice !== NOTICE_VERSION;

  // 用户点"我知道了"后更新已读版本
  const handleNoticeConfirm = () => {
    setLastReadNotice(NOTICE_VERSION);
  };

  return (
    <div className="app-root flex h-screen overflow-hidden">
      <NoticeModal
        isOpen={showNotice}
        onClose={() => setShowNotice(false)}
        onConfirm={handleNoticeConfirm}
        noticeVersion={NOTICE_VERSION}
        appVersion={APP_VERSION}
        buildDate={APP_BUILD_DATE}
      />
      <Sidebar
        appVersion={APP_VERSION}
        activeTab={activeTab}
        onTabChange={selectTab}
        activeConfigSub={activeConfigSub}
        onConfigSubChange={setActiveConfigSub}
        activeMonitorSub={activeMonitorSub}
        onMonitorSubChange={setActiveMonitorSub}
        userRole={user.role}
        onShowNotice={() => setShowNotice(true)}
        hasUnreadNotice={hasUnreadNotice}
      />
      
      <main className="ds-app-main flex-1 flex flex-col min-w-0 overflow-x-clip">
        {/* 顶栏和安全条独立于下方内容区浮层。 */}
        <header className="ds-header h-16 flex items-center justify-between gap-2 xl:gap-4 px-4 xl:px-6 sticky top-3 z-user-menu mx-4 mt-3 shrink-0">
          <div className="flex items-center gap-2 xl:gap-5 min-w-0">
            <div className="shrink-0">
              <h2 className="text-base xl:text-xl font-bold text-slate-800 tracking-tight whitespace-nowrap">
                {activeTab === 'config' ? configSubLabelMap[activeConfigSub] : tabLabelMap[activeTab]}
              </h2>
            </div>

            {/* G1：后端 / 机械臂 / 相机状态 */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-50 border border-slate-100 shrink-0">
              {[
                {
                  label: '后端',
                  ok: backendOnline,
                  title: backendOnline ? '后端服务在线' : '后端服务不可达'
                },
                {
                  label: robotSimulated && robotConnected ? '仿真臂' : '机械臂',
                  ok: robotConnected === true,
                  simulated: robotSimulated && robotConnected === true,
                  unknown: robotConnected === null,
                  title: safety.estop
                    ? '机械臂急停锁定'
                    : robotSimulated && robotConnected
                      ? '仿真机械臂运行中（与真机隔离）'
                      : robotConnected
                        ? '机械臂已连接'
                        : '机械臂未连接'
                },
                {
                  label: '相机',
                  ok: Boolean(systemSummary?.camera?.ok),
                  unknown: !systemSummary,
                  warn: Boolean(systemSummary) && !systemSummary?.camera?.ok,
                  title: systemSummary?.camera?.ok
                    ? `活动视频流 ${systemSummary?.camera?.streams || 0} 路`
                    : '当前无活动视频流（设备可能仍可用）'
                }
              ].map((chip) => {
                const color = chip.unknown
                  ? 'bg-slate-400'
                  : (chip as any).simulated
                    ? 'bg-indigo-500'
                    : (chip as any).warn
                      ? 'bg-amber-500'
                      : chip.ok
                        ? 'bg-emerald-500'
                        : 'bg-rose-500';
                return (
                  <span
                    key={chip.label}
                    title={chip.title}
                    className="flex items-center gap-1.5 px-1.5 xl:px-2 py-1 rounded-lg bg-white border border-slate-100 whitespace-nowrap shrink-0"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${color} ${chip.ok ? 'animate-pulse' : ''}`} />
                    <span className={`text-[11px] font-black whitespace-nowrap ${
                      chip.unknown
                        ? 'text-slate-400'
                        : (chip as any).simulated
                          ? 'text-indigo-600'
                          : (chip as any).warn
                            ? 'text-amber-600'
                            : chip.ok
                              ? 'text-emerald-600'
                              : 'text-rose-600'
                    }`}>
                      {chip.label}
                    </span>
                  </span>
                );
              })}
            </div>

              {/* 系统模式切换 */}
              <div className="flex items-center gap-1.5 shrink-0 xl:mr-2 xl:pr-4 xl:border-r border-slate-200">
                <span className="hidden xl:inline text-xs font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">模式</span>
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg shrink-0">
                  <button
                    type="button"
                    disabled={user?.role !== 'admin'}
                    onClick={() => user?.role === 'admin' && setSystemMode('PRODUCTION')}
                    className={`px-2.5 xl:px-3 py-1 rounded-md text-xs font-black whitespace-nowrap transition-all ${
                      systemMode === 'PRODUCTION'
                        ? 'bg-emerald-500 text-white shadow'
                        : 'text-slate-400 hover:text-slate-600'
                    } ${user?.role !== 'admin' ? 'cursor-not-allowed opacity-50' : ''}`}
                  >
                    生产
                  </button>
                  <button
                    type="button"
                    disabled={user?.role !== 'admin'}
                    onClick={() => user?.role === 'admin' && setSystemMode('MAINTENANCE')}
                    className={`px-2.5 xl:px-3 py-1 rounded-md text-xs font-black whitespace-nowrap transition-all ${
                      systemMode === 'MAINTENANCE'
                        ? 'bg-amber-500 text-white shadow'
                        : 'text-slate-400 hover:text-slate-600'
                    } ${user?.role !== 'admin' ? 'cursor-not-allowed opacity-50' : ''}`}
                  >
                    维护
                  </button>
                </div>
              </div>
          </div>

          <div className="flex items-center gap-2 xl:gap-3 shrink-0">
            {/* G1：最近 24h 告警入口 */}
            <button
              type="button"
              onClick={() => {
                if (user.role === 'operator') setActivePanel('messages');
                else selectTab('log');
              }}
              title="查看最近 24h 错误日志"
              className={`flex items-center gap-1.5 xl:gap-2 px-2.5 xl:px-3 py-1.5 xl:py-2 rounded-xl text-xs font-black border whitespace-nowrap shrink-0 transition-all ${
                (systemSummary?.alerts?.count24h || 0) > 0
                  ? 'bg-amber-50 text-amber-600 border-amber-200 hover:bg-amber-100'
                  : 'bg-slate-50 text-slate-400 border-slate-100 hover:bg-slate-100'
              }`}
            >
              <AlertTriangle size={13} className="shrink-0" />
              <span>告警</span>
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-white/70 text-[10px] flex items-center justify-center">
                {systemSummary?.alerts?.count24h ?? 0}
              </span>
            </button>

            {/* B4：全局急停 */}
            <button
              type="button"
              onClick={handleGlobalEstop}
              className={`flex items-center gap-1.5 xl:gap-2 px-3 xl:px-4 py-1.5 xl:py-2 rounded-xl text-xs font-black whitespace-nowrap shrink-0 transition-all ${
                safety.estop
                  ? 'bg-rose-100 text-rose-700 border border-rose-200'
                  : 'bg-rose-600 text-white hover:bg-rose-700 shadow-lg shadow-rose-600/20'
              }`}
            >
              <Square size={12} fill="currentColor" className="shrink-0" /> {safety.estop ? '已急停' : '急停'}
            </button>

            {/* 系统指标 - 宽屏显示，1366 下让位给状态与操作 */}
            <div className="hidden 2xl:flex items-center gap-3 mr-4 pr-4 border-r" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border" style={{ background: 'var(--metric-cpu-bg)', borderColor: 'var(--metric-cpu)', borderWidth: 1, borderStyle: 'solid' }}>
                <Activity size={12} style={{ color: 'var(--metric-cpu)' }} />
                <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-cpu)' }}>CPU</span>
                <span className="text-xs font-black leading-none" style={{ color: 'var(--metric-cpu)' }}>{systemStatus.cpu}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border" style={{ background: 'var(--metric-memory-bg)', borderColor: 'var(--metric-memory)', borderWidth: 1, borderStyle: 'solid' }}>
                <Cpu size={12} style={{ color: 'var(--metric-memory)' }} />
                <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-memory)' }}>内存</span>
                <span className="text-xs font-black leading-none" style={{ color: 'var(--metric-memory)' }}>{systemStatus.memory}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border" style={{ background: 'var(--metric-gpu-bg)', borderColor: 'var(--metric-gpu)', borderWidth: 1, borderStyle: 'solid' }}>
                <Box size={12} style={{ color: 'var(--metric-gpu)' }} />
                <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-gpu)' }}>GPU</span>
                <span className="text-xs font-black leading-none" style={{ color: 'var(--metric-gpu)' }}>{systemStatus.gpu}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border" style={{ background: 'var(--metric-temp-bg)', borderColor: 'var(--metric-temp)', borderWidth: 1, borderStyle: 'solid' }}>
                <Thermometer size={12} style={{ color: 'var(--metric-temp)' }} />
                <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-temp)' }}>温度</span>
                <span className="text-xs font-black leading-none" style={{ color: 'var(--metric-temp)' }}>{systemStatus.temp}°C</span>
              </div>
            </div>

            <div className="relative shrink-0" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className={`flex items-center gap-2 p-1.5 pl-2.5 pr-2.5 xl:pl-3 xl:pr-3 rounded-full whitespace-nowrap transition-all duration-300 border ${
                    showUserMenu
                      ? 'bg-white shadow-md shadow-slate-200/60 border-slate-200'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200/80'
                  }`}
                >
                  <div className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                    style={{ background: user.role === 'admin' ? 'var(--role-admin)' : user.role === 'operator' ? 'var(--role-operator)' : 'var(--role-engineer)' }}
                  >
                    {userInitial}
                  </div>
                  <div className="flex flex-col items-start leading-none">
                    <span className="text-xs xl:text-sm font-semibold text-slate-700 whitespace-nowrap">{user.displayName}</span>
                    <span className="hidden xl:block text-[10px] font-black text-slate-400 uppercase tracking-widest mt-0.5 whitespace-nowrap">{roleLabelMap[user.role] || user.role}</span>
                  </div>
                  <ChevronDown size={14} className={`text-slate-400 shrink-0 transition-transform duration-300 ${showUserMenu ? 'rotate-180' : ''}`} />
                </button>

                {/* 下拉菜单 v2.1.0:5 段结构(Header/主菜单/快捷操作/支持/Footer) + 真主题切换 */}
                <AnimatePresence>
                  {showUserMenu && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-32px)] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl shadow-slate-300/40 dark:shadow-slate-900/60 border border-slate-200/80 dark:border-slate-700/80 overflow-hidden z-dropdown ring-1 ring-black/[0.02] dark:ring-white/[0.02] max-h-[calc(100vh-80px)] overflow-y-auto"
                    >
                      {/* === Header 用户信息区 === */}
                      <div className="relative px-4 py-3.5 bg-gradient-to-br from-indigo-50/40 dark:from-indigo-950/40 to-white/40 dark:to-slate-900/40 border-b border-slate-200/60 dark:border-slate-700/60">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <div className="w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-bold shadow-sm"
                              style={{ background: user.role === 'admin' ? 'var(--role-admin)' : user.role === 'operator' ? 'var(--role-operator)' : 'var(--role-engineer)' }}
                            >
                              {userInitial}
                            </div>
                            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900 animate-pulse" aria-label="在线" />
                          </div>
                          <div className="flex-1 min-w-0">
                            {/* v2.2.0:去 displayName(与父节点头像按钮重复),只保留 role·username 单行 */}
                            <p className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest truncate">
                              {roleLabelMap[user.role] || user.role} · {user.username}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* === 主菜单 === */}
                      <div className="px-1.5 py-1.5">
                        <button
                          onClick={() => { setShowUserMenu(false); setActivePanel('messages'); }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                        >
                          <Bell size={16} />
                          <span className="font-medium">消息中心</span>
                          {mc.unreadCount > 0 && (
                            <span className="ml-auto min-w-[20px] h-[20px] px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">
                              {mc.unreadCount > 99 ? '99+' : mc.unreadCount}
                            </span>
                          )}
                        </button>
                        <button
                          onClick={() => { setShowUserMenu(false); setActivePanel('password'); }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                        >
                          <Key size={16} />
                          <span className="font-medium">修改密码</span>
                        </button>
                        <button
                          onClick={() => { setShowUserMenu(false); setActivePanel('logout'); }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-300 transition-colors"
                        >
                          <LogOut size={16} />
                          <span className="font-medium">退出登录</span>
                        </button>
                      </div>

                      <div className="h-px bg-slate-200/80 dark:bg-slate-700/80 mx-2" />

                      {/* === 快捷操作 === */}
                      <div className="px-1.5 py-1.5">
                        <p className="px-3 pt-2 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                          快捷操作
                        </p>
                        <button
                          onClick={() => {
                            mc.drawerProps.clearAll();
                            setShowUserMenu(false);
                          }}
                          disabled={mc.unreadCount === 0}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <BellOff size={16} />
                          <span className="font-medium">清空未读消息</span>
                        </button>
                        {/* 真主题切换 toggle */}
                        <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300">
                          {theme === 'light' ? <Sun size={16} /> : <Moon size={16} />}
                          <span className="font-medium">主题切换</span>
                          <button
                            type="button"
                            onClick={() => setTheme(t => t === 'light' ? 'dark' : 'light')}
                            aria-label={theme === 'light' ? '切换到暗色' : '切换到亮色'}
                            aria-pressed={theme === 'dark'}
                            className={`ml-auto relative w-9 h-5 rounded-full transition-colors duration-200 ${
                              theme === 'dark' ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                            }`}
                          >
                            {/* v2.2.0:flex 居中 + left 动画(整数像素)+ ring 描边,消除水平视觉偏移 */}
                            <span
                              className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white shadow-sm
                                          ring-1 ring-black/5 transition-[left] duration-200 ease-out
                                          ${theme === 'dark' ? 'left-[18px]' : 'left-0.5'}`}
                            />
                          </button>
                        </div>
                      </div>

                      <div className="h-px bg-slate-200/80 dark:bg-slate-700/80 mx-2" />

                      {/* === 支持 === */}
                      <div className="px-1.5 py-1.5">
                        <p className="px-3 pt-2 pb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                          支持
                        </p>
                        <button
                          onClick={() => { setShowUserMenu(false); setActivePanel('about'); }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                        >
                          <Info size={16} />
                          <span className="font-medium">关于 IPRIS</span>
                        </button>
                      </div>

                      {/* === Footer 应用状态 === */}
                      <div className="px-4 py-3 border-t border-slate-200/60 dark:border-slate-700/60 bg-slate-50/40 dark:bg-slate-800/40">
                        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px]">
                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                            <Package size={11} />
                            <span>应用版本</span>
                          </div>
                          <span className="text-slate-700 dark:text-slate-200 font-semibold font-mono text-right">{APP_VERSION}</span>

                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                            <Wifi size={11} />
                            <span>实时连接</span>
                          </div>
                          <span className="flex items-center gap-1.5 justify-end">
                            <span className={`w-1.5 h-1.5 rounded-full ${mc.drawerProps.wsConnected ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                            <span className="text-slate-700 dark:text-slate-200 font-semibold">
                              {mc.drawerProps.wsConnected ? '已连接' : '已断开'}
                            </span>
                          </span>

                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                            <Cpu size={11} />
                            <span>机械臂</span>
                          </div>
                          <span className="flex items-center gap-1.5 justify-end">
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              robotConnected === null ? 'bg-amber-500' : robotConnected ? 'bg-emerald-500' : 'bg-slate-400'
                            }`} />
                            <span className="text-slate-700 dark:text-slate-200 font-semibold">
                              {robotConnected === null ? '检测中' : robotConnected ? '已连接' : '离线'}
                            </span>
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
          </div>
        </header>

        <SafetyBanner
          estop={safety.estop}
          connected={safety.connected ?? robotConnected}
          simulated={robotSimulated}
          simSwitching={simSwitching}
          alarm={safety.alarm}
          userRole={user.role}
          onResetEstop={handleResetEstop}
          onClearAlarm={safety.clearAlarm}
          onRetry={handleRetryRobot}
          onToggleSimulation={handleToggleSimulation}
        />

        {/* 动态内容区 */}
        <div ref={contentAreaRef} className="relative flex-1 flex flex-col min-h-0 bg-transparent">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}
              className="flex-1 flex flex-col min-h-0 p-4 sm:p-5 w-full overflow-y-auto"
            >
              <ProductionLinks.Provider value={{ target: productionTarget, go: link => selectTab(link.tab, link) }}>
                {renderContent()}
              </ProductionLinks.Provider>
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* 中央画布：承载用户菜单触发的所有面板（消息中心/改密/退出登录） */}
      <CentralCanvas activePanel={activePanel} onClose={() => setActivePanel(null)}>
        {activePanel === 'messages' && (
          <MessagePanel
            drawerProps={mc.drawerProps}
            onGoToLog={() => {
              setActivePanel(null);
              selectTab('log');
            }}
          />
        )}
        {activePanel === 'password' && (
          <PasswordPanel user={user} onClose={() => setActivePanel(null)} />
        )}
        {activePanel === 'logout' && (
          <LogoutConfirmPanel
            userName={user.displayName || user.username}
            onConfirm={async () => {
              // v2.1.0:通知后端销毁 session(失败也继续本地退出)
              try {
                await fetch('/api/user/logout', { method: 'POST', credentials: 'include' });
              } catch (e) {
                console.warn(' [Logout] 后端 session 销毁失败(继续本地退出):', e);
              }
              setActivePanel(null);
              setUser(null);
            }}
            onClose={() => setActivePanel(null)}
          />
        )}
        {activePanel === 'about' && (
          <AboutPanel
            onClose={() => setActivePanel(null)}
            appVersion={APP_VERSION}
            buildDate={APP_BUILD_DATE}
            wsConnected={mc.drawerProps.wsConnected}
            robotConnected={robotConnected}
            userRole={user.role}
          />
        )}
      </CentralCanvas>
    </div>
  );
};

/**
 * 顶层壳：只持有登录/公告等"登录前后都可能用到"的状态。
 * 主体渲染收敛到 <AppContent>，它挂在 <ToastProvider> 子树内，
 * 从而保证 useMessageCenterController / useToast 等 hook 能正常消费 Context。
 */
const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [showNotice, setShowNotice] = useState(false);
  const [lastReadNotice, setLastReadNotice] = useState<string | null>(() => {
    try { return localStorage.getItem('lastReadNoticeVersion'); } catch { return null; }
  });

  // 刷新页面时向服务端确认真实会话（不依赖不可信本地缓存）
  useEffect(() => {
    let alive = true;
    fetch('/api/user/me', { credentials: 'include', signal: AbortSignal.timeout(5000) })
      .then(async res => {
        if (!alive || !res.ok) return;
        const data = await res.json().catch(() => null);
        if (alive && data?.success && data.user) setUser(data.user);
      })
      .catch(() => {})
      .finally(() => { if (alive) setCheckingSession(false); });
    return () => { alive = false; };
  }, []);

  // 任意接口收到 401 时统一退出假登录态并提示重新登录，不再误报后端离线红点
  useEffect(() => {
    const onExpired = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setUser(null);
      setSessionNotice(detail || '登录会话已失效，请重新登录');
    };
    window.addEventListener('ipris:session-expired', onExpired);
    return () => window.removeEventListener('ipris:session-expired', onExpired);
  }, []);

  const handleLogin = (userData: any) => {
    setSessionNotice(null);
    setUser(userData);
    // 仅在用户尚未读完当前版本公告、或本次会话未明确"不再提醒"时才弹
    let dismissed = false;
    try { dismissed = sessionStorage.getItem('dismissNoticeThisSession') === '1'; } catch { /* noop */ }
    const isUpToDate = lastReadNotice === NOTICE_VERSION;
    if (!dismissed || !isUpToDate) {
      setShowNotice(true);
    }
  };

  if (checkingSession) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-bg,#ffffff)] text-sm text-[var(--text-muted,#64748b)]">
        正在验证登录会话…
      </div>
    );
  }

  // 未登录：只渲染 LoginView（LoginView 自身不依赖 useToast）
  if (!user) {
    return <MotionConfig reducedMotion="user"><LoginView onLogin={handleLogin} appVersion={APP_VERSION} sessionNotice={sessionNotice} /></MotionConfig>;
  }

  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
      <AppContent
        user={user}
        setUser={setUser}
        showNotice={showNotice}
        setShowNotice={setShowNotice}
        lastReadNotice={lastReadNotice}
        setLastReadNotice={setLastReadNotice}
      />
      </ToastProvider>
    </MotionConfig>
  );
};

export default App;
