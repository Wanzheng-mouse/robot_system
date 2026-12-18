# IPRIS 已验收系统功能档案

> 本文记录**已经开发完成并经用户明确确认验收**的系统功能，用于快速了解系统当前具备的能力。
> 尚未实现、尚未接入或尚未通过用户验收的功能不得登记为正式功能。
> 问题修复记录见 `AGENTS.md`「十、已解决问题」，待解决事项见 `problem.md`，开发制度见 `DEVELOPMENT_GUIDE.md`。

## 一、登记原则

1. 仅登记用户明确确认验收完成的功能，不将设计方案、接口存在、模拟数据或构建通过视为功能已完成。
2. 本文记录系统当前能力，不重复记录详细开发过程、临时调试信息或多轮修改历史。
3. 已有功能扩展或优化时，优先更新原功能记录，避免对同一功能重复登记。
4. 每条记录应高度概括，重点说明用途、实现方式、支持范围与验收结论。

## 二、功能记录模板

```markdown
### 功能名称

- **所属模块**：
- **功能状态**：已实现、已验收
- **核心功能**：
- **实现方式**：
- **支持范围**：
  - ...
- **验收结果**：
- **完成日期**：YYYY-MM-DD
```

## 三、已验收功能

### 12 节点流水线 P0.1 基础架构

- **所属模块**：算法流水线 / 后端任务编排 / 监控页算法执行入口
- **功能状态**：已实现、已验收
- **核心功能**：把 detect / select / segment 三个已落地节点统一到 Stage Registry 和后端编排；单节点 API 与全流程共用同一业务处理器；运行记录支持执行模式、阶段状态与异常终态；运行期间按模式约束机器人运动出口。
- **实现方式**：新增 `stageRegistry` / `pipelineEngine` / `runOrchestrator` / `executionMode` / `weightPaths` / `startupConfig`；`algorithmRunModel` 增加 `execution_mode`、`orchestrated` 等字段并兼容旧记录；后端提供 `/api/algorithm-runs/execute` 与 `/:id/continue`；MonitorView 改为统一提交执行请求并轮询状态；权重路径去硬编码且环境变量优先。
- **支持范围**：
  - 原三节点自动全流程与旧单节点接口均可用。
  - 人工选点后由后端断点续跑，重复请求不会并发启动编排。
  - 算法验证模式禁止机器人运动，仿真/真机模式按活动 run 统一门禁；P0.1 不开放真机自动执行。
  - 历史 run 记录可读；旧接口保留同 run 重试。
- **验收结果**：用户于 2026-12-06 明确确认 P0.1 完成。39 项自动化测试、TypeScript 检查、生产构建通过；隔离后端与离线样例完成自动三节点、人工续跑、失败收尾、旧接口及重复请求验收；1366×768 与 1024×620 浏览器回归通过。真机与现场设备未操作，不属于 P0.1 验收范围。
- **完成日期**：2026-12-06

### 12 节点流水线 P0.2 感知与抓取决策

- **所属模块**：算法流水线 / 视觉抓取规划 / 溯源记录
- **功能状态**：已实现、已验收
- **核心功能**：在 P0.1 编排上接入 RGB-D 观测关联、抓取位姿候选生成与 artifact 兼容；规划结果可按观测、标定版本、算法版本和参数追溯；非法观测与掩膜被阻断。
- **实现方式**：Stage Registry 增加 `pose` / `grasp_plan` 定义；新增 `artifactService` 与 `observationValidation`；`graspService` 使用观测绑定标定与采样位姿；`algorithmRunModel` 记录步骤错误码；`/api/algorithm-runs/capabilities` 暴露 implemented/available 快照。
- **支持范围**：
  - 「抓取规划」Run Plan 只生成候选抓取位姿，不触发机器人运动。
  - 旧 `maskBase64` 转存为带校验和与观测归属的 artifact；支持 `maskArtifactId` 引用。
  - 眼在手使用抓帧时刻位姿，图像与机器人时间按主机 UTC 近似同步；时间缺失、超差、时钟未知、坏/空/全黑掩膜均返回结构化错误码并阻断。
  - `pose` 节点明确标记为未接入处理器。
