// Workpiece codes are immutable, unique across revisions and never recycled.
// Persist the mapping by model and label, derive each index from that model's own ordered classes.
export function classLabels(model) {
  let names = model.class_names;
  if (typeof names === 'string') {
    try { names = JSON.parse(names); } catch { return []; }
  }
  return Array.isArray(names) ? names.map(x=>String(x ?? '').trim()) : [];
}

export async function syncMappings(all, run, models, selected) {
  const records = await all("SELECT code,spec FROM catalog_versions WHERE kind='workpieces' AND publishedAt IS NOT NULL");
  const byLabel = new Map();
  for (const row of selected ?? records) {
    const label = (row.label ?? JSON.parse(row.spec).label).trim().toLowerCase();
    if (!byLabel.has(label)) byLabel.set(label,new Set());
    byLabel.get(label).add(row.code);
  }
  const stored = new Map((await all('SELECT * FROM model_workpieces')).map(r=>[JSON.stringify([r.model_id,r.label]),r]));
  const mappings = [];
  for (const m of models.filter(m=>m.type==='detection')) {
    const names = classLabels(m);
    for (const [classId,label] of names.entries()) {
      if (!label || names.indexOf(label)!==names.lastIndexOf(label)) continue;
      const previous = stored.get(JSON.stringify([m.id,label]));
      const codes = byLabel.get(label.toLowerCase());
      const code = previous?.workpiece_id ?? (codes?.size===1 ? [...codes][0] : null);
      if (!code) continue;
      if (!previous || previous.class_id!==classId) {
        await run(`INSERT INTO model_workpieces(model_id,label,class_id,workpiece_id) VALUES(?,?,?,?)
          ON CONFLICT(model_id,label) DO UPDATE SET class_id=excluded.class_id`,m.id,label,classId,code);
      }
      mappings.push({modelId:m.id,modelName:m.name,sessionId:m.training_session_id,
        active:Boolean(m.is_active),classId,label,workpieceId:code});
    }
  }
  return mappings;
}

export function modelSnapshot(models, mappings, requested) {
  const pick = (type,name) => {
    const rows = models.filter(m=>m.type===type);
    const model = rows.find(m=>m.name===name) ?? rows.find(m=>m.is_active);
    if (!model) return null;
    return {id:model.id,name:model.name,sessionId:model.training_session_id,
      classes:classLabels(model),bytes:model.file_size,registeredAt:model.uploaded_at,
      mappings:mappings.filter(r=>r.modelId===model.id)};
  };
  return { detection:pick('detection',requested), segment:pick('segment','SAM') };
}
