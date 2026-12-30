'use strict';
/* Holds the photo at full size, splits it into pieces and works one small change into
   each. Everything is measured in real photo pixels and in levels (0..255). Results are
   kept in 1/256 levels, so nothing is rounded until the file is written.
   Loaded by the page (names and layout) and run as a worker (pixels). */
const FAMILIES = [
  { id: 'shift', name: 'Colour channel shift', fx: [['blue', 'Blue channel'], ['red', 'Red channel'], ['green', 'Green channel'], ['ca', 'Red and blue apart'], ['free', 'All three']] },
  { id: 'grain', name: 'Grain', fx: [['mono', 'Film grain'], ['soft', 'Soft grain'], ['dye', 'Colour film grain']] },
  { id: 'noise', name: 'Noise', fx: [['sensor', 'Sensor noise'], ['read', 'Shadow noise'], ['chroma', 'Colour-only noise']] },
  { id: 'dither', name: 'Dither', fx: [['bluen', 'Blue-noise dither'], ['diffuse', 'Error diffusion'], ['ordered', 'Ordered dither']] }
];
const FX = { none: { name: 'No change', family: null } };
for (const f of FAMILIES) for (const [id, name] of f.fx) FX[id] = { name, family: f.id };

function rng(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ---------- piece layout ---------- */
function layout(shape, n, seed, w, h) {
  const cells = shape === 'triangle' ? n / 2 : n, tall = shape === 'hex' ? 1 / .866 : 1;
  const cols = Math.max(1, Math.round(Math.sqrt(cells * w / h / tall))), rows = Math.max(1, Math.ceil(cells / cols));
  return { shape, cols, rows, seed, stride: shape === 'brick' ? cols + 1 : cols, total: shape === 'triangle' ? cols * rows * 2 : shape === 'brick' ? cols * rows + (rows >> 1) : cols * rows };
}
function pieceMap({ shape, cols, rows, seed }, w, h) {
  const out = new Uint16Array(w * h), cw = w / cols, ch = h / rows, voronoi = shape === 'hex' || shape === 'shard';
  const sx = new Float32Array(cols * rows), sy = new Float32Array(cols * rows), rnd = rng(seed);
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) { sx[k] = shape === 'shard' ? i + .08 + .84 * rnd() : i + (j & 1 ? .75 : .25); sy[k] = shape === 'shard' ? j + .08 + .84 * rnd() : j + .5; }
  for (let y = 0, p = 0; y < h; y++) {
    const v = (y + .5) / ch, j = Math.min(rows - 1, v | 0), b0 = Math.max(0, j - 2), b1 = Math.min(rows - 1, j + 2);
    for (let x = 0; x < w; x++, p++) {
      const u = (x + .5) / cw, i = Math.min(cols - 1, u | 0);
      if (voronoi) {
        let best = 1e18, id = 0;
        for (let b = b0; b <= b1; b++) for (let a = Math.max(0, i - 2), e = Math.min(cols - 1, i + 2); a <= e; a++) { const k = b * cols + a, dx = (sx[k] - u) * cw, dy = (sy[k] - v) * ch, d = dx * dx + dy * dy; if (d < best) { best = d; id = k; } }
        out[p] = id;
      } else if (shape === 'triangle') { const a = u - i, b = v - j; out[p] = (j * cols + i) * 2 + ((i + j) & 1 ? (a + b > 1 ? 1 : 0) : (a > b ? 1 : 0)); }
      else if (shape === 'brick') out[p] = j * cols + (j >> 1) + (j & 1 ? Math.min(cols, (u + .5) | 0) : i);
      else out[p] = j * cols + i;
    }
  }
  return out;
}

