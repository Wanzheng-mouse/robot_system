# IPRIS 诊断日志系统

## 1. 概述

诊断日志系统是 IPRIS 的统一日志记录与查询模块，覆盖算法结果、机械臂控制、系统事件、用户操作等所有运行时数据。

**核心功能：**

| 功能 | 说明 |
|------|------|
| 日志写入 | 统一的 `writeTyped()` 入口，支持按事件类型和子分类规范化写入 |
| 多条件查询 | 按 event_type、sub_type、级别、关键词、日期范围分页检索 |
| 实时推送 | WebSocket 广播新日志到前端，客户端按 event_type × sub_type 过滤 |
| 统计聚合 | 按级别/分类/事件类型的聚合统计 + N 天趋势曲线 + 24h 时段分布 + 子分类分布 |
| 分类体系 | 6 种事件类型 × 子分类注册表，确保分类一致性 |
| 5 档时间范围 | 24h / 7d / 30d / 90d / 365d，**智能粒度**：30 天以下按日、季度按周、年度按月 |
| 密度模式 | 紧凑 / 舒适切换（localStorage 持久化），影响行高、字号、图表卡片 padding 与高度 |
| V3.2 起 | 自动滚动特性已移除（react-window 1.8.11 commit 写回竞态无法稳定），工具栏以静态「手动滚动模式」徽章呈现 |

---

## 2. 系统架构

```
┌────────────────────────────────────────────────────────┐
│  前端 (Browser)                                         │
│  ┌──────────┐  ┌──────────────┐  ┌───────────────────┐ │
│  │ LogView  │─▶│ useLogLogic  │─▶│ WebSocket 客户端   │ │
│  │ 组件     │◀─│ Hook         │◀─│ ws://host/ws/logs  │ │
│  └──────────┘  └──────┬───────┘  └───────────────────┘ │
│                        │ REST                            │
└────────────────────────┼────────────────────────────────┘
                         │
┌────────────────────────┼────────────────────────────────┐
│  后端 (Node.js + Express)                               │
│  ┌─────────────────────┴──────────────────────────────┐ │
│  │  routes/logRoutes.js (12 API endpoints)             │ │
│  └─────────────────────┬──────────────────────────────┘ │
│  ┌─────────────────────┴──────────────────────────────┐ │
│  │  services/logService.js                             │ │
│  │  • writeTyped() — 统一写入入口                      │ │
│  │  • WebSocket broadcast — 实时推送                   │ │
│  │  • 便捷方法: writeSystem / writeRobot / ...         │ │
│  └─────────────────────┬──────────────────────────────┘ │
│  ┌─────────────────────┴──────────────────────────────┐ │
│  │  db/logModel.js — SQLite 数据访问层                 │ │
│  │  • 写: write() / saveResult()                      │ │
│  │  • 查: query() / getStats() / getDailyStats()     │ │
│  │  • 注册表: seedRegistry / getEventTypeRegistry    │ │
│  └────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────┘
                         │
                  ┌──────┴──────┐
                  │ system_logs │  ← SQLite 数据库 (system_logs_v2.db)
                  │ + registry  │
                  └─────────────┘
```

其他后端模块通过 `logService.writeTyped()` 或快捷方法写入日志：

```
detectionRoutes ──▶ logService.writeAlgorithmResult()
taskRoutes      ──▶ logService.writeTask()
modelRoutes     ──▶ logService.writeTyped()
trainingRoutes  ──▶ logService.writeTyped()
cameraRoutes    ──▶ logService.writeTyped()
```

---

## 3. 数据模型

### 3.1 `system_logs` 表

