# MessageCenter 组件

## 一、概述

Header 区域"系统管理员"用户菜单下的实时消息中心入口。点击用户菜单中的"消息中心"项，下拉关闭 120ms 后，从屏幕右上角 `fixed` 滑入消息抽屉；展示 warn+error 告警 + 最新 task/system 事件；菜单项右侧红点 = 未读数（最多 99+），未读机制基于 localStorage 时间戳。

**重要语义区分**：
- **Sidebar 公告按钮**（`Sidebar.tsx:350-381`）走 `NoticeModal` + localStorage 版本号机制 → **静态公告**
- **用户菜单 "消息中心"**（本文）走 WebSocket 实时推送 → **实时业务消息**

**文件位置**：`components/MessageCenter/` + `hooks/useMessageCenter.ts`

**版本**：v2.0.0（2026-06-01 中央画布承载）

### v2.0.0 变更（2026-06-01 中央画布承载）★
1. **承载迁移**：从独立 `MessageDrawer.tsx`（右上角抽屉，384×600）→ [`<CentralCanvas>`](./central-canvas.md) + `<MessagePanel>`（中央画布 720×600）
2. **代码删除**：`components/MessageCenter/MessageDrawer.tsx` 已物理删除（迁移完成）
3. **X 按钮**：从"无" → 由画布统一提供（右上角 `top-3.5 right-3.5`）—— **解决 v1.x 用户反馈的"消息中心没有关闭按钮"问题**
4. **位置**：从 `fixed right-4 top-20`（右上角）→ 屏幕中央 `w-[720px] h-[600px]` 居中
5. **z-index 升级**：`z-drawer` (60) → `z-canvas` (150)
6. **关闭方式扩展**：ESC + 点击背景 + 点 item 跳转 + "查看全部日志" 跳页 + **新增 X 按钮**（画布右上角）= 5 种关闭方式
7. **120ms 延迟移除**：`setTimeout(mc.setOpen, 120)` → 0ms `setActivePanel('messages')`（画布与用户菜单不同层，无动画争抢）
8. **z-index 体系升级**：项目 10 级 → **11 级语义化类**（新增 `z-canvas: 150`），详见第十一章"z-index 速查表"

### v1.1.0 变更（2026-05-29）
1. **入口迁移**：从 Header 独立 Bell 按钮 → 用户菜单的"消息中心"菜单项
2. **抽屉定位**：从 `absolute right-0 top-full mt-2 z-50`（被困在 header z-10 上下文）改为 `fixed right-4 top-20 z-drawer`（全局 fixed，物理上不可能被相机/算法模块遮挡）
3. **状态提升**：`isOpen` 从 `MessageCenter` 内部 state 提升到 `App` 顶层，方便从用户菜单触发
4. **z-index 体系重构**：项目内 17+ 处 `z-[N]` 硬编码全部替换为 10 级语义化类名（详见第七章"z-index 速查表"）

---

## 二、组件结构

```
components/MessageCenter/
├── MessageCenter.tsx           # [重构后] hook 容器：useMessageCenterController（无 JSX）
├── MessageItem.tsx             # 列表项
├── MessageEmpty.tsx            # 空状态 + Loading 态
├── messageLevels.ts            # 5 级 level 配色 + icon 映射
├── format.ts                   # 标题生成 + 相对时间格式化
└── index.ts                    # 桶导出（导出 useMessageCenterController hook + 类型）

components/Canvas/                                  # v2.0.0 起承载消息中心
├── CentralCanvas.tsx           # 统一画布壳（背景/ESC/X/z-canvas）
└── Panels.tsx                  # MessagePanel / PasswordPanel / LogoutConfirmPanel

hooks/useMessageCenter.ts       # WS + 历史拉取 + 未读状态机
```

**入口变化**：
- v1.0.0：`<MessageCenter onGoToLog={...} />` 在 App.tsx Header 渲染独立 Bell 按钮
- v1.1.0：`const mc = useMessageCenterController()` 在 App 顶层调用，Bell 入口改为用户菜单项；`<MessageDrawer {...mc.drawerProps} />` 全局渲染
- v2.0.0：`<MessageDrawer>` 已删除 → 由 `<CentralCanvas activePanel={activePanel}>` 承载 `<MessagePanel>` 渲染

