'use strict';
/* Decode -> redraw pixels on a blank canvas -> encode a new JPEG -> drop every
   segment that isn't needed to decode it. Nothing from the source file except
   its visible pixels can reach the output. */
{
const $ = id => document.getElementById(id);
const latin = (b, s, e) => { let t = ''; for (let i = s; i < e; i++) t += String.fromCharCode(b[i]); return t; };
const utf8 = (b, s, e) => new TextDecoder().decode(b.subarray(s, e));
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

/* ---------- input: list what is there (report only) ---------- */
const TAGS = {
  0x010E: 'Description', 0x010F: 'Camera make', 0x0110: 'Camera model', 0x0131: 'Software', 0x0132: 'Modified',
  0x013B: 'Artist', 0x013C: 'Host computer', 0x8298: 'Copyright', 0x9003: 'Date taken', 0x9004: 'Digitised',
  0x9011: 'Time zone', 0xA420: 'Image ID', 0xA430: 'Owner', 0xA431: 'Camera serial', 0xA433: 'Lens make',
  0xA434: 'Lens model', 0xA435: 'Lens serial'
};
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

function readExif(b, add) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = v.getUint16(0) === 0x4949;
  const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  let count = 0;
  const gps = {}, seen = new Set();
  const ifd = (o, isGps) => {
    if (!o || seen.has(o) || o + 2 > b.length) return;
    seen.add(o);
    const n = u16(o);
    for (let k = 0; k < n; k++) {
      const e = o + 2 + k * 12;
      if (e + 12 > b.length) return;
      const tag = u16(e), type = u16(e + 2), len = u32(e + 4), bytes = (SIZE[type] || 1) * len;
      const at = bytes > 4 ? u32(e + 8) : e + 8;
      if (tag === 0x8769 || tag === 0xA005) { ifd(u32(e + 8)); continue; }
      if (tag === 0x8825) { ifd(u32(e + 8), true); continue; }
      count++;
      if (at + bytes > b.length) continue;
      if (isGps && (tag === 1 || tag === 3)) gps[tag] = latin(b, at, at + 1);
      else if (isGps && (tag === 2 || tag === 4) && len === 3)
        gps[tag] = [0, 1, 2].reduce((s, j) => s + u32(at + j * 8) / (u32(at + j * 8 + 4) || 1) / 60 ** j, 0);
      else if (!isGps && TAGS[tag] && type === 2) {
        const t = utf8(b, at, at + bytes).replace(/\0[\s\S]*$/, '').trim();
        if (t) add(TAGS[tag], t);
      }
    }
    const next = o + 2 + n * 12;
    if (!isGps && next + 4 <= b.length) ifd(u32(next));
  };
  ifd(u32(4));
  if (gps[2] != null && gps[4] != null)
    add('GPS location', (gps[1] === 'S' ? -gps[2] : gps[2]).toFixed(5) + ', ' + (gps[3] === 'W' ? -gps[4] : gps[4]).toFixed(5));
  add('EXIF', count + (count === 1 ? ' tag' : ' tags'));
}