- **验收结果**：用户于 2026-12-06 明确确认 P0.2 完成。48 项自动化测试、TypeScript 检查、生产构建与隔离端到端回归通过；隔离后端使用仿真 RGB-D 与仿真标定验证切换激活标定后旧观测仍按原标定复算、非法输入阻断、能力检查与规划一致。未操作真实设备；相机曝光与控制器内部采样的硬件级时间偏差未验证。
- **完成日期**：2026-12-06

### 12 节点流水线阶段 A 能力收口与兼容基线

- **所属模块**：算法 Registry / 能力接口 / 算法监控抽屉 / 软件验收
- **功能状态**：已实现、已验收
- **核心功能**：将 12 个业务节点纳入统一能力目录，区分已实现、处理器状态和当前可用性；监控抽屉按服务端能力快照展示，不再由前端猜测节点是否接入。
- **实现方式**：`stageRegistry` 声明 12 节点、历史别名与运行计划展示名；`stageAvailability` 对未实现节点和任务引擎执行能力返回明确不可用原因；`capabilities()` / `/api/algorithm-runs/capabilities` 下发能力快照；`useMonitorLogic` 与 `MonitorView` 消费快照并禁用不可用节点。
- **支持范围**：
  - 已接入节点保留静态中文标题、帮助文案和历史模式键。
  - `grasp_plan` 展示名收口为“抓取规划”，保留“抓取点选择”别名；原“全流程自动”显示为“视觉三步”。
  - 未接入节点显示“未接入/当前不可用”及原因；能力接口失联时显示提示。
  - 算法监控仅执行 validation 计算，真机执行未开放。
- **验收结果**：用户于 2026-12-06 明确确认阶段 A 达到预期。62 项自动化测试、TypeScript 检查、生产构建通过；1366×768 / 1024×620 浏览器回归验证 12 节点抽屉、能力状态、参数弹窗、Esc 关闭和滚动无溢出。未执行新算法或真实运动。
- **完成日期**：2026-12-06

### 12 节点流水线阶段 B 同帧 RGB-D 与抓取候选接通

- **所属模块**：视觉观测 / 分割 artifact / 抓取规划 / 算法监控
- **功能状态**：已实现、已验收
- **核心功能**：把同一份 RGB-D 观测从抓帧、掩膜、抓取候选贯通到结果展示；监控页可显式锁定 captureId，分割产物可复用为同一观测的抓取掩膜。
- **实现方式**：抓帧元数据接口下发 `captureClock/robotPose/calibrationId/sampledAt/expiresAt`；`segment` 输出 PNG 掩膜并通过 `maskArtifactFromBase64` 绑定 captureId；抓取步骤保存 `maskArtifactId` 与观测；`grasp_plan` 结果写入候选数、深度质量、算法与标定版本；前端新增观测读取与掩膜引用入口。
- **支持范围**：
  - 仅凭已锁定 `captureId` 可启动抓取规划，旧 `maskBase64` / `maskArtifactId` 保持兼容。
  - 分割 artifact 与抓取候选必须属于同一观测；跨帧、过期、坏/空掩膜继续阻断。
  - 规划只输出候选，不创建任务、不调用机器人发送入口。
- **验收结果**：用户于 2026-12-06 明确确认阶段 B 完成。62 项自动化测试、TypeScript 检查、生产构建通过；隔离端到端验证观测元数据、仅 captureId 规划、分割 artifact 同帧复用、切换标定旧观测复算、非法/空掩膜阻断，以及抓取规划未创建任务。两视口验证观测锁定与抓取入口。未操作真实设备。
- **完成日期**：2026-12-06

### 12 节点流水线 P0.3 仿真执行与基础闭环

- **所属模块**：任务引擎 / 机器人服务 / 软件安全门禁 / 仿真验收
- **功能状态**：仿真执行已实现、已验收；真机执行未验收
- **核心功能**：在仿真适配器上完成抓取—放置 11 步闭环，加入 SafetyGate、抓取/放置三态校验、命令去重、未知命令持久化与人工确认处置；异常情况下禁止盲目重试或重复下发运动。
- **实现方式**：新增 `safetyGate` / `motionVerification` / `controllerCapability`；`taskEngine` 固化 graspPose 与 placePose、释放后放置校验和未知命令保护；`robotService` 按 commandId 去重并在超时/断连后冻结运动队列；`taskModel` 将步骤完成与命令清除纳入事务并持久化未确认命令；`/api/tasks/:id/confirm-unknown` 以持久化状态为依据解除冻结。
- **支持范围**：
  - 仿真闭环执行通过；校验证据要求命令显式成功、完成状态和夹爪动作，且必须属于本次命令。
  - `start` / `resume` / `retry` 统一检查未确认命令；真机模式与验证模式下的自动运动均被拒绝。
  - 超时、守护进程退出、后端重启均保留未知命令状态；安全停止类命令仍可用。
  - 人工确认区分 succeeded/failed：确认已执行禁止重试，确认未执行允许人工检查后重试。
  - 控制器能力确认只开放仿真；真机运动、轨迹、夹爪 DI 与视觉复检仍为未核实。
