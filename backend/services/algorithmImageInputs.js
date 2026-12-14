import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RunError } from '../db/algorithmRunModel.js';
import { runPythonJsonFile } from '../utils/pythonRunner.js';
import { sampleAsset, sampleCatalog } from './algorithmSample.js';
import { isAlgorithmRunId } from './algorithmHistory.js';

export const UPLOAD_MIMES = Object.freeze({ 'image/jpeg': 'JPEG', 'image/png': 'PNG' });
export const ALGORITHM_IMAGE_INPUT_VERSION = 1;
export const IMAGE_UPLOAD_LIMIT = 10 * 1024 * 1024;
const NORMALIZED_LIMIT = 25 * 1024 * 1024;
const MEMORY_LIMIT = 64 * 1024 * 1024;
const TTL = 60 * 60_000;
const NORMALIZER = fileURLToPath(new URL('../../algorithm/vision/prepare_offline_image.py', import.meta.url));

async function withImageFiles(bytes, work) {
  const folder = await mkdtemp(path.join(tmpdir(), 'ipris-algorithm-image-'));
  const input = path.join(folder, 'input.png');
  const normalized = path.join(folder, 'validated.png');
  try {
    await writeFile(input, bytes, { flag: 'wx' });
    return await work(input, normalized);
  } finally {
    await Promise.all([input, normalized].map(file => unlink(file).catch(error => {
      if (error.code !== 'ENOENT') console.warn('[算法输入] 临时文件清理失败:', error.code);
    })));
    await rmdir(folder).catch(() => {});
  }
}

export async function normalizeImage(bytes, mime) {
  return withImageFiles(bytes, async (input, output) => {
    let result;
    try { result = await runPythonJsonFile(NORMALIZER, { input, output, format: UPLOAD_MIMES[mime] }, { timeoutMs: 20_000 }); }
    catch (error) {
      console.warn('[算法输入] 解码器不可用:', error.message);
      throw new RunError(503, '图片解码服务暂不可用，请检查算法 Python 和 Pillow 环境');
    }
    if (!result.valid) throw new RunError(422, result.message || '图片无法解码');
    if ((await stat(output)).size > NORMALIZED_LIMIT) throw new RunError(413, '解码后的图像过大，请缩小图片后重试');
    return { bytes: await readFile(output), width: result.width, height: result.height };
  });
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const label = value => String(value ?? '').split(/[\\/]/).at(-1).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 120) || '本地图片';

export function normalizeLiveCamera(camera) {
  if (!camera || !['webcam', 'realsense'].includes(camera.type) || !Number.isInteger(camera.index) || camera.index < 0) {
    throw new RunError(400, '请选择有效的实时相机');
  }
  const serial = typeof camera.serial === 'string' ? camera.serial.trim().slice(0, 160) : '';
  if (camera.type === 'realsense' && !serial) throw new RunError(400, 'RealSense 缺少序列号，请重新选择相机');
  return { type: camera.type, index: camera.index, ...(serial ? { serial } : {}) };
}

export function createAlgorithmImageInputs({ now = Date.now, normalize = normalizeImage, ttl = TTL, maxBytes = MEMORY_LIMIT } = {}) {
  const uploads = new Map();
  let normalizing = 0;
  const prune = () => { for (const [id, entry] of uploads) if (entry.expiresAt <= now()) uploads.delete(id); };
  const uploadAsset = (owner, id) => {
    prune();
    const entry = uploads.get(id);
    if (!entry || entry.owner !== owner) throw new RunError(404, '上传图片已失效或不可用，请重新选择文件');
    return entry;
  };
  return {
    prune, samples: sampleCatalog,
    previewSample(id) {
      const entry = sampleAsset(id);
      if (!entry) throw new RunError(404, '内置样例不存在');
      return entry.bytes;
    },
    previewUpload: (owner, id) => uploadAsset(owner, id).bytes,
    async upload(owner, bytes, mime, name) {
      if (!Object.hasOwn(UPLOAD_MIMES, mime)) throw new RunError(415, '请上传 JPEG 或 PNG 图片');
      if (!Buffer.isBuffer(bytes) || !bytes.length) throw new RunError(400, '请选择非空图片');
      if (bytes.length > IMAGE_UPLOAD_LIMIT) throw new RunError(413, '上传图片不能超过 10 MiB');
      if (normalizing >= 2) throw new RunError(429, '图片校验繁忙，请稍后重试');
      normalizing += 1;
      try {
        const image = await normalize(bytes, mime);
        prune();
        const used = [...uploads.values()].reduce((sum, item) => sum + item.bytes.length, 0);
        // Reject over quota rather than evicting input from another active run.
        if (uploads.size >= 24 || used + image.bytes.length > maxBytes) throw new RunError(429, '离线图片缓存已满，请等待旧图片过期');
        const id = randomUUID();
        const meta = { kind: 'upload', assetId: id, name: label(name), width: image.width, height: image.height,
          sha256: digest(image.bytes), uploadedAt: now() };
        const expiresAt = now() + ttl;
        uploads.set(id, { owner, meta, bytes: image.bytes, expiresAt });
        return { ...meta, expiresAt };
      } finally { normalizing -= 1; }
    },
    lockInput(owner, raw, legacyCamera, source) {
      // Keep existing explicit live requests working, but never infer an offline choice.
      const input = raw === undefined && legacyCamera ? { kind: 'live', camera: legacyCamera } : raw;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RunError(400, '请选择算法输入来源');
      if (source === 'task-monitor' && input.kind !== 'live') throw new RunError(400, '任务执行必须使用实时相机，不能使用离线测试图片');
      if (input.kind === 'live') {
        const camera = normalizeLiveCamera(input.camera);
        const channel = ['global', 'local'].includes(input.channel) ? input.channel : null;
        return { camera, imageInput: { kind: 'live', channel } };
      }
      if (input.kind === 'sample') {
        const entry = sampleAsset(input.sampleId);
        if (!entry) throw new RunError(400, '请选择可用的内置样例');
        return { camera: null, imageInput: { ...entry.meta } };
      }
      if (input.kind === 'upload' && isAlgorithmRunId(input.assetId)) {
        const entry = uploadAsset(owner, input.assetId);
        entry.expiresAt = now() + ttl; // long enough for the accepted run and manual selection window
        return { camera: null, imageInput: { ...entry.meta } };
      }
      throw new RunError(400, '算法输入来源无效');
    },
    async withOfflineInput(owner, locked, work) {
      const entry = locked.kind === 'sample' ? sampleAsset(locked.sampleId) : uploadAsset(owner, locked.assetId);
      if (!entry || entry.meta.sha256 !== locked.sha256) throw new RunError(409, '本次执行的图片不可再用，请重新选择后发起执行');
      return withImageFiles(entry.bytes, input => work({ imagePath: input, captureId: null, source: locked.kind === 'sample' ? 'sample' : 'upload' }));
    }
  };
}

export const algorithmImageInputs = createAlgorithmImageInputs();
