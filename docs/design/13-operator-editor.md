# 13 · 算子流程图编辑器（Operator Flow Editor）架构与设计方案

> 版本：v0.3（完整实施版）｜ 日期：2026-12-07 ｜ 状态：一期（目录/编译/存储/API/单算子测试）+ 画布核心交互已实施（待用户验收）；join/replan 未实施
>
> 本文是可交互原型 `docs/design/operator_editor_prototype.html` 的工程化落地方案。
> 设计基线来自 [12 · 算法节点全量接入与分阶段实施方案](./12-algorithm-integration-roadmap.md)，
> 视觉规范来自 [08 · 全局设计系统](./08-design-system.md)，
> 制度约束来自 `DEVELOPMENT_GUIDE.md` 与 `AGENTS.md`。
> 本方案**不修改已验收能力**、**不开放真机自动执行**、**不引入通用 DAG 框架**（12 号红线），
> 编辑器是**设计时工具**，运行时仍由受约束的执行配方驱动。
> 结构：第一部分「总」；第二部分「分」（逐层深入，每层内部总述→分述）；第三部分「结论」。

---

# 第一部分 · 总（整体分析）

## 1.1 现状与问题

**现状**：抓取流程已由 12 节点 stageRegistry + pipelineEngine + taskEngine 三层支撑。参数经请求体（`model` / `method`）注入，数据在 stage 间用 ID 句柄（captureId / artifactId / observationId）传递；`algorithm_runs` 已带 `plan_json` / `parameters` / `execution_mode` 快照列，溯源抽屉（FIX-005/006）已按来源分组。

**痛点**（按重要性排序）：

| # | 痛点 | 现状证据 |
| --- | --- | --- |
| 1 | 参数调整没有产品化入口，改一次参数进一次数据库/代码 | `graspService` 的 params 由前端 body 直传，无 schema 约束 |
| 2 | 算法实现切换（SAM vs GrabCut、yolo26 vs XNet）散落在 `method` 字符串里，无"同角色多实现"抽象 | `executePlan` 的 `segmentMethod` 单参数 |
| 3 | 单个算子能否跑通只能靠整条 run，调参反馈链长 | 无单算子 test 端点（仅 `/legacy` 单节点旧接口） |
| 4 | RUN_PLANS 固定 7 个命名计划，无法自定义算子组合 | `stageRegistry.RUN_PLANS` 硬编码 |

**目标形态**（VizMaster 参考，原型已验证）：算子拖拽 + 算法选择 + 参数调整 + 单算子测试 + 流程版本化快照。

## 1.2 目标（一句话）

**把现有 stageRegistry + 参数通道升级为「设计时图 → 编译期配方 → 运行时配方执行」三层：流程编排、算法选择、参数调整全部可视化且随 Run 快照持久化可复现；运行期仍严格受 12 号基线的模式/安全/契约约束。**

## 1.3 总体架构（全景）

```
┌────────────────────────────────────────────────────────────┐
│                        前端（React 18 + Tailwind）          │
│  OperatorFlowView（新 Tab）                                 │
│  ├ OperatorPalette      算子库（左）：分类/搜索/拖入         │
│  ├ OperatorCanvas       React Flow 画布（中）：节点/连线/   │
│  │   │                  端口/拒连提示/缩放(30–200%)/小地图  │
│  │   └ OperatorNode     节点卡：类别色条+图标+算法 pill     │
│  │                      + ⚙测试/✓结果 + I/O 端口           │
│  ├ OperatorPropertyPanel 参数面板（右）：impl 单选+表单      │
│  ├ OperatorTestModal    单算子测试结果（SVG 可视化+指标格）  │
│  ├ OperatorFlowToolbar  保存/编译校验/发起运行/版本切换     │
│  └ FlowRunDialog        运行对话框：flow 选择/模式/输入     │
└──────────────────────────┬─────────────────────────────────┘
                           │ REST（/api/operator-catalog · /api/operator-flows ·
                           │            /api/algorithm-runs）+ 既有 WS
┌──────────────────────────┴─────────────────────────────────┐
│                      后端（Node/Express）                   │
│                                                            │
│  【新增·设计时】                                            │
│   operatorCatalog.js   算子目录（schema/impl/ports/modes） │
│   flowCompiler.js      图 → 配方（纯函数，环/类型/required/ │
│                       分支/replan 校验）                    │
│   db/operatorFlowModel.js  版本化 operator_flows 表         │
│   routes/operatorFlowRoutes.js  catalog/CRUD/compile/test  │
│                                                            │
│  【增量·运行时】                                            │
│   pipelineEngine.js    + recipe 支持（skipIf/joins/replan）│
│   runOrchestrator.js   + flowId 入口，配方固化进 plan_json  │
│   db/algorithmRunModel +2 列（flow_id/flow_version）       │
│                                                            │
│  【零改动】                                                 │
│   stageRegistry · 各 stage handler · Python 算法模块        │
│   safetyGate · executionMode · taskEngine · robotService   │
│   artifactService · algorithmSample · frameCache（仅被复用）│
└────────────────────────────────────────────────────────────┘
```

**三层核心抽象**（落实 12 号红线"不引入通用 DAG 框架"）：

| 层 | 产物 | 自由度 | 落点 |
| --- | --- | --- | --- |
| 设计时 | **OperatorGraph**（节点+连线+impl+参数） | 用户可自由拖拽 | `operator_flows.graph_json` |
| 编译期 | **Execution Recipe**（有序步骤+skipIf+joins+replan 预算） | 受校验约束 | `recipe_json` → run 时固化进 `algorithm_runs.plan_json` |
| 运行时 | **配方顺序执行**（现有 pipelineEngine 驱动） | 无图执行器 | pipelineEngine + runOrchestrator（inFlight 去重不变） |

