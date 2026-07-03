import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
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
  EyeOff,
} from 'lucide-react';

interface LoginViewProps {
  onLogin: (user: any) => void;
}

type RoleType = 'admin' | 'operator' | 'engineer';
type RoleColor = 'indigo' | 'emerald' | 'amber';

const API_BASE = '/api';

const LoginView: React.FC<LoginViewProps> = ({ onLogin }) => {
  const { t } = useTranslation();

  const [selectedRole, setSelectedRole] = useState<RoleType>('admin');
  const [loading, setLoading] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbStatus, setDbStatus] = useState<'online' | 'offline' | 'checking'>('checking');
  const [focusedField, setFocusedField] = useState<string | null>(null);

  const checkInterval = useRef<number | undefined>(undefined);

  const roleConfigs: Record<
    RoleType,
    {
      label: string;
      compact: string;
      subLabel: string;
      short: string;
      icon: React.ElementType;
      color: RoleColor;
      placeholder: string;
      theme: string;
    }
  > = {
    admin: {
      label: t('login.roles.admin.label'),
      compact: t('login.roles.admin.compact'),
      subLabel: t('login.roles.admin.subLabel'),
      short: t('login.roles.admin.short'),
      icon: ShieldCheck,
      color: 'indigo',
      placeholder: t('login.roles.admin.placeholder'),
      theme: 'bg-indigo-600 shadow-indigo-600/20',
    },
    operator: {
      label: t('login.roles.operator.label'),
      compact: t('login.roles.operator.compact'),
      subLabel: t('login.roles.operator.subLabel'),
      short: t('login.roles.operator.short'),
      icon: UserCircle,
      color: 'emerald',
      placeholder: t('login.roles.operator.placeholder'),
      theme: 'bg-emerald-600 shadow-emerald-600/20',
    },
    engineer: {
      label: t('login.roles.engineer.label'),
      compact: t('login.roles.engineer.compact'),
      subLabel: t('login.roles.engineer.subLabel'),
      short: t('login.roles.engineer.short'),
      icon: Code2,
      color: 'amber',
      placeholder: t('login.roles.engineer.placeholder'),
      theme: 'bg-amber-600 shadow-amber-600/20',
    },
  };

  const colorMap: Record<
    RoleColor,
    {
      bg: string;
      border: string;
      text: string;
      icon: string;
      ring: string;
      gradient: string;
      shadow: string;
      light: string;
    }
  > = {
    indigo: {
      bg: 'bg-indigo-600',
      border: 'border-indigo-500',
      text: 'text-indigo-700',
      icon: 'text-indigo-600',
      ring: 'ring-indigo-500/10',
      gradient: 'from-indigo-600 to-indigo-700',
      shadow: 'shadow-indigo-600/25',
      light: 'bg-indigo-50',
    },
    emerald: {
      bg: 'bg-emerald-600',
      border: 'border-emerald-500',
      text: 'text-emerald-700',
      icon: 'text-emerald-600',
      ring: 'ring-emerald-500/10',
      gradient: 'from-emerald-600 to-emerald-700',
      shadow: 'shadow-emerald-600/25',
      light: 'bg-emerald-50',
    },
    amber: {
      bg: 'bg-amber-600',
      border: 'border-amber-500',
      text: 'text-amber-700',
      icon: 'text-amber-600',
      ring: 'ring-amber-500/10',
      gradient: 'from-amber-600 to-amber-700',
      shadow: 'shadow-amber-600/25',
      light: 'bg-amber-50',
    },
  };

  const currentConfig = roleConfigs[selectedRole];
  const colors = colorMap[currentConfig.color];

  useEffect(() => {
    const checkStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/health`, {
          mode: 'cors',
          signal: AbortSignal.timeout(2000),
        });

        if (res.ok) {
          setDbStatus('online');
        } else {
          setDbStatus('offline');
        }
      } catch {
        setDbStatus('offline');
      }
    };

    checkStatus();
    checkInterval.current = window.setInterval(checkStatus, 5000);

    return () => {
      if (checkInterval.current) {
        window.clearInterval(checkInterval.current);
      }
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (dbStatus !== 'online') {
      setError(t('login.errors.databaseUnavailable'));
      return;
    }

    setError(null);
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          username,
          password,
          role: selectedRole,
        }),
      });

      const data = await response.json();

      if (data.success) {
        onLogin(data.user);
      } else {
        setError(data.message || t('login.errors.loginFailed'));
      }
    } catch {
      setError(t('login.errors.networkError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 min-h-dvh bg-gradient-to-br from-slate-50 via-white to-slate-100 overflow-y-auto overflow-x-hidden">
      <div className="relative min-h-dvh flex items-start sm:items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <svg
            className="absolute inset-0 w-full h-full opacity-[0.015]"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern
                id="hexgrid"
                width="50"
                height="43.4"
                patternUnits="userSpaceOnUse"
                patternContentUnits="userSpaceOnUse"
              >
                <polygon
                  points="25,0 50,14.4 50,43.4 25,57.8 0,43.4 0,14.4"
                  fill="none"
                  stroke="#6366f1"
                  strokeWidth="1"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#hexgrid)" />
          </svg>

          <svg
            className="absolute left-0 top-0 w-64 h-64 sm:w-80 sm:h-80 opacity-[0.10] sm:opacity-[0.12]"
            viewBox="0 0 320 320"
          >
            <path
              d="M 0 0 L 45 45 L 100 45 L 130 85 L 200 85 L 230 125 L 300 125 L 320 165"
              fill="none"
              stroke="#6366f1"
              strokeWidth="2"
            />
            <path
              d="M 45 45 L 45 100 L 105 100 L 105 80"
              fill="none"
              stroke="#6366f1"
              strokeWidth="1.5"
            />
            <path
              d="M 130 85 L 130 145 L 190 145 L 190 105"
              fill="none"
              stroke="#6366f1"
              strokeWidth="1.5"
            />
            <circle cx="0" cy="0" r="5" fill="#6366f1" />
            <circle cx="45" cy="45" r="6" fill="#6366f1" />
            <circle cx="200" cy="85" r="6" fill="#6366f1" />
            <circle cx="300" cy="125" r="7" fill="#6366f1" />
            <circle cx="105" cy="100" r="4" fill="#6366f1" />
            <circle cx="190" cy="145" r="4" fill="#6366f1" />
            <circle cx="100" cy="45" r="3" fill="#6366f1" />
            <circle cx="230" cy="125" r="3" fill="#6366f1" />
          </svg>

          <svg
            className="absolute right-0 bottom-0 w-64 h-64 sm:w-80 sm:h-80 opacity-[0.10] sm:opacity-[0.12]"
            viewBox="0 0 320 320"
          >
            <path
              d="M 320 320 L 275 275 L 220 275 L 190 235 L 120 235 L 90 195 L 20 195"
              fill="none"
              stroke="#10b981"
              strokeWidth="2"
            />
            <path
              d="M 275 275 L 275 220 L 215 220 L 215 240"
              fill="none"
              stroke="#10b981"
              strokeWidth="1.5"
            />
            <path
              d="M 190 235 L 190 175 L 130 175 L 130 215"
              fill="none"
              stroke="#10b981"
              strokeWidth="1.5"
            />
            <circle cx="320" cy="320" r="5" fill="#10b981" />
            <circle cx="275" cy="275" r="6" fill="#10b981" />
            <circle cx="120" cy="235" r="6" fill="#10b981" />
            <circle cx="20" cy="195" r="7" fill="#10b981" />
            <circle cx="215" cy="220" r="4" fill="#10b981" />
            <circle cx="130" cy="175" r="4" fill="#10b981" />
            <circle cx="220" cy="275" r="3" fill="#10b981" />
            <circle cx="90" cy="195" r="3" fill="#10b981" />
          </svg>

          <motion.div
            animate={{
              opacity: [0.12, 0.2, 0.12],
              scale: [1, 1.05, 1],
            }}
            transition={{
              duration: 8,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
            className={`absolute -top-32 -left-32 w-[420px] sm:w-[500px] h-[420px] sm:h-[500px] rounded-full blur-[120px] transition-colors duration-1000 ${
              selectedRole === 'admin'
                ? 'bg-indigo-100'
                : selectedRole === 'operator'
                  ? 'bg-emerald-100'
                  : 'bg-amber-100'
            }`}
          />

          <motion.div
            animate={{
              opacity: [0.08, 0.15, 0.08],
              scale: [1.05, 1, 1.05],
            }}
            transition={{
              duration: 10,
              repeat: Infinity,
              ease: 'easeInOut',
              delay: 4,
            }}
            className={`absolute -bottom-32 -right-32 w-[380px] sm:w-[450px] h-[380px] sm:h-[450px] rounded-full blur-[120px] transition-colors duration-1000 ${
              selectedRole === 'admin'
                ? 'bg-violet-100'
                : selectedRole === 'operator'
                  ? 'bg-teal-100'
                  : 'bg-orange-100'
            }`}
          />

          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-slate-300 to-transparent" />

          <div className="hidden sm:block absolute left-0 bottom-0 w-96 h-96 opacity-[0.18] pointer-events-none">
            <motion.svg
              width="320"
              height="320"
              viewBox="0 0 400 400"
              className="absolute left-0 bottom-0"
              animate={{ y: [0, -6, 0] }}
              transition={{
                duration: 8,
                repeat: Infinity,
                ease: 'easeInOut',
              }}
            >
              <motion.rect
                x="130"
                y="60"
                width="140"
                height="100"
                rx="20"
                fill="none"
                stroke="#475569"
                strokeWidth="4"
                animate={{
                  stroke: [
                    undefined,
                    selectedRole === 'admin'
                      ? '#6366f1'
                      : selectedRole === 'operator'
                        ? '#10b981'
                        : '#f59e0b',
                    '#475569',
                  ],
                }}
                transition={{
                  duration: 3,
                  repeat: Infinity,
                }}
              />
              <motion.circle
                cx="170"
                cy="105"
                r="12"
                fill="#64748b"
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 2, repeat: Infinity }}
              />
              <motion.circle
                cx="230"
                cy="105"
                r="12"
                fill="#64748b"
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 2, repeat: Infinity, delay: 0.4 }}
              />
              <motion.line x1="200" y1="60" x2="200" y2="30" stroke="#64748b" strokeWidth="4" />
              <motion.circle
                cx="200"
                cy="22"
                r="10"
                fill="none"
                stroke="#64748b"
                strokeWidth="3"
                animate={{ opacity: [0.4, 1, 0.4] }}
                transition={{ duration: 1.5, repeat: Infinity }}
              />
              <motion.line x1="170" y1="160" x2="170" y2="185" stroke="#64748b" strokeWidth="4" />
              <motion.line x1="230" y1="160" x2="230" y2="185" stroke="#64748b" strokeWidth="4" />
              <motion.rect x="100" y="185" width="200" height="140" rx="25" fill="none" stroke="#64748b" strokeWidth="4" />
              <motion.rect
                x="130"
                y="210"
                width="140"
                height="70"
                rx="12"
                fill="none"
                stroke="#64748b"
                strokeWidth="3"
                animate={{
                  stroke: [
                    undefined,
                    selectedRole === 'admin'
                      ? '#6366f1'
                      : selectedRole === 'operator'
                        ? '#10b981'
                        : '#f59e0b',
                    '#64748b',
                  ],
                }}
                transition={{
                  duration: 2.5,
                  repeat: Infinity,
                }}
              />
              <motion.path
                d="M 155 245 Q 175 230 200 245 Q 225 260 245 245"
                fill="none"
                stroke="#64748b"
                strokeWidth="3"
                animate={{ opacity: [0.4, 0.9, 0.4] }}
                transition={{ duration: 1.8, repeat: Infinity }}
              />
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
          transition={{
            duration: 0.8,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="w-full max-w-[480px] sm:max-w-lg mx-auto relative z-10"
        >
          <div className="flex flex-col items-center mb-6 sm:mb-10 text-center min-w-0">
            <motion.div
              animate={{ rotate: 360 }}
              transition={{
                rotate: {
                  duration: 12,
                  repeat: Infinity,
                  ease: 'linear',
                },
              }}
              className={`w-16 h-16 sm:w-20 sm:h-20 rounded-2xl flex items-center justify-center mb-4 sm:mb-6 transition-colors duration-500 border ${
                selectedRole === 'admin'
                  ? 'border-indigo-200 bg-indigo-50'
                  : selectedRole === 'operator'
                    ? 'border-emerald-200 bg-emerald-50'
                    : 'border-amber-200 bg-amber-50'
              }`}
            >
              <Hexagon
                className={`transition-colors duration-500 ${
                  selectedRole === 'admin'
                    ? 'text-indigo-600'
                    : selectedRole === 'operator'
                      ? 'text-emerald-600'
                      : 'text-amber-600'
                }`}
                size={38}
                strokeWidth={1.5}
              />
            </motion.div>

            <h1 className="text-4xl sm:text-5xl font-black text-slate-800 tracking-tight italic">
              {t('login.app.name')}
            </h1>

            <p className="max-w-full px-2 text-[10px] sm:text-xs font-medium text-slate-400 uppercase tracking-[0.16em] sm:tracking-[0.3em] mt-3 sm:mt-4 leading-relaxed break-words">
              {t('login.app.subtitle')}
            </p>
          </div>

          <div className="bg-white/85 backdrop-blur-xl rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-[0_8px_40px_rgba(0,0,0,0.08)] border border-slate-200/60 relative overflow-hidden transition-colors duration-500">
            <div
              className={`absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent ${
                selectedRole === 'admin'
                  ? 'via-indigo-400'
                  : selectedRole === 'operator'
                    ? 'via-emerald-400'
                    : 'via-amber-400'
              } to-transparent`}
            />

            <div
              className={`absolute top-5 left-5 sm:top-6 sm:left-6 w-2 h-2 rounded-sm border transition-colors duration-500 ${
                selectedRole === 'admin'
                  ? 'border-indigo-300 bg-indigo-200'
                  : selectedRole === 'operator'
                    ? 'border-emerald-300 bg-emerald-200'
                    : 'border-amber-300 bg-amber-200'
              }`}
            />

            <div
              className={`absolute top-5 right-5 sm:top-6 sm:right-6 w-2 h-2 rounded-sm border transition-colors duration-500 ${
                selectedRole === 'admin'
                  ? 'border-indigo-300 bg-indigo-200'
                  : selectedRole === 'operator'
                    ? 'border-emerald-300 bg-emerald-200'
                    : 'border-amber-300 bg-amber-200'
              }`}
            />

            <div className="grid grid-cols-3 gap-2 sm:gap-4 md:gap-5 mb-6 sm:mb-8">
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
                    onClick={() => {
                      setSelectedRole(role);
                      setError(null);
                    }}
                    title={config.label}
                    aria-label={config.label}
                    className={`min-w-0 h-[84px] sm:h-[104px] flex flex-col items-center justify-center gap-1.5 sm:gap-2 px-1.5 sm:px-3 md:px-4 py-2.5 sm:py-4 rounded-xl sm:rounded-2xl border-2 transition-all duration-300 overflow-hidden ${
                      isActive
                        ? `${roleColors.light} ${roleColors.border} ${roleColors.text} shadow-sm`
                        : 'bg-slate-50/80 border-slate-200 text-slate-400 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <motion.div
                      animate={isActive ? { scale: [1, 1.15, 1] } : {}}
                      transition={{ duration: 0.4 }}
                      className="shrink-0"
                    >
                      <Icon
                        size={22}
                        className={isActive ? roleColors.icon : 'text-slate-400'}
                      />
                    </motion.div>

                    <div className="w-full min-w-0 text-center overflow-hidden">
                      <p className="w-full min-w-0 text-[10px] sm:text-xs font-semibold leading-tight">
                        <span className="block sm:hidden truncate">
                          {config.compact}
                        </span>

                        <span className="hidden sm:block truncate">
                          {config.label}
                        </span>
                      </p>

                      <p className="w-full truncate text-[8px] sm:text-[9px] mt-0.5 font-medium text-slate-400 uppercase tracking-wide">
                        {config.short}
                      </p>
                    </div>
                  </motion.button>
                );
              })}
            </div>

            <AnimatePresence mode="wait">
              {error && (
                <motion.div
                  initial={{ opacity: 0, height: 0, y: -10 }}
                  animate={{ opacity: 1, height: 'auto', y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -10 }}
                  className="bg-rose-50 border border-rose-100 p-3 sm:p-4 rounded-2xl flex items-center gap-3 text-rose-600 mb-5 sm:mb-6 overflow-hidden"
                >
                  <AlertCircle size={18} className="shrink-0" />

                  <span className="min-w-0 text-xs font-bold leading-relaxed break-words">
                    {error}
                  </span>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2.5 min-w-0">
                <label
                  title={t('login.form.accountLabel', {
                    role: currentConfig.label,
                  })}
                  className="block max-w-full truncate text-xs font-semibold text-slate-500 uppercase tracking-wider ml-1"
                >
                  <span className="block sm:hidden truncate">
                    {t('login.form.accountLabel', {
                      role: currentConfig.compact,
                    })}
                  </span>

                  <span className="hidden sm:block truncate">
                    {t('login.form.accountLabel', {
                      role: currentConfig.label,
                    })}
                  </span>
                </label>

                <div className="relative group">
                  <UserIcon
                    className={`absolute left-4 sm:left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${
                      focusedField === 'username' ? colors.icon : 'text-slate-300'
                    }`}
                    size={18}
                  />

                  <input
                    required
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    onFocus={() => setFocusedField('username')}
                    onBlur={() => setFocusedField(null)}
                    className={`w-full bg-white border-2 rounded-2xl pl-11 sm:pl-12 pr-4 sm:pr-5 py-3 sm:py-3.5 text-sm text-slate-700 outline-none transition-all duration-200 placeholder:text-slate-300 placeholder:font-medium ${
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
                      className={`absolute bottom-0 left-6 right-6 h-0.5 bg-gradient-to-r from-transparent ${colors.border.replace(
                        'border',
                        'bg',
                      )}-400 to-transparent rounded-full`}
                    />
                  )}
                </div>
              </div>

              <div className="space-y-2.5 min-w-0">
                <label className="block max-w-full truncate text-xs font-semibold text-slate-500 uppercase tracking-wider ml-1">
                  {t('login.form.passwordLabel')}
                </label>

                <div className="relative group">
                  <Lock
                    className={`absolute left-4 sm:left-5 top-1/2 -translate-y-1/2 transition-colors duration-200 ${
                      focusedField === 'password' ? colors.icon : 'text-slate-300'
                    }`}
                    size={18}
                  />

                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={() => setFocusedField('password')}
                    onBlur={() => setFocusedField(null)}
                    className={`w-full bg-white border-2 rounded-2xl pl-11 sm:pl-12 pr-12 sm:pr-14 py-3 sm:py-3.5 text-sm text-slate-700 outline-none transition-all duration-200 placeholder:text-slate-300 placeholder:font-medium ${
                      focusedField === 'password'
                        ? `${colors.border} ${colors.ring} ring-4 shadow-sm`
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                    placeholder={t('login.form.passwordPlaceholder')}
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className={`absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 p-1.5 rounded-xl transition-all duration-200 ${
                      showPassword
                        ? 'bg-slate-100 text-slate-600'
                        : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
                    }`}
                    tabIndex={-1}
                    aria-label={
                      showPassword
                        ? t('login.form.hidePassword')
                        : t('login.form.showPassword')
                    }
                  >
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={showPassword ? 'visible' : 'hidden'}
                        initial={{
                          opacity: 0,
                          scale: 0.8,
                          rotate: -90,
                        }}
                        animate={{
                          opacity: 1,
                          scale: 1,
                          rotate: 0,
                        }}
                        exit={{
                          opacity: 0,
                          scale: 0.8,
                          rotate: 90,
                        }}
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
                whileHover={{
                  scale: loading || dbStatus !== 'online' ? 1 : 1.01,
                  y: loading || dbStatus !== 'online' ? 0 : -2,
                }}
                whileTap={{
                  scale: loading || dbStatus !== 'online' ? 1 : 0.98,
                }}
                className={`w-full min-w-0 h-12 sm:h-14 text-white rounded-2xl font-bold flex items-center justify-center gap-2 sm:gap-3 px-4 transition-all duration-300 shadow-lg group disabled:bg-slate-200 disabled:shadow-none disabled:cursor-not-allowed bg-gradient-to-r ${colors.gradient} ${colors.shadow} hover:shadow-xl`}
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <span
                      title={t('login.form.submitAs', {
                        role: currentConfig.label,
                      })}
                      className="min-w-0 max-w-full truncate tracking-wide text-xs sm:text-sm font-semibold"
                    >
                      <span className="block sm:hidden truncate">
                        {t('login.form.submitAs', {
                          role: currentConfig.compact,
                        })}
                      </span>

                      <span className="hidden sm:block truncate">
                        {t('login.form.submitAs', {
                          role: currentConfig.label,
                        })}
                      </span>
                    </span>

                    <ArrowRight
                      size={18}
                      className="shrink-0 group-hover:translate-x-1 transition-transform"
                    />
                  </>
                )}
              </motion.button>
            </form>

            <div className="mt-6 sm:mt-10 pt-5 sm:pt-8 border-t border-slate-100 flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <motion.div
                  animate={dbStatus === 'online' ? { scale: [1, 1.3, 1] } : {}}
                  transition={{
                    duration: 1.5,
                    repeat: Infinity,
                  }}
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    dbStatus === 'online'
                      ? 'bg-emerald-400'
                      : dbStatus === 'checking'
                        ? 'bg-amber-400'
                        : 'bg-slate-300'
                  }`}
                />

                <span className="min-w-0 truncate text-[10px] sm:text-xs font-medium text-slate-400 uppercase tracking-tight flex items-center gap-1.5">
                  <Database size={10} className="shrink-0" />

                  <span className="truncate">
                    {dbStatus === 'online'
                      ? t('login.status.backendConnected')
                      : t('login.status.searchingDatabase')}
                  </span>
                </span>
              </div>

              <span className="shrink-0 text-[10px] sm:text-xs font-medium text-slate-300 uppercase tracking-tight">
                v1.2
              </span>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default LoginView;