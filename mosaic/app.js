'use strict';
{
const $ = id => document.getElementById(id);
const SHAPES = [['square', 'Squares'], ['brick', 'Bricks'], ['hex', 'Hexagons'], ['triangle', 'Triangles'], ['shard', 'Shards']];
const count = v => Math.round(100 * 20 ** (v / 100) / 4) * 4, slot = n => Math.round(Math.log(n / 100) / Math.log(20) * 100);  // 100..2000
const pc = v => Math.round(v * 100) + '%';
const rand = () => Math.random() * 2147483647 | 0;
const say = t => { $('msg').textContent = t; };

/* ---------- state ---------- */
// piece: { fx, seed, vary, amt (null = follow the group's strength), mine (set by hand) }
let S = { shape: 'shard', n: 144, seed: rand(), q: 98, amt: { grain: .25, shift: .25, noise: .25, dither: .25 }, on: Object.fromEntries(Object.keys(FX).filter(k => k !== 'none').map(k => [k, true])), pieces: [] };
let L, map, img, W = 0, H = 0, vw = 0, vh = 0, sel = new Set(), past = [], future = [], original = null;

try {
  const o = JSON.parse(localStorage.getItem('mosaic-subtle') || 'null');
  if (o && SHAPES.some(s => s[0] === o.shape) && o.n >= 100 && o.n <= 2000) for (const k of ['shape', 'n', 'q']) S[k] = o[k] || S[k];
  if (o) for (const k of ['amt', 'on']) for (const j in S[k]) if (typeof (o[k] || {})[j] === typeof S[k][j]) S[k][j] = o[k][j];
  if (!Object.values(S.on).some(Boolean)) S.on.film = true;
} catch { /* storage off */ }
function remember() { try { localStorage.setItem('mosaic-subtle', JSON.stringify({ shape: S.shape, n: S.n, q: S.q, amt: S.amt, on: S.on })); } catch { /* storage off */ } }

const copy = () => JSON.stringify(S);
function keep(before) { past.push(before); if (past.length > 60) past.shift(); future = []; }
function change(fn) { keep(copy()); fn(); refresh(); }
function travel(from, to) { if (!from.length) return; to.push(copy()); S = JSON.parse(from.pop()); relayout(); refresh(); }
// Sliders: many input events, one undo step.
function slider(id, fn) {
  let before = null;
  $(id).addEventListener('input', () => { before = before || copy(); fn(+$(id).value); refresh(); });
  $(id).addEventListener('change', () => { if (before) keep(before); before = null; refresh(); });
}

/* ---------- dealing effects ---------- */
function draw1(i) {                                       // even odds per group, unlike its neighbours
  const pool = FAMILIES.map(f => f.fx.map(x => x[0]).filter(x => S.on[x])).filter(f => f.length);
  const near = [S.pieces[i - 1], S.pieces[i - L.stride], S.pieces[i - L.stride + 1], S.pieces[i - L.stride - 1]].filter(Boolean).map(p => p.fx);
  let fx;
  for (let t = 0; t < 12; t++) { const f = pool[Math.random() * pool.length | 0]; fx = f[Math.random() * f.length | 0]; if (!near.includes(fx)) break; }
  return { fx, seed: rand(), vary: +(.65 + Math.random() * .7).toFixed(2), amt: null, mine: false };
}
function deal(all) { for (let i = 0; i < L.total; i++) if (all || !S.pieces[i] || !S.pieces[i].mine) S.pieces[i] = draw1(i); S.pieces.length = L.total; }
function relayout() { L = layout(S.shape, S.n, S.seed, W, H); map = pieceMap(L, vw, vh); sel = new Set([...sel].filter(i => i < L.total)); }
const strength = p => p.fx === 'none' ? 0 : p.amt != null ? p.amt : Math.min(1, S.amt[FX[p.fx].family] * p.vary);
const jobPieces = () => S.pieces.map(p => ({ fx: p.fx, seed: p.seed, amount: strength(p) }));

/* ---------- rendering, in a worker where possible ---------- */
let worker = null, job = 0, busy = false, again = false, srcMsg = null; const waits = new Map();
function start() {
  try {
    worker = new Worker('engine.js?v=2');
    worker.onmessage = e => { const w = waits.get(e.data.job); if (!w) return; if (e.data.progress != null) return w.progress && w.progress(e.data.progress); waits.delete(e.data.job); e.data.error ? w.no(new Error(e.data.error)) : w.ok(e.data); };
    worker.onerror = () => { worker = null; for (const w of waits.values()) w.redo(); waits.clear(); };   // no worker here: do the work in the page
  } catch { worker = null; }
}
function ask(m, progress) {
  m.job = ++job;
  return new Promise((ok, no) => {
    const local = () => setTimeout(() => { try { if (!m.src && !m.full && srcMsg) m.src = srcMsg; ok(handle(m)); } catch (e) { no(e); } }, 20);
    if (!worker) return local();
    waits.set(m.job, { ok, no, progress, redo: local });
    worker.postMessage(m);
  });
}
let sendSrc = false;
async function render() {
  if (busy) { again = true; return; }
  busy = true;
  do {
    again = false;
    const m = { layout: L, pieces: jobPieces() };
    if (sendSrc) { m.src = srcMsg; sendSrc = false; }
    try {
      const r = await ask(m);
      if (r.w === vw && r.h === vh) { shown = new ImageData(r.px, r.w, r.h); paint(); }
    } catch (e) { say('This picture could not be processed.'); }
  } while (again);
  busy = false;
}
let shown = null;
const view = $('view').getContext('2d'), over = $('over').getContext('2d');
function paint() {
  let d = $('orig').checked ? original : shown;
  if (!d) return;
  if ($('diff').checked) {                                // grey = unchanged; screen only, never saved
    const o = original.data, s = shown.data, x = new Uint8ClampedArray(s.length);
    for (let i = 0; i < x.length; i++) x[i] = i % 4 === 3 ? 255 : 128 + (s[i] - o[i]) * 10;
    d = new ImageData(x, vw, vh);
  }
  view.putImageData(d, 0, 0);
}

function outline() {
  const o = over.createImageData(vw, vh), d = new Uint32Array(o.data.buffer), all = $('edges').checked, t = Math.max(1, Math.round(vw / ($('wrap').clientWidth || vw) * 1.6));
  if (all || sel.size) for (let y = 0, p = 0; y < vh; y++) for (let x = 0; x < vw; x++, p++) {
    const a = map[p], r = map[x + t < vw ? p + t : p], b = map[y + t < vh ? p + t * vw : p], l = map[x >= t ? p - t : p], u = map[y >= t ? p - t * vw : p];
    if (sel.size && sel.has(a)) {
      const rim = x < t || y < t || x >= vw - t || y >= vh - t;
      if (rim || !sel.has(r) || !sel.has(b) || !sel.has(l) || !sel.has(u)) { d[p] = 0xFF4AE1FF; continue; }
    } else if (sel.size && (sel.has(r) || sel.has(b) || sel.has(l) || sel.has(u))) { d[p] = 0xFF26100B; continue; }
    if (all && (a !== r || a !== b)) d[p] = 0xB0FFFFFF;
  }
  over.putImageData(o, 0, 0);
}

/* ---------- loading ---------- */
function fit() {
  const s = $('scroll'), pad = 2 * parseFloat(getComputedStyle(s).paddingLeft), z = Math.min((s.clientWidth - pad) / vw, (s.clientHeight - pad) / vh) * $('zoom').value;
  $('wrap').style.width = Math.max(40, vw * z) + 'px'; $('wrap').style.height = Math.max(40, vh * z) + 'px';
}
function use(source, w, h) {
  img = source; W = w; H = h;
  const k = Math.min(1, 1400 / Math.max(w, h));
  vw = Math.max(1, Math.round(w * k)); vh = Math.max(1, Math.round(h * k));
  for (const c of [$('view'), $('over')]) { c.width = vw; c.height = vh; }
  view.fillStyle = '#fff'; view.fillRect(0, 0, vw, vh); view.imageSmoothingQuality = 'high'; view.drawImage(img, 0, 0, vw, vh);
  original = view.getImageData(0, 0, vw, vh); shown = null;
  srcMsg = { px: original.data, w: vw, h: vh }; sendSrc = true;
  sel.clear(); past = []; future = []; $('zoom').value = 1; $('orig').checked = $('diff').checked = false;
  relayout(); deal(true); fit(); refresh();
}
async function load(file) {
  if (!file) return;
  const url = URL.createObjectURL(file), i = new Image();
  i.src = url;
  try { await i.decode(); } catch { URL.revokeObjectURL(url); say('This browser can’t open that file as a picture.'); return; }
  if (img && img.src) URL.revokeObjectURL(img.src);
  use(i, i.naturalWidth || 1400, i.naturalHeight || 1400);
  say(file.name || 'Pasted picture');
}
function sample() {                                       // a drawn lake at dusk, so the effects have something to act on
  const c = document.createElement('canvas'), w = c.width = 1400, h = c.height = 940, g = c.getContext('2d');
  const fill = (y0, y1, ...s) => { const q = g.createLinearGradient(0, y0, 0, y1); s.forEach((v, i) => q.addColorStop(i / (s.length - 1), v)); g.fillStyle = q; };
  fill(0, 600, '#2b3f9e', '#b85fa0', '#ff9a62', '#ffd98a'); g.fillRect(0, 0, w, 610);
  g.fillStyle = '#fff3c4'; g.beginPath(); g.arc(930, 470, 78, 0, 7); g.fill();
  const hill = (base, amp, f, ...s) => { g.beginPath(); g.moveTo(0, 640); for (let x = 0; x <= w; x += 6) g.lineTo(x, base - amp * (Math.abs(Math.sin(x * f + base)) + .5 * Math.abs(Math.sin(x * f * 2.7 + 1)) + .12 * Math.sin(x * f * 11))); g.lineTo(w, 640); fill(base - amp * 1.4, 640, ...s); g.fill(); };
  hill(560, 170, .0042, '#8d5a9c', '#d98a86'); hill(600, 130, .0061, '#4c3a7c', '#8a5583'); hill(625, 70, .009, '#1d2350', '#3a2f63');
  fill(610, h, '#f3a56f', '#a65a92', '#26357f', '#141c4e'); g.fillRect(0, 610, w, 330);
  for (let i = 0; i < 420; i++) { const y = 616 + 320 * Math.random() ** 1.5, s = (y - 600) / 340; g.fillStyle = Math.random() < .5 ? 'rgba(255,226,160,.35)' : 'rgba(20,24,80,.3)'; g.fillRect(Math.random() < .5 ? 930 + (Math.random() - .5) * 420 * (s + .3) : Math.random() * w, y, 30 + 120 * s * Math.random(), 1 + 5 * s); }
  g.fillStyle = '#c22f3d'; g.beginPath(); g.moveTo(300, 770); g.lineTo(600, 770); g.quadraticCurveTo(570, 826, 520, 828); g.lineTo(370, 828); g.quadraticCurveTo(320, 820, 300, 770); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(440, 480); g.lineTo(440, 752); g.lineTo(590, 752); g.quadraticCurveTo(560, 590, 440, 480); g.fill();
  g.fillStyle = '#ffe14a'; g.beginPath(); g.moveTo(426, 530); g.lineTo(426, 752); g.lineTo(326, 752); g.quadraticCurveTo(400, 660, 426, 530); g.fill();
  g.fillStyle = '#1b1a3a'; g.fillRect(429, 462, 8, 310);
  use(c, w, h);
}

/* ---------- controls ---------- */
$('fams').innerHTML = FAMILIES.map(f => `<fieldset class="fam"><legend>${f.name}</legend>
  <div class="row"><label for="a-${f.id}">Strength</label><input id="a-${f.id}" type="range" min="5" max="100"><output id="v-${f.id}" for="a-${f.id}"></output></div>
  <div class="set">${f.fx.map(([id, name]) => `<button type="button" data-fx="${id}">${name}</button>`).join('')}</div></fieldset>`).join('');
$('shapes').innerHTML = SHAPES.map(([id, name]) => `<button type="button" data-shape="${id}">${name}</button>`).join('');
$('fx').innerHTML = '<option value="" hidden>Mixed effects</option>' + FAMILIES.map(f => `<optgroup label="${f.name}">${f.fx.map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</optgroup>`).join('') + '<option value="none">No effect</option>';

function panel() {
  const p = [...sel].map(i => S.pieces[i]), one = p.length && p.every(x => x.fx === p[0].fx);
  $('edit').hidden = !p.length; $('hint').hidden = !!p.length; $('allrow').hidden = !!p.length;
  $('who').textContent = p.length ? (p.length === 1 ? '1 piece selected' : p.length.toLocaleString() + ' pieces selected') : 'Choose a piece’s effect';
  if (p.length) {
    const a = p.reduce((s, x) => s + strength(x), 0) / p.length;
    $('fx').value = one ? p[0].fx : ''; $('amt').value = a * 100; $('amtv').value = pc(a);
    $('amt').disabled = one && p[0].fx === 'none'; $('same').disabled = !one;
  }
}
function refresh() {
  $('undo').disabled = !past.length; $('redo').disabled = !future.length;
  $('n').value = slot(S.n); $('nv').value = L.total; $('q').value = $('qv').value = S.q;
  for (const f of FAMILIES) { $('a-' + f.id).value = S.amt[f.id] * 100; $('v-' + f.id).value = pc(S.amt[f.id]); }
  document.querySelectorAll('[data-fx]').forEach(b => b.setAttribute('aria-pressed', S.on[b.dataset.fx]));
  document.querySelectorAll('[data-shape]').forEach(b => b.setAttribute('aria-pressed', S.shape === b.dataset.shape));
  $('dims').textContent = 'Saves at ' + W.toLocaleString() + ' × ' + H.toLocaleString() + ', the photo’s full size.';
  panel(); outline(); render(); remember();
}
const mine = fn => sel.forEach(i => { fn(S.pieces[i]); S.pieces[i].mine = true; });

$('undo').onclick = () => travel(past, future);
$('redo').onclick = () => travel(future, past);
$('shuffle').onclick = () => change(() => deal(false));
$('shapes').onclick = e => { const s = e.target.dataset.shape; if (s && s !== S.shape) change(() => { S.shape = s; sel.clear(); relayout(); deal(true); }); };
slider('n', v => { S.n = count(v); sel.clear(); relayout(); deal(true); });
slider('q', v => { S.q = v; });
for (const f of FAMILIES) slider('a-' + f.id, v => { S.amt[f.id] = v / 100; });
slider('amt', v => mine(p => { p.amt = v / 100; }));
$('fx').onchange = () => { const v = $('fx').value; if (v) change(() => mine(p => { p.fx = v; p.seed = rand(); })); };
$('vary').onclick = () => change(() => mine(p => { p.seed = rand(); }));
$('same').onclick = () => { const f = S.pieces[[...sel][0]].fx; sel = new Set(S.pieces.flatMap((p, i) => p.fx === f ? [i] : [])); panel(); outline(); };
$('none').onclick = () => { sel.clear(); panel(); outline(); };
$('every').onclick = () => { sel = new Set(S.pieces.keys()); panel(); outline(); };
$('fams').onclick = e => {
  const id = e.target.dataset.fx;
  if (!id) return;
  if (S.on[id] && Object.values(S.on).filter(Boolean).length === 1) return say('Keep at least one effect on.');
  change(() => {
    S.on[id] = !S.on[id];
    const share = 1 / Object.values(S.on).filter(Boolean).length;
    S.pieces.forEach((p, i) => { if (p.mine) return; if (!S.on[id]) { if (p.fx === id) S.pieces[i] = draw1(i); } else if (Math.random() < share) S.pieces[i] = { ...draw1(i), fx: id }; });
  });
};
$('edges').onchange = outline;
$('orig').onchange = () => { $('diff').checked = false; paint(); };
$('diff').onchange = () => { $('orig').checked = false; paint(); };
$('zoom').oninput = () => { fit(); outline(); };

/* picking pieces: click one, drag for several; on touch a tap picks and a drag scrolls */
const hit = e => { const r = $('over').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * vw | 0, y = (e.clientY - r.top) / r.height * vh | 0; return x < 0 || y < 0 || x >= vw || y >= vh ? -1 : map[y * vw + x]; };
let drag = false;
$('over').addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch' || e.button) return;
  const i = hit(e), only = sel.size === 1 && sel.has(i); drag = true; $('over').setPointerCapture(e.pointerId);
  if (e.shiftKey || e.ctrlKey || e.metaKey) sel.has(i) ? sel.delete(i) : sel.add(i); else sel = new Set(only ? [] : [i]);
  panel(); outline();
});
$('over').addEventListener('pointermove', e => { if (!drag) return; const i = hit(e); if (i >= 0 && !sel.has(i) && (sel.size || e.movementX || e.movementY)) { sel.add(i); panel(); outline(); } });
for (const t of ['pointerup', 'pointercancel']) $('over').addEventListener(t, () => { drag = false; });
$('over').addEventListener('click', e => { if (e.pointerType !== 'touch') return; const i = hit(e); if (i < 0) return; sel.has(i) ? sel.delete(i) : sel.add(i); panel(); outline(); });
$('over').addEventListener('keydown', e => {
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -L.stride, ArrowDown: L.stride }[e.key];
  if (e.key === 'Escape') $('none').click();
  if (!d) return;
  e.preventDefault();
  const i = (sel.size ? [...sel].pop() : -d) + d; if (i >= 0 && i < L.total) { sel = new Set([i]); panel(); outline(); }
});
addEventListener('keydown', e => { if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return; e.preventDefault(); e.shiftKey ? travel(future, past) : travel(past, future); });