```sql
CREATE TABLE system_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,  -- 自增主键
    event_type      TEXT NOT NULL DEFAULT 'system',      -- 事件类型
    level           TEXT NOT NULL DEFAULT 'info',         -- debug/info/success/warn/error
    category        TEXT NOT NULL DEFAULT '系统',         -- 中文分类名
    message         TEXT NOT NULL,                        -- 日志消息
    operator        TEXT DEFAULT '',                      -- 操作者
    timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP,   -- 北京时间 (YYYY-MM-DD HH:mm:ss)
    event_data      TEXT DEFAULT '{}',                    -- JSON 扩展数据
    algo_name       TEXT,                                 -- 算法名称
    algo_mode       TEXT,                                 -- 算法模式
    algo_result     TEXT,                                 -- 算法结果描述
    algo_metric     TEXT,                                 -- 算法指标
    algo_image      TEXT,                                 -- 算法图像(base64)
    sub_type        TEXT NOT NULL DEFAULT 'general',      -- 子分类 (V3 新增)
    ts_day          TEXT,                                 -- 日期桶 YYYY-MM-DD (V3 新增)
    ts_hour         TEXT,                                 -- 小时桶 YYYY-MM-DD HH (V3 新增)
    ts_minute       TEXT                                  -- 分钟桶 YYYY-MM-DD HH:MM (V3 新增)
);
```

**索引：**

| 索引名 | 列 | 用途 |
|--------|-----|------|
| `idx_logs_timestamp` | `timestamp` | 时间排序加速 |
| `idx_logs_level` | `level` | 按级别筛选 |
| `idx_logs_category` | `category` | 按分类筛选 |
| `idx_logs_event_type` | `event_type` | 按事件类型筛选 |
| `idx_logs_event_sub_type` | `event_type, sub_type` | 分层筛选 (V3) |
| `idx_logs_ts_day` | `ts_day, event_type` | 按天查询 (V3) |
| `idx_logs_ts_hour` | `ts_hour, event_type` | 按小时查询 (V3) |

### 3.2 `event_sub_type_registry` 表

```sql
CREATE TABLE event_sub_type_registry (
    event_type    TEXT NOT NULL,
    sub_type      TEXT NOT NULL,
    label_zh      TEXT NOT NULL,          -- 中文显示名
    default_level TEXT NOT NULL DEFAULT 'info',  -- 默认日志级别
    sort_order    INTEGER NOT NULL DEFAULT 0,    -- 排序权重
    enabled       INTEGER NOT NULL DEFAULT 1,    -- 是否启用
    PRIMARY KEY (event_type, sub_type)
);
```

### 3.3 版本演化

| 版本 | 变更 | 说明 |
|------|------|------|
| V1 | `system_logs` (旧) | 仅有 level/category/message/timestamp |
| V2 | `system_logs_v2` | 新增 event_type、event_data、algo_* 列 |
| V3 | 原地扩展 V2 | 新增 sub_type、ts_day、ts_hour、ts_minute 列、注册表表；UI 重构：react-window 虚拟滚动 + 浅色仪表板 + 深色控制台双主题 + 5 档时间范围 + 智能粒度 + 环形图联动 sub_type + WebSocket 真暂停（pausedRef 模式） |
| V3.2 | V3 之上增量 | 新增 `ts_month` 列 + `idx_logs_ts_month` 索引（支持年度按月聚合）；`algorithm/select` 子分类重命名 `目标选择` → `算法模块`（注册表 + 历史 `system_logs.category` 同步）；UI 精修：密度模式 / 时间戳含日期 / 折线图右侧裁切修复 / 浅色 Tooltip；**自动滚动特性移除**（react-window 1.8.11 commit 写回竞态无法稳定） |

V3 与 V3.2 迁移在 `server.ts` 启动时自动执行：
- `migrateLogV3()` — 先确保列存在，再做回填
- `migrateLogV3_2()` — 添加 `ts_month` 列 + 索引 + 回填 + 子分类重命名

---

## 4. 事件类型与分类体系

日志按 **event_type × sub_type** 二维分类：

