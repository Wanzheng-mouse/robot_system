# CentralCanvas 中央画布组件

## 一、概述

Header 右上角"系统管理员"用户菜单触发的 **3 类弹层（消息中心 / 修改密码 / 退出登录）共用同一画布壳**。通过统一的位置、尺寸、关闭方式、动画曲线，解决 v1.x 时代 3 个组件"位置零散、尺寸不一、关闭行为不一致"的体验割裂。

**设计目标**：
- ✅ 用户菜单 → 画布：路径统一、位置统一、尺寸统一、关闭方式统一
- ✅ 消息中心补全 X 关闭按钮（v1.1.0 缺失）
- ✅ 退出登录获得防误触的二次确认
- ✅ 未来新增"账号设置"等菜单项时可直接复用画布，**零新设计**

**承载的 3 类面板**（位于 `components/Canvas/Panels.tsx`）：

| 面板 | 触发菜单项 | 单独详细文档 |
|---|---|---|
| `MessagePanel` | 消息中心 | [`message-center.md`](./message-center.md) |
| `PasswordPanel` | 修改密码 | [`password-panel.md`](./password-panel.md) |
| `LogoutConfirmPanel` | 退出登录 | （本文档 §六.3 简述） |

**文件位置**：
- `components/Canvas/CentralCanvas.tsx` —— 画布壳（背景 / ESC / 点击外部 / 关闭按钮 / AnimatePresence / z-canvas）
- `components/Canvas/Panels.tsx` —— 3 个面板内容组件

**版本**：v1.0.0（2026-06-01 引入）

---

## 二、Props 接口

```typescript
export type CanvasPanelKey = 'messages' | 'password' | 'logout' | null;

interface CentralCanvasProps {
  activePanel: CanvasPanelKey;       // null = 画布关闭
  onClose: () => void;
  children: React.ReactNode;         // 根据 activePanel 渲染对应面板
}
```

| 属性 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `activePanel` | `CanvasPanelKey` | 是 | 当前激活的面板；传 `null` 画布完全关闭（含退场动画） |
| `onClose` | `() => void` | 是 | 画布关闭回调（X 按钮 / ESC / 点击背景 / 面板主动调用均触发） |
| `children` | `React.ReactNode` | 是 | 面板内容；通常由调用方根据 `activePanel` 条件渲染 |

**调用模式**（`App.tsx` 顶层）：
```tsx
const [activePanel, setActivePanel] = useState<CanvasPanelKey>(null);
const closePanel = useCallback(() => setActivePanel(null), []);

<CentralCanvas activePanel={activePanel} onClose={closePanel}>
  {activePanel === 'messages' && (
    <MessagePanel drawerProps={mc.drawerProps} onGoToLog={...} />
  )}
  {activePanel === 'password' && (
    <PasswordPanel user={user} onClose={closePanel} />
  )}
  {activePanel === 'logout' && (
    <LogoutConfirmPanel userName={...} onConfirm={...} onClose={closePanel} />
  )}
</CentralCanvas>
```

---

## 三、画布壳规格

| 维度 | 规格 |
|---|---|
| 定位方式 | `fixed inset-0 flex items-center justify-center p-4`（屏幕中央） |
| 容器宽度 | `w-[720px] max-w-[calc(100vw-32px)]`（小屏自动收缩） |
| 容器高度 | `h-[600px] max-h-[calc(100vh-64px)]`（小屏自动收缩） |
| 容器圆角 | `rounded-2xl` (16px) |
| 容器背景 | `bg-white` |
| 容器边框 | `border border-slate-200/60` |
| 容器阴影 | `box-shadow: 0 24px 60px -12px rgba(15, 23, 42, 0.25)` |
| 容器内布局 | `flex flex-col overflow-hidden`（Header / Body / Footer 三段式） |
| 背景遮罩 | `fixed inset-0 bg-slate-900/40 backdrop-blur-md`（点击关闭） |
| 关闭按钮 | `absolute top-3.5 right-3.5 z-20 p-1.5 rounded-lg` + `<X size={18} />`（lucide） |
| z-index | `z-canvas` (150) —— 详见第八章 |
| 入场动画 | opacity 0→1, scale 0.96→1, y 8→0，duration 0.2s |

