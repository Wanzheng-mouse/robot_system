# NoticeModal 组件

## 一、概述

系统公告弹窗组件，在用户首次登录成功后或侧边栏公告按钮触发时显示。公告内容通过数据驱动渲染，采用 **Glassmorphism + Bento Grid** 双层结构（1 张 Hero 主公告 + 6 张 Bento 次要卡），与项目主色（Indigo/Violet 渐变）保持一致。

支持未读/已读状态机（`localStorage` + 版本号）、"本次不再提醒"复选框、ESC 键关闭、点击外部关闭等交互。

**文件位置**：`components/NoticeModal.tsx`

**版本**：v1.0.0（2026-05-29 重做版）

---

## 二、Props 接口

```typescript
interface NoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void;        // 用户点"我知道了"时的回调（用于更新未读状态）
  noticeVersion?: string;         // 公告数据版本号，默认 '1.0.0'
}
```

| 属性 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `isOpen` | `boolean` | 是 | 是否显示弹窗 |
| `onClose` | `() => void` | 是 | 关闭弹窗的回调 |
| `onConfirm` | `() => void` | 否 | 用户点"我知道了"时触发；通常用于更新上层 `lastReadNotice` 状态 |
| `noticeVersion` | `string` | 否 | 公告数据版本号；点击确认后写入 `localStorage` |

---

## 三、公告数据模型

```typescript
type NoticeType = 'security' | 'urgent' | 'update' | 'info' | 'success';

interface NoticeItem {
  id: string;                 // 唯一标识（用作 key）
  type: NoticeType;           // 决定配色与徽章
  icon: LucideIcon;           // Lucide 图标组件
  title: string;              // 公告标题
  content: string;            // 公告内容
  timestamp: string;          // ISO 字符串，如 '2026-05-29T09:00:00+08:00'
  publisher?: string;         // 发布者，如 'IPRIS Lab' / 'System'
  primary?: boolean;          // 标记为顶部主公告（每批只渲染 1 张）
}
```

### 3.1 当前公告内容（7 条）

| ID | 标题 | type | 图标 | primary | 备注 |
|---|---|---|---|---|---|
| `security-guideline` | 安全须知 | `security` | Lock | ✅ | **主公告（Hero 卡）** |
| `emergency-stop` | 操作提醒：急停按钮 | `urgent` | AlertTriangle | — | 急停使用 |
| `system-version` | 系统版本 v1.0.0 | `update` | Code | — | 版本说明 |
| `maintenance-mode` | 维护模式 | `success` | Wrench | — | 维护语义 |
| `robot-model` | 设备型号 | `info` | Cpu | — | 法奥协作机械臂 |
| `lab-affiliation` | 实验室归属 | `info` | ShieldCheck | — | IPRIS 实验室 |
| `tech-support` | 技术支持 | `info` | MessageSquare | — | 联系方式 |

---

## 四、UI/UX 设计

### 4.1 布局结构（Bento Grid 双层）

```
┌──────────────────────────────────────────────────────────┐
│ Header (1 行)                                              │
│ [Bell] 系统公告                              [在线 N 条] [X] │
├──────────────────────────────────────────────────────────┤
│ Body (可滚动, max-h-[60vh])                                │
│  ┌────────────────────────────────────────────────────┐  │
│  │  [Lock] 重要公告·IMPORTANT                            │  │
│  │        安全须知                                         │  │
│  │        内容...                                          │  │
│  │        📅 2026-05-29  👤 IPRIS Lab                     │  │
│  └────────────────────────────────────────────────────┘  │
│  ┌─────────┐  ┌─────────┐  ┌─────────┐                  │
│  │ 紧急卡   │  │ 更新卡   │  │ 维护卡   │                  │
│  │ ⚠️      │  │ 💻      │  │ 🔧      │                  │
│  └─────────┘  └─────────┘  └─────────┘                  │
│  ┌─────────┐  ┌─────────┐  ┌─────────┐                  │
│  │ 设备卡   │  │ 归属卡   │  │ 技术卡   │                  │
│  └─────────┘  └─────────┘  └─────────┘                  │
├──────────────────────────────────────────────────────────┤
│ Footer (border-top)                                        │
│ ☐ 本次不再提醒                  [稍后查看] [我知道了 →]    │
└──────────────────────────────────────────────────────────┘
```

