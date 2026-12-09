// v0.2.1 §三 P0.2：maskBase64 与 artifact 引用的兼容适配层。
// 元数据与文件分离存储；旧接口传入 base64 时生成 artifact，新接口可直接传 artifactId。

import crypto from 'crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '../data/artifacts');
const DEFAULT_RETENTION_MS = 30 * 24 * 60 * 60_000;

function normalizeBase64(value) {
  if (typeof value !== 'string' || !value) return null;
  const raw = value.includes(',') ? value.split(',').pop() : value;
  if (!/^[a-z0-9+/=\r\n]+$/i.test(raw)) return null;
  const bytes = Buffer.from(raw, 'base64');
  return bytes.length ? bytes : null;
}

export function createArtifactStore(root = process.env.IPRIS_ARTIFACT_DIR || DEFAULT_ROOT) {
  const indexPath = path.join(root, 'index.json');
  const filesDir = path.join(root, 'files');

  const readIndex = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  };
  const writeIndex = (index) => {
    fs.mkdirSync(root, { recursive: true });
    const temp = `${indexPath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(index, null, 2));
    fs.renameSync(temp, indexPath);
  };

  const prune = (index = readIndex()) => {
    const now = Date.now();
    let changed = false;
    for (const [id, item] of Object.entries(index)) {
      if (item.expiresAt && item.expiresAt <= now) {
        try { fs.rmSync(path.join(filesDir, item.storageRef), { force: true }); } catch { /* ignore */ }
        delete index[id];
        changed = true;
      }
    }
    if (changed) writeIndex(index);
    return index;
  };

  return {
    root,
    saveArtifact({ type, captureId = null, producer = '', mime = 'application/octet-stream', bytes, meta = {}, retentionMs = DEFAULT_RETENTION_MS }) {
      if (!type || !Buffer.isBuffer(bytes) || !bytes.length) throw new Error('ARTIFACT_INVALID');
      fs.mkdirSync(filesDir, { recursive: true });
      const index = prune();
      const id = crypto.randomUUID();
      const storageRef = `${type}/${id}.bin`;
      const target = path.join(filesDir, storageRef);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
      const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
      const record = {
        id, type, captureId, producer, mime, checksum, storageRef,
        bytes: bytes.length, createdAt: Date.now(),
        expiresAt: Date.now() + retentionMs, meta: { ...meta }
      };
      index[id] = record;
      writeIndex(index);
      const { storageRef: _ref, ...publicRecord } = record;
      return { ...publicRecord, artifactId: id };
    },
    getArtifact(id) {
      if (!id || typeof id !== 'string') return null;
      const record = prune()[id];
      if (!record) return null;
      try {
        const bytes = fs.readFileSync(path.join(filesDir, record.storageRef));
        if (crypto.createHash('sha256').update(bytes).digest('hex') !== record.checksum) return null;
        const { storageRef: _ref, ...publicRecord } = record;
        return { ...publicRecord, artifactId: id, bytes };
      } catch { return null; }
    },
    prune
  };
}

export const artifactStore = createArtifactStore();
export function maskArtifactFromBase64(base64, { captureId = null, producer = 'legacy-maskBase64', meta = {} } = {}) {
  const bytes = normalizeBase64(base64);
  if (!bytes) return null;
  return artifactStore.saveArtifact({ type: 'mask', captureId, producer, mime: 'image/png', bytes, meta });
}