**分层理由**：同时满足两个看似矛盾的需求——用户要"拖拽式自由编排"（设计时自由），12 号要求"运行期是受约束的顺序配方"（运行时受控）；编译期做闸门，非法图（环/无界分支/跨观测引用/`real` 模式）在保存前即被拒绝，运行期永远只见配方。

## 1.4 六大核心设计决策

1. **图是设计时数据，配方是运行时产物** —— 既获得 VizMaster 形态，又不破 12 号红线；配方序列化进既有 `plan_json` 列，溯源抽屉零改动。
2. **算子目录 = stageRegistry 能力扩展，不是新注册表** —— 目录引用既有 STAGES / capabilities / method 切换点，参数 schema 只是把 Python 默认值结构化；`stageRegistry` 零改动、只被引用，保证"目录与运行时"单一事实来源。
3. **端口类型直接采用 12 §3 数据契约命名**（Observation/Target/Mask/ObjectPose/GraspCandidate/…）—— 不造第二套命名，落实 12"不能依赖输出里碰巧存在的同名字段"的警告。
4. **内置 7 个 RUN_PLANS 映射为 system 算子流（只读）** —— 旧中文模式键在 API 层继续解析到对应 system flow 的 recipe，历史 run 与单节点 API 不破。
5. **单算子测试复用 handler + evidence 链路，`source='flow-test'` 隔离** —— 不是新执行器，是 12"单节点 API 兼容"能力的可视化封装；溯源分组沿用 FIX-005/006 离线规则。
6. **画布止于"已校验轨迹/PlanRef"，真机动作仍走 taskEngine 确认流** —— `real` 在 flow schema 层即拒绝；safetyGate / executionMode / taskEngine 零改动。

## 1.5 改动边界总览

| 位置 | 性质 | 说明 |
| --- | --- | --- |
| `backend/services/operatorCatalog.js` | 新增 | 算子目录 + 参数 schema + 内置 plans 映射 |
| `backend/services/flowCompiler.js` | 新增 | 图→配方编译与校验（纯函数，可单测） |
| `backend/db/operatorFlowModel.js` | 新增 | 版本化 flow 表 + 队列/事务（仿 algorithmRunModel） |
| `backend/routes/operatorFlowRoutes.js` | 新增 | §6 的 API 面 |
| `backend/services/pipelineEngine.js` | 小增量 | recipe 的 skipIf/joins/replan（一期仅 skipIf，约百行） |
| `backend/services/runOrchestrator.js` | 小增量 | flowId 入口 + 配方固化 |
| `backend/db/algorithmRunModel.js` | 小增量 | +`flow_id` / `flow_version` 两列（幂等迁移） |
| `components/OperatorFlow/*`、`hooks/useOperatorFlow.ts` | 新增 | §7 组件树与状态 |
| `components/AlgorithmParamModal.tsx` | 重构 | 抽 schema 表单渲染器复用 |
| `App.tsx` / `Sidebar.tsx` / `types.ts` | 小增量 | 新 Tab `flow` |
| stage handlers / Python 算法 / safetyGate / executionMode / taskEngine / stageRegistry | **零改动** | 参数经既有 stdin/请求体通道传入 |
| 历史 run / 历史 RUN_PLANS / 单节点 API | **零改写** | 12 号明文要求 |

---

# 第二部分 · 分（逐层深入）

> 每节结构：**本节总述**（职责/输入/输出/关键设计）→ 分小节展开。

## 2. 算子目录层（`operatorCatalog.js`）

**本节总述**：目录是"节点能力 + 算法实现 + 参数 schema + 端口类型 + 模式白名单"的唯一来源。纯数据模块，不导入任何业务服务（对齐 stageRegistry 原则），前端/后端共用——**保证"画布上看到的可选项"与"能跑的选项"永远一致**（12 号"单一事实来源"要求的目录层实现）。

### 2.1 数据来源映射

| 目录字段 | 现有出处 | 派生方式 |
| --- | --- | --- |
| 算子 ID / 标签 / I/O 句柄 | `stageRegistry.STAGES`（12 节点，已带 input/output） | 运行时 `import { STAGES }` 引用，不复制 |
| 可用性 / 支持模式 | `stageAvailability` + `GET /api/algorithm-runs/capabilities` | catalog 端点合并下发 |
| 算法实现列表 | 既有切换点：`MODEL_PATHS`（yolo26/XNet）、`segmentTarget` 的 `method`（SAM/GrabCut/深度差分）、`make_mask_from_depth` 等 | 显式列出每算子 impl 集合；新增 impl 只改目录 |
| 参数 schema | Python 模块真实默认值：`YOLODetector._predict_options`（conf 0.25/iou 0.45/max_det 300/imgsz 640）、`TargetSegmenter.segment_target`（sam_threshold 0.5/grabcut_iterations 5）、`grasp_pose.DEFAULTS`、`path_planning.plan`（samples 24/容差 2.0） | 逐字段对齐，**不凭记忆新增**；实施时以代码为准复核一遍 |

### 2.2 条目结构（完整示例：`grasp_plan`）

