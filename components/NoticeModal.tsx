
import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Info, X, ShieldCheck, Cpu, MessageSquare } from 'lucide-react';

interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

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
            className="relative w-full max-w-lg bg-white rounded-[2.5rem] shadow-2xl overflow-hidden border border-slate-100"
          >
            {/* Header with Gradient */}
            <div className="h-32 bg-gradient-to-br from-indigo-600 to-violet-700 p-8 flex items-end relative">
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
                  <h3 className="text-xl font-black text-white tracking-tight">系统公告</h3>
                  <p className="text-white/60 text-xs font-medium uppercase tracking-widest mt-0.5">System Notification</p>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="p-8 space-y-6">
              <div className="space-y-4">
                <div className="flex items-start gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-100 group hover:bg-white hover:shadow-md transition-all duration-300">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
                    <ShieldCheck size={20} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-800">实验室归属</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">本系统隶属于济南大学 IPRIS 实验室，受相关知识产权保护。</p>
                  </div>
                </div>

                <div className="flex items-start gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-100 group hover:bg-white hover:shadow-md transition-all duration-300">
                  <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                    <Cpu size={20} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-800">设备型号</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">本系统当前连接并控制的机械臂型号为：<span className="font-bold text-slate-700">法奥 (FR) 协作机械臂</span>。</p>
                  </div>
                </div>

                <div className="flex items-start gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-100 group hover:bg-white hover:shadow-md transition-all duration-300">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600 shrink-0">
                    <MessageSquare size={20} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-800">技术支持</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">如有任何操作疑问、系统故障或技术合作需求，请联系实验室相关负责人。</p>
                  </div>
                </div>
              </div>

              <button
                onClick={onClose}
                className="w-full py-4 bg-slate-900 text-white rounded-2xl font-bold hover:bg-slate-800 transition-all shadow-lg shadow-slate-200 active:scale-[0.98]"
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
