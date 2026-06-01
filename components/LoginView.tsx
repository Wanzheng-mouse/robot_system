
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

const LoginView: React.FC<LoginViewProps> = ({ onLogin }) => {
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
    <div className="fixed inset-0 bg-gradient-to-br from-slate-50 via-white to-slate-100 flex items-center justify-center overflow-hidden">
      {/* 背景装饰层 */}
      <div className="absolute inset-0 pointer-events-none">
        {/* 六边形网格背景 - 科技感元素 */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.015]" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="hexgrid" width="50" height="43.4" patternUnits="userSpaceOnUse" patternContentUnits="userSpaceOnUse">
              <polygon points="25,0 50,14.4 50,43.4 25,57.8 0,43.4 0,14.4" fill="none" stroke="#6366f1" strokeWidth="1"/>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#hexgrid)" />
        </svg>

        {/* 左上角电路板装饰 - 从角落以45度角发出 */}
        <svg className="absolute left-0 top-0 w-80 h-80 opacity-[0.12]" viewBox="0 0 320 320">
          <path d="M 0 0 L 45 45 L 100 45 L 130 85 L 200 85 L 230 125 L 300 125 L 320 165"
                fill="none" stroke="#6366f1" strokeWidth="2"/>
          <path d="M 45 45 L 45 100 L 105 100 L 105 80"
                fill="none" stroke="#6366f1" strokeWidth="1.5"/>
          <path d="M 130 85 L 130 145 L 190 145 L 190 105"
                fill="none" stroke="#6366f1" strokeWidth="1.5"/>
          <circle cx="0" cy="0" r="5" fill="#6366f1"/>
          <circle cx="45" cy="45" r="6" fill="#6366f1"/>
          <circle cx="200" cy="85" r="6" fill="#6366f1"/>
          <circle cx="300" cy="125" r="7" fill="#6366f1"/>
          <circle cx="105" cy="100" r="4" fill="#6366f1"/>
          <circle cx="190" cy="145" r="4" fill="#6366f1"/>
          <circle cx="100" cy="45" r="3" fill="#6366f1"/>
          <circle cx="230" cy="125" r="3" fill="#6366f1"/>
        </svg>

        {/* 右下角电路板装饰 - 从角落以45度角发出 */}
        <svg className="absolute right-0 bottom-0 w-80 h-80 opacity-[0.12]" viewBox="0 0 320 320">
          <path d="M 320 320 L 275 275 L 220 275 L 190 235 L 120 235 L 90 195 L 20 195"
                fill="none" stroke="#10b981" strokeWidth="2"/>
          <path d="M 275 275 L 275 220 L 215 220 L 215 240"
                fill="none" stroke="#10b981" strokeWidth="1.5"/>
          <path d="M 190 235 L 190 175 L 130 175 L 130 215"
                fill="none" stroke="#10b981" strokeWidth="1.5"/>
          <circle cx="320" cy="320" r="5" fill="#10b981"/>
          <circle cx="275" cy="275" r="6" fill="#10b981"/>
          <circle cx="120" cy="235" r="6" fill="#10b981"/>
          <circle cx="20" cy="195" r="7" fill="#10b981"/>
          <circle cx="215" cy="220" r="4" fill="#10b981"/>
          <circle cx="130" cy="175" r="4" fill="#10b981"/>
          <circle cx="220" cy="275" r="3" fill="#10b981"/>
          <circle cx="90" cy="195" r="3" fill="#10b981"/>
        </svg>

        {/* 柔和光晕效果 */}
        <motion.div
          animate={{ opacity: [0.12, 0.2, 0.12], scale: [1, 1.05, 1] }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          className={`absolute -top-32 -left-32 w-[500px] h-[500px] rounded-full blur-[120px] transition-colors duration-1000 ${
            selectedRole === 'admin' ? 'bg-indigo-100' : selectedRole === 'operator' ? 'bg-emerald-100' : 'bg-amber-100'
          }`}
        />

        <motion.div
          animate={{ opacity: [0.08, 0.15, 0.08], scale: [1.05, 1, 1.05] }}
          transition={{ duration: 10, repeat: Infinity, ease: "easeInOut", delay: 4 }}
          className={`absolute -bottom-32 -right-32 w-[450px] h-[450px] rounded-full blur-[120px] transition-colors duration-1000 ${
            selectedRole === 'admin' ? 'bg-violet-100' : selectedRole === 'operator' ? 'bg-teal-100' : 'bg-orange-100'
          }`}
        />

        {/* 顶部细线 */}
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-slate-300 to-transparent" />

        {/* 背景装饰 - 简约机器人轮廓 */}
        <div className="absolute left-0 bottom-0 w-96 h-96 opacity-[0.18] pointer-events-none">
          <motion.svg
            width="320"
            height="320"
            viewBox="0 0 400 400"
            className="absolute left-0 bottom-0"
            animate={{ y: [0, -6, 0] }}
            transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          >
            <motion.rect
              x="130" y="60" width="140" height="100" rx="20"
              fill="none" stroke="#475569" strokeWidth="4"
              animate={{ stroke: [undefined, selectedRole === 'admin' ? '#6366f1' : selectedRole === 'operator' ? '#10b981' : '#f59e0b', '#475569'] }}
              transition={{ duration: 3, repeat: Infinity }}
            />
            <motion.circle cx="170" cy="105" r="12" fill="#64748b" animate={{ opacity: [0.5, 1, 0.5] }} transition={{ duration: 2, repeat: Infinity }} />
            <motion.circle cx="230" cy="105" r="12" fill="#64748b" animate={{ opacity: [0.5, 1, 0.5] }} transition={{ duration: 2, repeat: Infinity, delay: 0.4 }} />
            <motion.line x1="200" y1="60" x2="200" y2="30" stroke="#64748b" strokeWidth="4" />
            <motion.circle cx="200" cy="22" r="10" fill="none" stroke="#64748b" strokeWidth="3" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 1.5, repeat: Infinity }} />
            <motion.line x1="170" y1="160" x2="170" y2="185" stroke="#64748b" strokeWidth="4" />
            <motion.line x1="230" y1="160" x2="230" y2="185" stroke="#64748b" strokeWidth="4" />
            <motion.rect x="100" y="185" width="200" height="140" rx="25" fill="none" stroke="#64748b" strokeWidth="4" />
            <motion.rect x="130" y="210" width="140" height="70" rx="12" fill="none" stroke="#64748b" strokeWidth="3" animate={{ stroke: [undefined, selectedRole === 'admin' ? '#6366f1' : selectedRole === 'operator' ? '#10b981' : '#f59e0b', '#64748b'] }} transition={{ duration: 2.5, repeat: Infinity }} />
            <motion.path d="M 155 245 Q 175 230 200 245 Q 225 260 245 245" fill="none" stroke="#64748b" strokeWidth="3" animate={{ opacity: [0.4, 0.9, 0.4] }} transition={{ duration: 1.8, repeat: Infinity }} />
            <motion.rect x="35" y="200" width="45" height="100" rx="15" fill="none" stroke="#64748b" strokeWidth="4" />
            <motion.rect x="320" y="200" width="45" height="100" rx="15" fill="none" stroke="#64748b" strokeWidth="4" />
            <motion.rect x="135" y="325" width="45" height="55" rx="12" fill="none" stroke="#64748b" strokeWidth="4" />
            <motion.rect x="220" y="325" width="45" height="55" rx="12" fill="none" stroke="#64748b" strokeWidth="4" />
            <line x1="80" y1="380" x2="320" y2="380" stroke="#64748b" strokeWidth="3" opacity="0.6" />
          </motion.svg>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-lg p-10 relative z-elevated"
      >
        {/* Logo 区域 */}
        <div className="flex flex-col items-center mb-10 text-center">
          <motion.div
            animate={{
              rotate: 360,
            }}
            transition={{
              rotate: { duration: 12, repeat: Infinity, ease: "linear" }
            }}
            className={`w-20 h-20 rounded-2xl flex items-center justify-center mb-6 transition-colors duration-500 border ${
              selectedRole === 'admin' ? 'border-indigo-200 bg-indigo-50' : selectedRole === 'operator' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'
            }`}
          >
            <Hexagon className={`transition-colors duration-500 ${
              selectedRole === 'admin' ? 'text-indigo-600' : selectedRole === 'operator' ? 'text-emerald-600' : 'text-amber-600'
            }`} size={44} strokeWidth={1.5} />
          </motion.div>
          <h1 className="text-5xl font-black text-slate-800 tracking-tight italic">IPRIS</h1>
          <p className="text-xs font-medium text-slate-400 uppercase tracking-[0.3em] mt-4">机械臂无序抓取系统</p>
        </div>

        {/* 主卡片 */}
        <div className="bg-white/80 backdrop-blur-xl rounded-3xl p-8 shadow-[0_8px_40px_rgba(0,0,0,0,08)] border border-slate-200/60 relative overflow-hidden transition-colors duration-500">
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
                    <p className="text-[9px] mt-0.5 font-medium text-slate-400 uppercase tracking-wider">{role}</p>
                  </div>
                </motion.button>
              );
            })}
          </div>

          <AnimatePresence mode="wait">
            {error && (
              <motion.div initial={{ opacity: 0, height: 0, y: -10 }} animate={{ opacity: 1, height: 'auto', y: 0 }} exit={{ opacity: 0, height: 0, y: -10 }} className="bg-rose-50 border border-rose-100 p-4 rounded-2xl flex items-center gap-3 text-rose-600 mb-6 overflow-hidden">
                <AlertCircle size={18} className="shrink-0" />
                <span className="text-xs font-bold">{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* 表单 */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2.5">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider ml-1">{currentConfig.label}账号</label>
              <div className="relative group">
                <UserIcon className={`absolute left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${focusedField === 'username' ? colors.icon : 'text-slate-300'}`} size={18} />
                <input
                  required
                  type="text"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  onFocus={() => setFocusedField('username')}
                  onBlur={() => setFocusedField(null)}
                  className={`w-full bg-white border-2 rounded-2xl pl-12 pr-5 py-3.5 text-sm text-slate-700 outline-none transition-all duration-200 placeholder:text-slate-300 placeholder:font-medium ${
                    focusedField === 'username'
                      ? `${colors.border} ${colors.ring} ring-4 shadow-sm`
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  placeholder={currentConfig.placeholder}
                />
                {focusedField === 'username' && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className={`absolute bottom-0 left-6 right-6 h-0.5 bg-gradient-to-r from-transparent ${colors.border.replace('border', 'bg')}-400 to-transparent rounded-full`}
                  />
                )}
              </div>
            </div>
            <div className="space-y-2.5">
              <label className="text-xs font-semibold text-slate-500 uppercase tracking-wider ml-1">授权凭证密钥</label>
              <div className="relative group">
                <Lock className={`absolute left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${focusedField === 'password' ? colors.icon : 'text-slate-300'}`} size={18} />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  onChange={e => setPassword(e.target.value)}
                  onFocus={() => setFocusedField('password')}
                  onBlur={() => setFocusedField(null)}
                  className={`w-full bg-white border-2 rounded-2xl pl-12 pr-14 py-3.5 text-sm text-slate-700 outline-none transition-all duration-200 placeholder:text-slate-300 placeholder:font-medium ${
                    focusedField === 'password'
                      ? `${colors.border} ${colors.ring} ring-4 shadow-sm`
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                  placeholder="请输入密码"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className={`absolute right-4 top-1/2 -translate-y-1/2 p-1.5 rounded-xl transition-all duration-200 ${
                    showPassword
                      ? 'bg-slate-100 text-slate-600'
                      : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
                  }`}
                  tabIndex={-1}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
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
              className={`w-full h-14 text-white rounded-2xl font-bold flex items-center justify-center gap-3 transition-all duration-300 shadow-lg group disabled:bg-slate-200 disabled:shadow-none disabled:cursor-not-allowed bg-gradient-to-r ${colors.gradient} ${colors.shadow} hover:shadow-xl`}
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <span className="tracking-wide text-sm font-semibold">以 {currentConfig.label} 身份授权</span>
                  <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </motion.button>
          </form>

          {/* 底部状态栏 */}
          <div className="mt-10 pt-8 border-t border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <motion.div
                animate={dbStatus === 'online' ? { scale: [1, 1.3, 1] } : {}}
                transition={{ duration: 1.5, repeat: Infinity }}
                className={`w-2 h-2 rounded-full ${dbStatus === 'online' ? 'bg-emerald-400' : dbStatus === 'checking' ? 'bg-amber-400' : 'bg-slate-300'}`}
              />
              <span className="text-xs font-medium text-slate-400 uppercase tracking-tight flex items-center gap-1.5">
                <Database size={10} /> {dbStatus === 'online' ? '后端数据库已连接' : '正在搜寻核心数据库...'}
              </span>
            </div>
            <span className="text-xs font-medium text-slate-300 uppercase tracking-tight">v1.2</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default LoginView;