const Engine = reply => {
let W = 0, H = 0, src, out, map, box, own, dirty, recipes = [], keys = [], chosen, soft = 8, view = null, repaint = false, queued = false, paintMs = 20, stats = [];

/* ---------- building blocks ---------- */
function gauss(rnd, n) {                                  // n independent normal values
  const a = new Float32Array(n);
  for (let i = 0; i < n; i += 2) { const r = Math.sqrt(-2 * Math.log(1 - rnd())), t = 6.283185307 * rnd(); a[i] = r * Math.cos(t); if (i + 1 < n) a[i + 1] = r * Math.sin(t); }
  return a;
}
function grainField(rnd, w, h, size) {                    // noise clumped to `size` pixels, still with a spread of exactly 1
  const s = size / 2.355, m = Math.max(1, Math.ceil(s * 3)), k = [];
  for (let i = -m; i <= m; i++) k.push(Math.exp(-i * i / (2 * s * s)));
  const e = Math.sqrt(k.reduce((a, v) => a + v * v, 0)); k.forEach((v, i) => { k[i] = v / e; });
  const L = 2 * m + 1, w2 = w + 2 * m, a = gauss(rnd, w2 * (h + 2 * m)), t = new Float32Array(w * (h + 2 * m)), o = new Float32Array(w * h);
  for (let y = 0; y < h + 2 * m; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = 0, p = y * w2 + x; i < L; i++) v += k[i] * a[p + i]; t[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = 0, p = y * w + x; i < L; i++, p += w) v += k[i] * t[p]; o[y * w + x] = v; }
  return o;
}
// Film grain sits in the mid-tones and fades out towards clean black and white.
const FILM = Float32Array.from({ length: 256 }, (_, i) => { const u = (i / 255) ** .8; return Math.sqrt(4 * u * (1 - u)); });
// Light arrives in random amounts: spread grows with the root of linear light, plus a small fixed floor. As seen after the sRGB curve.
const LIGHT = (() => {
  const lin = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, f = i => { const v = i / 255, d = (lin(Math.min(1, v + .002)) - lin(Math.max(0, v - .002))) / (Math.min(1, v + .002) - Math.max(0, v - .002)); return Math.sqrt(lin(v) + .0015) / d; }, mid = f(118);
  return Float32Array.from({ length: 256 }, (_, i) => Math.min(1.6, f(i) / mid) * Math.min(1, i / 10) * Math.min(1, (255 - i) / 6));
})();
const SHADOW = Float32Array.from({ length: 256 }, (_, i) => (.12 + 1.3 * (1 - i / 255) ** 2) * Math.min(1, i / 8));

let mask = null;
function blueNoise() {                                    // 64 x 64 void-and-cluster threshold map
  if (mask) return mask;
  const N = 64, n = N * N, e = new Float32Array(n), on = new Uint8Array(n), rank = new Float32Array(n), rnd = rng(7), g = new Float32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = Math.min(x, N - x), b = Math.min(y, N - y); g[y * N + x] = Math.exp(-(a * a + b * b) / 4.5); }
  const add = (p, s) => { const px = p % N, py = p / N | 0; for (let y = 0, q = 0; y < N; y++) { const r = (y - py & 63) * N; for (let x = 0; x < N; x++, q++) e[q] += s * g[r + (x - px & 63)]; } };
  const pick = (set, sign) => { let b = -1, v = -1e9; for (let i = 0; i < n; i++) if (on[i] === set && e[i] * sign > v) { v = e[i] * sign; b = i; } return b; };
  const first = 400;
  for (let k = 0; k < first;) { const p = rnd() * n | 0; if (!on[p]) { on[p] = 1; add(p, 1); k++; } }
  for (let t = 0; t < 2000; t++) { const c = pick(1, 1); on[c] = 0; add(c, -1); const v = pick(0, -1); on[v] = 1; add(v, 1); if (v === c) break; }
  const e0 = e.slice(), on0 = on.slice();
  for (let k = first - 1; k >= 0; k--) { const c = pick(1, 1); on[c] = 0; add(c, -1); rank[c] = k; }
  e.set(e0); on.set(on0);
  for (let k = first; k < n; k++) { const v = pick(0, -1); on[v] = 1; add(v, 1); rank[v] = k; }
  return mask = rank.map(v => (v + .5) / n);
}
const BAYER = Float32Array.from({ length: 64 }, (_, i) => { let x = i & 7, y = i >> 3, v = 0; for (let b = 0; b < 3; b++) v = v << 2 | ((x >> b ^ y >> b) & 1) << 1 | y >> b & 1; return (v + .5) / 64; });

/* Move one channel by (dx, dy), fractions included. An 8 x 8 Lanczos filter rebuilds the
   channel between its samples, so it moves without going soft the way plain blending does. */