- **验收结果**：用户于 2026-12-06 明确确认 P0.3 仿真执行与基础闭环完成。59 项自动化测试、TypeScript 检查、生产构建与隔离端到端回归通过；端到端验证仿真闭环、释放后校验、三类入队拦截、重启冻结、多未知命令部分确认不解冻、真机/验证模式拒绝。未连接或操作真实设备；真机能力、安全措施与现场精度/节拍指标未验收。
- **完成日期**：2026-12-06

### 12 节点流水线阶段 C 单视角计划验证（纯计算基线）

- **所属模块**：视觉姿态 / 运动学 / 路径规划 / 算法流水线
- **功能状态**：已实现、已验收（仿真基线；真机执行未验收）
- **核心功能**：在固定仿真机器人模型与场景基线上，将 `pose`/`ik`/`path_plan` 作为纯计算处理器接入「单视角计划验证」组合，产出可回放、可追溯、零运动的抓取规划；只展示计算结果，不创建任务、不入队、不下发运动。
- **实现方式**：算法固定在 `algorithm/vision/pose_estimate.py` 与 `algorithm/planning/{robot_model,forward_kinematics,inverse_kinematics,path_planning}.py`，`backend/services/planningService.js` 只做 Python 适配；轨迹绑定 `robotModelId/version/hash` 与 `sceneId/version/sceneHash`，回放重校验几何哈希并重新执行关节限位与碰撞；`pose/ik/path_plan` 仅经组合 Run Plan 调用，独立路由 `/api/vision/pose`、`/ik`、`/path-plan` 均已移除；`robotService.sendRaw` 统一写入口计数 `sentCommands`/`sentByAction` 作为零运动证据。
- **支持范围**：
  - `pose` 为平面 3DOF（`planar-3dof`，位置+rz），不冒充完整 6D；有效深度/掩膜比 < 0.5 或支撑点不足阻断（`POSE_OCCLUDED`/`POSE_INSUFFICIENT_DEPTH`）。
  - `ik` 以雅可比最小奇异值判定 `IK_SINGULAR`；`path_plan` 逐采样关节限位（`JOINT_LIMIT_*`）、缺显式场景 `SCENE_REQUIRED`、中途完全堵塞 `PATH_BLOCKED`。
  - 轨迹回放须同时匹配机器人模型 ID/版本/哈希与场景 ID/版本/哈希，并重新通过限位与碰撞；篡改或换场景/换模型即失败。
  - 仿真基线阈值：500 mm 平面工件 `z` ≤ 0.01 mm、已知偏航 30°/-45° 误差 ≤ 0.5°、IK 回代位置 ≤ 1 mm / 姿态 ≤ 0.005 rad；规划前后机器人发送口 `sentCommands` 零增量。阈值与夹具仅仿真基线，不替代真机精度验收。
- **验收结果**：用户于 2026-12-06 明确确认阶段 C 完成。71 项自动化测试、TypeScript 检查、生产构建、Python 语法检查与隔离端到端回归通过；端到端验证四步计划成功、姿态绑定同一观测/标定/掩膜、轨迹同版本可回放、独立路由 404、统计接口严格断言下的发送口零增量。未连接或操作真实设备；真机精度、节拍与关节/轨迹安全能力未验收。
- **完成日期**：2026-12-06

### 12 节点流水线阶段 D 多视角、匹配与有界微调

