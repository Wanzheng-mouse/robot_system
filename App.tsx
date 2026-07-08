import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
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
  Menu,
  X
} from 'lucide-react';
import { TabKey, Task, User, SystemMode, ConfigSubKey, MonitorSubKey } from './types';
import Sidebar from './components/Sidebar';
import MonitorView from './components/MonitorView';
import TeachView from './components/TeachView';
import ConfigView from './components/ConfigView';
import TaskView from './components/TaskView';
import LogView from './components/LogView';
import LoginView from './components/LoginView';
import NoticeModal from './components/NoticeModal';
import { useMessageCenterController } from './components/MessageCenter';
import CentralCanvas, { type CanvasPanelKey } from './components/Canvas/CentralCanvas';
import { MessagePanel, PasswordPanel, LogoutConfirmPanel, AboutPanel } from './components/Canvas/Panels';
import { ToastProvider } from './components/Toast';
import { useTranslation } from "react-i18next";
import LanguageSwitcher from './components/LanguageSwitcher';

const tabLabelMap: Record<TabKey, string> = {
  monitor: '可视化监控',
  teach: '示教器控制',
  config: '系统配置',
  task: '任务管理',
  log: '诊断日志'
};

const NOTICE_VERSION = '1.0.0';
const APP_VERSION = '2.2.0';
const APP_BUILD_DATE = new Date().toISOString().slice(0, 10);

