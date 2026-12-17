// Compact binary rider state, shared by the client and the server.
// JSON spent ~120 bytes on every rider update; this record is 39 (59 while
// tumbling), and the server only stamps the player id and bundles them.
//
// Record, little-endian:
//   0  u16  player id (the server fills it in)
//   2  u8   flags: bit 0 = tumbling rider transform follows
//   3  f32  x, y, z
//  15  i16  quaternion x, y, z, w  (x 32767)
//  23  u32  sender clock, ms
//  27  i8   12 animation params (see A_SCALE)
//  39  f32  tumbling rider x, y, z; i16 quaternion x4    (only with flag)
//
// Snapshot from the server: u8 SNAP, u8 count, then the records.

export const SNAP = 1;
export const REC = 39;
export const REC_TUMBLE = 59;
// steer, compF, compR, throttle, brake, preload, superman, airborne,
// pitchRate, speed, whip, wheelie
const A_SCALE = [127, 100, 100, 127, 127, 127, 127, 127, 20, 4, 127, 127];
const Q = 32767;

const i8 = (v) => Math.max(-127, Math.min(127, Math.round(v)));
const i16 = (v) => Math.max(-Q, Math.min(Q, Math.round(v * Q)));

// rider state -> one record (id 0)
export function encodeState(p, q, a, r, ts) {
  const buf = new ArrayBuffer(r ? REC_TUMBLE : REC);
  const d = new DataView(buf);
  d.setUint8(2, r ? 1 : 0);
  for (let i = 0; i < 3; i++) d.setFloat32(3 + i * 4, p[i], true);
  for (let i = 0; i < 4; i++) d.setInt16(15 + i * 2, i16(q[i]), true);
  d.setUint32(23, Math.max(0, Math.round(ts)) >>> 0, true);
  for (let i = 0; i < 12; i++) d.setInt8(27 + i, i8((a[i] || 0) * A_SCALE[i]));
  if (r) {
    for (let i = 0; i < 3; i++) d.setFloat32(39 + i * 4, r[i], true);
    for (let i = 0; i < 4; i++) d.setInt16(51 + i * 2, i16(r[3 + i]), true);
  }
  return new Uint8Array(buf);
}

// a record from a client is accepted only if its size matches its flag and
// every float is finite and in a sane range
export function validRecord(u8) {
  if (u8.length !== REC && u8.length !== REC_TUMBLE) return false;
  const d = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tumble = d.getUint8(2) & 1;
  if (u8.length !== (tumble ? REC_TUMBLE : REC)) return false;
  const ok = (o) => {
    const v = d.getFloat32(o, true);
    return Number.isFinite(v) && Math.abs(v) < 1e6;
  };
  for (let i = 0; i < 3; i++) if (!ok(3 + i * 4)) return false;
  if (tumble) for (let i = 0; i < 3; i++) if (!ok(39 + i * 4)) return false;
  return true;
}

// snapshot (from the server) -> [id, p, q, a, r, z, ts] tuples
export function decodeSnap(buf) {
  const d = new DataView(buf);
  if (d.byteLength < 2 || d.getUint8(0) !== SNAP) return null;
  const n = d.getUint8(1);
  const out = [];
  let o = 2;
  for (let k = 0; k < n && o + REC <= d.byteLength; k++) {
    const id = d.getUint16(o, true);
    const tumble = d.getUint8(o + 2) & 1;
    const p = [0, 1, 2].map((i) => d.getFloat32(o + 3 + i * 4, true));
    const q = [0, 1, 2, 3].map((i) => d.getInt16(o + 15 + i * 2, true) / Q);
    const ts = d.getUint32(o + 23, true);
    const a = A_SCALE.map((s, i) => d.getInt8(o + 27 + i) / s);
    let r = null;
    if (tumble) {
      r = [0, 1, 2].map((i) => d.getFloat32(o + 39 + i * 4, true));
      for (let i = 0; i < 4; i++) r.push(d.getInt16(o + 51 + i * 2, true) / Q);
    }
    out.push([id, p, q, a, r, p[2], ts]);
    o += tumble ? REC_TUMBLE : REC;
  }
  return out;
}
