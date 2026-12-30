'use strict';
{
const $ = id => document.getElementById(id);
const SHAPES = [['square', 'Squares'], ['brick', 'Bricks'], ['hex', 'Hexagons'], ['triangle', 'Triangles'], ['shard', 'Shards']];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [.71, .71], [-.71, .71], [.71, -.71], [-.71, -.71]];
const CH = [['r', 'Red'], ['g', 'Green'], ['b', 'Blue']];
const count = v => Math.round(25 * 20 ** (v / 100)) * 4, slot = n => Math.round(Math.log(n / 100) / Math.log(20) * 100);   // 100..2000
const rand = () => Math.random() * 2147483647 | 0, pc = v => Math.round(v * 100) + '%', num = (v, d = 2) => v.toFixed(d);
const say = t => { $('msg').textContent = t; };

/* ---------- state ---------- */
// piece: { fx, seed, k (0..1 amount), dir, dir2, mine (picked by hand), set (exact values, or null to follow the sliders) }
let S = { shape: 'shard', n: 144, seed: rand(), q: 99, soft: 8, amt: { shift: .25, grain: .7, size: 1.2, noise: .7, dither: 2 }, on: Object.fromEntries(Object.keys(FX).filter(k => k !== 'none').map(k => [k, true])), pieces: [] };
const LIMITS = { shift: [.05, 1, .05, 'Up to', v => num(v) + ' px'], grain: [.1, 3, .1, 'Strength', v => num(v, 1) + ' lv'], size: [.8, 3, .1, 'Grain size', v => num(v, 1) + ' px'], noise: [.1, 3, .1, 'Strength', v => num(v, 1) + ' lv'], dither: [1.25, 6, .25, 'Step', v => num(v) + ' lv'] };
const NOTE = { shift: 'Separates red, green and blue and moves them by fractions of a pixel. No tint is added.', grain: 'Strongest in the mid-tones, gone in pure black and white, and scaled to how noisy each piece already is.', noise: 'Follows how a camera records light, scaled the same way.', dither: 'Rounds each channel to slightly coarser tones and scatters the rounding error.' };
let L, W = 0, H = 0, own = null, laid = 0, sel = new Set(), past = [], future = [], facts = [], img = null, left = 1, name = '';
try {
  const o = JSON.parse(localStorage.getItem('mosaic-fine') || 'null');
  if (o) { if (SHAPES.some(s => s[0] === o.shape)) S.shape = o.shape; for (const [k, lo, hi] of [['n', 100, 2000], ['q', 80, 100], ['soft', 0, 24]]) if (o[k] >= lo && o[k] <= hi) S[k] = o[k]; for (const k in S.amt) if (o.amt[k] >= LIMITS[k][0] && o.amt[k] <= LIMITS[k][1]) S.amt[k] = o.amt[k]; for (const k in S.on) if (typeof o.on[k] === 'boolean') S.on[k] = o.on[k]; if (!Object.values(S.on).some(Boolean)) S.on.blue = true; }
} catch { /* storage off */ }
const remember = () => { try { localStorage.setItem('mosaic-fine', JSON.stringify({ ...S, pieces: undefined, seed: undefined })); } catch { /* storage off */ } };

const copy = () => JSON.stringify(S);
function keep(before) { past.push(before); if (past.length > 60) past.shift(); future = []; }
function change(fn) { keep(copy()); fn(); refresh(); }
function travel(from, to) { if (!from.length) return; to.push(copy()); const was = [S.shape, S.n, S.seed].join(); S = JSON.parse(from.pop()); if ([S.shape, S.n, S.seed].join() !== was) relayout(); refresh(); }
function slider(id, fn) { let before = null; $(id).addEventListener('input', () => { before = before || copy(); fn(+$(id).value); refresh(); }); $(id).addEventListener('change', () => { if (before) keep(before); before = null; refresh(); }); }