**尺寸权衡**：
- 720×600 是为消息中心 4 Tab + 长列表设计的"最大可用尺寸"
- 改密面板、退出确认表单在该尺寸下有大量留白——属可接受设计（统一优先于适配）
- 响应式：窄屏下 `max-w/max-h` 保证四周各有 16px 余量，**不会触屏边**

---

## 四、动画实现

### 4.1 背景遮罩

```tsx
<motion.div
  key="canvas-backdrop"
  initial={{ opacity: 0 }}
  animate={{ opacity: 1 }}
  exit={{ opacity: 0 }}
  transition={{ duration: 0.15 }}
  className="fixed inset-0 bg-slate-900/40 backdrop-blur-md z-canvas"
  onClick={onClose}
  aria-hidden="true"
/>
```

透明度 0→1，duration 0.15s（短促，避免抢戏）。

### 4.2 画布壳主体

```tsx
<motion.div
  key="canvas-shell"
  role="dialog"
  aria-modal="true"
  initial={{ opacity: 0, scale: 0.96, y: 8 }}
  animate={{ opacity: 1, scale: 1, y: 0 }}
  exit={{ opacity: 0, scale: 0.96, y: 8 }}
  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
  className="fixed inset-0 z-canvas flex items-center justify-center p-4 pointer-events-none"
>
  <div className="relative bg-white rounded-2xl shadow-2xl ... w-[720px] h-[600px] ... pointer-events-auto">
    <button onClick={onClose} ...><X size={18} /></button>
    {children}
  </div>
</motion.div>
```

入场：opacity 0→1 + scale 0.96→1 + y 8→0，duration 0.2s，缓动 `[0.22, 1, 0.36, 1]`（柔顺的 ease-out-expo 变体）。

退场：对称反相。

### 4.3 `pointer-events` 隔离

| 层 | `pointer-events` | 理由 |
|---|---|---|
| 背景遮罩 | `auto`（默认） | 接收点击关闭事件 |
| 画布壳（`motion.div`） | `none` | 透明大容器，不接收事件；点空白处直接透到遮罩 |
| 画布内容（内 `div`） | `auto` | 真正承载交互 |

**关键**：若不设 `pointer-events-none` 在画布壳，点画布外侧 padding 区域不会触发背景关闭（因为画布壳拦截了点击事件）。设置后，画布壳仅为布局容器，事件直接落到遮罩。

### 4.4 框架

`AnimatePresence` + `framer-motion`：

```tsx
<AnimatePresence>
  {activePanel && (
    <>
      <motion.div key="canvas-backdrop" ... />
      <motion.div key="canvas-shell" ... />
    </>
  )}
</AnimatePresence>
```

`activePanel` 从有 → 无时，AnimatePresence 自动播放退场动画后再卸载 DOM。

### 4.5 `prefers-reduced-motion`

项目全局规则已在 `index.css:450-456` 启用。Framer Motion 自动尊重该媒体查询，画布会跳过 scale/y 动画直接呈现。

---

## 五、自管交互（不依赖 App 顶层）

### 5.1 ESC 键关闭

```tsx
useEffect(() => {
  if (!activePanel) return;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}, [activePanel, onClose]);
```

**画布自管**，**不依赖** App.tsx 顶层 ESC effect。理由：
- 画布组件的"开关生命周期"完整内聚——画布自己负责开/关
- 与 App 顶层 effect 解耦，未来画布被其他场景复用无需重新设计 ESC 逻辑

App 顶层 ESC effect 仍保留，**仅**处理 `showUserMenu`（用户菜单 z-dropdown(40)）—— 二者职责清晰分离。