function inspect(b) {
  const found = [];
  const add = (k, t) => found.push([k, String(t).slice(0, 200)]);
  const exif = d => { try { readExif(d, add); } catch { add('EXIF', kb(d.length)); } };
  try {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (b[0] === 0xFF && b[1] === 0xD8) {
      let i = 2;
      while (i + 4 <= b.length && b[i] === 0xFF) {
        const m = b[i + 1];
        if (m === 0xFF) { i++; continue; }
        if (m === 0xDA || m === 0xD9) break;
        const s = i + 4, e = Math.min(b.length, i + 2 + v.getUint16(i + 2)), id = latin(b, s, Math.min(e, s + 32)), size = kb(e - s);
        if (m === 0xE1 && id.startsWith('Exif\0')) exif(b.subarray(s + 6, e));
        else if (m === 0xE1 && id.includes('ns.adobe.com')) add('XMP', size);
        else if (m === 0xED) add('IPTC / Photoshop', size);
        else if (m === 0xE2 && id.startsWith('ICC_')) add('Colour profile', size);
        else if (m === 0xE2 && id.startsWith('MPF')) add('Embedded extra images', size);
        else if (m === 0xEB) add('Content credentials (C2PA)', size);
        else if (m === 0xE0) add('JFIF header', size);
        else if (m === 0xFE) add('Comment', utf8(b, s, e));
        else if (m > 0xE0 && m <= 0xEF) add('App segment ' + (m - 0xE0), size);
        i = e;
      }
    } else if (latin(b, 1, 4) === 'PNG') {
      for (let i = 8; i + 12 <= b.length;) {
        const n = v.getUint32(i), t = latin(b, i + 4, i + 8), s = i + 8, e = Math.min(b.length, s + n);
        if (t === 'eXIf') exif(b.subarray(s, e));
        else if (t === 'tEXt' || t === 'iTXt' || t === 'zTXt') {
          const z = b.indexOf(0, s), key = latin(b, s, z);
          add('Text: ' + key, t === 'tEXt' ? latin(b, z + 1, e) : kb(n));
        }
        else if (t === 'iCCP') add('Colour profile', kb(n));
        else if (t === 'caBX') add('Content credentials (C2PA)', kb(n));
        else if (t === 'tIME') add('Modified', v.getUint16(s) + '-' + String(b[s + 2]).padStart(2, '0') + '-' + String(b[s + 3]).padStart(2, '0'));
        else if (t === 'pHYs') add('Print resolution', Math.round(v.getUint32(s) * .0254) + ' dpi');
        i = e + 4;
      }
    } else if (latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WEBP') {
      for (let i = 12; i + 8 <= b.length;) {
        const t = latin(b, i, i + 4), n = v.getUint32(i + 4, true), s = i + 8;
        if (t === 'EXIF') exif(b.subarray(latin(b, s, s + 4) === 'Exif' ? s + 6 : s, s + n));
        else if (t === 'XMP ') add('XMP', kb(n));
        else if (t === 'ICCP') add('Colour profile', kb(n));
        else if (t === 'C2PA') add('Content credentials (C2PA)', kb(n));
        i = s + n + (n & 1);
      }
    }
  } catch { /* a damaged header only shortens the report */ }
  return found;
}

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

function draw(it) {
  const li = el('li');
  if (it.blob) { const im = el('img'); im.src = it.url; im.alt = ''; li.append(im); } else li.append(el('div', 'ph'));
  const mid = el('div');
  mid.append(el('h2', '', it.blob ? it.name : it.file.name || 'Pasted image'));
  if (it.error) mid.append(el('p', 'meta err', it.error));
  else if (!it.blob) mid.append(el('p', 'meta', 'Cleaning…'));
  else {
    mid.append(el('p', 'meta', it.w + ' × ' + it.h + ', ' + kb(it.blob.size) + (it.from ? ' (reduced from ' + it.from + ', the most this browser can handle)' : '')));
    if (it.found.length) {
      const d = el('details'), dl = el('dl');
      d.open = it.open; d.ontoggle = () => { it.open = d.open; };
      d.append(el('summary', '', 'Removed ' + it.found.length + (it.found.length === 1 ? ' item' : ' items')));
      for (const [k, t] of it.found) dl.append(el('dt', '', k), el('dd', '', t));
      d.append(dl); mid.append(d);
    } else mid.append(el('p', 'meta', 'No embedded metadata was found in the original.'));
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
      if (!it.found) it.found = inspect(new Uint8Array(await it.file.arrayBuffer()));
      const out = await clean(it.file, $('q').value / 100);
      if (it.url) URL.revokeObjectURL(it.url);
      Object.assign(it, out, { url: URL.createObjectURL(out.blob), error: '' });
    } catch (e) { it.error = e.message || 'This image could not be cleaned.'; it.blob = null; }
    if (items.includes(it)) draw(it); else if (it.url) URL.revokeObjectURL(it.url);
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
  for (const i of items) if (i.url) URL.revokeObjectURL(i.url);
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