/* ---------- what each piece gets ---------- */
function draw1(i) {
  const pool = FAMILIES.map(f => f.fx.map(x => x[0]).filter(x => S.on[x])).filter(f => f.length);
  const near = [i - 1, i - L.stride, i - L.stride + 1, i - L.stride - 1].map(j => S.pieces[j]).filter(Boolean).map(p => p.fx);
  let fx; for (let t = 0; t < 12; t++) { const f = pool[Math.random() * pool.length | 0]; fx = f[Math.random() * f.length | 0]; if (!near.includes(fx)) break; }
  return { fx, ...chance(), mine: false, set: null };
}
const chance = () => ({ seed: rand(), k: +Math.random().toFixed(3), dir: Math.random() * 8 | 0, dir2: Math.random() * 8 | 0 });
function deal(all) { for (let i = 0; i < L.total; i++) if (all || !S.pieces[i] || !S.pieces[i].mine) S.pieces[i] = draw1(i); S.pieces.length = L.total; }
function recipe(i) {                                      // exact values for one piece
  const p = S.pieces[i], f = FX[p.fx].family, r = { fx: p.fx, seed: p.seed };
  if (!f) return r;
  if (p.set) return { ...r, ...p.set };
  if (f === 'shift') {
    const go = (d, k) => DIRS[d].map(v => { const s = Math.round(v * k * S.amt.shift * 20) / 20; return s || 0; }), a = go(p.dir, .5 + p.k * .5), back = [-a[0] || 0, -a[1] || 0], b = go(p.dir2, 1 - p.k * .5), o = { r: [0, 0], g: [0, 0], b: [0, 0] };
    if (!a[0] && !a[1]) a[0] = .05;
    if (p.fx === 'red') o.r = a; else if (p.fx === 'green') o.g = a; else if (p.fx === 'blue') o.b = a;
    else if (p.fx === 'ca') { o.r = a; o.b = back; } else { o.r = a; o.g = go((p.dir + p.dir2) & 7, .3); o.b = b; }
    return { ...r, ...o };
  }
  if (f === 'dither') return { ...r, step: Math.max(1.25, Math.round(S.amt.dither * (.8 + p.k * .4) * 20) / 20) };
  const fit = own ? Math.max(.5, Math.min(1.5, own[i])) : 1;
  r.sigma = Math.max(.05, Math.round(S.amt[f] * (.75 + p.k * .5) * fit * 100) / 100);
  if (f === 'grain') r.size = Math.round(S.amt.size * (p.fx === 'soft' ? 1.6 : .9 + p.k * .2) * 10) / 10;
  return r;
}
const way = ([x, y]) => [x && num(Math.abs(x)) + ' px ' + (x > 0 ? 'right' : 'left'), y && num(Math.abs(y)) + ' px ' + (y > 0 ? 'down' : 'up')].filter(Boolean).join(', ');
function words(r) {
  const f = FX[r.fx].family;
  if (!f) return 'Left exactly as it was.';
  if (f === 'shift') return CH.map(([k, n]) => way(r[k]) && n + ' ' + way(r[k])).filter(Boolean).join('. ') || 'All channels in place';
  if (f === 'dither') return 'Rounded to steps of ' + num(r.step) + ' levels';
  return 'Spread of ' + num(r.sigma) + ' levels' + (r.size ? ', grains ' + num(r.size, 1) + ' px' : '');
}

