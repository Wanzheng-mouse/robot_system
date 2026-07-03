import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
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

type NoticeType = 'security' | 'urgent' | 'update' | 'info' | 'success';

interface NoticeItem {
  id: string;
  type: NoticeType;
  icon: LucideIcon;
  title: string;
  content: string;
  timestamp: string;
  publisher?: string;
  primary?: boolean;
}

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  noticeVersion?: string;
}

interface TypeStyle {
  border: string;
  hoverBorder: string;
  iconBg: string;
  iconColor: string;
  badge: string;
  labelKey: string;
}

const TYPE_STYLES: Record<NoticeType, TypeStyle> = {
  security: {
    border: 'border-rose-200',
    hoverBorder: 'hover:border-rose-300',
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-600',
    badge: 'ds-badge-danger',
    labelKey: 'notice.types.security',
  },
  urgent: {
    border: 'border-amber-200',
    hoverBorder: 'hover:border-amber-300',
    iconBg: 'bg-amber-50',
    iconColor: 'text-amber-600',
    badge: 'ds-badge-warning',
    labelKey: 'notice.types.urgent',
  },
  update: {
    border: 'border-sky-200',
    hoverBorder: 'hover:border-sky-300',
    iconBg: 'bg-sky-50',
    iconColor: 'text-sky-600',
    badge: 'ds-badge-info',
    labelKey: 'notice.types.update',
  },
  info: {
    border: 'border-indigo-200',
    hoverBorder: 'hover:border-indigo-300',
    iconBg: 'bg-indigo-50',
    iconColor: 'text-indigo-600',
    badge: 'ds-badge-primary',
    labelKey: 'notice.types.info',
  },
  success: {
    border: 'border-emerald-200',
    hoverBorder: 'hover:border-emerald-300',
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-600',
    badge: 'ds-badge-success',
    labelKey: 'notice.types.success',
  },
};

const formatDate = (iso: string): string => iso.slice(0, 10);

const formatRelativeTime = (
  iso: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string => {
  const diff = Date.now() - new Date(iso).getTime();

  if (Number.isNaN(diff)) {
    return iso.slice(0, 10);
  }

  const min = Math.floor(diff / 60_000);
  const hr = Math.floor(diff / 3_600_000);
  const day = Math.floor(diff / 86_400_000);

  if (min < 1) {
    return t('notice.time.justNow');
  }

  if (hr < 1) {
    return t('notice.time.minutesAgo', { count: min });
  }

  if (day < 1) {
    return t('notice.time.hoursAgo', { count: hr });
  }

  if (day < 7) {
    return t('notice.time.daysAgo', { count: day });
  }

  return iso.slice(0, 10);
};

interface NoticeCardProps {
  item: NoticeItem;
  index: number;
}

const NoticeCard: React.FC<NoticeCardProps> = ({ item, index }) => {
  const { t } = useTranslation();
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
      className={`min-w-0 overflow-hidden p-4 rounded-2xl bg-white border ${style.border} ${style.hoverBorder} hover:shadow-md transition-all duration-300`}
    >
      <div className="flex items-start justify-between gap-2 mb-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl ${style.iconBg} ${style.iconColor} flex items-center justify-center shrink-0`}
        >
          <item.icon size={20} />
        </div>

        <span
          title={t(style.labelKey)}
          className={`${style.badge} max-w-[96px] truncate text-[10px] shrink-0`}
        >
          {t(style.labelKey)}
        </span>
      </div>

      <h5
        title={item.title}
        className="text-sm font-bold text-slate-900 font-heading leading-snug line-clamp-2 break-words"
      >
        {item.title}
      </h5>

      <p
        title={item.content}
        className="text-xs text-slate-500 leading-relaxed mt-1.5 line-clamp-3 break-words"
      >
        {item.content}
      </p>

      <div className="flex items-center gap-1 mt-3 text-[10px] text-slate-400 font-mono min-w-0">
        <Clock size={10} className="shrink-0" />
        <span className="truncate">
          {formatRelativeTime(item.timestamp, t)}
        </span>
      </div>
    </motion.div>
  );
};

