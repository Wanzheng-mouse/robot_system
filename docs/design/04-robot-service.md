# 04 · 常驻机器人服务与安全（B1 / B3 / B4）

> 目标：把「每个请求 spawn 一个 Python」升级为**常驻连接 + 串行命令队列 + 实时状态 + 安全监控**。
> 这是 A1/A5/C1 的共同底座。

---

## 1. 总体结构

```
Node backend
  robotService.js
    ├─ CommandQueue (priority + FIFO + mutex)
    ├─ InflightTracker (id, timeout, cancel)
    ├─ StateStore (latest state, 5Hz)
    ├─ Watchdog (heartbeat, reconnect/backoff)
    └─ WS broadcaster /ws/robot
          ▲ JSON lines (stdin/stdout)
          │
  robot/daemon/robot_daemon.py  (常驻，单实例)
    ├─ Fairino RPC / RobotClient
    ├─ 100ms 状态采样
    ├─ 命令执行（串行）
    └─ 安全自检（软限位、急停状态）
```

### 1.1 为什么用 stdio JSON lines

- 无额外端口、无鉴权面；
- Node 对子进程生命周期完全可控（退出/重启/日志）；
- 命令与状态天然串行，避免并发写同一 SDK；
- 后续若需远程部署，可平滑替换为本地 WebSocket/TCP，协议不变。

---

## 2. 守护进程协议

### 2.1 启动

```bash
python robot/daemon/robot_daemon.py --ip 192.168.58.4 --state-hz 5
```

- Node 启动时拉起；崩溃/退出自动重启（指数退避 1s→30s，最多 3 次/分钟）。
- 配置 IP 来自 `config.robot.ip`；IP 变更时重启守护进程。

### 2.2 命令帧（Node → daemon，每行一个 JSON）

```json
{ "id": "cmd-uuid", "action": "move_joints",
  "params": { "joints": [..6], "speed": 30 },
  "timeout_ms": 60000, "priority": "motion" }
```

| 字段 | 说明 |
|---|---|
| `id` | 幂等键；重复 id 返回缓存结果 |
| `priority` | `estop > cancel > state > motion > io > query` |
| `timeout_ms` | 守护进程内部超时（运动完成等待） |

### 2.3 响应帧（daemon → Node）

```json
{ "type": "response", "id": "cmd-uuid", "ok": true, "data": { }, "durationMs": 812 }
{ "type": "response", "id": "cmd-uuid", "ok": false,
  "error": { "code": "ROBOT_TIMEOUT", "message": "运动超时" } }
```

### 2.4 状态帧（daemon → Node，5Hz）

```json
{ "type": "state", "ts": "2026-12-03T10:00:00.123Z",
  "data": {
    "connected": true,
    "robotState": 1,          // 1 停止 2 运行 3 暂停 4 拖动
    "motionDone": 1,
    "estop": false,
    "joints": [..6],
    "tcp": [x,y,z,rx,ry,rz],
    "io": { "gripper": 60 },
    "errorCode": 0
  } }
```

Node 侧合并为 `StateStore.latest`，并广播 `{type:"state",payload}`。

### 2.5 事件帧

```json
{ "type": "event", "event": "command_started|command_finished|command_cancelled",
  "id": "...", "action": "move_joints", "ts": "..." }
```

---

## 3. 命令队列（B1）

### 3.1 优先级

| 优先级 | 命令 | 规则 |
|---|---|---|
| 0 | `emergency_stop` | 立即插入队首；若运动进行中，先发 stop |
| 1 | `cancel` / `stop` | 取消当前运动并清理队列中的运动命令 |
| 2 | `state` / `queries` | 关节/TCP/状态查询（可合并/去重） |
| 3 | `motion` | 关节/TCP/抓取/轨迹 |
| 4 | `io` | 夹爪/IO（与运动互斥，按顺序） |

### 3.2 串行与互斥

- 守护进程同一时刻只执行一个命令；
- Node 队列负责优先级排序与去重；
- 运动类命令必须携带 `requestId` 与 `idempotencyKey`；
- 同一 `idempotencyKey` 在 5 分钟内重复提交 → 返回缓存结果（防前端重试造成二次运动）。

### 3.3 取消

- `POST /api/robot/cancel {commandId}`：
  - 若命令在队列 → 移除并返回 `ROBOT_CANCELLED`；
  - 若正在执行 → Node 发送 `cancel`（daemon 调用 stop / 停止等待），并标记响应为 cancelled；
  - 机器人侧是否真正停止：先发 `StopMotion`（若 SDK 支持）或 `EmgcStop`（需配置允许）。
- A5 抓取循环与 C3 任务取消都通过该接口。

### 3.4 超时

- 运动类默认 60s（`config.robot.motionTimeoutSec`）；
- 超时后 daemon 返回 `ROBOT_TIMEOUT`，Node 将任务步骤标记失败；
- 超时不等于机器人已停止：后续仍会尝试状态确认；必要时触发急停（可配置）。

