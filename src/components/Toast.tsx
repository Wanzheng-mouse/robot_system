import React, { createContext, useContext, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, AlertCircle, Info, X, AlertTriangle } from 'lucide-react';

type ToastType = 'success' | 'error' | 'info' | 'warning';

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextType {
  showToast: (type: ToastType, title: string, message?: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastContextType | null>(null);

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
};

const toastConfig = {
  success: { icon: CheckCircle, accent: 'bg-emerald-500', iconColor: 'text-emerald-500' },
  error: { icon: AlertCircle, accent: 'bg-rose-500', iconColor: 'text-rose-500' },
  info: { icon: Info, accent: 'bg-indigo-500', iconColor: 'text-indigo-500' },
  warning: { icon: AlertTriangle, accent: 'bg-amber-500', iconColor: 'text-amber-500' },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const showToast = useCallback((type: ToastType, title: string, message?: string) => {
    const id = Date.now().toString();
    setToasts(prev => [...prev, { id, type, title, message }]);

    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const success = useCallback((message: string) => showToast('success', message), [showToast]);
  const error = useCallback((message: string) => showToast('error', message), [showToast]);
  const warning = useCallback((message: string) => showToast('warning', message), [showToast]);
  const info = useCallback((message: string) => showToast('info', message), [showToast]);

  return (
    <ToastContext.Provider value={{ showToast, success, error, warning, info }}>
      {children}
      <div className="ds-toast-region fixed z-toast flex flex-col gap-2 pointer-events-none">
        <AnimatePresence>
          {toasts.map(toast => {
            const config = toastConfig[toast.type];
            const Icon = config.icon;
            return (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, x: 100, scale: 0.9 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 100, scale: 0.9 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                className="ds-floating-surface pointer-events-auto relative p-4 pr-5 overflow-hidden"
              >
                <span className={`absolute left-0 top-3 bottom-3 w-1 rounded-full ${config.accent}`} />
                <div className="flex items-start gap-3 pl-2">
                  <Icon size={20} className={config.iconColor} />
                  <div className="flex-1">
                    <div role={toast.type === 'error' ? 'alert' : 'status'}>
                      <p className="text-sm font-bold text-slate-800">{toast.title}</p>
                      {toast.message && <p className="text-xs text-slate-500 mt-0.5">{toast.message}</p>}
                    </div>
                  </div>
                  <button onClick={() => dismissToast(toast.id)} aria-label="关闭通知" className="text-slate-400 hover:text-slate-600">
                    <X size={16} />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};