/* ---------- engine: a worker, or the page itself where workers are refused ---------- */
let send, worker = null, waiting = null, unsent = [];
function start() {
  const local = () => { worker = null; const run = Engine(m => setTimeout(() => got(m), 0)); send = m => setTimeout(() => run(m), 0); };
  try {
    worker = new Worker('engine.js?v=3');
    worker.onmessage = e => { unsent = null; got(e.data); };
    worker.onerror = e => { if (unsent) { local(); if (img) open(); } else if (waiting) waiting.no(new Error('This photo is too large for this browser.')); };
    send = (m, t) => worker.postMessage(m, t || []);
  } catch { local(); }
}
function got(m) {
  if (m.type === 'frame') {
    left = m.left; for (const [i, a, b] of m.stats) facts[i] = [a, b];
    if (m.w === cv.width && m.h === cv.height) g.putImageData(new ImageData(m.px, m.w, m.h), 0, 0);
    if (!$('edit').hidden) panel(); total();
  }
  else if (m.type === 'laid') { if (m.key === laid) { own = m.own; recipes(); } }
  else if (m.type === 'picked') choose(m.id, m.how);
  else if (m.type === 'progress') say('Preparing full size, ' + pc(m.v));
  else if (m.type === 'file') waiting && waiting.ok(m.bytes);
  else if (m.type === 'error') { if (waiting) waiting.no(new Error(m.message)); else say(m.during === 'open' || m.during === 'layout' ? 'This photo is too large for this browser.' : 'Something went wrong: ' + m.message); }
}
let tell = false;
function recipes() { tell = true; if (own) send({ type: 'recipes', list: S.pieces.map((_, i) => recipe(i)), soft: S.soft }); }
function relayout() { L = layout(S.shape, S.n, S.seed, W, H); own = null; facts = []; sel = new Set([...sel].filter(i => i < L.total)); send({ type: 'layout', layout: L, key: ++laid }); show(); }
function total() {
  if (left || !tell) return;
  const f = facts.filter(Boolean); if (!f.length || waiting) return;
  tell = false;
  say(name + ' · average change ' + num(f.reduce((s, v) => s + v[0], 0) / f.length) + ' of 255');
}

/* ---------- viewer ---------- */
const cv = $('view'), g = cv.getContext('2d');
let z = 1, ox = 0, oy = 0, mode = 'now', dpr = 1, fitted = true;
function fit() { z = Math.min(cv.width / W, cv.height / H) * .96; ox = (W - cv.width / z) / 2; oy = (H - cv.height / z) / 2; fitted = true; show(); }
function zoom(to, cx = cv.width / 2, cy = cv.height / 2) { const px = ox + cx / z, py = oy + cy / z; z = Math.max(Math.min(1, cv.width / W, cv.height / H) * .5, Math.min(32, to)); ox = px - cx / z; oy = py - cy / z; fitted = false; show(); }
function show() {
  const vw = cv.width / z, vh = cv.height / z;
  ox = vw >= W ? (W - vw) / 2 : Math.max(-vw * .1, Math.min(W - vw * .9, ox)); oy = vh >= H ? (H - vh) / 2 : Math.max(-vh * .1, Math.min(H - vh * .9, oy));
  $('zv').value = pc(z);
  send({ type: 'view', view: { w: cv.width, h: cv.height, x: ox, y: oy, z, mode, lines: $('edges').getAttribute('aria-pressed') === 'true' }, sel: [...sel] });
}
new ResizeObserver(() => {
  dpr = Math.min(3, devicePixelRatio || 1); const w = Math.max(1, Math.round($('port').clientWidth * dpr)), h = Math.max(1, Math.round($('port').clientHeight * dpr));
  if (w === cv.width && h === cv.height) return;
  cv.width = w; cv.height = h; if (W) fitted ? fit() : show();
}).observe($('port'));