---

## 4. 状态与看门狗（B4）

### 4.1 状态广播

- `/ws/robot` 5Hz；前端监控页/示教页订阅；
- REST `GET /api/robot/state` 返回快照（兼容旧轮询）。

### 4.2 心跳

- daemon 每 500ms 输出 state；Node 1.5s 未收到 → 判定 `ROBOT_DAEMON_STALLED`；
- Node 3s 未收到且守护进程存活 → 重启守护进程；
- 守护进程每 1s 检查 `RPC.is_connect`；断连 → `connected:false` + 尝试重连（退避 1s→5s→15s）。

### 4.3 断连策略

| 场景 | 行为 |
|---|---|
| 运行中任务断连 | 任务引擎标记 `interrupted`，停止后续运动；UI 告警 |
| 急停触发 | 立即清空运动队列；任务暂停；广播 `alarm` |
| 后端崩溃/退出 | 守护进程收到 stdin EOF → 主动调用 `StopMotion`/`EmgcStop`（可配置）并退出 |
| 网络恢复 | 状态恢复 `connected:true`；任务需人工确认恢复（防意外动作） |

### 4.4 软限位

- 配置 `config.robot.jointLimits` / `workspace`：
  - 关节角度上下限；
  - 基坐标工作空间 AABB；
- 所有运动命令下发前检查，越界返回 `ROBOT_LIMIT_VIOLATION`，不进入队列。

### 4.5 急停

- 支持软件急停（REST + 全局按钮）与硬件急停状态回读；
- 急停后：
  - `estop=true` 锁定所有运动命令（除复位）；
  - 提供 `POST /api/robot/reset-estop`（admin/engineer，二次确认）；
  - 写审计日志与告警。

---

## 5. 点动与速度倍率（B3）

### 5.1 API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/robot/jog` | `{mode:"joint"|"cartesian", axis:0-5/0-5, direction:1|-1, step, speedPercent, durationMs?}` |
| POST | `/api/robot/jog/stop` | 停止点动 |
| POST | `/api/robot/speed` | `{percent: 1-100}` 全局速度倍率 |
| GET | `/api/robot/state` | 实时状态 |

- 点动实现：按 `step` 生成目标增量（关节增量或笛卡尔增量），以低速 `MoveJ/MoveL` 执行；连续点动时使用 `durationMs` 短指令 + 停止。
- 速度倍率：对 `speed` 参数统一乘以 `percent/100`；高风险模式（>50%）需二次确认（B5）。
- 软限位逐轴检查；接近限位时返回警告并在 UI 高亮。

### 5.2 前端（G3）

- 关节/笛卡尔模式切换；
- 6 轴按钮 + 长按连续点动；
- 步长（0.1/1/5/10mm 或 0.1/1/5°）；
- 速度倍率滑条 1–100%；
- 坐标系选择（base/tool，B8 阶段）。

---

## 6. 兼容层与迁移

- 现有 `robotRoutes.js` 的所有路径保持不变；
- 内部实现从 `runPythonJson` 切换到 `robotService.execute(action, params)`；
- 旧接口的响应结构保持一致：`{success, message, ...}`；
- 迁移顺序：
  1. 状态/查询类（status/joints/tcp/waypoints）；
  2. 运动类；
  3. 抓取/放置/轨迹；
  4. 删除一次性 spawn 代码路径。
- 迁移期间保留 `IPRIS_ROBOT_LEGACY=1` 回退开关。

---

## 7. 仿真

- `IPRIS_ROBOT_SIM=1`：daemon 不连接真实 SDK，按命令类型模拟：
  - 状态按正弦轨迹变化；
  - 运动按距离/速度估算耗时，`motionDone` 置 1；
  - 急停立即生效；
- 与真实实现同协议、同 API，前端无感知；
- 用于 A5/C1 全流程演练与演示。

---

## 8. 验收标准（硬件就绪后执行）

1. 10 分钟内连续 100 次状态查询，无连接泄漏；内存稳定。
2. 并发提交 10 个运动命令，按队列串行执行，无互相干扰。
3. 运动完成确认准确率 100%（到位信号/超时）；超时能正确上报。
4. 急停从点击到状态回读 ≤ 500ms；急停后所有运动被阻止。
5. 拔网线/断电模拟：状态变为断连、任务暂停、恢复后不自动执行危险动作。
6. 点动/速度倍率在各轴上的步长误差 ≤ 5%（低速）。

---

## 9. 实现顺序

1. `robot_daemon.py`（状态采样 + 命令循环 + 急停）。
2. `robotService.js`（队列/优先级/超时/取消/广播）。
3. 路由切换 + 兼容层。
4. WS `/ws/robot` + 前端状态接入。
5. 点动/速度倍率。
6. 看门狗/断连策略。
7. 仿真模式扩展。
8. 硬件验收（延后）。
