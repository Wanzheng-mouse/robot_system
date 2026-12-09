// P0.2：把机器人 TCP 的 [x,y,z,rx,ry,rz]（Fairino RPY/deg，XYZ 外旋）转成 4x4 刚体变换。
// 与 robot/query_tcp.py 的现场约定保持一致；有矩阵时优先直接使用。

export function tcpPoseToMatrix(tcp) {
  if (!Array.isArray(tcp) || tcp.length < 6 || tcp.slice(0, 6).some(value => !Number.isFinite(Number(value)))) {
    return null;
  }
  const [x, y, z, rx, ry, rz] = tcp.map(Number);
  const deg = Math.PI / 180;
  const a = rx * deg, b = ry * deg, c = rz * deg;
  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cc = Math.cos(c), sc = Math.sin(c);
  // XYZ 外旋：R = Rz(c) · Ry(b) · Rx(a)
  return [
    [cb * cc, sa * sb * cc - ca * sc, ca * sb * cc + sa * sc, x],
    [cb * sc, sa * sb * sc + ca * cc, ca * sb * sc - sa * cc, y],
    [-sb, sa * cb, ca * cb, z],
    [0, 0, 0, 1]
  ];
}
