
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
      {/* 几何网格背景 */}
      <div className="absolute inset-0 pointer-events-none">
        {/* 几何线条网格 */}
        <svg className="absolute inset-0 w-full h-full opacity-[0.04]" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="grid" width="60" height="60" patternUnits="userSpaceOnUse">
              <path d="M 60 0 L 0 0 0 60" fill="none" stroke="#64748b" strokeWidth="0.5"/>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>

        {/* 动态扫描线 */}
        <div className="absolute inset-0 overflow-hidden">
          <motion.div
            animate={{ y: ['-100%', '200%'] }}
            transition={{ duration: 8, repeat: Infinity, ease: "linear" }}
            className="absolute left-0 right-0 h-[30%] bg-gradient-to-b from-transparent via-slate-300/10 to-transparent"
          />
        </div>

        {/* 角落光晕效果 */}
        <motion.div
          animate={{ opacity: [0.15, 0.25, 0.15], scale: [1, 1.1, 1] }}
          transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }}
          className={`absolute -top-40 -left-40 w-[600px] h-[600px] rounded-full blur-[120px] transition-colors duration-1000 ${
            selectedRole === 'admin' ? 'bg-indigo-200' : selectedRole === 'operator' ? 'bg-emerald-200' : 'bg-amber-200'
          }`}
        />

        <motion.div
          animate={{ opacity: [0.1, 0.2, 0.1], scale: [1.05, 1, 1.05] }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut", delay: 3 }}
          className={`absolute -bottom-40 -right-40 w-[500px] h-[500px] rounded-full blur-[120px] transition-colors duration-1000 ${
            selectedRole === 'admin' ? 'bg-violet-200' : selectedRole === 'operator' ? 'bg-teal-200' : 'bg-orange-200'
          }`}
        />

        {/* 顶部细线 */}
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-slate-300 to-transparent" />

        {/* 背景装饰 - 简约机器人轮廓 */}
        <div className="absolute left-0 bottom-0 w-[400px] h-[400px] opacity-[0.08] pointer-events-none">
          <motion.svg
            width="400"
            height="400"
            viewBox="0 0 400 400"
            className="absolute left-0 bottom-0"
            animate={{ y: [0, -8, 0] }}
            transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          >
            {/* 机器人头部 */}
            <motion.rect
              x="130" y="60" width="140" height="100" rx="20"
              fill="none" stroke="#64748b" strokeWidth="2.5"
              animate={{ stroke: [undefined, selectedRole === 'admin' ? '#6366f1' : selectedRole === 'operator' ? '#10b981' : '#f59e0b', '#64748b'] }}
              transition={{ duration: 3, repeat: Infinity }}
            />
            {/* 眼睛 */}
            <motion.circle cx="170" cy="105" r="10" fill="#64748b" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 2, repeat: Infinity }} />
            <motion.circle cx="230" cy="105" r="10" fill="#64748b" animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 2, repeat: Infinity, delay: 0.4 }} />
            {/* 天线 */}
            <motion.line x1="200" y1="60" x2="200" y2="30" stroke="#64748b" strokeWidth="2.5" />
            <motion.circle cx="200" cy="22" r="8" fill="none" stroke="#64748b" strokeWidth="2" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1.5, repeat: Infinity }} />
            {/* 颈部 */}
            <motion.line x1="170" y1="160" x2="170" y2="185" stroke="#64748b" strokeWidth="2.5" />
            <motion.line x1="230" y1="160" x2="230" y2="185" stroke="#64748b" strokeWidth="2.5" />
            {/* 身体 */}
            <motion.rect x="100" y="185" width="200" height="140" rx="25" fill="none" stroke="#64748b" strokeWidth="2.5" />
            {/* 胸口显示屏 */}
            <motion.rect x="130" y="210" width="140" height="70" rx="12" fill="none" stroke="#64748b" strokeWidth="2" animate={{ stroke: [undefined, selectedRole === 'admin' ? '#6366f1' : selectedRole === 'operator' ? '#10b981' : '#f59e0b', '#64748b'] }} transition={{ duration: 2.5, repeat: Infinity }} />
            {/* 信号波形 */}
            <motion.path d="M 155 245 Q 175 230 200 245 Q 225 260 245 245" fill="none" stroke="#64748b" strokeWidth="2" animate={{ opacity: [0.3, 0.8, 0.3] }} transition={{ duration: 1.8, repeat: Infinity }} />
            {/* 手臂 */}
            <motion.rect x="35" y="200" width="45" height="100" rx="15" fill="none" stroke="#64748b" strokeWidth="2.5" />
            <motion.rect x="320" y="200" width="45" height="100" rx="15" fill="none" stroke="#64748b" strokeWidth="2.5" />
            {/* 腿部 */}
            <motion.rect x="135" y="325" width="45" height="55" rx="12" fill="none" stroke="#64748b" strokeWidth="2.5" />
            <motion.rect x="220" y="325" width="45" height="55" rx="12" fill="none" stroke="#64748b" strokeWidth="2.5" />
            {/* 底座线条 */}
            <line x1="80" y1="380" x2="320" y2="380" stroke="#64748b" strokeWidth="2" opacity="0.5" />
          </motion.svg>
        </div>

        {/* 漂浮的数据节点 - 左上 */}
        <motion.div
          className="absolute left-24 top-32 flex items-center gap-2 opacity-[0.15]"
          animate={{ y: [0, -8, 0], opacity: [0.1, 0.2, 0.1] }}
          transition={{ duration: 5, repeat: Infinity }}
        >
          <div className="w-2 h-2 rounded-full bg-slate-400" />
          <div className="w-16 h-px bg-slate-300" />
          <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
        </motion.div>

        {/* 漂浮的数据节点 - 右上 */}
        <motion.div
          className="absolute right-32 top-48 flex items-center gap-2 opacity-[0.12]"
          animate={{ y: [0, 6, 0], opacity: [0.08, 0.15, 0.08] }}
          transition={{ duration: 7, repeat: Infinity, delay: 1 }}
        >
          <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
          <div className="w-12 h-px bg-slate-300" />
          <div className="w-2 h-2 rounded-full bg-slate-400" />
        </motion.div>

        {/* 漂浮的数据节点 - 左下 */}
        <motion.div
          className="absolute left-40 bottom-40 flex items-center gap-3 opacity-[0.1]"
          animate={{ y: [0, -5, 0], opacity: [0.08, 0.12, 0.08] }}
          transition={{ duration: 6, repeat: Infinity, delay: 2 }}
        >
          <div className="w-3 h-3 rounded-full border border-slate-400" />
          <div className="w-20 h-px bg-slate-300" />
          <div className="w-1.5 h-1.5 rounded-full bg-slate-400" />
        </motion.div>

        {/* 角落装饰 - 左上角 */}
        <div className="absolute top-8 left-8 opacity-[0.08]">
          <svg width="60" height="60" viewBox="0 0 60 60">
            <path d="M 0 30 L 30 30 L 30 0" fill="none" stroke="#64748b" strokeWidth="1" />
            <circle cx="30" cy="30" r="3" fill="#64748b" />
          </svg>
        </div>

        {/* 角落装饰 - 右下角 */}
        <div className="absolute bottom-8 right-8 opacity-[0.08]">
          <svg width="60" height="60" viewBox="0 0 60 60">
            <path d="M 60 30 L 30 30 L 30 60" fill="none" stroke="#64748b" strokeWidth="1" />
            <circle cx="30" cy="30" r="3" fill="#64748b" />
          </svg>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-lg p-10 relative z-10"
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
          <h1 className="text-6xl font-black text-slate-800 tracking-tighter italic leading-none">IPRIS</h1>
          <p className="text-xs font-bold text-slate-400 uppercase tracking-[0.4em] mt-4">机械臂无序抓取系统</p>
        </div>

        {/* 主卡片 */}
        <div className={`bg-white/70 backdrop-blur-2xl rounded-3xl p-8 shadow-[0_20px_80px_rgba(0,0,0,0.06)] border border-slate-200/60 relative overflow-hidden transition-colors duration-500`}>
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
                  className={`flex flex-col items-center gap-2 p-5 rounded-2xl border-2 transition-all duration-300 ${
                    isActive
                      ? `${roleColors.light} ${roleColors.border} ${roleColors.text} shadow-sm`
                      : 'bg-slate-50/50 border-slate-100 text-slate-400 hover:border-slate-200 hover:bg-white'
                  }`}
                >
                  <motion.div
                    animate={isActive ? { scale: [1, 1.15, 1] } : {}}
                    transition={{ duration: 0.4 }}
                  >
                    <Icon size={26} className={isActive ? roleColors.icon : ''} />
                  </motion.div>
                  <div className="text-center">
                    <p className="text-sm font-bold tracking-tight leading-none">{config.label}</p>
                    <p className="text-[7px] mt-1 font-bold uppercase tracking-tight opacity-50">{role}</p>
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
                      : 'border-slate-100 hover:border-slate-200'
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
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  onFocus={() => setFocusedField('password')}
                  onBlur={() => setFocusedField(null)}
                  className={`w-full bg-white border-2 rounded-2xl pl-12 pr-14 py-3.5 text-sm text-slate-700 outline-none transition-all duration-200 placeholder:text-slate-300 placeholder:font-medium ${
                    focusedField === 'password'
                      ? `${colors.border} ${colors.ring} ring-4 shadow-sm`
                      : 'border-slate-100 hover:border-slate-200'
                  }`}
                  placeholder="请输入密码"
                />
                {focusedField === 'password' && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className={`absolute bottom-0 left-6 right-6 h-0.5 bg-gradient-to-r from-transparent ${colors.border.replace('border', 'bg')}-400 to-transparent rounded-full`}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className={`absolute right-4 top-1/2 -translate-y-1/2 p-1.5 rounded-xl transition-all duration-200 ${
                    showPassword
                      ? `${colors.light} ${colors.icon}`
                      : 'text-slate-300 hover:text-slate-500 hover:bg-slate-100'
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
            <span className="text-xs font-medium text-slate-300 uppercase tracking-tight">v1.0</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default LoginView;
