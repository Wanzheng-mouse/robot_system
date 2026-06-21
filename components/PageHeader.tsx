import React from 'react';
import { motion } from 'framer-motion';

interface PageHeaderProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon?: React.ComponentType<any>;
  eyebrow?: string;     // 顶部小标签
  title: string;        // H1
  subtitle?: string;    // 副标题
}

/**
 * 页面级 H1 + 副标题组件（V1.1 视觉统一）
 *
 * 约束（保守）：
 * - 仅视觉占位，不引入新功能/工具栏
 * - 与其他 4 个主界面保持 H1 风格一致
 */
const PageHeader: React.FC<PageHeaderProps> = ({ icon: Icon, eyebrow, title, subtitle }) => (
  <motion.div
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.25 }}
    className="flex items-end justify-between"
  >
    <div>
      {eyebrow && (
        <div className="flex items-center gap-2 mb-2">
          {Icon && <Icon size={16} style={{ color: 'var(--primary)' }} />}
          <span className="text-[11px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500">
            {eyebrow}
          </span>
        </div>
      )}
      <h1 className="text-3xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
        {title}
      </h1>
      {subtitle && (
        <p className="text-sm text-slate-400 dark:text-slate-500 mt-1.5 leading-relaxed">
          {subtitle}
        </p>
      )}
    </div>
  </motion.div>
);

export default PageHeader;