function taps(d) {
  const i0 = Math.floor(-d), f = -d - i0, k = [];
  for (let i = -3; i <= 4; i++) { const t = (i - f) * Math.PI; k.push(Math.abs(t) < 1e-6 ? 1 : 4 * Math.sin(t) * Math.sin(t / 4) / (t * t)); }
  const s = k.reduce((a, v) => a + v, 0);
  return { i0, k: k.map(v => v / s) };
}
function moved(c, dx, dy, x0, y0, w, h) {
  const X = taps(dx), Y = taps(dy), t = new Float32Array(w * (h + 7)), o = new Float32Array(w * h), kx = X.k, ky = Y.k;
  for (let j = 0; j < h + 7; j++) {
    const r = Math.max(0, Math.min(H - 1, y0 + j - 3 + Y.i0)) * W;
    for (let i = 0; i < w; i++) {
      const s = x0 + i + X.i0 - 3; let v = 0;
      if (s >= 0 && s + 7 < W) for (let m = 0, p = (r + s) * 3 + c; m < 8; m++, p += 3) v += kx[m] * src[p];
      else for (let m = 0; m < 8; m++) v += kx[m] * src[(r + Math.max(0, Math.min(W - 1, s + m))) * 3 + c];
      t[j * w + i] = v;
    }
  }
  for (let j = 0; j < h; j++) {
    const ya = Math.max(0, Math.min(H - 1, y0 + j + Y.i0)) * W, yb = Math.max(0, Math.min(H - 1, y0 + j + Y.i0 + 1)) * W;
    for (let i = 0; i < w; i++) {
      let v = 0; for (let m = 0, p = j * w + i; m < 8; m++, p += w) v += ky[m] * t[p];
      // Hold back halos beside hard edges: stay near the four pixels it lies between.
      const xa = Math.max(0, Math.min(W - 1, x0 + i + X.i0)), xb = Math.max(0, Math.min(W - 1, x0 + i + X.i0 + 1));
      const a = src[(ya + xa) * 3 + c], b = src[(ya + xb) * 3 + c], d = src[(yb + xa) * 3 + c], e = src[(yb + xb) * 3 + c];
      const lo = Math.min(a, b, d, e), hi = Math.max(a, b, d, e), g = (hi - lo) * .25 + .75;
      o[j * w + i] = v < lo - g ? lo - g : v > hi + g ? hi + g : v;
    }
  }
  return o;
}

