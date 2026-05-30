# Toast 组件

## 一、概述

Toast 通知组件，提供成功、错误、警告、信息四种快捷提示方法。基于 React Context 实现全局状态管理。

**文件位置**：`components/Toast.tsx`

---

## 二、类型定义

```typescript
type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastContextType {
  showToast: (type: ToastType, title: string, message?: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
  info: (message: string) => void;
}
```

---

## 三、快捷方法

| 方法 | 说明 | 用法 |
|------|------|------|
| `success(message)` | 显示成功提示 | `toast.success('操作成功')` |
| `error(message)` | 显示错误提示 | `toast.error('操作失败')` |
| `warning(message)` | 显示警告提示 | `toast.warning('请注意')` |
| `info(message)` | 显示信息提示 | `toast.info('提示内容')` |

---

## 四、使用方式

```typescript
// 1. 在组件中使用 useToast hook
import { useToast } from './Toast';

const MyComponent = () => {
  const toast = useToast();

  const handleClick = () => {
    toast.success('保存成功');
    toast.error('网络异常');
    toast.warning('操作需谨慎');
    toast.info('系统提示');
  };
};

// 2. 在 App.tsx 中包裹 ToastProvider
<ToastProvider>
  <App />
</ToastProvider>
```

---

## 五、主题配置

Toast 使用系统 CSS 变量定义的颜色：

| 类型 | CSS 变量 | 默认色 |
|------|----------|--------|
| success | `var(--success)` | 翠绿色 |
| error | `var(--danger)` | 红色 |
| warning | `var(--warning)` | 琥珀色 |
| info | `var(--accent)` | 蓝色 |

---

## 六、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | ToastProvider 包裹位置 |
| types.ts | `types.ts` | ToastType 类型定义 |