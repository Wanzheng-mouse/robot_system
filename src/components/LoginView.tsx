
import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Hexagon,
  Lock,
  User as UserIcon,
  ArrowRight,
  Database,
  AlertCircle,
  ShieldCheck,
  UserCircle,
  Code2,
  Eye,
  EyeOff
} from 'lucide-react';

interface LoginViewProps {
  onLogin: (user: any) => void;
  appVersion: string;
  sessionNotice?: string | null;
}

type RoleType = 'admin' | 'operator' | 'engineer';

const API_BASE = '/api';

const roleConfigs = {
  admin: {
    label: '系统管理员',
    subLabel: '系统治理与权限审计',
    icon: ShieldCheck,
    color: 'indigo',
    placeholder: '请输入账号',
    theme: 'bg-indigo-600 shadow-indigo-600/20'
  },
  operator: {
    label: '现场操作员',
    subLabel: '生产执行与实时监控',
    icon: UserCircle,
    color: 'emerald',
    placeholder: '请输入账号',
    theme: 'bg-emerald-600 shadow-emerald-600/20'
  },
  engineer: {
    label: '技术工程师',
    subLabel: '算法调试与技术维护',
    icon: Code2,
    color: 'amber',
    placeholder: '请输入账号',
    theme: 'bg-amber-600 shadow-amber-600/20'
  }
};

