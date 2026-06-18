# ⚠️ 本文档已迁移

**旧组件 `ChangePasswordModal.tsx` 已于 2026-06-01 物理删除。**

v2.0.0 起，修改密码功能由 [`<PasswordPanel>`](./password-panel.md) 承载，作为 [`<CentralCanvas>`](./central-canvas.md) 中央画布承载的 3 类面板之一。

**请访问新文档**：[`docs/components/password-panel.md`](./password-panel.md)

---

## 迁移摘要

| 维度 | v1.0.0 旧 | v2.0.0 新 |
|---|---|---|
| 文档 | 本文 | [`password-panel.md`](./password-panel.md) |
| 组件 | `components/ChangePasswordModal.tsx`（**已删除**） | `components/Canvas/Panels.tsx` 内 `PasswordPanel` |
| 承载方式 | 独立 modal 组件 | 画布内 panel |
| 尺寸 | `max-w-md` (448px) | 画布统一 720×600 |
| X 按钮 | 自身右上角 | 画布右上角统一 |
| ESC 关闭 | 自身 useEffect | 画布自管 |
| 点击背景关闭 | 自身背景 onClick | 画布自管 |
| "取消"按钮 | 无 | 新增 |
| 触发方式 | `<ChangePasswordModal open={showChangePassword} onClose={...} user={user} />` | `<CentralCanvas><PasswordPanel user={user} onClose={closePanel} /></CentralCanvas>` |

**保留本文档的原因**：
- 保护可能的旧 git 历史 / 外部链接 / 收藏书签
- 解释 v1.0.0 → v2.0.0 迁移路径

---

## 历史版本快照

<details>
<summary>v1.0.0（2026-05-29 初版）</summary>

修改密码弹窗组件，通过 Modal 形式让用户修改当前账户的密码。

**文件位置**：`components/ChangePasswordModal.tsx`（**已删除**）

**Props 接口**：
```typescript
interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  user: { displayName: string; role: string };
}
```

**核心功能**：
- 表单验证 3 条规则（必填、两次一致、≥ 6 位）
- API：`POST /api/user/change-password`
- 提交后 toast 反馈 + 清空表单 + onClose()

**变更历史**：
- v1.0.0：初版（独立 modal）
</details>