/* ---------- loading ---------- */
function open() {
  own = null; send({ type: 'open', w: W, h: H });
  const c = document.createElement('canvas'), rows = 256; c.width = W; c.height = Math.min(rows, H);
  const x = c.getContext('2d', { willReadFrequently: true });
  for (let y = 0; y < H; y += rows) { const n = Math.min(rows, H - y); x.fillStyle = '#fff'; x.fillRect(0, 0, W, n); x.drawImage(img, 0, -y, W, H); const d = x.getImageData(0, 0, W, n).data; send({ type: 'strip', y, px: d }, [d.buffer]); }
  relayout();
}
function use(source, w, h, label) {
  img = source; W = w; H = h; name = label; sel.clear(); past = []; future = [];
  L = layout(S.shape, S.n, S.seed, W, H); S.pieces = []; deal(true); say('Working…');
  open(); fit(); refresh();
}
async function load(file) {
  if (!file) return;
  const url = URL.createObjectURL(file), i = new Image(); i.src = url;
  try { await i.decode(); } catch { URL.revokeObjectURL(url); say('This browser can’t open that file as a picture.'); return; }
  if (img && img.src) URL.revokeObjectURL(img.src);
  use(i, i.naturalWidth || 1400, i.naturalHeight || 1400, file.name || 'Pasted picture');
}
function sample() {                                       // a soft drawn scene with a little noise, closer to a photo than flat colour
  const s = document.createElement('canvas'), w = s.width = 700, h = s.height = 470, x = s.getContext('2d');
  const fill = (y0, y1, ...c) => { const q = x.createLinearGradient(0, y0, 0, y1); c.forEach((v, i) => q.addColorStop(i / (c.length - 1), v)); x.fillStyle = q; };
  fill(0, 300, '#5b6fa8', '#b99ab4', '#f0b48c', '#f6d7a4'); x.fillRect(0, 0, w, 305);
  x.fillStyle = '#fff1cf'; x.beginPath(); x.arc(465, 236, 34, 0, 7); x.fill();
  const hill = (base, amp, f, ...c) => { x.beginPath(); x.moveTo(0, 320); for (let i = 0; i <= w; i += 2) x.lineTo(i, base - amp * (Math.abs(Math.sin(i * f + base)) + .5 * Math.abs(Math.sin(i * f * 2.7 + 1)) + .1 * Math.sin(i * f * 13) + .05 * Math.sin(i * f * 41))); x.lineTo(w, 320); fill(base - amp * 1.4, 320, ...c); x.fill(); };
  hill(280, 85, .0084, '#8f7c9c', '#c79a98'); hill(300, 65, .0122, '#5d5478', '#8a6f86'); hill(312, 35, .018, '#2d3350', '#453f5c');
  fill(305, h, '#dba284', '#94708f', '#3f4a78', '#222b4c'); x.fillRect(0, 305, w, 165);
  for (let i = 0; i < 900; i++) { const y = 307 + 160 * Math.random() ** 1.5, t = (y - 300) / 170; x.fillStyle = Math.random() < .5 ? 'rgba(255,226,180,.16)' : 'rgba(20,24,60,.15)'; x.fillRect(Math.random() < .5 ? 465 + (Math.random() - .5) * 210 * (t + .3) : Math.random() * w, y, 8 + 46 * t * Math.random(), .6 + 2 * t); }
  x.fillStyle = '#9c3a40'; x.beginPath(); x.moveTo(150, 385); x.lineTo(300, 385); x.quadraticCurveTo(285, 413, 260, 414); x.lineTo(185, 414); x.quadraticCurveTo(160, 410, 150, 385); x.fill();
  x.fillStyle = '#f3ece0'; x.beginPath(); x.moveTo(220, 240); x.lineTo(220, 376); x.lineTo(295, 376); x.quadraticCurveTo(280, 295, 220, 240); x.fill();
  x.fillStyle = '#e8c46a'; x.beginPath(); x.moveTo(213, 265); x.lineTo(213, 376); x.lineTo(163, 376); x.quadraticCurveTo(200, 330, 213, 265); x.fill();
  x.fillStyle = '#33304a'; x.fillRect(214.5, 231, 4, 155);
  const c = document.createElement('canvas'); c.width = 1500; c.height = 1007; const y = c.getContext('2d'); y.imageSmoothingQuality = 'high'; y.drawImage(s, 0, 0, 1500, 1007);
  const d = y.getImageData(0, 0, 1500, 1007); for (let i = 0; i < d.data.length; i += 4) for (let k = 0; k < 3; k++) d.data[i + k] += (Math.random() + Math.random() + Math.random() - 1.5) * 4; y.putImageData(d, 0, 0);
  use(c, 1500, 1007, 'Sample picture');
}