$('open').onclick = () => $('file').click();
$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('stage').classList.add('drop'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('stage').classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); $('stage').classList.remove('drop'); load(e.dataTransfer.files[0]); });
addEventListener('paste', e => load([...e.clipboardData.files][0]));

/* ---------- export ---------- */
// Inside a claude.ai page saving goes through its download API; elsewhere a plain link works.
const hosted = window.claude && window.claude.use ? window.claude.use('downloads') : null;
async function exportJpg() {
  for (let s = 1; s > .1; s *= .85) {                     // phones cap canvas size: shrink only if refused
    const c = document.createElement('canvas'), w = c.width = Math.max(1, Math.round(W * s)), h = c.height = Math.max(1, Math.round(H * s)), g = c.getContext('2d', { willReadFrequently: true });
    let d = null;
    try { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h); d = g.getImageData(0, 0, w, h); } catch { /* too big */ }
    if (!d || d.data[d.data.length - 1] !== 255) { c.width = c.height = 0; continue; }
    const r = await ask({ full: { px: d.data, w, h }, layout: L, pieces: jobPieces() }, v => say('Rendering full size, ' + pc(v)));
    g.putImageData(new ImageData(r.px, w, h), 0, 0);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', S.q / 100));
    c.width = c.height = 0;
    if (blob) return { blob, w, h };
  }
  throw new Error('This photo is too large for this browser.');
}
$('save').onclick = async () => {
  $('save').disabled = true; say('Rendering full size…');
  try {
    const { blob, w, h } = await exportJpg();
    const name = 'mosaic-' + [...crypto.getRandomValues(new Uint8Array(10))].map(x => x % 10).join('') + '.jpg';
    if (hosted) {
      const d = await hosted;
      if (!d) throw new Error('Downloads aren’t available in this view.');
      await d.save({ filename: name, data: blob });
    } else {
      const a = document.createElement('a'), u = URL.createObjectURL(blob);
      a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    }
    say('Saved ' + name + ', ' + w.toLocaleString() + ' × ' + h.toLocaleString());
  } catch (e) { say(e.message || 'The download was cancelled.'); }
  $('save').disabled = false;
};

new ResizeObserver(() => { if (vw) fit(); }).observe($('scroll'));
start();
sample();
}