- **所属模块**：多视角视觉 / 算法流水线 / 轨迹消费门控
- **功能状态**：已实现、已验收（预录双视角纯计算基线；真机执行未验收）
- **核心功能**：在固定双视角预录观测上接入 `view_align` / `view_match` / `pose_refine` 三个纯计算节点，完成同一对象的跨视角关联与一次有界微调；微调使旧逆解/轨迹失效，消费侧按独立当前目标（位置+旋转矩阵+版本指纹）机械拒绝旧轨迹；全程零运动。
- **实现方式**：新增 `backend/services/multiViewService.js`（几何关联 + 有界校正 + 目标指纹，不含 ICP）；`visionRoutes` 注册三个 plan-only 处理器并纳入「多视角计划验证」Run Plan；`planningService` 增加 `trajectoryFresh` 与 `consumeTrajectory` fail-closed 门控，`path_planning.py` 增加 `fresh`/`consume` 模式并要求轨迹携带 `targetVersion`/`targetRotationMatrix`（缺失即 `TRAJ_BINDING_REQUIRED`，可读不可消费）；仿真双视角通过各相机独立真值外参与 `sim_depth` 目标投影生成不同像素观测。
- **支持范围**：
  - 「多视角计划验证」六步：抓取规划 → 视角对齐 → 视角匹配 → 位姿微调 → 求逆解 → 路径规划；不开放独立路由。
  - 视角对齐校验双观测独立性、采样时间差（默认 5s，配方可调）与第二视角候选逆解可达性；不可达/同视角/超时/低重叠/错目标均阻断并给出原因。
  - 位姿微调为一次有界平移（`maxCorrectionMm` 上限、工作空间校验），输出校正前后残差；目标每次变化产生不同版本指纹（全精度哈希，亚微米更新也区分）。
  - 旧轨迹按独立当前目标核对：版本/位置/姿态任一不符即拒绝；缺独立目标时旧轨迹 fail-closed 拒绝，新轨迹标记不可消费。
  - 仅计算与回放，不创建任务、不写机器人发送口；真机执行保持关闭。
- **验收结果**：用户于 2026-12-07 明确确认阶段 D 完成。复验：`npm test` 89 项通过；`npm run test:pc-e2e` C/D 端到端全部通过（含双视角六步成功、可消费判定、旧轨迹按目标一致性拒绝、时间超差/错目标/不可达负例、零运动统计）；`tsc --noEmit` 与生产构建通过；Python/Node 语法检查通过。修复核验发现的 `pose_refine` 处理器缺失 `trajectoryFresh` 导入问题，并新增处理器级陈旧/新鲜对照测试。未操作真实设备；真机多视角精度与节拍未验收。
- **完成日期**：2026-12-07

### 12 节点流水线阶段 E 规划驱动的完整仿真抓放

- **所属模块**：计划引用（PlanRef）/ 任务引擎 / 仿真适配器 / 对象证据
- **功能状态**：已实现、已验收（仿真闭环；真机执行未验收）
- **核心功能**：把「单视角/多视角计划验证」产出的可消费轨迹绑定为任务级 PlanRef，经哈希/场景/模型/目标/时效复验后驱动仿真抓放；同一对象贯穿候选、夹持、转移与落点确认；无证据不得标成功，合规跳过如实记录。
- **实现方式**：新增 `planRefService`（绑定/快照/失效判定）与任务字段 `plan_ref_json/plan_run_id/object_ref`；`taskEngine` 以 `move_trajectory` 消费关节轨迹并逐路点同步正解 TCP；`robot_client/robot_daemon` 提供仿真场景登记、附着/释放与放置区证据、`execute_joint_trajectory`；`motionVerification` 对 planRef 任务强制附着/释放证据；`pose` 可按配方 `skip` 并记录 `skipped/RECIPE_SKIPPED`。
- **支持范围**：
  - 单视角与多视角计划引用均可独立完成仿真抓放；旧 P0.3 payload 与 11 步闭环保持兼容。
  - PlanRef 失效条件 fail-closed：run 状态/模式、轨迹哈希、场景/模型、目标版本、时效、消费门控；拒绝客户端直提轨迹；planRef 任务只允许 `sim`。
  - 轨迹按关节路点执行（规划弧度与机器人角度在适配层转换），TCP 由执行后关节正解得出，请求 endTcp 仅交叉校验；取消/急停后关节与 TCP 同步到最后路点。
  - 仿真场景对象来自已验证计划目标；未登记对象、夹爪不在物体位、落点不在放置区不产生证据；释放需在放置区内。
  - dryRun/未 passed 的校验步骤不得标成功；暂停/继续恢复已完成步骤命令号与证据。
