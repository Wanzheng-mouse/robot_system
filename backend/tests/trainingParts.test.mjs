import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {resolveParts,preparePartDataset,PartError} from '../services/trainingParts.js';

test('resolve catalog identity and restrict references',async()=>{
  const catalog={list:()=>[{kind:'workpieces',id:1,status:'published',version:2,spec:{label:'whale',images:['a','b','c','d','e']}}],image:()=>Buffer.from('png')};
  await assert.rejects(resolveParts(catalog,[]),PartError);
  for (const status of ['draft','archived','superseded']) {
    const inactive={list:()=>[{...catalog.list()[0],status}]};
    await assert.rejects(resolveParts(inactive,[{id:1}]),PartError);
  }
  const row={id:1,label:'whale',images:['a']};
  const {parts,refs}=await resolveParts(catalog,[row],true);
  assert.equal(parts[0].label,'whale');
  assert.equal(refs[0].label,'whale');
  for(const picks of [[{id:1,label:"stale"}],[{id:2}],[row,row],[{id:1,images:['other']}],[{id:1,images:['a','b','c','d','e']}]])
    await assert.rejects(resolveParts(catalog,picks,true),PartError);
  await assert.rejects(resolveParts(catalog,[row]),PartError);
});
test('Agnes mosaic uses one slot and validates every source', async()=>{
  const images=Array.from({length:17},(_,i)=>String(i));
  const rows=Array.from({length:4},(_,i)=>({kind:'workpieces',id:i,status:'published',
    spec:{label:'part'+i,images:images.slice(i*5,i*5+5)}}));
  const catalog={list:()=>rows,image:()=>Buffer.from('png')};
  const picks=rows.map(r=>({id:r.id,images:r.spec.images}));
  await assert.rejects(resolveParts(catalog,picks,true,true),PartError);
  picks[3].images=['15'];
  const {refs}=await resolveParts(catalog,picks,true,true);
  assert.equal(refs.length,1);
  assert.equal(refs[0].tiles.length,16);
  assert.equal(refs[0].tiles[5].label,'part1');
  for(const bad of [['0','0'],['5'],['unknown']])
    await assert.rejects(resolveParts(catalog,[{id:0,images:bad}],true,true),PartError);
});

test('class IDs are local to batches and source annotations remain unchanged',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'part-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const target=[{label:'whale'}];
  for(const [i,labels] of ['whale\nmushroom','mushroom\nwhale'].entries()){
    const batch=path.join(root,String(i));
    fs.mkdirSync(batch);
    fs.writeFileSync(path.join(batch,'classes.txt'),labels);
    fs.writeFileSync(path.join(batch,'a.png'),'test');
    fs.writeFileSync(path.join(batch,'a.txt'),i+' .2 .2 .4 .5\n'+(1-i)+' .5 .4 .4 .3');
  }
  const subset=preparePartDataset(root,root,target,false);
  assert.deepEqual(subset.counts,[2]);
  for(const i of [0,1]) assert.equal(fs.readFileSync(path.join(subset.dir,'data','sample_'+i+'.txt'),'utf8'),'0 .2 .2 .4 .5\n');
  subset.clean();
  assert.match(fs.readFileSync(path.join(root,'1','a.txt'),'utf8'),/^1 /);
  assert.throws(()=>preparePartDataset(root,root,target,true),PartError);
  assert.throws(()=>preparePartDataset(root,root,[{label:'missing'}],false),PartError);
});