### 5.2 点击背景关闭

```tsx
<motion.div ... onClick={onClose} aria-hidden="true" />
```

直接绑背景 `motion.div` 的 `onClick`。配合 §4.3 的 `pointer-events` 隔离，点击画布外的 padding 区域会冒泡到背景，触发关闭。

### 5.3 X 按钮关闭

```tsx
<button
  onClick={onClose}
  aria-label="关闭"
  className="absolute top-3.5 right-3.5 z-20 p-1.5 rounded-lg
             text-slate-400 hover:text-slate-700 hover:bg-slate-100
             transition-colors"
>
  <X size={18} />
</button>
```

- `absolute top-3.5 right-3.5` 固定在画布右上角
- `z-20` 确保在面板内容之上（即使面板内容溢出到按钮位置也不会遮挡）
- `aria-label="关闭"` 无障碍标注

### 5.4 3 种关闭方式汇总

| 关闭方式 | 实现位置 | 触发场景 |
|---|---|---|
| **ESC 键** | 画布 `useEffect` | 用户键盘习惯 |
| **点击背景遮罩** | 背景 `onClick` | 误点 / 明确取消 |
| **X 按钮** | 按钮 `onClick` | 显式关闭（最直观） |
| 面板内"取消" / "确认" | 面板内 `onClose` prop | 业务完成 / 中止 |

---

## 六、3 个面板摘要

### 6.1 `MessagePanel`（消息中心）

| 项 | 详情 |
|---|---|
| 源文件 | `components/Canvas/Panels.tsx:26-157` |
| Props | `{ drawerProps: UseMessageCenterReturn, onGoToLog: () => void }` |
| 迁移来源 | `components/MessageCenter/MessageDrawer.tsx`（**已删除**） |
| 详细文档 | [`message-center.md`](./message-center.md) |

**内部布局**（4 段式）：
- **Header**：紫渐变背景 + 标题"消息中心" + 未读 badge + "全部已读" + "清空" 按钮
- **Tabs**：4 个分类 Tab（全部 / 告警 / 任务 / 系统），每个带计数
- **Body**：`flex-1 overflow-y-auto`，承载 `MessageItem` 列表
- **Footer**：左"刷新"、右"查看全部日志"（点击触发 `onGoToLog` 回调）

**关键差异**（v1.x → v2.0.0）：
- 删除外层 `fixed right-4 top-20` 定位（改由画布中央定位）
- 删除自身 X 按钮（改由画布右上角统一提供）
- 删除 `bg-white/95 backdrop-blur-xl` 背景（改由画布 `bg-white`）
- `pr-14` 给 X 按钮留出右侧 padding（避免标题文字触到 X 按钮）

### 6.2 `PasswordPanel`（修改密码）

| 项 | 详情 |
|---|---|
| 源文件 | `components/Canvas/Panels.tsx:168-306` |
| Props | `{ user: User, onClose: () => void }` |
| 迁移来源 | `components/ChangePasswordModal.tsx`（**已删除**） |
| 详细文档 | [`password-panel.md`](./password-panel.md) |

**内部布局**（3 段式）：
- **Header**：浅紫渐变 + 标题"修改密码" + 副标题
- **Form**（body）：用户卡片（头像 + displayName + role）+ 3 个 password input + 2 个按钮（取消 / 确认修改）
- 表单内部 `flex-1 overflow-y-auto`，3 字段 + 4 元素（卡片+3 input+2 按钮）可独立滚动

**关键差异**（v1.x → v2.0.0）：
- 删除外层 `fixed inset-0` 包裹
- 删除自身 X 按钮（改由画布统一）
- 删除自身 ESC effect（改由画布统一）
- 删除 `max-w-md` 限制（画布已固定 720px）
- **新增**"取消"按钮（画布内必须显式取消以清空表单）

### 6.3 `LogoutConfirmPanel`（退出登录二次确认）

