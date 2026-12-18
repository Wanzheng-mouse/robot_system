import {syncMappings,modelSnapshot} from '../services/productionConfig.js';
import { createHash } from 'node:crypto';
import { normalizeImage } from '../services/algorithmImageInputs.js';

async function prepareImages(images) {
  check(Array.isArray(images) && images.length >= 1 && images.length <= 5, '工件需要 1–5 张示意图');
  const prepared = new Map();
  for (const value of images) {
    check(typeof value === 'string' && value.length <= 4_200_000, '示意图过大或无效');
    let id = value, bytes;
    if (!/^[a-f0-9]{64}$/.test(value)) {
      const match = /^data:(image\/(?:jpeg|png));base64,([a-zA-Z0-9+/]+=*)$/.exec(value);
      check(match, '仅支持 JPEG 和 PNG 示意图');
      let result;
      try { result = await normalizeImage(Buffer.from(match[2], 'base64'), match[1]); }
      catch (e) { throw new CatalogError(e.message, e.status || 422); }
      check(Math.max(result.width, result.height) <= 1600, '示意图最长边不得超过 1600 像素');
      bytes = result.bytes;
      id = createHash('sha256').update(bytes).digest('hex');
    }
    check(!prepared.has(id), '请勿重复添加同一张示意图');
    prepared.set(id, bytes);
  }
  return prepared;
}

export class CatalogError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const check = (ok, message, status) => {
  if (!ok) throw new CatalogError(message, status);
};
function field(value, label, max = 60, optional = false) {
  const s = typeof value === 'string' ? value.trim() : '';
  check((optional || s) && s.length <= max, label + '请填写' + (optional ? '不超过' : ' 1 至 ') + max + ' 个字符');
  return s;
}
function number(v, label, min, max) {
  check(Number.isFinite(v) && v >= min && v <= max, label + '应在 ' + min + ' 至 ' + max + ' 之间');
  return v;
}
function xyz(values, label, min) {
  check(Array.isArray(values) && values.length === 3, label + '需要三个数值');
  return values.map(v => number(v, label, min, 10000));
}

function partSpec(spec, incomplete = false) {
  return {
    category: field(spec.category, '工件分类'),
    label: field(spec.label, '识别标签'),
    dimensions: incomplete ? [] : xyz(spec.dimensions, '外形尺寸', 0.01),
    material: field(spec.material, '材质', 60, true),
    grasp: field(spec.grasp, '抓取要求', 240, true),
    graspToleranceMm: incomplete ? null : number(spec.graspToleranceMm, '抓取容差', 0.01, 100)
  };
}

async function recipeSpec(spec, parts, getFlow) {
  check(['单视角计划验证', '多视角计划验证'].includes(spec.mode), '请选择计划验证方式');
  check(Array.isArray(spec.rules) && spec.rules.length && spec.rules.length <= 50, '每份配方需配置 1 至 50 条分拣规则');
  const labels = new Set();
  const rules = spec.rules.map((item, i) => {
    const part = parts.find(p => p.id === item?.partId);
    check(part, '第 ' + (i + 1) + ' 条规则的工件未发布、已更新或已归档，请重新选择', 409);
    const label = part.spec.label.toLowerCase();
    check(!labels.has(label), '同一配方不能重复使用工件或识别标签 ' + label);
    labels.add(label);
    return {
      partId: part.id,
      gripperMaxWidthMm: number(item.gripperMaxWidthMm ?? 80, '仿真夹爪最大开度', 20, 150),
      ...(item.minScore != null ? { minScore: number(item.minScore, '最低抓取评分', 0, 1) } : {}),
      destination: field(item.destination, '目标区'),
      position: xyz(item.position, '基座放置坐标', -10000),
      placeToleranceMm: number(item.placeToleranceMm, '放置容差', 0.01, 100)
    };
  });
  let visualFlow;
  if (spec.visualFlow) {
    const flow = await getFlow(field(spec.visualFlow.id, '算子流编号', 100));
    check(flow?.published && flow.recipeValid && flow.version === spec.visualFlow.version,
      '视觉算子流已更新或取消发布，请重新选择', 409);
    const stages = flow.recipe?.steps?.map(step => step.stage) || [];
    check(stages.includes('detect') && stages.includes('select') &&
      stages.every(stage => ['detect', 'select', 'segment'].includes(stage)) &&
      flow.recipe.runOptions?.selectionMode !== 'manual' &&
      (!flow.recipe.modes || flow.recipe.modes.includes('validation')), '请选择已发布且支持自动检测与选择的视觉算子流');
    visualFlow = { id: flow.id, version: flow.version, name: flow.name, model: flow.recipe.runOptions?.model || 'yolo26' };
  }
  check(spec.sceneType == null || ['simple','complex'].includes(spec.sceneType), '场景类型无效');
  check(spec.scene == null || ['empty_workspace','single_obstacle','side_barrier'].includes(spec.scene), '未知仿真场景');
  return {
    scene: spec.scene || 'empty_workspace',
    sceneType: spec.sceneType || 'complex', visualFlow,
    source: field(spec.source, '取料区'),
    mode: spec.mode,
    timeoutSec: number(spec.timeoutSec, '任务超时（秒）', 1, 3600),
    rules
  };
}

