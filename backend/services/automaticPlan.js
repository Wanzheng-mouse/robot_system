import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { CatalogError } from '../db/productionModel.js';
import { selectedRegion } from '../db/algorithmRunModel.js';
import { RUN_PLANS, STAGE_LABELS } from './stageRegistry.js';
import { startRunOnce } from './runOrchestrator.js';
import { resolveScene } from './planningService.js';

const check = (ok,message) => { if (!ok) throw new CatalogError(message,409); };
const visualStages = ['detect','select','segment'];
const equal = (a,b) => JSON.stringify(a)===JSON.stringify(b);

export function matchRules(recipe, entries, model) {
  const ids = new Set();
  return recipe.spec.rules.map(rule=>{
    const part = entries.find(p=>p.kind==='workpieces' && p.id===rule.partId);
    check(part && part.status==='published','配方引用了已变更的工件，请更新配方');
    const matches = model.mappings.filter(m=>m.workpieceId===part.code);
    check(matches.length===1,'模型未唯一覆盖工件「'+part.name+'」，请核对模型类别映射');
    const {classId,label} = matches[0];
    check(model.classes[classId]===label && !ids.has(classId),'模型类别编号冲突');
    ids.add(classId);
    return {classId,label,partId:part.id,partCode:part.code,workpieceId:part.code,
      partName:part.name,partVersion:part.version,rule};
  });
}

export function bindSelection(selected, detections, rules) {
  const box = selectedRegion(selected);
  check(box && [4,8].includes(box.flat().length) && box.flat().every(Number.isFinite),'目标区域无效');
  const index = detections.findIndex(d=>d.class===selected.class && d.label===selected.label &&
    d.confidence===selected.confidence && equal(selectedRegion(d),box));
  const matched = rules.find(r=>r.classId===selected.class && r.label===selected.label);
  check(index>=0 && matched,'选中目标与本帧检测或分拣规则不一致');
  return {matched,index};
}