const roleLabelMap: Record<string, string> = {
  admin: '系统管理员',
  operator: '现场操作员',
  engineer: '技术工程师'
};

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
  const { t } = useTranslation();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [activePanel, setActivePanel] = useState<CanvasPanelKey>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('monitor');
  const [activeConfigSub, setActiveConfigSub] = useState<ConfigSubKey>('param');
  const [activeMonitorSub, setActiveMonitorSub] = useState<MonitorSubKey>('video');
  const userMenuRef = useRef<HTMLDivElement>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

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

  const resetThemeOnLogout = () => {
    setTheme('light');
    document.documentElement.classList.remove('dark');
    try { localStorage.setItem('ipris-theme', 'light'); } catch { /* noop */ }
  };
  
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

  const [robotConnected, setRobotConnected] = useState<boolean | null>(null);
  const [robotStatusMessage, setRobotStatusMessage] = useState<string>('正在检测机械臂连接...');

  const checkRobotConnection = async () => {
    try {
      const res = await fetch('/api/robot/status');
      const data = await res.json();
      setRobotConnected(Boolean(data.connected));
      setRobotStatusMessage(data.message || (data.connected ? '机械臂已连接' : '机械臂未连接'));
    } catch {
      setRobotConnected(false);
      setRobotStatusMessage('无法请求 /api/robot/status，请检查后端服务是否运行');
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!showUserMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUserMenu(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showUserMenu]);

  // Close mobile sidebar when switching tabs
  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [activeTab]);

  useEffect(() => {
    if (!user) return;

    const fetchMetrics = async () => {
      try {
        const response = await fetch('/api/system/metrics');
        if (response.ok) {
          const data = await response.json();
          setSystemStatus(prev => ({
            ...prev,
            cpu: data.cpu,
            memory: data.memory,
            gpu: data.gpu,
            temp: data.temp
          }));
        }
      } catch (error) {
        console.error('Failed to fetch system metrics:', error);
      }
    };

    fetchMetrics();
    const interval = setInterval(fetchMetrics, 3000);
    return () => clearInterval(interval);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    checkRobotConnection();
    const interval = setInterval(checkRobotConnection, 5000);
    return () => clearInterval(interval);
  }, [user]);

  const handleCreateTask = (newTask: Task) => {
    setCurrentTask(newTask);
    setTaskHistory(prev => [newTask, ...prev]);
  };

  const handleStartTask = (task: Task) => {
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
            robotConnected={robotConnected}
          />
        );
      case 'teach':
        return <TeachView userRole={user.role} systemMode={systemMode} robotConnected={robotConnected} />;
      case 'config':
        return <ConfigView userRole={user.role} userName={user.username} systemMode={systemMode} activeConfigSub={activeConfigSub} onConfigSubChange={setActiveConfigSub} />;
      case 'task':
        return (
          <TaskView
            currentTask={currentTask}
            history={taskHistory}
            userRole={user.role}
            systemMode={systemMode}
            username={user.username}
            onStartTask={handleStartTask}
          />
        );
      case 'log':
        return <LogView userRole={user.role} systemMode={systemMode} />;
    }
  };

  const allowedTabs = {
    admin: ['monitor', 'teach', 'config', 'task', 'log'],
    operator: ['monitor', 'task'],
    engineer: ['monitor', 'teach', 'config', 'log']
  };

  const currentAllowedTabs = allowedTabs[user.role] || [];
  if (!currentAllowedTabs.includes(activeTab)) {
    setActiveTab(currentAllowedTabs[0] as TabKey);
  }

  const userInitial = user.displayName ? user.displayName.substring(0, 1) : user.username.substring(0, 1).toUpperCase();
  const hasUnreadNotice = lastReadNotice !== NOTICE_VERSION;

  const handleNoticeConfirm = () => {
    setLastReadNotice(NOTICE_VERSION);
  };

  return (
    <div className="flex h-screen bg-white dark:bg-slate-950 overflow-hidden">
      <NoticeModal
        isOpen={showNotice}
        onClose={() => setShowNotice(false)}
        onConfirm={handleNoticeConfirm}
        noticeVersion={NOTICE_VERSION}
      />
      
      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}
      
      {/* Sidebar - hidden on mobile, shown with slide animation */}
      <div className={`
        fixed lg:relative lg:block z-50
        transition-transform duration-300 ease-in-out
        ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
        w-72 lg:w-72 xl:w-80
        h-full shrink-0
      `}>
        <Sidebar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          activeConfigSub={activeConfigSub}
          onConfigSubChange={setActiveConfigSub}
          activeMonitorSub={activeMonitorSub}
          onMonitorSubChange={setActiveMonitorSub}
          userRole={user.role}
          onShowNotice={() => setShowNotice(true)}
          hasUnreadNotice={hasUnreadNotice}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />
      </div>
      
      <main className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar - Responsive */}
        <header className="h-14 md:h-16 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-center justify-between px-3 sm:px-4 md:px-6 lg:px-8 sticky top-0 z-30">
          <div className="flex items-center gap-2 md:gap-4 lg:gap-6 min-w-0 flex-1">
            {/* Mobile Menu Button */}
            <button
              onClick={() => setMobileSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Toggle menu"
            >
              <Menu size={20} className="text-slate-600 dark:text-slate-300" />
            </button>
            
            <h2 className="text-sm sm:text-base lg:text-lg font-bold text-slate-800 dark:text-slate-100 tracking-tight truncate">
              {t(`header.tabLabelMap.${activeTab}`)}
            </h2>
            
            {/* Robot Status - Hidden on very small screens */}
            <div className="hidden sm:flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1 rounded-full border flex-shrink-0"
              title={robotStatusMessage}
              style={{
                borderColor: robotConnected === null ? 'var(--border)' : 
                           robotConnected ? 'var(--success-border)' : 'var(--danger-border)',
                background: robotConnected === null ? 'var(--bg-subtle)' :
                           robotConnected ? 'var(--success-bg)' : 'var(--danger-bg)'
              }}
            >
              <div className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                robotConnected === null ? 'bg-slate-400' :
                robotConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'
              }`} />
              <span className={`text-[8px] sm:text-[10px] font-semibold uppercase tracking-wider hidden sm:inline ${
                robotConnected === null ? 'text-slate-500 dark:text-slate-300' :
                robotConnected ? 'text-green-700 dark:text-emerald-300' : 'text-red-700 dark:text-rose-300'
              }`}>
                {robotConnected === null ? t('header.robotStatus.detecting') : 
                 robotConnected ? t('header.robotStatus.online') : t('header.robotStatus.offline')}
              </span>
            </div>

            {/* System Mode - Responsive */}
            <div className="hidden md:flex items-center gap-1 mr-2 md:mr-4 md:pr-4 border-r border-slate-200 dark:border-slate-800 flex-shrink-0">
              <span className="hidden xl:inline text-[8px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                {t('header.robotStatus.mode')}
              </span>
              <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg">
                <button
                  onClick={() => user?.role === 'admin' && setSystemMode('PRODUCTION')}
                  className={`px-2 sm:px-3 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-xs font-black transition-all whitespace-nowrap ${
                    systemMode === 'PRODUCTION'
                      ? 'bg-emerald-500 text-white shadow'
                      : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-200'
                  } ${user?.role !== 'admin' ? 'cursor-not-allowed opacity-50' : ''}`}
                >
                  {t('header.robotStatus.production')}
                </button>
                <button
                  onClick={() => user?.role === 'admin' && setSystemMode('MAINTENANCE')}
                  className={`px-2 sm:px-3 py-0.5 sm:py-1 rounded-md text-[10px] sm:text-xs font-black transition-all whitespace-nowrap ${
                    systemMode === 'MAINTENANCE'
                      ? 'bg-amber-500 text-white shadow'
                      : 'text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-200'
                  } ${user?.role !== 'admin' ? 'cursor-not-allowed opacity-50' : ''}`}
                >
                  {t('header.robotStatus.maintenance')}
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-4 md:gap-6 flex-shrink-0">
            {/* System Metrics - Responsive */}
            <div className="hidden md:flex items-center gap-1 sm:gap-2 lg:gap-3 mr-2 sm:mr-4 pr-2 sm:pr-4 border-r border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-lg border" style={{ background: 'var(--metric-cpu-bg)', borderColor: 'var(--metric-cpu)' }}>
                <Activity size={10} sm:size={12} style={{ color: 'var(--metric-cpu)' }} />
                <span className="hidden 2xl:inline text-[6px] sm:text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-cpu)' }}>CPU</span>
                <span className="text-[8px] sm:text-[10px] font-black leading-none" style={{ color: 'var(--metric-cpu)' }}>{systemStatus.cpu}%</span>
              </div>
              <div className="hidden lg:flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-lg border" style={{ background: 'var(--metric-memory-bg)', borderColor: 'var(--metric-memory)' }}>
                <Cpu size={10} sm:size={12} style={{ color: 'var(--metric-memory)' }} />
                <span className="hidden xl:inline text-[6px] sm:text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-memory)' }}>{t('header.robotStatus.memory')}</span>
                <span className="text-[8px] sm:text-[10px] font-black leading-none" style={{ color: 'var(--metric-memory)' }}>{systemStatus.memory}%</span>
              </div>
              <div className="hidden xl:flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-lg border" style={{ background: 'var(--metric-gpu-bg)', borderColor: 'var(--metric-gpu)' }}>
                <Box size={10} sm:size={12} style={{ color: 'var(--metric-gpu)' }} />
                <span className="hidden 2xl:inline text-[6px] sm:text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-gpu)' }}>GPU</span>
                <span className="text-[8px] sm:text-[10px] font-black leading-none" style={{ color: 'var(--metric-gpu)' }}>{systemStatus.gpu}%</span>
              </div>
              <div className="hidden 2xl:flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2.5 py-1 rounded-lg border" style={{ background: 'var(--metric-temp-bg)', borderColor: 'var(--metric-temp)' }}>
                <Thermometer size={10} sm:size={12} style={{ color: 'var(--metric-temp)' }} />
                <span className="hidden 2xl:inline text-[6px] sm:text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-temp)' }}>{t('header.robotStatus.temperature')}</span>
                <span className="text-[8px] sm:text-[10px] font-black leading-none" style={{ color: 'var(--metric-temp)' }}>{systemStatus.temp}°C</span>
              </div>
            </div>

            {/* Language Switcher */}
            <div className="hidden sm:block">
              <LanguageSwitcher />
            </div>

            {/* User Menu */}
            <div className="relative" ref={userMenuRef}>
              <button
                onClick={() => setShowUserMenu(!showUserMenu)}
                className={`flex items-center gap-1 sm:gap-2 p-1 pl-2 sm:pl-3 pr-2 sm:pr-3 rounded-full transition-all duration-300 border ${
                  showUserMenu
                    ? 'bg-white dark:bg-slate-900 shadow-md shadow-slate-200/60 dark:shadow-slate-950/60 border-slate-200 dark:border-slate-700'
                    : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-700/80'
                }`}
              >
                <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-full flex items-center justify-center text-white text-[10px] sm:text-xs font-bold flex-shrink-0"
                  style={{ background: user.role === 'admin' ? 'var(--role-admin)' : user.role === 'operator' ? 'var(--role-operator)' : 'var(--role-engineer)' }}
                >
                  {userInitial}
                </div>
                <div className="hidden sm:flex flex-col items-start leading-none">
                  <span className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-100 truncate max-w-[80px] md:max-w-[120px]">{user.displayName}</span>
                  <span className="hidden md:inline text-[8px] sm:text-[9px] font-black text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-0.5">
                    {roleLabelMap[user.role] || user.role}
                  </span>
                </div>
                <ChevronDown size={12} sm:size={14} className={`text-slate-400 transition-transform duration-300 flex-shrink-0 ${showUserMenu ? 'rotate-180' : ''}`} />
              </button>

              {/* Dropdown Menu - Responsive */}
              <AnimatePresence>
                {showUserMenu && (
                  <motion.div
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-32px)] sm:w-72 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl shadow-slate-300/40 dark:shadow-slate-900/60 border border-slate-200/80 dark:border-slate-700/80 overflow-hidden z-50 ring-1 ring-black/[0.02] dark:ring-white/[0.02] max-h-[calc(100vh-80px)] overflow-y-auto"
                  >
                    {/* Dropdown content remains same */}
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
                          <p className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest truncate">
                            {roleLabelMap[user.role] || user.role} · {user.username}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="px-1.5 py-1.5">
                      <button
                        onClick={() => { setShowUserMenu(false); setActivePanel('messages'); }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                      >
                        <Bell size={16} />
                        <span className="font-medium">{t('userMenu.messageCenter')}</span>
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
                        <span className="font-medium">{t('userMenu.changePassword')}</span>
                      </button>
                      <button
                        onClick={() => { setShowUserMenu(false); setActivePanel('logout'); }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-rose-500 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:text-rose-600 dark:hover:text-rose-300 transition-colors"
                      >
                        <LogOut size={16} />
                        <span className="font-medium">{t('userMenu.logout')}</span>
                      </button>
                    </div>

                    <div className="h-px bg-slate-200/80 dark:bg-slate-700/80 mx-2" />

                    <div className="px-1.5 py-1.5">
                      <p className="px-3 pt-2 pb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                        {t('userMenu.quickActions')}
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
                        <span className="font-medium">{t('userMenu.clearUnread')}</span>
                      </button>
                      <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300">
                        {theme === 'light' ? <Sun size={16} /> : <Moon size={16} />}
                        <span className="font-medium">{t('userMenu.theme')}</span>
                        <button
                          type="button"
                          onClick={() => setTheme(t => t === 'light' ? 'dark' : 'light')}
                          aria-label={theme === 'light' ? '切换到暗色' : '切换到亮色'}
                          aria-pressed={theme === 'dark'}
                          className={`ml-auto relative w-9 h-5 rounded-full transition-colors duration-200 ${
                            theme === 'dark' ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        >
                          <span
                            className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white shadow-sm
                                        ring-1 ring-black/5 transition-[left] duration-200 ease-out
                                        ${theme === 'dark' ? 'left-[18px]' : 'left-0.5'}`}
                          />
                        </button>
                      </div>
                    </div>

                    <div className="h-px bg-slate-200/80 dark:bg-slate-700/80 mx-2" />

                    <div className="px-1.5 py-1.5">
                      <p className="px-3 pt-2 pb-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
                        {t('userMenu.support')}
                      </p>
                      <button
                        onClick={() => { setShowUserMenu(false); setActivePanel('about'); }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                      >
                        <Info size={16} />
                        <span className="font-medium">{t('userMenu.about')}</span>
                      </button>
                    </div>

                    <div className="px-4 py-3 border-t border-slate-200/60 dark:border-slate-700/60 bg-slate-50/40 dark:bg-slate-800/40">
                      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px]">
                        <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                          <Package size={11} />
                          <span>{t('userMenu.appVersion')}</span>
                        </div>
                        <span className="text-slate-700 dark:text-slate-200 font-semibold font-mono text-right">{APP_VERSION}</span>

                        <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                          <Wifi size={11} />
                          <span>{t('userMenu.realtimeConnection')}</span>
                        </div>
                        <span className="flex items-center gap-1.5 justify-end">
                          <span className={`w-1.5 h-1.5 rounded-full ${mc.drawerProps.wsConnected ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                          <span className="text-slate-700 dark:text-slate-200 font-semibold">
                            {mc.drawerProps.wsConnected ? t('userMenu.connected') : t('userMenu.disconnected')}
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

        {/* Dynamic Content Area - Responsive padding */}
        <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-slate-950">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col min-h-0 p-3 sm:p-4 md:p-6 lg:p-8 w-full overflow-y-auto"
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Central Canvas */}
      <CentralCanvas activePanel={activePanel} onClose={() => setActivePanel(null)}>
        {activePanel === 'messages' && (
          <MessagePanel
            drawerProps={mc.drawerProps}
            onGoToLog={() => {
              setActivePanel(null);
              setActiveTab('log');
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
              try {
                await fetch('/api/user/logout', { method: 'POST', credentials: 'include' });
              } catch (e) {
                console.warn(' [Logout] 后端 session 销毁失败(继续本地退出):', e);
              }
              resetThemeOnLogout();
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

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [showNotice, setShowNotice] = useState(false);
  const [lastReadNotice, setLastReadNotice] = useState<string | null>(() => {
    try { return localStorage.getItem('lastReadNoticeVersion'); } catch { return null; }
  });

  const handleLogin = (userData: any) => {
    setUser(userData);
    let dismissed = false;
    try { dismissed = sessionStorage.getItem('dismissNoticeThisSession') === '1'; } catch { /* noop */ }
    const isUpToDate = lastReadNotice === NOTICE_VERSION;
    if (!dismissed || !isUpToDate) {
      setShowNotice(true);
    }
  };

  if (!user) {
    return <LoginView onLogin={handleLogin} />;
  }

  return (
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
  );
};

export default App;