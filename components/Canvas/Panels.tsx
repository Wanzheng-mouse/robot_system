import React, { useState, useId, useRef } from 'react';
import { Bell, RefreshCw, ArrowRight, Key, LogOut, Eye, EyeOff, Loader2, AlertCircle, Info, Hexagon, BellOff, Package, Wifi, Cpu, Sun, Moon, Github, FileText, MessageSquare, Box } from 'lucide-react';
import type { User } from '../../types';
import { useToast } from '../Toast';
import { useMessageCenter } from '../../hooks/useMessageCenter';
import type { MessageCategory } from '../../hooks/useMessageCenter';
import MessageItem from '../MessageCenter/MessageItem';
import { MessageEmpty, MessageEmptyLoading } from '../MessageCenter/MessageEmpty';

// =============================================================================
// MessagePanel —— 迁移自原 MessageDrawer, 适配 720×600 画布壳
// =============================================================================

interface MessagePanelProps {
  drawerProps: ReturnType<typeof useMessageCenter>;
  onGoToLog: () => void;
}

const TABS: Array<{ key: MessageCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'alarm', label: '告警' },
  { key: 'task', label: '任务' },
  { key: 'system', label: '系统' },
];

const MessagePanel: React.FC<MessagePanelProps> = ({ drawerProps, onGoToLog }) => {
  const {
    messages,
    filteredMessages,
    unreadCount,
    activeTab,
    setActiveTab,
    wsConnected,
    loading,
    lastReadMessageAt,
    markAllRead,
    clearAll,
    refresh,
  } = drawerProps;

  const tabCount = (key: MessageCategory): number =>
    key === 'all' ? messages.length : messages.filter(m => m.event_type === key).length;

  return (
    <div className="flex flex-col h-full">
      {/* Header (无 X 按钮,由画布统一提供) */}
      <div className="px-6 py-4 flex items-center gap-3 border-b border-slate-200/70 bg-gradient-to-br from-indigo-50/50 to-white pr-14">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white shadow-sm shadow-indigo-500/30 shrink-0">
          <Bell size={18} />
        </div>
        <div className="min-w-0">
          <h3 className="font-heading text-base font-bold text-slate-900 leading-tight">消息中心</h3>
          <p className="text-[11px] text-slate-500 font-mono mt-0.5">Message Center · 实时告警与任务通知</p>
        </div>
        {unreadCount > 0 && (
          <span className="ds-badge ds-badge-danger text-[10px] ml-1">
            {unreadCount > 99 ? '99+' : unreadCount} 未读
          </span>
        )}
        <div className="ml-auto flex items-center gap-1 shrink-0">
          {unreadCount > 0 && (
            <button
              onClick={markAllRead}
              className="text-[12px] text-indigo-600 hover:text-indigo-700 font-semibold px-2.5 py-1 rounded-md hover:bg-indigo-50 transition-colors"
            >
              全部已读
            </button>
          )}
          <button
            onClick={clearAll}
            disabled={messages.length === 0}
            className="text-[12px] text-slate-500 hover:text-rose-600 font-semibold px-2.5 py-1 rounded-md hover:bg-rose-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            清空
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 py-2 flex items-center gap-1 border-b border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/70 backdrop-blur-sm">
        {TABS.map(tab => {
          const isActive = activeTab === tab.key;
          const count = tabCount(tab.key);
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`group relative flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-[12px] font-bold overflow-hidden transition-all duration-200 ${
                isActive
                  ? 'text-white bg-gradient-to-br from-indigo-600 to-indigo-700 shadow-md shadow-indigo-500/30'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
              }`}
            >
              {/* 左侧色条 (C 方案) */}
              <span
                className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full transition-opacity ${
                  isActive
                    ? 'bg-indigo-300 opacity-100'
                    : 'bg-slate-300 dark:bg-slate-500 opacity-0 group-hover:opacity-100'
                }`}
              />
              <span>{tab.label}</span>
              {count > 0 && (
                <span
                  className={`min-w-[18px] text-center px-1.5 py-0.5 rounded-full text-[10px] transition-colors duration-200 ${
                    isActive
                      ? 'font-black bg-rose-500 text-white'
                      : 'font-bold text-slate-500 dark:text-slate-400 bg-white/80 dark:bg-slate-700/80'
                  }`}
                >
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* WS 断线提示 */}
      {!wsConnected && (
        <div className="px-6 py-2 bg-amber-50 border-b border-amber-200/60 flex items-center gap-2">
          <div className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-pulse" />
          <span className="text-[11px] text-amber-700 font-semibold">
            实时连接已断开，正在重连…
          </span>
        </div>
      )}

      {/* Body (滚动) */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {loading && messages.length === 0 ? (
          <MessageEmptyLoading />
        ) : filteredMessages.length === 0 ? (
          <MessageEmpty />
        ) : (
          filteredMessages.map(entry => (
            <MessageItem
              key={entry.id}
              entry={entry}
              lastReadMessageAt={lastReadMessageAt}
              onClick={onGoToLog}
            />
          ))
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-3 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between">
        <button
          onClick={refresh}
          disabled={loading}
          className="text-[12px] text-slate-500 hover:text-slate-700 font-semibold flex items-center gap-1 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          刷新
        </button>
        <button
          onClick={onGoToLog}
          className="text-[12px] text-indigo-600 hover:text-indigo-700 font-bold flex items-center gap-1 px-2.5 py-1 rounded-md hover:bg-indigo-50 transition-colors"
        >
          查看全部日志
          <ArrowRight size={12} />
        </button>
      </div>
    </div>
  );
};

// =============================================================================
// PasswordPanel —— 迁移自原 ChangePasswordModal, 去掉外层 fixed/modal 壳
// v2.1.0:UX 升级 — label 关联 / Eye toggle / 强度计 / inline 错误 / 自动 focus 首错
// =============================================================================

interface PasswordPanelProps {
  user: User;
  onClose: () => void;
}

/**
 * 密码强度计算器(纯函数)
 *   - 长度 ≥ 8: +1
 *   - 含小写/大写/数字/特殊字符: 各 +1
 *   - 得分 → label & 颜色:
 *     0  → 弱  (rose)
 *     1-2 → 中  (orange)
 *     3  → 良  (amber)
 *     4-5 → 强  (emerald)
 */
const PWD_STRONG_RE = {
  lower: /[a-z]/,
  upper: /[A-Z]/,
  digit: /\d/,
  special: /[^\w\s]/,
};
type StrengthLevel = { score: 0 | 1 | 2 | 3 | 4 | 5; label: string; color: string; barBg: string; text: string; percent: number };

const calcStrength = (pwd: string): StrengthLevel => {
  if (!pwd) return { score: 0, label: '请输入', color: 'slate', barBg: 'bg-slate-200', text: 'text-slate-400', percent: 0 };
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (PWD_STRONG_RE.lower.test(pwd)) score += 1;
  if (PWD_STRONG_RE.upper.test(pwd)) score += 1;
  if (PWD_STRONG_RE.digit.test(pwd)) score += 1;
  if (PWD_STRONG_RE.special.test(pwd)) score += 1;
  if (score <= 1) return { score: score as any, label: '弱', color: 'rose', barBg: 'bg-rose-500', text: 'text-rose-600', percent: 25 };
  if (score === 2) return { score: 2, label: '中', color: 'orange', barBg: 'bg-orange-500', text: 'text-orange-600', percent: 50 };
  if (score === 3) return { score: 3, label: '良', color: 'amber', barBg: 'bg-amber-500', text: 'text-amber-600', percent: 75 };
  return { score: score as any, label: '强', color: 'emerald', barBg: 'bg-emerald-500', text: 'text-emerald-600', percent: 100 };
};

const PasswordPanel: React.FC<PasswordPanelProps> = ({ user, onClose }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ current?: string; new?: string; confirm?: string }>({});
  // 用 useRef 避免 onChange 触发重渲染(只在 onBlur / submit 时校验)
  const touched = useRef({ current: false, new: false, confirm: false });
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const idBase = useId();
  const toast = useToast();

  const strength = calcStrength(newPassword);

  /**
   * 单字段校验函数
   */
  const validateCurrent = (val: string): string | undefined => {
    if (!val) return '请输入当前密码';
    return undefined;
  };
  const validateNew = (val: string): string | undefined => {
    if (!val) return '请输入新密码';
    if (val.length < 8) return '新密码至少 8 位';
    if (!PWD_STRONG_RE.lower.test(val)) return '需包含小写字母';
    if (!PWD_STRONG_RE.upper.test(val)) return '需包含大写字母';
    if (!PWD_STRONG_RE.digit.test(val)) return '需包含数字';
    if (!PWD_STRONG_RE.special.test(val)) return '需包含特殊字符';
    return undefined;
  };
  const validateConfirm = (val: string, np: string): string | undefined => {
    if (!val) return '请再次输入新密码';
    if (val !== np) return '两次输入的密码不一致';
    return undefined;
  };
  const validateSame = (cur: string, np: string): string | undefined => {
    if (cur && np && cur === np) return '新密码不能与当前密码相同';
    return undefined;
  };

  /**
   * 实时校验单个字段(touched 后才会清错/报错)
   */
  const onBlurField = (field: 'current' | 'new' | 'confirm') => {
    touched.current[field] = true;
    let err: string | undefined;
    if (field === 'current') err = validateCurrent(currentPassword);
    else if (field === 'new') {
      err = validateNew(newPassword);
      // 同时校验"与旧密码相同"
      if (!err) err = validateSame(currentPassword, newPassword);
    } else {
      err = validateConfirm(confirmPassword, newPassword);
    }
    setErrors((prev) => ({ ...prev, [field]: err }));
  };

  /**
   * 提交:做完整 4 步校验,错误聚焦首个出错字段
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1) 全字段校验
    const e1 = validateCurrent(currentPassword);
    const e2 = validateNew(newPassword);
    const e3 = validateConfirm(confirmPassword, newPassword);
    const e4 = validateSame(currentPassword, newPassword);
    const newErrors = {
      current: e1,
      new: e2 || e4,
      confirm: e3,
    };
    touched.current = { current: true, new: true, confirm: true };
    setErrors(newErrors);

    if (newErrors.current || newErrors.new || newErrors.confirm) {
      // 2) 聚焦首个错误字段
      if (newErrors.current) currentRef.current?.focus();
      else if (newErrors.new) newRef.current?.focus();
      else if (newErrors.confirm) confirmRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      // v2.1.0:加 credentials: 'include',body 不再传 username
      const res = await fetch('/api/user/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();

      if (res.status === 401 && (data.code === 'NO_SESSION' || data.code === 'SESSION_INVALID')) {
        // 会话失效:不通过 inline 错误,直接 toast + 提示用户
        toast.error('会话已过期,请重新登录后再修改密码');
        // 让 App 层做 setUser(null) 跳回登录(通过父级 onClose 触发)
        onClose();
        return;
      }

      if (data.success) {
        toast.success('密码修改成功');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        onClose();
      } else {
        // 按后端 field 映射到具体 input
        if (data.field && (data.field === 'current' || data.field === 'new' || data.field === 'confirm')) {
          setErrors((prev) => ({ ...prev, [data.field as 'current' | 'new' | 'confirm']: data.message }));
          // focus 对应字段
          if (data.field === 'current') currentRef.current?.focus();
          else if (data.field === 'new') newRef.current?.focus();
          else if (data.field === 'confirm') confirmRef.current?.focus();
        } else {
          // 兜底:toast
          toast.error(data.message || '密码修改失败');
        }
      }
    } catch {
      toast.error('密码修改失败,请检查网络连接');
    } finally {
      setLoading(false);
    }
  };

  /**
   * 错误状态下的 input className
   */
  const inputCls = (hasError: boolean) =>
    `w-full pl-3 pr-10 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 transition-colors ${
      hasError
        ? 'border-rose-300 focus:ring-rose-200 focus:border-rose-400'
        : 'border-slate-200 focus:ring-indigo-200 focus:border-indigo-400'
    }`;

  return (
    <div className="flex flex-col h-full">
      {/* Header (无 X 按钮) */}
      <div className="px-6 py-4 border-b border-slate-100 bg-gradient-to-br from-indigo-50/50 to-white pr-14">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center">
            <Key size={18} className="text-indigo-600" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 text-base">修改密码</h3>
            <p className="text-xs text-slate-400">更新您的账户密码</p>
          </div>
        </div>
      </div>

      {/* Form (body 可滚动) */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="flex-1 overflow-y-auto p-6 flex flex-col gap-4"
      >
        {/* Current user info */}
        <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl">
          <div className="w-10 h-10 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 font-bold">
            {user.displayName ? user.displayName[0].toUpperCase() : 'U'}
          </div>
          <div>
            <p className="font-semibold text-slate-700">{user.displayName}</p>
            <p className="text-xs text-slate-400 capitalize">{user.role}</p>
          </div>
        </div>

        {/* 字段 1:当前密码 */}
        <div className="space-y-1.5">
          <label
            htmlFor={`${idBase}-current`}
            className="block text-xs font-semibold text-slate-500 uppercase tracking-wider"
          >
            当前密码 <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <input
              ref={currentRef}
              id={`${idBase}-current`}
              type={showCurrent ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (touched.current.current) setErrors((p) => ({ ...p, current: validateCurrent(e.target.value) }));
              }}
              onBlur={() => onBlurField('current')}
              placeholder="请输入当前密码"
              autoComplete="current-password"
              aria-required="true"
              aria-invalid={!!errors.current}
              aria-describedby={errors.current ? `${idBase}-current-err` : undefined}
              className={inputCls(!!errors.current)}
            />
            <button
              type="button"
              onClick={() => setShowCurrent((s) => !s)}
              tabIndex={-1}
              aria-label={showCurrent ? '隐藏密码' : '显示密码'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
            >
              {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {errors.current && (
            <p id={`${idBase}-current-err`} role="alert" className="flex items-center gap-1 text-[11px] text-rose-600 mt-1">
              <AlertCircle size={11} /> {errors.current}
            </p>
          )}
        </div>

        {/* 字段 2:新密码 */}
        <div className="space-y-1.5">
          <label
            htmlFor={`${idBase}-new`}
            className="block text-xs font-semibold text-slate-500 uppercase tracking-wider"
          >
            新密码 <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <input
              ref={newRef}
              id={`${idBase}-new`}
              type={showNew ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (touched.current.new) setErrors((p) => ({ ...p, new: validateNew(e.target.value) || validateSame(currentPassword, e.target.value) }));
              }}
              onBlur={() => onBlurField('new')}
              placeholder="请输入新密码"
              autoComplete="new-password"
              aria-required="true"
              aria-invalid={!!errors.new}
              aria-describedby={`${idBase}-new-hint ${errors.new ? `${idBase}-new-err` : ''}`.trim()}
              className={inputCls(!!errors.new)}
            />
            <button
              type="button"
              onClick={() => setShowNew((s) => !s)}
              tabIndex={-1}
              aria-label={showNew ? '隐藏密码' : '显示密码'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
            >
              {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {/* 复杂度规则提示 + 强度计(在新密码输入框下方) */}
          <div className="flex items-center justify-between mt-1.5">
            <p id={`${idBase}-new-hint`} className="text-[10px] text-slate-400 leading-none">
              至少 8 位,含大小写字母、数字、特殊字符
            </p>
            {newPassword && (
              <span className={`text-[10px] font-bold ${strength.text} leading-none`} aria-live="polite">
                {strength.label}
              </span>
            )}
          </div>
          {/* 4 段进度条 */}
          {newPassword && (
            <div className="flex gap-1 mt-1" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`h-1 flex-1 rounded-full transition-colors ${
                    i < Math.ceil(strength.percent / 25) ? strength.barBg : 'bg-slate-200'
                  }`}
                />
              ))}
            </div>
          )}
          {errors.new && (
            <p id={`${idBase}-new-err`} role="alert" className="flex items-center gap-1 text-[11px] text-rose-600 mt-1">
              <AlertCircle size={11} /> {errors.new}
            </p>
          )}
        </div>

        {/* 字段 3:确认新密码 */}
        <div className="space-y-1.5">
          <label
            htmlFor={`${idBase}-confirm`}
            className="block text-xs font-semibold text-slate-500 uppercase tracking-wider"
          >
            确认新密码 <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <input
              ref={confirmRef}
              id={`${idBase}-confirm`}
              type={showConfirm ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (touched.current.confirm) setErrors((p) => ({ ...p, confirm: validateConfirm(e.target.value, newPassword) }));
              }}
              onBlur={() => onBlurField('confirm')}
              placeholder="请再次输入新密码"
              autoComplete="new-password"
              aria-required="true"
              aria-invalid={!!errors.confirm}
              aria-describedby={errors.confirm ? `${idBase}-confirm-err` : undefined}
              className={inputCls(!!errors.confirm)}
            />
            <button
              type="button"
              onClick={() => setShowConfirm((s) => !s)}
              tabIndex={-1}
              aria-label={showConfirm ? '隐藏密码' : '显示密码'}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
            >
              {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {errors.confirm && (
            <p id={`${idBase}-confirm-err`} role="alert" className="flex items-center gap-1 text-[11px] text-rose-600 mt-1">
              <AlertCircle size={11} /> {errors.confirm}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 rounded-xl transition-colors border border-slate-200"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={loading}
            className="flex-1 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-sm font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5"
          >
            {loading && <Loader2 size={14} className="animate-spin" />}
            {loading ? '修改中...' : '确认修改'}
          </button>
        </div>
      </form>
    </div>
  );
};

// =============================================================================
// LogoutConfirmPanel —— 退出登录二次确认 (全新组件)
// =============================================================================

interface LogoutConfirmPanelProps {
  userName: string;
  onConfirm: () => void;
  onClose: () => void;
}

const LogoutConfirmPanel: React.FC<LogoutConfirmPanelProps> = ({ userName, onConfirm, onClose }) => (
  <div className="flex flex-col h-full">
    {/* Header */}
    <div className="px-6 py-4 border-b border-slate-200/70 bg-gradient-to-br from-rose-50/60 to-white pr-14">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center">
          <LogOut size={18} className="text-rose-600" />
        </div>
        <div>
          <h3 className="font-bold text-slate-800 text-base">退出登录</h3>
          <p className="text-xs text-slate-500 font-mono">Sign out of your account</p>
        </div>
      </div>
    </div>

    {/* Body 居中提示 */}
    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
      <div className="w-16 h-16 rounded-2xl bg-rose-50 border border-rose-100 flex items-center justify-center mb-4">
        <LogOut size={28} className="text-rose-500" />
      </div>
      <h4 className="text-lg font-bold text-slate-800 mb-1.5">确认退出当前账号？</h4>
      <p className="text-sm text-slate-500 leading-relaxed max-w-sm">
        当前登录账号为
        <span className="font-bold text-slate-700 mx-1">{userName}</span>
        ,退出后需重新输入凭证才能再次进入系统。
      </p>
    </div>

    {/* Footer 双按钮 */}
    <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/40 flex items-center gap-2">
      <button
        onClick={onClose}
        className="flex-1 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-white rounded-xl transition-colors border border-slate-200"
      >
        取消
      </button>
      <button
        onClick={onConfirm}
        className="flex-1 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold rounded-xl transition-colors shadow-sm shadow-rose-500/20"
      >
        确认退出
      </button>
    </div>
  </div>
);

// =============================================================================
// AboutPanel —— 关于面板 v2.3.0 (7 区域完整重构)
// =============================================================================

// v2.3.0:roleLabelMap 本地副本,避免跨文件耦合(原本只在 App.tsx 内)
const ABOUT_ROLE_LABEL_MAP: Record<string, string> = {
  admin: '系统管理员',
  operator: '现场操作员',
  engineer: '技术工程师',
};

interface AboutPanelProps {
  onClose: () => void;
  appVersion: string;
  buildDate: string;
  wsConnected: boolean;
  robotConnected: boolean | null;
  userRole: 'admin' | 'operator' | 'engineer';
}

const AboutPanel: React.FC<AboutPanelProps> = ({
  onClose, appVersion, buildDate, wsConnected, robotConnected, userRole,
}) => (
  <div className="flex flex-col h-full">
    {/* 1. 顶部 Header(蓝紫渐变) */}
    <div className="px-6 py-4 border-b border-slate-200/70 dark:border-slate-800 bg-gradient-to-br from-indigo-50/60 to-white dark:from-slate-900 dark:via-slate-950 dark:to-black pr-14">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-500/20 flex items-center justify-center">
          <Info size={18} className="text-indigo-600 dark:text-indigo-300" />
        </div>
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">关于 IPRIS</h3>
          <p className="text-xs text-slate-500 dark:text-slate-300">济南大学模式识别与智能系统研究所</p>
        </div>
      </div>
    </div>

    {/* 2. Body(7 区域) */}
    <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6 bg-white dark:bg-black">

      {/* ① Hero 品牌区：Hexagon logo + IPRIS 大字 + 中英文全称 */}
      <div className="flex flex-col items-center gap-4 pt-3 pb-4 border-b border-dashed border-slate-200 dark:border-slate-800">
        <div className="relative">
          <div className="absolute inset-0 rounded-full bg-indigo-500/20 blur-2xl" aria-hidden="true" />
          <div className="relative w-28 h-28 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/40 ring-4 ring-indigo-500/10 dark:ring-indigo-400/10">
            <Hexagon size={56} strokeWidth={1.5} className="text-white" />
          </div>
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <h2 className="text-4xl font-black text-slate-800 dark:text-white tracking-tighter italic">IPRIS</h2>
          <p className="text-base font-bold text-slate-700 dark:text-slate-200 leading-snug">
            济南大学模式识别与智能系统研究所
          </p>
          <p className="text-xs italic text-slate-500 dark:text-slate-400 leading-snug">
            Institute of Pattern Recognition and Intelligent Systems,&nbsp;
            <span className="not-italic font-semibold">University of Jinan</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-indigo-100 dark:bg-indigo-500/20 text-xs font-black text-indigo-700 dark:text-indigo-200 uppercase tracking-wider font-mono">
            v{appVersion}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-300 font-mono">
            · {buildDate}
          </span>
        </div>
      </div>

      {/* ⑦ 产品说明区：本系统与机构的关系 */}
      <div className="px-4 py-3 bg-gradient-to-br from-indigo-50/60 to-violet-50/40 dark:from-slate-900 dark:to-slate-900 rounded-xl border border-indigo-100 dark:border-slate-800 space-y-1.5">
        <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">
          IPRIS Robot System
        </p>
        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
          本系统由 IPRIS 团队研发的工业机械臂智能编程平台，集成实时视觉检测、任务调度与机械臂 3D 示教。
        </p>
      </div>

      {/* ② 3-up 特性卡（字号升级） */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { icon: Eye, label: '实时视觉', color: 'text-indigo-500', bg: 'bg-indigo-50 dark:bg-indigo-500/10' },
          { icon: Cpu, label: '任务调度', color: 'text-violet-500', bg: 'bg-violet-50 dark:bg-violet-500/10' },
          { icon: Box, label: '3D 示教', color: 'text-fuchsia-500', bg: 'bg-fuchsia-50 dark:bg-fuchsia-500/10' },
        ].map(({ icon: Icon, label, color, bg }) => (
          <div
            key={label}
            className={`flex flex-col items-center gap-2 p-3.5 ${bg} rounded-xl border border-slate-200/60 dark:border-slate-800`}
          >
            <Icon size={22} className={color} />
            <span className="text-sm font-bold text-slate-700 dark:text-white">
              {label}
            </span>
          </div>
        ))}
      </div>

      {/* ③ 技术栈 badges（字号升级） */}
      <div>
        <p className="text-xs font-black text-slate-500 dark:text-slate-300 uppercase tracking-widest mb-2.5">
          技术栈
        </p>
        <div className="flex flex-wrap gap-1.5">
          {['React 18', 'Vite 6', 'TypeScript 5.6', 'Tailwind',
            'Express 5', 'SQLite', 'Three.js', 'framer-motion'].map(t => (
            <span
              key={t}
              className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-100 border border-slate-200/60 dark:border-slate-700"
            >
              {t}
            </span>
          ))}
        </div>
      </div>

      {/* ④ 系统状态（字号升级） */}
      <div className="p-4 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200/60 dark:border-slate-700 space-y-2.5">
        <p className="text-xs font-black text-slate-500 dark:text-slate-300 uppercase tracking-widest">
          系统状态
        </p>
        <div className="grid grid-cols-2 gap-2.5 text-sm">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            <span className="text-slate-600 dark:text-slate-300">实时连接</span>
            <span className="ml-auto font-bold text-slate-800 dark:text-white">
              {wsConnected ? '已连接' : '已断开'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${
              robotConnected === null ? 'bg-slate-400' :
              robotConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
            }`} />
            <span className="text-slate-600 dark:text-slate-300">机械臂</span>
            <span className="ml-auto font-bold text-slate-800 dark:text-white">
              {robotConnected === null ? '检测中' : robotConnected ? '已连接' : '离线'}
            </span>
          </div>
          <div className="flex items-center gap-2 col-span-2">
            <span className="w-2 h-2 rounded-full bg-indigo-500" />
            <span className="text-slate-600 dark:text-slate-300">当前用户</span>
            <span className="ml-auto font-bold text-slate-800 dark:text-white">
              {ABOUT_ROLE_LABEL_MAP[userRole] || userRole}
            </span>
          </div>
        </div>
      </div>

      {/* ⑤ 外链卡片行（GitHub / 文档 / 反馈 → 真实跳转链接，字号升级） */}
      <div>
        <p className="text-xs font-black text-slate-500 dark:text-slate-300 uppercase tracking-widest mb-2.5">
          相关链接
        </p>
        <div className="grid grid-cols-3 gap-2.5">
          {[
            {
              icon: Github,
              label: 'GitHub 仓库',
              href: 'https://github.com/Wanzheng-mouse/robot_system',
            },
            {
              icon: FileText,
              label: '项目文档',
              href: 'https://github.com/Wanzheng-mouse/robot_system/blob/main/docs/git-guide.md',
            },
            {
              icon: MessageSquare,
              label: '问题反馈',
              href: 'https://github.com/Wanzheng-mouse/robot_system/issues',
            },
          ].map(({ icon: Icon, label, href }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="flex flex-col items-center gap-1.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-300 dark:hover:border-indigo-500 hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10 transition-colors group"
            >
              <Icon size={20} className="text-slate-600 dark:text-slate-300 group-hover:text-indigo-600 dark:group-hover:text-indigo-300 transition-colors" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 group-hover:text-indigo-700 dark:group-hover:text-indigo-200 transition-colors">
                {label}
              </span>
            </a>
          ))}
        </div>
      </div>

      {/* ⑥ 版权(自动年，字号升级) */}
      <div className="text-center px-4 pt-3 border-t border-slate-100 dark:border-slate-800">
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          © {new Date().getFullYear()} IPRIS · University of Jinan
        </p>
        <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 leading-relaxed">
          Institute of Pattern Recognition and Intelligent Systems<br />
          All rights reserved.
        </p>
      </div>
    </div>
  </div>
);

export { MessagePanel, PasswordPanel, LogoutConfirmPanel, AboutPanel };
export type { MessagePanelProps, PasswordPanelProps, LogoutConfirmPanelProps, AboutPanelProps };
