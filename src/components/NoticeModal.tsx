
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bell,
  X,
  ShieldCheck,
  Cpu,
  MessageSquare,
  Code,
  Lock,
  AlertTriangle,
  Wrench,
  Clock,
  User,
  ArrowRight,
  type LucideIcon,
} from 'lucide-react';

// ============================================
// 类型定义
// ============================================
type NoticeType = 'security' | 'urgent' | 'update' | 'info' | 'success';

interface NoticeItem {
  id: string;
  type: NoticeType;
  icon: LucideIcon;
  title: string;
  content: string;
  timestamp: string;     // ISO 字符串
  publisher?: string;
  primary?: boolean;     // 标记为顶部主公告
}

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void;            // 用户点"我知道了"时回调
  noticeVersion?: string;             // 公告数据版本号
  appVersion?: string;                // 主应用版本号
  buildDate?: string;                 // 构建日期
}

// ============================================
// 类型视觉规范
// ============================================
interface TypeStyle {
  border: string;
  hoverBorder: string;
  iconBg: string;
  iconColor: string;
  badge: string;        // ds-badge-* 类名
  label: string;        // 中文
  labelEn: string;      // 英文
}

const TYPE_STYLES: Record<NoticeType, TypeStyle> = {
  security: {
    border: 'border-rose-200',
    hoverBorder: 'hover:border-rose-300',
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-600',
    badge: 'ds-badge-danger',
    label: '安全',
    labelEn: 'SECURITY',
  },
  urgent: {
    border: 'border-amber-200',
    hoverBorder: 'hover:border-amber-300',
    iconBg: 'bg-amber-50',
    iconColor: 'text-amber-600',
    badge: 'ds-badge-warning',
    label: '紧急',
    labelEn: 'URGENT',
  },
  update: {
    border: 'border-sky-200',
    hoverBorder: 'hover:border-sky-300',
    iconBg: 'bg-sky-50',
    iconColor: 'text-sky-600',
    badge: 'ds-badge-info',
    label: '更新',
    labelEn: 'UPDATE',
  },
  info: {
    border: 'border-indigo-200',
    hoverBorder: 'hover:border-indigo-300',
    iconBg: 'bg-indigo-50',
    iconColor: 'text-indigo-600',
    badge: 'ds-badge-primary',
    label: '提示',
    labelEn: 'INFO',
  },
  success: {
    border: 'border-emerald-200',
    hoverBorder: 'hover:border-emerald-300',
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-600',
    badge: 'ds-badge-success',
    label: '维护',
    labelEn: 'MAINTENANCE',
  },
};

// ============================================
// 公告数据
// ============================================
const notices: NoticeItem[] = [
  {
    id: 'security-guideline',
    type: 'security',
    icon: Lock,
    title: '安全须知',
    content: '请勿将账号信息泄露给他人；操作机械臂前请确认周围环境安全，并佩戴必要的防护装备。',
    timestamp: '2026-05-29T09:00:00+08:00',
    publisher: 'IPRIS Lab',
    primary: true,
  },
  {
    id: 'emergency-stop',
    type: 'urgent',
    icon: AlertTriangle,
    title: '操作提醒：急停按钮',
    content: '紧急情况下可点击"急停"按钮立即停止机械臂所有运动；急停恢复后需重新初始化关节。',
    timestamp: '2026-05-29T09:10:00+08:00',
    publisher: 'IPRIS Lab',
  },
  {
    id: 'system-version',
    type: 'update',
    icon: Code,
    title: '系统版本 v1.0.0',
    content: '当前系统版本 v1.0.0，构建时间 2026-05-29。新增多项监控指标与诊断日志分类视图。',
    timestamp: '2026-05-29T08:30:00+08:00',
    publisher: 'System',
  },
  {
    id: 'maintenance-mode',
    type: 'success',
    icon: Wrench,
    title: '维护模式',
    content: '维护模式下可跳过部分安全限制进行深度调试，仅限授权工程师角色使用并需二次确认。',
    timestamp: '2026-05-28T17:20:00+08:00',
    publisher: 'IPRIS Lab',
  },
  {
    id: 'robot-model',
    type: 'info',
    icon: Cpu,
    title: '设备型号',
    content: '本系统当前连接并控制的机械臂型号为：法奥 (FR) 协作机械臂。',
    timestamp: '2026-05-28T10:00:00+08:00',
    publisher: 'System',
  },
  {
    id: 'lab-affiliation',
    type: 'info',
    icon: ShieldCheck,
    title: '实验室归属',
    content: '本系统隶属于济南大学 IPRIS 实验室，受相关知识产权保护，未经授权禁止外传或商用。',
    timestamp: '2026-05-27T15:00:00+08:00',
    publisher: 'IPRIS Lab',
  },
  {
    id: 'tech-support',
    type: 'info',
    icon: MessageSquare,
    title: '技术支持',
    content: '如有任何操作疑问、系统故障或技术合作需求，请联系实验室相关负责人。',
    timestamp: '2026-05-26T11:30:00+08:00',
    publisher: 'IPRIS Lab',
  },
];