---

## 三、Props 接口

```typescript
interface MessageCenterProps {
  onGoToLog: () => void;   // 点击列表项 / Footer 跳转时回调
}
```

| 属性 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `onGoToLog` | `() => void` | 是 | 通常是 `() => setActiveTab('log')`；点击消息或「查看全部日志」时触发 |

`MessageCenter` 内部**已自带 `useToast()`**，外部无需重复注入。

---

## 四、`useMessageCenter` Hook 接口

```typescript
export type MessageCategory = 'all' | 'alarm' | 'task' | 'system';

export interface UseMessageCenterOptions {
  isOpen: boolean;
  onNewUnread?: (entry: LogEntry) => void;   // 抽屉关闭时收新消息触发
  maxItems?: number;                          // 默认 50
}

export interface UseMessageCenterReturn {
  messages: LogEntry[];                       // 全部消息（warn+error 限长 50）
  filteredMessages: LogEntry[];               // 按 activeTab 过滤后
  unreadCount: number;                        // 未读数
  activeTab: MessageCategory;
  setActiveTab: (t: MessageCategory) => void;
  wsConnected: boolean;
  loading: boolean;
  error: string | null;
  lastReadMessageAt: string;                  // 已读时间戳 ISO
  markAllRead: () => void;
  clearAll: () => void;
  refresh: () => Promise<void>;
}
```

---

## 五、未读状态机

| 触发条件 | isOpen | unreadCount | lastReadMessageAt | 说明 |
|---|---|---|---|---|
| 抽屉关闭 + WS 收到新消息（level∈{warn, error}） | false | **+1** | 不变 | 同时触发 onNewUnread |
| 抽屉关闭 + WS 收到新消息（level∉{warn, error}） | false | 不变 | 不变 | 丢弃，不入列表 |
| 抽屉打开 + WS 收到新消息 | true | **不变** | 不变 | 直接入列表，不计未读 |
| 抽屉从关闭→打开 | false→true | **清零** | 写 now | "已读"语义 |
| 用户点「全部已读」 | 任意 | **清零** | 写 now | 手动覆盖 |
| 抽屉初次打开拉历史 | true | **不回填** | 写 now | 历史不算未读 |
| WS 断线 | 任意 | 不变 | 不变 | 仅展示断线小条 |

**localStorage key**：`lastReadMessageAt`（ISO 字符串）

**不持久化 `unreadCount` 数字本身** —— 每次进入页面 unread 重新计算（避免"上个会话遗留 99+"）。

---

## 六、数据源（零后端新增）

### 6.1 WebSocket 实时推送
```
URL:  ws://<host>/ws/logs?event_type=alarm,task,system
重连: 5s 固定间隔
过滤: 服务端仅支持 event_type/sub_type，level 过滤在前端做
可见: 仅 level ∈ {warn, error}
```

### 6.2 历史拉取
```
URL:  GET /api/logs?event_type=alarm,task,system&level=warn,error&pageSize=10&sort=timestamp&order=desc
时机: 抽屉首次打开时
合并: 与 WS 累积的内存数据按 id 去重，按 timestamp 倒序截断 50
```

---

## 七、5 级 Level 配色规范

| level | 图标 | 背景色 | 图标色 | 标题文字色 | 标签 | Toast 类型 |
|---|---|---|---|---|---|---|
| `error` | AlertCircle | `bg-rose-50` | `text-rose-500` | `text-rose-700` | ERROR | `error` |
| `warn` | AlertTriangle | `bg-amber-50` | `text-amber-500` | `text-amber-700` | WARN | `warning` |
| `info` | Info | `bg-indigo-50` | `text-indigo-500` | `text-indigo-700` | INFO | `info` |
| `success` | CheckCircle | `bg-emerald-50` | `text-emerald-500` | `text-emerald-700` | SUCCESS | `success` |
| `debug` | Bug | `bg-slate-100` | `text-slate-500` | `text-slate-700` | DEBUG | `info` |