### 4.2 尺寸规格

| 元素 | 规格 |
|---|---|
| Modal 宽度 | `max-w-2xl` (42rem / 672px) |
| 容器圆角 | `rounded-3xl` (32px) |
| 容器背景 | `bg-white/80 backdrop-blur-2xl` |
| 容器阴影 | `shadow-2xl` + 紫光晕 `shadow-[0_30px_60px_-15px_rgba(67,56,202,0.35)]` |
| Header 高度 | `py-5` (~52px)，1 行横排 |
| Header Logo | `w-10 h-10 rounded-xl` + Indigo→Violet 渐变 |
| 状态徽章 | `bg-emerald-50` + 脉冲点动画（`scale [1, 1.4, 1]`，周期 1.8s）|
| 主公告卡 | `rounded-2xl` + Indigo→Violet→Purple 三段渐变 + 装饰光斑 |
| 主公告图标 | `w-14 h-14` + `bg-white/20 backdrop-blur-md` |
| 次要卡网格 | `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3` |
| 次要卡圆角 | `rounded-2xl` |
| 次要卡图标 | `w-10 h-10` + 类型色背景 |
| 关闭按钮 | `w-9 h-9` + hover 旋转 90°（200ms） |
| Footer 按钮 | `ds-btn ds-btn-primary/ghost ds-btn-sm`（项目已有类） |

### 4.3 5 种 type 配色规范

| type | 中文 | 边框 | 图标 | 徽章类 | 用途 |
|---|---|---|---|---|---|
| `security` | 安全 | `border-rose-200` | `bg-rose-50 text-rose-600` | `ds-badge-danger` | 安全须知 |
| `urgent` | 紧急 | `border-amber-200` | `bg-amber-50 text-amber-600` | `ds-badge-warning` | 急停、操作 |
| `update` | 更新 | `border-sky-200` | `bg-sky-50 text-sky-600` | `ds-badge-info` | 版本说明 |
| `info` | 提示 | `border-indigo-200` | `bg-indigo-50 text-indigo-600` | `ds-badge-primary` | 默认信息 |
| `success` | 维护 | `border-emerald-200` | `bg-emerald-50 text-emerald-600` | `ds-badge-success` | 维护模式 |

### 4.4 未读/已读状态机

```
首次访问 (lastReadNotice = null)
       ↓
   公告弹窗弹出 → 用户点"我知道了"
       ↓
   localStorage.setItem('lastReadNoticeVersion', '1.0.0')
   lastReadNotice = '1.0.0' (App.tsx state)
       ↓
   hasUnreadNotice = false → 侧边栏红点消失
       ↓
   后续刷新页面 → 弹窗不自动弹、红点不亮
       ↓
   管理员修改 NOTICE_VERSION 字符串 → '1.0.1'
       ↓
   lastReadNotice ('1.0.0') !== NOTICE_VERSION ('1.0.1')
       ↓
   hasUnreadNotice = true → 红点亮起 + 弹窗自动弹
```

**localStorage 字段**：
- `lastReadNoticeVersion: string` — 上次已读的公告版本号
- `lastNoticeReadAt: string` — 上次已读时间（ISO）

**sessionStorage 字段**：
- `dismissNoticeThisSession: '1'` — 用户在 Footer 勾选了"本次不再提醒"

---

## 五、动画实现

### 5.1 弹窗主体（替换原 0.9 缩放为 0.95）

```tsx
<motion.div
  initial={{ opacity: 0, scale: 0.95, y: 20 }}
  animate={{ opacity: 1, scale: 1, y: 0 }}
  exit={{ opacity: 0, scale: 0.95, y: 20 }}
  transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
>
```

- 入场：opacity 0→1, scale 0.95→1, y 20→0，duration 0.35s
- 退场：反向动画
- 缓动：`[0.16, 1, 0.3, 1]`（更柔顺的 ease-out-expo）

### 5.2 背景遮罩

```tsx
<motion.div
  initial={{ opacity: 0 }}
  animate={{ opacity: 1 }}
  exit={{ opacity: 0 }}
  transition={{ duration: 0.25 }}
  onClick={onClose}
  className="absolute inset-0 bg-slate-900/40 backdrop-blur-md"
/>
```