```jsonc
{
  "id": "grasp_plan",
  "label": "抓取点规划",
  "aliases": ["抓取点选择"],
  "category": "planning",                    // perception | planning | action
  "action": false,                            // true=真机动作类，不入画布（grasp/place）
  "availability": "depth-calibration",       // 与 stageRegistry 一致，原样透传
  "modes": ["validation", "sim"],            // 模式白名单；real 在 schema 层即拒绝
  "impls": [
    { "id": "cand", "name": "候选点生成",
      "src": "algorithm/vision/grasp_pose.py",
      "params": [
        { "key": "gripperMinWidthMm", "label": "夹爪最小宽度 mm", "type": "range", "min": 5,  "max": 50,  "step": 1,  "default": 10 },
        { "key": "gripperMaxWidthMm", "label": "夹爪最大宽度 mm", "type": "range", "min": 20, "max": 150, "step": 5,  "default": 80 },
        { "key": "edgeMarginMm",      "label": "边缘安全边距 mm", "type": "range", "min": 0,  "max": 30,  "step": 1,  "default": 5 },
        { "key": "approachDistanceMm","label": "接近距离 mm",     "type": "range", "min": 20, "max": 300, "step": 10, "default": 80 },
        { "key": "retreatDistanceMm", "label": "退避距离 mm",     "type": "range", "min": 50, "max": 500, "step": 10, "default": 100 },
        { "key": "graspZOffsetMm",    "label": "抓取 Z 偏移 mm",  "type": "num",   "min": -100, "max": 100, "step": 1, "default": 0 },
        { "key": "minScore",          "label": "最小评分",        "type": "range", "min": 0,  "max": 1,   "step": 0.05, "default": 0.3 },
        { "key": "maxCandidates",     "label": "候选数量",        "type": "num",   "min": 1,  "max": 10,  "step": 1, "default": 5 },
        { "key": "minAreaPx",         "label": "最小目标面积 px", "type": "num",   "min": 100, "max": 10000, "step": 100, "default": 800 },
        { "key": "topDown",           "label": "仅顶视抓取",      "type": "toggle", "default": true }
      ]
    }
  ],
  "ports": {
    "in":  [ { "handle": "depth",  "type": "DepthCapture",   "required": true },
             { "handle": "mask",   "type": "Mask",           "required": true },
             { "handle": "pose",   "type": "ObjectPose",     "required": false } ],
    "out": [ { "handle": "candidates", "type": "GraspCandidate[]", "produces": "maskArtifactId" } ]
  },
  "testSpec": {                                 // 单算子测试的样例输入装配规则（§8）
    "sampleFrom": "algorithmSample",            // 固定样例 | 实时采帧缓存
    "requires": ["captureId"]                   // 测试时自动挂载最近一次 capture 的 depth/mask
  }
}
```

### 2.3 参数类型与动态枚举

- 参数类型仅四类：`range | num | select | toggle`（覆盖全部现有切换点，不引入复杂 schema 语言）。
- `select` 候选值**不写死**：字段带 `source: "models" | "calibrations" | "scenes"` 声明，由 `GET /api/operator-catalog/options` 动态填充（模型来自 `weightPaths`/modelModel，标定来自 visionModel，场景来自 planningService），目录里永远不出现"会过期的枚举"。
- 校验双闸：前端表单按 min/max/step 预检；服务端在 compile 与 run 两处再校验一次（不信任客户端，12 号原则）。
- 一期开放策略：detect / segment / grasp_plan / ik / path_plan 五个算子的全部参数 + select 类算子的 `model` 枚举；其余算子先全默认值锁定（目录标 `paramsLocked: true`，面板只读展示），二期再放开——防参数暴露面失控。

### 2.4 端口类型（对齐 12 §3 数据契约，不另造命名）

| 目录类型 | 12 契约 | 携带关键字段 | 备注 |
| --- | --- | --- | --- |
| `RGBFrame` / `DepthCapture` | Observation | observationId, captureId, 内参, 标定版本 | 必须绑定同一观测；**禁止跨 run 引用掩膜** |
| `Detections` / `Target` | Target | targetId, 类别, 置信度, ROI | 选中目标带来源（auto/manual） |
| `Mask` | Mask | maskArtifactId, IoU, 面积 | artifact 引用，前端不存裸像素 |
| `PointCloud` | 派生（depthproc 产物） | 点数, 抽稀参数 | sim_depth / transform 产出 |
| `ObjectPose` | ObjectPose | 坐标系, 位置, 旋转, 不确定性 | 与 TCP pose 严格区分（12 明文） |
| `GraspCandidate[]` | GraspCandidate | 夹爪宽度, 接近/撤退位, 评分 | 供 ik 消费 |
| `JointSolution` / `Trajectory` | 同名 | 关节向量, 残差 / 时间轴, 场景版本, 有效期 | 轨迹带版本 |

**连线校验规则（设计时预检 + 编译期终判，共用同一张规则表）**：

1. 类型不匹配拒连（端口 `type` 相等或标注的派生关系，如 `RGBFrame→Detections` 由算子声明允许）；
2. `required` 入边无连线 → 编译报告该节点 `blocked`（对应 12 的 `blocked` 状态语义，**不静默跳过**）；
3. `optional` 无连线 → 步骤编译为 `skipIf: {reason: 'optional-input-missing'}`，运行记 `skipped` 并留因；
4. 扇出允许（一个输出多接），但汇聚必须**显式 join**：节点等待全部 `required` 入边就绪才执行（VizMaster 式）；
5. replan 边全图至多 1 条（12 号"配方限定次数的受控重规划"）；
6. 观测归属校验：`Mask`/`Target` 只能引用与 `DepthCapture` 同一 captureId 的产物（12 的 RGB-D 计划约束）。

## 3. 数据存储层

**本节总述**：新增一张版本化 `operator_flows` 表（图 + 配方 + 校验报告），`algorithm_runs` 只加两列引用；历史 run 零改写；每次保存即新版本，旧版本只读保留。

### 3.1 `operator_flows` 表（`db/operatorFlowModel.js`，仿 algorithmRunModel 的队列/事务模式）

