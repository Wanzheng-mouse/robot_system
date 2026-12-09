# IPRIS 阶段 1 功能设计（视觉—机器人闭环）

> 版本：v1.3 ｜ 日期：2026-12-07 ｜ 状态：**A1–A5 / B1 / B3 / B4 / C1–C3 / G1–G5 / G7 / F3 软件闭环完成；12 节点流水线阶段 A–E 已验收；硬件标定、真机执行、阶段 F 与现场指标待验收**
>
> 对应 [Roadmap 阶段 1](../roadmap.md#阶段-1--闭环-mvp34-周)：
> A1–A5、B1/B3/B4、C1–C3、G1–G5、F3。
>
> 说明：当前不具备真实相机/机械臂/标定板场景，因此软件实现与硬件验收分离：软件侧按本设计完成闭环实现（状态见第 6 节），
> 硬件相关的验收测试统一推迟到「标定验收清单」执行（见 [07-simulation-and-acceptance.md](07-simulation-and-acceptance.md)）。

---

## 1. 设计文档索引

| 文档 | 覆盖需求 | 内容 |
|---|---|---|
| [00-architecture.md](00-architecture.md) | 全局 | 分层架构、服务划分、数据存储、API/WS 约定、错误码、权限、仿真开关 |
| [01-calibration.md](01-calibration.md) | A1 / G5 | 手眼标定向导、标定板采集、外参求解、误差评估、版本管理 |
| [02-depth-and-transform.md](02-depth-and-transform.md) | A2 / A3 | 深度图接入、彩色对齐、像素→相机→基坐标、平面拟合、自检 |
| [03-grasp-pose.md](03-grasp-pose.md) | A4 | 掩码→抓取点/角度/夹爪宽度、approach/retreat、候选评分 |
| [04-robot-service.md](04-robot-service.md) | B1 / B3 / B4 | 常驻机器人服务、命令队列、点动/速度倍率、安全监控 |
| [05-task-engine-and-execution.md](05-task-engine-and-execution.md) | C1–C3 / A5 | 后端任务引擎、步骤落库、真实暂停/取消、抓取执行闭环 |
| [06-ui-refactor-and-selfcheck.md](06-ui-refactor-and-selfcheck.md) | G1–G5 / F3 | 全局框架、监控/示教/配置/标定页、系统自检 |
| [07-simulation-and-acceptance.md](07-simulation-and-acceptance.md) | 验收 | 仿真模式、合成数据、硬件验收清单（延后执行） |
| [08-design-system.md](08-design-system.md) | 全局 UI | 设计 token、圆角/字号规范、组件类、页面骨架、使用规则 |
| [09-ui-audit-and-redesign-plan.md](../archive/09-ui-audit-and-redesign-plan.md) | 全局 UI 整改（已归档） | 全站 UI 审查（36 项 P0 索引）、根因诊断与分阶段整改记录 |
| [10-algorithm-trace.md](../archive/10-algorithm-trace.md) | 算法溯源（已归档） | 统一记录列表、历史单步兼容、跨来源分页与验收（对应 FIX-005） |
| [11-algorithm-image-input.md](../archive/11-algorithm-image-input.md) | 算法测试输入（已归档） | 实时预览与算法解耦、离线样例和上传、输入锁定与验收（对应 FIX-006） |
| [12-algorithm-integration-roadmap.md](12-algorithm-integration-roadmap.md) | 算法节点接入 | 12 节点能力目录、运行计划、执行模式与安全边界、分阶段实施与验收（阶段 A–E 已验收；阶段 F 为条件项、未实施，真机保持关闭） |
| [13-operator-editor.md](13-operator-editor.md) | 算子编辑器 | 算子流程图编辑器的架构与交互设计（一期 + 二期核心已实施，待用户验收；三期未实施） |
| [14-stage-f-real-robot-entry.md](14-stage-f-real-robot-entry.md) | 真机准入（条件项） | 阶段 F 准入前置、离线准备、现场逐项验证与放行/回退规则；当前未授权、未执行 |

---

## 2. 设计目标

1. **闭环**：点击画面目标后，系统可自动完成「检测 → 分割 → 位姿 → 抓取 → 放置 → 校验」。
2. **可仿真**：无硬件时可通过 `IPRIS_SIM` 跑通全流程（合成图像/深度、仿真机器人）。
3. **可恢复**：任务由后端驱动，刷新/重启不丢上下文；断连/急停后状态一致。
4. **可演进**：阶段 2/3（配方、OEE、告警、模型仓库）可以在不推翻本阶段架构的前提下叠加。

## 3. 设计原则

- **单一事实来源**：配置在 `config.db`；标定/位姿在 `vision.db`；任务在 `tasks.db`；日志在 `system_logs_v2.db`。
- **服务端权威**：角色权限、任务状态、运动完成、标定有效性全部由后端判定，前端只做视图。
- **幂等与可重入**：任务步骤带 `attempt` 与 `idempotency_key`；重复提交不会重复执行。
- **安全优先**：急停 > 取消 > 状态查询 > 运动；任何运动前做软限位/工作空间检查。
- **仿真即一等公民**：所有硬件访问通过适配层，仿真实现与真实实现同接口。
- **单位与坐标系显式化**：内部统一使用 `mm / rad`，对外接口使用 `mm / deg` 并显式标注。

## 4. 阶段 1 覆盖检查

| 需求 | 设计位置 | 完成 |
|---|---|---|
| A1 手眼标定 | [01](01-calibration.md) | ✅ |
| A2 深度接入 | [02](02-depth-and-transform.md) | ✅ |
| A3 坐标变换 | [02](02-depth-and-transform.md) | ✅ |
| A4 抓取位姿 | [03](03-grasp-pose.md) | ✅ |
| A5 抓取执行闭环 | [05](05-task-engine-and-execution.md) | ✅ |
| B1 常驻机器人服务 | [04](04-robot-service.md) | ✅ |
| B3 点动/速度倍率 | [04](04-robot-service.md) | ✅ |
| B4 安全状态监控 | [04](04-robot-service.md) | ✅ |
| C1 后端任务引擎 | [05](05-task-engine-and-execution.md) | ✅ |
| C2 步骤落库/时间线 | [05](05-task-engine-and-execution.md) | ✅ |
| C3 真实暂停/取消 | [05](05-task-engine-and-execution.md) | ✅ |
| G1 全局框架 | [06](06-ui-refactor-and-selfcheck.md) | ✅ |
| G2 监控页重构 | [06](06-ui-refactor-and-selfcheck.md) | ✅ |
| G3 示教页重构 | [06](06-ui-refactor-and-selfcheck.md) | ✅ |
| G4 配置页重构 | [06](06-ui-refactor-and-selfcheck.md) | ✅ |
| G5 标定中心 | [01](01-calibration.md) / [06](06-ui-refactor-and-selfcheck.md) | ✅ |
| F3 系统自检 | [06](06-ui-refactor-and-selfcheck.md) | ✅ |

## 5. 关键设计决策

1. **常驻机器人守护进程（stdio JSON lines）**：替代每请求 spawn；命令串行、可取消、可看门狗、状态 5Hz 广播。
2. **DB 队列 + 单 worker**：任务状态持久化，重启可恢复；阶段 2 可扩展多 worker。
3. **标定版本化 + 合成数据自检**：外参方向约定在无硬件阶段用真值仿真验证，避免真机返工。
4. **captureId 贯穿视觉链路**：彩色/深度/掩码/抓取位姿严格对应同一帧。
5. **视觉坐标链路只依赖标定 + 内参**：像素→相机→基座公式统一，自检接口可独立验证。
6. **仿真同协议**：机器人/视觉/任务仿真与真实实现同接口，前端无分支。
7. **硬件验收前置定义**：精度/节拍/安全指标先写清，设备就绪后按清单执行。

## 6. 实现状态

| 需求 | 状态 | 说明 |
|---|---|---|
| A1 手眼标定 | **软件闭环完成** | 标定中心 UI + API + 仿真采样/求解/激活/版本/审计；合成真值与 20 样本闭环通过；硬件标定待验收 |
| A2 深度接入 | **软件闭环完成** | RealSense/仿真彩色+深度抓帧、对齐元数据、质量指标、16-bit PNG、监控页彩色/深度切换；实机待验收 |
| A3 坐标变换 | **软件闭环完成** | 像素→相机→基座、工作平面拟合、往返自检；仿真验证通过（自检误差 ~1e-13）；硬件精度待验收 |
| A4 抓取位姿 | **软件闭环完成** | 深度自动/分割掩码→抓取点/朝向/宽度/评分/预抓取/撤退；仿真验证通过（位置 Z≈70mm、宽度 72.9mm、评分 0.876）；硬件验收待执行 |
| B1 常驻机器人服务 | **软件闭环完成** | stdio JSON daemon + Node 优先级队列 + 5Hz 状态 + 急停/取消抢占 + 看门狗 + `/ws/robot`；仿真/离线验证通过 |
| B3 点动与速度倍率 | **软件闭环完成** | 关节/笛卡尔 jog、长按连续点动、速度倍率、软限位/工作空间检查、停止运动；仿真验证通过 |
| B4 安全状态监控 | **软件闭环完成** | 全局急停/复位、安全横幅、可配置软限位/工作空间、动态看门狗、断连/碰撞策略、WS 告警 + 安全日志；仿真/离线验证通过；硬件联锁待验收 |
| A5 抓取执行闭环 | **软件闭环完成** | 任务引擎驱动 10 步抓取循环（plan→pre_grasp→approach→close→lift→verify→place_pre→place→open→retreat）；`graspPose`/`captureId`/仿真三种规划入口；仿真闭环 10/10 步骤完成 |
| C1 后端任务引擎 | **软件闭环完成** | tasks.db 队列 + 单 worker + `BEGIN IMMEDIATE` 原子领取 + 心跳/worker_id + 超时 + 自动重试 + 重启中断恢复；仿真与杀进程恢复验证通过 |
| C2 步骤落库/时间线 | **软件闭环完成** | task_steps 步骤级状态/耗时/结果落库，task_events 时间线，`/ws/task` 事件流；前端任务详情弹窗、步骤时间线、1.5s 轮询 |
| C3 真实暂停/取消 | **软件闭环完成** | pause 在步骤边界生效；resume 不重复已完成步骤且不增加 attempts；cancel 调用 `robotService.cancelCurrent` 中止在途命令并回写 cancelled；仿真验证通过 |
| G1 全局框架 | **软件闭环完成** | 生产/设备/视觉/系统分组侧栏、顶部后端/机械臂/相机/告警状态、全局急停与系统维护入口 |
| G2 监控页 | **软件闭环完成** | 可折叠第三栏（3D 孪生 + 后端任务时间线）、`/ws/task` 实时步骤、彩色/深度、相机选择持久化、无标定横幅 |
| G3 示教页 | **软件闭环完成** | Jog/速度倍率、路点保存/移动/重命名/删除、全部轨迹执行、TCP X/Y 轨迹预览、UTF-8 中文名称 |
| G7 响应式/暗色 | **软件闭环完成** | Liquid Glass 设计 Token、玻璃侧栏/顶栏/卡片/弹层/Toast；深色模式全局兜底；11 个主页面 1366×768 无横向溢出；关键页深/浅色截图回归通过 |
| G4 配置页 | **软件闭环完成** | 分区导航、本地草稿、变更预览、放弃修改、危险参数二次确认、版本历史回滚 |
| G5 标定中心 | **软件闭环完成** | 四步向导导航、会话/采集/求解/激活、深度/坐标/抓取验证、无标定横幅；硬件标定验收待执行 |
| F3 系统自检 | **软件闭环完成** | `/api/system/self-check` 浅检/深度检查 11 项、建议、报告复制/下载、自动浅检；顶部状态摘要复用 |

> 2026-12-03：A1/A2 已从设计推进到可运行实现（无硬件以仿真验证）。
>
> 2026-12-03：C1–C3/A5 完成软件闭环验证——仿真任务 10/10 步骤完成；单 worker 串行执行与高优先级抢占通过（普通 A → 高优 C → 普通 B）；暂停→继续；取消→重试（attempt 2）；杀后端→interrupted→resume（attempt 不变、断点续跑）；失败自动重试（attempt 2 后落 failed）；真实模式无视觉输入保护（`TASK_NO_VISION_INPUT`）；`/ws/task` 事件流均验证通过。硬件验收待执行。

## 7. 与现有系统的衔接

| 现有能力 | 设计中的处理 |
|---|---|
| `requireAuth` + 权限矩阵 | 新增接口沿用同一中间件；标定/任务执行写操作仅 admin/engineer |
| `config.db` 配置中心 | 新增配置分区：标定、视觉、抓取、任务引擎、安全 |
| `captureService` / `frameCache` | 扩展为「彩色 + 深度」抓帧，作为视觉链路统一输入 |
| 算法参数（节点参数） | 抓取规划参数并入 `ALGORITHM_SCHEMAS['抓取点选择']`，后端读取 |
| `task_steps` 表 | 扩展字段并真正启用（C2） |
| robotRoutes（一次性 spawn） | 逐步迁移到常驻 `robotService`；保留 REST 兼容层 |
| `IPRIS_ROBOT_SIM=1` | 扩展为 `IPRIS_SIM=1` 全链路仿真 |

## 8. 交付物

- 本文档集（设计）。
- 后续开发按文档中的「实现顺序」逐项落地；每项完成时补充接口测试（无硬件）与仿真验收。
- 硬件就绪后按 [07](07-simulation-and-acceptance.md) 的验收清单执行实测。

## 9. 明确不在本设计范围

- B5 安全门/光栅、B9 PLC/Modbus、B10 力控、A9 传送带、A10 6-DoF 学习抓取（阶段 2/3）。
- 生产看板 OEE、告警中心、模型仓库（阶段 2）。
- 本文档不包含硬件实测结论；所有精度/节拍指标为目标值，需实测校准。