- **验收结果**：用户于 2026-12-07 明确确认阶段 E 完成（含后续 TCP 独立性与中途取消同步复验）。复验：`npm test` 102 项、`pc-e2e` 134 项（含适配器 12 项自检）、`p03-e2e` 通过；`tsc --noEmit`、生产构建与 Python/Node 语法检查通过；无遗留测试进程。未操作真实设备；真机轨迹/精度/节拍未验收，真机执行保持关闭。
- **完成日期**：2026-12-07

### 一键开发启动与 Conda 环境自动注入

- **所属模块**：工程脚本 / 本地开发环境 / 后端 Python 解析
- **功能状态**：已实现、已验收
- **核心功能**：一条命令或双击脚本同时启动前端（Vite）与后端（Express），自动为后端注入 Conda `sam` 环境（含 DLL/Scripts 路径），默认清爽静默终端并将详细日志归档至本地，退出时按 PID 精确回收进程树。
- **实现方式**：新增零依赖启动器 `scripts/dev-all.mjs` 与 `npm run dev:all`；更新 `start-dev.bat` / `start-dev.sh` 统一调用；更新 `backend/utils/pythonEnv.js` 按 `IPRIS_PYTHON` → 非 `base` 的 `CONDA_PREFIX` → `sam` → `yolo26` / `yolo` 顺序解析解释器；复用 `config/backendPort.mjs` 保持前后端端口一致。
- **支持范围**：
  - `npm run dev:all` 与双击 `start-dev.bat` 一键同时启停前后端；支持 `IPRIS_CONDA_ENV` 切换环境。
  - 默认终端仅输出地址、就绪提示与异常摘要，详细日志写入 `backend/tmp/dev-backend.log` 与 `dev-frontend.log`；支持 `--verbose` 切回实时日志。
  - 保留原有 `npm run dev` 与 `npm run dev:backend` 独立启动方式不变。
- **验收结果**：用户于 2026-12-09 明确确认消除 `DEP0190` 警告后验收完成。已通过 `node --check`、`node --throw-deprecation` 无弃用警告校验、`--dry-run` 端口与 `sam` 环境探测，以及 `sam` 环境下的 `npm test` 113 项回归。
- **完成日期**：2026-12-09

### 算子流编排（M1）与发布到算法监控闭环

- **所属模块**：算子流编排（`OperatorFlowView` / `operatorFlowRoutes` / `operatorFlowModel`）/ 算法监控（`MonitorView` / `useMonitorLogic`）/ 离线输入（`useAlgorithmInput`）
- **功能状态**：已实现、已验收（验证计算模式；多视角算子与真机执行未开放）
- **核心功能**：将「算子流编排」设为流程拓扑、算法实现选择与参数调优的唯一设计态入口，支持画布拖拽连线、实时编译校验、多源输入试跑、单算子测试及版本发布；「算法监控」收口为运行态入口，直接选择已发布算子流执行验证并查看横向步骤结果与溯源，彻底消除双份参数来源。
- **实现方式**：
  - 后端：`operatorFlowModel` 新增 `published` 列（幂等迁移）与 `publish` / `unpublish` / `listPublished`（同名新版发布自动替换旧版，归档自动取消发布）；`operatorFlowRoutes` 开放 `GET /published`、`POST /:id/publish`、`POST /:id/unpublish`、`/options`（预设场景/近期观测/标定状态）与 `/sim-capture`（一键仿真 RGB-D 抓帧），并放通所有授权角色运行已发布算子流；`planningService` 与 `inverse_kinematics.py` 打通 `scene` / `samples` / `maxIterations` / `positionTolMm` / `seed` 参数真实透传。
  - 前端：`OperatorFlowView` 新增「发布到监控 / 取消发布」操作、自定义新建模板菜单、多源运行输入（样例/上传/按需相机/RGB-D）、内嵌节点结果与人工选点弹窗、会话失效自动恢复/引导、单层工作区顶栏 + 双 Tab 左侧栏（`算子库 | 我的流程`）、点击节点按需滑出的右侧浮层检查器（与节点拖拽解耦、拖拽零跳变）、画布左键/中键拖拽平移、6 算子链式单算子接力测试（上游通过自动解锁下游 + 实时计时与状态横幅反馈）；`MonitorView` 移除本地 `localStorage` 参数弹窗，改为下拉选择已发布算子流并复用 `startPublishedFlowRun` 执行与直达「编辑算子流」；`useAlgorithmInput` 通过 `sessionStorage` 保留切页后的已上传图片并在按钮上直接展示未就绪原因。