/* ---------- one piece ---------- */
function work(i) {
  const r = recipes[i], q = i * 4, own1 = box[q + 2] >= 0;
  dirty[i] = 0;
  if (!own1 || !r) return;
  // One extra pixel round the piece shows where its neighbours start; the photo's own edge is not a border.
  const x0 = Math.max(0, box[q] - 1), y0 = Math.max(0, box[q + 1] - 1), w = Math.min(W - 1, box[q + 2] + 1) - x0 + 1, h = Math.min(H - 1, box[q + 3] + 1) - y0 + 1, n = w * h;
  const F = [null, null, null], at = p => ((y0 + (p / w | 0)) * W + x0 + p % w) * 3, rnd = rng(r.seed);
  const each = fn => { for (let y = 0, p = 0; y < h; y++) for (let x = 0, s = ((y0 + y) * W + x0) * 3; x < w; x++, p++, s += 3) fn(p, s, x, y); };
  const blank = () => { for (let c = 0; c < 3; c++) F[c] = new Float32Array(n); };
  if (FX[r.fx].family === 'shift') { ['r', 'g', 'b'].forEach((k, c) => { if (r[k] && (r[k][0] || r[k][1])) F[c] = moved(c, r[k][0], r[k][1], x0, y0, w, h); }); }
  else if (r.fx === 'mono' || r.fx === 'soft') {
    const g = grainField(rnd, w, h, r.size); blank();
    each((p, s) => { const d = g[p] * r.sigma * FILM[(src[s] * 77 + src[s + 1] * 150 + src[s + 2] * 29) >> 8]; F[0][p] = src[s] + d; F[1][p] = src[s + 1] + d; F[2][p] = src[s + 2] + d; });
  } else if (r.fx === 'dye') {                            // three emulsion layers: partly shared, partly their own
    const g = [0, 1, 2, 3].map(() => grainField(rnd, w, h, r.size)); blank();
    each((p, s) => { for (let c = 0; c < 3; c++) F[c][p] = src[s + c] + (g[3][p] * .7 + g[c][p] * .714) * r.sigma * FILM[src[s + c]]; });
  } else if (r.fx === 'sensor') {
    const g = [0, 1, 2].map(() => gauss(rnd, n)), gain = [1.15, .8, 1.3]; blank();
    each((p, s) => { for (let c = 0; c < 3; c++) F[c][p] = src[s + c] + g[c][p] * r.sigma * gain[c] * LIGHT[src[s + c]]; });
  } else if (r.fx === 'read') {
    const g = gauss(rnd, n); blank();
    each((p, s) => { const d = g[p] * r.sigma * SHADOW[(src[s] * 77 + src[s + 1] * 150 + src[s + 2] * 29) >> 8]; for (let c = 0; c < 3; c++) F[c][p] = src[s + c] + d; });
  } else if (r.fx === 'chroma') {                         // green cancels red and blue, so brightness stays put
    const a = grainField(rnd, w, h, 1.6), b = grainField(rnd, w, h, 1.6); blank();
    each((p, s) => { const t = r.sigma * FILM[(src[s] * 77 + src[s + 1] * 150 + src[s + 2] * 29) >> 8], u = a[p] * t, v = b[p] * t; F[0][p] = src[s] + u; F[2][p] = src[s + 2] + v; F[1][p] = src[s + 1] - (.299 * u + .114 * v) / .587; });
  } else if (r.fx === 'bluen' || r.fx === 'ordered') {
    const k = r.step, m = r.fx === 'bluen' ? blueNoise() : BAYER, N = r.fx === 'bluen' ? 63 : 7, S = N + 1, ox = rnd() * S | 0, oy = rnd() * S | 0; blank();
    each((p, s, x, y) => { for (let c = 0; c < 3; c++) F[c][p] = Math.min(255, k * Math.floor(src[s + c] / k + m[(y + oy + c * 23 & N) * S + (x + ox + c * 37 & N)])); });
  } else if (r.fx === 'diffuse') {
    const k = r.step; blank();
    for (let c = 0; c < 3; c++) {
      let a = new Float32Array(w + 2), b = new Float32Array(w + 2);
      for (let y = 0; y < h; y++) {
        const dir = y & 1 ? -1 : 1;
        for (let j = 0, x = dir > 0 ? 0 : w - 1; j < w; j++, x += dir) {
          const p = y * w + x, v = src[at(p) + c] + a[x + 1], z = Math.max(0, Math.min(255, k * Math.round(v / k))), e = Math.max(-k, Math.min(k, v - z));
          F[c][p] = z; a[x + 1 + dir] += e * .4375; b[x + 1 - dir] += e * .1875; b[x + 1] += e * .3125; b[x + 1 + dir] += e * .0625;
        }
        [a, b] = [b, a]; b.fill(0);
      }
    }
  }
  // Distance to the nearest neighbouring piece: the change eases in over `edge` pixels, so there is no seam.
  const d = new Float32Array(n).fill(1e6), edge = Math.min(soft, Math.min(w, h) / 4);
  each((p, s) => { if (map[s / 3] !== i) d[p] = 0; });
  if (edge > 0) {
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) { let v = d[p]; if (x && d[p - 1] + 1 < v) v = d[p - 1] + 1; if (y) { if (d[p - w] + 1 < v) v = d[p - w] + 1; if (x && d[p - w - 1] + 1.414 < v) v = d[p - w - 1] + 1.414; if (x < w - 1 && d[p - w + 1] + 1.414 < v) v = d[p - w + 1] + 1.414; } d[p] = v; }
    for (let y = h - 1, p = n - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, p--) { let v = d[p]; if (x < w - 1 && d[p + 1] + 1 < v) v = d[p + 1] + 1; if (y < h - 1) { if (d[p + w] + 1 < v) v = d[p + w] + 1; if (x && d[p + w - 1] + 1.414 < v) v = d[p + w - 1] + 1.414; if (x < w - 1 && d[p + w + 1] + 1.414 < v) v = d[p + w + 1] + 1.414; } d[p] = v; }
  }
  let sum = 0, top = 0, cnt = 0;
  each((p, s) => {
    if (!d[p]) return;
    let k = 1; if (edge > 0 && d[p] < edge + .5) { k = (d[p] - .5) / edge; k = k * k * (3 - 2 * k); }
    for (let c = 0; c < 3; c++) {
      const a = src[s + c], v = F[c] ? Math.max(0, Math.min(255, a + (F[c][p] - a) * k)) : a, e = Math.abs(v - a);
      out[s + c] = v * 256 + .5; sum += e; if (e > top) top = e;
    }
    cnt += 3;
  });
  stats.push([i, sum / cnt, top]);
}

