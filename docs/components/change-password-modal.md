# ChangePasswordModal 组件

## 一、概述

修改密码弹窗组件，通过 Modal 形式让用户修改当前账户的密码。

**文件位置**：`components/ChangePasswordModal.tsx`

**依赖组件**：
- Toast（用于操作反馈）

---

## 二、Props 接口

```typescript
interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  user: {
    displayName: string;
    role: string;
  };
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| open | `boolean` | 是否显示弹窗 |
| onClose | `() => void` | 关闭弹窗回调 |
| user | `{ displayName, role }` | 当前用户信息 |

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| currentPassword | `string` | `''` | 当前密码 |
| newPassword | `string` | `''` | 新密码 |
| confirmPassword | `string` | `''` | 确认新密码 |
| loading | `boolean` | `false` | 提交中状态 |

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

### 4.2 API 调用

```typescript
const res = await fetch('/api/user/change-password', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    username: user.displayName,
    currentPassword,
    newPassword
  })
});
const data = await res.json();
if (data.success) {
  toast.success('密码修改成功');
  onClose();
} else {
  toast.error(data.message || '密码修改失败');
}
```

**API 端点**：`POST /api/user/change-password`

---

## 五、UI/UX 设计

### 5.1 布局结构

```
┌──────────────────────────────────────┐
│  [Key] 修改密码                       │
│                    [X]               │
├──────────────────────────────────────┤
│  [用户头像] displayName              │
│            role                      │
├──────────────────────────────────────┤
│  当前密码: [________________]        │
│  新密码:   [________________]        │
│  确认密码: [________________]        │
│                                      │
│  [确认修改]                          │
└──────────────────────────────────────┘
```

### 5.2 验证规则

| 规则 | 提示信息 |
|------|----------|
| 必填项为空 | "请填写所有密码字段" |
| 两次密码不一致 | "两次输入的密码不一致" |
| 新密码少于 6 位 | "新密码长度不能少于6位" |

---

## 六、注意事项

### 6.1 安全考虑

- 新密码长度至少 6 位
- 提交前进行前端验证
- 成功后自动清空表单

### 6.2 状态重置

```typescript
if (data.success) {
  setCurrentPassword('');
  setNewPassword('');
  setConfirmPassword('');
  onClose();
}
```

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | ChangePasswordModal 使用位置 |
| userRoutes.js | `backend/routes/userRoutes.js` | 修改密码 API |