| event_type | sub_type 列表 | 说明 |
|------------|--------------|------|
| `system` | system（系统）、model（模型管理）、training（训练管理）、general（其他） | 系统自身事件 |
| `robot` | control（机械臂控制）、general（其他） | 机械臂操作 |
| `task` | manage（任务管理）、general（其他） | 任务生命周期 |
| `algorithm` | detect（检测）、select（**算法模块**）、segment（分割）、result（结果）、general（其他） | 算法执行 |
| `alarm` | fault（设备告警）、general（其他） | 告警事件 |
| `user` | operate（用户操作）、general（其他） | 用户行为 |

> **V3.2 子分类重命名**：V3.2 之前注册表中 `algorithm/select` 的中文标签为「目标选择」，V3.2 迁移脚本（`migrateLogV3_2.js`）自动更新注册表与历史 `system_logs.category` 字段。算法模块内部名称（`algo_name: '目标选择'`）保持不变，仅展示标签统一为「算法模块」。

**映射规则：** 旧日志在 V2 迁移时通过 `inferEventType()` 从 category/message 文本关键词推断；新日志通过 `logService.writeTyped()` 指定 event_type + sub_type，由注册表校验。

**种子数据：** `logModel.seedRegistry()` 在启动时 `INSERT OR IGNORE` 写入 15 条种子记录，确保 6 种事件类型永远有定义。

---

## 5. 日志写入流程

### 5.1 推荐方式：`logService.writeTyped()` ← **所有新代码应使用此项**

```js
import { logService } from '../services/logService.js';

await logService.writeTyped({
  event_type: 'algorithm',
  sub_type: 'detect',
  level: 'info',          // 可省略，缺省从注册表 default_level 取
  category: '目标检测',   // 可省略，缺省从注册表 label_zh 取
  message: '检测完成：识别到 3 个目标',
  operator: 'admin',
  event_data: { image_count: 3, confidence: 0.92 }
});
```

**writeTyped() 内部逻辑：**
1. 查询 `event_sub_type_registry` 获取 sub_type 的元信息
2. 若传入了 sub_type 但注册表中未找到 → 回退到该 event_type 的 `general`
3. 用注册表中的 `default_level` 和 `label_zh` 作为 level 和 category 的默认值
4. 调用 `logModel.write()` 写入 SQLite
5. 通过 WebSocket 广播

### 5.2 快捷方法

```js
// 算法结果
logService.writeAlgorithmResult({
  sub_type: 'detect', level: 'info',
  category: '目标检测', result: '检测成功', mode: 'yolo11',
  metric: { mAP: 0.85 }, img_base64: '...'
});

// 系统日志
logService.writeSystem('info', '系统', '服务启动完成');

// 机械臂日志
logService.writeRobot('info', 'move_to', '机械臂移动到抓取点', { ip: '192.168.1.100' });

// 任务日志
logService.writeTask('info', 'task-001', 'create', '创建拾取任务');

// 用户操作日志
logService.writeUser('login', '用户 admin 登录系统', 'admin');

// 告警日志
logService.writeAlarm('warn', '温度过高', '机械臂关节温度达到 85°C');
```

### 5.3 底层写入逻辑

`logModel.write()` 完成以下工作：

```js
// 1. 获取北京时间 (UTC+8)
const bjTimestamp = getBeijingTimestamp();  // "2026-06-01 14:30:25"

// 2. INSERT 时自动拆分时间桶
INSERT INTO system_logs (...) VALUES (..., bjTimestamp, ...,
  bjTimestamp.slice(0, 10),   // ts_day    = "2026-06-01"
  bjTimestamp.slice(0, 13),   // ts_hour   = "2026-06-01 14"
  bjTimestamp.slice(0, 16)    // ts_minute = "2026-06-01 14:30"
);
```

时间桶预计算避免了查询时对每条记录调用 `date()` 函数，大幅加速按天/小时的聚合查询。

### 5.4 WebSocket 广播

`logModel.write()` 返回后，`logService` 立即将完整日志对象广播到所有匹配的 WebSocket 客户端：

```js
write(data) → logModel.write(data) → broadcast(log)
                                  → for each ws client:
                                    filter by event_type & sub_type
                                    if matched: ws.send(JSON.stringify({ type: 'log', data: log }))
```

