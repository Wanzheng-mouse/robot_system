import React from 'react';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';

/**
 * 画布内可激活的面板类型。
 *  - messages : 消息中心（4 Tab + 全部已读 + 清空 + 查看全部日志）
 *  - password : 修改密码表单
 *  - logout   : 退出登录二次确认
 *  - about    : 关于面板（v2.1.0 下拉"关于 IPRIS" 入口新增）
 *  - null     : 画布关闭
 */
export type CanvasPanelKey = 'messages' | 'password' | 'logout' | 'about' | null;

interface CentralCanvasProps {
  activePanel: CanvasPanelKey;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * 统一中央画布壳。
 *
 * 职责：
 *  1) 锁定背景遮罩（点击关闭）
 *  2) 提供固定尺寸的居中容器（720×600，内部内容自行滚动）
 *  3) 自管 ESC 关闭
 *  4) 提供右上角统一 X 按钮
 *  5) 统一 z-account-panel (150) 层级
 *
 * 设计意图：用户菜单项（消息中心 / 修改密码 / 退出登录）共用同一画布壳，
 * 任何新增账户类功能只需新增一个 Panel 组件，无需再造 modal 容器。
 */
const CentralCanvas: React.FC<CentralCanvasProps> = ({ activePanel, onClose, children }) => {
  const dialogRef = useDialogFocus<HTMLDivElement>(Boolean(activePanel), onClose);
  const label = activePanel === 'messages' ? '消息中心' : activePanel === 'password' ? '修改密码'
    : activePanel === 'logout' ? '退出登录确认' : '关于 IPRIS';

  return (
    <AnimatePresence>
      {activePanel && (
        <>
          {/* 背景遮罩：点击关闭 */}
          <motion.div
            key="canvas-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-account-panel"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* 画布壳 */}
          <motion.div
            key="canvas-shell"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-account-panel flex items-center justify-center p-4 pointer-events-none"
          >
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-label={label}
              tabIndex={-1}
              className="relative ds-floating-surface
                         w-[720px] max-w-[calc(100vw-32px)]
                         h-[600px] max-h-[calc(100vh-64px)]
                         flex flex-col overflow-hidden pointer-events-auto"
              style={{ boxShadow: '0 24px 60px -12px rgba(15, 23, 42, 0.25)' }}
            >
              {/* 右上角统一关闭按钮 */}
              <button
                type="button"
                data-dialog-close
                onClick={onClose}
                aria-label="关闭"
                className="absolute top-3.5 right-3.5 z-elevated p-1.5 rounded-lg
                           text-slate-400 hover:text-slate-700 hover:bg-slate-100
                           transition-colors"
              >
                <X size={18} />
              </button>

              {children}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

export default CentralCanvas;
