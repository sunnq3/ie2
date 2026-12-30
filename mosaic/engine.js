'use strict';
/* Splits an image into pieces and runs one effect inside each. Used by the page
   (piece map) and, as a worker, for the pixel work. Sizes are in units of
   1/1400 of the long side, so the full-size export looks like the preview. */
const FAMILIES = [
  { id: 'grain', name: 'Grain', fx: [['film', 'Film grain'], ['coarse', 'Coarse grain'], ['cgrain', 'Colour grain'], ['shadow', 'Shadow grain']] },
  { id: 'shift', name: 'Colour channel shift', fx: [['rgb', 'RGB split'], ['red', 'Red shift'], ['green', 'Green shift'], ['blue', 'Blue shift'], ['swap', 'Channel swap']] },
  { id: 'noise', name: 'Noise', fx: [['static', 'Colour static'], ['grey', 'Grey static'], ['salt', 'Salt and pepper'], ['lines', 'Line noise']] },
  { id: 'dither', name: 'Dither', fx: [['bayer', 'Ordered dither'], ['diffuse', 'Error diffusion'], ['scatter', 'Scatter dither'], ['duo', 'Two-tone dither'], ['dots', 'Halftone dots']] }
];
const FX = {};
for (const f of FAMILIES) for (const [id, name] of f.fx) FX[id] = { name, family: f.id };
FX.none = { name: 'No effect', family: null };

function hash(x, y, s) {                                  // 0..1, same for the same input
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245); h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const bell = (x, y, s) => hash(x, y, s) + hash(x, y, s + 7919) - 1;    // -1..1, centred
function smooth(x, y, s) {                                // the same noise, blended between cells
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
  return (bell(i, j, s) * (1 - u) + bell(i + 1, j, s) * u) * (1 - v) + (bell(i, j + 1, s) * (1 - u) + bell(i + 1, j + 1, s) * u) * v;
}
const luma = (r, g, b) => (.299 * r + .587 * g + .114 * b) / 255;

/* ---------- piece layout ---------- */
function layout(shape, n, seed, w, h) {
  const cells = shape === 'triangle' ? n / 2 : n, tall = shape === 'hex' ? 1 / .866 : 1;
  const cols = Math.max(1, Math.round(Math.sqrt(cells * w / h / tall))), rows = Math.max(1, Math.ceil(cells / cols));
  const stride = shape === 'brick' ? cols + 1 : cols;
  const total = shape === 'triangle' ? cols * rows * 2 : shape === 'brick' ? cols * rows + (rows >> 1) : cols * rows;
  return { shape, cols, rows, stride, total, seed };
}
function pieceMap(L, w, h) {
  const { shape, cols, rows, seed } = L, out = new Uint16Array(w * h);
  const cw = w / cols, ch = h / rows, voronoi = shape === 'hex' || shape === 'shard';
  let sx, sy;
  if (voronoi) {
    sx = new Float32Array(cols * rows); sy = new Float32Array(cols * rows);
    for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) {
      const s = shape === 'shard';
      sx[k] = s ? i + .08 + .84 * hash(i, j, seed) : i + (j & 1 ? .75 : .25);
      sy[k] = s ? j + .08 + .84 * hash(i, j, seed + 1) : j + .5;
    }
  }
  for (let y = 0, p = 0; y < h; y++) {
    const v = (y + .5) / ch, j = Math.min(rows - 1, v | 0);
    for (let x = 0; x < w; x++, p++) {
      const u = (x + .5) / cw, i = Math.min(cols - 1, u | 0);
      if (voronoi) {
        let best = 1e18, id = 0;
        for (let b = Math.max(0, j - 2); b <= Math.min(rows - 1, j + 2); b++) for (let a = Math.max(0, i - 2); a <= Math.min(cols - 1, i + 2); a++) {
          const k = b * cols + a, dx = (sx[k] - u) * cw, dy = (sy[k] - v) * ch, d = dx * dx + dy * dy;
          if (d < best) { best = d; id = k; }
        }
        out[p] = id;
      } else if (shape === 'triangle') {
        const a = u - i, b = v - j;                       // the cut alternates direction
        out[p] = (j * cols + i) * 2 + ((i + j) & 1 ? (a + b > 1 ? 1 : 0) : (a > b ? 1 : 0));
      } else if (shape === 'brick' && j & 1) out[p] = j * cols + (j >> 1) + Math.min(cols, (u + .5) | 0);
      else out[p] = shape === 'brick' ? j * cols + (j >> 1) + i : j * cols + i;
    }
  }
  return out;
}

