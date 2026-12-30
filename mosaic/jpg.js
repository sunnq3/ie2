'use strict';
/* Baseline JPEG writer, full-resolution colour (4:4:4), no metadata. It reads the
   unrounded result, so changes smaller than one 8-bit level reach the DCT intact.
   The Huffman table builder is the one from v5/export.js. */
const writeJpeg = (() => {
const ZIG = []; for (let s = 0; s < 15; s++) { const c = []; for (let r = 0; r < 8; r++) if (s - r >= 0 && s - r < 8) c.push(r * 8 + s - r); if (s % 2 === 0) c.reverse(); ZIG.push(...c); }
const LUM = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHR = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...Array(32).fill(99)];
const table = (base, q) => { const s = q < 50 ? 5000 / q : 200 - 2 * q; return base.map(v => Math.max(1, Math.min(255, Math.floor((v * s + 50) / 100)))); };
const COS = Array.from({ length: 64 }, (_, i) => Math.cos((2 * (i & 7) + 1) * (i >> 3) * Math.PI / 16) * (i >> 3 ? .5 : Math.SQRT1_2 / 2));
const mag = v => 32 - Math.clz32(v < 0 ? -v : v);

function huffman(freq) {
  const n = freq.length, f = Array.from(freq); f.push(1);
  const size = new Int32Array(f.length), next = new Int32Array(f.length).fill(-1);
  for (;;) {
    let a = -1, b = -1;
    for (let i = 0; i < f.length; i++) { if (!f[i]) continue; if (a < 0 || f[i] <= f[a]) { b = a; a = i; } else if (b < 0 || f[i] <= f[b]) b = i; }
    if (b < 0) break;
    f[b] += f[a]; f[a] = 0;
    for (let i = b; ; i = next[i]) { size[i]++; if (next[i] < 0) { next[i] = a; break; } }
    for (let i = a; i >= 0; i = next[i]) size[i]++;
  }
  const bits = new Int32Array(64);
  for (const s of size) if (s) bits[s]++;
  for (let i = 63; i > 16; i--) while (bits[i] > 0) { let j = i - 2; while (!bits[j]) j--; bits[i] -= 2; bits[i - 1]++; bits[j + 1] += 2; bits[j]--; }
  let top = 16; while (!bits[top]) top--; bits[top]--;
  const vals = []; for (let L = 1; L < 64; L++) for (let s = 0; s < n; s++) if (size[s] === L) vals.push(s);
  const code = new Int32Array(n), len = new Int32Array(n);
  for (let L = 1, c = 0, k = 0; L <= 16; L++, c <<= 1) for (let i = 0; i < bits[L]; i++, k++) { code[vals[k]] = c++; len[vals[k]] = L; }
  return { bits: Array.from(bits.slice(1, 17)), vals, code, len };
}

// row(y, into): fills RGB values (0..255, fractions kept) for one row
return function (W, H, row, quality, progress) {
  const Wp = Math.ceil(W / 8) * 8, Hp = Math.ceil(H / 8) * 8, q = [table(LUM, quality), table(CHR, quality)];
  const rgb = new Float32Array(W * 3), P = [0, 1, 2].map(() => new Float32Array(Wp * 8)), T = new Float64Array(64), blk = new Int32Array(64);
  function walk(fn, from) {
    for (let y0 = 0; y0 < Hp; y0 += 8) {
      for (let j = 0; j < 8; j++) {
        row(Math.min(H - 1, y0 + j), rgb);
        for (let x = 0, p = j * Wp; x < Wp; x++, p++) {
          const i = Math.min(x, W - 1) * 3, r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
          P[0][p] = .299 * r + .587 * g + .114 * b - 128; P[1][p] = -.168736 * r - .331264 * g + .5 * b; P[2][p] = .5 * r - .418688 * g - .081312 * b;
        }
      }
      for (let bx = 0; bx < Wp; bx += 8) for (let c = 0; c < 3; c++) {
        const S = P[c], Q = q[c ? 1 : 0];
        for (let j = 0; j < 8; j++) {                     // rows, using the even/odd symmetry of the cosines
          const o = j * Wp + bx, a = S[o] + S[o + 7], b = S[o + 1] + S[o + 6], d = S[o + 2] + S[o + 5], e = S[o + 3] + S[o + 4], f = S[o] - S[o + 7], g = S[o + 1] - S[o + 6], h = S[o + 2] - S[o + 5], k = S[o + 3] - S[o + 4];
          for (let u = 0; u < 8; u += 2) { const m = u * 8; T[j * 8 + u] = COS[m] * a + COS[m + 1] * b + COS[m + 2] * d + COS[m + 3] * e; T[j * 8 + u + 1] = COS[m + 8] * f + COS[m + 9] * g + COS[m + 10] * h + COS[m + 11] * k; }
        }
        for (let u = 0; u < 8; u++) {
          const a = T[u] + T[56 + u], b = T[8 + u] + T[48 + u], d = T[16 + u] + T[40 + u], e = T[24 + u] + T[32 + u], f = T[u] - T[56 + u], g = T[8 + u] - T[48 + u], h = T[16 + u] - T[40 + u], k = T[24 + u] - T[32 + u];
          for (let v = 0; v < 8; v += 2) { const m = v * 8, z = m + u; blk[z] = Math.round((COS[m] * a + COS[m + 1] * b + COS[m + 2] * d + COS[m + 3] * e) / Q[z]); blk[z + 8] = Math.round((COS[m + 8] * f + COS[m + 9] * g + COS[m + 10] * h + COS[m + 11] * k) / Q[z + 8]); }
        }
        fn(c);
      }
      if (progress && !(y0 & 127)) progress(from + y0 / Hp / 2);
    }
  }
  const fDC = [new Float64Array(12), new Float64Array(12)], fAC = [new Float64Array(256), new Float64Array(256)];
  let pred = [0, 0, 0];
  const scan = (c, dc, ac) => {                           // one block as DC difference, then run/size symbols
    dc(blk[0] - pred[c]); pred[c] = blk[0];
    let run = 0;
    for (let k = 1; k < 64; k++) { const v = blk[ZIG[k]]; if (!v) { run++; continue; } for (; run > 15; run -= 16) ac(0xF0, 0, 0); const m = mag(v); ac(run << 4 | m, v, m); run = 0; }
    if (run) ac(0, 0, 0);
  };
  walk(c => { const t = c ? 1 : 0; scan(c, d => fDC[t][mag(d)]++, s => fAC[t][s]++); }, 0);
  const hDC = fDC.map(huffman), hAC = fAC.map(huffman);
  let out = new Uint8Array(1 << 20), n = 0, acc = 0, nb = 0;
  const u8 = v => { if (n === out.length) { const o = new Uint8Array(n * 2); o.set(out); out = o; } out[n++] = v; }, u16 = v => { u8(v >> 8 & 255); u8(v & 255); };
  u16(0xFFD8);
  q.forEach((t, i) => { u16(0xFFDB); u16(67); u8(i); ZIG.forEach(z => u8(t[z])); });
  u16(0xFFC0); u16(17); u8(8); u16(H); u16(W); u8(3); [1, 2, 3].forEach(c => { u8(c); u8(0x11); u8(c > 1 ? 1 : 0); });
  [[0, hDC[0]], [0x10, hAC[0]], [1, hDC[1]], [0x11, hAC[1]]].forEach(([k, t]) => { u16(0xFFC4); u16(19 + t.vals.length); u8(k); t.bits.forEach(u8); t.vals.forEach(u8); });
  u16(0xFFDA); u16(12); u8(3); [1, 2, 3].forEach(c => { u8(c); u8(c > 1 ? 0x11 : 0); }); u8(0); u8(63); u8(0);
  const put = (code, len) => { acc = acc << len | code; nb += len; while (nb >= 8) { const v = acc >>> nb - 8 & 255; u8(v); if (v === 255) u8(0); nb -= 8; } acc &= (1 << nb) - 1; };
  const val = (v, m) => { if (m) put(v < 0 ? v + (1 << m) - 1 : v, m); };
  pred = [0, 0, 0];
  walk(c => { const t = c ? 1 : 0; scan(c, d => { const m = mag(d); put(hDC[t].code[m], hDC[t].len[m]); val(d, m); }, (s, v, m) => { put(hAC[t].code[s], hAC[t].len[s]); val(v, m); }); }, .5);
  if (nb) put((1 << 8 - nb) - 1, 8 - nb);
  u16(0xFFD9);
  return out.slice(0, n);
};
})();