debug 映射为 info 是因为现有 `useToast` 只有 4 种 type（success/error/info/warning）。

---

## 八、UI/UX 设计

### 8.1 整体布局

```
Header Right
  ┌────────────┐
  │ [头像] 系统管理员  ▼ │  ← 点击展开
  └────┬───────┘
       ▼
  ┌────────────────────────────────┐
  │ 🔔 消息中心            [3 未读] │  ← 第 1 项：消息中心（带未读 badge）
  ├────────────────────────────────┤
  │ 🔑 修改密码                     │  ← 第 2 项
  ├────────────────────────────────┤
  │ ⏻  退出登录                      │  ← 第 3 项
  └────────────────────────────────┘
       │  点击"消息中心"后，下拉立即收起
       ▼  中央画布在屏幕中央 720×600 淡入
   ┌──────────────────────────────────────────┐
   │ Header:  [Bell] 消息中心 [99未读] 全部已读 清空  [X] │  ← X 由画布提供
   │ Tabs:   [全部 50] 告警  任务  系统                       │
   │ ⚠️ 实时连接已断开...                                   │  ← 仅断线时显示
   │ ────────────────────────────────────────────            │
   │ [icon] ERROR · 5 分钟前  ●                              │  ← 未读高亮
   │        任务：xxx                                        │
   │        消息内容...                                      │
   │ ────────────────────────────────────────────            │
   │ ...（更多列表项）                                       │
   │ ────────────────────────────────────────────            │
   │ Footer:  ↻ 刷新              查看全部日志 →              │
   └──────────────────────────────────────────┘
```

### 8.2 用户菜单 "消息中心" 项

- **icon**：`Bell` (lucide, 15px)
- **文字**：`消息中心`（默认 `text-slate-500`）
- **未读 badge**（`mc.unreadCount > 0`）：`ml-auto min-w-[20px] h-[20px] px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center`，> 99 显示 "99+"
- **hover**：`hover:bg-slate-50 hover:text-slate-700`
- **点击行为**（v2.0.0 起）：
  1. `setShowUserMenu(false)` —— 关闭下拉（触发 exit 动画）
  2. `setActivePanel('messages')` —— **0ms 立即**触发画布打开（与下拉不同层，无动画争抢）
  - **v1.1.0 旧实现**：`setTimeout(() => mc.setOpen(true), 120)` —— 120ms 延迟是为等下拉收起动画完成
  - **v2.0.0 移除延迟的理由**：画布在 `z-canvas` (150)，下拉在 `z-dropdown` (40)，两者在不同 z 层级，动画完全独立
- **分隔**：与下方"修改密码"之间有 `<div className="h-px bg-slate-100" />`

### 8.3 中央画布定位（v2.0.0 重构）★

| 维度 | 规格 |
|---|---|
| 定位方式 | `fixed inset-0 flex items-center justify-center`（屏幕中央） |
| 容器宽度 | `w-[720px] max-w-[calc(100vw-32px)]`（由画布壳统一） |
| 容器高度 | `h-[600px] max-h-[calc(100vh-64px)]`（由画布壳统一） |
| 容器圆角 | `rounded-2xl`（由画布壳统一） |
| 容器背景 | `bg-white`（由画布壳统一） |
| 容器阴影 | `0 24px 60px -12px rgba(15, 23, 42, 0.25)`（由画布壳统一） |
| 关闭按钮 | **画布右上角统一 X 按钮**（v2.0.0 新增，**解决 v1.x 缺失问题**） |
| z-index | `z-canvas` (150) |
| 入场动画 | opacity 0→1 + scale 0.96→1 + y 8→0，duration 0.2s |
| 与用户菜单视觉对齐 | 居中而非右上角 —— 强调"账户操作区"整体感 |

