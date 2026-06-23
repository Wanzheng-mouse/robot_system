# LogView 组件

## 一、概述

诊断日志页面，用于查看、搜索、筛选、导出系统运行日志。支持按事件类型、子分类、级别、分类、关键词、日期范围多维筛选，提供 4 统计卡 + 4 图表（折线 / 环形 / 分类 Top / 24h 时段柱）+ 实时日志流（react-window 虚拟滚动）的完整可视化诊断台。

**文件位置**：`components/LogView.tsx`（约 1392 行）

**依赖组件**：无

**依赖 hooks**：`useLogLogic`（`hooks/useLogLogic.ts`）

**V3.2 起**：自动滚动特性已移除（react-window 1.8.11 commit 写回竞态无法稳定工作），工具栏以静态「手动滚动模式」徽章呈现。

---

## 二、Props 接口

```typescript
interface LogViewProps {
  userRole: RoleType;     // 保留供未来按角色显示删除/清空按钮（V3.2 起实际以 _userRole 形式接收并标记未使用）
  systemMode: SystemMode; // 保留供未来联动系统模式（当前未使用）
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| userRole | `RoleType` | 当前用户角色（**V3.2 起在函数体内以 `_userRole` 下划线前缀接收**，表示当前未消费，未来可按角色控制删除/清空按钮可见性） |
| systemMode | `SystemMode` | 系统模式（当前未使用，V3.2 同上） |

---

## 三、状态管理

### 3.1 来自 `useLogLogic` Hook

| 状态 | 类型 | 用途 |
|------|------|------|
| `logs` | `LogEntry[]` | 当前页日志列表（WS 推送直接 unshift 到头部，截断至 50 条） |
| `categories` | `string[]` | 所有分类（用于高级筛选下拉） |
| `eventTypeRegistry` | `EventTypeInfo[]` | 6 事件类型 × 子分类注册表（用于 Tab + 子分类联动） |
| `subTypeCache` | `Record<string, SubTypeInfo[]>` | 懒加载子分类缓存（按 event_type 索引） |
| `stats` | `StatsInfo` | 4 统计卡数据（总/错误/警告/成功） |
| `dailyStats` | `DailyStatPoint[]` | 趋势折线图数据（按 granularity 智能粒度） |
| `categoryStats` | `CategoryStatPoint[]` | 分类 Top 条形图数据 |
| `hourlyStats` | `HourlyStatPoint[]` | 24h 时段柱图数据 |
| `eventTypeStats` | `EventTypeStatPoint[]` | 事件类型环形图（all 模式） |
| `subTypeStats` | `SubTypeStat[]` | 子分类环形图（选中 event_type 模式） |
| `loading` | `boolean` | 列表加载态 |
| `totalPages` / `total` | `number` | 分页 |
| `wsConnected` | `boolean` | WebSocket 连接状态 |
| `queryParams` | `LogQueryParams` | 当前筛选条件（event_type/sub_type/level/category/keyword/startDate/endDate/page/pageSize/sort/order） |
| `timeRange` | `TimeRange` | 趋势图时间范围（`'24h' \| '7d' \| '30d' \| '90d' \| '365d'`） |
| `paused` | `boolean` | WS 接收暂停状态（V2 真暂停：pausedRef 模式） |

### 3.2 本地状态

| 状态 | 类型 | 初始值 | 持久化 | 说明 |
|------|------|--------|--------|------|
| `showFilters` | `boolean` | `false` | — | 筛选面板展开状态 |
| `keywordInput` | `string` | `''` | — | 搜索关键词输入（按 Enter 提交） |
| `selectedLog` | `LogEntry \| null` | `null` | — | 详情 Drawer 当前选中日志 |
| `density` | `Density` | `'comfortable'` | `localStorage.logview.density` | 紧凑 / 舒适模式 |
| `jumpPage` | `string` | `''` | — | 跳页输入 |
| `listHeight` | `number` | `460` | — | 列表容器自适应高度（ResizeObserver） |

> **V3.2 移除**：`autoScroll` / `setAutoScroll` 状态变量已删除（原 useEffect + rAF 仍无法稳定滚动）。

---

## 四、核心功能实现

### 4.1 数据消费（`useLogLogic`）

```typescript
const {
  logs, categories, eventTypeRegistry, subTypeCache,
  stats, dailyStats, categoryStats, hourlyStats, eventTypeStats, subTypeStats,
  loading, totalPages, total,
  wsConnected, queryParams, updateQuery, goToPage, refresh,
  fetchHourlyStats, fetchSubTypes,
  timeRange, setRange,
  paused, setPaused
} = useLogLogic();
```

**方法清单**（详见 [diagnostic-logs.md §8.1](../diagnostic-logs.md#81-useloglogic-hook)）：

- `updateQuery(partial)` — 部分更新 queryParams
- `goToPage(n)` — 跳页
- `refresh()` — 强制刷新
- `setRange(r: TimeRange)` — 切换时间范围（V2 智能粒度）
- `setPaused(b: boolean)` — WS 暂停（V2 真暂停）
- `fetchStatsByGranularity` / `fetchSubTypeStats` / `fetchHourlyStats` / `fetchSubTypes` — 各类数据拉取

### 4.2 密度模式（V3）

- `density` 持久化到 `localStorage.logview.density`（`'compact' | 'comfortable'`）
- 触发重渲染：所有日志行 + 4 个图表卡片自适应尺寸
- 详见 [diagnostic-logs.md §8.4.1](../diagnostic-logs.md#841-密度模式compact--comfortable)

### 4.3 日志导出

```typescript
const exportLogs = (format: 'json' | 'csv') => {
  const data = logs.map(log => ({
    时间: log.timestamp, 类型: log.event_type, 级别: log.level,
    分类: log.category, 消息: log.message, 操作员: log.operator || '',
    详情: JSON.stringify(log.event_data)
  }));
  // ... Blob / a.click() / URL.revokeObjectURL
};
```

### 4.4 自动滚动（**V3.2 已移除**）

- 原实现：`useEffect` + `requestAnimationFrame` + `listRef.current.scrollToItem(0, 'start')`
- 失败原因：react-window 1.8.11 commit 写回竞态，即便 rAF 仍无法稳定工作
- V3.2 决策：彻底删除 toggle 按钮，工具栏原位替换为静态徽章「手动滚动模式」
- 状态变量 / listRef / outerRef / useLayoutEffect / requestAnimationFrame 全部清理
- 新日志到达时列表正常增长（`logs.length` + 1），但**不滚屏**（这是预期行为）

---

## 五、UI/UX 设计

### 5.1 布局结构（V3.2）

```
┌─────────────────────────────────────────────────────────────────────┐
│ 系统诊断日志                          [紧凑][舒适]  [🟢实时监听]     │
│ 实时监控系统运行状态、用户操作与算法事件流                            │
├─────────────────────────────────────────────────────────────────────┤
│ [搜索框 + 关键词 ⌘K] [搜索] [筛选 2] [刷新]                          │
│ 事件类型  [全部][系统][机械臂][任务][算法]...                         │
├─────────────────────────────────────────────────────────────────────┤
│ ┌─统计卡──────────────────────────────────────────────────────────┐  │
│ │  总日志   │   错误   │   警告   │   成功   │                    │  │
│ └──────────────────────────────────────────────────────────────────┘  │
│ ┌─趋势分析(8列)───────────────┐  ┌─事件类型分布(4列)────────────┐  │
│ │ 24h 7d 30d 季度 年度         │  │   ●事件类型或子分类分布        │  │
│ │ 智能粒度折线                 │  │   中心数字 + 软背景 chip 列表  │  │
│ └──────────────────────────────┘  └────────────────────────────────┘  │
│ ┌─分类 TOP 排行(6列)──────────┐  ┌─24h 时段分布(6列)────────────┐  │
│ │ 错误标记 + 渐变条            │  │   0-23 时段柱状图              │  │
│ └──────────────────────────────┘  └────────────────────────────────┘  │
│ ┌─日志流(深色控制台)────────────────────────────────────────────┐   │
│ │  📟 日志流  共 1,234 条  [⏸ 监听中]  [手动滚动模式] [CSV] [JSON]│   │
│ │  ▌ 06-01 14:23:05  [系统]  [信息] [系统] 系统服务启动成功...   │   │
│ │  ▌ 06-01 14:23:10  [算法]  [成功] [算法结果] 检测到 5 个目标.. │   │
│ │  > 正在监听遥测数据流...            « ‹ 1/10 › » 跳转 [_] [Go] │   │
│ └──────────────────────────────────────────────────────────────────┘  │
│ ┌─详情 Drawer（点击行打开）─────────────────────────────────────┐    │
│ │ 完整 JSON 字段 / 5 色语法高亮 / 复制按钮                       │    │
│ └─────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────┘
```

### 5.2 4 统计卡

| 标签 | 图标 | accent | 数据源 |
|------|------|--------|--------|
| 总日志 | `Database` | indigo | `stats.total` |
| 错误 | `Bug` | rose | `stats.errorCount` |
| 警告 | `AlertTriangle` | amber | `stats.warnCount` |
| 成功 | `CheckCircle` | emerald | `stats.successCount` |

### 5.3 4 图表组件

| 组件 | 文件位置 | 数据源 | 关键交互 |
|------|----------|--------|----------|
| `TrendLineChart` | 行 217-289 | `dailyStats` | 顶部 5 档时间 tabs（24h/7d/30d/90d/365d）+ 智能粒度 |
| `EventTypeDonut` | 行 314-424 | `eventTypeStats` 或 `subTypeStats` | 选中 event_type 时切换为子分类分布；中心数字 + 软背景 chip 列表 |
| `CategoryBarChart` | 行 426-481 | `categoryStats` | Top 8 分类横向条形 + 错误标记 |
| `HourlyBarChart` | 行 485-528 | `hourlyStats` | 24h 时段柱状 + 错误数叠加 |

### 5.4 日志行（`LogRow`）布局

```tsx
<div className="group flex items-center gap-3 px-3 {rowPyCls} cursor-pointer ...">
  <div className="w-1 h-3/5 rounded-sm shrink-0 {LEVEL_BAR[level]}" />  {/* 严重程度左侧色条 */}
  <span className="{tsSizeCls} font-mono text-slate-500 tabular-nums w-[88px]">{ts}</span>  {/* MM-DD HH:MM:SS */}
  <span className="px-1.5 py-0.5 rounded text-[10px] {EVENT_TYPE_BADGE[event_type]}">{typeMeta.label}</span>  {/* 事件类型 chip */}
  <span className="px-1.5 py-0.5 rounded text-[10px] {LEVEL_BADGE[level]}">{icon} {levelMeta.label}</span>  {/* 级别 chip */}
  <div className="flex-1 min-w-0 flex items-baseline gap-1.5">
    <span className="text-[11px] font-bold text-indigo-300/90">[{category}]</span>
    <span className="{msgSizeCls} text-slate-300 truncate">{messageNode}</span>  {/* 关键词 mark 高亮 */}
  </div>
  {log.operator && <span className="text-[10px] text-slate-500 hidden xl:inline">— {operator}</span>}
  <ChevronRight className="text-slate-500 opacity-0 group-hover:opacity-100" />