// ============================================
// 工具函数
// ============================================
const formatRelativeTime = (iso: string): string => {
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return iso.slice(0, 10);
  const min = Math.floor(diff / 60_000);
  const hr = Math.floor(diff / 3_600_000);
  const day = Math.floor(diff / 86_400_000);
  if (min < 1) return '刚刚';
  if (hr < 1) return `${min} 分钟前`;
  if (day < 1) return `${hr} 小时前`;
  if (day < 7) return `${day} 天前`;
  return iso.slice(0, 10);
};

const formatDate = (iso: string): string => iso.slice(0, 10);

// ============================================
// 子组件：Bento 次要公告卡
// ============================================
interface NoticeCardProps {
  item: NoticeItem;
  index: number;
}

const NoticeCard: React.FC<NoticeCardProps> = ({ item, index }) => {
  const style = TYPE_STYLES[item.type];
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        delay: 0.15 + index * 0.05,
        duration: 0.4,
        ease: [0.16, 1, 0.3, 1],
      }}
      whileHover={{ y: -2 }}
      className={`p-4 rounded-2xl bg-white border ${style.border} ${style.hoverBorder} hover:shadow-md transition-all duration-300`}
    >
      <div className="flex items-start justify-between mb-3">
        <div
          className={`w-10 h-10 rounded-xl ${style.iconBg} ${style.iconColor} flex items-center justify-center shrink-0`}
        >
          <item.icon size={20} />
        </div>
        <span className={`${style.badge} text-[10px]`}>{style.label}</span>
      </div>
      <h5 className="text-sm font-bold text-slate-900 font-heading leading-snug">
        {item.title}
      </h5>
      <p className="text-xs text-slate-500 leading-relaxed mt-1.5 line-clamp-3">
        {item.content}
      </p>
      <div className="flex items-center gap-1 mt-3 text-[10px] text-slate-400 font-mono">
        <Clock size={10} />
        {formatRelativeTime(item.timestamp)}
      </div>
    </motion.div>
  );
};