透明度从原 60% 降至 40%，配合 `backdrop-blur-2xl` 主体形成更强的玻璃对比。

### 5.3 卡片 Stagger 入场

主公告 + 6 张次要卡依次入场（共用总时长约 0.55s）：

| 元素 | delay | duration |
|---|---|---|
| 主公告 Hero 卡 | 0.10s | 0.40s |
| 次要卡 #0 | 0.15s | 0.40s |
| 次要卡 #1 | 0.20s | 0.40s |
| 次要卡 #2 | 0.25s | 0.40s |
| 次要卡 #3 | 0.30s | 0.40s |
| 次要卡 #4 | 0.35s | 0.40s |
| 次要卡 #5 | 0.40s | 0.40s |
| 状态徽章 | 0.20s | 0.30s |

### 5.4 微动效

- **次要卡 hover**：`whileHover={{ y: -2 }}`（上浮 2px）+ 边框换色 + 阴影加深
- **关闭按钮 hover**：`whileHover={{ rotate: 90 }}`（旋转 90°，200ms）
- **状态徽章脉冲点**：`animate={{ scale: [1, 1.4, 1] }}`，周期 1.8s，无限循环
- **确认按钮箭头**：`whileHover={{ x: 3 }}`（箭头右移 3px）

### 5.5 键盘交互

- `ESC` 键关闭（`useEffect` 监听 `keydown`）

### 5.6 prefers-reduced-motion

项目全局规则已在 `index.css:444` 启用。Framer Motion 自动尊重该媒体查询，卡片会跳过 stagger 直接呈现。

---

## 六、注意事项

### 6.1 添加/修改公告

只需修改 `notices` 数组（第 50-115 行）。`primary: true` 标记的那一条会渲染为顶部 Hero 卡，每批仅一张。

### 6.2 图标渲染

```tsx
<item.icon size={20} />  // 次要卡
<primary.icon size={26} />  // 主公告卡
```

动态渲染 Lucide 图标，使用 `<item.icon />` 而不是 `<Icon />`。

### 6.3 修改版本号触发重弹

修改 `App.tsx` 中的 `NOTICE_VERSION` 常量即可让所有用户重新看到公告（红点亮起 + 弹窗自动弹）。

### 6.4 内容高度

```tsx
max-h-[60vh] overflow-y-auto
```

内容区最大高度 60vh，超出后可滚动。滚动条使用项目已有的 `::-webkit-scrollbar` 样式（4px 宽，圆角拇指）。

### 6.5 数据降级

`handleConfirm` 内部用 try/catch 包裹 localStorage 调用，在隐私模式或存储被禁用时静默降级，不影响基本关闭行为。

### 6.6 可访问性

- 关闭按钮带 `aria-label="关闭公告"`
- 复选框带 `focus:ring-2 focus:ring-indigo-500`
- 所有按钮支持键盘焦点（`:focus-visible` 全局规则已在 `index.css:232` 启用）
- 文字对比度：主标题 `text-slate-900` on white > 15:1（AAA），描述 `text-slate-500` > 4.6:1（AA）

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|---|---|---|
| `App.tsx` | `App.tsx` | 父组件，管理 `showNotice` + `lastReadNotice` 状态 + `NOTICE_VERSION` |
| `Sidebar.tsx` | `components/Sidebar.tsx` | 接收 `hasUnreadNotice` prop 控制红点 |
| `index.css` | `index.css` | 设计系统（CSS 变量 + `ds-btn` / `ds-badge-*` 工具类） |
| `types.ts` | `types.ts` | 全局类型（NoticeItem 当前为局部定义，未导出） |

---

## 八、变更历史

| 版本 | 日期 | 变更 |
|---|---|---|
| v1.0.0 | 2026-05-29 | 初版（简单列表 + 渐变 Header） |
| v1.0.0-redesign | 2026-05-29 | 重做：Glassmorphism + Bento Grid，5 种 type 配色，Hero 主公告 + 6 张 Bento 次要卡，未读/已读状态机，"本次不再提醒"复选框，ESC 关闭 |