**流程图：**

```
路由/服务  ──▶  logService.writeTyped()
                    │
                    ├──▶ logModel.write() ──▶ INSERT INTO system_logs
                    │
                    └──▶ this.broadcast(log)
                            │
                            └──▶ WebSocketServer @ /ws/logs
                                    │
                                    ▼
                            按 event_type/sub_type 过滤客户端
                                    │
                                    ▼
                            匹配的客户端 → onmessage 更新 UI
```

---

## 6. 日志查询与统计 API

所有端点挂载在 `/api` 下，对应文件 `backend/routes/logRoutes.js`。

### 6.1 日志列表

```
GET /api/logs?event_type=algorithm&sub_type=detect
             &level=info&category=目标检测
             &keyword=检测完成
             &startDate=2026-05-01&endDate=2026-06-01
             &page=1&pageSize=50&sort=timestamp&order=desc
```

返回分页结果：`{ total, page, pageSize, totalPages, data: LogEntry[] }`

支持 `event_type` 逗号分隔多选（如 `?event_type=algorithm,robot`），`sub_type` 同理。

### 6.2 统计聚合

| 端点 | 返回 | 用途 |
|------|------|------|
| `GET /api/logs/stats` | `{ total, errorCount, warnCount, successCount, infoCount, debugCount, firstLog, lastLog }` | 概览统计卡片 |
| `GET /api/logs/daily?days=7&granularity=day` | `[{ date, total, errorCount, ... }]` | 趋势曲线图（V2 起支持智能粒度） |
| `GET /api/logs/category-stats` | `[{ category, count, errorCount, warnCount }]` | 分类分布 |
| `GET /api/logs/event-type-stats` | `[{ event_type, count }]` | 事件类型分布 |
| `GET /api/logs/sub-type-stats?event_type=algorithm` | `[{ sub_type, count }]` | V2 环形图联动：选中 event_type 时返回其子分类计数 |
| `GET /api/logs/hourly` | `[{ hour, total, errorCount }]`（0-23 缺失小时补 0）| 24 小时时段分布柱图 |

以上端点均支持 `?event_type=` 过滤（除 `sub-type-stats` 必填外）。

**`granularity` 智能粒度参数（V2 起）：**

| 值 | SQL 桶 | 典型对应范围 |
|----|--------|--------------|
| `day`（默认） | `date(timestamp)` 或物理列 `ts_day` | 24h / 7d / 30d（≤30 点） |
| `week` | `strftime('%Y-%W', timestamp)` | 90d 季度（约 13 点） |
| `month` | 物理列 `ts_month`（V3.2 索引 `idx_logs_ts_month`） | 365d 年度（约 12 点） |

前端 `useLogLogic.RANGE_MAP` 映射：24h/7d/30d → day；90d → week；365d → month。

### 6.3 分类与注册表

| 端点 | 返回 | 用途 |
|------|------|------|
| `GET /api/logs/event-types` | `[{ event_type, label_zh, sort_order, sub_types: [...] }]` | 前端 Tab 栏（**注册表来源**，即使无日志也返回） |
| `GET /api/logs/sub-types?event_type=robot` | `[{ sub_type, label_zh, default_level, sort_order }]` | 子分类下拉 |
| `GET /api/logs/categories` | `["目标检测", "机械臂控制", ...]` | 分类筛选（来自现有数据） |
| `GET /api/logs/types` | `[{ event_type, count }]` | 仅事件类型（不返回子分类，**遗留接口**，建议迁移到 `/event-types`） |

### 6.4 写入与删除

| 方法 | 端点 | 说明 |
|------|------|------|
| `POST` | `/api/logs` | 写入日志（body: event_type, level, category, message） |
| `DELETE` | `/api/logs` | 批量删除（body: { ids: [...] }，需 admin） |
| `DELETE` | `/api/logs/all` | 清空所有日志（需 admin） |
| `GET` | `/api/logs/:id` | 单条日志详情 |

