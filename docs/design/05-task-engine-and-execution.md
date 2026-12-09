# 05 · 后端任务引擎与抓取执行闭环（C1–C3 / A5）

> 目标：任务由后端队列与 worker 驱动，步骤落库可追溯；前端只是视图；抓取执行形成完整闭环。
>
> 实现状态（2026-12-03）：**C1–C3 / A5 软件闭环完成**。已实现队列/worker/步骤/事件/暂停/继续/取消/重试/重启恢复与 10 步抓取运动闭环；仿真、杀进程恢复、自动重试、真实模式无视觉输入保护均验证通过。硬件验收与故障注入接口待后续。

---

## 1. 状态机

### 1.1 任务状态

```
pending → queued → running → completed
                    │  ├→ failed（可重试 → queued）
                    │  ├→ cancelling → cancelled
                    │  ├→ pausing → paused → running
                    │  └→ interrupted（断连/重启）→ queued / failed
```

| 状态 | 含义 | 允许操作 |
|---|---|---|
| `pending` | 刚创建 | start / delete |
| `queued` | 进入队列 | cancel |
| `running` | worker 执行中 | pause / cancel |
| `pausing` | 等待当前步骤结束 | — |
| `paused` | 已暂停 | resume / cancel |
| `cancelling` | 中止当前步骤 | — |
| `cancelled` | 已取消 | 重新入队（新任务或 retry） |
| `failed` | 失败 | retry（≤ maxRetries） |
| `interrupted` | 断连/服务重启 | resume / fail |
| `completed` | 成功 | — |

### 1.2 步骤状态

`pending → running → success | failed | skipped | cancelled`

---

## 2. 数据模型（tasks.db 扩展）

```sql
ALTER TABLE tasks ADD COLUMN recipe_id INTEGER;
ALTER TABLE tasks ADD COLUMN payload TEXT NOT NULL DEFAULT '{}';      -- JSON：模型/参数/区域等
ALTER TABLE tasks ADD COLUMN max_retries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN timeout_sec INTEGER NOT NULL DEFAULT 180;
ALTER TABLE tasks ADD COLUMN worker_id TEXT;
ALTER TABLE tasks ADD COLUMN heartbeat_at TEXT;
ALTER TABLE tasks ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN current_step INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN error_code TEXT NOT NULL DEFAULT '';

ALTER TABLE task_steps ADD COLUMN step_type TEXT NOT NULL DEFAULT '';  -- detect/select/segment/plan/grasp/...
ALTER TABLE task_steps ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
ALTER TABLE task_steps ADD COLUMN params TEXT NOT NULL DEFAULT '{}';
ALTER TABLE task_steps ADD COLUMN result_data TEXT NOT NULL DEFAULT '{}';
ALTER TABLE task_steps ADD COLUMN image_path TEXT NOT NULL DEFAULT '';
ALTER TABLE task_steps ADD COLUMN error_code TEXT NOT NULL DEFAULT '';
ALTER TABLE task_steps ADD COLUMN duration_ms INTEGER;

CREATE TABLE task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL,
  type TEXT NOT NULL,             -- status|step|log|alarm
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);
CREATE INDEX idx_events_task ON task_events(task_id, id);
```

- `payload` 保存任务配方快照（模型、参数、相机、目标区域），保证执行可复现。
- 图像写入 `backend/data/tasks/<taskId>/<stepOrder>_<attempt>.jpg`，DB 存相对路径。

---

## 3. 队列与 worker（C1）

### 3.1 入队与抢占

```sql
-- worker 抢占（事务）
UPDATE tasks
SET status='running', worker_id=?, started_at=?, heartbeat_at=?
WHERE id = (
  SELECT id FROM tasks
  WHERE status='queued'
  ORDER BY
    CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,
    id ASC
  LIMIT 1
)
RETURNING *;
```

- SQLite 单写者：用 `BEGIN IMMEDIATE` 事务保证抢占原子性。
- worker 数量：阶段 1 单 worker（`TASK_WORKER_COUNT=1`）；表结构预留多 worker。
- 心跳：worker 每 2s 更新 `heartbeat_at`；超过 10s 未更新视为失联，任务标记 `interrupted`。