/* ---------- effects: all tuned to stay subtle. Strength 1 is a gentle but visible change
   (about 5 to 10 levels out of 255 on average), .25 is close to unnoticeable.
   Each returns a function that writes one pixel into R, G, B ---------- */
let R = 0, G = 0, B = 0;
const BAYER = (() => { let m = [[0]]; for (let n = 1; n < 8; n *= 2) { const o = []; for (let y = 0; y < n * 2; y++) { o.push([]); for (let x = 0; x < n * 2; x++) o[y].push(4 * m[y % n][x % n] + [[0, 2], [3, 1]][y / n | 0][x / n | 0]); } m = o; } return new Float32Array(m.flat().map(v => (v + .5) / 64)); })();

function makeEffect(id, a, seed, S) {
  const { px, w, h, u, box } = S;
  let k = 0;
  const rnd = (lo, hi) => lo + (hi - lo) * hash(k++, 17, seed);
  const at = (x, y) => ((y < 0 ? 0 : y >= h ? h - 1 : y | 0) * w + (x < 0 ? 0 : x >= w ? w - 1 : x | 0)) * 4;
  const src = (x, y) => { const p = (y * w + x) * 4; R = px[p]; G = px[p + 1]; B = px[p + 2]; };
  const cell = (lo, hi) => Math.max(1, Math.round(rnd(lo, hi)) * u);
  const flip = () => rnd(0, 1) < .5 ? -1 : 1;
  const levels = Math.round(7 - Math.min(1, a) * 2), wash = a * (id === 'duo' ? .12 : id === 'dots' ? .15 : .36);   // dithers are laid over the photo at low opacity
  const near = d => Math.sign(d) * Math.max(a ? Math.round(u) : 0, Math.abs(Math.round(d)));                        // move at least one preview pixel
  const quant = (v, t) => Math.max(0, Math.min(levels - 1, Math.floor(v / 255 * (levels - 1) + t))) * 255 / (levels - 1);
  switch (id) {
    case 'film': case 'coarse': case 'shadow': {
      const z = Math.max(1, u * (id === 'coarse' ? rnd(1.8, 2.8) : rnd(1, 1.5))), g = a * (id === 'shadow' ? 64 : id === 'coarse' ? 30 : 42);
      return (x, y) => { src(x, y); const l = luma(R, G, B), n = smooth(x / z, y / z, seed) * g * (id === 'shadow' ? (1 - l) ** 2 : .35 + 2.6 * l * (1 - l)); R += n; G += n; B += n; };
    }
    case 'cgrain': {
      const z = Math.max(1, u * rnd(1, 2)), g = a * 36;
      return (x, y) => { src(x, y); R += smooth(x / z, y / z, seed) * g; G += smooth(x / z, y / z, seed + 1) * g; B += smooth(x / z, y / z, seed + 2) * g; };
    }
    case 'rgb': {
      const t = rnd(0, 6.283), d = a * 5 * u, wide = Math.abs(Math.cos(t)) > .5, dx = wide ? near(Math.cos(t) * d) : 0, dy = wide ? Math.round(Math.sin(t) * d) : near(Math.sin(t) * d), v = flip() * a * rnd(4, 9);   // levels move too, so flat areas change
      return (x, y) => { src(x, y); R = px[at(x + dx, y + dy)] + v; B = px[at(x - dx, y - dy) + 2] - v; };
    }
    case 'red': case 'green': case 'blue': {
      const t = rnd(0, 6.283), d = a * 7 * u, wide = Math.abs(Math.cos(t)) > .5, dx = wide ? near(Math.cos(t) * d) : 0, dy = wide ? Math.round(Math.sin(t) * d) : near(Math.sin(t) * d), v = flip() * a * rnd(7, 14);
      return (x, y) => { src(x, y); const p = at(x + dx, y + dy); if (id === 'red') R = px[p] + v; else if (id === 'green') G = px[p + 1] + v; else B = px[p + 2] + v; };
    }
    case 'swap': {
      const o = [[0, 2, 1], [1, 0, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1]][rnd(0, 4.999) | 0], m = a * .13;
      return (x, y) => { const p = (y * w + x) * 4; R = px[p] + (px[p + o[0]] - px[p]) * m; G = px[p + 1] + (px[p + o[1]] - px[p + 1]) * m; B = px[p + 2] + (px[p + o[2]] - px[p + 2]) * m; };
    }
    case 'static': case 'grey': {
      const c = cell(.6, 2.2), g = a * 40;
      return (x, y) => {
        src(x, y); const i = x / c | 0, j = y / c | 0, n = (hash(i, j, seed) - .5) * g;
        R += n; G += id === 'grey' ? n : (hash(i, j, seed + 1) - .5) * g; B += id === 'grey' ? n : (hash(i, j, seed + 2) - .5) * g;
      };
    }
    case 'salt': {
      const c = cell(.6, 2.2), q = a * .12, m = .1 + a * .25;
      return (x, y) => { src(x, y); const n = hash(x / c | 0, y / c | 0, seed); if (n < q) { const v = n < q / 2 ? 0 : 255; R += (v - R) * m; G += (v - G) * m; B += (v - B) * m; } };
    }
    case 'lines': {
      const c = cell(.6, 2.4), g = a * 24, d = a * 2.2 * u, up = rnd(0, 1) < .35;
      return (x, y) => {
        const l = (up ? x : y) / c | 0, o = Math.round(bell(l, 3, seed) * d), p = up ? at(x, y + o) : at(x + o, y), n = (hash(l, 9, seed) - .5) * g;
        R = px[p] + n; G = px[p + 1] + n; B = px[p + 2] + n;
      };
    }
    case 'bayer': case 'scatter': {
      const c = cell(.6, 2.4);
      return (x, y) => {
        const i = x / c | 0, j = y / c | 0, p = at((i + .5) * c, (j + .5) * c), t = id === 'bayer' ? BAYER[(j & 7) * 8 + (i & 7)] : hash(i, j, seed);
        const r = quant(px[p], t), g = quant(px[p + 1], t), b = quant(px[p + 2], t);
        src(x, y); R += (r - R) * wash; G += (g - G) * wash; B += (b - B) * wash;
      };
    }
    case 'duo': {
      const c = cell(.6, 2.4); let r = 0, g = 0, b = 0, n = 0, lum = 0;
      for (let y = box[1]; y <= box[3]; y += 4) for (let x = box[0]; x <= box[2]; x += 4) { const p = (y * w + x) * 4; r += px[p]; g += px[p + 1]; b += px[p + 2]; n++; }
      r /= n; g /= n; b /= n; lum = luma(r, g, b);
      const dark = v => v * .22, light = v => v + (255 - v) * .78;
      return (x, y) => {
        const i = x / c | 0, j = y / c | 0, p = at((i + .5) * c, (j + .5) * c);
        const on = .5 + (luma(px[p], px[p + 1], px[p + 2]) - lum) * 1.6 > BAYER[(j & 7) * 8 + (i & 7)];
        src(x, y); R += ((on ? light(r) : dark(r)) - R) * wash; G += ((on ? light(g) : dark(g)) - G) * wash; B += ((on ? light(b) : dark(b)) - B) * wash;
      };
    }
    case 'diffuse': {                                     // Floyd–Steinberg over the piece's own box
      const c = cell(.6, 2.4), x0 = box[0] / c | 0, y0 = box[1] / c | 0, W = (box[2] / c | 0) - x0 + 1, H = (box[3] / c | 0) - y0 + 1, e = new Float32Array(W * H * 3);
      for (let j = 0, q = 0; j < H; j++) for (let i = 0; i < W; i++) { const p = at((x0 + i + .5) * c, (y0 + j + .5) * c); e[q++] = px[p]; e[q++] = px[p + 1]; e[q++] = px[p + 2]; }
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) for (let m = 0; m < 3; m++) {
        const q = (j * W + i) * 3 + m, v = quant(e[q], .5), d = e[q] - v; e[q] = v;
        if (i + 1 < W) e[q + 3] += d * .4375;
        if (j + 1 < H) { if (i) e[q + W * 3 - 3] += d * .1875; e[q + W * 3] += d * .3125; if (i + 1 < W) e[q + W * 3 + 3] += d * .0625; }
      }
      return (x, y) => { const q = (((y / c | 0) - y0) * W + (x / c | 0) - x0) * 3; src(x, y); R += (e[q] - R) * wash; G += (e[q + 1] - G) * wash; B += (e[q + 2] - B) * wash; };
    }
    case 'dots': {
      const c = Math.max(3, u * rnd(3, 5)), t = rnd(.1, 1.4), co = Math.cos(t), si = Math.sin(t);
      return (x, y) => {
        const i = Math.floor((x * co + y * si) / c) + .5, j = Math.floor((y * co - x * si) / c) + .5, cx = (i * co - j * si) * c, cy = (i * si + j * co) * c;
        const p = at(cx, cy), r = px[p], g = px[p + 1], b = px[p + 2], rad = Math.sqrt(1 - luma(r, g, b)) * .74 * c;
        const ink = Math.max(0, Math.min(1, rad - Math.hypot(x - cx, y - cy) + .5));
        src(x, y); R += (r + (255 - r) * .8 + (r * .3 - r - (255 - r) * .8) * ink - R) * wash; G += (g + (255 - g) * .8 + (g * .3 - g - (255 - g) * .8) * ink - G) * wash; B += (b + (255 - b) * .8 + (b * .3 - b - (255 - b) * .8) * ink - B) * wash;
      };
    }
    default: return src;
  }
}

