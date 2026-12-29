'use strict';
/* Decode -> redraw pixels on a blank canvas -> encode a new JPEG -> drop every
   segment that isn't needed to decode it. Nothing from the source file except
   its visible pixels can reach the output. */
{
const $ = id => document.getElementById(id);
const kb = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

/* ---------- output: keep only what a decoder needs ---------- */
// Quantisation and Huffman tables, frame headers, restart interval, scan.
const isTable = m => m === 0xDB || m === 0xC4 || m === 0xDD || (m >= 0xC0 && m <= 0xCF && m !== 0xC8);

function stripJpeg(b) {
  if (b[0] !== 0xFF || b[1] !== 0xD8) throw new Error('This browser could not make a JPG.');
  const keep = [b.subarray(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xFF) throw new Error('Unexpected JPG structure.');
    while (b[i + 1] === 0xFF) i++;
    const m = b[i + 1];
    if (m === 0xD9) { keep.push(b.subarray(i, i + 2)); return new Blob(keep, { type: 'image/jpeg' }); }
    let end = i + 2 + (b[i + 2] << 8 | b[i + 3]);
    if (m === 0xDA) {                                   // scan: runs to the next real marker
      while (end < b.length && !(b[end] === 0xFF && b[end + 1] !== 0 && b[end + 1] !== 0xFF && !(b[end + 1] >= 0xD0 && b[end + 1] <= 0xD7))) end++;
      keep.push(b.subarray(i, end));
    } else if (isTable(m)) keep.push(b.subarray(i, end));
    i = end;
  }
  throw new Error('Unexpected JPG structure.');
}

/* ---------- report: see inspect.js for the readers ---------- */
const isEncoding = g => /JPG encoding$/.test(g.name);
const total = groups => groups.reduce((n, g) => n + (isEncoding(g) ? 0 : g.rows.length), 0);

async function report(file) {
  const { groups, known } = await inspectImage(new Uint8Array(await file.arrayBuffer()));
  const own = { name: 'Original file', pics: [], rows: [['File name', file.name || '(none)'], ['Type', file.type || 'Unknown'], ['Size', file.size.toLocaleString('en') + ' bytes']] };
  if (file.lastModified) own.rows.push(['File date', new Date(file.lastModified).toLocaleString()]);
  for (const g of groups) g.urls = g.pics.map(b => URL.createObjectURL(b));
  return { count: total(groups), known, groups: [...groups.filter(g => !isEncoding(g)), own, ...groups.filter(isEncoding)] };
}
const asText = it => it.name + '\n' + it.found.groups.map(g => '\n' + g.name + '\n' + g.rows.map(([k, v]) => '  ' + k + ': ' + v).join('\n')).join('\n') + '\n';

/* ---------- cleaning ---------- */
const used = new Set();
function randomName() {
  let n;
  do { n = [...crypto.getRandomValues(new Uint8Array(10))].map(x => x % 10).join(''); } while (used.has(n));
  used.add(n);
  return 'cleaned-' + n + '.jpg';
}

async function clean(file, quality) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    try { await img.decode(); } catch { throw new Error('This browser can’t open this image format.'); }
    const W = img.naturalWidth || 1024, H = img.naturalHeight || 1024;   // already turned upright
    // Phones cap canvas size; shrink only if the full size is refused.
    for (let s = 1; s > .1; s *= .85) {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(W * s)); c.height = Math.max(1, Math.round(H * s));
      const g = c.getContext('2d');
      if (g) {
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, c.width, c.height);
        let ok = false;
        try { ok = g.getImageData(c.width - 1, c.height - 1, 1, 1).data[3] === 255; } catch { /* too big */ }
        const raw = ok && await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
        if (raw) {
          const out = { blob: stripJpeg(new Uint8Array(await raw.arrayBuffer())), w: c.width, h: c.height, from: s < 1 ? W + ' × ' + H : '' };
          c.width = c.height = 0;
          return out;
        }
      }
      c.width = c.height = 0;
    }
    throw new Error('This image is too large for this browser.');
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- downloads ---------- */
// Hosted inside a claude.ai page, saving goes through its download API; elsewhere a plain link works.
const hosted = window.claude && window.claude.use ? window.claude.use('downloads') : null;
async function save(it) {
  if (hosted) {
    const d = await hosted;
    if (!d) throw new Error('Downloads aren’t available in this view.');
    await d.save({ filename: it.name, data: it.blob });
    return;
  }
  const a = document.createElement('a');
  a.href = it.url; a.download = it.name;
  document.body.append(a); a.click(); a.remove();
}

