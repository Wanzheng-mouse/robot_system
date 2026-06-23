# TaskView 组件

## 一、概述

任务管理页面。负责生产任务的**完整生命周期**：创建 → 启动 → 暂停 / 恢复 → 完成 / 失败 / 取消 → 重试 → 删除，并与 MonitorView 形成「执行 → 状态回写 → 详情查看」的闭环。

V1 起，TaskView 内部状态全部由 `useTaskLogic(user.username)` Hook 统一管理，**不再接收 props**；由 V1.1 渐进式视觉重设计改造，宽度、暗色、token 化与 4 个新展示组件（`StatusBadge` / `PriorityBadge` / `EmptyState` / `PageHeader`）到位。

**文件位置**：`components/TaskView.tsx`

**依赖组件**：
- `StatusBadge`（V1.1 抽出）
- `PriorityBadge`（V1.1 抽出）
- `EmptyState`（V1.1 抽出）
- `PageHeader`（V1.1 抽出）
- `TaskDetailPanel`（V1 新增，右侧滑出抽屉）

**依赖 hooks**：
- `useTaskLogic`（V1 大幅扩展：状态机/乐观锁/互斥 + 步骤管理）

---

## 二、Props 接口

V1 起，TaskView 不再接任何 props —— 改为内部通过 `useTaskLogic(user.username)` 自管 currentTask 派生。

```typescript
// V0 接口（已废弃）
interface TaskViewProps {
  currentTask: any;             // 父组件传入
  history: any[];               // 父组件传入
  onStartTask: (task: any) => void;
  userRole: RoleType;
  systemMode: SystemMode;
  username?: string;
}

// V1 接口（当前）
interface TaskViewProps {
  username: string;             // 仅用于 useTaskLogic 关联 operator
}
```

---

## 三、`useTaskLogic` Hook 返回接口

```typescript
interface UseTaskLogicReturn {
  // === 列表 + 统计 ===
  tasks: TaskItem[];
  stats: TaskStats;
  loading: boolean;
  refreshing: boolean;
  currentTask: TaskItem | null;          // 派生：第一个 running/paused
  total: number;
  totalPages: number;
  queryParams: { page; pageSize; status; keyword };

  // === 拉取 ===
  fetchTasks(params?): Promise<void>;
  fetchStats(): Promise<void>;
  fetchTaskDetail(id): Promise<TaskItem | null>;

  // === 状态机操作（V1 全部走乐观锁 + 状态机校验） ===
  createTask(data): Promise<boolean>;
  startTask(id): Promise<boolean>;       // pending → running；互斥校验
  pauseTask(id): Promise<boolean>;       // running → paused
  resumeTask(id): Promise<boolean>;      // paused → running
  cancelTask(id, reason?): Promise<boolean>;     // 任意非终态 → cancelled
  completeTask(id, resultPayload?): Promise<boolean>;   // → completed
  failTask(id, errorMsg): Promise<boolean>;      // → failed
  retryTask(id): Promise<boolean>;       // failed/cancelled → pending，retry_count+1
  updateProgress(id, progress): Promise<boolean>;
  deleteTask(id): Promise<boolean>;      // 需要 Admin

  // === 步骤管理（V1 新增，给 MonitorView 用） ===
  reportStepStart(taskId, stepName, stepOrder, pid?): Promise<number | null>;
  reportStepProgress(taskId, stepId, progress): Promise<boolean>;
  reportStepSuccess(taskId, stepId, resultPayload?): Promise<boolean>;
  reportStepFail(taskId, stepId, errorMsg): Promise<boolean>;

  // === 分页 / 筛选 ===
  setPage / setStatusFilter / setKeyword / goToPage;
}
```

---

## 四、任务状态（V1 升级为 6 状态 + 状态机）

### 4.1 状态定义

```typescript
type TaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
```