/* ---------- controls ---------- */
const amtRow = k => { const [lo, hi, st, label] = LIMITS[k]; return `<div class="row"><label for="a-${k}">${label}</label><input id="a-${k}" type="range" min="${lo}" max="${hi}" step="${st}"><output id="v-${k}" for="a-${k}"></output></div>`; };
$('fams').innerHTML = FAMILIES.map(f => `<div class="fam" role="group" aria-label="${f.name}"><h3>${f.name}</h3><p>${NOTE[f.id]}</p>${amtRow(f.id)}${f.id === 'grain' ? amtRow('size') : ''}<div class="set">${f.fx.map(([id, n]) => `<button type="button" data-fx="${id}">${n}</button>`).join('')}</div></div>`).join('');
$('shapes').innerHTML = SHAPES.map(([id, n]) => `<button type="button" data-shape="${id}">${n}</button>`).join('');
$('fx').innerHTML = '<option value="" hidden>Different changes</option>' + FAMILIES.map(f => `<optgroup label="${f.name}">${f.fx.map(([id, n]) => `<option value="${id}">${n}</option>`).join('')}</optgroup>`).join('') + '<option value="none">No change</option>';

function panel() {
  const ids = [...sel], on = ids.length > 0; $('edit').hidden = !on; $('hint').hidden = on;
  $('who').textContent = !on ? 'Choose a piece’s change' : ids.length === 1 ? 'Piece ' + (ids[0] + 1) : ids.length.toLocaleString() + ' pieces selected';
  if (!on) return;
  const r = recipe(ids[0]), fam = FX[r.fx].family, one = ids.every(i => S.pieces[i].fx === r.fx), all = ids.every(i => FX[S.pieces[i].fx].family === fam);
  $('fx').value = one ? r.fx : ''; $('say').textContent = ids.length === 1 ? words(r) : all ? 'First piece: ' + words(r) : 'Pick one change to use for all of them.';
  const f = ids.map(i => facts[i]).filter(Boolean);
  $('did').textContent = (f.length ? 'Average change ' + num(f.reduce((s, v) => s + v[0], 0) / f.length) + ' of 255, largest ' + num(Math.max(...f.map(v => v[1])), 1) + '. ' : '') + (own && ids.length === 1 ? 'The photo’s own noise here is about ' + num(own[ids[0]], 1) + ' levels.' : '');
  $('xy').hidden = !(all && fam === 'shift'); $('rsigma').hidden = !(all && (fam === 'grain' || fam === 'noise')); $('rsize').hidden = !(all && fam === 'grain'); $('rstep').hidden = !(all && fam === 'dither'); $('same').disabled = !one;
  if (fam === 'shift') for (const [k] of CH) for (const a of [0, 1]) if (document.activeElement !== $(k + a)) $(k + a).value = num(r[k][a]);
  if (r.sigma) { $('sigma').value = r.sigma; $('sigmav').value = num(r.sigma) + ' lv'; } if (r.size) { $('size').value = r.size; $('sizev').value = num(r.size, 1) + ' px'; } if (r.step) { $('step').value = r.step; $('stepv').value = num(r.step) + ' lv'; }
}
function refresh() {
  $('undo').disabled = !past.length; $('redo').disabled = !future.length;
  $('n').value = slot(S.n); $('nv').value = L.total; $('q').value = $('qv').value = S.q; $('soft').value = S.soft; $('softv').value = S.soft + ' px';
  for (const k in LIMITS) { $('a-' + k).value = S.amt[k]; $('v-' + k).value = LIMITS[k][4](S.amt[k]); }
  document.querySelectorAll('[data-fx]').forEach(b => b.setAttribute('aria-pressed', S.on[b.dataset.fx]));
  document.querySelectorAll('[data-shape]').forEach(b => b.setAttribute('aria-pressed', S.shape === b.dataset.shape));
  $('dims').textContent = W.toLocaleString() + ' × ' + H.toLocaleString() + ', the photo’s full size, with colour at full resolution. Below about 95, JPG compression starts to swallow changes this small.';
  panel(); recipes(); remember();
}
function choose(i, how) {
  if (how === 'add') { if (i >= 0) sel.add(i); } else if (how === 'toggle') { if (i >= 0) sel.has(i) ? sel.delete(i) : sel.add(i); } else sel = new Set(i < 0 || (sel.size === 1 && sel.has(i)) ? [] : [i]);
  panel(); show();
}
const mine = fn => sel.forEach(i => { const p = S.pieces[i]; fn(p, i); p.mine = true; });
const exact = (i, fn) => { const { fx, seed, ...v } = recipe(i); fn(v); S.pieces[i].set = v; };