</div>
```

### 5.5 日志级别样式

| 级别 | 颜色 | 图标 |
|------|------|------|
| error | 玫瑰色 `text-rose-300 bg-rose-500/15 border-rose-500/30` | Bug |
| warn | 琥珀色 `text-amber-300 bg-amber-500/15 border-amber-500/30` | AlertTriangle |
| success | 翠绿色 `text-emerald-300 bg-emerald-500/15 border-emerald-500/30` | CheckCircle |
| info | 蓝色 `text-blue-300 bg-blue-500/15 border-blue-500/30` | Info |
| debug | 灰色 `text-slate-300 bg-slate-500/15 border-slate-500/30` | Hash |

### 5.6 工具栏元素

- 顶部左：`📟 日志流` 标题 + 总条数
- 暂停/继续按钮（`paused` 状态翻转，V2 真暂停于 hook onmessage）
- 活动过滤 chips（`activeFilters.map`）
- 右侧：**[手动滚动模式]** 静态徽章（V3.2 替换原自动滚动 toggle）+ CSV / JSON 导出按钮

### 5.7 详情 Drawer

点击任意日志行打开，渲染 `LogEntry` 的完整 JSON 字段，5 色语法高亮（key / string / number / boolean / null），复制按钮。

---

## 六、V1 + V2 既有特性（V3.2 同步）

### 6.1 V1 基础特性

- 4 统计卡（总/错误/警告/成功）
- react-window 虚拟滚动（`FixedSizeList`）
- 深色控制台 + 浅色仪表板双主题
- WebSocket 实时推送 + 5s 自动刷新
- 详情 Drawer + JSON 5 色高亮
- 关键词 `<mark>` 黄色高亮
- 跳页 Go 按钮 + « ‹ › » 翻页

### 6.2 V2 增强特性

- `sub_type` 子分类联动（环形图 + 子分类下拉 + 过滤 chips）
- `algorithm/select` 子分类 V3.2 重命名为「算法模块」
- 5 档时间范围（24h/7d/30d/90d/365d）+ 智能粒度（day/week/month）
- V2 `granularity` 后端参数
- WebSocket 真暂停（`pausedRef` 模式避免闭包陷阱）

### 6.3 V3 UI 精修

- 密度模式（紧凑 / 舒适 + localStorage 持久化）
- 时间戳 `HH:MM:SS` → `MM-DD HH:MM:SS`（V3.2 列宽 88 px）
- 折线图右侧裁切修复（`pr-7` + `margin.right: 32` + `minTickGap: 16` + 阈值 `> 20`）
- Tooltip 浅色化（白底 + 1px slate 边框 + 8 圆角）
- `LogEntry.sub_type` 可选字段

### 6.4 V3.2 收尾

- 自动滚动特性移除（react-window 1.8.11 commit 竞态无法稳定）
- 工具栏静态徽章「手动滚动模式」

---

## 七、注意事项

### 7.1 时间戳处理（V3.2）

```typescript
const ts = useMemo(() => {
  if (!log.timestamp) return '--';
  try {
    const d = new Date(log.timestamp);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch { return log.timestamp; }
}, [log.timestamp]);
```

注意：`logService.write()` 写入的是**北京时间** `YYYY-MM-DD HH:mm:ss`（不带时区后缀），前端 `new Date(timestamp)` 在 Windows Asia/Shanghai 环境下按本地时区解析，结果与写入一致。

### 7.2 实时监听指示灯

`wsConnected` 状态驱动：
- ✅ 绿点 + "实时监听"
- ❌ 灰点 + "离线"

### 7.3 筛选条件计数

```typescript
const activeFilterCount = activeFilters.length;  // 来自 useMemo，覆盖 event_type/sub_type/level/category/keyword/startDate/endDate
```

筛选按钮上显示激活数量徽标。

### 7.4 虚拟列表高度自适应

`listContainerRef` 配合 `ResizeObserver` 动态测量父容器高度，传递给 `VirtualList.height`，避免硬编码 460 px。V3.2 移除 auto-scroll 后无 `outerRef` 绑定。

### 7.5 密度切换副作用

切换 `density` 会触发 `virtualItemData` useMemo 重建（因 `density` 已在依赖中），所有可见日志行重渲染。V3.2 起约 16ms 开销（50 项内可接受）。

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| useLogLogic.ts | `hooks/useLogLogic.ts` | 日志业务逻辑 Hook（V3.2 已扩展） |
| logRoutes.js | `backend/routes/logRoutes.js` | 日志查询 API（15 个端点） |
| logModel.js | `backend/db/logModel.js` | 日志数据访问层（V3.2 起含 `ts_month` 列） |
| migrateLogV3_2.js | `backend/db/migrateLogV3_2.js` | V3.2 迁移脚本（`ts_month` + `算法模块` 重命名） |
| diagnostic-logs.md | `docs/developer/diagnostic-logs.md` | 诊断日志系统总文档（V3.2 已同步） |

---

> **文档版本**：2.0  
> **最后更新**：2026-06-01  
> **对应组件**：`components/LogView.tsx` (V3.2)