```sql
CREATE TABLE IF NOT EXISTS operator_flows (
  id            TEXT PRIMARY KEY,          -- uuid
  owner         TEXT NOT NULL,             -- 'system' = 内置只读计划
  name          TEXT NOT NULL,
  version       INTEGER NOT NULL,          -- 每次保存 +1，旧版本只读保留
  graph_json    TEXT NOT NULL,            -- 完整设计时图（§2.5）
  recipe_json   TEXT,                     -- 最近一次编译产物（缓存）
  validation_report TEXT,                -- 编译报告（§4.2 形状）
  recipe_valid  INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'active',   -- active | archived
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  UNIQUE(owner, name, version)
);
CREATE INDEX IF NOT EXISTS idx_flow_owner_time ON operator_flows(owner, updated_at DESC, version DESC);
```

规则：
- **不可变版本**：任何修改 = 新 version；run 记录 `flow_id + flow_version`，永远能回读当时的图与参数（你要的"历史可复现"落点）；
- `recipe_valid=0` 的 flow **禁止发起 run**（保存/编译前锁死入口，前端置灰运行按钮）；
- `owner='system'` 的内置 flow 对 DELETE/保存 403，仅 `owner` 本人可改自建 flow（仿 algorithmRunModel 的 `owned()` 校验模式）；
- 列表查询只取每 `(owner,name)` 的最大 version，历史版本经 `?includeArchivedVersions=1` 显式取。

### 3.2 Run 侧增量（三列，幂等迁移）

```sql
ALTER TABLE algorithm_runs ADD COLUMN flow_id TEXT;
ALTER TABLE algorithm_runs ADD COLUMN flow_version INTEGER;
ALTER TABLE algorithm_runs ADD COLUMN recipe_json TEXT;
```

> **实施偏差记录（2026-12-07）**：`plan_json` 保持既有"stage ID 数组"形状（`beginStep`/`skipStage`/`transition` 均按数组解析，改形状会破坏既有验收），配方完整快照改存新增的 `recipe_json` 列；`pipelineEngine` 从 `detail.recipe` 读取 skipIf。

- 旧 run（flow_id 为 NULL）与 RUN_PLANS 命名计划继续走原路径；
- 新 run：`plan_json` 存 recipe 的 stage 序列（兼容形状），`recipe_json` 存完整配方，`parameters` 存每算子的 impl+参数快照，`execution_mode` 沿用三态；
- `algorithm_run_steps.stage` 沿用 12 稳定 ID——**溯源抽屉、FIX-005/006 分组规则零改动**；
- 单算子测试 run 以 `source='flow-test'` 隔离，`list()` 查询显式排除，不进溯源列表；
- 溯源增强（纯查询侧）：`GET /api/algorithm-runs/:id` 详情回显 `flowId/flowVersion/recipe`，前端在溯源卡片加"查看当时流程图"入口（随二期画布视图提供只读回读）。

### 3.3 内置计划 → 算子流映射

12 的 7 个 RUN_PLANS 建为 `owner='system'` 的 flow（一版一映射，参数全默认）：

| 12 号命名计划 | 内置 flow | 步骤序列（编译产物） |
| --- | --- | --- |
| 目标检测 / 目标选择 / 目标分割 | visual-3step | detect →(skipIf select)→ segment |
| 全流程自动 | visual-3step | 同上（旧模式键解析到此） |
| 抓取规划 | rgbd-grasp-plan | [detect→select→segment 可选段] → grasp_plan |
| 单视角计划验证 | single-view | pose(可选) → grasp_plan → ik → path_plan |
| 多视角计划验证 | multi-view | grasp_plan → view_align → [重观测] → view_match → pose_refine → ik → path_plan（含唯一 replan 边） |
| 仿真抓放闭环 | —（不入画布） | 仍由 taskEngine 直接消费 PlanRef，flow 只生产到 path_plan |

旧中文模式键在 `algorithm-runs` 路由解析层映射到 system flow 的 recipe；`RUN_PLANS` 常量保留到全量迁移验收后随 12 号阶段收口再议，**期间双轨共存、旧键优先命中旧路径**（保护历史 run 回读）。

### 3.4 graph_json 完整 schema（设计时数据契约）

```jsonc
{
  "contract": "operator-graph/v0",
  "flow": { "id": "fl_…", "name": "混装料抓取 A", "version": 3 },
  "modes": ["validation", "sim"],                 // 运行许可模式白名单
  "nodes": [
    { "nodeId": "n1", "op": "detect", "impl": "yolo",
      "params": { "conf": 0.3, "model": "yolo26" },
      "pos": { "x": 440, "y": 220 } },            // 画布坐标，仅设计时
    { "nodeId": "n5", "op": "grasp_plan", "impl": "cand", "params": {} }
  ],
  "edges": [
    { "edgeId": "e1", "from": { "nodeId": "n1", "handle": "image-out" },
      "to":   { "nodeId": "n2", "handle": "image-in" },
      "type": "flow" }                              // flow | replan（replan 全图≤1）
  ],
  "view": { "zoom": 0.8, "pan": [0, 0] }           // 画布视角，可选存
}
```

校验：`op` 必须存在于目录；`impl` 必须属于该 op；`params` 只允许目录声明的 key（未知 key 拒绝，防"同名字段碰巧匹配"）；`edge.type` 仅 `flow | replan`；端口类型匹配按 §2.4 规则表。

## 4. 编译层（`flowCompiler.js`，纯函数）

**本节总述**：输入 OperatorGraph，输出 `{ recipe, report }`。设计时图与运行时配方之间的**唯一转换点**；纯函数、无副作用、全量单测（环/类型/required/分支上限各一组夹具）。

### 4.1 编译步骤

