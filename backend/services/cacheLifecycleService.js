import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_ROOT = path.resolve(__dirname, '../..');
const TRAINING_DATA_DIR = path.join(PROJECT_ROOT, 'algorithm', 'training_data');
const ARTIFACTS_DIR = path.join(PROJECT_ROOT, 'backend', 'data', 'artifacts');
const TMP_DIR = path.join(PROJECT_ROOT, 'backend', 'tmp');
const POLICY_FILE = path.join(PROJECT_ROOT, 'backend', 'data', 'cache_policy.json');

const PROTECTED_TMP_FILES = new Set([
  'vlm_config.json',
  'dev-backend.log',
  'dev-frontend.log'
]);

export const DEFAULT_CACHE_POLICY = Object.freeze({
  autoCleanEnabled: true,
  debugCacheDays: 7,
  vlmResumeCacheDays: 14,
  artifactRetentionDays: 30,
  tmpRetentionDays: 7,
  maxArtifactMb: 512
});

let lastCleanupSummary = null;
let schedulerTimer = null;
let startupTimer = null;

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizePolicy(raw = {}) {
  return {
    autoCleanEnabled: raw.autoCleanEnabled === undefined ? DEFAULT_CACHE_POLICY.autoCleanEnabled : Boolean(raw.autoCleanEnabled),
    debugCacheDays: clampInt(raw.debugCacheDays, 1, 365, DEFAULT_CACHE_POLICY.debugCacheDays),
    vlmResumeCacheDays: clampInt(raw.vlmResumeCacheDays, 1, 365, DEFAULT_CACHE_POLICY.vlmResumeCacheDays),
    artifactRetentionDays: clampInt(raw.artifactRetentionDays, 1, 365, DEFAULT_CACHE_POLICY.artifactRetentionDays),
    tmpRetentionDays: clampInt(raw.tmpRetentionDays, 1, 365, DEFAULT_CACHE_POLICY.tmpRetentionDays),
    maxArtifactMb: clampInt(raw.maxArtifactMb, 64, 10240, DEFAULT_CACHE_POLICY.maxArtifactMb)
  };
}

export function getCachePolicy() {
  try {
    if (fs.existsSync(POLICY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(POLICY_FILE, 'utf-8'));
      return normalizePolicy(parsed);
    }
  } catch {
    // 配置文件损坏时回退默认值
  }
  return { ...DEFAULT_CACHE_POLICY };
}

export function updateCachePolicy(patch = {}) {
  const next = normalizePolicy({ ...getCachePolicy(), ...patch });
  const dir = path.dirname(POLICY_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${POLICY_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
    fs.renameSync(tmp, POLICY_FILE);
  } catch {
    fs.writeFileSync(POLICY_FILE, JSON.stringify(next, null, 2), 'utf-8');
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
  return next;
}

function walkFiles(dirPath, filterFn = null) {
  const results = [];
  if (!dirPath || !fs.existsSync(dirPath)) return results;
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        if (filterFn && !filterFn(ent.name, full)) continue;
        try {
          const stat = fs.statSync(full);
          results.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs });
        } catch {
          // 忽略已被并发移除的文件
        }
      }
    }
  }
  return results;
}

function pruneEmptyDirs(dirPath, keepRoot = true) {
  if (!dirPath || !fs.existsSync(dirPath)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (ent.isDirectory()) {
      pruneEmptyDirs(path.join(dirPath, ent.name), false);
    }
  }
  if (!keepRoot) {
    try {
      if (fs.readdirSync(dirPath).length === 0) {
        fs.rmdirSync(dirPath);
      }
    } catch {}
  }
}

