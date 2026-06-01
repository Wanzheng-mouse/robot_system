# IPRIS 诊断日志系统

## 1. 概述

诊断日志系统是 IPRIS 的统一日志记录与查询模块，覆盖算法结果、机械臂控制、系统事件、用户操作等所有运行时数据。

**核心功能：**

| 功能 | 说明 |
|------|------|
| 日志写入 | 统一的 `writeTyped()` 入口，支持按事件类型和子分类规范化写入 |
| 多条件查询 | 按 event_type、sub_type、级别、关键词、日期范围分页检索 |
| 实时推送 | WebSocket 广播新日志到前端，客户端按 event_type × sub_type 过滤 |
| 统计聚合 | 按级别/分类/事件类型的聚合统计 + N 天趋势曲线 |
| 分类体系 | 6 种事件类型 × 子分类注册表，确保分类一致性 |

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
| V3 | 原地扩展 V2 | 新增 sub_type、ts_day、ts_hour、ts_minute、注册表表 |

V3 迁移在 `server.ts` 启动时自动执行：`migrateLogV3()` 先确保列存在，再做回填。

---

## 4. 事件类型与分类体系

日志按 **event_type × sub_type** 二维分类：

| event_type | sub_type 列表 | 说明 |
|------------|--------------|------|
| `system` | system（系统）、model（模型管理）、training（训练管理）、general（其他） | 系统自身事件 |
| `robot` | control（机械臂控制）、general（其他） | 机械臂操作 |
| `task` | manage（任务管理）、general（其他） | 任务生命周期 |
| `algorithm` | detect（检测）、select（选择）、segment（分割）、result（结果）、general（其他） | 算法执行 |
| `alarm` | fault（设备告警）、general（其他） | 告警事件 |
| `user` | operate（用户操作）、general（其他） | 用户行为 |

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
| `GET /api/logs/daily?days=7` | `[{ date, total, errorCount, ... }]` | 趋势曲线图 |
| `GET /api/logs/category-stats` | `[{ category, count, errorCount, warnCount }]` | 分类分布 |
| `GET /api/logs/event-type-stats` | `[{ event_type, count }]` | 事件类型分布 |

以上端点均支持 `?event_type=` 过滤。

### 6.3 分类与注册表

| 端点 | 返回 | 用途 |
|------|------|------|
| `GET /api/logs/event-types` | `[{ event_type, label_zh, sort_order, sub_types: [...] }]` | 前端 Tab 栏 |
| `GET /api/logs/sub-types?event_type=robot` | `[{ sub_type, label_zh, default_level, sort_order }]` | 子分类下拉 |
| `GET /api/logs/categories` | `["目标检测", "机械臂控制", ...]` | 分类筛选（来自现有数据） |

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
// useLogLogic.ts — WebSocket onmessage
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.type === 'log') {
    setLogs(prev => [msg.data, ...prev.slice(0, 49)]);  // 插入顶部，保留最多50条
    setStats(prev => ({ ...prev, total: prev.total + 1 }));
  }
};
```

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

| 方法 | 触发场景 | 行为 |
|------|---------|------|
| `updateQuery({ event_type })` | 点击 Tab | 重置 sub_type/category → 刷日志/统计/分类/每日 → 重连 WS |
| `updateQuery({ sub_type })` | 选择子分类 | 重置 category → 刷日志 → 重连 WS |
| `updateQuery({ level, keyword, ... })` | 展开筛选 | 刷日志（不重置、不重连 WS） |
| `goToPage(n)` | 点击页码 | 刷日志（仅改 page） |
| `refresh()` | 点击刷新按钮 | 刷日志/统计/每日 |

定时器：每 5 秒自动刷新 `dailyStats`（保持曲线图更新）。

### 8.2 `LogView` 组件

文件：`components/LogView.tsx`

布局结构：

```
┌────────────────────────────────────────────────────────────┐
│  搜索栏: [搜索框] [搜索] [筛选按钮] [导出 CSV/JSON] [刷新]   │
├────────────────────────────────────────────────────────────┤
│  Tab 栏: 全部 │ 系统 │ 机械臂 │ 任务 │ 算法 │ 告警 │ 用户    │
├────────────────────────────────────────────────────────────┤
│  筛选面板 (可折叠): 子分类 │ 级别 │ 日期范围                 │
├────────────────────────────────────────────────────────────┤
│  统计卡片:  总日志  │  错误  │  警告  │  成功               │
├────────────────────────────────────────────────────────────┤
│  每日趋势曲线图 (Recharts LineChart)                        │
├────────────────────────────────────────────────────────────┤
│  日志控制台 (深色 Terminal 风格)         [🟢实时监听]      │
│  ┌────────────────────────────────────────────────────────┐│
│  │ 时间戳        级别     分类      消息                   ││
│  │ 06-01 14:30   INFO   目标检测  检测完成: 识别到 3 个目标││
│  │ 06-01 14:29   ERROR  机械臂    关节温度过高 [85°C]     ││
│  │ ...                                                    ││
│  │ [正在监听遥测数据流...]              ◀ 1/10 ▶          ││
│  └────────────────────────────────────────────────────────┘│
│  [详情侧边栏] (点击日志行展开)                               │
└────────────────────────────────────────────────────────────┘
```

### 8.3 日志级别颜色

| 级别 | 色值 | 图标 |
|------|------|------|
| error | `text-rose-400` (玫瑰色) | Bug |
| warn | `text-amber-400` (琥珀色) | AlertTriangle |
| success | `text-emerald-400` (翠绿色) | CheckCircle |
| info | `text-blue-400` (蓝色) | Info |
| debug | `text-gray-400` (灰色) | Terminal |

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
| 数据访问层 | `backend/db/logModel.js` | SQLite 读写、schema 初始化、注册表种子 |
| 日志服务 | `backend/services/logService.js` | 日志写入入口、WebSocket 广播、便捷方法 |
| API 路由 | `backend/routes/logRoutes.js` | 12 个 REST 端点 |
| 前端 Hook | `hooks/useLogLogic.ts` | 数据加载、WebSocket 管理、状态维护 |
| 前端组件 | `components/LogView.tsx` | 诊断日志页面 UI |
| V2 迁移 | `backend/db/migrateLogV2.js` | 旧表 → V2 表迁移脚本 |
| V3 迁移 | `backend/db/migrateLogV3.js` | 启动时自动执行，增加 sub_type + 时间桶列 |
| 服务器入口 | `backend/server.ts` | 初始化顺序：init() → migrateV3 → seedRegistry |
| 组件文档 | `docs/components/log-view.md` | 前端 LogView 组件使用说明 |

---

> **文档版本**：1.0  
> **最后更新**：2026-06-01  
> **对应代码库**：IPRIS Robot System