1. **结构检查**：节点/边引用完整性；环检测（replan 边剔除后必须无环）；replan 边 ≤1。
2. **端口与类型**：§2.4 规则表逐项过；required 无连线 → 节点进 `blocked` 名单；optional 无连线 → 该步骤生成 `skipIf`。
3. **观测归属**：所有 `Mask`/`Target` 入边必须可追溯到本图内的同一 capture 输出（或 run 启动时锁定的 captureId 占位符），跨 run 引用直接报错。
4. **拓扑排序**：产出有序步骤序列；显式 join 节点生成 `joins: [上游 stepIds]`（等待全部 required 入边就绪）。
5. **replan 编译**：唯一 replan 边编译成 `replan: { from, to, budget, trigger: 'view-mismatch' }`，循环体 = 两节点间固定子序列，超出 budget → run `failed`（记 replan-exhausted，不静默成功）。
6. **参数终检**：按目录 schema 校验 min/max/枚举；select 的 source 枚举在编译时拉一次服务端清单固化进 recipe（快照语义，运行中枚举变化不影响本次 run）。

### 4.2 产物与报告形状

```jsonc
// recipe（写入 operator_flows.recipe_json；run 时再固化进 plan_json）
{ "recipeContract": "execution-recipe/v0",
  "steps": [
    { "stepId": "s1", "stage": "detect",     "impl": "yolo",  "params": {"conf":0.3}, "skipIf": null, "joins": [] },
    { "stepId": "s2", "stage": "segment",    "impl": "sam",   "params": {}, "skipIf": {"reason":"optional-input-missing"}, "joins": ["s1"] },
    { "stepId": "s4", "stage": "grasp_plan", "impl": "cand",  "params": {}, "joins": ["s1","s3"], "replan": null }
  ],
  "replan": { "from": "s_match", "to": "s_replan_start", "budget": 1, "trigger": "view-mismatch" } }

// report（写入 validation_report；前端画布按 stepId/edgeId 做内联报错）
{ "valid": false,
  "errors": [ { "code": "REQUIRED_INPUT_MISSING", "node": "n5", "handle": "depth",
                "message": "「抓取点规划」缺少必需输入 depth，未连线" } ],
  "warnings": [ { "code": "OPTIONAL_SKIPPED", "node": "n4", "handle": "pose" } ] }
```

错误码固定集合（编译期，与运行期 stage 状态解耦）：`UNKNOWN_OP / UNKNOWN_IMPL / PORT_TYPE_MISMATCH / REQUIRED_INPUT_MISSING / CYCLE_DETECTED / REPLAN_OVERFLOW / MODE_NOT_ALLOWED / OBSERVATION_CROSS_RUN / PARAM_OUT_OF_RANGE`。

### 4.3 前端联动

保存 flow 即本地（目录规则表）预编译一次，画布直接渲染 `report.errors`（红边+悬浮原因，与原型"连线被拒绝/阻塞"交互一致）；服务端 `POST /:id/compile` 为终判，二者规则表同源（目录模块共享）。

## 5. 执行层

**本节总述**：`pipelineEngine.executePlan` 增加对 recipe 的 `skipIf / joins / replan` 支持；`runOrchestrator` 增加 flowId 入口。stage handler 与 Python 侧**零改动**——handler 本就是"按请求体参数执行"（model/method 已如此），配方只是把参数装进既有请求体。

### 5.1 改动点定位

| 模块 | 改动 | 量级 |
| --- | --- | --- |
| `pipelineEngine.executePlan` | 入参接受 recipe：循环内加 skipIf 判定（命中→`transition(skipped, 记因)`）、joins 就绪判定（未就绪→保持 pending 等下一轮）、replan while（budget 计数，超限→`failed(replan-exhausted)`） | ~百行 |
| `runOrchestrator.startRunOnce` | 入参 `flowId?`：有则取 flow 最新有效版本，recipe 固化进 `plan_json`（`source='flow'`）；无则走既有 RUN_PLANS 路径；`inFlight` 去重不变 | 小 |
| 各 stage handler | 不改 | 0 |
| `safetyGate` / `executionMode` | 不改。real 全关；flow 只能声明 validation/sim；`assertSafetyGate` 在 run 前照旧 | 0 |

### 5.2 运行状态机（沿用 STAGE_STATUSES，不新增状态值）

```
run:  pending ─▶ running ─▶ (awaiting_selection* ) ─▶ succeeded / failed / cancelled
step: pending ─▶ running ─▶ succeeded | skipped(记因) | failed | blocked(前置无效) | cancelled
                    │
                    └─ replan 触发：view_match 失败且 budget>0 → 回到 replan.from（≤1 次）
```

- `*awaiting_selection` 即 12 号"human-in-the-loop"节点：`select` 的 `manual` impl 触发既有等待态，画布上该节点显示"等待人工选择"徽标，操作走既有 `/state` 接口；
- `skipped` 必须带 reason（12 号要求"配方允许且记录原因的跳过"）；
- `unknown`（动作结果不确定）仍只属于 taskEngine 侧，配方层不涉及（真机不入画布）。

### 5.3 时序（一次 flow run）

```
前端                路由/编排              数据库               画布(WS)
 │ POST /algorithm-runs{flowId} │                     │
 ├─────────────────────────────► startRunOnce        │
 │                              │ 取 flow(最新有效版本)│
 │                              │ recipe 固化 plan_json│
 │                              ├───────────────────► 写 run(flow_id/flow_version)
 │                              │ executePlan(按 recipe 顺序)
 │                              │ 每步 handler 执行 ──► step 状态/耗时落 algorithm_run_steps
 │                              ├────── step 事件 ────► WS → 节点状态徽标(运行中/完成/阻塞/跳过)
 │ GET /:id (轮询/WS) ◄──────── 终态 + evidence 引用
 │ TestModal/结果卡片渲染 evidence（既有 /:id/steps/:sid/image 端点）
```