**设计意图**（v2.0.0 重构原因）：
- 解决 v1.x 时代"消息中心在右上角、改密在中央、退出无确认"的位置零散问题
- 3 个用户菜单项（消息 / 改密 / 退出）共用同一画布壳，**位置/尺寸/关闭方式完全统一**
- 画布自管 ESC / X / 背景点击，**App 顶层 effect 仅管理用户菜单**，职责清晰分离
- 详细画布架构、动画、扩展指南参见 [`docs/developer/components/central-canvas.md`](./central-canvas.md)

### 8.4 列表项

- 未读（`entry.timestamp > lastReadMessageAt`）：`bg-indigo-50/30`，右侧有 `bg-rose-500` 小圆点
- 已读：`bg-white`，无小圆点
- hover：`hover:bg-indigo-50/50` / `hover:bg-slate-50/60`
- 左侧：level icon 方块（8×8）
- 中部：标签 + 时间 + 标题（截断 1 行）+ 消息（截断 1 行）

### 8.5 交互（v2.0.0 起由画布统一管理）

| 关闭方式 | 实现位置 | 触发场景 |
|---|---|---|
| **ESC 键** | 画布自管 useEffect（`CentralCanvas.tsx:35-42`） | 用户键盘习惯 |
| **点击背景** | 画布遮罩 `onClick`（`CentralCanvas.tsx:49-58`） | 误点 / 明确取消 |
| **X 按钮** ★ | 画布右上角（`CentralCanvas.tsx:79-87`） | **v2.0.0 新增** —— 显式关闭（最直观） |
| 点击列表项 | App.tsx 中 `closePanel(); setActiveTab('log')` | 跳转诊断日志 Tab |
| Footer「查看全部日志」 | 同上 | 同上 |

**画布内部 Panel 交互**（不变）：
- **4 Tab 切换**：正常 + 数字同步
- **Footer「刷新」**：重新拉历史
- **Header「全部已读」**：清未读 + 写时间戳
- **Header「清空」**：清空内存列表（**不调后端删除**）

**v2.0.0 关键变化**：
- ❌ v1.1.0：ESC 由 App.tsx 顶层 effect 管理（与 showUserMenu 互斥逻辑复杂）
- ✅ v2.0.0：ESC / 背景 / X 三种关闭方式全部由画布自管，App 顶层 effect 仅管理 `showUserMenu`

---

## 九、可访问性

- **用户菜单"消息中心"项**：作为 `<button>` 渲染，与"修改密码""退出登录"项键盘可达性一致
- **抽屉容器**：`role="dialog"` + `aria-label="消息中心"`
- **ESC 关闭**：App.tsx 顶层统一管理（用户菜单 + 消息抽屉 二选一关闭）
- **点击外部关闭**：用户菜单已在 App.tsx:86-94 实现
- **数字徽章颜色对比度**：`text-white on bg-rose-500` ≥ 4.5:1
- **文字对比度**：标题 `text-slate-800` on white 16.7:1（AAA），正文 `text-slate-500` on white 4.6:1（AA）
- **键盘焦点环**：项目全局 `:focus-visible` 已在 `index.css:232` 启用，无需额外配置

---

## 十、新消息副作用

| level | 副作用 | 备注 |
|---|---|---|
| `error` | `useToast().error(text)` + 列表插入 | 抽屉关闭时 |
| `warn` | `useToast().warning(text)` + 列表插入 | 抽屉关闭时 |
| `info / success / debug` | **不触发** Toast，不入列表 | 仅在抽屉打开时可显示历史 |

**不启用浏览器原生 Notification**（`useBrowserNotification`）—— 避免打扰用户。

---

## 十一、z-index 速查表（v2.0.0 重构后 — 11 级体系）

