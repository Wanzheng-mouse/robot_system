
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Info, X, ShieldCheck, Cpu, MessageSquare, Code, Lock, AlertTriangle, Wrench } from 'lucide-react';

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NoticeItem {
  icon: React.ElementType;
  iconBg: string;
  iconColor: string;
  title: string;
  content: string;
}

const notices: NoticeItem[] = [
  {
    icon: ShieldCheck,
    iconBg: 'bg-indigo-50',
    iconColor: 'text-indigo-600',
    title: '实验室归属',
    content: '本系统隶属于济南大学 IPRIS 实验室，受相关知识产权保护。'
  },
  {
    icon: Cpu,
    iconBg: 'bg-emerald-50',
    iconColor: 'text-emerald-600',
    title: '设备型号',
    content: '本系统当前连接并控制的机械臂型号为：法奥 (FR) 协作机械臂。'
  },
  {
    icon: Code,
    iconBg: 'bg-blue-50',
    iconColor: 'text-blue-600',
    title: '系统版本',
    content: '当前系统版本 v1.0.0，构建时间 2026-05-29。'
  },
  {
    icon: Lock,
    iconBg: 'bg-rose-50',
    iconColor: 'text-rose-600',
    title: '安全须知',
    content: '请勿将账号信息泄露给他人；操作机械臂前请确认周围环境安全。'
  },
  {
    icon: AlertTriangle,
    iconBg: 'bg-amber-50',
    iconColor: 'text-amber-600',
    title: '操作提醒',
    content: '紧急情况下可点击"急停"按钮立即停止机械臂所有运动。'
  },
  {
    icon: Wrench,
    iconBg: 'bg-violet-50',
    iconColor: 'text-violet-600',
    title: '维护模式',
    content: '维护模式下可跳过安全限制进行调试，仅限授权人员操作。'
  },
  {
    icon: MessageSquare,
    iconBg: 'bg-slate-50',
    iconColor: 'text-slate-600',
    title: '技术支持',
    content: '如有任何操作疑问、系统故障或技术合作需求，请联系实验室相关负责人。'
  }
];

const NoticeModal: React.FC<NoticeModalProps> = ({ isOpen, onClose }) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
          />

          {/* Modal Content */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            className="relative w-full max-w-xl bg-white rounded-[2rem] shadow-xl overflow-hidden border border-slate-100"
          >
            {/* Header with Gradient */}
            <div className="h-36 bg-gradient-to-br from-indigo-500 to-violet-500 p-8 flex items-end relative">
              <div className="absolute top-6 right-6">
                <button
                  onClick={onClose}
                  className="p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-white/20 backdrop-blur-md rounded-2xl flex items-center justify-center text-white">
                  <Info size={24} />
                </div>
                <div>
                  <h3 className="text-2xl font-black text-white tracking-tight">系统公告</h3>
                  <p className="text-white/70 text-sm font-medium">System Notification</p>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="p-8 space-y-6 max-h-[65vh] overflow-y-auto">
              <div className="space-y-4">
                {notices.map((notice, idx) => (
                  <div key={idx} className="flex items-start gap-4 p-4.5 rounded-2xl bg-slate-50 border border-slate-100 group hover:bg-white hover:shadow-md transition-all duration-300">
                    <div className={`w-11 h-11 rounded-xl ${notice.iconBg} flex items-center justify-center ${notice.iconColor} shrink-0`}>
                      <notice.icon size={20} />
                    </div>
                    <div>
                      <h4 className="text-base font-bold text-slate-700">{notice.title}</h4>
                      <p className="text-sm text-slate-500 mt-1 leading-relaxed">{notice.content}</p>
                    </div>
                  </div>
                ))}
              </div>

              <button
                onClick={onClose}
                className="w-full py-3.5 bg-slate-800 text-white rounded-xl font-semibold text-sm hover:bg-slate-700 transition-colors shadow-sm"
              >
                我知道了
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default NoticeModal;