## 6. API 层（`routes/operatorFlowRoutes.js`，挂 `/api/operator-flows`；发起运行复用既有 `/api/algorithm-runs`）

**本节总述**：一个 router 承载目录、flow CRUD、编译、单算子测试五类端点；owner 校验、幂等、错误码风格与 `algorithmRunRoutes` 一致（`handle()` + 结构化 error body）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/operator-catalog` | 目录 + capabilities 合并；`?expand=options` 附动态枚举 |
| POST | `/api/operator-flows` | 保存（body: name, graph, modes）→ 新版本；服务端自动 compile |
| GET | `/api/operator-flows` | 列表（每 name 取最新 version；owner 隔离） |
| GET | `/api/operator-flows/:id` | 详情（含 recipe_valid 与 validation_report） |
| POST | `/api/operator-flows/:id/compile` | 手动重编译（改图后不保存时的即时校验） |
| DELETE | `/api/operator-flows/:id` | 归档（owner 校验；system 403） |
| POST | `/api/operator-flows/:id/test/:op` | 单算子测试（§8） |
| POST | `/api/algorithm-runs` | 既有端点，body 增 `flowId`（可选） |

报文示例（保存 + 单算子测试）：

```jsonc
// POST /operator-flows
{ "name": "混装料抓取 A", "modes": ["validation"],
  "graph": { "contract": "operator-graph/v0", "nodes": [...], "edges": [...] } }
// 201 →
{ "id": "fl_…", "version": 4, "recipeValid": false,
  "report": { "errors": [{ "code": "REQUIRED_INPUT_MISSING", "node": "n5", "handle": "depth" }] } }

// POST /operator-flows/:id/test/grasp_plan   { "impl": "cand", "params": {...}, "captureRef": "auto" }
// 200 →
{ "runId": "ar_…", "source": "flow-test", "status": "succeeded",
  "evidence": { "stepId": 7, "mime": "image/png" },
  "metrics": { "candidates": 5, "rejected": 2, "bestScore": 0.81 },
  "durationMs": 412 }
```

## 7. 前端层

**本节总述**：新 Tab `OperatorFlowView`。React Flow v11 只出**画布壳**（缩放/平移/小地图/fitView）；节点内部卡片、右栏面板、按钮全部走 IPRIS 组件类（`.ds-*`）与 08 token——**不引入第三套视觉体系**。

### 7.1 组件树与职责

```
OperatorFlowView
├ OperatorFlowToolbar      保存 / 校验报告徽标 / 发起运行 / 版本下拉(只读历史) / 缩放控件 / ?
├ OperatorPalette          左：分类分组 + 搜索 + 拖入（HTML5 DnD → addNode）
├ OperatorCanvas           中：React Flow
│   ├ OperatorNode         卡：类别色条+图标、算法 pill（点击切 impl 并同步右栏）、
│   │                      ⚙测试 / ✓结果 按钮、I/O 端口（端口色：输入=感知蓝、输出=规划琥珀）
│   ├ 连线                 箭头 marker；isValidConnection 走目录规则表预检；
│   │                      拒连时浮层提示原因（与编译错误码同源文案）
│   └ MiniMap/ZoomControl 30–200%，Ctrl+滚轮锚点缩放，「适应」= fitView（原型交互平移过来）
├ OperatorPropertyPanel    右：impl 单选 + schema 表单（渲染器抽自 AlgorithmParamModal）
│                          + 「恢复默认值」+ 参数 diff 标记（与上次保存差异）
├ OperatorTestModal        测试结果：SVG 可视化（检测画框/掩码/候选点/关节柱状/轨迹，
│                          原型渲染器组件化）+ 指标格 + evidence 链接（生产接真实 step image）
└ FlowRunDialog            发起运行：选 flow/版本、执行模式（validation/sim，radio，
                           real 不出现）、输入（实时采帧 / 样例 / 上传，走 algorithmImageInputs）
```

**实施偏差记录（2026-12-07）**：画布未引入 React Flow，改为手写画布组件 `components/OperatorFlow/FlowCanvas.tsx`（零新依赖）：节点拖动、端口拖线（类型预检）、点击连线删除、Ctrl+滚轮锚点缩放（原生非 passive 监听）、缩放控件与适应窗口均已实现；节点「测试」与编译报告接真实后端。React Flow 版本留作后续可选增强（小地图、框选、撤销/重做）。

### 7.2 状态架构（`hooks/useOperatorFlow.ts`）

- **单一 store**：`{ catalog, flow: {graph, report, version}, run: {status, steps}, test: {results} }`，模块内用 reducer 形态组织，不引第三套状态库；
- **画布与目录共享规则表**：`isValidConnection` 与 palette 禁用态（如 action 类算子不可拖）都读 catalog，单一事实来源；
- **WS 订阅**：flow run 的步骤事件走既有 algorithm-runs WS 通道（不新建通道），按 `runId` 过滤；
- **撤销/重做**：二期做命令栈（add/remove/move/param 四类命令），一期表单式不需要；
- **草稿防丢**：画布修改未保存时关 Tab 弹确认；`beforeunload` 兜底。

### 7.3 视觉规范（严格对齐 08-design-system，与原型冲突处以 08 为准）

- 只用语义 token：primary `#4338CA`；感知层=accent 蓝 `#0EA5E9`、规划层=warning 琥珀 `#F59E0B`，不新增相近色；
- 圆角只 4 档：节点卡 24px（`rounded-2xl`）、面板 32/40px 档、控件 16px（`rounded-xl`）；
- 按钮/徽章走 `.ds-btn` `.ds-badge`；顶栏玻璃拟态沿用 App.tsx 既有样式；
- 字号下限遵守 08（标签 ≥10px、正文 ≥12px）；
- 运行状态徽标语义色：运行中=accent、完成=success、阻塞=danger、跳过=warning（与 STAGE_STATUSES 一一对应，不发明新语义）。