| 状态 | 中文 | 颜色 token | 触发场景 |
|------|------|-----------|---------|
| `pending`   | 待执行 | `--text-muted`  | 任务已创建，等待启动 |
| `running`   | 执行中 | `--primary`     | 任务正在执行 |
| `paused`    | 已暂停 | `--warning`     | 用户主动暂停 |
| `completed` | 已完成 | `--success`     | 流水线全部成功 |
| `failed`    | 已失败 | `--danger`      | 任意步骤报错 |
| `cancelled` | 已取消 | `--text-muted`  | 用户取消 / 急停中止 |

> V1 起新增 `cancelled`，原 V0 的 5 状态被替换为 6 状态。**所有状态徽章由 `StatusBadge` 组件统一渲染**，`TaskView` 和 `TaskDetailPanel` 不再各自维护 STATUS_MAP。

### 4.2 状态机

```
       ┌─→ failed ──────→ retry ─┐
       │                          ↓
pending ──→ running ──→ completed (终态)
   ↑         │   ↑                  
   │         ↓   │                  
   │       paused │                  
   │         │   │                  
   │   resume ↓   │                  
   │       running                  
   │                                  ↓
   └─────────────────←─ cancel ←── (任意非终态)
                                        
            急停 (emergency-stop) → 任意 running/paused → cancelled
```

合法转换表（其余均返回 `409 INVALID_TRANSITION`）：

| from \ to | pending | running | paused | completed | failed | cancelled |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| pending   | — | ✅ | ❌ | ❌ | ❌ | ✅ |
| running   | ❌ | — | ✅ | ✅ | ✅ | ✅ |
| paused    | ❌ | ✅ | — | ❌ | ✅ | ✅ |
| completed | ❌ | ❌ | ❌ | — | ❌ | ❌ |
| failed    | ✅(retry) | ❌ | ❌ | ❌ | — | ❌ |
| cancelled | ✅(retry) | ❌ | ❌ | ❌ | ❌ | — |

### 4.3 任务类型

```typescript
type TaskType = 'grasp' | 'place' | 'inspect' | 'teach';

const TASK_TYPE_MAP: Record<TaskType, { label: string; icon: any; color: string; bg: string }> = {
  grasp:   { label: '抓取', icon: Package,  color: 'var(--primary)',     bg: 'var(--primary-bg)' },
  place:   { label: '堆叠', icon: Layers,   color: 'var(--camera-local)', bg: 'var(--camera-local-bg)' },
  inspect: { label: '扫描', icon: Target,   color: 'var(--accent)',       bg: 'var(--accent-bg)' },
  teach:   { label: '循环', icon: Clock,    color: 'var(--warning)',      bg: 'var(--warning-bg)' }
};
```

### 4.4 任务优先级

```typescript
type TaskPriority = 'high' | 'normal' | 'low';
```

| 优先级 | 颜色 token | 徽章组件 |
|---|---|---|
| high   | `--danger`     | `<PriorityBadge priority="high" />`（红色） |
| normal | `--text-muted` | `<PriorityBadge priority="normal" />`（灰色） |
| low    | `--text-muted` | `<PriorityBadge priority="low" />`（灰色） |

---

## 五、核心功能实现

### 5.1 任务创建

```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!isAdmin || submitting) return;

  const ok = await createTask({
    name: formData.name || `任务 ${Date.now()}`,
    type: formData.type,
    target: formData.target,
    priority: formData.priority,
    description: formData.description
  });

  if (ok) {
    setShowCreateForm(false);
    setFormData({ name: '', type: 'grasp', target: 'Zone-A', priority: 'normal', description: '' });
  }
};
```

### 5.2 任务控制（V1：6 按钮动态渲染）

按钮组根据 `task.status` 动态决定可用操作，**完整保留权限判断 + 二次确认机制**：

| 状态 | 可见按钮 |
|---|---|
| pending   | 启动 · 查看详情 · 删除 |
| running   | 暂停 · 取消 · 查看详情 |
| paused    | 恢复 · 取消 · 查看详情 |
| completed | 查看详情 · 删除 |
| failed    | 重试 · 查看详情 · 删除 |
| cancelled | 重试 · 查看详情 · 删除 |

**二次确认**：取消（cancel）和删除（delete）有行内二次确认条：

