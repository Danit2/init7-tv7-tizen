// A small MPEG-TS sample for the relay tests: PAT + PMT with H.264 video, MP2 (deu), AC-3 5.1 (eng), MP2 tagged
// "nar" with a DVB supplementary audio descriptor (audio description, deu) and DVB subtitles (deu).
'use strict';
function crc32(buf) {
  let crc = 0xffffffff;
  for (const b of buf) { crc ^= b << 24; for (let k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1; }
  return crc >>> 0;
}
function section(tableId, ext, body) {
  const len = 5 + body.length + 4;
  const head = Buffer.from([tableId, 0xb0 | ((len >> 8) & 0x0f), len & 0xff, ext >> 8, ext & 0xff, 0xc1, 0, 0]);
  const sec = Buffer.concat([head, body]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(sec));
  return Buffer.concat([sec, c]);
}
function packet(pid, payload, cc) {
  const p = Buffer.alloc(188, 0xff);
  p[0] = 0x47; p[1] = 0x40 | (pid >> 8); p[2] = pid & 0xff; p[3] = 0x10 | (cc & 0x0f);
  p[4] = 0; payload.copy(p, 5);
  return p;
}
function es(type, pid, desc) {
  const d = Buffer.concat(desc);
  return Buffer.concat([Buffer.from([type, 0xe0 | (pid >> 8), pid & 0xff, 0xf0 | (d.length >> 8), d.length & 0xff]), d]);
}
const iso = (lang, t) => Buffer.from([0x0a, 4, ...Buffer.from(lang, 'latin1'), t || 0]);
function build() {
  const pat = section(0x00, 1, Buffer.from([0x00, 0x01, 0xe1, 0x00]));
  const streams = Buffer.concat([
    es(0x1b, 0x101, []),
    es(0x04, 0x102, [iso('deu')]),
    es(0x06, 0x103, [Buffer.from([0x6a, 2, 0x80, 0x05]), iso('eng')]),
    es(0x03, 0x104, [iso('nar'), Buffer.from([0x7f, 5, 0x06, (1 << 2) | 0x01, ...Buffer.from('deu')])]),
    es(0x06, 0x105, [Buffer.from([0x59, 8, ...Buffer.from('deu'), 0x10, 0, 1, 0, 1])]),
  ]);
  const pmtBody = Buffer.concat([Buffer.from([0xe1, 0x01, 0xf0, 0x00]), streams]);
  const pmt = section(0x02, 1, pmtBody);
  const pkts = [packet(0, pat, 0), packet(0x100, pmt, 0)];
  for (let i = 0; i < 5; i++) { const v = Buffer.alloc(188, 0); v[0] = 0x47; v[1] = 0x01; v[2] = 0x01; v[3] = 0x10; pkts.push(v); }
  return Buffer.concat(pkts);
}
module.exports = { build, crc32 };