## 8. 单算子测试链路（对应原型「⚙ 测试」）

**本节总述**：不是新执行器——把 12 号"单节点 API 兼容"能力封装成"图内单节点验证"。evidence 走既有 `algorithm_run_evidence` 表，测试 run 用 `source='flow-test'` 与正式 run 隔离（FIX-005/006 溯源分组归离线侧）。

```
[节点 ⚙测试]
  → 前端按 catalog.testSpec 装配请求（impl + 当前参数 + 样例/最近 capture 引用）
  → POST /operator-flows/:id/test/:op
  → 服务端：建 mini-run（source='flow-test'，不落历史列表）
      ├ 组装 handler 请求（与正式 stage 同一 tracedStep 入口 → 行为完全一致）
      ├ evidence 落 algorithm_run_evidence（mime+bytes，既有链路）
      └ 回传 metrics（各算子按目录声明的 metrics 字段提取）
  → 前端 TestModal：image 走既有 /:id/steps/:sid/image 端点，SVG 渲染器叠加标注
```

要点：
- 测试**可复现**：样例输入来自 `algorithmSample` 固定集（可带 sampleId 参数）；
- 测试 run 不进 run 历史列表、不占 taskEngine、不触发 safetyGate（纯计算层，12 号"仅计算"语义）；
- 测试失败回传结构化错误码，TestModal 展示原因（如"掩码内无足够大目标（最小面积 800px）"）。

## 9. 安全边界（编辑器与既有安全体系的关系）

**本节总述**：画布只生产"规划结果"（轨迹/PlanRef/候选），**不产生任何可执行动作**；真机边界一寸不动。

| 边界 | 落地方式 | 改动 |
| --- | --- | --- |
| real 模式全关 | flow `modes` 白名单 schema 层拒绝 `real`；`executionMode.normalizeExecutionMode` 照旧 | 0 |
| 真机执行 | taskEngine + safetyGate + robotService + motionVerification 原链路；flow 产物（trajectory/PlanRef）作为 taskEngine 的"已校验计划"输入，发送前三端核对（适配器/标定/场景版本/起点/有效期）照旧 | 0 |
| 观测归属 | compile 期 §2.4-6 + 运行期 observationValidation 归属校验（既有）双保 | 0 |
| 参数越权 | 参数范围服务端终判（compile 与 run 两处），前端只是体验 | 小 |
| 溯源 | run 带 flow_id/flow_version 快照；flow-test 独立 source；系统日志（system_logs）记录保存/运行/测试事件（operator+对象），审计不新增字段，沿用既有日志通道 | 小 |

## 10. 分期实施与验收

**本节总述**：三期；每期独立可交付，验收标准可机器/人工核对；依赖关系：一期的参数 schema 与测试链路是二三期直接复用件。

### 一期（约 1–2 周）：目录 + 参数 + 单算子测试 + 线性 flow（表单式，不上画布）

| 交付物 | 内容 |
| --- | --- |
| 后端 | operatorCatalog.js（5 算子全参数 + 7 算子锁定态）；operatorFlowModel + 迁移；flowCompiler（一期：线性 + skipIf，无 join/replan）；operatorFlowRoutes（catalog/CRUD/compile/test）；pipelineEngine skipIf 支持；runOrchestrator flowId 入口；algorithm_runs +2 列 |
| 前端 | OperatorFlowView 表单式编排（stage 卡片列表：impl 下拉 + 参数表单 + 恢复默认）；OperatorTestModal；FlowRunDialog；溯源卡片"查看当时流程图"只读视图 |
| 测试 | 目录 schema 单测；compiler 夹具（环/类型/required/观测归属）；API 集成测试（保存→compile→run→evidence） |
| **验收** | ① 内置 7 计划等价迁移为 system flows，旧模式键双轨回归通过；② 同一 flow 两次 run 结果一致（参数快照 diff 为空）；③ 单算子测试 5 个算子出真实 evidence；④ flow-test 在溯源抽屉归离线分组、不进历史列表；⑤ real 模式在任何 flow 字段中出现 → 400 |

### 二期（约 2–3 周）：画布拖拽 + 连线校验 + 缩放

| 交付物 | 内容 |
| --- | --- |
| 前端 | React Flow 画布（节点/端口/拒连提示/撤销重做/小地图）；缩放 30–200%（Ctrl 滚轮+控件+fitView）；画布与目录规则表同源预检；OperatorNode 卡片按 08 规范 |
| 后端 | compiler 扩展 join（汇聚就绪）；validation_report 支持按 edgeId/stepId 定位 |
| **验收** | ① 画布编排→保存→发起 run 全链路；② 断线/环/类型错/观测跨 run 引用 四类非法图在保存前 100% 可见（红边+悬浮原因）；③ 30%–200% 缩放下拖拽/连线无错位；④ 撤销/重做覆盖增删移/参数四类操作；⑤ 原型交互项逐条对照（拖入、pill 切 impl、测试结果弹窗） |

### 三期（视二期验收）：多视角与受控重规划