| 项 | 详情 |
|---|---|
| 源文件 | `components/Canvas/Panels.tsx:318-362` |
| Props | `{ userName: string, onConfirm: () => void, onClose: () => void }` |
| 迁移来源 | **全新**（v1.x 时代无确认，直接 `setUser(null)`） |

**内部布局**（3 段式）：
- **Header**：浅红渐变 + 标题"退出登录" + 副标题"Sign out of your account"
- **Body**：居中布局，大号 LogOut 图标 + 标题"确认退出当前账号？" + 描述文案（显示当前用户名）
- **Footer**：双按钮（取消 / 确认退出，红色）

**业务逻辑**（`App.tsx` 端）：
```tsx
{activePanel === 'logout' && (
  <LogoutConfirmPanel
    userName={user.displayName || user.username}
    onConfirm={() => { closePanel(); setUser(null); }}  // 关画布 + 清 user 状态
    onClose={closePanel}
  />
)}
```

---

## 七、扩展指南（新增面板）

**场景示例**：未来想加"账号设置""主题切换""操作日志"等菜单项。

### 步骤

1. **`Panels.tsx` 末尾新增 Panel 组件**

   ```tsx
   const XxxPanel: React.FC<{ onClose: () => void }> = ({ onClose }) => (
     <div className="flex flex-col h-full">
       <div className="px-6 py-4 ... pr-14"> {/* Header（注意 pr-14 给 X 按钮留位）*/}
         {/* ... */}
       </div>
       <div className="flex-1 overflow-y-auto">
         {/* Body */}
       </div>
     </div>
   );
   ```

2. **`CanvasPanelKey` 联合类型追加**

   ```ts
   export type CanvasPanelKey = 'messages' | 'password' | 'logout' | 'xxx' | null;
   ```

3. **`App.tsx` 用户菜单加按钮 + `<CentralCanvas>` children 加分支**

   ```tsx
   <button onClick={() => { setShowUserMenu(false); setActivePanel('xxx'); }}>
     账号设置
   </button>

   <CentralCanvas activePanel={activePanel} onClose={closePanel}>
     {/* ... 现有 3 个分支 ... */}
     {activePanel === 'xxx' && <XxxPanel onClose={closePanel} />}
   </CentralCanvas>
   ```

4. **不需要新建 modal 容器 —— 零新设计**

### 设计约束

- Panel 内必须用 `flex flex-col h-full` 铺满画布
- Panel Header 必须有 `pr-14` 给右上角 X 按钮留位
- Panel Body 用 `flex-1 overflow-y-auto` 独立滚动
- 复杂业务逻辑可拆 hook（如 `useXxxPanel`），保持 Panel 组件纯展示
- 若新 Panel 需要 ESC 之外的快捷键（如 Ctrl+S 保存），在 Panel 内部 useEffect 自管

---

## 八、z-account-panel 层级（v2.3.0，14 级语义化体系）

完整 z-index 速查表（v2.3.0 重构）：

