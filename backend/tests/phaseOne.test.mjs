import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import sqlite3 from 'sqlite3';
import { createProductionModel } from '../db/productionModel.js';
import { resolveParts } from '../services/trainingParts.js';

process.env.IPRIS_TASK_DB=':memory:';
const tasks=await import('../db/taskModel.js');
await tasks.init();
after(()=>tasks.closeTaskDb());

test('轮次随领取原子生成，暂停续跑不重复，重试保持同轮，快照不变', async()=>{
  const payload={runMode:'loop',recipeSnapshot:{part:{code:'A'}}};
  const {id}=await tasks.createTask({payload,configuration:{captureId:'cap',models:{detection:{id:17}}}});
  const update=(status,other={})=>tasks.updateTaskFields(id,{status,...other});
  const claim=()=>tasks.claimNextTask('test');
  await update('queued');
  await claim();
  await update('paused');
  await update('queued',{resume_pending:1});
  await claim();
  assert.equal((await tasks.cyclesFor(id)).length,1);
  await update('queued',{payload:JSON.stringify({...payload,completedCycles:1})});
  await claim();
  await update('queued',{error_code:'RETRY'});
  await claim();
  await update('completed',{payload:JSON.stringify({...payload,completedCycles:2})});
  const cycles=await tasks.cyclesFor(id);
  assert.deepEqual(cycles.map(c=>[c.cycle_no,c.status]),[[2,'completed'],[2,'failed'],[1,'completed']]);
  assert.equal(cycles[0].workpiece_id,'A');
  assert.equal(cycles[0].capture_id,'cap');
  const config=JSON.parse((await tasks.getTaskById(id)).config_snapshot);
  assert.equal(config.models.detection.id,17);
  assert.equal(config.payload.completedCycles,undefined);
  await tasks.deleteTask(id);
  assert.deepEqual(await tasks.cyclesFor(id),[]);
});

test('轮间暂停和首次领取前暂停均不复用上一轮执行编号',async()=>{
  const {id}=await tasks.createTask({payload:{runMode:'loop'}});
  const resume=async()=>{
    await tasks.updateTaskFields(id,{status:'queued',resume_pending:1});
    return tasks.claimNextTask('test');
  };
  await tasks.updateTaskFields(id,{status:'paused'});
  assert.equal((await resume()).attempts,1);
  await tasks.updateTaskFields(id,{status:'paused',payload:JSON.stringify({runMode:'loop',completedCycles:1})});
  assert.equal((await resume()).attempts,2);
  await tasks.recoverInterrupted();
  assert.equal((await resume()).attempts,2);
  assert.deepEqual((await tasks.cyclesFor(id)).map(c=>[c.cycle_no,c.status]),[[2,'running'],[1,'completed']]);
  await tasks.updateTaskFields(id,{status:'cancelled'});
});

test('工件身份跨修订保持，两个模型类别顺序独立，旧模型保留原标签',async t=>{
  const db=new sqlite3.Database(':memory:');
  t.after(()=>new Promise(resolve=>db.close(resolve)));
  const models=[{id:1,type:'detection',class_names:['nut','other'],is_active:1},
    {id:2,type:'detection',class_names:'["other","nut"]'}];
  const catalog=createProductionModel(db,undefined,async()=>models);
  const item={code:'wp',name:'螺母',spec:{
    category:'test',label:'nut',dimensions:[1,1,1],graspToleranceMm:5,
    images:['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=']
  }};
  const draft=await catalog.save('workpieces',item,'test');
  const part=await catalog.transition(draft.id,'publish','test');
  assert.deepEqual((await catalog.list())[0].models.map(m=>m.classId),[0,1]);
  const frozen=await catalog.configuration(null,part);
  const next=await catalog.save('workpieces',{...item,name:'新名称',baseId:part.id,baseStatus:part.status,
    spec:{...part.spec,label:'new_nut'}},'test');
  const live=await catalog.transition(next.id,'publish','test');
  assert.equal(live.workpieceId,part.workpieceId);
  assert.notEqual(live.id,part.id);
  models[0].class_names.reverse();
  assert.equal((await catalog.list())[0].models[0].classId,1);
  assert.equal(frozen.models.detection.mappings[0].classId,0);
  const {parts}=await resolveParts(catalog,[{id:live.id}]);
  assert.equal(parts[0].workpieceId,'WP');
  assert.ok(parts[0].aliases.includes('nut'));
});
