import { useCallback, useEffect, useRef } from 'react';

type NotificationType = 'info' | 'success' | 'warning' | 'error';

interface NotificationOptions {
  body?: string;
  icon?: string;
  tag?: string;
  requireInteraction?: boolean;
}

const DEFAULT_ICON = '/favicon.ico';

export const useBrowserNotification = () => {
  const permissionRef = useRef<NotificationPermission | 'default'>('default');

  useEffect(() => {
    permissionRef.current = Notification.permission;
  }, []);

  const requestPermission = useCallback(async () => {
    if (!('Notification' in window)) {
      console.warn('Browser does not support notifications');
      return false;
    }
    const permission = await Notification.requestPermission();
    permissionRef.current = permission;
    return permission === 'granted';
  }, []);

  const showNotification = useCallback((title: string, options: NotificationOptions = {}) => {
    if (!('Notification' in window)) {
      console.warn('Browser does not support notifications');
      return null;
    }

    if (Notification.permission !== 'granted') {
      console.warn('Notification permission not granted');
      return null;
    }

    const notification = new Notification(title, {
      icon: DEFAULT_ICON,
      ...options
    });

    setTimeout(() => notification.close(), 5000);

    return notification;
  }, []);

  const notify = useCallback((type: NotificationType, title: string, body?: string) => {
    const options: NotificationOptions = {
      body,
      tag: `ipris-${type}-${Date.now()}`
    };

    switch (type) {
      case 'success':
        options.requireInteraction = false;
        break;
      case 'error':
        options.requireInteraction = true;
        break;
      default:
        options.requireInteraction = false;
    }

    return showNotification(title, options);
  }, [showNotification]);

  return {
    requestPermission,
    showNotification,
    notify,
    hasPermission: permissionRef.current === 'granted',
    isSupported: 'Notification' in window
  };
};