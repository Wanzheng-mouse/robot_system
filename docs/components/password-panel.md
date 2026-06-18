# PasswordPanel 组件

## 一、概述

修改密码面板组件，是 [`<CentralCanvas>`](./central-canvas.md) 中央画布承载的 3 类面板之一。通过点击 Header 右上角"系统管理员" → "修改密码"菜单项触发。

**v2.1.0 重要变化（密码安全基线升级）**：
- ✅ 后端路由从"不存在"→ **真实存在**：`POST /api/user/change-password` 已在 v2.1.0 创建（v2.0.0 之前前端 fetch 100% 404）
- ✅ 密码存储从**明文** → **bcrypt 哈希**（`bcrypt.hash(pwd, 12)`，`password_hash` 字段）
- ✅ 登录态从**无 session** → **express-session + cookie**（`ipris.sid`，8h 过期）
- ✅ 防爆破:**login + change-password 各 5 次/分钟/IP** 限流
- ✅ 审计日志:每次改密写入 `logModel.write({ category: '安全审计', event_data: { action, ip, ua } })`
- ✅ 后端校验:`MISSING_FIELDS / WEAK_PASSWORD / WRONG_CURRENT / SAME_PASSWORD / SERVER_ERROR` 5 类错误码,前端按 `field` 映射到具体 input
- ✅ API payload 变更:`body` **不再传 `username`**(改从 session.userId 查 user)
- ✅ 凭证传递:`credentials: 'include'`(session cookie 跨 fetch 携带)

**v2.0.0 重要变化**：
- ✅ 由独立 modal（`ChangePasswordModal.tsx`，`max-w-md` 屏幕中央）→ 画布内 panel（`PasswordPanel`，720×600 画布内）
- ✅ 由 `components/ChangePasswordModal.tsx`（**已删除**）→ `components/Canvas/Panels.tsx:168-306`
- ✅ 外层 `fixed inset-0` 包裹 / 自身 X 按钮 / 自身 ESC effect **全部删除**（由画布统一提供）
- ✅ 新增"取消"按钮（画布内必须显式取消以清空表单）

**文件位置**：`components/Canvas/Panels.tsx`（第 168-306 行）

**依赖组件**：
- [`<CentralCanvas>`](./central-canvas.md) —— 父级画布壳
- `<Toast>` —— 操作反馈

**版本**：v2.1.0（2026-06-01 密码安全基线升级）

---

## 二、Props 接口

```typescript
interface PasswordPanelProps {
  user: User;            // 当前用户信息（用于展示头像 + 提交 username）
  onClose: () => void;   // 关闭画布回调（提交成功 / 取消 / X / ESC 均触发）
}
```

| 属性 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `user` | `User` | 是 | 当前登录用户；展示 `displayName` + `role` + 提交时作为 `username` |
| `onClose` | `() => void` | 是 | 关闭回调；由 `<CentralCanvas>` 的 `closePanel` 提供，触发 `setActivePanel(null)` |

**无外部受控 state**：3 个 password 输入 + loading 均为组件内部 state（`useState`）。

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|---|---|---|---|
| `currentPassword` | `string` | `''` | 当前密码 |
| `newPassword` | `string` | `''` | 新密码 |
| `confirmPassword` | `string` | `''` | 确认新密码 |
| `loading` | `boolean` | `false` | 提交中状态（按钮 disabled + 文案切换） |

**state 生命周期**：
- 组件挂载时全部初始化为空
- 提交成功后手动 `setCurrentPassword('')` / `setNewPassword('')` / `setConfirmPassword('')`，再调用 `onClose()`
- 组件卸载时 state 自然丢失（无持久化需求）
- 画布关闭后再打开 → state 重新初始化为空（**这是 v1.x 模态的同款行为**）

---

## 四、核心功能实现

### 4.1 表单验证

```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!currentPassword || !newPassword || !confirmPassword) {
    toast.error('请填写所有密码字段');
    return;
  }
  if (newPassword !== confirmPassword) {
    toast.error('两次输入的密码不一致');
    return;
  }
  if (newPassword.length < 6) {
    toast.error('新密码长度不能少于6位');
    return;
  }
  // ...
};
```

### 4.2 API 调用（v2.1.0）

```typescript
const res = await fetch('/api/user/change-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include',  // v2.1.0:session cookie 携带
  body: JSON.stringify({
    currentPassword,
    newPassword
    // v2.1.0:username 字段已移除,改从 session.userId 查 user
  })
});
const data = await res.json();
if (data.success) {
  toast.success('密码修改成功');
  setCurrentPassword('');
  setNewPassword('');
  setConfirmPassword('');
  onClose();
} else {
  // v2.1.0:根据 data.code 映射到具体 input 显示 inline 错误
  // MISSING_FIELDS / WEAK_PASSWORD(field: 'new')
  // WRONG_CURRENT(field: 'current') / SAME_PASSWORD(field: 'new')
  toast.error(data.message || '密码修改失败');
}
```

**API 端点**：`POST /api/user/change-password`（v2.1.0 真实存在,受 `requireAuth + changePasswordLimiter` 保护）

