# TaskView 组件

## 一、概述

任务管理页面，负责生产任务的创建、执行追踪、历史记录管理。任务执行时会跳转到 MonitorView 形成完整闭环。

**文件位置**：`components/TaskView.tsx`

**依赖 hooks**：
- useTaskLogic

---

## 二、Props 接口

```typescript
interface TaskViewProps {
  currentTask: any;
  history: any[];
  onStartTask: (task: any) => void;
  userRole: RoleType;
  systemMode: SystemMode;
  username?: string;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| currentTask | `Task \| null` | 当前正在执行的任务 |
| history | `Task[]` | 任务历史列表 |
| onStartTask | `(task: Task) => void` | 启动任务回调 |
| userRole | `RoleType` | 当前用户角色 |
| systemMode | `SystemMode` | 系统模式 |
| username | `string` | 当前用户名 |

---

## 三、任务类型

```typescript
const TASK_TYPE_MAP: Record<TaskType, { label: string; icon: any; color: string; bg: string }> = {
  grasp:   { label: '抓取', icon: Package,   color: 'var(--primary)', bg: 'var(--primary-bg)' },
  place:   { label: '堆叠', icon: Layers,   color: 'var(--camera-local)', bg: 'var(--camera-local-bg)' },
  inspect: { label: '扫描', icon: Target,  color: 'var(--accent)',   bg: 'var(--accent-bg)' },
  teach:   { label: '循环', icon: Clock,    color: 'var(--warning)',  bg: 'var(--warning-bg)' }
};
```

| 类型 | 标签 | 图标 | 颜色 |
|------|------|------|------|
| grasp | 抓取 | Package | primary |
| place | 堆叠 | Layers | camera-local |
| inspect | 扫描 | Target | accent |
| teach | 循环 | Clock | warning |

---

## 四、任务状态

```typescript
const STATUS_MAP: Record<TaskStatus, { label: string; color: string; bg: string; dot: string }> = {
  pending:   { label: '待执行', color: 'var(--text-muted)',  bg: 'var(--surface)', dot: 'var(--text-muted)' },
  running:   { label: '执行中', color: 'var(--primary)',  bg: 'var(--primary-bg)', dot: 'var(--primary)' },
  completed: { label: '已完成', color: 'var(--success)', bg: 'var(--success-bg)', dot: 'var(--success)' },
  failed:    { label: '已失败', color: 'var(--danger)',   bg: 'var(--danger-bg)',    dot: 'var(--danger)' },
  paused:    { label: '已暂停', color: 'var(--warning)',  bg: 'var(--warning-bg)',  dot: 'var(--warning)' }
};
```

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
    priority: formData.priority
  });

  if (ok) {
    setShowCreateForm(false);
    setFormData({ name: '', type: 'grasp', target: 'Zone-A', priority: 'normal', description: '' });
    fetchTasks();
  }
};
```

### 5.2 任务启动

```typescript
const handleStartTask = (task: Task) => {
  onStartTask(task);  // 回调到 App.tsx，切换到 MonitorView
};
```

### 5.3 任务筛选

```typescript
const [tab, setTab] = useState<'all' | 'pending' | 'running' | 'completed'>('all');

useEffect(() => {
  const map: Record<string, string> = { all: '', pending: 'pending', running: 'running', completed: 'completed' };
  setLocalStatusFilter(map[tab]);
  fetchTasksRef.current({ status: map[tab], page: 1 });
}, [tab]);
```

---

## 六、UI/UX 设计

### 6.1 布局结构

```
┌────────────────────────────────────────────────────────────┐
│  [待处理] [进行中] [已完成] [已失败] [全部]    [🔍 搜索]     │
├────────────────────────────────────────────────────────────┤
│  统计卡片区                                                  │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐    │
│  │ 总任务 │ │ 待执行 │ │ 进行中 │ │ 已完成 │ │ 完成率 │    │
│  └────────┘ └────────┘ └────────┘ └────────┘ └────────┘    │
├────────────────────────────────────────────────────────────┤
│  任务列表区                                                  │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ 任务名称 │ 类型 │ 目标 │ 优先级 │ 状态 │ 操作          │ │
│  ├────────────────────────────────────────────────────────┤ │
│  │ ...                                                    │ │
│  └────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────┘
```

---

## 七、注意事项

### 7.1 权限控制

- 仅有 Admin 可创建任务
- `isAdmin = userRole === 'admin'`

### 7.2 任务执行闭环

1. TaskView 创建/启动任务
2. App.tsx 接收回调，切换到 MonitorView
3. MonitorView 执行任务流程
4. 完成后更新任务状态

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| useTaskLogic.ts | `hooks/useTaskLogic.ts` | 任务逻辑 Hook |
| taskRoutes.js | `backend/routes/taskRoutes.js` | 任务 API |
| taskModel.js | `backend/db/taskModel.js` | 任务数据访问层 |
| MonitorView.tsx | `components/MonitorView.tsx` | 任务执行页面 |