- **支持范围**：
  - 支持 6 个 M1 算子（检测/选择/分割/抓取规划/求逆解/路径规划）拖拽编排、画布平移/缩放、编译校验、链式单算子接力测试（含人工选点与重测下游失效）、整流试跑与发布/取消发布/归档。
  - 算法监控支持选择已发布算子流连续运行离线样例、本地上传图片（切页保留）或 RGB-D 观测，查看只读流程详情抽屉与横向步骤结果。
  - 执行模式固定 `validation`（仅计算）；动作节点（抓取/放置）禁止入画布，多视角 M4 算子保持锁定，真机执行保持关闭。
- **验收结果**：用户于 2026-12-10 明确确认全部算子流编排功能（含发布到监控、按需侧边栏、画布拖拽平移、链式单算子测试、界面精简与实时运行反馈）验收通过。通过 `tsc --noEmit`、Vite 生产构建、`node --check`、`npm test` 117 项全通过，以及隔离与现场 `http://localhost:5173` 双视口浏览器全链路验证。真机相机与真实机械臂硬件联调未执行。
- **完成日期**：2026-12-10

### 模型管理全站联动与元数据运维（P0 + P1）

- **所属模块**：模型管理（`ModelManagementPanel` / `useModelManagement` / `modelRoutes` / `modelModel`）/ 算子流编排（`OperatorFlowView` / `flowCompiler` / `operatorFlowRoutes`）/ 检测推理与模型训练（`detectionRoutes` / `algorithmRunRoutes` / `trainingRoutes`）
- **功能状态**：已实现、已验收（软件与仿真推理闭环；真机抓取链路实测待现场验收）
- **核心功能**：打通「模型管理」与「算子流编排」「模型训练」「视觉检测推理」的动态模型联动与单点统一激活语义，补齐磁盘健康检查、训练指标/类别/格式元数据展示、备注双向同步、权重重校验及本地路径注册大模型能力。
- **实现方式**：
  - 后端：`modelModel` 新增 `isValidDetectionModel` / `getModelById` / `updateModelMeta`；`flowCompiler`、`operatorFlowRoutes`、`algorithmRunRoutes` 与 `detectionRoutes` 改用动态检测模型白名单并按指定模型名精确匹配权重；`modelRoutes` 与 `trainingRoutes` 双向同步 `models.db` 与 `training.db` 的激活态与备注，新增 `POST /api/models/register-local`、`PATCH /api/models/:id`、`POST /api/models/:id/validate`，并在 `GET /api/models` 中联查 `training.db` 与磁盘状态返回 `file_exists`、`box_format`（`OBB`/`HBB`/`MASK`）、`class_names`、`val_map` 与 `note`。
  - 前端：独立封装 `ModelManagementPanel.tsx` 挂载至 `ConfigView.tsx`，展示激活摘要条、磁盘健康与校验徽章、来源会话 `#ID`、`mAP`、类别标签、内联备注编辑、内联删除确认及 Portal + `useDialogFocus` 本地路径注册大模型弹窗；`OperatorFlowView` 目标检测参数下拉框同步列出全部已注册检测模型。
- **支持范围**：
  - 浏览器直传 `<= 500MB` 权重，超过 `500MB`（如 `sam3.pt`）支持按本地绝对/相对路径直接注册且可选跳过即时加载校验。
  - 在「模型管理」或「模型训练 → 已训练模型」任一处激活/停用/修改备注，另一处实时同步。
  - 在「算子流编排」选择任意已注册训练/上传检测模型均可通过编译校验并透传至推理配方。
- **验收结果**：用户于 2026-12-10 明确确认验收通过。通过 `tsc --noEmit`、Vite 生产构建、`node --check`、`npm test` 117 项全通过，以及 `1366×768` 与 `1024×620` 浏览器端到端回归（含统一激活双向联动、备注同步、本地路径注册弹窗 `Esc` 关闭、算子流动态模型编译校验）。未操作真实机械臂与真机相机。
- **完成日期**：2026-12-10

### 模型管理精细化运维（P2–P3）与检测目标类别全链路透视