/* pieces: [{ fx, seed, amount }]; returns new RGBA pixels */
function renderPieces(px, w, h, map, pieces, progress) {
  const out = new Uint8ClampedArray(px.length), n = pieces.length, box = new Int32Array(n * 4);
  for (let i = 0; i < n; i++) { box[i * 4] = w; box[i * 4 + 1] = h; box[i * 4 + 2] = box[i * 4 + 3] = -1; }
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    const q = map[p] * 4;
    if (x < box[q]) box[q] = x; if (y < box[q + 1]) box[q + 1] = y; if (x > box[q + 2]) box[q + 2] = x; box[q + 3] = y;
  }
  const S = { px, w, h, u: Math.max(1, Math.max(w, h) / 1400), box: null };
  for (let i = 0; i < n; i++) {
    const b = S.box = box.subarray(i * 4, i * 4 + 4);
    if (b[2] < 0) continue;
    const f = makeEffect(pieces[i].fx, Math.min(1.2, pieces[i].amount), pieces[i].seed, S);
    for (let y = b[1]; y <= b[3]; y++) for (let x = b[0], p = y * w + x; x <= b[2]; x++, p++) if (map[p] === i) {
      f(x, y);
      const q = p * 4; out[q] = R; out[q + 1] = G; out[q + 2] = B; out[q + 3] = 255;
    }
    if (progress && i % 16 === 0) progress(i / n);
  }
  return out;
}

/* ---------- worker side ---------- */
let held = null, heldMap = null, heldKey = '';
function handle(m, progress) {
  if (m.src) { held = m.src; heldKey = ''; }
  const s = m.full || held, L = m.layout, key = [L.shape, L.cols, L.rows, L.seed].join();
  let map;
  if (m.full) map = pieceMap(L, s.w, s.h);
  else { if (key !== heldKey) { heldMap = pieceMap(L, s.w, s.h); heldKey = key; } map = heldMap; }
  return { job: m.job, w: s.w, h: s.h, px: renderPieces(s.px, s.w, s.h, map, m.pieces, m.full && progress) };
}
if (typeof document === 'undefined') onmessage = e => {
  try { const r = handle(e.data, v => postMessage({ job: e.data.job, progress: v })); postMessage(r, [r.px.buffer]); }
  catch (x) { postMessage({ job: e.data.job, error: String(x && x.message || x) }); }
};