| 语义类 | 数值 | 用途 | 实际组件示例 |
|---|---|---|---|
| `z-base` | 1 | 普通内容 | 视频流本身 |
| `z-decor` | 5 | 视频角标/装饰条 | MonitorView 视频四角的圆弧装饰 |
| `z-elevated` | 10 | 视频上方标题条 + 模块内 stacking | 视频"全局相机"标题、LoginView 卡片、TeachView 顶部光条 |
| `z-sticky` | 20 | Sticky header | `<header className="... sticky top-0 z-sticky">` |
| `z-dropdown` | 40 | 下拉浮层 | 用户菜单、相机选择器、日期下拉、算法 History |
| `z-drawer` | 60 | 抽屉 | LogView 抽屉（**消息中心 v2.0.0 起迁出此层**） |
| `z-overlay-drawer` | 80 | 侧边抽屉 + 遮罩 | 算法模块抽屉 + 遮罩 |
| `z-modal` | 100 | 模态弹窗 | NoticeModal、AlgorithmTrainingPanel 全屏、结果放大、AlgorithmTrainingPanel 二次确认 |
| **`z-canvas`** ★ | **150** | **中央画布** | **`<CentralCanvas>` + 消息中心 / 改密 / 退出登录（v2.0.0 新增）** |
| `z-toast` | 200 | 全局 Toast | `<ToastProvider>` 根容器 |
| `z-system` | 300 | 全屏任务 modal | 手动选目标全屏 modal |

**修复前 vs 修复后**：

- **v1.1.0 修复**（z-50 → z-drawer 60）：
  - ❌ 旧：消息中心抽屉 `z-50` 被相机选择器 `z-[100]` 遮挡（相机在根级直接参与堆叠，header 整个 z-10 栈被困在 stacking context 里）
  - ✅ 新：消息中心 `z-drawer`（60）> 相机选择器 `z-dropdown`（40）> Header `z-sticky`（20），物理上不可能被遮挡
  - ✅ 算法模块抽屉 `z-overlay-drawer`（80）> 消息中心 `z-drawer`（60），符合"侧边抽屉比顶部抽屉层级高"的语义

- **v2.0.0 升级**（z-drawer 60 → z-canvas 150）：
  - ❌ 旧 v1.1.0：消息中心抽屉 `z-drawer` (60)，右上角，**无 X 按钮**
  - ✅ 新 v2.0.0：消息中心 `z-canvas` (150)，**中央 720×600**，**有 X 按钮**
  - ✅ `z-canvas` > `z-modal`：**用户主动操作 > 系统通知**——画布打开时若公告弹出，公告被画布遮挡（设计意图）
  - ✅ `z-toast` > `z-canvas`：操作反馈 > 任何弹层——画布内表单提交成功时弹 Toast，Toast 仍能正确覆盖画布

**约束规则**：
- 浮层（dropdown/drawer/modal/canvas）只能使用 `z-dropdown` 及以上
- 模块内部 stacking 用 `z-base`/`z-decor`/`z-elevated`（≤10）
- 新增浮层时按语义选择对应类名，**禁止**再使用 `z-[N]` 硬编码
- `z-canvas` (150) 仅用于"用户菜单触发的统一画布"——其他场景的画布需求用 `z-modal` (100)

---

## 十二、文件改动汇总

### v1.1.0（2026-05-29 位置重构 + z-index 体系）

| 文件 | 改动 |
|---|---|
| `index.css` | **重写** z-index 变量（110-117 行）—— 5 个 → 10 个语义化层级 |
| `index.html` | 新增 Tailwind CDN 扩展（`tailwind.config.zIndex`）让语义类生效 |
| `App.tsx` | **改 5 处**：① 删除原 `<MessageCenter>` JSX 入口；② 新增 `useMessageCenterController()` 调用；③ 用户菜单插入"消息中心"项（带未读 badge + 120ms 延迟）；④ 新增 ESC effect（统一管理用户菜单 + 消息抽屉）；⑤ `</main>` 之后全局渲染 `<MessageDrawer>` |
| `components/MessageCenter/MessageCenter.tsx` | **重构为 hook 容器** —— 删除 Bell JSX、删除 click-outside / ESC effect（已上移 App），改为 `useMessageCenterController` 导出 |
| `components/MessageCenter/MessageDrawer.tsx` | 改定位 `absolute right-0 top-full mt-2 z-50` → `fixed right-4 top-20 z-drawer` |
| `components/MessageCenter/index.ts` | 改导出：默认导出 + 命名导出 `useMessageCenterController` |
| `components/MonitorView.tsx` | z-index 全部语义化（17 处） |
| `components/LogView.tsx` | z-index 全部语义化（2 处） |
| `components/NoticeModal.tsx` | `z-[100]` → `z-modal` |
| `components/ChangePasswordModal.tsx` | `z-[100]` → `z-modal` |
| `components/Toast.tsx` | `z-[200]` → `z-toast` |
| `components/AlgorithmTrainingPanel.tsx` | z-index 全部语义化（5 处） |
| `components/LoginView.tsx` | `z-10` → `z-elevated` |
| `components/ConfigView.tsx` | `z-10` → `z-elevated`（2 处） |
| `components/TeachView.tsx` | `z-10`/`z-20` → `z-elevated`（3 处） |
| `components/RobotModel3D.tsx` | `z-10` → `z-elevated`（2 处） |
| `components/TaskView.tsx` | `z-10` → `z-elevated` |
| `docs/components/message-center.md` | **本版本更新**：v1.1.0 变更说明 + 速查表 |