- **所属模块**：模型管理（`ModelManagementPanel` / `ActiveModelsBar` / `modelRoutes` / `modelModel` / `validateModel.py`）/ 模型训练（`AlgorithmTrainingPanel` / `Sam3AnnotateWorkspace` / `trainingRoutes`）/ 算子流编排、算法监控与任务管理（`OperatorFlowView` / `MonitorView` / `TaskView`）
- **功能状态**：已实现、已验收（软件与权重解析闭环；真机相机多类抓取实测待现场验收）
- **核心功能**：补齐算法监控与任务管理顶部的当前生效视觉模型状态胶囊（支持一键跳转切换）、SAM3 自动标注与模型管理激活分割权重联动、模型搜索/筛选/异常巡检/内联重命名/权重下载，并实现从 `.pt` 权重自动解析到全站 5 个核心界面的目标检测可检测类别全链路透显。
- **实现方式**：
  - 权重解析与持久化：`algorithm/validateModel.py` 增强校验返回 `model.names`、`num_classes` 与 `task`（`OBB`/`HBB`/`MASK`），新增轻量 `--inspect` CPU 读头模式；`modelModel.js` 幂等迁移 `class_names` / `num_classes` 列；`modelRoutes.js` 新增 `GET /api/models/active-summary`、`GET /api/models/:id/download` 与 `POST /api/models/:id/inspect-classes`，在上传、本地注册、重校验与训练入库时自动落库类别；`trainingRoutes.js` 的 SAM3 标注优先加载模型管理激活的分割模型并透出权重来源；`operatorFlowRoutes.js` 在 `/options` 中补充 `modelDetails`。
  - 前端透显与运维：新增 `ActiveModelsBar.tsx` 挂载至 `MonitorView.tsx` 与 `TaskView.tsx`；`ModelManagementPanel.tsx` 新增搜索与状态筛选（全部/已激活/训练产出/状态异常）、磁盘异常汇总提示、内联重命名、权重下载及独立的「可检测目标类别 (N 类)」区块（带编号、多类展开/收起与一键刷新解析）；`AlgorithmTrainingPanel.tsx`（训练历史 + 已训练模型）与 `OperatorFlowView.tsx`（检测节点模型切换联动）均显式展示具体可检测类别名。
- **支持范围**：
  - 支持任意训练产出、浏览器上传或本地路径注册的 `.pt/.pth` 检测模型自动提取并展示可检测类别（含 COCO 等多类折叠展开）。
  - 支持在模型管理按名称/类别/备注实时搜索、状态筛选、内联重命名及权重文件下载（限 `admin`/`engineer`）。
  - 算法监控与任务管理常显当前生效检测模型的可检测类别与格式，并可一键跳转至模型管理切换权重。
- **验收结果**：用户于 2026-12-11 明确确认修复并验收完成。通过 `node --check`、`tsc --noEmit`、Vite 生产构建、`npm test` 117 项全通过，以及 `1366×768` 与 `1024×620` 双视口五页（模型管理/模型训练/算子流编排/算法监控/任务管理）端到端浏览器实测（含 `POST /api/models/:id/inspect-classes` 真实权重解析、`GET /api/models/:id/download` 实际下载与跨页联动）。未操作真实机械臂与真机相机。
- **完成日期**：2026-12-11

### 模型训练智能标注工作区与多批次数据集合成训练