| 语义类 | 数值 | 用途 | 实际组件示例 |
|---|---|---|---|
| `z-base` | 1 | 普通内容 | 视频流本身 |
| `z-decor` | 10 | 视频角标/装饰条 | MonitorView 视频四角的圆弧装饰 |
| `z-elevated` | 20 | 视频上方标题条 + 模块内 stacking | 视频"全局相机"标题、LoginView 卡片、TeachView 顶部光条、画布 X 按钮 |
| `z-floating-rail` | 30 | 折叠态悬浮按钮 | **算法模块折叠按钮**（v2.2.0 新增，修复遮挡用户菜单） |
| `z-sticky` | 40 | Sticky header（v2.3.0 降级，header 改用 z-user-menu） | —（v2.3.0 起无组件使用，保留 token 兼容） |
| `z-dropdown` | 50 | 下拉浮层 | 用户菜单、相机选择器、日期下拉、算法 History |
| `z-popover` | 60 | 图表 tooltip | Recharts Tooltip wrapper（v2.2.0 新增） |
| `z-side-drawer` | 70 | 侧边抽屉 | LogView 抽屉（**原 `z-drawer`，v2.2.0 重命名**） |
| `z-overlay-scrim` | 75 | 算法模块遮罩 | 算法模块展开后的全屏遮罩（v2.2.0 新增，与 drawer 分离） |
| **`z-overlay-content`** | **78** | **穿透 backdrop 的浮层** | **溯源记录日期下拉（v2.3.1 新增,让 popover 高于 scrim 但低于 drawer）** |
| `z-overlay-drawer` | 80 | 侧边抽屉面板 | 算法模块抽屉面板 |
| **`z-user-menu`** | **90** | **持久可访问的账户下拉** | **`<header>`（v2.3.0 新增，让头像按钮在算法抽屉展开时仍可点击）** |
| `z-modal` | 100 | 模态弹窗 | NoticeModal、AlgorithmTrainingPanel 全屏、结果放大、AlgorithmTrainingPanel 二次确认 |
| **`z-account-panel`** | **150** | **中央画布** | **`<CentralCanvas>` + 消息中心 / 改密 / 退出登录（v1.0.0 新增，v2.2.0 重命名自 `z-canvas`）** |
| `z-toast` | 500 | 全局 Toast | `<ToastProvider>` 根容器 |
| `z-system` | 1000 | 全屏任务 modal | 手动选目标全屏 modal |

**z-account-panel 设计意图**：

| 关系 | 数值 | 含义 |
|---|---|---|
| `z-account-panel` (150) > `z-modal` (100) | ✅ 画布 > 系统通知 | **用户主动操作 > 系统通知**——画布打开时若公告弹出，公告被画布遮挡（设计意图：用户当前在做"账户操作"，公告应让位） |
| `z-toast` (500) > `z-account-panel` (150) | ✅ Toast > 画布 | **操作反馈 > 任何弹层**——画布内表单提交成功时弹 Toast，Toast 仍能正确覆盖画布 |
| `z-account-panel` (150) > `z-side-drawer` (70) | ✅ 画布 > 侧边抽屉 | 画布打开时 LogView 抽屉自动被遮挡（正确：模态画布是当前焦点） |
| `z-user-menu` (90) > `z-overlay-drawer` (80) | ✅ 头像按钮 > 算法抽屉 | **v2.3.0 修复**：算法抽屉展开时，头像按钮仍可点击（切换主题/查看关于/退出登录） |
| `z-modal` (100) > `z-user-menu` (90) | ✅ 模态 > 头像 | 模态弹出时（公告/改密/确认框）仍能正确覆盖 header |
| `z-account-panel` (150) > `z-user-menu` (90) | ✅ 画布 > 头像 | 画布打开时正确覆盖 header（账户画布是当前焦点） |
| `z-overlay-content` (78) > `z-overlay-scrim` (75) | ✅ 浮层 > backdrop | **v2.3.1 修复**：溯源记录日期下拉不再被算法 scrim 遮（浮层穿透 backdrop） |
| `z-overlay-drawer` (80) > `z-overlay-content` (78) | ✅ drawer > 浮层 | drawer 仍是焦点，浮层被 drawer 正确覆盖（若重叠） |
| `z-user-menu` (90) > `z-overlay-content` (78) | ✅ header > 浮层 | 用户下拉 > 所有非 drawer 浮层 |
| `z-sticky` (40) > `z-floating-rail` (30) | ✅ 折叠按钮 < header | **v2.2.0 修复**：算法模块折叠按钮不再遮挡用户菜单 |

**为什么新增 z-account-panel 而不直接用 z-modal**：
- z-modal 语义为"模态弹窗"，未来 toast 仍需覆盖画布（如画布内操作触发的成功提示）
- 新层级让画布的优先级清晰可控，与消息中心 v1.x 时代"被 z-side-drawer(70) 困在右上角"的问题彻底切割