function collectBatchNames() {
  if (!fs.existsSync(TRAINING_DATA_DIR)) return [];
  try {
    return fs.readdirSync(TRAINING_DATA_DIR, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.'))
      .map(e => e.name);
  } catch {
    return [];
  }
}

function collectCategoryFiles(policy, activeBatches = new Set(), nowMs = Date.now()) {
  const active = activeBatches instanceof Set ? activeBatches : new Set(activeBatches || []);
  const batches = collectBatchNames();

  // 1) SAM3 / Agnes 调试预览图缓存
  const debugFiles = [];
  for (const b of batches) {
    if (active.has(b)) continue;
    const batchDir = path.join(TRAINING_DATA_DIR, b);
    debugFiles.push(...walkFiles(path.join(batchDir, '_sam3_auto', 'debug')));
    debugFiles.push(...walkFiles(path.join(batchDir, '_sam3_auto', 'mosaic_debug')));
    debugFiles.push(...walkFiles(path.join(batchDir, '_vlm_auto', 'debug')));
  }

  // 2) Agnes 断点续跑缓存（仅 cache.json，不删最终标注标签）
  const vlmCacheFiles = [];
  for (const b of batches) {
    if (active.has(b)) continue;
    const cacheFile = path.join(TRAINING_DATA_DIR, b, '_vlm_auto', 'cache.json');
    if (fs.existsSync(cacheFile)) {
      try {
        const stat = fs.statSync(cacheFile);
        if (stat.isFile()) vlmCacheFiles.push({ path: cacheFile, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {}
    }
  }

  // 3) 算法执行溯源结果图产物（backend/data/artifacts）
  const artifactFiles = walkFiles(ARTIFACTS_DIR);

  // 4) 后端临时文件（backend/tmp，排除 vlm_config.json 与当前活跃开发日志）
  const tmpFiles = walkFiles(TMP_DIR, (name) => !PROTECTED_TMP_FILES.has(name));

  const dayMs = 24 * 60 * 60 * 1000;
  const markExpiredByTtl = (files, days) => {
    const cutoff = nowMs - days * dayMs;
    return files.map(f => ({ ...f, expired: f.mtimeMs < cutoff }));
  };

  // artifacts 同时受 TTL 与 maxArtifactMb 双重约束（超上限按最旧优先淘汰）
  const artifactCutoff = nowMs - policy.artifactRetentionDays * dayMs;
  const maxArtifactBytes = policy.maxArtifactMb * 1024 * 1024;
  const sortedArtifacts = [...artifactFiles].sort((a, b) => b.mtimeMs - a.mtimeMs); // 最新在前
  let keptArtifactBytes = 0;
  const markedArtifacts = sortedArtifacts.map(f => {
    const overTtl = f.mtimeMs < artifactCutoff;
    const overQuota = keptArtifactBytes + f.size > maxArtifactBytes;
    const expired = overTtl || overQuota;
    if (!expired) keptArtifactBytes += f.size;
    return { ...f, expired };
  });

  return [
    {
      key: 'debug_cache',
      label: '标注调试预览缓存',
      description: 'SAM3 / Agnes 生成的调试可视化图（_sam3_auto/debug、mosaic_debug、_vlm_auto/debug）',
      ttlDays: policy.debugCacheDays,
      policyField: 'debugCacheDays',
      files: markExpiredByTtl(debugFiles, policy.debugCacheDays)
    },
    {
      key: 'vlm_resume_cache',
      label: 'Agnes 断点续跑缓存',
      description: '复杂场景分批标注断点文件（_vlm_auto/cache.json），过期后下次将从头标注',
      ttlDays: policy.vlmResumeCacheDays,
      policyField: 'vlmResumeCacheDays',
      files: markExpiredByTtl(vlmCacheFiles, policy.vlmResumeCacheDays)
    },
    {
      key: 'artifacts',
      label: '算法溯源结果图',
      description: `历史执行步骤留存结果图（backend/data/artifacts，上限 ${policy.maxArtifactMb} MB）`,
      ttlDays: policy.artifactRetentionDays,
      policyField: 'artifactRetentionDays',
      files: markedArtifacts
    },
    {
      key: 'backend_tmp',
      label: '后端临时文件',
      description: '上传中转与临时脚本文件（backend/tmp，自动保护 API 配置与运行日志）',
      ttlDays: policy.tmpRetentionDays,
      policyField: 'tmpRetentionDays',
      files: markExpiredByTtl(tmpFiles, policy.tmpRetentionDays)
    }
  ];
}

export function scanCacheUsage(activeBatches = new Set(), nowMs = Date.now()) {
  const policy = getCachePolicy();
  const buckets = collectCategoryFiles(policy, activeBatches, nowMs);

  let totalBytes = 0;
  let totalFiles = 0;
  let expiredBytes = 0;
  let expiredFiles = 0;

  const categories = buckets.map(bucket => {
    let bTotal = 0;
    let bExpBytes = 0;
    let bExpCount = 0;
    for (const f of bucket.files) {
      bTotal += f.size;
      if (f.expired) {
        bExpBytes += f.size;
        bExpCount += 1;
      }
    }
    totalBytes += bTotal;
    totalFiles += bucket.files.length;
    expiredBytes += bExpBytes;
    expiredFiles += bExpCount;
    return {
      key: bucket.key,
      label: bucket.label,
      description: bucket.description,
      ttlDays: bucket.ttlDays,
      policyField: bucket.policyField,
      totalBytes: bTotal,
      fileCount: bucket.files.length,
      expiredBytes: bExpBytes,
      expiredCount: bExpCount
    };
  });

  return {
    policy,
    totalBytes,
    totalFiles,
    expiredBytes,
    expiredFiles,
    categories,
    protectedAssets: ['原始训练图像', 'YOLO 标注标签', '已注册/已激活模型权重', '多批次合成数据集', 'API 密钥配置'],
    lastCleanup: lastCleanupSummary
  };
}

export function runCacheCleanup({
  activeBatches = new Set(),
  categories = null,
  includeNonExpired = false,
  nowMs = Date.now()
} = {}) {
  const policy = getCachePolicy();
  const allowedKeys = Array.isArray(categories) && categories.length > 0 ? new Set(categories) : null;
  const buckets = collectCategoryFiles(policy, activeBatches, nowMs);

  let freedBytes = 0;
  let deletedFiles = 0;
  const details = [];

  for (const bucket of buckets) {
    if (allowedKeys && !allowedKeys.has(bucket.key)) continue;
    let bFreed = 0;
    let bDeleted = 0;
    for (const f of bucket.files) {
      if (!includeNonExpired && !f.expired) continue;
      try {
        fs.unlinkSync(f.path);
        bFreed += f.size;
        bDeleted += 1;
      } catch {
        // 忽略被占用或已消失的文件
      }
    }
    freedBytes += bFreed;
    deletedFiles += bDeleted;
    details.push({ key: bucket.key, label: bucket.label, deletedFiles: bDeleted, freedBytes: bFreed });
  }

  // 清理空子目录
  pruneEmptyDirs(ARTIFACTS_DIR, true);
  pruneEmptyDirs(TMP_DIR, true);

  const summary = {
    ranAt: new Date(nowMs).toISOString(),
    deletedFiles,
    freedBytes,
    includeNonExpired: Boolean(includeNonExpired),
    details
  };
  lastCleanupSummary = summary;
  return summary;
}

export function startCacheCleanupScheduler({ getActiveBatches = () => new Set(), onComplete = null } = {}) {
  if (schedulerTimer || startupTimer) return;
  const execute = (trigger) => {
    const policy = getCachePolicy();
    if (!policy.autoCleanEnabled) return;
    try {
      const result = runCacheCleanup({ activeBatches: getActiveBatches(), includeNonExpired: false });
      if (onComplete) onComplete(trigger, result);
    } catch (err) {
      console.error('[CacheLifecycle] 自动清理异常:', err?.message || err);
    }
  };

  startupTimer = setTimeout(() => {
    startupTimer = null;
    execute('startup');
  }, 15_000);
  startupTimer.unref?.();

  schedulerTimer = setInterval(() => {
    execute('scheduled');
  }, 24 * 60 * 60 * 1000);
  schedulerTimer.unref?.();
}