/* ---------- photo, layout, recipes ---------- */
function measure() {                                      // piece boxes, and how noisy the photo already is in each
  const n = own.length, bag = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) { box[i * 4] = W; box[i * 4 + 1] = H; box[i * 4 + 2] = box[i * 4 + 3] = -1; }
  const Y = (x, y) => { const s = (y * W + x) * 3; return .299 * src[s] + .587 * src[s + 1] + .114 * src[s + 2]; };
  const every = Math.max(1, Math.round(Math.sqrt(W * H / n / 900)));
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
    const q = map[p] * 4;
    if (x < box[q]) box[q] = x; if (y < box[q + 1]) box[q + 1] = y; if (x > box[q + 2]) box[q + 2] = x; box[q + 3] = y;
    if (y % every === 0 && x % every === 0 && x && y && x < W - 1 && y < H - 1)
      bag[map[p]].push(Math.abs(4 * Y(x, y) - 2 * (Y(x - 1, y) + Y(x + 1, y) + Y(x, y - 1) + Y(x, y + 1)) + Y(x - 1, y - 1) + Y(x + 1, y - 1) + Y(x - 1, y + 1) + Y(x + 1, y + 1)) / 6);
  }
  bag.forEach((b, i) => { b.sort((u, v) => u - v); own[i] = b.length ? b[b.length >> 1] / .6745 : 1; });
}

/* ---------- screen ---------- */
function paint() {
  const t0 = performance.now(), { w, h, x: ox, y: oy, z, mode } = view, o = new Uint8ClampedArray(w * h * 4), d = new Uint32Array(o.buffer), ids = new Int32Array(w).fill(-1), prev = new Int32Array(w).fill(-1);
  const k = z < 1 && mode !== 'diff' ? Math.min(3, Math.ceil(1 / z)) : 1, lines = view.lines, any = chosen && chosen.some(v => v), picked = id => id >= 0 && chosen[id] === 1;
  const px = new Int32Array(w * k); for (let i = 0; i < w * k; i++) px[i] = Math.floor(ox + (i + .5) / k / z);
  for (let y = 0; y < h; y++) {
    const cy = Math.floor(oy + (y + .5) / z);
    for (let x = 0, q = y * w * 4; x < w; x++, q += 4) {
      const cx = px[x * k + (k >> 1)], id = cx >= 0 && cy >= 0 && cx < W && cy < H ? map[cy * W + cx] : -1;
      ids[x] = id;
      if (id < 0) continue;
      let r = 0, g = 0, b = 0;
      if (mode === 'diff') { const s = (cy * W + cx) * 3; r = 128 + (out[s] / 256 - src[s]) * 20; g = 128 + (out[s + 1] / 256 - src[s + 1]) * 20; b = 128 + (out[s + 2] / 256 - src[s + 2]) * 20; }
      else {
        const a = mode === 'orig' ? src : out, f = (mode === 'orig' ? 1 : 1 / 256) / (k * k);
        for (let j = 0; j < k; j++) { const yy = Math.max(0, Math.min(H - 1, Math.floor(oy + (y + (j + .5) / k) / z))) * W; for (let i = 0; i < k; i++) { const s = (yy + Math.max(0, Math.min(W - 1, px[x * k + i]))) * 3; r += a[s]; g += a[s + 1]; b += a[s + 2]; } }
        r *= f; g *= f; b *= f;
      }
      o[q] = r; o[q + 1] = g; o[q + 2] = b; o[q + 3] = 255;
    }
    if (lines || any) for (let x = 0, p = y * w; x < w; x++, p++) {
      const id = ids[x], l = x ? ids[x - 1] : id, u = y ? prev[x] : id;
      if (id !== l || id !== u) {
        if (any && (picked(id) !== picked(l) || picked(id) !== picked(u))) { d[p] = 0xFF4AE1FF; if (x && picked(id) !== picked(l)) d[p - 1] = 0xFF26100B; if (y && picked(id) !== picked(u)) d[p - w] = 0xFF26100B; }
        else if (lines && id >= 0) d[p] = 0xFFFFFFFF;
      }
    }
    prev.set(ids);
  }
  paintMs = performance.now() - t0;
  let left = 0; for (const v of dirty) left += v;
  reply({ type: 'frame', w, h, px: o, left, stats: stats.splice(0) }, [o.buffer]);
}
const seen = i => { const q = i * 4, z = view.z; return box[q] < view.x + view.w / z && box[q + 2] > view.x && box[q + 1] < view.y + view.h / z && box[q + 3] > view.y; };
function queue() { if (!queued) { queued = true; setTimeout(tick, 0); } }
function tick() {
  queued = false;
  if (!map || !recipes.length || !view) return;
  const end = performance.now() + Math.max(40, paintMs * 1.5); let hit = false, rest = 0;
  for (const near of [true, false]) for (let i = 0; i < dirty.length; i++) if (dirty[i] && (!near || seen(i))) { if (performance.now() > end) { rest++; continue; } if (near) hit = true; work(i); }
  if (hit || repaint || !rest) { repaint = false; paint(); }
  if (rest) queue();
}

