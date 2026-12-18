import fs from 'node:fs/promises';
import path from 'node:path';

const image = /\.(png|jpe?g|bmp|webp)$/i;
async function child(dir,name,directory=false) {
  if (!name || /[\\/:*\x00-\x1f]/.test(name) || /^\./.test(name) || /[. ]$/.test(name)) throw Error();
  const file=path.join(dir,name);
  const stat=await fs.lstat(file);
  if (!(directory ? stat.isDirectory() : stat.isFile())) throw Error();
  return file;
}

export function parseBoxes(text,meta) {
  const boxes=[];
  let invalid=0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [id,...v]=line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(id) || !meta.class_names[id] || v.length!==(meta.box_format==='obb'?8:4) ||
        !v.every(Number.isFinite) || (v.length===4 && (v[2]<=0 || v[3]<=0))) {
      invalid++;
      continue;
    }
    const [x,y,w,h]=v;
    boxes.push({id,points:v.length===8?v:[x-w/2,y-h/2,x+w/2,y-h/2,x+w/2,y+h/2,x-w/2,y+h/2]});
  }
  return {boxes,invalid};
}

export function registerDatasetPreview(router,root) {
  const route='/training/datasets/:name/preview';
  router.get(route+'/image/:file',async(req,res)=>{
    try {
      const dir=await child(await child(root,req.params.name,true),'data',true);
      if (!image.test(req.params.file)) throw Error();
      const file=await child(dir,req.params.file);
      res.set('X-Content-Type-Options','nosniff').sendFile(file);
    } catch {res.sendStatus(404);}
  });
  router.get(route,async(req,res)=>{
    try {
      const base=await child(root,req.params.name,true);
      const dir=await child(base,'data',true);
      const meta=JSON.parse(await fs.readFile(await child(base,'_meta.json'),'utf8'));
      if (!Array.isArray(meta.class_names) || !['obb','hbb'].includes(meta.box_format)) throw Error();
      const sources=[...meta.source_batches].sort((a,b)=>b.length-a.length);
      const names=(await fs.readdir(dir,{withFileTypes:true})).filter(e=>e.isFile() && image.test(e.name)).map(e=>e.name).sort();
      const items=[];
      for (let i=0;i<names.length;i+=24) {
        if (res.destroyed) return;
        items.push(...await Promise.all(names.slice(i,i+24).map(async file=>{
          const source=sources.find(s=>file.startsWith(s+'__')) || '';
          try {
            const label=await child(dir,path.parse(file).name+'.txt');
            return {file,source,...parseBoxes(await fs.readFile(label,'utf8'),meta)};
          } catch {return {file,source,boxes:[],missing:true};}
        })));
      }
      res.json({items,meta});
    } catch {res.status(404).json({error:'合成数据集目录或元数据不可用，请刷新批次列表'});}
  });
}