**请求体**（v2.1.0）：
```json
{
  "currentPassword": "oldpass",
  "newPassword": "NewPass@2026"
}
```

**响应**（`success === true`）：
- `toast.success('密码修改成功')`
- 清空所有 input
- `onClose()` 关画布
- 后端 `logModel.write` 审计日志,category='安全审计'

**响应**（`success === false` + 错误码）：

| HTTP | `code` | `field` | 含义 | 前端处理 |
|---|---|---|---|---|
| 400 | `MISSING_FIELDS` | `new` | 必填字段为空 | inline 错误:红色横线 + 字段下方红字 |
| 400 | `WEAK_PASSWORD` | `new` | 密码不符合复杂度(8位+大小写+数字+特殊字符) | inline 错误:显示"新密码至少 8 位,含大小写字母、数字、特殊字符" |
| 400 | `SAME_PASSWORD` | `new` | 新密码与旧密码相同 | inline 错误 |
| 401 | `WRONG_CURRENT` | `current` | 旧密码错误 | inline 错误 + focus 当前密码字段 |
| 401 | `NO_SESSION` / `SESSION_INVALID` | — | 会话失效 | toast.error + 跳回登录 |
| 429 | `RATE_LIMIT` | — | 1 分钟内 ≥ 5 次 | toast.error 提示"过于频繁" |
| 500 | `SERVER_ERROR` | — | 服务器异常 | toast.error |

**网络异常**（`fetch` reject）：
- `toast.error('密码修改失败，请检查网络连接')`

---

## 五、UI/UX 设计

### 5.1 布局结构（画布 720×600 内）

```
┌────────────────────────────────────────────────┐
│ [Key] 修改密码                            [X]  │  ← Header (画布统一 X)
│      更新您的账户密码                            │
├────────────────────────────────────────────────┤
│  ┌──────────────────────────────────────┐      │  ← 用户卡片
│  │ [G] 系统管理员                         │      │
│  │     admin                              │      │
│  └──────────────────────────────────────┘      │
│                                                │
│  当前密码                                       │  ← 字段 1
│  [________________________________]            │
│                                                │
│  新密码                                         │  ← 字段 2
│  [________________________________]            │
│                                                │
│  确认新密码                                     │  ← 字段 3
│  [________________________________]            │
│                                                │
│  [      取消      ]  [     确认修改     ]        │  ← 双按钮
└────────────────────────────────────────────────┘
```

### 5.2 验证规则

| 规则 | 提示信息 | 触发时机 |
|---|---|---|
| 必填项为空 | "请填写所有密码字段" | handleSubmit 入口 |
| 两次密码不一致 | "两次输入的密码不一致" | newPassword !== confirmPassword |
| 新密码少于 6 位 | "新密码长度不能少于6位" | newPassword.length < 6 |

### 5.3 关键差异（v2.0.0 vs v1.0.0）

| 维度 | v1.0.0 `ChangePasswordModal` | v2.0.0 `PasswordPanel` |
|---|---|---|
| 文件位置 | `components/ChangePasswordModal.tsx`（**已删**） | `components/Canvas/Panels.tsx:168-306` |
| 承载方式 | 独立 modal 组件 | 画布内 panel |
| 外层包裹 | `AnimatePresence > fixed inset-0` | **删除**（由画布提供） |
| 尺寸 | `max-w-md` (448px) | 画布 720×600（panel 内部 `flex flex-col h-full`） |
| X 按钮 | 自身右上角 | **删除**（由画布右上角统一 X 提供） |
| ESC 关闭 | 自身 `useEffect` 监听 keydown | **删除**（由画布自管，见 `central-canvas.md` §5.1） |
| 点击背景关闭 | 自身背景 `onClick` | **删除**（由画布自管） |
| "取消"按钮 | **无** | **新增**（必须显式取消以清空表单） |
| 提交成功反馈 | toast + 自身 `onClose()` | toast + `onClose()`（回调指向画布 `closePanel`） |
| Props `open` | `{ open: boolean, onClose: () => void, user: ... }` | `{ user, onClose }`（无 `open` —— 由画布的 `activePanel` 控制） |

### 5.4 视觉细节

- **Header**：浅紫渐变 `bg-gradient-to-br from-indigo-50/50 to-white` + 紫色钥匙图标方块 + "修改密码"标题 + "更新您的账户密码"副标题 + `pr-14` 给 X 按钮留位
- **用户卡片**：`bg-slate-50 rounded-xl` 圆角浅灰背景 + 首字母大写头像（`w-10 h-10 rounded-full bg-indigo-100 text-indigo-600 font-bold`）
- **输入框**：标准 ds-input 风格（`border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-200`）
- **取消按钮**：`flex-1 text-slate-600 border border-slate-200 hover:bg-slate-50`
- **确认修改按钮**：`flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300`，loading 时显示"修改中..."

---

## 六、安全考虑（v2.1.0 升级）

