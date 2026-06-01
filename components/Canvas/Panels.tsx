import React, { useState } from 'react';
import { Bell, RefreshCw, ArrowRight, Key, LogOut } from 'lucide-react';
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
      <div className="px-3 py-2 flex items-center gap-0.5 border-b border-slate-100 bg-slate-50/30">
        {TABS.map(tab => {
          const isActive = activeTab === tab.key;
          const count = tabCount(tab.key);
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`relative flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-semibold transition-all ${
                isActive
                  ? 'text-indigo-700 bg-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-white/60'
              }`}
            >
              <span>{tab.label}</span>
              {count > 0 && (
                <span
                  className={`text-[10px] font-black px-1.5 rounded ${
                    isActive ? 'text-indigo-500 bg-indigo-50' : 'text-slate-400 bg-slate-100'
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
// =============================================================================

interface PasswordPanelProps {
  user: User;
  onClose: () => void;
}

const PasswordPanel: React.FC<PasswordPanelProps> = ({ user, onClose }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const toast = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error('请填写所有密码字段');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('两次输入的密码不一致');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('新密码长度不能少于6位');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/user/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: user.displayName,
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success('密码修改成功');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        onClose();
      } else {
        toast.error(data.message || '密码修改失败');
      }
    } catch {
      toast.error('密码修改失败，请检查网络连接');
    } finally {
      setLoading(false);
    }
  };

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

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
            当前密码
          </label>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="请输入当前密码"
            className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
            新密码
          </label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="请输入新密码"
            className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
            确认新密码
          </label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="请再次输入新密码"
            className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400"
          />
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
            className="flex-1 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-sm font-bold rounded-xl transition-colors"
          >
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

export { MessagePanel, PasswordPanel, LogoutConfirmPanel };
export type { MessagePanelProps, PasswordPanelProps, LogoutConfirmPanelProps };
