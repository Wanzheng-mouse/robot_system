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
  Key
} from 'lucide-react';
import { TabKey, Task, User, SystemMode, ConfigSubKey, MonitorSubKey } from './types';
import Sidebar from './components/Sidebar';
import MonitorView from './components/MonitorView';
import TeachView from './components/TeachView';
import ConfigView from './components/ConfigView';
import ChangePasswordModal from './components/ChangePasswordModal';
import TaskView from './components/TaskView';
import LogView from './components/LogView';
import LoginView from './components/LoginView';
import NoticeModal from './components/NoticeModal';
import { ToastProvider } from './components/Toast';

const tabLabelMap: Record<TabKey, string> = {
  monitor: '可视化监控',
  teach: '示教器控制',
  config: '系统配置',
  task: '任务管理',
  log: '诊断日志'
};

const roleLabelMap: Record<string, string> = {
  admin: '系统管理员',
  operator: '现场操作员',
  engineer: '技术工程师'
};

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [showNotice, setShowNotice] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('monitor');
  const [activeConfigSub, setActiveConfigSub] = useState<ConfigSubKey>('param');
  const [activeMonitorSub, setActiveMonitorSub] = useState<MonitorSubKey>('video');
  const userMenuRef = useRef<HTMLDivElement>(null);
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

  // 机械臂连接状态
  const [robotConnected, setRobotConnected] = useState<boolean | null>(null);

  // 检测机械臂连接状态
  const checkRobotConnection = async () => {
    try {
      const res = await fetch('/api/robot/status');
      const data = await res.json();
      setRobotConnected(data.connected);
    } catch {
      setRobotConnected(false);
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

  // 获取真实系统指标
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

    fetchMetrics(); // 初始获取
    const interval = setInterval(fetchMetrics, 3000);
    return () => clearInterval(interval);
  }, [user]);

  // 检测机械臂连接状态 - 每30秒检测一次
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

  // 如果未登录，只显示登录页
  if (!user) {
    return <LoginView onLogin={(userData: any) => {
      setUser(userData);
      setShowNotice(true);
    }} />;
  }

  // 权限检查：如果当前 Tab 不在用户角色允许范围内，重置到第一个允许的 Tab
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

  return (
    <ToastProvider>
    <div className="flex h-screen bg-white overflow-hidden">
      <NoticeModal isOpen={showNotice} onClose={() => setShowNotice(false)} />
      <ChangePasswordModal open={showChangePassword} onClose={() => setShowChangePassword(false)} user={user} />
      <Sidebar activeTab={activeTab} onTabChange={setActiveTab} activeConfigSub={activeConfigSub} onConfigSubChange={setActiveConfigSub} activeMonitorSub={activeMonitorSub} onMonitorSubChange={setActiveMonitorSub} userRole={user.role} />
      
      <main className="flex-1 flex flex-col min-w-0">
        {/* 顶部导航栏 */}
        <header className="h-16 border-b border-slate-100 bg-white flex items-center justify-between px-8 sticky top-0 z-10">
          <div className="flex items-center gap-6">
            <div>
              <h2 className="text-xl font-bold text-slate-800 tracking-tight">
                {tabLabelMap[activeTab]}
              </h2>
            </div>
            <div className={`flex items-center gap-2 px-3 py-1 rounded-full border ${
                robotConnected === null ? 'bg-slate-50 border-slate-100' :
                robotConnected ? 'bg-green-50 border-green-100' : 'bg-red-50 border-red-100'
              }`}>
                <div className={`w-2 h-2 rounded-full ${
                  robotConnected === null ? 'bg-slate-400' :
                  robotConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'
                }`} />
                <span className={`text-xs font-semibold uppercase tracking-wider ${
                  robotConnected === null ? 'text-slate-500' :
                  robotConnected ? 'text-green-700' : 'text-red-700'
                }`}>
                  {robotConnected === null ? '检测中...' : robotConnected ? '系统在线' : '系统离线'}
                </span>
              </div>

              {/* 系统模式切换 */}
              <div className="flex items-center gap-1.5 mr-4 pr-4 border-r border-slate-200">
                <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">模式</span>
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg">
                  <button
                    onClick={() => user?.role === 'admin' && setSystemMode('PRODUCTION')}
                    className={`px-3 py-1 rounded-md text-xs font-black transition-all ${
                      systemMode === 'PRODUCTION'
                        ? 'bg-emerald-500 text-white shadow'
                        : 'text-slate-400 hover:text-slate-600'
                    } ${user?.role !== 'admin' ? 'cursor-not-allowed opacity-50' : ''}`}
                  >
                    生产
                  </button>
                  <button
                    onClick={() => user?.role === 'admin' && setSystemMode('MAINTENANCE')}
                    className={`px-3 py-1 rounded-md text-xs font-black transition-all ${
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

          <div className="flex items-center gap-6">
            <button className="p-2 transition-colors relative" style={{ color: 'var(--text-muted)' }} onMouseEnter={e => (e.currentTarget.style.color = 'var(--primary)')} onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-muted)')}>
              <Bell size={20} />
              <span className="absolute top-2 right-2 w-2 h-2 bg-rose-500 rounded-full border-2 border-white" />
            </button>

            {/* 系统指标 - 全局显示 */}
            <div className="flex items-center gap-3 mr-4 pr-4 border-r" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border" style={{ background: 'var(--metric-cpu-bg)', borderColor: 'var(--metric-cpu)', borderWidth: 1, borderStyle: 'solid' }}>
                <Activity size={12} style={{ color: 'var(--metric-cpu)' }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-cpu)' }}>CPU</span>
                <span className="text-[10px] font-black leading-none" style={{ color: 'var(--metric-cpu)' }}>{systemStatus.cpu}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border" style={{ background: 'var(--metric-memory-bg)', borderColor: 'var(--metric-memory)', borderWidth: 1, borderStyle: 'solid' }}>
                <Cpu size={12} style={{ color: 'var(--metric-memory)' }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-memory)' }}>内存</span>
                <span className="text-[10px] font-black leading-none" style={{ color: 'var(--metric-memory)' }}>{systemStatus.memory}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border" style={{ background: 'var(--metric-gpu-bg)', borderColor: 'var(--metric-gpu)', borderWidth: 1, borderStyle: 'solid' }}>
                <Box size={12} style={{ color: 'var(--metric-gpu)' }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-gpu)' }}>GPU</span>
                <span className="text-[10px] font-black leading-none" style={{ color: 'var(--metric-gpu)' }}>{systemStatus.gpu}%</span>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border" style={{ background: 'var(--metric-temp-bg)', borderColor: 'var(--metric-temp)', borderWidth: 1, borderStyle: 'solid' }}>
                <Thermometer size={12} style={{ color: 'var(--metric-temp)' }} />
                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: 'var(--metric-temp)' }}>温度</span>
                <span className="text-[10px] font-black leading-none" style={{ color: 'var(--metric-temp)' }}>{systemStatus.temp}°C</span>
              </div>
            </div>

            <div className="relative" ref={userMenuRef}>
                <button
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  className={`flex items-center gap-2 p-1.5 pl-3 pr-3 rounded-full transition-all duration-300 border ${
                    showUserMenu
                      ? 'bg-white shadow-md shadow-slate-200/60 border-slate-200'
                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200/80'
                  }`}
                >
                  <div className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold"
                    style={{ background: user.role === 'admin' ? 'var(--role-admin)' : user.role === 'operator' ? 'var(--role-operator)' : 'var(--role-engineer)' }}
                  >
                    {userInitial}
                  </div>
                  <div className="flex flex-col items-start leading-none">
                    <span className="text-sm font-semibold text-slate-700">{user.displayName}</span>
                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest mt-0.5">{roleLabelMap[user.role] || user.role}</span>
                  </div>
                  <ChevronDown size={14} className={`text-slate-400 transition-transform duration-300 ${showUserMenu ? 'rotate-180' : ''}`} />
                </button>

                {/* 下拉菜单 */}
                <AnimatePresence>
                  {showUserMenu && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute right-0 top-full mt-1.5 w-full min-w-[160px] bg-white rounded-xl shadow-lg shadow-slate-200/50 border border-slate-100 overflow-hidden z-50"
                    >
                      <button
                        onClick={() => {
                          setShowUserMenu(false);
                          setShowChangePassword(true);
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors"
                      >
                        <Key size={15} />
                        <span>修改密码</span>
                      </button>

                      <div className="h-px bg-slate-100" />

                      <button
                        onClick={() => {
                          setShowUserMenu(false);
                          setUser(null);
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors"
                      >
                        <LogOut size={15} />
                        <span>退出登录</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
          </div>
        </header>

        {/* 动态内容区 */}
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ duration: 0.2 }}
              className="flex-1 flex flex-col min-h-0 p-8 w-full overflow-y-auto"
            >
              {renderContent()}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
    </ToastProvider>
  );
};

export default App;