export async function startAutomaticPlan(deps, user, recipeId, input) {
  const {catalog,algorithmRuns,tracedStep,getFrame,getCalibration,getModel,getArtifact} = deps;
  check(input && typeof input.captureId==='string' && input.captureId &&
    Object.keys(input).every(k=>['captureId','secondCaptureId'].includes(k)),'只接受 RGB-D 观测编号');
  const entries=await catalog.list();
  const recipe=entries.find(r=>r.kind==='recipes' && r.status==='published' && r.id===recipeId);
  check(recipe,'请先发布配方');
  const {mode,visualFlow,scene:sceneId,source}=recipe.spec;
  const multi=mode==='多视角计划验证';
  check(multi ? typeof input.secondCaptureId==='string' && input.secondCaptureId!==input.captureId : !input.secondCaptureId,
    '请按验证方式选择不同视角的观测');
  const scene=resolveScene(sceneId);
  check(scene,'规划场景不可用');
  const flow=visualFlow && await catalog.getFlow(visualFlow.id);
  if (visualFlow) {
    check(flow?.published && flow.recipeValid && flow.version===visualFlow.version,'绑定的算子流已变更，请更新配方');
    const stages=flow.recipe.steps;
    check([2,3].includes(stages.length) && stages.every((s,i)=>s.stage===visualStages[i] && !s.skipIf)
      && flow.recipe.runOptions?.selectionMode!=='manual' && stages[1].impl!=='manual'
      && (!flow.recipe.modes || flow.recipe.modes.includes('validation')),'请选择自动检测、选点的有效视觉流');
  }
  const configuration=await catalog.configuration(flow);
  const {detection,segment}=configuration.models;
  const options=flow?.recipe.runOptions;
  const requested=options?.model;
  check(detection && (!requested || ['yolo26','OARS-net','XNet',detection.name].includes(requested)),
    '检测模型不可用，请检查绑定或激活状态');
  const method=flow?.recipe.steps.length===3 ? options?.segmentMethod : 'GrabCut';
  check(['SAM','GrabCut'].includes(method),'未配置可用的分割方法');
  async function weight(model,type) {
    const row=model && await getModel(model.id);
    check(row && row.type===type && row.name===model.name && row.is_valid!==0 && row.file_path &&
      fs.existsSync(row.file_path) && fs.statSync(row.file_path).isFile(),'模型权重不可用，请检查模型管理');
    return row.file_path;
  }
  const pinnedWeights={detect:await weight(detection,'detection'),
    segment:method==='SAM' ? await weight(segment,'segment') : null};
  const rules=matchRules(recipe,entries,detection);
  const steps={'目标选择':{strategy:'confidence',min_confidence:0},'路径规划':{scene}};
  for(const step of flow?.recipe.steps ?? []) steps[STAGE_LABELS[step.stage]]={...step.params};
  async function frame(id) {
    const meta=await getFrame(id);
    check(meta && meta.id===id && meta.depthPath && fs.existsSync(meta.depthPath) &&
      meta.path && fs.existsSync(meta.path) && Date.parse(meta.expiresAt)>Date.now(),'观测已过期或缺少同步彩色图与深度图');
    const cal=await getCalibration(meta.cameraKey);
    check(cal?.id && cal.id===meta.calibrationId,'观测标定缺失或已变更，请重新采集');
    return {captureId:id,calibrationId:cal.id,cameraKey:meta.cameraKey,targetId:meta.targetId,
      sampledAt:meta.sampledAt, simulated:!!meta.simulated};
  }
  const primary=await frame(input.captureId);
  const second=multi ? await frame(input.secondCaptureId) : null;
  if(second) check(second.cameraKey!==primary.cameraKey && second.simulated===primary.simulated &&
    second.targetId && second.targetId===primary.targetId,'多视角需不同机位、同一目标编号的观测');
  const owner=String(user.id);
  async function launch(obs,choices,parentRunId) {
    const auxiliary=!!parentRunId;
    const runMode=auxiliary?'全流程自动':mode;
    const automatic={rules:choices,observation:obs,configuration,method,parentRunId};
    let production={recipeId,recipeName:recipe.name,recipeCode:recipe.code,recipeVersion:recipe.version,
      source,scene:sceneId,automatic};
    const start=await algorithmRuns.start(owner,user.username,{
      requestId:randomUUID(),source:'monitor',mode:runMode,model:detection.name,executionMode:'validation',
      orchestrated:true,captureId:obs.captureId,parameters:{steps,scene,segmentMethod:method},production,
      ...(flow ? {flowId:flow.id,flowVersion:flow.version,recipe:flow.recipe,
        planStages:auxiliary?visualStages:[...visualStages,...RUN_PLANS[mode]]} : {})
    });
    const guarded=(stage,handler)=>async(req,res)=>{
      req.internalPlan=true;
      req.pinnedWeights=pinnedWeights;
      return tracedStep(stage,async(inner,response,send)=>{
        check(equal(await frame(obs.captureId),obs),'观测或标定已变更');
        return handler(inner,response,async(status,body)=>{
          if(status>=400 || body.success===false) return send(status,body);
          if(visualStages.includes(stage)) check(body.capture_id===obs.captureId,'视觉结果与规划观测不同帧');
          if(stage==='detect') {
            check(body.model===detection.name,'检测模型与已锁定模型不一致');
            if (second && body.results?.filter(d=>choices.some(c=>c.classId===d.class && c.label===d.label)
              && d.confidence>=Number(steps['目标选择'].min_confidence ?? 0)).length>1)
              throw new CatalogError('多视角存在多个匹配目标，无法唯一关联',409);
          }
          if(stage==='select') {
            const {matched,index}=bindSelection(body.selected_target,inner.body.detections,choices);
            const {rule,...identity}=matched;
            const width=rule.gripperMaxWidthMm ?? 80;
            Object.assign(automatic,{selected:body.selected_target,candidateIndex:index,rule});
            production={...production,...identity,destination:rule.destination,
              gripperMaxWidthMm:width,minScore:rule.minScore};
            steps['抓取规划']={gripperMaxWidthMm:width,
              ...(rule.minScore==null?{}:{minScore:rule.minScore})};
            inner.autoPatch={production,steps};
          }
          if(stage==='segment') {
            const mask=getArtifact(body.maskArtifactId);
            check(mask?.type==='mask' && mask.captureId===obs.captureId && body.mask_area>0,'掩膜为空或与观测不同帧');
            automatic.mask={id:body.maskArtifactId,checksum:mask.checksum,area:body.mask_area};
            if(second && !auxiliary) {
              const child=await launch(second,choices.filter(c=>c.partId===production.partId),start.id);
              const result=await child.task;
              check(result?.status==='succeeded','第二视角验证失败：'+(result?.reason || child.id));
              const evidence=result.parameters.production.automatic;
              automatic.second={runId:child.id,observation:second,mask:evidence.mask,selected:evidence.selected};
              steps['视角对齐']={secondCaptureId:second.captureId,secondMaskArtifactId:evidence.mask.id,
                gripperMaxWidthMm:production.gripperMaxWidthMm};
            }
            inner.autoPatch={production,steps,maskArtifactId:body.maskArtifactId};
          }
          if(stage==='grasp_plan') {
            const plan=body.data ?? body;
            check(plan.observation?.captureId===obs.captureId && plan.maskArtifactId===automatic.mask?.id &&
              plan.observation.calibrationId===obs.calibrationId && plan.candidates?.length,'没有可用候选，或抓取证据与原观测不符');
          }
          if(stage==='path_plan') {
            check((body.data ?? body).trajectoryConsumable,'规划未通过消费验证');
            await frame(obs.captureId);
            if(second) await frame(second.captureId);
            const current=await catalog.resolveRule(recipeId,production.partId);
            check(equal(current.rule,automatic.rule),'分拣规则已变更，请重新验证');
          }
          return send(status,body);
        });
      })(req,res);
    };
    const run=startRunOnce({algorithmRuns,tracedStep:guarded,runId:start.id,persistedMode:'validation',
      owner,user,selectionMode:'auto',segmentMethod:method});
    run.task.catch(err=>algorithmRuns.transition(start.id,owner,'failed',err.message).catch(()=>{}));
    return {id:start.id,task:run.task};
  }
  return launch(primary,rules);
}
