import fs from 'node:fs';
import path from 'node:path';

export class PartError extends Error {}
function requirePart(ok, msg) { if (!ok) throw new PartError(msg); }

// Resolve versions from the catalog. Never accept label text or arbitrary image paths from clients.
export async function resolveParts(catalog, selections, allowImages = false, mosaic = false) {
  requirePart(Array.isArray(selections) && selections.length, '请先选择已发布工件');
  requirePart(Array.isArray(selections) && selections.length <= 100, '工件选择无效');

  const rows = await catalog.list();
  const parts = [], refs = [], seen = new Set();
  for (const selection of selections) {
    const p = rows.find(r => r.kind === 'workpieces' && r.id === selection?.id);
    requirePart(p && p.status === 'published', '只能选择已发布工件，请刷新后重选');
    const label = p.spec.label?.trim();
    requirePart(label, '请先填写工件识别标签');
    requirePart(selection.label == null || selection.label === label, '工件标签已变更，请刷新并重选');
    requirePart(!/[,，\r\n]/.test(label) && !seen.has(label.toLowerCase()), '工件识别标签不能重复或包含逗号、换行');
    seen.add(label.toLowerCase());
    const history = rows.filter(x=>x.kind==='workpieces' && (x.publishedAt || x.status==='published'));
    const aliases = [...new Set(history.filter(x=>x.code===p.code).map(x=>x.spec.label))]
      .filter(name=>name!==label && !history.some(x=>x.code!==p.code && x.spec.label===name));
    parts.push({id:p.id, workpieceId:p.code, code:p.code, version:p.version, label, aliases});
    const images = selection.images ?? [];
    requirePart(Array.isArray(images) && (allowImages || !images.length), '参考图仅可用于视觉标注');
    for (const hash of images) {
      requirePart(refs.length < (mosaic ? 16 : 4), mosaic ? '拼图最多选择 16 张示意图' : '最多选择 4 张参考图，需保留一张待标注图');
      requirePart(p.spec.images?.includes(hash) && !refs.some(r => r.hash === hash), '参考图重复或不属于所选工件');
      const bytes = await catalog.image(hash);
      requirePart(bytes, '参考图已不可用');
      refs.push({label, hash, png:bytes.toString('base64')});
    }
  }
  return { parts, refs: mosaic && refs.length > 1 ? [{ tiles: refs }] : refs };
}

// Select annotated samples by class name, never by a batch-local numeric ID.
export function preparePartDataset(root, output, parts, obb) {
  requirePart(fs.existsSync(root), '训练数据目录不存在，请先上传图片和标注');
  const names = parts.map(p => p.label);
  const index = new Map(names.map((label,i)=>[label,i]));
  parts.forEach((p,i)=>{for (const alias of p.aliases ?? []) if (!index.has(alias)) index.set(alias,i);});
  const counts = names.map(() => 0);
  const files = [];
  const dirs = dir => fs.readdirSync(dir,{withFileTypes:true})
    .filter(e => e.isDirectory() && !/^[._]/.test(e.name)).map(e => path.join(dir,e.name));
  for (const batch of dirs(root)) {
    const classes = path.join(batch,'classes.txt');
    if (!fs.existsSync(classes)) continue;
    const labels = fs.readFileSync(classes,'utf8').split(/\r?\n/).map(x=>x.trim());
    for (const dir of [batch,...dirs(batch)]) {
      for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
        if (!entry.isFile() || !/\.(jpg|jpeg|png|bmp|webp)$/i.test(entry.name)) continue;
        const ann = path.join(dir,path.parse(entry.name).name+'.txt');
        if (!fs.existsSync(ann) || fs.lstatSync(ann).isSymbolicLink()) continue;
        const lines = [];
        for (const line of fs.readFileSync(ann,'utf8').split(/\r?\n/)) {
          const [cid,...coords] = line.trim().split(/\s+/);
          if (!/^\d+$/.test(cid)) continue;
          const id = index.get(labels[Number(cid)]) ?? -1;
          if (id < 0 || coords.length !== (obb ? 8 : 4) || !coords.every(v=>Number.isFinite(+v))) continue;
          counts[id]++;
          lines.push([id,...coords].join(' '));
        }
        if (lines.length) files.push({file:path.join(dir,entry.name),lines});
      }
    }
  }
  const missing = names.filter((_,i)=>!counts[i]);
  requirePart(!missing.length, '缺少匹配的 '+(obb?'OBB':'HBB')+' 标注：'+missing.join('、')+'。请核对数据源、工件标签与模型。');
  fs.mkdirSync(output,{recursive:true});
  const dir = fs.mkdtempSync(path.join(output,'_parts-'));
  const clean = () => fs.rmSync(dir,{recursive:true,force:true});
  try {
    const data = path.join(dir,'data');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data,'classes.txt'),names.join('\n')+'\n');
    files.forEach(({file,lines},i)=>{
      const stem = path.join(data,'sample_'+i);
      try { fs.linkSync(file,stem+path.extname(file)); }
      catch { fs.copyFileSync(file,stem+path.extname(file)); }
      fs.writeFileSync(stem+'.txt',lines.join('\n')+'\n');
    });
    return {dir,clean,counts};
  } catch (err) { clean(); throw err; }
}