| 交付物 | 内容 |
| --- | --- |
| 画布 | view_align / view_match / pose_refine 编排；replan 边可视化（特殊样式+预算标注） |
| 后端 | compiler 的 replan 编译（budget、trigger）；pipelineEngine 的 replan while |
| 增强 | flow 版本 diff（节点/参数/连线高亮对比）；参数开放面扩大（locked 算子解锁） |
| **验收** | ① multi-view flow 与 12 号"多视角计划验证"行为等价（含匹配失败→阻断路径）；② replan 超预算 run 以 `failed(replan-exhausted)` 终态、日志留痕；③ 微调后旧逆解/轨迹失效自动重算（12 号"若在最终规划后做了微调，旧逆解和轨迹失效"） |

### 明确不做（每期重申）

通用 DAG 执行器（12 红线）；action 类算子入画布（真机仍 taskEngine）；画布内训练；实时流式执行（重观测只走 replan 循环）；跨设备/多机流程编排。

## 11. 风险与对策

| # | 风险 | 对策 | 责任层 |
| --- | --- | --- | --- |
| R1 | 参数暴露面失控，非算法用户调出失效组合 | 一期 5 算子开放、其余锁定；范围校验双闸；一键恢复默认；select 走服务端枚举 | catalog + 面板 |
| R2 | 自由拖拽产生非法图 | 三重防线：前端 isValidConnection 预检 → compile 终判 → recipe_valid=0 锁运行入口；错误码固定 9 类可穷举 | compiler |
| R3 | flow 与旧 RUN_PLANS 双轨混乱 | system flows 单一来源；旧模式键解析层映射；历史 run 零改写（12 明文）；全量迁移验收前双轨 | API 路由层 |
| R4 | 测试 run 污染溯源 | `source='flow-test'` 隔离 + 离线分组；回归 FIX-005/006 | 测试链路 |
| R5 | 安全边界被绕过 | 模式白名单 schema 拒绝 real；safetyGate/taskEngine 零改动；画布止于 PlanRef | 安全层 |
| R6 | React Flow 与 IPRIS 组件体系冲突 | R 只出画布壳；节点内部/面板/按钮全部 `.ds-*` + token；设计评审对照 08 的 4 档圆角 | 前端 |
| R7 | 参数 schema 与 Python 默认值漂移（代码改了目录没跟上） | catalog 参数表在 CI 中跑"目录 vs 模块默认值"一致性单测（读取 Python DEFAULTS/_predict_options 的 JSON 化契约文件比对，契约文件由模块侧生成） | 测试 |
| R8 | 多人编辑同一 flow 冲突 | 版本制天然支持"最后写赢+版本可见"；一期不做协同编辑，冲突提示（"该 flow 已有新版本"） | flow 模型 |

## 12. 与 12 号基线的逐条对照

| 12 号约束 | 本方案落点 |
| --- | --- |
| "不引入通用 DAG 框架，分支用有序 Run Plan+少量条件判断+受控重规划" | §1.3 三层结构；§4 编译上限（replan≤1、join 显式）；运行时无图执行器 |
| "计划、任务及 API 只接受后端确认的执行模式" | §2.2 modes 白名单 + §5 的 executionMode 零改动 |
| "不能把别的运行的掩膜当作同一 RGB-D 观测" | §2.4 规则 6 + §4 步骤 3（OBSERVATION_CROSS_RUN） |
| "质量不足不等于异常，按节点证据记录原因" | §4 的 skipped/blocked 必带 reason；metrics 进 report |
| "若配方依赖完整姿态或二次观测，缺失即阻断" | §4 步骤 5 replan budget；超预算 failed(replan-exhausted)，三期验收项 |
| "历史计划、中文模式键与阶段 ID 不改写；新协议增量字段+版本号" | §3.2 仅加两列；§3.3 双轨映射；graph/recipe 各带 contract 版本 |
| "部署前后两版客户端均有回归" | 一期验收项①（旧模式键回归）+ API 增量字段兼容（flowId 可缺省） |

---

# 第三部分 · 结论

**架构一句话**：把 VizMaster 式"拖拽+选择+调参"的产品形态，装进 12 号基线"受约束配方"的运行模型——**设计时图 / 编译期配方 / 运行时顺序驱动**三层解耦；画布自由但运行期受控；Python、safetyGate、taskEngine 零改动；溯源靠 flow 版本 + run 快照（`flow_id/flow_version` + `plan_json` 配方固化）实现"任何一次运行可回读当时的完整流程图与参数"。

**实施顺序**：一期（表单式，1–2 周）先把参数 schema、版本化 flow、单算子测试跑通——这三件是二三期直接复用的地基；二期（画布，2–3 周）把一期表单"图形化"；三期（多视角+replan）补齐 12 号多视角计划的完整表达。

**评审重点清单**（建议评审逐条拍板）：
1. §1.3 三层模型是否守住 12 号红线（尤其"无通用 DAG 执行器"的表述）；
2. §2.2 参数开放范围：grasp_plan 10 参数一期全开 vs 先收敛 5 项（建议先收敛）；
3. §3.1 `recipe_valid` 锁入口的交互：建议内置 system flow 永远 recipe_valid=1，仅用户自建 flow 走编译校验；
4. §10 一期"表单式"是否满足产品侧"必须拖拽"的期待——若强需求，画布前置到一期、参数覆盖范围收窄（取舍点，二选一）；
5. §9 审计是否沿用 system_logs（本方案是）、是否需要独立 flow 审计表（建议一期不做）；
6. §7.2 撤销/重做放二期的取舍是否接受。

**制度衔接**：本方案属开发指南第七章"尚未全部实施的分阶段方案"，长期保留；每期验收后更新本文状态行并归档验收结论，一期完成后同步 `system_function.md`（按功能登记，不按过程登记）。

---

*关联文件：`operator_editor_prototype.html`（交互原型，留档作验收对照）；`12-algorithm-integration-roadmap.md`（运行时基线）；`08-design-system.md`（视觉基线）。*
