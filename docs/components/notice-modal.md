# NoticeModal 组件

## 一、概述

系统公告弹窗组件，在用户首次登录成功后显示。公告内容通过数据驱动的方式渲染，支持 7 种不同类型的公告项。

**文件位置**：`components/NoticeModal.tsx`

**依赖组件**：无

**依赖 hooks**：无

---

## 二、Props 接口

```typescript
interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| isOpen | `boolean` | 是否显示弹窗 |
| onClose | `() => void` | 关闭弹窗的回调 |

---

## 三、公告数据模型

```typescript
interface NoticeItem {
  icon: React.ElementType;      // Lucide 图标组件
  iconBg: string;                // 图标背景色类名
  iconColor: string;              // 图标颜色类名
  title: string;                  // 公告标题
  content: string;               // 公告内容
}
```

### 3.1 当前公告内容

| 标题 | 图标 | 说明 |
|------|------|------|
| 实验室归属 | ShieldCheck | 本系统隶属于济南大学 IPRIS 实验室 |
| 设备型号 | Cpu | 当前连接的法奥 (FR) 协作机械臂 |
| 系统版本 | Code | v1.0.0，构建时间 2026-05-29 |
| 安全须知 | Lock | 账号安全、操作安全提醒 |
| 操作提醒 | AlertTriangle | 紧急情况可点击"急停"按钮 |
| 维护模式 | Wrench | 维护模式下可跳过安全限制 |
| 技术支持 | MessageSquare | 联系实验室负责人 |

---

## 四、UI/UX 设计

### 4.1 布局结构

```
┌────────────────────────────────────────────────────────────┐
│                    Header (渐变背景)                         │
│  ┌──────────────────────────────────────────────────────┐│
│  │ [Info Icon]  系统公告                                 ││
│  │              System Notification                     ││
│  │                                              [X]     ││
│  └──────────────────────────────────────────────────────┘│
├────────────────────────────────────────────────────────────┤
│                    Body (可滚动)                            │
│  ┌──────────────────────────────────────────────────────┐│
│  │ [图标] 标题                    │                    ││
│  │       内容...                   │                    ││
│  ├──────────────────────────────────────────────────────┤│
│  │ [图标] 标题                    │                    ││
│  │       内容...                   │                    ││
│  │ ...                                                    ││
│  └──────────────────────────────────────────────────────┘│
│  [我知道了]                                                │
└────────────────────────────────────────────────────────────┘
```

### 4.2 尺寸规格

| 元素 | 规格 |
|------|------|
| Modal 宽度 | `max-w-xl` (36rem) |
| Header 高度 | `h-36` (9rem) |
| Header 渐变 | `from-indigo-500 to-violet-500` |
| 标题字体 | `text-2xl font-black` |
| 副标题字体 | `text-sm text-white/70` |
| 图标尺寸 | `w-11 h-11` |
| 公告卡片内边距 | `p-4.5` |
| 公告标题 | `text-base font-bold` |
| 公告内容 | `text-sm text-slate-500` |

---

## 五、动画实现

### 5.1 弹窗动画

```tsx
<motion.div
  initial={{ opacity: 0, scale: 0.9, y: 20 }}
  animate={{ opacity: 1, scale: 1, y: 0 }}
  exit={{ opacity: 0, scale: 0.9, y: 20 }}
>
```

- 入场：opacity 0→1, scale 0.9→1, y 20→0
- 退场：反向动画

### 5.2 背景动画

```tsx
<motion.div
  initial={{ opacity: 0 }}
  animate={{ opacity: 1 }}
  exit={{ opacity: 0 }}
  onClick={onClose}
  className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
/>
```

点击背景可关闭弹窗。

---

## 六、注意事项

### 6.1 数据驱动

公告内容完全由 `notices` 数组驱动，添加/修改公告只需修改数据数组。

### 6.2 图标渲染

```tsx
<notice.icon size={20} />
```

动态渲染 Lucide 图标，注意需要使用 `<notice.icon />` 而不是 `<Icon />`。

### 6.3 内容高度

```tsx
max-h-[65vh] overflow-y-auto
```

内容区最大高度 65vh，超出后可滚动。

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | 父组件，管理 `showNotice` 状态 |
| types.ts | `types.ts` | 相关类型定义 |