const NoticeModal: React.FC<NoticeModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  noticeVersion = '1.0.0',
}) => {
  const { t } = useTranslation();
  const [dismissForSession, setDismissForSession] = useState(false);

  const notices: NoticeItem[] = [
    {
      id: 'security-guideline',
      type: 'security',
      icon: Lock,
      title: t('notice.items.securityGuideline.title'),
      content: t('notice.items.securityGuideline.content'),
      timestamp: '2026-05-29T09:00:00+08:00',
      publisher: 'IPRIS Lab',
      primary: true,
    },
    {
      id: 'emergency-stop',
      type: 'urgent',
      icon: AlertTriangle,
      title: t('notice.items.emergencyStop.title'),
      content: t('notice.items.emergencyStop.content'),
      timestamp: '2026-05-29T09:10:00+08:00',
      publisher: 'IPRIS Lab',
    },
    {
      id: 'system-version',
      type: 'update',
      icon: Code,
      title: t('notice.items.systemVersion.title'),
      content: t('notice.items.systemVersion.content'),
      timestamp: '2026-05-29T08:30:00+08:00',
      publisher: 'System',
    },
    {
      id: 'maintenance-mode',
      type: 'success',
      icon: Wrench,
      title: t('notice.items.maintenanceMode.title'),
      content: t('notice.items.maintenanceMode.content'),
      timestamp: '2026-05-28T17:20:00+08:00',
      publisher: 'IPRIS Lab',
    },
    {
      id: 'robot-model',
      type: 'info',
      icon: Cpu,
      title: t('notice.items.robotModel.title'),
      content: t('notice.items.robotModel.content'),
      timestamp: '2026-05-28T10:00:00+08:00',
      publisher: 'System',
    },
    {
      id: 'lab-affiliation',
      type: 'info',
      icon: ShieldCheck,
      title: t('notice.items.labAffiliation.title'),
      content: t('notice.items.labAffiliation.content'),
      timestamp: '2026-05-27T15:00:00+08:00',
      publisher: 'IPRIS Lab',
    },
    {
      id: 'tech-support',
      type: 'info',
      icon: MessageSquare,
      title: t('notice.items.techSupport.title'),
      content: t('notice.items.techSupport.content'),
      timestamp: '2026-05-26T11:30:00+08:00',
      publisher: 'IPRIS Lab',
    },
  ];

  useEffect(() => {
    if (!isOpen) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKey);

    return () => {
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setDismissForSession(false);
    }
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
      // localStorage/sessionStorage may be unavailable in private mode.
    }

    onClose();
    onConfirm?.();
  };

  const primary = notices.find((n) => n.primary) ?? notices[0];
  const secondary = notices.filter((n) => n.id !== primary.id);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-modal flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-md"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-2xl bg-white/80 backdrop-blur-2xl rounded-3xl shadow-2xl border border-white/60 overflow-hidden shadow-[0_30px_60px_-15px_rgba(67,56,202,0.35)]"
          >
            <div className="relative px-6 py-5 flex items-center justify-between gap-3 border-b border-slate-200/60 min-w-0">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/30 shrink-0">
                  <Bell size={20} />
                </div>

                <div className="min-w-0">
                  <h3
                    title={t('notice.header.title')}
                    className="font-heading text-lg font-bold text-slate-900 leading-tight truncate"
                  >
                    {t('notice.header.title')}
                  </h3>

                  <p
                    title={`${t('notice.header.subtitle')} · v${noticeVersion}`}
                    className="text-xs text-slate-500 mt-0.5 font-mono truncate"
                  >
                    {t('notice.header.subtitle')} · v{noticeVersion}
                  </p>
                </div>

                <motion.span
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2, duration: 0.3 }}
                  title={t('notice.header.count', { count: notices.length })}
                  className="hidden sm:inline-flex items-center gap-1.5 ml-2 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold border border-emerald-200/60 shrink-0 max-w-[120px]"
                >
                  <motion.span
                    animate={{ scale: [1, 1.4, 1] }}
                    transition={{
                      repeat: Infinity,
                      duration: 1.8,
                      ease: 'easeInOut',
                    }}
                    className="w-1.5 h-1.5 bg-emerald-500 rounded-full shrink-0"
                  />

                  <span className="truncate">
                    {t('notice.header.count', { count: notices.length })}
                  </span>
                </motion.span>
              </div>

              <motion.button
                whileHover={{ rotate: 90 }}
                transition={{ duration: 0.2 }}
                onClick={onClose}
                aria-label={t('notice.header.close')}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all shrink-0"
              >
                <X size={18} />
              </motion.button>
            </div>

            <div className="px-6 py-5 max-h-[60vh] overflow-y-auto space-y-4">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  delay: 0.1,
                  duration: 0.4,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="relative overflow-hidden p-6 rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-500 to-purple-600 shadow-xl shadow-indigo-500/25 text-white"
              >
                <div className="absolute -top-8 -right-8 w-28 h-28 bg-white/15 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-12 -left-8 w-32 h-32 bg-white/10 rounded-full blur-3xl pointer-events-none" />

                <div className="flex items-center gap-4 relative min-w-0">
                  <div className="w-14 h-14 rounded-2xl bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center shrink-0">
                    <primary.icon size={26} />
                  </div>

                  <div className="flex-1 min-w-0">
                    <span
                      title={t('notice.hero.important')}
                      className="inline-flex max-w-full items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-sm text-[10px] font-bold tracking-wider text-white uppercase"
                    >
                      <span className="truncate">
                        {t('notice.hero.important')}
                      </span>
                    </span>

                    <h4
                      title={primary.title}
                      className="text-xl font-black font-heading text-white mt-2 leading-tight break-words"
                    >
                      {primary.title}
                    </h4>

                    <p
                      title={primary.content}
                      className="text-sm text-white/85 leading-relaxed mt-1.5 break-words"
                    >
                      {primary.content}
                    </p>

                    <div className="flex items-center gap-3 mt-3 text-[11px] text-white/70 font-mono flex-wrap min-w-0">
                      <span className="flex items-center gap-1 min-w-0">
                        <Clock size={11} className="shrink-0" />
                        <span className="truncate">
                          {formatDate(primary.timestamp)}
                        </span>
                      </span>

                      <span className="flex items-center gap-1 min-w-0">
                        <User size={11} className="shrink-0" />
                        <span className="truncate">
                          {primary.publisher ?? t('notice.fallback.publisher')}
                        </span>
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {secondary.map((item, idx) => (
                  <NoticeCard key={item.id} item={item} index={idx} />
                ))}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200/60 flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-2 text-xs text-slate-500 cursor-pointer select-none hover:text-slate-700 transition-colors min-w-0">
                <input
                  type="checkbox"
                  checked={dismissForSession}
                  onChange={(e) => setDismissForSession(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-0 cursor-pointer shrink-0"
                />

                <span
                  title={t('notice.actions.dismissForSession')}
                  className="truncate"
                >
                  {t('notice.actions.dismissForSession')}
                </span>
              </label>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={onClose}
                  className="ds-btn ds-btn-ghost ds-btn-sm max-w-[120px]"
                  title={t('notice.actions.viewLater')}
                >
                  <span className="truncate">
                    {t('notice.actions.viewLater')}
                  </span>
                </button>

                <motion.button
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={handleConfirm}
                  className="ds-btn ds-btn-primary ds-btn-sm flex items-center gap-1.5 max-w-[140px]"
                  title={t('notice.actions.acknowledge')}
                >
                  <span className="truncate">
                    {t('notice.actions.acknowledge')}
                  </span>

                  <motion.span
                    whileHover={{ x: 3 }}
                    transition={{ duration: 0.2 }}
                    className="inline-flex shrink-0"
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