> ⚠️ `GET /api/logs/:id` 必须在最后注册，否则会吞掉 `/daily`、`/stats` 等具体路径。

---

## 7. 实时推送机制

### 7.1 连接建立

前端通过 `ws://host/ws/logs?event_type=algorithm&sub_type=detect` 连接 WebSocket。

- 后端在 `logService.init(server)` 中创建 `WebSocketServer({ server, path: '/ws/logs' })`
- 每个连接携带 `event_type` 和 `sub_type` 查询参数作为过滤器

### 7.2 服务端推送与过滤

```js
// logService.broadcast(log)
for (const client of this.clients) {
  if (client.readyState !== 1) continue;
  // 服务端过滤：只推送给匹配的客户端
  if (client._eventTypeFilter?.length &&
      !client._eventTypeFilter.includes(log.event_type)) continue;
  if (client._subTypeFilter?.length &&
      !client._subTypeFilter.includes(log.sub_type)) continue;
  client.send(JSON.stringify({ type: 'log', data: log }));
}
```

### 7.3 前端消费

```js
// useLogLogic.ts — WebSocket onmessage (V2 起 pausedRef 模式)
ws.onmessage = (event) => {
  try {
    const msg = JSON.parse(event.data);
    if (msg.type === 'log') {
      // V2 真正暂停：pausedRef 避免闭包陷阱；暂停时新数据不入列表
      if (pausedRef.current) return;
      setLogs(prev => [msg.data, ...prev.slice(0, 49)]);  // 插入顶部，保留最多50条
      setStats(prev => prev ? {
        ...prev,
        total: prev.total + 1,
        [`${msg.data.level}Count`]: (prev[`${msg.data.level}Count`] || 0) + 1
      } : null);
    }
  } catch (e) {
    console.error('[useLogLogic] 解析 WebSocket 消息失败:', e);
  }
};
```