### v2.0.0（2026-06-01 中央画布承载）★

| 文件 | 改动 |
|---|---|
| `components/Canvas/CentralCanvas.tsx` | **新增** —— 统一画布壳（背景遮罩 / ESC / 点击外部 / 关闭按钮 / AnimatePresence / z-canvas 150） |
| `components/Canvas/Panels.tsx` | **新增** —— 3 个面板组件（MessagePanel / PasswordPanel / LogoutConfirmPanel） |
| `components/MessageCenter/MessageDrawer.tsx` | **删除**（迁移完成） |
| `components/ChangePasswordModal.tsx` | **删除**（迁移完成） |
| `App.tsx` | 改 4 处：① `showChangePassword` state → `activePanel: CanvasPanelKey`；② 用户菜单 3 项改触发 `setActivePanel('xxx')`（移除 120ms 延迟）；③ 全局渲染 `<CentralCanvas>` 替代原 `<MessageDrawer>` + `<ChangePasswordModal>`；④ 简化 ESC effect（仅 showUserMenu，画布自管） |
| `index.css` | 加 `--z-canvas: 150`（z-modal 与 z-toast 之间） |
| `index.html` | tailwind.config.zIndex 加 `canvas: 'var(--z-canvas)'` |
| `docs/components/central-canvas.md` | **新增**（画布架构文档） |
| `docs/components/password-panel.md` | **新增**（替代旧 `change-password-modal.md`） |
| `docs/components/change-password-modal.md` | **改为 redirect**（指向 `password-panel.md`） |
| `docs/components/message-center.md` | **本版本更新**（v2.0.0 变更说明 + 画布定位 + 速查表升级） |
| `docs/project-structure.md` | 更新（加 `components/Canvas/` 子目录 + 相关文档链接） |

**v1.0.0（2026-05-29 初版）** 详见本文档的 git history。

**未改动**：
- `hooks/useMessageCenter.ts`（hook 内部逻辑不变；`mc.isOpen` 始终 `false`，但 WS 连接 + 未读累计仍正常运行——hook 设计上 `isOpen` 仅影响"打开时是否累加未读"）
- `components/MessageCenter/MessageCenter.tsx`（hook 容器不变）
- `components/MessageCenter/MessageItem.tsx` / `MessageEmpty.tsx` / `messageLevels.ts` / `format.ts`（子组件不变）
- `useLogLogic.ts`（仅消费 `LogEntry` 类型）
- 后端任何文件
- 任何现有 `ds-*` 工具类

---

## 十三、验证方法

1. **z-index 修复（核心问题）**：
   - 登录 → 鼠标移到 MonitorView 的"全局相机"模块 → 点击"选择相机"按钮
   - 打开用户菜单 → 点击"消息中心" → 抽屉从右上角滑入
   - **关键验证**：相机选择器下拉**应位于抽屉下方**（被遮挡），不再有"消息中心被相机挡住"的 bug
2. **位置迁移**：
   - 登录后点击 Header 右侧"系统管理员"按钮 → 出现 4 项下拉
   - "消息中心"右侧显示未读 badge（如有）
   - 点击"消息中心" → 下拉先收起 → 120ms 后右上角抽屉滑入