**v2.3.1 关键变更**：
- 新增 `z-overlay-content: 78` 解决"popover 被 scrim 遮"问题
- 溯源记录 wrapper 去掉 `z-elevated`（释放 popover 出 stacking context）
- 溯源记录 popover 改用 `z-overlay-content`（从 z=50 升到 78）
- 关键修复：打开算法侧拉栏后，溯源记录日期下拉完全可见（不被 scrim 暗化）

**v2.3.0 关键变更**：
- 新增 `z-user-menu: 90` 让 header 在算法抽屉展开时仍可访问
- `z-sticky` 降级（40）— header 不再使用此 token（保留 token 兼容）
- 数值 rebase 让相邻两层至少有 10 插入空间（80 → 90 → 100）
- 三组件层级（0/20/80）维持不变，只调整账户下拉层级
- 关键修复：算法抽屉打开时，头像按钮仍可点击（v2.2.0 之前无法触发）

**v2.2.0 关键变更**：
- 旧 `z-canvas` → 新 `z-account-panel`(语义化重命名,值仍 150)
- 旧 `z-drawer` → 新 `z-side-drawer`(语义化重命名,值 60→70)
- 新增 `z-floating-rail:30` 修复"算法模块折叠按钮盖住用户菜单"问题
- 数值 rebase 让相邻两层至少有 10 插入空间(toast 200→500、system 300→1000)

---

## 九、可访问性

| 项 | 实现 |
|---|---|
| 角色标注 | 画布壳 `role="dialog" aria-modal="true"` |
| ESC 关闭 | 画布自管 useEffect（§5.1） |
| 背景遮罩 | `aria-hidden="true"` 标记为装饰层，屏幕阅读器不读 |
| 关闭按钮 | `aria-label="关闭"` 标注，键盘可达 |
| 焦点环 | 项目全局 `:focus-visible` 已在 `index.css:239` 启用 |
| 文字对比度 | 标题 `text-slate-800` on white 16.7:1（AAA），正文 `text-slate-500` 4.6:1（AA） |
| 键盘导航 | 画布内 Panel 自管 Tab/Shift+Tab（不强制捕获焦点——若需求变可在 Panel 内 useEffect 自动 focus 第一个 input） |

**未做但可改进**（未来迭代）：
- 打开画布时自动 focus 第一个交互元素
- 关闭画布时焦点回退到触发按钮（用户菜单对应项）
- 屏幕阅读器播报"已打开消息中心对话框"

---

## 十、文件改动汇总

### v1.0.0（2026-06-01 引入）

| 文件 | 改动 |
|---|---|
| `components/Canvas/CentralCanvas.tsx` | **新增** —— 统一画布壳（背景遮罩 / ESC / 点击外部 / 关闭按钮 / AnimatePresence / z-canvas 150） |
| `components/Canvas/Panels.tsx` | **新增** —— 3 个面板组件（MessagePanel / PasswordPanel / LogoutConfirmPanel） |
| `components/MessageCenter/MessageDrawer.tsx` | **删除**（迁移完成） |
| `components/ChangePasswordModal.tsx` | **删除**（迁移完成） |
| `App.tsx` | 改 4 处：① `showChangePassword` state → `activePanel: CanvasPanelKey`；② 用户菜单 3 项改触发 `setActivePanel('xxx')`；③ 全局渲染 `<CentralCanvas>` 替代原 `<MessageDrawer>` + `<ChangePasswordModal>`；④ 简化 ESC effect（仅 showUserMenu，画布自管） |
| `index.css` | 加 `--z-canvas: 150`（z-modal 与 z-toast 之间） |
| `index.html` | tailwind.config.zIndex 加 `canvas: 'var(--z-canvas)'` |
| `docs/components/central-canvas.md` | **新增**（本文档） |
| `docs/components/password-panel.md` | **新增**（替代旧 `change-password-modal.md`） |
| `docs/components/change-password-modal.md` | **改为 redirect**（指向 `password-panel.md`） |
| `docs/components/message-center.md` | 更新 v2.0.0（消息中心承载迁移 + X 按钮 + z-canvas 速查表） |
| `docs/project-structure.md` | 更新（加 `components/Canvas/` 子目录 + 相关文档链接） |

