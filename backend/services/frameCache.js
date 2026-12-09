/**
 * 最新帧缓存
 *
 * 相机预览进程持续产生 JPEG 帧；检测/抓取时优先复用最近一帧，
 * 避免 Windows 下相机设备被预览进程独占导致二次打开失败。
 */
const FRAME_TTL_MS = 3000;

/** @type {Map<string, { buffer: Buffer; at: number }>} */
const frames = new Map();

export function cameraKey(index, type, serial, streamType = 'color') {
  return type === 'realsense' && serial
    ? `realsense-${serial}-${streamType}`
    : String(index);
}

export function setLatestFrame(key, buffer) {
  if (!key || !buffer || !buffer.length) return;
  frames.set(key, { buffer, at: Date.now() });
}

export function getLatestFrame(key, maxAgeMs = FRAME_TTL_MS) {
  const item = frames.get(key);
  if (!item) return null;
  if (Date.now() - item.at > maxAgeMs) return null;
  return item.buffer;
}