### 3.2 重启恢复

启动时：

1. `running` 且心跳过期 → `interrupted`；
2. `interrupted` 且 `auto_resume=true` → 重新入队；
3. 若任务已开始运动，恢复策略为**从头执行**（幂等步骤会跳过已完成部分或重新规划），必须人工确认（默认不自动）。
4. `pausing/cancelling` → 依据 `paused/cancel_requested` 标记结束。

### 3.3 重试

- 步骤失败且 `attempt < max_retries` → 等 `retryDelaySec`（默认 2s，指数退避）重试该步骤；
- 任务级失败 → 进入 `failed`；`POST /api/tasks/:id/retry` 创建新 attempt 从头或从失败步骤继续（按 `resumeFrom` 配置）。
- 错误分类：
  - 可重试：机器人超时、视觉偶发失败、深度质量瞬时低；
  - 不可重试：标定缺失、夹爪超宽、急停、权限。

### 3.4 暂停/取消（C3）

- **暂停**：设置 `paused=1`；worker 在步骤边界检查，当前步骤执行完后进入 `paused`；机器人运动不强制中断（安全）。
- **取消**：设置 `cancel_requested=1`；worker 调用 `robotService.cancel(currentCommandId)`，步骤标记 `cancelled`，任务进入 `cancelled`；
- 前端按钮即时反馈（202 Accepted），最终状态通过 WS 推送。

---

## 4. 抓取执行闭环（A5）

### 4.1 步骤序列

| # | step_type | 动作 | 超时 | 可重试 |
|---|---|---|---|---|
| 1 | `capture` | 抓帧（彩色+深度），生成 captureId | 15s | ✅ |
| 2 | `detect` | 目标检测（模型/参数来自任务 payload） | 120s | ✅ |
| 3 | `select` | 目标选择（策略/阈值） | 120s | ✅ |
| 4 | `segment` | 目标分割（SAM/GrabCut） | 300s | ✅ |
| 5 | `plan` | 抓取位姿生成（候选） | 5s | ✅ |
| 6 | `validate` | 标定/工作空间/夹爪检查 | 1s | ❌ |
| 7 | `pre_grasp` | MoveL → 预抓取点 | 60s | ✅ |
| 8 | `approach` | MoveL 低速 → 抓取点 | 60s | ✅ |
| 9 | `close` | 夹爪闭合 | 10s | ✅ |
| 10 | `lift` | MoveL 提升 | 60s | ✅ |
| 11 | `verify` | 视觉复检/夹爪 DI（可配置） | 10s | ❌ |
| 12 | `place_pre` | 移动到放置预位 | 60s | ✅ |
| 13 | `place` | 下降放置 | 60s | ✅ |
| 14 | `open` | 夹爪释放 | 10s | ✅ |
| 15 | `retreat` | 撤退 | 60s | ✅ |

- 每步写 `task_steps`（开始/结束/耗时/结果/错误码）。
- 失败时根据错误分类决定：重试当前步骤 / 跳过目标（A7 多目标时）/ 任务失败。
- 任务 `payload` 记录模型版本、标定版本、参数快照，保证可追溯。

> **当前实现范围（2026-12-03）**：阶段 1 落地的是 10 步运动闭环
> `plan → pre_grasp → approach → close → lift → verify → place_pre → place → open → retreat`。
> 视觉链路在 `plan` 步骤内通过 `captureId → graspService.planGrasp` 完成（深度自动掩码/分割掩码），
> 暂未拆成独立的 `capture/detect/select/segment` 步骤；步骤图像落盘、故障注入接口与多 worker
> 心跳失联回收留待阶段 2。

### 4.2 抓取校验（A6 预留）

`verify` 步骤支持三种策略（配置开关）：

1. 视觉复检：抓取后重新分割目标区域，检查目标是否仍在桌面（可选）；
2. 夹爪 DI：读取闭合到位/工件检测 IO；
3. 称重/压力（后续）。