const LoginView: React.FC<LoginViewProps> = ({ onLogin, appVersion, sessionNotice }) => {
  const [selectedRole, setSelectedRole] = useState<RoleType>('admin');
  const [loading, setLoading] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbStatus, setDbStatus] = useState<'online' | 'offline' | 'checking'>('checking');
  const [focusedField, setFocusedField] = useState<string | null>(null);
  
  const checkInterval = useRef<number | undefined>(undefined);

  useEffect(() => {
    const checkStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/health`, { 
          mode: 'cors',
          signal: AbortSignal.timeout(2000) 
        });
        if (res.ok) setDbStatus('online');
        else setDbStatus('offline');
      } catch {
        setDbStatus('offline');
      }
    };

    checkStatus();
    checkInterval.current = window.setInterval(checkStatus, 5000);
    return () => clearInterval(checkInterval.current);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dbStatus !== 'online') {
      setError('无法连接到数据库服务，请确保已启动 server.js');
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',  // v2.1.0:发送 session cookie
        body: JSON.stringify({ username, password, role: selectedRole }),
      });

      const data = await response.json();

      if (data.success) {
        onLogin(data.user);
      } else {
        setError(data.message || '登录验证失败');
      }
    } catch (err) {
      setError('网络连接异常，无法访问后端接口');
    } finally {
      setLoading(false);
    }
  };

  const currentConfig = roleConfigs[selectedRole];

  const colorMap: Record<string, { bg: string; border: string; text: string; icon: string; ring: string; gradient: string; shadow: string; light: string }> = {
    indigo: {
      bg: 'bg-indigo-600',
      border: 'border-indigo-500',
      text: 'text-indigo-700',
      icon: 'text-indigo-600',
      ring: 'ring-indigo-500/10',
      gradient: 'from-indigo-600 to-indigo-700',
      shadow: 'shadow-indigo-600/25',
      light: 'bg-indigo-50'
    },
    emerald: {
      bg: 'bg-emerald-600',
      border: 'border-emerald-500',
      text: 'text-emerald-700',
      icon: 'text-emerald-600',
      ring: 'ring-emerald-500/10',
      gradient: 'from-emerald-600 to-emerald-700',
      shadow: 'shadow-emerald-600/25',
      light: 'bg-emerald-50'
    },
    amber: {
      bg: 'bg-amber-600',
      border: 'border-amber-500',
      text: 'text-amber-700',
      icon: 'text-amber-600',
      ring: 'ring-amber-500/10',
      gradient: 'from-amber-600 to-amber-700',
      shadow: 'shadow-amber-600/25',
      light: 'bg-amber-50'
    }
  };

  const colors = colorMap[currentConfig.color];

  return (
    <div className="app-root fixed inset-0 overflow-y-auto">
      <div className="flex min-h-full flex-col items-center justify-center px-4 py-6">
      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-lg shrink-0 relative z-elevated"
      >
        {/* Logo 区域 */}
        <div className="flex flex-col items-center mb-5 text-center">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-3 transition-colors duration-500 border ${
              selectedRole === 'admin' ? 'border-indigo-200 bg-indigo-50' : selectedRole === 'operator' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'
            }`}
          >
            <Hexagon className={`transition-colors duration-500 ${
              selectedRole === 'admin' ? 'text-indigo-600' : selectedRole === 'operator' ? 'text-emerald-600' : 'text-amber-600'
            }`} size={32} strokeWidth={1.5} />
          </div>
          <h1 className="text-4xl font-bold text-slate-800 tracking-tight">IPRIS</h1>
          <p className="text-sm font-medium text-slate-500 mt-2">机械臂无序抓取系统</p>
        </div>

        {/* 主卡片 */}
        <div className="ds-card rounded-[28px] p-4 sm:p-6 relative">
          {/* 顶部装饰线 */}
          <div className={`absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent ${
            selectedRole === 'admin' ? 'via-indigo-400' : selectedRole === 'operator' ? 'via-emerald-400' : 'via-amber-400'
          } to-transparent`} />

          {/* 四角装饰 */}
          <div className={`absolute top-6 left-6 w-2 h-2 rounded-sm border transition-colors duration-500 ${
            selectedRole === 'admin' ? 'border-indigo-300 bg-indigo-200' : selectedRole === 'operator' ? 'border-emerald-300 bg-emerald-200' : 'border-amber-300 bg-amber-200'
          }`} />
          <div className={`absolute top-6 right-6 w-2 h-2 rounded-sm border transition-colors duration-500 ${
            selectedRole === 'admin' ? 'border-indigo-300 bg-indigo-200' : selectedRole === 'operator' ? 'border-emerald-300 bg-emerald-200' : 'border-amber-300 bg-amber-200'
          }`} />

          {/* 角色选择 */}
          <div className="grid grid-cols-3 gap-5 mb-8">
            {(Object.keys(roleConfigs) as RoleType[]).map((role) => {
              const config = roleConfigs[role];
              const isActive = selectedRole === role;
              const Icon = config.icon;
              const roleColors = colorMap[config.color];
              return (
                <motion.button
                  key={role}
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => { setSelectedRole(role); setError(null); }}
                  className={`flex flex-col items-center gap-2 p-4 rounded-2xl border-2 transition-all duration-300 ${
                    isActive
                      ? `${roleColors.light} ${roleColors.border} ${roleColors.text} shadow-sm`
                      : 'bg-slate-50/80 border-slate-200 text-slate-400 hover:border-slate-300 hover:bg-white'
                  }`}
                >
                  <motion.div
                    animate={isActive ? { scale: [1, 1.15, 1] } : {}}
                    transition={{ duration: 0.4 }}
                  >
                    <Icon size={24} className={isActive ? roleColors.icon : 'text-slate-400'} />
                  </motion.div>
                  <div className="text-center">
                    <p className="text-xs font-semibold tracking-tight leading-none whitespace-nowrap">{config.label}</p>
                    <p className="text-[10px] mt-0.5 font-medium text-slate-400 uppercase tracking-wider">{role}</p>
                  </div>
                </motion.button>
              );
            })}
          </div>

          <AnimatePresence mode="wait">
            {(error || sessionNotice) && (
              <motion.div
                key={error ? 'err' : 'notice'}
                initial={{ opacity: 0, height: 0, y: -10 }}
                animate={{ opacity: 1, height: 'auto', y: 0 }}
                exit={{ opacity: 0, height: 0, y: -10 }}
                role="alert"
                className={`${error ? 'ds-badge-danger' : 'border-amber-300 bg-amber-50 text-amber-800'} border p-3 rounded-xl flex items-center gap-3 mb-4 overflow-hidden`}
              >
                <AlertCircle size={18} className="shrink-0" />
                <span className="text-xs font-bold">{error || sessionNotice}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 表单 */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2.5">
              <label htmlFor="login-username" className="text-sm font-semibold text-slate-600">{currentConfig.label}账号</label>
              <div className="relative group">
                <UserIcon className={`absolute left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${focusedField === 'username' ? colors.icon : 'text-slate-300'}`} size={18} />
                <input
                  required
                  id="login-username"
                  autoComplete="username"
                  type="text"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  onFocus={() => setFocusedField('username')}
                  onBlur={() => setFocusedField(null)}
                  className="ds-input auth-input pl-12 pr-5 py-3 text-base"
                  placeholder={currentConfig.placeholder}
                />
              </div>
            </div>
            <div className="space-y-2.5">
              <label htmlFor="login-password" className="text-sm font-semibold text-slate-600">密码</label>
              <div className="relative group">
                <Lock className={`absolute left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${focusedField === 'password' ? colors.icon : 'text-slate-300'}`} size={18} />
                <input
                  required
                  id="login-password"
                  autoComplete="current-password"
                  type={showPassword ? 'text' : 'password'}
                  onChange={e => setPassword(e.target.value)}
                  onFocus={() => setFocusedField('password')}
                  onBlur={() => setFocusedField(null)}
                  className="ds-input auth-input pl-12 pr-14 py-3 text-base"
                  placeholder="请输入密码"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className={`absolute right-4 top-1/2 -translate-y-1/2 p-1.5 rounded-xl transition-all duration-200 ${
                    showPassword
                      ? 'bg-slate-100 text-slate-600'
                      : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={showPassword ? 'visible' : 'hidden'}
                      initial={{ opacity: 0, scale: 0.8, rotate: -90 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={{ opacity: 0, scale: 0.8, rotate: 90 }}
                      transition={{ duration: 0.15 }}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </motion.div>
                  </AnimatePresence>
                </button>
              </div>
            </div>

            <motion.button
              type="submit"
              disabled={loading || dbStatus !== 'online'}
              whileHover={{ scale: loading || dbStatus !== 'online' ? 1 : 1.01, y: loading || dbStatus !== 'online' ? 0 : -2 }}
              whileTap={{ scale: loading || dbStatus !== 'online' ? 1 : 0.98 }}
              aria-busy={loading}
              className={`w-full min-h-12 px-3 rounded-xl font-bold flex items-center justify-center gap-3 transition-colors ${
                loading || dbStatus !== 'online'
                  ? 'bg-slate-200 text-slate-600 cursor-not-allowed'
                  : `text-white bg-gradient-to-r ${colors.gradient} ${colors.shadow}`
              }`}
            >
              {loading ? (
                <><span aria-hidden="true" className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />正在验证…</>
              ) : (
                <>
                  <span className="tracking-wide text-sm font-semibold">以 {currentConfig.label} 身份授权</span>
                  <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </motion.button>
          </form>

          {/* 底部状态栏 */}
          <div role="status" className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span aria-hidden="true"
                className={`w-2 h-2 rounded-full ${dbStatus === 'online' ? 'bg-emerald-400' : dbStatus === 'checking' ? 'bg-amber-400' : 'bg-slate-300'}`}
              />
              <span className="text-xs font-medium text-slate-400 uppercase tracking-tight flex items-center gap-1.5">
                <Database size={10} /> {dbStatus === 'online' ? '后端数据库已连接' : dbStatus === 'checking' ? '正在检查数据库连接…' : '后端数据库离线，暂时无法登录'}
              </span>
            </div>
            <span className="text-xs font-medium text-slate-300 uppercase tracking-tight">v{appVersion}</span>
          </div>
        </div>
      </motion.div>
      </div>
    </div>
  );
};

export default LoginView;