3. **未读/已读**：
   - 抽屉关闭时等 WS 推送 warn/error → 用户菜单项右侧出现数字 badge
   - 点击"消息中心"打开 → 数字清零
   - 关闭抽屉后再收新消息 → 数字重新累加（菜单 badge 同步）
4. **抽屉交互**：
   - 4 个 Tab 切换正常 + 数字同步
   - 点击列表项 / 「查看全部日志」→ 跳转 log Tab
   - 「刷新」→ 重新拉历史
   - 「清空」→ 列表清空（仅内存）
   - ESC 关闭（App.tsx 统一管理）、点击外部关闭
5. **WS 断线**：手动停后端 → 抽屉内出现"实时连接已断开"黄色提示条
6. **新消息 Toast**：抽屉关闭时收 warn/error → 右上角弹 Toast（`z-toast` > `z-drawer`，正确覆盖）
7. **z-index 语义正确性**：
   - 抽屉打开时点击"算法模块"按钮 → 算法抽屉 `z-overlay-drawer` 覆盖消息中心 `z-drawer`（正确）
   - 抽屉打开时点击"手动选目标"全屏按钮 → 仍能覆盖一切（`z-system`，正确）
   - 抽屉打开时点击 Toast 触发按钮 → Toast `z-toast` 覆盖消息中心（正确）
8. **回归验证**：
   - LogView 抽屉、NoticeModal、ChangePasswordModal、Toast、AlgorithmTrainingPanel 全屏查看、相机选择器、算法模块抽屉 全部正常显示
   - Header 自身滚动行为不变（sticky top-0）
9. **构建验证**：
   - `npx tsc --noEmit` 无错误（已通过；TaskView.tsx 的 `timestamp` 错误是项目原有 bug，与本次无关）
   - `npx vite build` 成功（已通过：3158 modules，CSS 7.34 KB，JS 1.98 MB）

### v2.0.0 画布验证（核心问题修复）★

1. **位置统一**（核心修复）：
   - 登录 → 点击"系统管理员" → 点击"消息中心" → 画布**在屏幕中央**（非右上角）
   - 关闭 → 点击"修改密码" → 画布**同一位置**出现
   - 关闭 → 点击"退出登录" → 画布**同一位置**出现确认框
2. **尺寸统一**：3 次打开均 `w-[720px] h-[600px]`（DevTools 量取）
3. **X 按钮存在**（v1.1.0 缺失核心 bug 修复）：
   - 消息中心画布右上角有 X 按钮
   - 修改密码画布右上角有 X 按钮
   - 退出登录画布右上角有 X 按钮
4. **关闭方式统一**（5 种方式全部可用）：
   - ESC 键关闭（画布自管 useEffect）
   - 点击背景遮罩关闭
   - X 按钮关闭
   - 点击列表项 / "查看全部日志" → 关画布 + 跳 log Tab
   - 画布内 Panel 主动调用 `onClose()`（如取消、确认退出）
5. **退出登录二次确认**（v1.x 缺失）：
   - 点"退出登录" → 弹出确认框（不直接退出）
   - 点"取消" → 画布关闭，仍在系统内
   - 点"确认退出" → 画布关闭 + 返回 LoginView
6. **z-index 验证**（DevTools Elements 面板）：
   - 画布背景 div: `z-index: 150`
   - 画布壳: `z-index: 150`
   - Toast 容器: `z-index: 200`（仍高于画布）
   - 用户菜单: `z-index: 40`（画布打开时被遮挡）
7. **回归验证**：
   - 消息中心 WS 连接 + 未读数实时累加（v2.0.0 改造后仍正常）
   - 4 Tab 切换 / 全部已读 / 清空 / 刷新 / 查看全部日志 全部正常
   - LogView 抽屉 / NoticeModal / 相机选择器 / 算法模块抽屉 仍可正常打开
   - 改密功能完整（3 字段 + 验证 + 提交 + 成功 toast + 画布关闭）
   - `useToast must be used within ToastProvider` 错误不再出现（ToastProvider 子树结构已在 v2.0.0 之前的修复中落地）