```tsx
{confirmTarget === task.id ? (
  <span className="text-xs">确定？</span>
) : (
  <button onClick={() => setConfirmTarget(task.id)}>取消</button>
)}
```

### 5.3 任务筛选

```typescript
type Tab = 'all' | 'pending' | 'running' | 'paused' | 'completed' | 'failed';
const [tab, setTab] = useState<Tab>('all');

useEffect(() => {
  fetchTasks({ status: tab === 'all' ? '' : tab, page: 1 });
}, [tab]);
```

### 5.4 `TaskDetailPanel` 右滑抽屉（V1 新增）

点击「查看详情」或行内空白处，唤起右滑抽屉：

- 任务元信息（名称、类型、目标、优先级、状态、operator、错误信息、结果负载）
- 时间线（创建 / 启动 / 暂停累计 / 完成 / 取消 / 失败）
- 步骤时间线（`task_steps` 列表，从 `useTaskExecution` 写入）
- 控制按钮（继承自 5.2 节）
- **运行/暂停中每 5 秒自动刷新**（`useEffect setInterval`）

```tsx
import TaskDetailPanel from './TaskDetailPanel';

<TaskDetailPanel
  taskId={detailTaskId}
  onClose={() => setDetailTaskId(null)}
  onStart={startTask}
  onPause={pauseTask}
  // ... 其他 handler
/>
```

---

## 五、核心功能实现

### 5.1 任务创建

```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!isAdmin || submitting) return;
  setSubmitting(true);
  try {
    const ok = await createTask({
      name: formData.name || `任务 ${Date.now()}`,
      type: formData.type,
      target: formData.target,
      priority: formData.priority,
      description: formData.description
    });
    if (ok) {
      setFormData({ name: '', type: 'grasp', target: 'Zone-A', priority: 'normal', description: '' });
      setTab('pending');
    }
  } finally {
    setSubmitting(false);
  }
};
```

### 5.2 任务控制（V1：6 按钮动态渲染）

按钮组根据 `task.status` 动态决定可用操作，**完整保留权限判断 + 二次确认机制**：

| 状态 | 可见按钮 |
|---|---|
| pending   | 启动 · 查看详情 · 删除 |
| running   | 暂停 · 确认完成 · 取消 · 查看详情 |
| paused    | 继续 · 取消 · 查看详情 |
| completed | 查看详情 · 删除 |
| failed    | 重试 · 查看详情 · 删除 |
| cancelled | 重试 · 查看详情 · 删除 |

**二次确认**：取消（cancel）和删除（delete）有行内二次确认条（amber/rose 配色区分），替代了 V0 的直接操作。

### 5.3 任务筛选

```typescript
type Tab = 'all' | 'pending' | 'running' | 'completed' | 'failed';
const [tab, setTab] = useState<Tab>('all');

useEffect(() => {
  const map: Record<string, string> = {
    all: '', pending: 'pending', running: 'running',
    completed: 'completed', failed: 'failed'
  };
  setStatusFilter(map[tab] || '');
  fetchTasksRef.current({ status: map[tab] || '', page: 1 });
}, [tab]);
```

**Tab 标签映射**：`all→全部`、`pending→待执行`、`running→执行中`、`completed→已完成`、`failed→失败/取消`（合并 failed + cancelled 计数）。

### 5.4 `TaskDetailPanel` 右滑抽屉（V1 新增）

点击「查看详情」或行内空白处，唤起右滑抽屉：

- 任务元信息（名称、类型、目标、优先级、状态、operator、错误信息、结果负载）
- 时间线（创建 / 启动 / 暂停累计 / 完成 / 取消 / 失败）
- 步骤时间线（`task_steps` 列表，从 `useTaskExecution` 写入）
- 控制按钮（继承自 5.2 节，根据 status 动态渲染）
- **运行/暂停中每 5 秒自动刷新**（`useEffect setInterval`）
- 操作按钮带 loading 状态（`Loader2` spinner）和二次确认（cancel/delete）

```tsx
<TaskDetailPanel
  taskId={detailTaskId}
  onClose={() => setDetailTaskId(null)}
  userRole={userRole}
  systemMode={systemMode}
/>
```

