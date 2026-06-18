import { useState, useCallback } from 'react';
import { useMessageCenter } from '../../hooks/useMessageCenter';
import { useToast } from '../Toast';
import { buildTitle } from './format';
import type { LogEntry } from '../../hooks/useLogLogic';

/**
 * 消息中心控制 hook 容器。
 *
 * 历史背景：本文件原为 `<MessageCenter>` 组件（自带 Bell 按钮 + 抽屉），
 * 现已重构为 hook-only 导出，入口从 Header Bell 按钮迁移到用户菜单的"消息中心"项。
 * 保留文件名 MessageCenter.tsx 是为了桥接旧 import 路径；推荐新代码直接
 * `import { useMessageCenterController } from './components/MessageCenter'`。
 */
export interface MessageCenterController {
  isOpen: boolean;
  setOpen: (v: boolean) => void;
  unreadCount: number;
  drawerProps: ReturnType<typeof useMessageCenter>;
}

export const useMessageCenterController = (): MessageCenterController => {
  const [isOpen, setOpen] = useState(false);
  const { warning, error: toastError } = useToast();

  // 新消息副作用：只上 Toast（不启用浏览器原生通知）
  const handleNewUnread = useCallback(
    (entry: LogEntry) => {
      const title = buildTitle(entry);
      const text = `${title}：${entry.message}`;
      if (entry.level === 'error') {
        toastError(text);
      } else if (entry.level === 'warn') {
        warning(text);
      }
    },
    [warning, toastError]
  );

  const drawerProps = useMessageCenter({ isOpen, onNewUnread: handleNewUnread });

  return {
    isOpen,
    setOpen,
    unreadCount: drawerProps.unreadCount,
    drawerProps,
  };
};

// 桥接旧 default 导出，避免外部遗留 `import MessageCenter from '...'`
export default useMessageCenterController;
