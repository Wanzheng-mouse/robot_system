import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

// A bundled, deterministic RGB sample, independent of any camera or training dataset.
function workpieceSample() {
  const width = 480, height = 320, stride = 1 + width * 3;
  const rows = Buffer.alloc(stride * height);
  const shapes = [[142, 92, 282, 182, [201, 110, 40]], [302, 163, 373, 233, [112, 161, 193]]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = (y >= 48 && y < 274 && x >= 58 && x < 423) ? [68, 79, 91] : [40, 48, 59];
    let rgb = x % 28 === 0 || y % 28 === 0 ? c.map(n => n + 9) : c;
    for (const [x1, y1, x2, y2, tint] of shapes) {
      if (x >= x1 && x < x2 && y >= y1 && y < y2) {
        const edge = x < x1 + 5 || y < y1 + 5 ? 24 : x >= x2 - 7 || y >= y2 - 7 ? -28 : 0;
        const hole = [[x1 + 21, y1 + 20], [x2 - 22, y2 - 21]].some(([cx, cy]) => (x - cx) ** 2 + (y - cy) ** 2 < 6 ** 2);
        rgb = hole ? [35, 39, 46] : tint.map(n => n + edge);
      }
    }
    rows.set(rgb, y * stride + 1 + x * 3);
  }
  return { width, height, rows };
}

function chunk(tag, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(tag), data]);
  let checksum = 0xffffffff;
  for (const value of body) {
    checksum ^= value;
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4), trailer = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  trailer.writeUInt32BE((checksum ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, trailer]);
}

const { width, height, rows } = workpieceSample();
const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header[8] = 8;
header[9] = 2;
const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND')]);
const sample = {
  meta: Object.freeze({ kind: 'sample', sampleId: 'workpieces-v1', name: '合成工件样例', width, height, sha256: createHash('sha256').update(bytes).digest('hex') }),
  bytes
};

export const sampleCatalog = () => [{ ...sample.meta }];
export const sampleAsset = id => id === sample.meta.sampleId ? sample : null;