$('undo').onclick = () => travel(past, future); $('redo').onclick = () => travel(future, past);
$('shuffle').onclick = () => change(() => deal(false));
$('shapes').onclick = e => { const s = e.target.dataset.shape; if (s && s !== S.shape) change(() => { S.shape = s; sel.clear(); relayout(); deal(true); }); };
slider('n', v => { if (count(v) === S.n) return; S.n = count(v); sel.clear(); relayout(); deal(true); });
slider('soft', v => { S.soft = v; }); slider('q', v => { S.q = v; });
for (const k in LIMITS) slider('a-' + k, v => { S.amt[k] = v; });
for (const k of ['sigma', 'size', 'step']) slider(k, v => mine((p, i) => exact(i, o => { o[k] = v; })));
for (const [k] of CH) for (const a of [0, 1]) $(k + a).addEventListener('change', () => { const v = Math.max(-3, Math.min(3, +$(k + a).value || 0)); $(k + a).value = num(v); change(() => mine((p, i) => exact(i, o => { o[k] = o[k].slice(); o[k][a] = v; }))); });
$('fx').onchange = () => { const v = $('fx').value; if (v) change(() => mine(p => { p.fx = v; p.set = null; })); };
$('vary').onclick = () => change(() => mine(p => { Object.assign(p, chance()); if (FX[p.fx].family === 'shift') p.set = null; }));
$('same').onclick = () => { const f = S.pieces[[...sel][0]].fx; sel = new Set(S.pieces.flatMap((p, i) => p.fx === f ? [i] : [])); panel(); show(); };
$('none').onclick = () => { sel.clear(); panel(); show(); };
$('every').onclick = () => { sel = new Set(S.pieces.keys()); panel(); show(); };
$('fams').onclick = e => {
  const id = e.target.dataset.fx; if (!id) return;
  if (S.on[id] && Object.values(S.on).filter(Boolean).length === 1) return say('Keep at least one on.');
  change(() => { S.on[id] = !S.on[id]; const share = 1 / Object.values(S.on).filter(Boolean).length; S.pieces.forEach((p, i) => { if (p.mine) return; if (!S.on[id]) { if (p.fx === id) S.pieces[i] = draw1(i); } else if (Math.random() < share) S.pieces[i] = { ...draw1(i), fx: id }; }); });
};
const press = b => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); return v; };
$('many').onclick = () => press($('many')); $('edges').onclick = () => { press($('edges')); show(); };
$('diff').onclick = () => { mode = press($('diff')) ? 'diff' : 'now'; show(); };
const peek = v => { mode = v ? 'orig' : $('diff').getAttribute('aria-pressed') === 'true' ? 'diff' : 'now'; show(); };
$('orig').onpointerdown = () => peek(true); for (const t of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) $('orig').addEventListener(t, () => mode === 'orig' && peek(false));
$('orig').onkeydown = e => { if (e.key === ' ' && !e.repeat) peek(true); }; $('orig').onkeyup = e => { if (e.key === ' ') peek(false); }; $('orig').oncontextmenu = e => e.preventDefault();
$('fit').onclick = fit; $('one').onclick = () => zoom(1); $('four').onclick = () => zoom(4);