/* ---------- UI ---------- */
let items = [], running = false;
const say = t => { $('msg').textContent = t; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ready = () => items.filter(i => i.blob);

function free(it) {
  if (it.url) URL.revokeObjectURL(it.url);
  if (it.found) for (const g of it.found.groups) (g.urls || []).forEach(u => URL.revokeObjectURL(u));
}

function draw(it) {
  const li = el('li');
  if (it.blob) { const im = el('img'); im.src = it.url; im.alt = ''; li.append(im); } else li.append(el('div', 'ph'));
  const mid = el('div');
  mid.append(el('h2', '', it.blob ? it.name : it.file.name || 'Pasted image'));
  if (it.error) mid.append(el('p', 'meta err', it.error));
  else if (!it.blob) mid.append(el('p', 'meta', 'Cleaning…'));
  else {
    mid.append(el('p', 'meta', it.w + ' × ' + it.h + ', ' + kb(it.blob.size) + (it.from ? ' (reduced from ' + it.from + ', the most this browser can handle)' : '')));
    const f = it.found, d = el('details'), many = n => n + (n === 1 ? ' detail' : ' details');
    mid.append(el('p', 'ok', it.left ? many(it.left) + ' still in the cleaned file' : 'Cleaned file rechecked: 0 embedded details left'));
    d.open = it.open; d.ontoggle = () => { it.open = d.open; };
    d.append(el('summary', '', f.count ? 'Found and removed ' + many(f.count) : f.known ? 'No embedded details in the original' : 'Original file'));
    if (!f.known) d.append(el('p', 'meta', 'This format’s embedded details can’t be listed. The clean JPG is still built only from the visible pixels.'));
    for (const g of f.groups) {
      const dl = el('dl');
      d.append(el('h3', '', g.name + (isEncoding(g) ? ' (replaced with new)' : '')));
      for (const u of g.urls || []) { const im = el('img', 'pic'); im.src = u; im.alt = 'Picture embedded in the original'; d.append(im); }
      for (const [k, v] of g.rows) { const dd = el('dd', '', v); if (v.length > 400) dd.tabIndex = 0; dl.append(el('dt', '', k), dd); }
      d.append(dl);
    }
    const c = el('button', 'copy', 'Copy report');
    c.type = 'button';
    c.onclick = () => navigator.clipboard.writeText(asText(it)).then(() => { c.textContent = 'Copied'; setTimeout(() => { c.textContent = 'Copy report'; }, 1500); }, () => say('The browser blocked copying.'));
    d.append(c); mid.append(d);
  }
  li.append(mid);
  const act = el('div', 'act');
  if (it.blob) {
    const b = el('button', 'save', 'Download JPG');
    b.type = 'button';
    b.onclick = () => save(it).then(() => say('Saved ' + it.name), e => say(e.message || 'The download was cancelled.'));
    act.append(b);
  }
  li.append(act);
  if (it.li) it.li.replaceWith(li); else $('list').append(li);
  it.li = li;
}

function status() {
  const left = items.filter(i => i.dirty).length, n = ready().length;
  $('all').hidden = n < 2 || left > 0;
  $('clear').hidden = !items.length;
  say(left ? 'Cleaning, ' + left + ' to go…' : n ? n + (n === 1 ? ' image is' : ' images are') + ' clean and ready to download.'
    : items.length ? 'None of these could be cleaned.' : 'Cleaned images appear here, ready to download.');
}

async function run() {                                    // one at a time keeps memory low
  if (running) return;
  running = true;
  for (let it; (it = items.find(i => i.dirty));) {
    it.dirty = false;
    status();
    try {
      if (!it.found) it.found = await report(it.file);
      const out = await clean(it.file, $('q').value / 100);
      out.left = total((await inspectImage(new Uint8Array(await out.blob.arrayBuffer()))).groups);
      if (it.url) URL.revokeObjectURL(it.url);
      Object.assign(it, out, { url: URL.createObjectURL(out.blob), error: '' });
    } catch (e) { it.error = e.message || 'This image could not be cleaned.'; it.blob = null; }
    if (items.includes(it)) draw(it); else free(it);
  }
  running = false;
  status();
}

function add(files) {
  const pics = [...files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?|svg|jxl)$/i.test(f.name));
  if (!pics.length) { if (files.length) say('That isn’t an image file.'); return; }
  for (const file of pics) {
    const it = { file, name: randomName(), dirty: true, open: pics.length === 1 };
    items.push(it); draw(it);
  }
  run();
}

$('pick').onclick = () => $('file').click();
$('file').onchange = e => { add(e.target.files); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); add(e.dataTransfer.files); });
addEventListener('paste', e => add(e.clipboardData.files));
$('q').oninput = () => { $('qv').value = $('q').value; };
$('q').onchange = () => {
  try { localStorage.setItem('clean-q', $('q').value); } catch { /* storage off */ }
  for (const i of items) if (!i.error) i.dirty = true;
  run();
};
$('clear').onclick = () => {
  items.forEach(free);
  items = []; $('list').textContent = ''; status();
};
$('all').onclick = async () => {
  const list = ready();
  let n = 0;
  for (const it of list) {
    try { await save(it); n++; } catch { /* declined: go on with the rest */ }
    await new Promise(r => setTimeout(r, 300));           // browsers drop back-to-back downloads
  }
  say('Saved ' + n + ' of ' + list.length + '.');
};
try { const q = localStorage.getItem('clean-q'); if (q) $('q').value = $('qv').value = q; } catch { /* storage off */ }
}