// ============================================
// 主组件
// ============================================
const NoticeModal: React.FC<NoticeModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  noticeVersion = '1.0.0',
  appVersion,
  buildDate,
}) => {
  const [dismissForSession, setDismissForSession] = useState(false);

  // ESC 键关闭
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  // 关闭时重置复选框
  useEffect(() => {
    if (!isOpen) setDismissForSession(false);
  }, [isOpen]);

  const handleConfirm = () => {
    try {
      localStorage.setItem('lastNoticeReadAt', new Date().toISOString());
      localStorage.setItem('lastReadNoticeVersion', noticeVersion);
      if (dismissForSession) {
        sessionStorage.setItem('dismissNoticeThisSession', '1');
      } else {
        sessionStorage.removeItem('dismissNoticeThisSession');
      }
    } catch {
      // localStorage 可能不可用（如隐私模式），静默降级
    }
    onClose();
    onConfirm?.();
  };

  // 拆分主公告与次要公告（版本卡随主应用版本号与构建日期同步）
  const versionText = appVersion || noticeVersion;
  const resolvedNotices = notices.map((item) => (
    item.id === 'system-version'
      ? {
          ...item,
          title: `系统版本 v${versionText}`,
          content: `当前系统版本 v${versionText}${buildDate ? `，构建日期 ${buildDate}` : ''}。集成实时监控、算子流编排与诊断日志分类视图。`,
          ...(buildDate ? { timestamp: `${buildDate}T00:00:00+08:00` } : {}),
        }
      : item
  ));
  const primary = resolvedNotices.find((n) => n.primary) ?? resolvedNotices[0];
  const secondary = resolvedNotices.filter((n) => n.id !== primary.id);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-modal flex items-center justify-center p-4">
          {/* 背景遮罩 */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-md"
          />

          {/* 弹窗主体 */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-2xl bg-white/80 backdrop-blur-2xl rounded-3xl shadow-2xl border border-white/60 overflow-hidden shadow-[0_30px_60px_-15px_rgba(67,56,202,0.35)]"
          >
            {/* ============ Header ============ */}
            <div className="relative px-6 py-5 flex items-center justify-between border-b border-slate-200/60">
              <div className="flex items-center gap-3 min-w-0">
                {/* Logo 方块 */}
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/30 shrink-0">
                  <Bell size={20} />
                </div>

                {/* 标题组 */}
                <div className="min-w-0">
                  <h3 className="font-heading text-lg font-bold text-slate-900 leading-tight">
                    系统公告
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono">
                    System Notification · v{noticeVersion}
                  </p>
                </div>

                {/* 状态徽章 */}
                <motion.span
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2, duration: 0.3 }}
                  className="hidden sm:inline-flex items-center gap-1.5 ml-2 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold border border-emerald-200/60 shrink-0"
                >
                  <motion.span
                    animate={{ scale: [1, 1.4, 1] }}
                    transition={{ repeat: Infinity, duration: 1.8, ease: 'easeInOut' }}
                    className="w-1.5 h-1.5 bg-emerald-500 rounded-full"
                  />
                  {notices.length} 条公告
                </motion.span>
              </div>

              {/* 关闭按钮 */}
              <motion.button
                whileHover={{ rotate: 90 }}
                transition={{ duration: 0.2 }}
                onClick={onClose}
                aria-label="关闭公告"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all shrink-0"
              >
                <X size={18} />
              </motion.button>
            </div>

            {/* ============ Body ============ */}
            <div className="px-6 py-5 max-h-[60vh] overflow-y-auto space-y-4">
              {/* 主公告 Hero 卡 */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="relative overflow-hidden p-6 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-purple-600 shadow-xl shadow-indigo-500/25 text-white"
              >
                {/* 装饰光斑 */}
                <div className="absolute -top-8 -right-8 w-28 h-28 bg-white/15 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-12 -left-8 w-32 h-32 bg-white/10 rounded-full blur-3xl pointer-events-none" />

                <div className="flex items-center gap-4 relative">
                  <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center shrink-0">
                    <primary.icon size={26} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm text-[10px] font-bold tracking-wider text-white uppercase">
                      重要公告 · IMPORTANT
                    </span>
                    <h4 className="text-xl font-black font-heading text-white mt-2">
                      {primary.title}
                    </h4>
                    <p className="text-sm text-white/85 leading-relaxed mt-1.5">
                      {primary.content}
                    </p>
                    <div className="flex items-center gap-3 mt-3 text-[11px] text-white/70 font-mono flex-wrap">
                      <span className="flex items-center gap-1">
                        <Clock size={11} />
                        {formatDate(primary.timestamp)}
                      </span>
                      <span className="flex items-center gap-1">
                        <User size={11} />
                        {primary.publisher ?? 'IPRIS Lab'}
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>

              {/* 次要公告 Bento 网格 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {secondary.map((item, idx) => (
                  <NoticeCard key={item.id} item={item} index={idx} />
                ))}
              </div>
            </div>

            {/* ============ Footer ============ */}
            <div className="px-6 py-4 border-t border-slate-200/60 flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-2 text-xs text-slate-500 cursor-pointer select-none hover:text-slate-700 transition-colors">
                <input
                  type="checkbox"
                  checked={dismissForSession}
                  onChange={(e) => setDismissForSession(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-0 cursor-pointer"
                />
                本次不再提醒
              </label>

              <div className="flex items-center gap-2">
                <button onClick={onClose} className="ds-btn ds-btn-ghost ds-btn-sm">
                  稍后查看
                </button>
                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={handleConfirm}
                  className="ds-btn ds-btn-primary ds-btn-sm flex items-center gap-1.5"
                >
                  我知道了
                  <motion.span
                    whileHover={{ x: 3 }}
                    transition={{ duration: 0.2 }}
                    className="inline-flex"
                  >
                    <ArrowRight size={14} />
                  </motion.span>
                </motion.button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default NoticeModal;