/* drag to move, click to pick, wheel or pinch to zoom */
const pts = new Map(); let far = 0, gap = 0;
const spot = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
cv.addEventListener('pointerdown', e => { if (e.button) return; cv.setPointerCapture(e.pointerId); if (!pts.size) far = 0; pts.set(e.pointerId, spot(e)); gap = 0; });
cv.addEventListener('pointermove', e => {
  const was = pts.get(e.pointerId); if (!was) return;
  const now = spot(e); far += Math.hypot(now[0] - was[0], now[1] - was[1]);
  if (pts.size === 1) { if (far > 5 * dpr) { cv.classList.add('pan'); ox -= (now[0] - was[0]) / z; oy -= (now[1] - was[1]) / z; fitted = false; show(); } }
  pts.set(e.pointerId, now);
  if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); far = 99 * dpr; if (gap) zoom(z * d / gap, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); gap = d; }
});
cv.addEventListener('pointerup', e => { const p = pts.get(e.pointerId); if (p && pts.size === 1 && far <= 5 * dpr) send({ type: 'pick', x: ox + p[0] / z, y: oy + p[1] / z, how: e.shiftKey || e.ctrlKey || e.metaKey || $('many').getAttribute('aria-pressed') === 'true' ? 'toggle' : 'one' }); });
for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, e => { pts.delete(e.pointerId); gap = 0; if (!pts.size) cv.classList.remove('pan'); });
cv.addEventListener('wheel', e => { e.preventDefault(); const p = spot(e); zoom(z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * .004), p[0], p[1]); }, { passive: false });
cv.addEventListener('keydown', e => {
  if (e.key === 'Escape') $('none').click(); if (e.key === '+' || e.key === '=') zoom(z * 1.5); if (e.key === '-') zoom(z / 1.5);
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -L.stride, ArrowDown: L.stride }[e.key]; if (!d) return;
  e.preventDefault(); const i = sel.size ? [...sel].pop() + d : 0; if (i >= 0 && i < L.total) { sel = new Set([i]); panel(); show(); }
});
addEventListener('keydown', e => { if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.type === 'number') return; e.preventDefault(); e.shiftKey ? travel(future, past) : travel(past, future); });
$('open').onclick = () => $('file').click();
$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('drop'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); $('stage').classList.remove('drop'); load(e.dataTransfer.files[0]); });
addEventListener('paste', e => load([...e.clipboardData.files][0]));

/* ---------- download ---------- */
// Inside a claude.ai page saving goes through its download API; elsewhere a plain link works.
const hosted = window.claude && window.claude.use ? window.claude.use('downloads') : null;
$('save').onclick = async () => {
  $('save').disabled = true; say('Preparing full size…');
  try {
    if (!own) throw new Error('Still loading, try again in a moment.');
    const bytes = await new Promise((ok, no) => { waiting = { ok, no }; send({ type: 'export', quality: S.q }); }), blob = new Blob([bytes], { type: 'image/jpeg' });
    const file = 'mosaic-' + [...crypto.getRandomValues(new Uint8Array(10))].map(x => x % 10).join('') + '.jpg';
    if (hosted) { const d = await hosted; if (!d) throw new Error('Downloads aren’t available in this view.'); await d.save({ filename: file, data: blob }); }
    else { const a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = file; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
    say('Saved ' + file + ', ' + W.toLocaleString() + ' × ' + H.toLocaleString() + ', ' + (blob.size / 1048576).toFixed(1) + ' MB');
  } catch (e) { say(e.message || 'The download was cancelled.'); }
  setTimeout(() => { waiting = null; }, 0); $('save').disabled = false;
};
start(); sample();
}