return m => {
  try {
    if (m.type === 'open') { W = m.w; H = m.h; map = null; recipes = []; keys = []; src = out = null; src = new Uint8Array(W * H * 3); }
    else if (m.type === 'strip') for (let i = 0, o = m.y * W * 3, a = m.px; i < a.length; i += 4) { src[o++] = a[i]; src[o++] = a[i + 1]; src[o++] = a[i + 2]; }
    else if (m.type === 'layout') {
      if (!out) out = new Uint16Array(W * H * 3);
      for (let i = 0; i < out.length; i++) out[i] = src[i] * 256;
      map = pieceMap(m.layout, W, H); const n = m.layout.total;
      box = new Int32Array(n * 4); own = new Float32Array(n); dirty = new Uint8Array(n); chosen = new Uint8Array(n); recipes = []; keys = []; stats = [];
      measure(); reply({ type: 'laid', key: m.key, own: own.slice() });
    }
    else if (m.type === 'recipes') { if (!own || m.list.length !== own.length) return; if (m.soft !== soft) { soft = m.soft; keys = []; } m.list.forEach((r, i) => { const k = JSON.stringify(r); if (k !== keys[i]) { keys[i] = k; recipes[i] = r; dirty[i] = 1; } }); repaint = true; queue(); }
    else if (m.type === 'view') { view = m.view; if (chosen) { chosen.fill(0); for (const i of m.sel) if (i < chosen.length) chosen[i] = 1; } repaint = true; queue(); }
    else if (m.type === 'pick') { const x = Math.floor(m.x), y = Math.floor(m.y); reply({ type: 'picked', id: map && x >= 0 && y >= 0 && x < W && y < H ? map[y * W + x] : -1, how: m.how }); }
    else if (m.type === 'export') {
      const n = dirty.length;
      for (let i = 0; i < n; i++) { if (dirty[i]) work(i); if (!(i & 15)) reply({ type: 'progress', v: i / n * .4 }); }
      const bytes = writeJpeg(W, H, (y, row) => { for (let i = 0, p = y * W * 3; i < row.length; i++, p++) row[i] = out[p] / 256; }, m.quality, v => reply({ type: 'progress', v: .4 + v * .6 }));
      reply({ type: 'file', bytes }, [bytes.buffer]); repaint = true; queue();
    }
  } catch (e) { reply({ type: 'error', during: m.type, message: String(e && e.message || e) }); }
};
};
if (typeof document === 'undefined') { importScripts('jpg.js?v=3'); const run = Engine((m, t) => postMessage(m, t || [])); onmessage = e => run(e.data); }