const decode = row => ({ ...row, ...(row.kind==='workpieces' ? {workpieceId:row.code} : {}), spec: JSON.parse(row.spec) });
export function createProductionModel(db, getFlow = async (_id) => null, getModels = async () => []) {
  const all = (sql, ...args) => new Promise((resolve, reject) =>
    db.all(sql, args, (err, rows) => err ? reject(err) : resolve(rows)));
  const run = (sql, ...args) => new Promise((resolve, reject) =>
    db.run(sql, args, function (err) { if (err) reject(err); else resolve(this.lastID); }));
  const ready = new Promise((resolve, reject) => db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS workpiece_images (id TEXT PRIMARY KEY, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS catalog_versions (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, code TEXT NOT NULL, version INTEGER NOT NULL,
      name TEXT NOT NULL, spec TEXT NOT NULL, notes TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft', author TEXT NOT NULL, createdAt INTEGER NOT NULL,
      publishedBy TEXT, publishedAt INTEGER, archivedBy TEXT, archivedAt INTEGER,
      UNIQUE(kind, code, version)
    );
    CREATE TABLE IF NOT EXISTS model_workpieces (
      model_id INTEGER NOT NULL, label TEXT NOT NULL, class_id INTEGER NOT NULL, workpiece_id TEXT NOT NULL,
      PRIMARY KEY(model_id,label)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS catalog_active ON catalog_versions(kind, code) WHERE status='published';
    CREATE INDEX IF NOT EXISTS catalog_status ON catalog_versions(kind,status);
  `, err => err ? reject(err) : resolve()));
  // All reads on this connection wait for pending mutations. BEGIN IMMEDIATE also serializes other writers.
  let tail = Promise.resolve();
  function locked(work, write = false) {
    const next = tail.then(async () => {
      await ready;
      if (!write) return work();
      await run('BEGIN IMMEDIATE');
      try {
        const result = await work();
        await run('COMMIT');
        return result;
      } catch (error) {
        await run('ROLLBACK');
        throw error;
      }
    });
    tail = next.catch(() => {});
    return next;
  }
  const active = async kind => (await all("SELECT * FROM catalog_versions WHERE kind=? AND status='published'", kind)).map(decode);
  const get = async id => {
    const [row] = await all('SELECT * FROM catalog_versions WHERE id=?', id);
    check(row, '版本不存在，请刷新', 404);
    return decode(row);
  };
  return {
    ready,
    list: () => locked(async () => {
      const entries = (await all('SELECT * FROM catalog_versions ORDER BY id DESC')).map(decode);
      const mappings = await syncMappings(all,run,await getModels());
      for (const entry of entries) if (entry.kind==='workpieces') {
        entry.models = mappings.filter(m=>m.workpieceId===entry.code);
      }
      return entries;
    },true),
    bindTraining: (model,parts) => locked(()=>syncMappings(all,run,[model],parts),true),
    configuration: (flow,part) => locked(async()=>{
      const models = await getModels();
      const mappings = await syncMappings(all,run,models);
      const selected = modelSnapshot(models,mappings,flow?.recipe?.runOptions?.model);
      return {models:selected,workpieceId:part?.code,flow:flow && {id:flow.id,name:flow.name,
        version:flow.version,recipe:flow.recipe}};
    },true),
    getFlow,
    image: id => locked(async () => {
      const [row] = await all('SELECT data FROM workpiece_images WHERE id=?', id);
      return row?.data;
    }),
    // Only internal imports can create drafts without measured physical properties.
    save: async (kind, input, actor, trainingSource = null) => {
      const images = kind === 'workpieces' ? await prepareImages(input?.spec?.images) : null;
      return locked(async () => {
      check(['workpieces', 'recipes'].includes(kind), '类型无效');
      const code = field(input?.code, '编码', 32).toUpperCase();
      check(/^[A-Z0-9][A-Z0-9._-]*$/.test(code), '编码以字母或数字开头，仅支持英文、数字、点、下划线和短横线');
      const name = field(input.name, '名称');
      const notes = field(input.notes, '备注', 500, true);
      const [last] = await all('SELECT id,version,status,spec FROM catalog_versions WHERE kind=? AND code=? ORDER BY version DESC LIMIT 1', kind, code);
      check((last?.id ?? null) === (input.baseId ?? null) && (!last || last.status === input.baseStatus),
        last && !input.baseId ? '编码已存在，请更换编码' : '版本或状态已变化，请刷新后重试', 409);
      const spec = kind === 'workpieces' ? partSpec(input.spec || {}, !!trainingSource) : await recipeSpec(input.spec || {}, await active('workpieces'), getFlow);
      if (images) {
        if (trainingSource) {
          check(!last && trainingSource.label === spec.label, '训练类别与新工件不匹配');
          const existing = await all("SELECT spec FROM catalog_versions WHERE kind='workpieces' AND status IN ('draft','published')");
          check(!existing.some(row => JSON.parse(row.spec).label.toLowerCase() === spec.label.toLowerCase()), '识别标签已入库', 409);
        }
        const source = trainingSource ?? (last && JSON.parse(last.spec).trainingSource);
        if (source?.label === spec.label) spec.trainingSource = source;
        for (const [hash, bytes] of images) {
          if (bytes) await run('INSERT OR IGNORE INTO workpiece_images(id,data) VALUES(?,?)', hash, bytes);
          else check((await all('SELECT 1 FROM workpiece_images WHERE id=?', hash)).length, '原示意图不存在，请重新上传');
        }
        spec.images = [...images.keys()];
      }
      if (last?.status === 'draft') await run("UPDATE catalog_versions SET status='superseded' WHERE id=?", last.id);
      const id = await run('INSERT INTO catalog_versions(kind,code,version,name,spec,notes,author,createdAt) VALUES(?,?,?,?,?,?,?,?)',
        kind, code, (last?.version ?? 0) + 1, name, JSON.stringify(spec), notes, actor, Date.now());
      return get(id);
      }, true);
    },
    transition: (id, action, actor, allowOperator = false) => locked(async () => {
      const row = await get(id);
      if (action === 'publish') {
        check(row.status === 'draft', '仅最新草稿可发布，请刷新', 409);
        if (row.kind === 'workpieces') partSpec(row.spec);
        if (row.kind === 'recipes') {
          await recipeSpec(row.spec, await active('workpieces'), getFlow);
          await run('UPDATE catalog_versions SET spec=? WHERE id=?', JSON.stringify({...row.spec,allowOperator}),id);
        }
        await run("UPDATE catalog_versions SET status='superseded' WHERE kind=? AND code=? AND status='published'", row.kind, row.code);
        await run("UPDATE catalog_versions SET status='published',publishedBy=?,publishedAt=? WHERE id=?", actor, Date.now(), id);
      } else {
        check(action === 'archive' && ['draft', 'published'].includes(row.status), '该版本不可归档，请刷新', 409);
        if (row.kind === 'workpieces') {
          const ids = new Set((await all("SELECT id FROM catalog_versions WHERE kind='workpieces' AND code=?", row.code)).map(p => p.id));
          const used = (await active('recipes')).find(r => r.spec.rules.some(rule => ids.has(rule.partId)));
          check(row.status !== 'published' || !used, '工件仍被已发布配方 ' + (used?.code || '') + ' 引用，请先更新或归档该配方', 409);
        }
        await run("UPDATE catalog_versions SET status='archived',archivedBy=?,archivedAt=? WHERE id=?", actor, Date.now(), id);
      }
      return get(id);
    }, true),
    // A published recipe pins its original part revision, including after a newer part is released.
    resolveRule: (id, partId) => locked(async () => {
      const recipe = await get(id);
      check(recipe.kind === 'recipes' && recipe.status === 'published', '配方版本未发布或已失效', 409);
      const rule = recipe.spec.rules.find(item => item.partId === partId);
      check(rule, '请选择配方内的工件');
      const part = await get(partId);
      const visual = recipe.spec.visualFlow;
      let detectionLabel = part.spec.label;
      if (visual) {
        const models=await getModels();
        const current=modelSnapshot(models,await syncMappings(all,run,models),visual.model).detection;
        const match=current?.mappings.filter(row=>row.workpieceId===part.code);
        if (match?.length===1) detectionLabel=match[0].label;
      }
      const production = {
        recipeId: recipe.id, recipeCode: recipe.code, recipeName: recipe.name, recipeVersion: recipe.version,
        workpieceId: part.code, partId: part.id, partCode: part.code, partName: part.name, partVersion: part.version,
        label: detectionLabel, source: recipe.spec.source, destination: rule.destination, minScore: rule.minScore,
        scene: recipe.spec.scene, gripperMaxWidthMm: rule.gripperMaxWidthMm ?? 80
      };
      return { recipe, part, rule, production };
    })
  };
}