### 5.5 数据导出增强

V1 起导出字段从 8 个扩展到 14 个，新增 `progress`、`retry_count`、`started_at`、`completed_at`、`cancelled_at`、`error_msg`，支持 JSON / CSV 两种格式。

---

## 六、新增子组件 API

### 6.1 `StatusBadge`

统一渲染 6 种任务状态徽章，颜色走 CSS variable token，自动适配 dark mode。

```typescript
interface StatusBadgeProps {
  status: TaskStatus;              // 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'
  size?: 'sm' | 'md';              // 默认 'sm'
  withDot?: boolean;               // 是否显示圆点，默认 true
}
```

### 6.2 `PriorityBadge`

渲染 3 种优先级徽章，仅 `high` 有语义色（danger red），normal/low 用 muted 灰色。

```typescript
interface PriorityBadgeProps {
  priority: TaskPriority;          // 'high' | 'normal' | 'low'
}
```

### 6.3 `EmptyState`

根据当前 tab 显示对应的空状态插画 + 提示文案。

```typescript
interface EmptyStateProps {
  type: EmptyType;                 // 'all' | 'pending' | 'running' | 'completed' | 'failed'
  isAdmin?: boolean;               // 是否显示「创建一个任务」CTA
  onCreate?: () => void;           // CTA 点击回调（聚焦输入框）
}
```

### 6.4 `PageHeader`

页面级 H1 + 副标题 + eyebrow 图标，不含工具栏（保守设计，与其他 4 个主界面保持一致）。

```typescript
interface PageHeaderProps {
  icon?: React.ComponentType;      // eyebrow 左侧图标
  eyebrow?: string;                // 顶部小标签如 "Task Management"
  title: string;                   // H1 标题
  subtitle?: string;               // 副标题
}
```

---

## 七、UI/UX 设计（V1.1 重设计后）

### 7.1 视觉规范

| 维度 | 取值 |
|---|---|
| 顶层宽度 | `max-w-[1600px] mx-auto`（对齐 ConfigView） |
| 主间距 | `px-6 space-y-6` |
| 卡片 | `rounded-2xl border border-slate-100 dark:border-slate-800` |
| 业务语义色 | 全部走 `var(--*)` token（priority / status / tab selected） |
| 基础布局色 | Tailwind slate 系列 + `dark:` 配套 |
| Hero 渐变 | `from-indigo-900 to-violet-900`（**品牌视觉锚点**，保留原状） |
| 入场动效 | `framer-motion` `duration 0.25` 缓动 |

### 7.2 布局结构

```
┌─ PageHeader (icon + eyebrow "Task Management" + H1 + 副标题) ─┐
│                                                                │
├─ 统计卡区 (5 张：总/待/运行/暂停/完成/失败/取消) ─────────────┤
│  ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐ ┌────┐            │
│  │ 总 │ │待执│ │执行│ │暂停│ │完成│ │失败│ │取消│            │
│  └────┘ └────┘ └────┘ └────┘ └────┘ └────┘ └────┘            │
│                                                                │
├─ 活动卡 (Hero 渐变 / 180px Zap / 当前 currentTask) ────────────┤
│                                                                │
├─ 创建任务卡 (Admin 可见 / 表单) ──────────────────────────────┤
│                                                                │
├─ 任务列表卡 (Tab + 搜索 + 列表 + 分页) ──────────────────────┤
│  ┌─ Tab: 全部 / 待 / 运 / 暂 / 成 / 败 ──┬─ 搜索框 ─┐        │
│  ├─────────────────────────────────────────────────────┤        │
│  │ # │ 名称 │ 类型 │ 目标 │ 优先级 │ 状态 │ 操作 │        │
│  ├─────────────────────────────────────────────────────┤        │
│  │  1 │  ...  ...                                   │        │
│  └─────────────────────────────────────────────────────┘        │
│  分页: < 1 2 3 ... 12 >                                        │
│                                                                │
├─ 操作说明 (可折叠，默认收起) ────────────────────────────────┤
│                                                                │
└────────────────────────────────────────────────────────────────┘
       ↘ 点击「查看详情」→ 右滑 TaskDetailPanel
```