> **V3.2 起自动滚动特性已移除**：原自动滚动 toggle 已删除。新日志到达时不会自动滚动视口；用户可使用「暂停/继续」按钮暂停 WS 数据接收（已暂停的数据会在恢复后批量插入列表头部）。自动滚动特性因 react-window 1.8.11 commit 写回竞态无法稳定工作而被移除 —— 详见 [§8.4 V3 UI 精修](#84-v3-ui-精修)。

### 7.4 断线重连

- 连接断开 → `ws.onclose` → 5 秒后自动重连
- 筛选条件变化 → 断开旧连接 → 100ms 后建立新连接（带新 filter）
- 组件卸载 → 清理定时器 + 关闭连接
- UI 通过 `wsConnected` 状态显示连接指示灯（绿点 / 灰点）

---

## 8. 前端展示

### 8.1 `useLogLogic` Hook

文件：`hooks/useLogLogic.ts`

职责：
- **数据加载**：初始全量加载（注册表、分类、统计、每日趋势、日志列表）
- **WebSocket 管理**：连接、过滤重连、断线重连
- **状态维护**：logs、stats、dailyStats、eventTypeRegistry、categoryStats 等
- **联动更新**：切换 event_type 时同步刷新所有面板 + 重置子筛选 + 重连 WS

核心方法：

| 方法 | 说明 |
|------|------|
| `updateQuery(partial)` | 部分更新 queryParams；常用场景：切换 event_type、sub_type、level、category、keyword、startDate、endDate、page。切换 event_type / sub_type 会触发 WS 过滤重连。 |
| `goToPage(n)` | 跳转到第 n 页（带边界校验） |
| `refresh()` | 立即重新拉取所有数据（不受 5s 间隔限制） |
| `setRange(r: TimeRange)` | V2：切换时间范围（5 档智能粒度），自动调用 `fetchStatsByGranularity` |
| `setPaused(b: boolean)` | V2：切换 WS 暂停状态（**真正生效于 hook onmessage**，通过 `pausedRef` 避免闭包陷阱） |
| `fetchStatsByGranularity({days, eventType, granularity})` | V2 主时间桶聚合；粒度 `day` / `week` / `month` |
| `fetchSubTypeStats(eventType)` | V2 环形图联动数据源（最近 90 天） |
| `fetchHourlyStats(eventType?)` | 24h 时段柱图数据源（0-23 缺失小时补 0） |
| `fetchSubTypes(eventType)` | 懒加载子分类列表，写入 `subTypeCache` |

**V2 时间范围 5 档（`RANGE_MAP`）：**

| TimeRange | days | granularity | 后端 SQL 桶 |
|-----------|------|-------------|-------------|
| `24h`     | 1    | `day`       | `date(timestamp)` |
| `7d`      | 7    | `day`       | `date(timestamp)` |
| `30d`     | 30   | `day`       | `date(timestamp)` |
| `90d`     | 90   | `week`      | `strftime('%Y-%W', timestamp)` |
| `365d`    | 365  | `month`     | `ts_month` 物理列（V3.2 索引） |

定时器：每 5 秒自动刷新 `dailyStats` / `hourlyStats` / `eventTypeStats` / `subTypeStats`（保持所有图表同步更新）。

### 8.2 `LogView` 组件

文件：`components/LogView.tsx`

布局结构（V3.2）：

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
│ │   1,234   │    12    │    34    │   890    │                    │  │
│ └──────────────────────────────────────────────────────────────────┘  │
│ ┌─趋势分析(8列)───────────────┐  ┌─事件类型分布(4列)────────────┐  │
│ │ 24h 7d 30d 季度 年度         │  │      ╭─────╮                  │  │
│ │      ╱╲    ╱╲                │  │     ╱  205  ╲   ●系统         │  │
│ │   ╱─╯  ╲──╯  ╲──             │  │    │ 总日志  │  ●机械臂       │  │
│ │ 总 日志 错 警 警             │  │     ╲       ╱   ●任务         │  │
│ │                              │  │      ╰─────╯    ●算法         │  │
│ │                              │  │  ▎系统 50                      │  │
│ │                              │  │  ▎机械臂 30                    │  │
│ │                              │  │  ▎任务 75                      │  │
│ │                              │  │  ▎算法 50                      │  │
│ └──────────────────────────────┘  └────────────────────────────────┘  │
│ ┌─分类 TOP 排行(6列)──────────┐  ┌─24h 时段分布(6列)────────────┐  │
│ │ 系统         ████ 120  ⚠3   │  │   ▁▂▃▄▅▆▇█▇▆▅▄▃▂▁            │  │
│ │ 机械臂控制   ██ 80          │  │  0  4  8  12 16 20 时          │  │
│ │ 目标检测     █ 40          │  │                              │  │
│ │ ...                          │  │                              │  │
│ └──────────────────────────────┘  └────────────────────────────────┘  │
│ ┌─日志流(深色控制台)────────────────────────────────────────────┐   │
│ │  📟 日志流  共 1,234 条  [⏸ 监听中]  [手动滚动模式] [CSV] [JSON]│   │
│ │  [活动过滤 chips]                                              │   │
│ │  ▌ 06-01 14:23:05  [系统]  [信息] [系统] 系统服务启动成功...   │   │
│ │  ▌ 06-01 14:23:10  [算法]  [成功] [算法结果] 检测到 5 个目标.. │   │
│ │  ...                                                           │   │
│ │  > 正在监听遥测数据流...            « ‹ 1/10 › » 跳转 [_] [Go] │   │
│ └──────────────────────────────────────────────────────────────────┘  │
│ ┌─详情 Drawer（点击行打开）─────────────────────────────────────┐    │
│ │ 完整 JSON 字段 / 5 色语法高亮 / 复制按钮                       │    │
│ └─────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────┘
```

### 8.3 日志级别颜色

| 级别 | 色值 | 图标 |
|------|------|------|
| error | `text-rose-400` (玫瑰色) | Bug |
| warn | `text-amber-400` (琥珀色) | AlertTriangle |
| success | `text-emerald-400` (翠绿色) | CheckCircle |
| info | `text-blue-400` (蓝色) | Info |
| debug | `text-gray-400` (灰色) | Hash |

### 8.4 V3 UI 精修

#### 8.4.1 密度模式（compact / comfortable）

切换位置：页面右上角密度切换按钮组，状态持久化到 `localStorage` 键 `logview.density`。

| 维度 | compact | comfortable |
|------|---------|-------------|
| 日志行高 | 44 px | 60 px |
| 行内 padding | `py-1.5` | `py-3` |
| 时间戳字号 | 10 px | 11 px |
| 消息字号 | 11 px | 12 px |
| 4 图表卡片 padding | `p-3` | `p-5` |
| 折线图容器高度 | 176 px | 240 px |
| 环形图容器高度 | 140 px | 180 px |
| 时段柱图容器高度 | 150 px | 200 px |
| 分类条形条目间距 | `space-y-1.5` | `space-y-2.5` |

#### 8.4.2 折线图右侧裁切修复

30d 档 30 个 `MM-DD` tick 互相重叠；90d / 365d 档右侧最后日期被卡片右边界裁切。修复方案：

- 卡片右侧 padding：`p-5` → `p-5 pr-7`（多 8 px 空间）
- LineChart `margin.right: 12 → 32`
- XAxis `minTickGap: 16` + `padding: { left: 8, right: 24 }`
- interval 阈值：`> 30 → > 20`（30d 档 30 点 → 11 个均匀 tick 而非 30 个重叠）

#### 8.4.3 时间戳含日期

`LogRow` 时间戳格式化（`LogView.tsx:667-677`）：`HH:MM:SS` → `MM-DD HH:MM:SS`（如 `06-01 14:23:05`），列宽 68 → 88 px。便于跨日会话日志定位。

#### 8.4.4 Tooltip 浅色化

原 `CHART_TOOLTIP_STYLE` 为深色（`#1e293b` 背景 / `#e2e8f0` 文字），在浅色 dashboard 卡片上如异物。V3 起改为：

- 背景 `#ffffff`、边框 `1px solid #e2e8f0`、圆角 8、阴影 `0 4px 16px rgba(15,23,42,0.10)`
- label 灰大写 700（color `#64748b`、fontSize 10、textTransform uppercase、letterSpacing 0.05em）
- wrapper `outline: none; zIndex: 50`
- 4 个图表（折线 / 环形 / 时段柱 / 分类柱）统一风格

#### 8.4.5 V3.2 自动滚动特性移除

- 工具栏原 toggle 位置（line ~1234）替换为静态徽章「手动滚动模式」(`<span>` + slate-700/50 背景 + 灰斜体)
- 状态变量 `autoScroll` / `setAutoScroll` 已全部删除
- `listRef` / `useLayoutEffect` / `outerRef` / `requestAnimationFrame` 全部清理
- 原因：react-window 1.8.11 commit 写回竞态（即便用 `rAF + listRef.current.scrollToItem(0, 'start')` 仍无法稳定）
- 「暂停/继续」按钮（`paused` 状态）**保留**——它控制的是 WS 数据接收，与滚动无关
- 新日志到达时列表正常增长（`logs.length` + 1），但**不滚屏**（这是预期行为）

#### 8.4.6 LogEntry.sub_type 字段

`useLogLogic.ts:6` `LogEntry` 接口增加 `sub_type?: string;` 字段（V3 类型扩展）。运行时已存在（V3 schema + 写入），仅 TypeScript 类型对齐。前端 LogView 暂未单独显示 sub_type chip（子分类信息已在 `category` 字段中体现）。

---

## 9. 使用示例

### 9.1 在路由中写入算法结果日志

```js
// backend/routes/detectionRoutes.js
import { logService } from '../services/logService.js';

router.post('/detect', async (req, res) => {
  try {
    const result = await runDetection(req.body.image);
    await logService.writeAlgorithmResult({
      sub_type: 'detect',
      level: 'success',
      category: '目标检测',
      result: `检测完成：${result.count} 个目标`,
      mode: 'yolo11',
      metric: { confidence: result.avgConfidence }
    });
    res.json(result);
  } catch (err) {
    await logService.writeAlgorithmResult({
      sub_type: 'detect',
      level: 'error',
      message: `检测失败: ${err.message}`,
      result: '检测失败'
    });
    res.status(500).json({ error: err.message });
  }
});
```

### 9.2 写入系统启动日志

```js
// backend/server.ts — 启动时自动记录
logModel.saveLog({
  level: 'info',
  category: '系统',
  message: '系统服务启动成功，所有模块初始化完毕。',
  operator: '系统'
});
```

### 9.3 写入告警日志

```js
logService.writeAlarm('warn', '温度过高', '机械臂关节温度达到 85°C', {
  robot_ip: '192.168.1.100',
  temperature: 85,
  threshold: 80
});
```

### 9.4 前端查询日志

```tsx
// 在任意组件中获取日志数据
import useLogLogic from '../hooks/useLogLogic';

function MyComponent() {
  const { logs, stats, loading, updateQuery } = useLogLogic();

  // 切换筛选
  const handleFilterChange = () => {
    updateQuery({ event_type: 'algorithm', sub_type: 'detect' });
  };

  // 刷新
  const handleRefresh = () => {
    updateQuery({ page: 1 }); // 触发重新查询
  };

  return <div>{/* 自定义日志展示 */}</div>;
}
```

---

## 10. 相关文件索引

| 文件 | 路径 | 说明 |
|------|------|------|
| 数据访问层 | `backend/db/logModel.js` | SQLite 读写、schema 初始化、注册表种子；V3.2 起含 `ts_month` 物理列 + 智能粒度 `getStatsByGranularity` |
| 日志服务 | `backend/services/logService.js` | 日志写入入口、WebSocket 广播、便捷方法 |
| API 路由 | `backend/routes/logRoutes.js` | **15 个 REST 端点**（V2 起新增 `/sub-type-stats` / `/hourly`） |
| 前端 Hook | `hooks/useLogLogic.ts` | 数据加载、WebSocket 管理、状态维护；V3 起 `LogEntry.sub_type` 可选；V2 `RANGE_MAP` 5 档；V2 `pausedRef` 模式 |
| 前端组件 | `components/LogView.tsx` | 诊断日志页面 UI；V3 起密度模式 + 时间戳含日期 + 折线图裁切修复 + 浅色 Tooltip；V3.2 起自动滚动移除 |
| V2 迁移 | `backend/db/migrateLogV2.js` | 旧表 → V2 表迁移脚本 |
| V3 迁移 | `backend/db/migrateLogV3.js` | 启动时自动执行：增加 sub_type + ts_day/ts_hour/ts_minute 列 + 索引 |
| V3.2 迁移 | `backend/db/migrateLogV3_2.js` | 启动时自动执行：增加 ts_month 列 + `idx_logs_ts_month` 索引 + `algorithm/select` 子分类重命名 `目标选择` → `算法模块` |
| 服务器入口 | `backend/server.ts` | 初始化顺序：init() → migrateV3 → migrateV3_2 → seedRegistry |
| 组件文档 | `docs/developer/components/log-view.md` | 前端 LogView 组件使用说明（V3.2 已与代码同步） |

---

> **文档版本**：2.0  
> **最后更新**：2026-06-01  
> **对应代码库**：IPRIS Robot System  
> **涵盖版本**：V1（基础表）、V2（子分类 + 智能粒度 + 5 档时间范围 + WS 真暂停）、V3（虚拟滚动 + 浅色仪表板 + 密度模式 + 时间戳含日期 + 折线图裁切修复 + 浅色 Tooltip）、V3.2（ts_month 列 + 算法模块重命名 + 自动滚动移除）
