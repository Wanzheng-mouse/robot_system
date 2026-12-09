# 08 · 全局设计系统（UI 统一规范）

> 2026-12-03 完成全局视觉归一。所有新页面必须使用本规范；旧页面逐步替换。

---

## 1. 设计 Token

| 类别 | Token | 值 |
|---|---|---|
| 主色 | `--primary` | `#4338CA`（暗色 `#818CF8`） |
| 成功/警告/危险 | `--success` / `--warning` / `--danger` | Emerald / Amber / Rose |
| 表面 | `--bg` / `--surface` / `--surface-hover` | 白 / Slate-50 / Slate-100（暗色自动切换） |
| 边框 | `--border` / `--border-strong` | Slate-200 / Slate-300 |
| 文本 | `--text` / `--text-secondary` / `--text-muted` | Slate-900 / 600 / 500 |
| 卡片圆角 | `--radius-card` | 32px（`rounded-3xl`） |
| 面板圆角 | `--radius-panel` | 40px（`rounded-[2.5rem]`） |
| 控件圆角 | `--radius-control` | 16px（`rounded-xl`） |
| 卡片阴影 | `--shadow-card` | `0 14px 44px -28px rgba(15,23,42,.28)` |

### 圆角规范（已全局归一）

| 场景 | 类 |
|---|---|
| 页面级面板 / Hero | `rounded-[2.5rem]` |
| 卡片 | `rounded-3xl`（32px） |
| 输入框 / 小卡片 | `rounded-2xl`（24px） |
| 按钮 / 标签 / 下拉 | `rounded-xl`（16px） |

> 不再使用 `rounded-[3rem]/[3.5rem]/[4rem]/[2.25rem]/[2rem]/[1.5rem]` 等任意值。

### 字号下限

- 全站禁止 6–9px 字号（已在源码清零，并保留 CSS 兜底到 10px）。
- 关键标签 10–11px，正文 12–14px，页面标题 24–30px，指标数字 18–24px。
- 等宽数字使用 `.mono`（tabular-nums）。

---

## 2. 页面骨架

```html
<div class="ds-page space-y-6">        <!-- 标准 1600px 居中 -->
  <div class="ds-page-header">
    <div>
      <h1 class="ds-page-title">页面标题</h1>
      <p class="ds-page-subtitle">说明文字</p>
    </div>
    <div class="ds-page-actions">…</div>
  </div>

  <section class="ds-card p-7 space-y-5">…</section>
</div>
```

- 宽屏页面（监控/示教）使用 `ds-page ds-page-wide`（1800px）。
- 主内容区统一使用 `.ds-app-main` 极浅渐变背景，白卡片形成层级。

---

## 3. 组件类

| 组件 | 类 |
|---|---|
| 卡片 | `.ds-card` / `.ds-card-lg` / `.ds-card-sm` / `.ds-card-hover` |
| 卡片头/体 | `.ds-card-header` / `.ds-card-body` |
| 按钮 | `.ds-btn` + `.ds-btn-primary/secondary/danger/success/warning/ghost`；`.ds-btn-sm/lg/icon` |
| 输入/下拉 | `.ds-input` / `.ds-select` / `.ds-label` / `.ds-help` |
| 徽章 | `.ds-badge` + `.ds-badge-success/warning/danger/info/primary` |
| 指标块 | `.ds-kpi` / `.ds-kpi-label` / `.ds-kpi-value` |
| 空态 | `.ds-empty` / `.ds-empty-title` / `.ds-empty-desc` |
| 分割线 | `.ds-divider` |

---

## 4. 本次全局归一内容

1. **圆角**：全仓库任意圆角值归一为 4 档（40/32/24/16px）。
2. **字号**：移除全部 6–9px 字号；保留 10px 兜底规则。
3. **页面容器**：监控/示教 1800px，其余 1600px；统一主背景渐变。
4. **卡片**：配置、任务、日志、标定中心统一为 `.ds-card`；日志图表卡允许溢出（tooltip）。
5. **顶部栏**：CPU/内存/GPU/温度指标 chip 统一为 10px 标签 + 12px 数值 + 16px 圆角。
6. **侧栏**：菜单项圆角统一为 `rounded-xl`。
7. **新增页面**：
   - 标定中心：深色 Hero + 4 步导航 + 编号分区卡片。
   - 示教 Jog：工业深色控制卡 + 分段选择器 + 大号点动按钮。

---

## 5. 使用规则

- 新页面优先使用 `.ds-*` 类，不再手写 `bg-white rounded-… border … shadow-…`。
- 颜色使用语义 token（primary/success/warning/danger），不要新增相近色。
- 页面内最多两级标题（页面标题 / 卡片标题），避免字号层级混乱。
- 所有可点击元素必须有 `hover` 与 `focus-visible` 状态。
- 数据密集页面允许 `text-xs`（12px）与 10px 标签，但禁止更小。
- 深色模式：`.ds-*` 已使用 token；旧页面仍有硬编码颜色，后续 G7 统一迁移。

---

## 6. 已知未完成项

- 旧页面（监控/示教/登录）仍有部分硬编码渐变与 `shadow-2xl`，后续按 G7 逐步替换为 token。
- 深色模式未做全量回归；新组件已支持，旧页面需专项检查。
- 图表、3D 视口属于特例，不强制使用 `.ds-card`。
