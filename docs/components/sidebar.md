# Sidebar 组件

## 一、概述

侧边栏导航组件，负责系统主导航菜单的渲染和交互。根据用户角色过滤可显示的菜单项，支持二级子菜单展开/收起。

**文件位置**：`components/Sidebar.tsx`

**依赖组件**：无

**依赖 hooks**：无

---

## 二、Props 接口

```typescript
interface SidebarProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
  activeMonitorSub: MonitorSubKey;
  onMonitorSubChange: (sub: MonitorSubKey) => void;
  userRole: RoleType;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| activeTab | `TabKey` | 当前激活的主 Tab |
| onTabChange | `(tab: TabKey) => void` | Tab 切换回调 |
| activeConfigSub | `ConfigSubKey` | 系统配置子项 |
| onConfigSubChange | `(sub: ConfigSubKey) => void` | 配置子项切换回调 |
| activeMonitorSub | `MonitorSubKey` | 监控子项 |
| onMonitorSubChange | `(sub: MonitorSubKey) => void` | 监控子项切换回调 |
| userRole | `RoleType` | 当前用户角色 |

---

## 三、菜单配置

### 3.1 主菜单项

```typescript
const menuItems = [
  { key: 'monitor', label: '可视化监控', icon: Monitor, roles: ['admin', 'operator', 'engineer'], hasChildren: true },
  { key: 'teach', label: '示教器控制', icon: Box, roles: ['admin', 'engineer'] },
  { key: 'config', label: '系统配置', icon: Sliders, roles: ['admin', 'engineer'], hasChildren: true },
  { key: 'task', label: '任务管理', icon: ListChecks, roles: ['admin', 'operator'] },
  { key: 'log', label: '诊断日志', icon: FileText, roles: ['admin', 'engineer'] }
];
```

| 菜单 | 角色可见性 | 说明 |
|------|----------|------|
| monitor | admin, operator, engineer | 可视化监控（视频/算法） |
| teach | admin, engineer | 示教器控制 |
| config | admin, engineer | 系统配置（参数/模型/算法/模板） |
| task | admin, operator | 任务管理 |
| log | admin, engineer | 诊断日志 |

### 3.2 系统配置子菜单

```typescript
const configSubItems = [
  { key: 'param', label: '参数配置', icon: SlidersHorizontal },
  { key: 'model', label: '模型管理', icon: Layers },
  { key: 'algorithm', label: '模型训练', icon: Cpu },
  { key: 'template', label: '模板库', icon: Target }
];
```

### 3.3 监控子菜单

```typescript
const monitorSubItems = [
  { key: 'video', label: '视频监控', icon: Video },
  { key: 'algorithm', label: '算法监控', icon: CpuIcon }
];
```

---

## 四、核心功能实现

### 4.1 角色过滤

```typescript
const filteredItems = menuItems.filter(item => item.roles.includes(userRole));
```

根据用户角色过滤菜单项，未授权的菜单不显示。

### 4.2 二级菜单展开

```typescript
const [isConfigExpanded, setIsConfigExpanded] = useState(false);
const [isMonitorExpanded, setIsMonitorExpanded] = useState(true);

const handleConfigClick = () => {
  onTabChange('config');
  setIsConfigExpanded(prev => !prev);
};
```

- config 和 monitor 菜单支持展开二级子菜单
- 其他菜单（task, teach, log）为普通菜单项

---

## 五、UI/UX 设计

### 5.1 布局结构

```
┌────────────────────────────────────┐
│  IPRIS Logo + 机械臂抓取系统        │
├────────────────────────────────────┤
│  导航菜单                           │
│  ┌────────────────────────────┐    │
│  │ 📊 可视化监控 ▼            │    │
│  │   ├─ 视频监控              │    │
│  │   └─ 算法监控              │    │
│  ├────────────────────────────┤    │
│  │ 📦 示教器控制              │    │
│  ├────────────────────────────┤    │
│  │ ⚙️ 系统配置 ▼              │    │
│  │   ├─ 参数配置              │    │
│  │   ├─ 模型管理              │    │
│  │   ├─ 模型训练              │    │
│  │   └─ 模板库                │    │
│  ├────────────────────────────┤    │
│  │ 📋 任务管理                │    │
│  ├────────────────────────────┤    │
│  │ 📝 诊断日志                │    │
│  └────────────────────────────┘    │
└────────────────────────────────────┘
```

### 5.2 样式变量

```css
--sidebar-bg           /* 背景渐变起始 */
--sidebar-bg-end       /* 背景渐变结束 */
--sidebar-border       /* 边框颜色 */
--sidebar-text         /* 文字颜色 */
--sidebar-text-hover   /* hover 文字颜色 */
--sidebar-active       /* 激活项背景 */
--sidebar-active-light /* 激活项背景亮色 */
--sidebar-glow         /* 激活项光晕 */
--sidebar-accent       /* 左侧指示条颜色 */
```

---

## 六、注意事项

### 6.1 状态联动

- 点击主菜单项会同时调用 `onTabChange` 和展开二级菜单
- 点击二级菜单项会调用 `onTabChange` 和 `onConfigSubChange` / `onMonitorSubChange`

### 6.2 样式实现

- 使用大量 CSS 变量实现主题一致性
- Active 状态有发光效果（box-shadow）
- 左侧有彩色指示条

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | 父组件，管理 Tab 状态 |
| types.ts | `types.ts` | TabKey, ConfigSubKey, MonitorSubKey 类型定义 |
| index.css | `index.css` | CSS 变量定义 |