| 项 | 说明 |
|---|---|
| 密码存储 | **bcrypt 哈希**(`bcrypt.hash(pwd, 12)`,`password_hash` 字段,不可逆) |
| 新密码复杂度 | 8 位+大小写+数字+特殊字符(前后端同一正则 `(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{8,}`) |
| 登录态 | **express-session** + cookie `ipris.sid`,8 小时过期,`httpOnly + sameSite=lax` |
| 频率限制 | login + change-password 各 5 次/分钟/IP(`express-rate-limit`) |
| 审计日志 | `logModel.write({ category: '安全审计', event_data: { action, ip, ua } })`,fire-and-forget |
| 提交前验证 | 4 条规则:非空 / 一致 / 复杂度 / 新旧不同 |
| 成功后清空 | `setCurrentPassword('')` / `setNewPassword('')` / `setConfirmPassword('')` |
| 失败后保留 | 输入保留,inline 错误聚焦首个错误字段,用户可继续编辑 |
| HTTPS | 应通过 HTTPS 提交密码（生产环境强制） |
| 密码不在日志 | fetch body 不会进入前端 console(项目无调试日志) |
| 旧密码验证 | `currentPassword` 字段必填并由后端 `bcrypt.compare` 校验 |

**已知风险（v2.1.0 已缓解）**：
- ✅ 密码明文存储(已改为 bcrypt)
- ✅ 暴力改密(已加 rate-limit)
- ✅ 改密无审计(已加 logModel.write)
- 前端校验可被绕过(恶意用户禁用 JS)→ **后端必重复校验** — v2.1.0 已在 `userRoutes.js` 后端 handler 严格 4 步校验
- 旧密码明文传输(HTTP body)→ 生产环境必须 HTTPS

---

## 七、状态重置

**手动重置**（成功后）：
```typescript
if (data.success) {
  setCurrentPassword('');
  setNewPassword('');
  setConfirmPassword('');
  onClose();
}
```

**自动重置**（画布关闭再打开）：组件卸载 → state 丢失 → 重新 mount → 空字符串

**取消按钮**：`type="button" onClick={onClose}` —— 不触发表单 submit，直接关画布（state 在卸载时自然清空）

---

## 八、可访问性

- **3 个 input**：`<input type="password">` + `<label>` 关联 + placeholder 提示
- **错误反馈**：`useToast().error()` —— 屏幕阅读器可读（toast 区域有 `aria-live="polite"`）
- **按钮焦点**：`type="submit"` 提交按钮 + `type="button"` 取消按钮，键盘可达
- **加载状态**：`disabled={loading}` 阻止重复提交 + 文案切换（"修改中..."）
- **焦点环**：项目全局 `:focus-visible` 已在 `index.css:239` 启用
- **文字对比度**：标签 `text-slate-500` on white 4.6:1（AA）

---

## 九、相关文件

| 文件 | 路径 | 说明 |
|---|---|---|
| `PasswordPanel` 组件 | `components/Canvas/Panels.tsx:168-306` | **主文件**（v2.0.0 起） |
| `<CentralCanvas>` 父组件 | `components/Canvas/CentralCanvas.tsx` | 画布壳（背景 / ESC / X） |
| `App.tsx` 用户菜单触发 | `App.tsx` | `onClick={() => { setShowUserMenu(false); setActivePanel('password'); }}` |
| `useToast` | `components/Toast.tsx` | 成功 / 失败反馈 |
| `User` 类型 | `types.ts` | Props 的 `user: User` |
| 父级画布文档 | [`docs/components/central-canvas.md`](./central-canvas.md) | 画布架构、动画、扩展指南 |
| API 后端路由 | `backend/routes/userRoutes.js` | `POST /api/user/change-password` |
| 旧 `ChangePasswordModal` 文档 | [`docs/components/change-password-modal.md`](./change-password-modal.md) | v1.0.0 历史（已重定向） |

---

## 十、变更历史

| 版本 | 日期 | 变更 |
|---|---|---|
| **v2.1.0** | 2026-06-01 | **安全基线升级**：后端路由 `POST /api/user/change-password` 从"不存在"→ 真实实现（`requireAuth + changePasswordLimiter + bcrypt.compare + 审计日志`）；密码存储从明文 → bcrypt 哈希（`password_hash` 字段,轮数 12）；新增 express-session + cookie 登录态（8h 过期）；新增 login + change-password 各 5 次/分钟/IP 限流；API payload 移除 `username` 字段(改从 session 查);新增 5 类错误码(MISSING_FIELDS/WEAK_PASSWORD/WRONG_CURRENT/SAME_PASSWORD/RATE_LIMIT/SERVER_ERROR);前端 `credentials: 'include'` 携带 session cookie |
| **v2.0.0** | 2026-06-01 | **承载迁移**：由 `ChangePasswordModal` 独立 modal → `PasswordPanel` 画布内 panel；删除外层 `fixed inset-0` / 自身 X 按钮 / 自身 ESC effect；新增"取消"按钮；`max-w-md` 限制移除（画布已固定 720×600）；`components/ChangePasswordModal.tsx` 物理删除 |
| v1.0.0 | 2026-05-29 | 初版：独立 modal，`max-w-md` 屏幕中央，表单验证 3 条规则，`POST /api/user/change-password` API |