- **所属模块**：模型训练与数据标注（`AlgorithmTrainingPanel` / `Sam3AnnotateWorkspace` / `VlmComplexAnnotatePanel` / `useTrainingLogic` / `trainingRoutes` / `sam3_auto_annotate.py` / `vlm_complex_annotate.py` / `prepare_and_train.py`）
- **功能状态**：已实现、已验收（软件与仿真/本地权重闭环；线上真实 Agnes Key 实测与合成集长周期 GPU 训练按现场需要执行）
- **核心功能**：升级为「数据与自动标注 → 模型训练与模型库」两阶段工作区；简单场景支持本地 SAM3 文本/几何点双引导分割、多类别子组独立 IQR 过滤与同源透明素材合成增强；复杂场景支持 Agnes 3.0 Flash（OpenAI 兼容底座）按每 5 张一轮直出多目标检测框（可选本地 SAM 精修 OBB）与逐框人工复核；支持上传批次自定义命名/内联重命名、删除上一轮标注结果（保留原图）、多批次已标注数据集合成（统一类别重映射与 HBB↔OBB 兼容转换）并指定合成数据集独立训练，同时实现训练历史与已训练模型的备注双向同步、删除/批量清理及历史入库。
- **实现方式**：
  - 简单场景：`algorithm/tools/sam3_auto_annotate.py` 接入 `SAM3SemanticPredictor`（离线本地 BPE 词表）与点提示分割，支持多类别子组独立 IQR 与跨类均衡 RGBA Copy-Paste 合成，采用 Windows 重试安全 `atomic_write_json`；`XNet/prepare_and_train.py` 兼容 1 级类别子目录、`.txt` 与 `classes.txt` 并统一显示架构名 `OARS-net`。
  - 复杂场景：`algorithm/tools/vlm_complex_annotate.py` 实现 1–5 张/轮交替 ID 对齐多图请求、JSON 容错解析、NMS 去重、缺失单图降级补跑、断点续跑与可选本地 SAM 精修；`trainingRoutes.js` 新增 `/api/training/vlm/*` 配置脱敏、连通性测试、分轮启停与逐框复核重写 `.txt` 接口；`VlmComplexAnnotatePanel.tsx` 解锁「复杂场景 · Agnes 3.0 Flash」标签页。
  - 批次与合成集运维：`trainingRoutes.js` 支持 `?batchName=` 自定义新批次命名、`PATCH /api/training/batches/:folder/rename`（Windows 句柄安全重试兜底）、`DELETE /api/training/annotations/:batch`（保留原图清空标注）以及 `/api/training/datasets(/merge)` 多批次合成至 `algorithm/merged_datasets/`，`POST /api/training/start` 支持 `datasetSource` 精准指定合成数据集训练。
- **支持范围**：
  - 简单场景（单目标/多类子组）与复杂场景（多目标混装，每 5 张一轮）均导出标准 YOLO `.txt` + `classes.txt`。
  - 支持将不同原始批次合并为统一 OBB/HBB 合成数据集并在步骤 2 直接选中开训。
- **验收结果**：用户于 2026-12-12 明确确认验收通过。通过 `py_compile`、`node --check`、`tsc --noEmit`、Vite 生产构建、`npm test` 117 项全通过、7 图 2 轮脚本冒烟实测，以及 `1366×768` 与 `1024×620` 双视口浏览器端到端验证（含 `image_file2` + `image_file3` 真实合成为 267 图 / 359 框 / 2 类 OBB 合成集、一键「去训练」联动与清理）。
- **完成日期**：2026-12-12

### 工件库、工艺配方与单件仿真任务联动

- **核心功能**：工件和配方支持版本发布、历史查询及引用保护。按工件绑定分拣规则、视觉算子流及规划场景，核对验证计划后创建待执行仿真任务，可从任务快照回查工件、配方和溯源记录。
- **验收结果**：2026-12-14 用户确认通过。121 项自动化测试、148 项仿真检查及双视口浏览器验证通过。未验收真机或连续混装生产。
- **完成日期**：2026-12-14

### 生产业务第一阶段 · 工件身份与任务数据统一

- **核心功能**：以固定工件编码关联模型类别，统一任务状态来源，记录创建配置、轮次和重试。管理员可按已发布配方授权操作员创建和管理本人的单件仿真任务。
- **验收结果**：2026-12-14 用户确认通过。128 项自动化测试、149 项仿真检查、10 项权限检查及双视口复测通过。旧库副本已验证重复升级。未验收真机或连续分拣。
- **完成日期**：2026-12-14

### 工件库示意图裁剪

- **核心功能**：新建和编辑工件时可单独框选、重置和裁剪示意图，保持图片顺序与封面。
- **验收结果**：2026-12-16 用户确认通过。类型检查、构建、双视口裁剪与焦点恢复验证通过。

> 说明：`docs/design/README.md` 中标注为「软件闭环完成」的 A1–A5 / B1 / B3 / B4 / C1–C3 / G1–G5 / F3 等能力属于设计实施状态，尚未在此处以用户验收结论登记；硬件精度、节拍与安全指标仍待现场验收。12 节点流水线 P0.1 / P0.2 / P0.3 仿真执行与阶段 A/B/C/D/E 均已登记；阶段 F 为条件项、未实施，真机执行不在本次验收范围。
