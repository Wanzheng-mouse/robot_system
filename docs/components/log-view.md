# LogView 组件

## 一、概述

诊断日志页面，用于查看、搜索、筛选和导出系统运行日志。支持按级别、分类、关键词、日期范围筛选，提供实时统计曲线展示。

**文件位置**：`components/LogView.tsx`

**依赖组件**：无

**依赖 hooks**：`useLogLogic`

---

## 二、Props 接口

```typescript
interface LogViewProps {
  userRole: RoleType;
  systemMode: SystemMode;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| userRole | `RoleType` | 当前用户角色 |
| systemMode | `SystemMode` | 系统模式（当前未使用） |

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| showFilters | `boolean` | `false` | 筛选面板展开状态 |
| keywordInput | `string` | `''` | 搜索关键词输入 |
| activeFilterCount | `number` | 计算属性 | 激活的筛选条件数量 |

---

## 四、核心功能实现

### 4.1 日志查询 (useLogLogic)

```typescript
const {
  logs,
  categories,
  stats,
  dailyStats,
  loading,
  totalPages,
  total,
  queryParams,
  updateQuery,
  goToPage,
  refresh,
  fetchDailyStats
} = useLogLogic();
```

**主要方法**：
- `updateQuery(params)` - 更新查询参数（level, category, keyword, startDate, endDate, page）
- `goToPage(page)` - 翻页
- `refresh()` - 刷新当前页
- `fetchDailyStats()` - 获取每日统计数据

### 4.2 日志导出

```typescript
const exportLogs = (format: 'json' | 'csv') => {
  const dataToExport = logs.map(log => ({
    时间: log.timestamp,
    级别: log.level,
    分类: log.category,
    消息: log.message,
    操作员: log.operator || ''
  }));

  if (format === 'json') {
    content = JSON.stringify(dataToExport, null, 2);
    filename = `diagnostic_logs_${Date.now()}.json`;
  } else {
    // CSV 格式
  }

  // 创建 Blob 并触发下载
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
};
```

---

## 五、UI/UX 设计

### 5.1 布局结构

```
┌────────────────────────────────────────────────────────────┐
│  搜索栏                                                      │
│  [搜索框] [搜索按钮] [筛选] [刷新]                            │
├────────────────────────────────────────────────────────────┤
│  筛选面板（可展开）                                          │
│  [日志级别 ▼] [操作类型 ▼] [开始日期] [结束日期]             │
├────────────────────────────────────────────────────────────┤
│  统计卡片区                                                  │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐                 │
│  │总日志数 │ │  错误   │ │  警告   │ │  成功   │                 │
│  └────────┘ └────────┘ └────────┘ └────────┘                 │
├────────────────────────────────────────────────────────────┤
│  每日统计曲线（可选显示）                                    │
│  [LineChart - 近7天趋势]                                    │
├────────────────────────────────────────────────────────────┤
│  日志控制台（深色主题）                                      │
│  ┌────────────────────────────────────────────────────────┐│
│  │ [Terminal] 系统诊断日志        [实时监听] [CSV] [JSON]  ││
│  ├────────────────────────────────────────────────────────┤│
│  │ [时间戳] [级别] [分类] 消息内容                         ││
│  │ ...                                                    ││
│  │ [> 正在监听遥测数据流...]              [1/10] [<] [>]  ││
│  └────────────────────────────────────────────────────────┘│
└────────────────────────────────────────────────────────────┘
```

### 5.2 日志级别样式

| 级别 | 颜色 | 图标 |
|------|------|------|
| error | 玫瑰色 `text-rose-400` | Bug |
| warn | 琥珀色 `text-amber-400` | AlertTriangle |
| success | 翠绿色 `text-emerald-400` | CheckCircle |
| info | 蓝色 `text-blue-400` | Info |

---

## 六、注意事项

### 6.1 时间戳处理

```typescript
const formatTimestamp = (ts: string) => {
  const date = new Date(ts);
  // 转换为 MM-DD HH:mm:ss 格式
  return `${mon}-${day} ${hh}:${mm}:${ss}`;
};
```

### 6.2 实时监听

日志控制台右上角有"实时监听"指示灯，持续闪烁表示正在监听新日志。

### 6.3 筛选条件计数

```typescript
const activeFilterCount = [
  queryParams.level !== 'all',
  queryParams.category !== 'all',
  queryParams.keyword !== '',
  queryParams.startDate !== '',
  queryParams.endDate !== ''
].filter(Boolean).length;
```

筛选按钮上显示激活的筛选条件数量。

---

## 七、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| useLogLogic.ts | `hooks/useLogLogic.ts` | 日志业务逻辑 Hook |
| logRoutes.js | `backend/routes/logRoutes.js` | 日志查询 API |
| logModel.js | `backend/db/logModel.js` | 日志数据访问层 |