失败分类：`GRASP_EMPTY`（空抓）、`GRASP_SLIP`（滑落）、`GRASP_POSE_ERROR`（位姿偏差）。阶段 1 先实现「夹爪 DI 可选 + 视觉复检开关」。

### 4.3 安全约束

- 每个运动前检查：急停状态、连接状态、软限位、工作空间；
- `pre_grasp` 前确认标定激活且未过期（配置 `calibration.maxAgeDays`）；
- 急停/断连 → 立即中止任务，状态 `interrupted`；
- 高速运动（>50%）需配置允许 + 二次确认（B5）。

---

## 5. API 设计

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/tasks` | 创建任务（payload 含 recipe/参数） |
| PUT | `/api/tasks/:id/start` | pending → queued（沿用现有接口） |
| POST | `/api/tasks/:id/pause` | running → pausing |
| POST | `/api/tasks/:id/resume` | paused → queued |
| POST | `/api/tasks/:id/cancel` | 任意运行态 → cancelling |
| POST | `/api/tasks/:id/retry` | failed/interrupted → queued |
| GET | `/api/tasks/:id` | 任务 + 步骤 + 最新事件 |
| GET | `/api/tasks/:id/events?after=` | 事件增量（时间线） |
| GET | `/api/tasks/stats` | 统计（已有） |

兼容：现有 `start/progress/complete/fail` 保留为内部/调试接口；前端改用新接口。

WS `/ws/task`：

```json
{ "type": "task_updated", "payload": { "id": 12, "status": "running", "progress": 42 } }
{ "type": "step_updated", "payload": { "taskId": 12, "step": 9, "stepType": "lift", "status": "success", "durationMs": 820 } }
{ "type": "task_log", "payload": { "taskId": 12, "level": "warn", "message": "抓取复检未通过，重试 1/2" } }
```

---

## 6. 前端（任务页 / 监控页）

- 任务页（G8 阶段 2 完整版；阶段 1 先做基础）：
  - 队列看板：待执行/执行中/暂停/异常/完成；
  - 详情抽屉：步骤时间线、每步图像、耗时、错误码、参数快照；
  - 操作：启动/暂停/继续/取消/重试（按权限）。
- 监控页：当前任务条（步骤进度、当前步骤、剩余重试）、WS 实时刷新。

---

## 7. 仿真

- `IPRIS_TASK_SIM=1`：
  - 视觉步骤返回合成结果；
  - 机器人步骤调用仿真 daemon（短延时）；
  - 可注入故障（指定步骤失败/超时/急停）用于验证重试/取消/恢复；
- 故障注入接口（仅仿真）：`POST /api/tasks/:id/simulate-failure {step, errorCode}`（设计预留，尚未实现）。

---

## 8. 验收标准

**无硬件（仿真）即可验证：**

1. 创建 10 个任务，单 worker 按优先级串行执行，完成/失败状态正确。
2. 暂停后不再开始新步骤；继续后从断点继续。
3. 取消后 2s 内停止后续步骤，机器人命令被取消，DB 状态 `cancelled`。
4. 杀掉后端重启，`running` 任务变 `interrupted`，可按策略恢复/失败。
5. 步骤时间线与图像完整写入，接口可分页查询。
6. 注入步骤失败 → 按重试策略执行；超过次数 → 任务失败 + 错误码。

**硬件验收（延后）：**

1. 完整抓取—放置循环成功，节拍与成功率达标（目标 ≥ 95%，节拍按硬件定）。
2. 急停/断连中止任务，无残留动作；恢复后状态一致。
3. 空抓/滑落能被 `verify` 识别并重试。

---

## 9. 实现顺序

1. 表结构迁移 + `taskModel` 扩展。
2. `taskEventModel` + 任务事件。
3. `taskEngine`（入队/抢占/心跳/恢复）。
4. `taskWorker`（步骤执行框架，先接视觉，机器人用仿真）。
5. 暂停/取消/重试。
6. A5 抓取步骤接入 robotService。
7. 前端任务详情 + WS。
8. 仿真故障注入与验收脚本。