### 7.3 关键设计决策

- **Help 折叠**：默认收起 + AnimatePresence 高度动效，避免常驻 6 条说明占位
- **空状态分 5 种**：all/pending/running/completed/failed，每种独立插画 + 文案
- **优先级徽章仅高优先显示**：避免列表行噪音
- **重试/暂停累计徽章**：仅当 `retry_count > 0` / `paused_duration_ms > 0` 时显示
- **行内二次确认**：替代 Modal，不打断列表浏览

---

## 八、注意事项

### 8.1 权限控制

| 角色 | 可见操作 |
|---|---|
| Admin    | 创建、启动、暂停、恢复、取消、完成、失败、重试、删除、查看 |
| Operator | 启动、暂停、恢复、取消、查看 |
| Engineer | 仅查看 |

### 8.2 互斥保证

- 服务端：`getFirstRunningTask()` 在 start 时检查 → 已有 running 任务则返回 `409 TASK_BUSY`
- 客户端：启动按钮在 `tasks.some(t => t.status === 'running')` 时禁用

### 8.3 乐观锁（version 字段）

- 每次状态变更 `version + 1`
- 并发冲突时返回 `409 VERSION_CONFLICT`
- 前端收到冲突时自动重新拉取详情（`refreshCurrentTask`）

### 8.4 急停联动

`POST /api/robot/emergency-stop` 会同时调用 `cancelTask` 把所有 `running` / `paused` 任务置为 `cancelled`，error_msg = "急停中止"。

### 8.5 步骤回写

`useTaskExecution(currentTaskId)` 写在 MonitorView 中，调用 `begin('detect', 1) → succeed / fail` 即写入 `task_steps` 表（fail-safe：失败也不影响主流程）。

### 8.6 架构变更（V0 → V1）

| 维度 | V0 | V1 |
|---|---|---|
| 状态所有权 | App.tsx 容器 | `useTaskLogic` Hook |
| TaskView Props | `currentTask`, `history`, `onStartTask` | 仅 `username` |
| 任务 CRUD | 分散在各组件 | 统一经 `apiCall()` 包装器 |
| 状态数 | 5 种 | 6 种（新增 `cancelled`） |
| 详情查看 | 行内展开 | 右滑 `TaskDetailPanel` 抽屉 |
| 徽章渲染 | 各自维护 `STATUS_MAP` | 抽为 `StatusBadge` / `PriorityBadge` |
| 暗色模式 | 不支持 | 全面支持 `dark:` |
| 导出字段 | 8 个 | 14 个（新增 progress, retry_count, timestamps, error_msg） |

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| `TaskView.tsx` | `components/TaskView.tsx` | 主组件 |
| `TaskDetailPanel.tsx` | `components/TaskDetailPanel.tsx` | V1 详情抽屉 |
| `StatusBadge.tsx` | `components/StatusBadge.tsx` | V1.1 状态徽章 |
| `PriorityBadge.tsx` | `components/PriorityBadge.tsx` | V1.1 优先级徽章 |
| `EmptyState.tsx` | `components/EmptyState.tsx` | V1.1 空状态 |
| `PageHeader.tsx` | `components/PageHeader.tsx` | V1.1 页面标题 |
| `useTaskLogic.ts` | `hooks/useTaskLogic.ts` | V1 业务逻辑 hook |
| `useTaskExecution.ts` | `hooks/useTaskExecution.ts` | V1 步骤回写 hook |
| `taskRoutes.js` | `backend/routes/taskRoutes.js` | 任务 REST API |
| `taskModel.js` | `backend/db/taskModel.js` | 任务数据访问 + 状态机 |
| `migrations/taskV1.js` | `backend/db/migrations/taskV1.js` | V1 schema 迁移 |
| `MonitorView.tsx` | `components/MonitorView.tsx` | 调用 useTaskExecution 写入步骤 |

最后更新：2026-06-21
