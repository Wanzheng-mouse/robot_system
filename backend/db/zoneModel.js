import { createDatabase } from './database.js';

const db = createDatabase('tasks.db');

const DEFAULT_ZONES = [
  { code: 'ZONE_A', name: '放料区 A（合格品）', zone_type: 'place', capacity: 20, current_count: 0, overflow_threshold: 85 },
  { code: 'ZONE_B', name: '放料区 B（备用区）', zone_type: 'place', capacity: 20, current_count: 0, overflow_threshold: 85 },
  { code: 'NG_BIN', name: '异常剔除料框 (NG)', zone_type: 'ng', capacity: 10, current_count: 0, overflow_threshold: 80 }
];

function computeStatus(currentCount, capacity, thresholdPct) {
  const cap = Math.max(1, Number(capacity) || 1);
  const cur = Math.max(0, Number(currentCount) || 0);
  const thr = Math.min(100, Math.max(10, Number(thresholdPct) || 85));
  if (cur >= cap) return 'full';
  if ((cur / cap) * 100 >= thr) return 'warning';
  return 'normal';
}

function enrichZone(row) {
  if (!row) return null;
  const status = computeStatus(row.current_count, row.capacity, row.overflow_threshold);
  const ratio = row.capacity > 0 ? Math.min(100, Math.round((row.current_count / row.capacity) * 100)) : 0;
  return { ...row, status, fill_percent: ratio };
}

let initPromise = null;

export function initZones() {
  if (initPromise) return initPromise;
  initPromise = new Promise((resolve, reject) => {
    db.run(`
      CREATE TABLE IF NOT EXISTS zone_bins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        zone_type TEXT NOT NULL DEFAULT 'place',
        capacity INTEGER NOT NULL DEFAULT 20,
        current_count INTEGER NOT NULL DEFAULT 0,
        overflow_threshold INTEGER NOT NULL DEFAULT 85,
        note TEXT DEFAULT '',
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, [], (err) => {
      if (err) { initPromise = null; return reject(err); }
      db.get('SELECT COUNT(*) AS cnt FROM zone_bins', [], (err2, row) => {
        if (err2) return resolve();
        if ((row?.cnt || 0) === 0) {
          let pending = DEFAULT_ZONES.length;
          for (const z of DEFAULT_ZONES) {
            db.run(
              `INSERT OR IGNORE INTO zone_bins (code, name, zone_type, capacity, current_count, overflow_threshold) VALUES (?, ?, ?, ?, ?, ?)`,
              [z.code, z.name, z.zone_type, z.capacity, z.current_count, z.overflow_threshold],
              () => { if (--pending === 0) resolve(); }
            );
          }
        } else {
          resolve();
        }
      });
    });
  });
  return initPromise;
}

export async function listZones() {
  await initZones();
  return new Promise((resolve, reject) => {
    db.all('SELECT * FROM zone_bins ORDER BY id ASC', [], (err, rows) => {
      if (err) reject(err);
      else resolve((rows || []).map(enrichZone));
    });
  });
}

export async function getZoneById(id) {
  await initZones();
  return new Promise((resolve, reject) => {
    db.get('SELECT * FROM zone_bins WHERE id = ?', [Number(id)], (err, row) => {
      if (err) reject(err);
      else resolve(enrichZone(row));
    });
  });
}

export async function createZone({ code, name, zone_type = 'place', capacity = 20, overflow_threshold = 85, note = '' }) {
  await initZones();
  const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_').slice(0, 32);
  const cleanName = String(name || '').trim().slice(0, 64);
  if (!cleanCode || !cleanName) throw new Error('区域编码与名称不能为空');
  const safeType = ['pick', 'place', 'ng'].includes(zone_type) ? zone_type : 'place';
  const safeCap = Math.min(10000, Math.max(1, Math.round(Number(capacity) || 20)));
  const safeThr = Math.min(100, Math.max(10, Math.round(Number(overflow_threshold) || 85)));

  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO zone_bins (code, name, zone_type, capacity, current_count, overflow_threshold, note) VALUES (?, ?, ?, ?, 0, ?, ?)`,
      [cleanCode, cleanName, safeType, safeCap, safeThr, String(note || '').trim().slice(0, 120)],
      function (err) {
        if (err) {
          if (err.message && err.message.includes('UNIQUE')) return reject(new Error(`区域编码「${cleanCode}」已存在`));
          return reject(err);
        }
        getZoneById(this.lastID).then(resolve).catch(reject);
      }
    );
  });
}

export async function updateZone(id, patch = {}) {
  await initZones();
  const existing = await getZoneById(id);
  if (!existing) throw new Error('区域料框不存在');

  let nextCount = existing.current_count;
  if (patch.reset === true) {
    nextCount = 0;
  } else if (patch.delta !== undefined) {
    nextCount = Math.max(0, existing.current_count + Math.round(Number(patch.delta) || 0));
  } else if (patch.current_count !== undefined) {
    nextCount = Math.max(0, Math.round(Number(patch.current_count) || 0));
  }

  const nextName = patch.name !== undefined ? (String(patch.name).trim().slice(0, 64) || existing.name) : existing.name;
  const nextCap = patch.capacity !== undefined ? Math.min(10000, Math.max(1, Math.round(Number(patch.capacity) || existing.capacity))) : existing.capacity;
  const nextThr = patch.overflow_threshold !== undefined ? Math.min(100, Math.max(10, Math.round(Number(patch.overflow_threshold) || existing.overflow_threshold))) : existing.overflow_threshold;
  const nextNote = patch.note !== undefined ? String(patch.note).trim().slice(0, 120) : (existing.note || '');

  return new Promise((resolve, reject) => {
    db.run(
      `UPDATE zone_bins SET name = ?, capacity = ?, current_count = ?, overflow_threshold = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [nextName, nextCap, nextCount, nextThr, nextNote, Number(id)],
      (err) => {
        if (err) return reject(err);
        getZoneById(id).then(resolve).catch(reject);
      }
    );
  });
}

export async function deleteZone(id) {
  await initZones();
  return new Promise((resolve, reject) => {
    db.run('DELETE FROM zone_bins WHERE id = ?', [Number(id)], function (err) {
      if (err) reject(err);
      else resolve({ deleted: this.changes > 0 });
    });
  });
}
