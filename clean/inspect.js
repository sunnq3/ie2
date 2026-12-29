'use strict';
/* Reads everything embedded in an image file and returns it for display:
   [{ name, rows: [[field, value], ...], pics: [Blob, ...] }, ...]
   Report only: the cleaner never uses this to decide what to remove. */
const inspectImage = (() => {
const MAX = 20000;                                        // characters shown for one value
const latin = (b, s = 0, e = b.length) => { let t = ''; for (let i = s; i < Math.min(e, b.length); i++) t += String.fromCharCode(b[i]); return t; };
const utf8 = b => new TextDecoder().decode(b);
const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const size = n => n.toLocaleString('en') + (n === 1 ? ' byte' : ' bytes');
const hex = (b, n = b.length) => [...b.subarray(0, n)].map(x => x.toString(16).padStart(2, '0')).join(' ');
const join = parts => { const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
const find = (b, text, from = 0) => {
  outer: for (let i = from; i <= b.length - text.length; i++) { for (let j = 0; j < text.length; j++) if (b[i + j] !== text.charCodeAt(j)) continue outer; return i; }
  return -1;
};
const words = b => (latin(b.subarray(0, 200000)).match(/[ -~]{5,}/g) || []).filter(w => /[A-Za-z]{3}|\d{4}/.test(w));
function binary(b) {                                      // unknown data: size, plus any text or first bytes
  if (b.length && b.every(x => (x >= 32 && x < 127) || x === 9 || x === 10 || x === 13)) return latin(b);
  if (b.length <= 32) return hex(b) || 'empty';
  const w = words(b);
  return size(b.length) + (w.length ? '. Readable text: ' + w.slice(0, 60).join(' | ') : '. Starts ' + hex(b, 16));
}
async function inflate(b) {
  const s = new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

class Report {
  constructor() { this.groups = []; }
  group(name) {
    let g = this.groups.find(x => x.name === name);
    if (!g) this.groups.push(g = { name, rows: [], pics: [] });
    return g;
  }
  add(name, key, value) {
    let t = String(value).replace(/\0+$/, '').replace(/[\0-\x08\x0b-\x1f]/g, ' ').trim();
    if (t.length > MAX) t = t.slice(0, MAX) + '… (' + t.length.toLocaleString('en') + ' characters in total)';
    this.group(name).rows.push([key, t || '(empty)']);
  }
  // Run one reader; damaged data still gets listed.
  async part(name, b, fn) { try { await fn(this, b, name); } catch { this.add(name, 'Unreadable data', binary(b)); } }
}

/* ---------- EXIF ---------- */
const names = s => Object.fromEntries(s.trim().split(/\s*\n\s*/).flatMap(l => l.split(/\s*,\s*/)).filter(Boolean).map(p => { const i = p.indexOf(' '); return [parseInt(p.slice(0, i), 16), p.slice(i + 1)]; }));
const MAIN = names(`fe Subfile type,100 Image width,101 Image height,102 Bits per sample,103 Compression,106 Photometric interpretation,10d Document name
10e Description,10f Camera make,110 Camera model,111 Strip offsets,112 Orientation,115 Samples per pixel,116 Rows per strip,117 Strip byte counts
11a X resolution,11b Y resolution,11c Planar configuration,11d Page name,128 Resolution unit,129 Page number,12d Transfer function,131 Software,132 Date modified
13b Artist,13c Host computer,13d Predictor,13e White point,13f Primary chromaticities,142 Tile width,143 Tile length,201 Thumbnail offset,202 Thumbnail length
211 YCbCr coefficients,212 YCbCr subsampling,213 YCbCr positioning,214 Reference black and white,2bc XMP packet,1000 Related image format,4746 Rating,4749 Rating percent
8298 Copyright,83bb IPTC data,8649 Photoshop data,8773 Colour profile,829a Exposure time,829d F-number,8822 Exposure program,8824 Spectral sensitivity,8827 ISO
8828 Opto-electric conversion,882a Time zone offset,882b Self-timer mode,8830 Sensitivity type,8831 Standard output sensitivity,8832 Recommended exposure index
8833 ISO speed,8834 ISO speed latitude yyy,8835 ISO speed latitude zzz,9000 EXIF version,9003 Date taken,9004 Date digitised,9010 Time zone (modified)
9011 Time zone (taken),9012 Time zone (digitised),9101 Components configuration,9102 Compressed bits per pixel,9201 Shutter speed value,9202 Aperture value
9203 Brightness value,9204 Exposure compensation,9205 Max aperture value,9206 Subject distance,9207 Metering mode,9208 Light source,9209 Flash,920a Focal length
9211 Image number,9214 Subject area,927c Maker note,9286 User comment,9290 Sub-second (modified),9291 Sub-second (taken),9292 Sub-second (digitised)
9400 Ambient temperature,9401 Humidity,9402 Pressure,9403 Water depth,9404 Acceleration,9405 Camera elevation angle,9c9b Windows title,9c9c Windows comment
9c9d Windows author,9c9e Windows keywords,9c9f Windows subject,a000 Flashpix version,a001 Colour space,a002 Pixel width,a003 Pixel height,a004 Related sound file
a20b Flash energy,a20c Spatial frequency response,a20e Focal plane X resolution,a20f Focal plane Y resolution,a210 Focal plane resolution unit,a214 Subject location
a215 Exposure index,a217 Sensing method,a300 File source,a301 Scene type,a302 CFA pattern,a401 Custom rendered,a402 Exposure mode,a403 White balance
a404 Digital zoom ratio,a405 Focal length in 35mm film,a406 Scene capture type,a407 Gain control,a408 Contrast,a409 Saturation,a40a Sharpness
a40b Device setting description,a40c Subject distance range,a420 Unique image ID,a430 Camera owner,a431 Camera serial number,a432 Lens specification,a433 Lens make
a434 Lens model,a435 Lens serial number,a436 Image title,a437 Photographer,a438 Image editor,a439 Camera firmware,a43a Raw developing software
a43b Image editing software,a43c Metadata editing software,a460 Composite image,a461 Composite image count,a462 Composite exposure times,a500 Gamma
c4a5 Print image matching,ea1c Padding,ea1d Offset schema`);
const GPS = names(`0 GPS version,1 Latitude reference,2 Latitude,3 Longitude reference,4 Longitude,5 Altitude reference,6 Altitude,7 GPS time (UTC),8 Satellites
9 Receiver status,a Measure mode,b Dilution of precision,c Speed unit,d Speed,e Track reference,f Track,10 Image direction reference,11 Image direction,12 Map datum
13 Destination latitude reference,14 Destination latitude,15 Destination longitude reference,16 Destination longitude,17 Destination bearing reference,18 Destination bearing
19 Destination distance unit,1a Destination distance,1b Processing method,1c Area information,1d GPS date,1e Differential correction,1f Horizontal positioning error`);
const INTEROP = { 1: 'Interoperability index', 2: 'Interoperability version' };
const ENUM = {
  0x112: ['', 'Normal', 'Mirrored', 'Rotated 180°', 'Flipped', 'Mirrored, rotated 270°', 'Rotated 90° clockwise', 'Mirrored, rotated 90°', 'Rotated 270° clockwise'],
  0x103: { 1: 'Uncompressed', 6: 'JPEG', 7: 'JPEG' }, 0x128: ['', 'None', 'Inches', 'Centimetres'], 0xA210: ['', 'None', 'Inches', 'Centimetres'], 0x213: ['', 'Centred', 'Co-sited'],
  0x8822: ['Not defined', 'Manual', 'Program', 'Aperture priority', 'Shutter priority', 'Creative', 'Action', 'Portrait', 'Landscape'],
  0x8830: ['Unknown', 'Standard output sensitivity', 'Recommended exposure index', 'ISO speed'],
  0x9207: { 0: 'Unknown', 1: 'Average', 2: 'Centre-weighted', 3: 'Spot', 4: 'Multi-spot', 5: 'Pattern', 6: 'Partial', 255: 'Other' },
  0x9208: { 0: 'Unknown', 1: 'Daylight', 2: 'Fluorescent', 3: 'Tungsten', 4: 'Flash', 9: 'Fine weather', 10: 'Cloudy', 11: 'Shade' },
  0xA001: { 1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated' }, 0xA217: { 1: 'Not defined', 2: 'One-chip colour area', 3: 'Two-chip', 4: 'Three-chip', 7: 'Trilinear' },
  0xA401: ['Normal', 'Custom'], 0xA402: ['Auto', 'Manual', 'Auto bracket'], 0xA403: ['Auto', 'Manual'], 0xA406: ['Standard', 'Landscape', 'Portrait', 'Night'],
  0xA407: ['None', 'Low gain up', 'High gain up', 'Low gain down', 'High gain down'], 0xA408: ['Normal', 'Low', 'High'], 0xA409: ['Normal', 'Low', 'High'], 0xA40A: ['Normal', 'Soft', 'Hard'],
  0xA40C: ['Unknown', 'Macro', 'Close', 'Distant'], 0xA460: ['Unknown', 'Not composite', 'Composite', 'Composite taken while shooting']
};
const BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const num = n => String(+n.toFixed(6));

async function exif(r, b, label) {
  if (latin(b, 0, 4) === 'Exif') b = b.subarray(6);
  const v = view(b), le = latin(b, 0, 2) === 'II';
  if (!le && latin(b, 0, 2) !== 'MM') throw 0;
  const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
  const base = label.replace(/EXIF$/, ''), seen = new Set(), gps = {}, embedded = [];
  const one = (type, o) => {
    switch (type) {
      case 3: return u16(o); case 4: return u32(o); case 6: return v.getInt8(o); case 8: return v.getInt16(o, le); case 9: return v.getInt32(o, le);
      case 5: return u32(o) / u32(o + 4); case 10: return v.getInt32(o, le) / v.getInt32(o + 4, le);
      case 11: return v.getFloat32(o, le); case 12: return v.getFloat64(o, le); default: return b[o];
    }
  };
  const ifd = (o, group, dict) => {
    if (!o || seen.has(o) || o + 2 > b.length) return;
    seen.add(o);
    const n = u16(o), thumb = {};
    for (let k = 0; k < n; k++) {
      const e = o + 2 + k * 12;
      if (e + 12 > b.length) { r.add(group, 'Directory', 'Cut short'); return; }
      const tag = u16(e), type = u16(e + 2), len = u32(e + 4), total = (BYTES[type] || 1) * len;
      if (tag === 0x8769) { ifd(u32(e + 8), base + 'EXIF', MAIN); continue; }
      if (tag === 0x8825) { ifd(u32(e + 8), base + 'GPS location', GPS); continue; }
      if (tag === 0xA005) { ifd(u32(e + 8), base + 'EXIF', INTEROP); continue; }
      const at = total > 4 ? u32(e + 8) : e + 8, key = dict[tag] || 'Tag 0x' + tag.toString(16).padStart(4, '0');
      if (at + total > b.length) { r.add(group, key, 'Points outside the file'); continue; }
      const raw = b.subarray(at, at + total), isGps = dict === GPS;
      if (dict === MAIN && tag === 0x2BC) { embedded.push(['XMP', raw, xmp]); continue; }
      if (dict === MAIN && tag === 0x83BB) { embedded.push(['IPTC', raw, iptc]); continue; }
      if (dict === MAIN && tag === 0x8649) { embedded.push(['Photoshop', raw, photoshop]); continue; }
      if (dict === MAIN && tag === 0x8773) { embedded.push(['Colour profile', raw, icc]); continue; }
      let t;
      if (type === 2) t = utf8(raw);
      else if (dict === MAIN && tag >= 0x9C9B && tag <= 0x9C9F) t = new TextDecoder('utf-16le').decode(raw);
      else if ((dict === MAIN && tag === 0x9286) || (isGps && (tag === 0x1B || tag === 0x1C))) {
        const cs = latin(raw, 0, 8), body = raw.subarray(8);
        t = cs.startsWith('UNICODE') ? new TextDecoder(body[0] === 0 ? 'utf-16be' : 'utf-16le').decode(body)
          : cs.startsWith('ASCII') || cs === '\0'.repeat(8) ? utf8(body) : utf8(raw);
      }
      else if (type === 7 && raw.length && raw.every(x => x >= 32 && x < 127)) t = latin(raw);
      else if (type === 7 && total > 4) t = binary(raw);
      else {
        const vals = [];
        for (let j = 0; j < Math.min(len, 256); j++) vals.push(one(type, at + j * (BYTES[type] || 1)));
        if (isGps && [2, 4, 0x14, 0x16].includes(tag) && len === 3) {
          const d = vals[0] + vals[1] / 60 + vals[2] / 3600;
          gps[tag] = d; t = num(vals[0]) + '° ' + num(vals[1]) + '′ ' + num(vals[2]) + '″';
        }
        else if (isGps && tag === 7 && len === 3) t = vals.map(x => num(x).padStart(2, '0')).join(':');
        else if (isGps && tag === 5) t = vals[0] ? 'Below sea level' : 'Above sea level';
        else if (isGps && tag === 6) t = num(vals[0]) + ' m';
        else if (isGps && tag === 0) t = vals.join('.');
        else if (dict === MAIN && tag === 0x829A && vals[0] > 0 && vals[0] < 1) t = '1/' + num(+(1 / vals[0]).toFixed(1)) + ' s';
        else if (dict === MAIN && tag === 0x829D) t = 'f/' + num(vals[0]);
        else if (dict === MAIN && tag === 0x920A) t = num(vals[0]) + ' mm';
        else if (dict === MAIN && tag === 0x9209) t = (vals[0] & 1 ? 'Fired' : 'Did not fire') + ' (' + vals[0] + ')';
        else if (dict === MAIN && ENUM[tag] && ENUM[tag][vals[0]]) t = ENUM[tag][vals[0]];
        else t = vals.map(x => Number.isInteger(x) ? x : Number.isFinite(x) ? num(x) : 'unknown').join(', ') + (len > 256 ? '… (' + len + ' values)' : '');
      }
      if (isGps && (tag === 1 || tag === 3)) gps[tag] = latin(raw, 0, 1);
      if (tag === 0x201) thumb.at = one(type, at);
      if (tag === 0x202) thumb.len = one(type, at);
      r.add(group, key, t);
    }
    if (thumb.at && thumb.len && thumb.at + thumb.len <= b.length)
      r.group(group).pics.push(new Blob([b.subarray(thumb.at, thumb.at + thumb.len)], { type: 'image/jpeg' }));
    const next = o + 2 + n * 12;
    if (dict === MAIN && group === base + 'Camera and file details' && next + 4 <= b.length) ifd(u32(next), base + 'Embedded thumbnail', MAIN);
  };
  ifd(u32(4), base + 'Camera and file details', MAIN);
  if (gps[2] != null && gps[4] != null)
    r.group(base + 'GPS location').rows.unshift(['Coordinates', (gps[1] === 'S' ? -gps[2] : gps[2]).toFixed(6) + ', ' + (gps[3] === 'W' ? -gps[4] : gps[4]).toFixed(6)]);
  for (const [name, raw, fn] of embedded) await r.part(base + name, raw, fn);
}

/* ---------- XMP ---------- */
async function xmp(r, b, label) {
  const text = utf8(b).replace(/^\uFEFF/, '');
  const s = text.search(/<(x:xmpmeta|x:xapmeta|rdf:RDF)\b/), end = Math.max(text.lastIndexOf('</x:xmpmeta>'), text.lastIndexOf('</x:xapmeta>'));
  const doc = s < 0 ? null : new DOMParser().parseFromString(end > s ? text.slice(s, end + 12) : text.slice(s, text.lastIndexOf('</rdf:RDF>') + 10), 'application/xml');
  if (!doc || doc.getElementsByTagName('parsererror').length) { r.add(label, 'Raw text', text); return; }
  const before = r.group(label).rows.length;
  const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
  const walk = (el, path) => {
    const wrap = el.namespaceURI === RDF || /^(xmpmeta|xapmeta)$/.test(el.localName);
    const kids = [...el.children];
    let here = path;
    if (!wrap) here = path ? path + ' › ' + el.nodeName : el.nodeName;
    else if (el.localName === 'li' && [...el.parentNode.children].length > 1) here = path + ' [' + ([...el.parentNode.children].indexOf(el) + 1) + ']';
    for (const a of el.attributes) {
      if (a.name.startsWith('xmlns') || a.name === 'rdf:parseType' || (a.name === 'rdf:about' && !a.value)) continue;
      r.add(label, (here ? here + ' › ' : '') + a.name, a.value);
    }
    if (!kids.length && el.textContent.trim()) r.add(label, here || el.nodeName, el.textContent);
    kids.forEach(k => walk(k, here));
  };
  walk(doc.documentElement, '');
  if (r.group(label).rows.length === before) r.add(label, 'Empty packet', size(b.length));
}

/* ---------- IPTC and Photoshop ---------- */
const IPTC = { 0: 'Record version', 3: 'Object type', 4: 'Object attribute', 5: 'Title', 7: 'Edit status', 10: 'Urgency', 12: 'Subject reference', 15: 'Category', 20: 'Supplemental category', 22: 'Fixture ID',
  25: 'Keyword', 26: 'Location code', 27: 'Location name', 30: 'Release date', 35: 'Release time', 37: 'Expiry date', 38: 'Expiry time', 40: 'Special instructions', 55: 'Date created', 60: 'Time created',
  62: 'Digital creation date', 63: 'Digital creation time', 65: 'Originating program', 70: 'Program version', 75: 'Object cycle', 80: 'Author', 85: 'Author’s job title', 90: 'City', 92: 'Sub-location',
  95: 'State or province', 100: 'Country code', 101: 'Country', 103: 'Transmission reference', 105: 'Headline', 110: 'Credit', 115: 'Source', 116: 'Copyright notice', 118: 'Contact', 120: 'Caption',
  121: 'Local caption', 122: 'Caption writer', 130: 'Image type', 131: 'Image orientation', 135: 'Language' };
async function iptc(r, b, label) {
  let i = 0;
  while (i + 5 <= b.length && b[i] === 0x1C) {
    const rec = b[i + 1], ds = b[i + 2], n = b[i + 3] << 8 | b[i + 4], d = b.subarray(i + 5, i + 5 + n);
    if (n & 0x8000) break;
    const key = rec === 2 && IPTC[ds] || (rec === 1 && ds === 90 ? 'Character set' : 'Field ' + rec + ':' + ds);
    r.add(label, key, (rec === 2 && ds === 0) || d.some(x => x < 9) ? binary(d) : d[0] === 0x1B ? (latin(d) === '\x1b%G' ? 'UTF-8' : hex(d)) : utf8(d));
    i += 5 + n;
  }
  if (b.subarray(i).some(x => x)) r.add(label, 'Other data', binary(b.subarray(i)));
}
const PS = { 0x3ED: 'Resolution', 0x3EE: 'Alpha channel names', 0x3F3: 'Print flags', 0x3F5: 'Halftone information', 0x3F8: 'Transfer functions', 0x400: 'Layer state', 0x402: 'Layer groups', 0x406: 'Saved JPEG quality',
  0x408: 'Grid and guides', 0x40A: 'Copyright flag', 0x40B: 'URL', 0x40D: 'Global lighting angle', 0x414: 'Document ID seed', 0x419: 'Global altitude', 0x41A: 'Slices', 0x41E: 'URL list',
  0x421: 'Version information', 0x425: 'IPTC checksum', 0x426: 'Print scale', 0x428: 'Pixel aspect ratio', 0x42D: 'Layer selection', 0x43A: 'Print information', 0x43B: 'Print style', 0x2710: 'Print flags information' };
async function photoshop(r, b, label) {
  const v = view(b), base = label.replace(/Photoshop$/, '');
  let i = latin(b, 0, 13) === 'Photoshop 3.0' ? 14 : 0;
  while (i + 12 <= b.length && /^(8BIM|MeSa|PHUT|AgHg|DCSR)$/.test(latin(b, i, i + 4))) {
    const id = v.getUint16(i + 4), nl = b[i + 6], p = i + 6 + (nl + 2 & ~1), n = v.getUint32(p), d = b.subarray(p + 4, p + 4 + n);
    if (id === 0x404) await r.part(base + 'IPTC', d, iptc);
    else if (id === 0x422) await r.part(base + 'EXIF', d, exif);
    else if (id === 0x424) await r.part(base + 'XMP', d, xmp);
    else if (id === 0x40F) await r.part(base + 'Colour profile', d, icc);
    else if (id === 0x40C && n > 28) { r.add(label, 'Preview image', size(n - 28)); r.group(label).pics.push(new Blob([d.subarray(28)], { type: 'image/jpeg' })); }
    else if (id === 0x3ED && n >= 16) r.add(label, 'Resolution', num(view(d).getUint32(0) / 65536) + ' × ' + num(view(d).getUint32(8) / 65536) + ' dpi');
    else if (id === 0x40A) r.add(label, 'Copyright flag', d[0] ? 'Copyrighted' : 'Not marked');
    else if (id === 0x425) r.add(label, PS[id], hex(d));
    else r.add(label, PS[id] || 'Resource 0x' + id.toString(16).padStart(4, '0'), id === 0x40B ? latin(d) : binary(d));
    i = p + 4 + n + (n & 1);
  }
  if (b.subarray(i).some(x => x)) r.add(label, 'Other data', binary(b.subarray(i)));
}

/* ---------- ICC colour profile ---------- */
async function icc(r, b, label) {
  const v = view(b), a = (k, s, n) => { const t = latin(b, s, s + n).replace(/\0/g, '').trim(); if (t) r.add(label, k, t); };
  if (latin(b, 36, 40) !== 'acsp') throw 0;
  r.add(label, 'Size', size(b.length));
  const text = (o, n) => {
    const t = latin(b, o, o + 4);
    if (t === 'text') return latin(b, o + 8, o + n);
    if (t === 'desc') return latin(b, o + 12, o + 12 + v.getUint32(o + 8));
    if (t === 'mluc') return [...new Set(Array.from({ length: v.getUint32(o + 8) }, (_, k) => {
      const q = o + 16 + k * 12, l = v.getUint32(q + 4), at = o + v.getUint32(q + 8);
      return new TextDecoder('utf-16be').decode(b.subarray(at, at + l));
    }))].join(' | ');
    return null;
  };
  const label2 = { desc: 'Name', cprt: 'Copyright', dmnd: 'Device maker', dmdd: 'Device model', vued: 'Viewing conditions', tech: 'Technology' };
  const other = [];
  for (let k = 0, n = v.getUint32(128); k < n && 144 + k * 12 <= b.length; k++) {
    const o = 132 + k * 12, sig = latin(b, o, o + 4), t = text(v.getUint32(o + 4), v.getUint32(o + 8));
    if (t != null) r.add(label, label2[sig] || 'Text “' + sig.trim() + '”', t); else other.push(sig.trim());
  }
  a('Colour space', 16, 4); a('Connection space', 20, 4); a('Device class', 12, 4); a('Colour engine', 4, 4); a('Platform', 40, 4);
  a('Manufacturer', 48, 4); a('Model', 52, 4); a('Creator', 80, 4);
  r.add(label, 'Version', b[8] + '.' + (b[9] >> 4) + '.' + (b[9] & 15));
  const d = [0, 1, 2, 3, 4, 5].map(k => String(v.getUint16(24 + k * 2)).padStart(2, '0'));
  if (+d[0]) r.add(label, 'Created', d.slice(0, 3).join('-') + ' ' + d.slice(3).join(':'));
  if (b.subarray(84, 100).some(x => x)) r.add(label, 'Profile ID', hex(b.subarray(84, 100)));
  if (other.length) r.add(label, 'Colour tables', other.join(', '));
}

/* ---------- Content credentials (C2PA): JUMBF boxes holding CBOR and JSON ---------- */
function cbor(b) {
  const v = view(b); let p = 0;
  const read = depth => {
    if (depth > 40) throw 0;
    const h = b[p++], mt = h >> 5, ai = h & 31;
    if (h === undefined) throw 0;
    let n = ai;
    if (ai === 24) n = b[p++]; else if (ai === 25) { if (mt !== 7) n = v.getUint16(p); p += 2; } else if (ai === 26) { n = mt === 7 ? v.getFloat32(p) : v.getUint32(p); p += 4; }
    else if (ai === 27) { n = mt === 7 ? v.getFloat64(p) : Number(v.getBigUint64(p)); p += 8; }
    const open = ai === 31, more = k => open ? b[p] !== 0xFF || (p++, false) : k < n;
    if (mt === 0) return n;
    if (mt === 1) return -1 - n;
    if (mt === 2 || mt === 3) {
      let d;
      if (open) { const out = []; while (more()) out.push(read(depth + 1)); return mt === 3 ? out.join('') : out; }
      if (p + n > b.length) throw 0;
      d = b.subarray(p, p + n); p += n;
      return mt === 3 ? utf8(d) : d;
    }
    if (mt === 4) { const o = []; for (let k = 0; more(k); k++) o.push(read(depth + 1)); return o; }
    if (mt === 5) { const o = new Map(); for (let k = 0; more(k); k++) { const key = read(depth + 1); o.set(typeof key === 'object' ? 'key' : String(key), read(depth + 1)); } return o; }
    if (mt === 6) return read(depth + 1);
    return ai === 20 ? false : ai === 21 ? true : ai === 22 || ai === 23 ? null : n;
  };
  return read(0);
}
function flat(r, label, key, x) {
  if (x instanceof Uint8Array) r.add(label, key, x.length <= 64 ? hex(x) : binary(x));
  else if (Array.isArray(x)) x.length ? x.forEach((y, i) => flat(r, label, key + (x.length > 1 ? ' [' + (i + 1) + ']' : ''), y)) : r.add(label, key, '(empty list)');
  else if (x instanceof Map) x.forEach((y, k) => flat(r, label, key + ' › ' + k, y));
  else if (x && typeof x === 'object') Object.entries(x).forEach(([k, y]) => flat(r, label, key + ' › ' + k, y));
  else r.add(label, key, x);
}
async function c2pa(r, b, label) {
  const boxes = (d, path) => {
    const v = view(d); let i = 0, name = path;
    while (i + 8 <= d.length) {
      let n = v.getUint32(i), h = 8; const t = latin(d, i + 4, i + 8);
      if (n === 1) { n = Number(v.getBigUint64(i + 8)); h = 16; } else if (n === 0) n = d.length - i;
      if (n < h) break;
      const c = d.subarray(i + h, i + n);
      if (t === 'jumd') { const z = c.indexOf(0, 17); if (c[16] & 2) name = (path ? path + ' › ' : '') + utf8(c.subarray(17, z < 0 ? c.length : z)); }
      else if (t === 'jumb') boxes(c, name);
      else if (t === 'cbor') { try { flat(r, label, name, cbor(c)); } catch { r.add(label, name, binary(c)); } }
      else if (t === 'json') { try { flat(r, label, name, JSON.parse(utf8(c))); } catch { r.add(label, name, utf8(c)); } }
      else if (t === 'bidb' && c[0] === 0xFF && c[1] === 0xD8) { r.add(label, name, 'Image, ' + size(c.length)); r.group(label).pics.push(new Blob([c], { type: 'image/jpeg' })); }
      else if (t === 'bfdb') r.add(label, name + ' › type', latin(c, 1).replace(/\0/g, ' '));
      else if (t !== 'free') r.add(label, name + ' › ' + t, binary(c));
      i += n;
    }
  };
  r.add(label, 'Size', size(b.length));
  boxes(b, '');
  // Every path starts with the manifest's long ID: state it once, one group per manifest.
  const g = r.group(label), rows = g.rows, ids = [];
  g.rows = [];
  for (const [k, t] of rows) {
    const [, id, rest] = /^(?:c2pa › )?(\S*urn:\S+) › (.*)$/.exec(k) || [];
    if (!id) { g.rows.push([k, t]); continue; }
    if (!ids.includes(id)) ids.push(id);
    const n = ids.indexOf(id), to = n ? r.group(label + ', manifest ' + (n + 1)) : g;
    if (!to.rows.some(x => x[0] === 'Manifest ID')) to.rows.push(['Manifest ID', id]);
    to.rows.push([rest.replace(/^c2pa\.assertions › /, ''), t]);
  }
}

/* ---------- containers ---------- */
async function jpeg(r, b, pre) {
  const v = view(b), iccParts = [], ps = [], jumbf = new Map(), ext = new Map(), tables = [];
  const enc = pre + 'JPG encoding';
  let i = 2, eoi = b.length;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xFF) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xFF) { i++; continue; }
    if (m === 0xD9) { eoi = i + 2; break; }
    if (m === 0 || m === 1 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
    const e = Math.min(b.length, i + 2 + v.getUint16(i + 2)), d = b.subarray(i + 4, e), id = latin(d, 0, 40);
    if (m === 0xDA) { i = e; while (i + 1 < b.length && !(b[i] === 0xFF && b[i + 1] !== 0 && b[i + 1] !== 0xFF && !(b[i + 1] >= 0xD0 && b[i + 1] <= 0xD7))) i++; continue; }
    if (m === 0xE0 && id.startsWith('JFIF\0')) {
      const g = pre + 'JFIF header';
      r.add(g, 'Version', d[5] + '.' + String(d[6]).padStart(2, '0'));
      r.add(g, 'Density', view(d).getUint16(8) + ' × ' + view(d).getUint16(10) + [' (aspect ratio)', ' dpi', ' dots per cm'][d[7]]);
      if (d[12] && d[13]) r.add(g, 'Thumbnail', d[12] + ' × ' + d[13]);
    }
    else if (m === 0xE1 && id.startsWith('Exif\0')) await r.part(pre + 'EXIF', d, exif);
    else if (m === 0xE1 && id.startsWith('http://ns.adobe.com/xap/1.0/\0')) await r.part(pre + 'XMP', d.subarray(29), xmp);
    else if (m === 0xE1 && id.startsWith('http://ns.adobe.com/xmp/extension/\0')) { const k = latin(d, 35, 67); if (!ext.has(k)) ext.set(k, []); ext.get(k).push([view(d).getUint32(71), d.subarray(75)]); }
    else if (m === 0xE2 && id.startsWith('ICC_PROFILE\0')) iccParts.push([d[12], d.subarray(14)]);
    else if (m === 0xE2 && id.startsWith('MPF\0')) r.add(pre + 'Multi-picture index', 'Data', binary(d.subarray(4)));
    else if (m === 0xED && id.startsWith('Photoshop 3.0\0')) ps.push(d.subarray(14));
    else if (m === 0xEB && id.startsWith('JP')) {               // long boxes are split; later parts repeat the 8-byte box header
      const k = view(d).getUint16(2); if (!jumbf.has(k)) jumbf.set(k, []);
      jumbf.get(k).push([view(d).getUint32(4), d.subarray(8)]);
    }
    else if (m === 0xEE && id.startsWith('Adobe')) r.add(pre + 'Adobe marker', 'Colour transform', ['None (RGB or CMYK)', 'YCbCr', 'YCCK'][d[11]] || d[11]);
    else if (m === 0xFE) r.add(pre + 'Comment', 'Text', utf8(d));
    else if (m >= 0xE0 && m <= 0xEF) r.add(pre + 'App segments', 'APP' + (m - 0xE0) + ' ' + (id.match(/^[ -~]+/) || [''])[0], binary(d));
    else if (m === 0xDB) for (let p = 0; p < d.length;) { const n = d[p] >> 4 ? 128 : 64; tables.push([d[p] & 15, d.subarray(p + 1, p + 1 + n)]); p += 1 + n; }
    else if (m === 0xDD) r.add(enc, 'Restart interval', view(d).getUint16(0));
    else if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
      r.add(enc, 'Process', { 0xC0: 'Baseline', 0xC1: 'Extended', 0xC2: 'Progressive' }[m] || 'Type ' + (m - 0xC0));
      if (d[5] > 1) r.add(enc, 'Colour sampling', Array.from({ length: d[5] }, (_, k) => (d[7 + k * 3] >> 4) + '×' + (d[7 + k * 3] & 15)).join(', '));
    }
    i = e;
  }
  const sorted = p => join(p.sort((x, y) => x[0] - y[0]).map(x => x[1]));
  for (const p of ext.values()) await r.part(pre + 'XMP (extended)', sorted(p), xmp);
  if (ps.length) await r.part(pre + 'Photoshop', join(ps), photoshop);
  if (iccParts.length) await r.part(pre + 'Colour profile', sorted(iccParts), icc);
  for (const p of jumbf.values()) await r.part(pre + 'Content credentials (C2PA)', sorted(p.map(([n, d], k, all) => [n, n === Math.min(...all.map(x => x[0])) ? d : d.subarray(8)])), c2pa);
  for (const [n, t] of tables) r.add(enc, 'Compression table ' + n, [...t].join(' '));
  if (eoi < b.length) await trailer(r, b.subarray(eoi), pre);
}

async function trailer(r, b, pre) {
  const g = pre + 'Data after the image', j = find(b, '\xFF\xD8\xFF'), mp4 = find(b, 'ftyp');
  r.add(g, 'Size', size(b.length));
  if (j >= 0) {
    r.add(g, 'Contains', 'Another JPG image');
    if (!pre) await r.part('Second image: contents', b.subarray(j), (rr, d) => jpeg(rr, d, 'Second image: '));
  }
  if (mp4 >= 4) r.add(g, 'Contains', 'A video clip (motion photo)');
  if (j < 0 && mp4 < 4) r.add(g, 'Content', binary(b));
}

async function png(r, b) {
  const v = view(b);
  let i = 8;
  while (i + 12 <= b.length) {
    const n = v.getUint32(i), t = latin(b, i + 4, i + 8), d = b.subarray(i + 8, i + 8 + n), x = d.length ? view(d) : null;
    if (t === 'tEXt' || t === 'zTXt' || t === 'iTXt') await r.part('PNG text', d, async () => {
      const z = d.indexOf(0), key = latin(d, 0, z);
      let body = d.subarray(z + 1);
      if (t === 'zTXt') body = await inflate(body.subarray(1));
      if (t === 'iTXt') { const packed = body[0], l = body.indexOf(0, 2), q = body.indexOf(0, l + 1); body = body.subarray(q + 1); if (packed) body = await inflate(body); }
      const text = t === 'iTXt' ? utf8(body) : latin(body), raw = /^Raw profile type (\w+)/.exec(key);
      if (key === 'XML:com.adobe.xmp') await r.part('XMP', body, xmp);
      else if (raw) {                                      // ImageMagick stores whole blocks as hex text
        const bytes = new Uint8Array((text.trim().split('\n').slice(2).join('').replace(/\s/g, '').match(/../g) || []).map(h => parseInt(h, 16)));
        const kind = { exif: ['EXIF', exif], app1: bytes[0] === 0x45 ? ['EXIF', exif] : ['XMP', xmp], xmp: ['XMP', xmp], iptc: ['Photoshop', photoshop], '8bim': ['Photoshop', photoshop], icc: ['Colour profile', icc] }[raw[1].toLowerCase()];
        if (kind) await r.part(kind[0], bytes, kind[1]); else r.add('PNG text', key, binary(bytes));
      }
      else r.add('PNG text', key, text);
    });
    else if (t === 'eXIf') await r.part('EXIF', d, exif);
    else if (t === 'iCCP') await r.part('Colour profile', d, async () => { const z = d.indexOf(0); r.add('Colour profile', 'Stored name', latin(d, 0, z)); await icc(r, await inflate(d.subarray(z + 2)), 'Colour profile'); });
    else if (t === 'caBX') await r.part('Content credentials (C2PA)', d, c2pa);
    else if (t === 'tIME') r.add('PNG properties', 'Date modified (UTC)', [x.getUint16(0), d[2], d[3]].map(k => String(k).padStart(2, '0')).join('-') + ' ' + [d[4], d[5], d[6]].map(k => String(k).padStart(2, '0')).join(':'));
    else if (t === 'pHYs') r.add('PNG properties', 'Pixel density', d[8] ? num(+(x.getUint32(0) * .0254).toFixed(2)) + ' × ' + num(+(x.getUint32(4) * .0254).toFixed(2)) + ' dpi' : x.getUint32(0) + ':' + x.getUint32(4));
    else if (t === 'gAMA') r.add('PNG properties', 'Gamma', num(x.getUint32(0) / 1e5));
    else if (t === 'sRGB') r.add('PNG properties', 'sRGB intent', ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric'][d[0]] || d[0]);
    else if (t === 'cHRM') r.add('PNG properties', 'Chromaticities', Array.from({ length: 8 }, (_, k) => num(x.getUint32(k * 4) / 1e5)).join(', '));
    else if (t === 'acTL') r.add('PNG properties', 'Animation', x.getUint32(0) + ' frames');
    else if (!/^(IHDR|IDAT|PLTE|tRNS|IEND|fcTL|fdAT)$/.test(t)) r.add('PNG properties', 'Chunk ' + t, binary(d));
    i += 12 + n;
    if (t === 'IEND') break;
  }
  if (i < b.length) await trailer(r, b.subarray(i), '');
}

async function webp(r, b) {
  const v = view(b);
  let i = 12;
  while (i + 8 <= b.length) {
    const t = latin(b, i, i + 4), n = v.getUint32(i + 4, true), d = b.subarray(i + 8, i + 8 + n);
    if (t === 'EXIF') await r.part('EXIF', d, exif);
    else if (t === 'XMP ') await r.part('XMP', d, xmp);
    else if (t === 'ICCP') await r.part('Colour profile', d, icc);
    else if (t === 'C2PA') await r.part('Content credentials (C2PA)', d, c2pa);
    else if (t === 'ANIM') r.add('WebP properties', 'Animation', 'Loop count ' + view(d).getUint16(4, true));
    else if (!/^(VP8 |VP8L|VP8X|ALPH|ANMF)$/.test(t)) r.add('WebP properties', 'Chunk ' + t, binary(d));
    i += 8 + n + (n & 1);
  }
  if (i < b.length) await trailer(r, b.subarray(i), '');
}

async function gif(r, b) {
  const skip = o => { while (b[o]) o += b[o] + 1; return o + 1; };
  const blocks = o => { const p = []; while (b[o]) { p.push(b.subarray(o + 1, o + 1 + b[o])); o += b[o] + 1; } return join(p); };
  let i = 13 + (b[10] & 128 ? 3 * 2 ** ((b[10] & 7) + 1) : 0), frames = 0;
  while (i < b.length && b[i] !== 0x3B) {
    if (b[i] === 0x2C) { frames++; i = skip(i + 11 + (b[i + 9] & 128 ? 3 * 2 ** ((b[i + 9] & 7) + 1) : 0)); }
    else if (b[i] === 0x21) {
      const t = b[i + 1], app = latin(b, i + 3, i + 14);
      if (t === 0xFE) r.add('Comment', 'Text', utf8(blocks(i + 2)));
      else if (t === 0xFF && app === 'XMP DataXMP') await r.part('XMP', b.subarray(i + 14, skip(i + 14)), xmp);
      else if (t === 0xFF) r.add('GIF properties', 'Application ' + app, binary(blocks(i + 14)));
      i = skip(i + 2);
    } else break;
  }
  if (frames > 1) r.add('GIF properties', 'Animation', frames + ' frames');
  if (i + 1 < b.length) await trailer(r, b.subarray(i + 1), '');
}

// HEIC, AVIF and JPEG XL containers
async function bmff(r, b) {
  const v = view(b);
  const list = (s, e) => { const o = []; while (s + 8 <= e) { let n = v.getUint32(s), h = 8; if (n === 1) { n = Number(v.getBigUint64(s + 8)); h = 16; } else if (!n) n = e - s; if (n < h) break; o.push({ t: latin(b, s + 4, s + 8), s: s + h, e: Math.min(e, s + n) }); s += n; } return o; };
  const tiff = d => { const o = view(d).getUint32(0) + 4; return d.subarray(o); };
  for (const x of list(0, b.length)) {
    const d = b.subarray(x.s, x.e);
    if (x.t === 'Exif') await r.part('EXIF', d, (rr, q, l) => exif(rr, tiff(q), l));
    else if (x.t === 'xml ') await r.part('XMP', d, xmp);
    else if (x.t === 'jumb') await r.part('Content credentials (C2PA)', b.subarray(x.s - 8, x.e), c2pa);
    else if (x.t === 'uuid') { const j = find(d, 'jumb'); if (j >= 4) await r.part('Content credentials (C2PA)', d.subarray(j - 4), c2pa); else r.add('Container', 'Custom data', binary(d)); }
    else if (x.t === 'moov') r.add('Container', 'Contains', 'A video or image sequence');
    else if (x.t === 'meta') {
      const kids = list(x.s + 4, x.e), items = new Map(), get = t => kids.find(k => k.t === t);
      const inf = get('iinf'), loc = get('iloc'), prp = get('iprp'), idat = get('idat');
      if (inf) for (const q of list(inf.s + (b[inf.s] ? 8 : 6), inf.e)) {
        const wide = b[q.s] === 3, id = wide ? v.getUint32(q.s + 4) : v.getUint16(q.s + 4), o = q.s + (wide ? 10 : 8);
        items.set(id, { type: latin(b, o, o + 4), rest: latin(b, o + 4, q.e) });
      }
      if (loc) {
        const ver = b[loc.s], a = b[loc.s + 4], c = b[loc.s + 5], os = a >> 4, ls = a & 15, bs = c >> 4, is = ver ? c & 15 : 0;
        let p = loc.s + 6;
        const rd = n => { let k = 0; for (let j = 0; j < n; j++) k = k * 256 + b[p++]; return k; };
        for (let left = rd(ver < 2 ? 2 : 4); left > 0; left--) {
          const id = rd(ver < 2 ? 2 : 4), how = ver ? rd(2) & 15 : 0; rd(2);
          const from = rd(bs) + (how === 1 && idat ? idat.s : 0), parts = [];
          for (let k = rd(2); k > 0; k--) { rd(is); const o = from + rd(os), n = rd(ls); parts.push(b.subarray(o, o + n)); }
          const it = items.get(id);
          if (it && it.type === 'Exif') await r.part('EXIF', join(parts), (rr, q, l) => exif(rr, tiff(q), l));
          else if (it && it.type === 'mime') { const d2 = join(parts); if (/xml/.test(it.rest)) await r.part('XMP', d2, xmp); else r.add('Container', 'Attached data ' + it.rest.replace(/\0/g, ' ').trim(), binary(d2)); }
        }
      }
      if (prp) for (const co of list(prp.s, prp.e).filter(k => k.t === 'ipco')) {
        const done = new Set();
        for (const c of list(co.s, co.e)) if (c.t === 'colr' && /prof|rICC/.test(latin(b, c.s, c.s + 4)) && !done.has(c.e - c.s)) { done.add(c.e - c.s); await r.part('Colour profile', b.subarray(c.s + 4, c.e), icc); }
      }
      if (items.size) { const n = {}; items.forEach(q => { n[q.type] = (n[q.type] || 0) + 1; }); r.add('Container', 'Stored items', Object.entries(n).map(([k, c]) => k.trim() + ' × ' + c).join(', ')); }
    }
  }
}

return async function (b) {
  const r = new Report();
  let known = true;
  try {
    if (b[0] === 0xFF && b[1] === 0xD8) await jpeg(r, b, '');
    else if (latin(b, 1, 4) === 'PNG') await png(r, b);
    else if (latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WEBP') await webp(r, b);
    else if (latin(b, 0, 3) === 'GIF') await gif(r, b);
    else if (latin(b, 4, 8) === 'ftyp' || latin(b, 4, 8) === 'JXL ') await bmff(r, b);
    else if (/^(II\*\0|MM\0\*)$/.test(latin(b, 0, 4))) await r.part('EXIF', b, exif);
    else known = false;
  } catch { r.add('Other', 'Note', 'Part of this file is damaged and could not be read'); }
  return { groups: r.groups.filter(g => g.rows.length || g.pics.length), known };
};
})();