**未改动**：
- `hooks/useMessageCenter.ts`（hook 内部逻辑不变；`mc.isOpen` 始终 `false`，但 WS + 未读累计仍正常运行——hook 设计上 `isOpen` 仅影响"打开时是否累加未读"）
- `components/MessageCenter/MessageItem.tsx` / `MessageEmpty.tsx` / `messageLevels.ts` / `format.ts`（子组件不变）
- `useLogLogic.ts`（仅消费 `LogEntry` 类型）
- 后端任何文件
- 任何现有 `ds-*` 工具类

---

## 十一、验证方法

### 1. TypeScript + 构建

```bash
cd e:/robot/robot_system && npx tsc --noEmit && npx vite build
```

预期：零新增错误（仅项目原有 `TaskView.tsx` 的 timestamp 错误，与本次无关）。

### 2. 视觉/交互验证

```bash
cd e:/robot/robot_system && npm run dev
# 打开 http://localhost:5173, 登录任意账号
```

| 步骤 | 预期 |
|---|---|
| 点击 Header "系统管理员" | 4 项下拉弹出（消息中心 / 修改密码 / 退出登录 + 分隔线） |
| 点击"消息中心" | 下拉收起，**中央画布淡入**（720×600 居中） |
| 消息中心点击 X | 画布淡出，页面回到主界面 |
| 消息中心按 ESC | 同上 |
| 消息中心点击背景 | 同上 |
| 消息中心点击 item / "查看全部日志" | 画布关闭 + 跳到"诊断日志" Tab |
| 关闭后再次打开消息中心 | 状态保留（4 Tab 选中位置、未读数、列表） |
| 点击"修改密码" | 画布打开（**同一位置同一尺寸**），显示密码表单 |
| 改密提交成功 | toast 提示 + 画布关闭 |
| 改密点击"取消"或 X | 画布关闭（输入清空） |
| 点击"退出登录" | 画布打开（**同一位置同一尺寸**），显示**确认对话框** |
| 退出登录点击"取消"或 X | 画布关闭 |
| 退出登录点击"确认退出" | 画布关闭 + 返回 LoginView |
| 画布打开时切换 Header Tab | 画布应保持打开（不应被 Tab 切换影响） |
| 画布打开时按 ESC | 画布关闭 |
| 任意时刻触发后端 warn/error 日志 | toast 仍从右下角弹出（z-toast > z-canvas，验证 z-index 层级正确） |

### 3. z-index 验证

构建后 DevTools Elements 面板检查：
- 中央画布背景 div: `z-index: 150`
- 中央画布壳: `z-index: 150`
- Toast div: `z-index: 200`（仍高于画布）
- 头部: `z-index: 20`
- 用户菜单: `z-index: 40`

### 4. 回归验证

| 项 | 预期 |
|---|---|
| Header 滚动 | `sticky top-0 z-sticky` 不变 |
| 用户菜单下拉 | `z-dropdown` 40 仍正确 |
| MonitorView 相机选择器 | 仍 `z-dropdown` 40，画布打开时被画布遮挡（正确，画布层级高） |
| LogView 抽屉 | `z-drawer` 60，画布打开时 LogView 抽屉被画布遮挡（正确） |
| 消息中心 WS 连接 | `mc` 控制器仍常驻，WS 持续 + 未读数实时 |
| NoticeModal 自动弹出 | 登录时若版本不一致仍弹出（**但**画布打开时，公告被画布遮挡——`z-canvas > z-modal` 设计意图） |
| `useToast must be used within ToastProvider` 错误 | 不再出现（v1.0.0 之前的 ToastProvider 修复已落地） |
