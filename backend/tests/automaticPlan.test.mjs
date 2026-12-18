import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { startAutomaticPlan } from '../services/automaticPlan.js';
import { registerStageHandler } from '../services/stageRegistry.js';
import { bindPlanRef } from '../services/planRefService.js';

process.env.IPRIS_ALGORITHM_RUNS_DB=':memory:';
const {algorithmRuns,tracedStep,initAlgorithmRuns}=await import('../routes/algorithmRunRoutes.js');
await initAlgorithmRuns();
const file=fileURLToPath(import.meta.url);
const piece={kind:'workpieces',status:'published',id:1,name:'测试件',code:'A'};
const rule={partId:1,destination:'B',gripperMaxWidthMm:90,minScore:0.3};
const recipe={kind:'recipes',status:'published',id:2,spec:{mode:'单视角计划验证',scene:'empty_workspace',rules:[rule]}};
const detection={id:3,name:'model',classes:['nut'],mappings:[{classId:0,label:'nut',workpieceId:'A'}]};
const obs={captureId:'frame',calibrationId:5};
const target={class:0,label:'nut',type:'box',coords:[1,2,31,32],confidence:0.85};
const deps={algorithmRuns,tracedStep,
  catalog:{list:async()=>[piece,recipe],configuration:async()=>({models:{detection}}),resolveRule:async()=>({rule})},
  getFrame:id=>({id,path:file,depthPath:file,calibrationId:5,cameraKey:id,targetId:'test',expiresAt:new Date(Date.now()+60000).toISOString()}),
  getCalibration:()=>({id:5}),getModel:()=>({...detection,type:'detection',file_path:file}),
  getArtifact:id=>({type:'mask',checksum:'sha',captureId:id.slice(4)})};
const trajectory={hash:'hash',sceneId:'empty_workspace',sceneVersion:'1',sceneHash:'scene',
  robotModelId:'model',robotModelVersion:'1',robotModelHash:'modelhash',targetVersion:'v'};
const planning={trajectoryHash:async()=>'hash',consumeTrajectory:async()=>({usable:true})};
const run=(input={captureId:'frame'},custom={})=>startAutomaticPlan({...deps,...custom},{id:7,role:'engineer',username:'test'},2,input);

function handlers(change={}) {
  const stages={
    detect:b=>({model:'model',results:[{...target,class:1,confidence:1},target]}),
    select:b=>({selected_target:b.detections[0]}),
    segment:b=>({maskArtifactId:'mask'+b.capture_id,mask_area:45}),
    pose:()=>({}),grasp_plan:b=>({observation:obs,maskArtifactId:b.maskArtifactId,candidates:[{}]}),
    view_align:()=>({}),view_match:()=>({}),pose_refine:()=>({}),ik:()=>({}),
    path_plan:()=>({trajectory,trajectoryConsumable:true,replay:true,independentTarget:{version:'v'}}),...change
  };
  for (const [stage,output] of Object.entries(stages))
    registerStageHandler(stage,async(req,res,send)=>send(200,{success:true,capture_id:req.body.capture_id,...output(req.body)}));
}

test('自动验证只接受观测，拒绝缺失标定、过期帧和人工流',async()=>{
  await assert.rejects(run({captureId:'frame',partId:1}),/只接受/);
  await assert.rejects(run(undefined,{getCalibration:()=>null}),/标定/);
  await assert.rejects(run(undefined,{getFrame:()=>null}),/过期/);
  const catalog={...deps.catalog,list:async()=>[piece,{...recipe,spec:{...recipe.spec,visualFlow:{id:'a',version:1}}}],
    getFlow:async()=>({published:true,recipeValid:true,version:1,recipe:{steps:[{stage:'detect'},{stage:'select',impl:'manual'}]}})};
  await assert.rejects(run(undefined,{catalog}),/自动检测/);
});

test('锁定规则、观测、夹爪与计划，复验拒绝被替换的掩膜',async()=>{
  handlers();
  const result=await (await run()).task;
  assert.equal(result.status,'succeeded',result.reason);
  assert.equal(result.parameters.production.destination,'B');
  assert.equal(result.parameters.steps['抓取规划'].gripperMaxWidthMm,90);
  assert.equal(result.execution_mode,'validation');
  const planRef={runId:result.id,trajectoryHash:'hash',targetVersion:'v',scene:{id:'empty_workspace',version:'1',hash:'scene'},
    robotModel:{id:'model',version:'1',hash:'modelhash'}};
  const bind=()=>bindPlanRef({algorithmRuns:{detail:async()=>result},planning,planRef});
  assert.equal((await bind()).productionEvidence.automatic.mask.id,'maskframe');
  result.parameters.production.automatic.mask.id='other';
  await assert.rejects(bind(),/同帧/);
});

for(const [name,change,reason] of [
  ['无目标',{detect:()=>({model:'model',results:[]})},/没有检测/],
  ['类别冲突',{detect:()=>({model:'model',results:[{...target,class:1}]})},/配方类别/],
  ['串帧',{segment:()=>({capture_id:'other'})},/不同帧/],
  ['错误掩膜',{segment:()=>({maskArtifactId:'maskother',mask_area:10})},/掩膜/],
  ['无抓取候选',{grasp_plan:()=>({candidates:[]})},/候选/],
  ['不可消费',{path_plan:()=>({trajectoryConsumable:false})},/消费/]
]) test('停止自动验证 · '+name,async()=>{
  handlers(change);
  const result=await (await run()).task;
  assert.equal(result.status,'failed');
  assert.match(result.reason,reason);
});

test('双视角限制同一工件并记录两个独立掩膜',async()=>{
  handlers();
  const catalog={...deps.catalog,list:async()=>[piece,{...recipe,spec:{...recipe.spec,mode:'多视角计划验证'}}]};
  const result=await (await run({captureId:'frame',secondCaptureId:'other'},{catalog})).task;
  assert.equal(result.status,'succeeded',result.reason);
  assert.equal(result.parameters.production.automatic.second.mask.id,'maskother');
  const planRef={runId:result.id,trajectoryHash:'hash',targetVersion:'v',scene:{id:'empty_workspace',version:'1',hash:'scene'},
    robotModel:{id:'model',version:'1',hash:'modelhash'}};
  await bindPlanRef({algorithmRuns,planning,planRef});
  result.parameters.production.automatic.second.mask.id='maskframe';
  const mixed={detail:id=>id===result.id?result:algorithmRuns.detail(id)};
  await assert.rejects(bindPlanRef({algorithmRuns:mixed,planning,planRef}),/第二视角/);
});

test('绑定自动流沿用发布参数，低于门槛的目标不能进入分割',async()=>{
  handlers();
  const flow={id:'flow',version:1,published:true,recipeValid:true,recipe:{
    modes:['validation'],steps:[{stage:'detect'},{stage:'select',params:{min_confidence:0.9}}],
    runOptions:{model:'model',selectionMode:'auto'}}};
  const catalog={...deps.catalog,list:async()=>[piece,{...recipe,spec:{...recipe.spec,visualFlow:{id:'flow',version:1}}}],
    getFlow:async()=>flow};
  const result=await (await run(undefined,{catalog})).task;
  assert.equal(result.status,'failed');
  assert.match(result.reason,/置信度/);
  assert.equal(result.steps.length,1);
});
