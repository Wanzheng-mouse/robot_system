# AboutPanel —— 关于 IPRIS 面板 v2.3.0

> 关于面板,用户从顶部下拉菜单"支持 / 关于 IPRIS"进入,
> 在 `<CentralCanvas>` 画布壳中渲染(`z-account-panel: 150`)。

## 一、概述

AboutPanel 是用户了解系统版本、技术栈、运行状态的核心信息聚合面板。
v2.3.0 从"占位版"(4 个灰底表单行)升级为**7 区域**现代化设计,符合工业级
"About this app" 视觉标准。

## 二、7 区域速查表

| 区域 | 位置 | 内容 | 关键 Token |
|---|---|---|---|
| ① 顶部 Header | 画布顶部 | Info 图标 + "关于 IPRIS" + 副标题 | `from-indigo-50/60` |
| ② Hero 品牌区 | 居中,头牌位置 | 双圈品牌 mark + 光晕 + IPRIS 大字 + 版本 pill | `from-indigo-500 to-violet-600` + `blur-2xl` |
| ③ 3-up Bento | Hero 下方 | 实时视觉 / 任务调度 / 3D 示教 | `grid-cols-3 gap-2` |
| ④ 技术栈 badges | Bento 下方 | 8 个技术栈圆角 pill | `bg-slate-100` + `rounded-full` |
| ⑤ 系统状态 mini | 中下 | WS / 机械臂 / 当前用户 3 行 live 状态 | `bg-slate-50 rounded-xl` |
| ⑥ 外链行 | 底部 | GitHub / 文档 / 反馈 3 个图标按钮 | `hover:text-indigo-600` |
| ⑦ 版权 | 最底 | 自动年 + 副标题 | `text-[10px] text-slate-400` |

## 三、Props(v2.3.0 新增 5 个 live 数据 prop)

```ts
interface AboutPanelProps {
  onClose: () => void;                // 关闭回调(由画布壳 X 触发)
  appVersion: string;                 // 来自 App.tsx APP_VERSION
  buildDate: string;                  // 来自 App.tsx APP_BUILD_DATE (live)
  wsConnected: boolean;               // 来自 mc.drawerProps.wsConnected
  robotConnected: boolean | null;     // 来自 App.tsx state
  userRole: 'admin' | 'operator' | 'engineer';  // 来自 User
}
```

## 四、视觉规范

### 色板(全部来自 index.css tokens)
- 主品牌:`--primary #4338CA` → `--primary-light #6366F1`
- 渐变:`from-indigo-500 to-violet-600`
- 状态色:WS 绿 `emerald-500` / 机械臂绿红 / 用户 indigo-500
- 文本:`text-slate-800` (主) / `text-slate-500` (副) / `text-slate-400` (弱)

### 字号
- IPRIS Hero: `text-3xl font-black italic`
- 版本 pill: `text-[10px] font-black font-mono uppercase`
- 区块标题: `text-[10px] font-black uppercase tracking-widest text-slate-400`
- Bento 标签: `text-[11px] font-bold`
- 状态行: `text-[11px]` (label) + `text-[11px] font-bold` (value)

### 间距
- 容器: `p-6` + 区块间 `gap-6`
- Bento 内部: `gap-2`
- Badge 内部: `gap-1.5`

### 圆角
- 卡片: `rounded-xl` (12px)
- 徽章: `rounded-full`
- 品牌圈: `rounded-full`

## 五、数据流

```
App.tsx
  ├─ const APP_VERSION = '2.2.0'                 // 静态(跟 commit tag)
  ├─ const APP_BUILD_DATE = new Date()...         // 动态(每次启动计算)
  └─ <AboutPanel
       appVersion={APP_VERSION}
       buildDate={APP_BUILD_DATE}
       wsConnected={mc.drawerProps.wsConnected}   // 来自 useMessageCenter
       robotConnected={robotConnected}            // 来自 useState(null → bool)
       userRole={user.role}                       // 来自 user state
     />
```

## 六、复用项

- `Eye / Cpu / Box / Github / FileText / MessageSquare` —— lucide-react 图标
- `Info / Hexagon` —— 已存在图标
- `var(--role-*)` —— 角色 CSS 变量(index.css:143-151)
- `ABOUT_ROLE_LABEL_MAP` —— Panels.tsx 内部本地副本,避免跨文件耦合

## 七、v2.3.0 升级说明

### 修复 bug
- **版本号错误**:v2.1.0 → v2.2.0(随系统演进)
- **下拉 Footer 版本错误**:`NOTICE_VERSION` (1.0.0) → `APP_VERSION` (2.2.0)
- **构建日期 live**:硬编码 `2026-06-01` → `new Date().toISOString().slice(0,10)`

### 视觉升级
- 占位 6 边形 → 蓝紫渐变双圈品牌 mark
- 4 个表单行 → Bento + Badges + 状态 + 外链 + 自动版权
- 底部"关闭"按钮 → 移除(复用画布壳 X 按钮,与 Message/Password/Logout 对齐)

### 暗色模式
- 7 区域全部支持 `dark:` 前缀
- 卡片背景 `dark:bg-slate-800/60`
- 文本 `dark:text-slate-100/200/300/400/500` 分级

## 八、验证(端到端)

1. 登录 admin → 点头像 → 关于 IPRIS → 7 区域清晰呈现
2. 版本号: `v2.2.0 · 2026-06-02` (正确反映系统版本)
3. 系统状态:WS/机械臂/用户角色 3 行 live
4. 切到暗色 → 7 区域颜色协调
5. 关闭画布(X 按钮)→ 回到主界面
6. `npx tsc --noEmit && npx vite build` 通过

## 九、关联文件

- `components/Canvas/Panels.tsx:621-700` —— AboutPanel 实现
- `App.tsx:42-46` —— APP_VERSION / APP_BUILD_DATE 常量
- `App.tsx:626-635` —— AboutPanel 调用处
- `components/Canvas/CentralCanvas.tsx` —— 画布壳(z-account-panel)
