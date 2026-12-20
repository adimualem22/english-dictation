'use strict';
/* עורך חשבוניות – רץ כולו בדפדפן. תמונה/‏PDF -> טקסט ניתן לעריכה על גבי המסמך המקורי. */
const $ = s => document.querySelector(s);
const FONTS = [
  ['Arimo', 'Arial (Arimo)'], ['Heebo', 'Heebo'], ['Assistant', 'Assistant'], ['Rubik', 'Rubik'],
  ['Open Sans', 'Open Sans'], ['Tinos', 'Times (Tinos)'], ['Frank Ruhl Libre', 'פרנק רוהל (סריף עברי)'],
  ['Cousine', 'Courier (מונוספייס)']
];
const S = { pages: [], cur: 0, sel: null, zoom: 1, boxes: true, adding: false, painter: null, fonts: {}, uid: 1, srcName: 'invoice' };
const HEB = /[\u0590-\u05FF]/g, LAT = /[A-Za-z]/g;
const mcv = document.createElement('canvas').getContext('2d');
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

/* ---------- עזרים ---------- */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lum = (r, g, b) => .299 * r + .587 * g + .114 * b;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const rgb = a => `rgb(${a[0]|0},${a[1]|0},${a[2]|0})`;
const hex = a => '#' + a.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const unhex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function toast(t, ms = 2600) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, ms); }
function busy(t, p) { $('#busy').hidden = !t; if (t) $('#busyTxt').textContent = t; if (p != null) $('#busyBar').style.width = Math.round(p * 100) + '%'; }
const tick = () => new Promise(r => setTimeout(r, 15));
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
function isRtlText(t) { const h = (t.match(HEB) || []).length, l = (t.match(LAT) || []).length; return h > 0 && h >= l; }
const getPage = () => S.pages[S.cur];
const getSel = () => { const p = getPage(); return p && S.sel ? p.items.find(i => i.id === S.sel) : null; };

/* ---------- גופנים ---------- */
function ensureFont(f) {
  if (!f || f === 'orig') return Promise.resolve();
  return S.fonts[f] || (S.fonts[f] = Promise.all([400, 700].map(w => document.fonts.load(`${w} 24px '${f}'`, 'אבגabc123'))));
}
function famCss(it) {
  if (it.family === 'orig' && it.origFont) return `${it.origFont}, 'Arimo','Heebo',sans-serif`;
  const f = it.family === 'orig' ? 'Arimo' : it.family;
  return `'${f}','Arimo','Heebo',sans-serif`;
}
function fontStr(it, size = it.size) { return `${it.italic ? 'italic ' : ''}${it.bold ? 700 : 400} ${size}px ${famCss(it)}`; }
function rawMeasure(it, text = it.text, size = it.size) { mcv.font = fontStr(it, size); mcv.direction = it.rtl ? 'rtl' : 'ltr'; return mcv.measureText(text).width; }
function measure(it, text = it.text, size = it.size) { return rawMeasure(it, text, size) * (it.hs || 1); }

/* ---------- ניתוח פיקסלים: רקע, דיו, מסגרת הדיו ---------- */
function analyze(bg, x, y, w, h, pad = 2) {
  const rx = Math.max(0, Math.floor(x - pad - 2)), ry = Math.max(0, Math.floor(y - pad - 2));
  const rr = Math.min(bg.width, Math.ceil(x + w + pad + 2)), rb = Math.min(bg.height, Math.ceil(y + h + pad + 2));
  const rw = rr - rx, rh = rb - ry; if (rw < 3 || rh < 3) return null;
  const d = bg.getContext('2d', { willReadFrequently: true }).getImageData(rx, ry, rw, rh).data;
  const R = [], G = [], B = [];
  for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) if (i < 2 || j < 2 || i >= rw - 2 || j >= rh - 2) { const k = (j * rw + i) * 4; R.push(d[k]); G.push(d[k + 1]); B.push(d[k + 2]); }
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const bgc = [med(R), med(G), med(B)], bgL = lum(...bgc), thr = Math.max(32, .28 * bgL);
  const x0 = Math.max(rx, Math.floor(x - pad)), y0 = Math.max(ry, Math.floor(y - pad)), x1 = Math.min(rr, Math.ceil(x + w + pad)), y1 = Math.min(rb, Math.ceil(y + h + pad));
  let mnx = 1e9, mny = 1e9, mxx = -1, mxy = -1, cnt = 0; const inks = [];
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const k = ((j - ry) * rw + (i - rx)) * 4, dist = Math.abs(lum(d[k], d[k + 1], d[k + 2]) - bgL);
    if (dist > thr) { cnt++; inks.push([dist, d[k], d[k + 1], d[k + 2]]); if (i < mnx) mnx = i; if (i > mxx) mxx = i; if (j < mny) mny = j; if (j > mxy) mxy = j; }
  }
  let ink = bgL > 128 ? [20, 20, 20] : [235, 235, 235];
  if (inks.length) { inks.sort((a, b) => b[0] - a[0]); const n = Math.max(1, Math.floor(inks.length * .35)); ink = [0, 0, 0]; for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) ink[c] += inks[i][c + 1] / n; }
  return { bg: bgc, ink, count: cnt, box: cnt > 4 ? { x: mnx, y: mny, w: mxx - mnx + 1, h: mxy - mny + 1 } : null, density: cnt / Math.max(1, w * h) };
}

/* ---------- יצירת פריט ---------- */
function newItem(o) {
  return Object.assign({ id: 'i' + (S.uid++), text: '', x: 0, y: 0, w: 20, h: 20, base: 16, ox: 0, oy: 0, ow: 0, oh: 0, size: 20, family: 'Arimo', origFont: '', bold: false, italic: false, color: '#111111', bgc: [255, 255, 255], align: 'left', rtl: false, hs: 1, stroke: 0, inkCount: 0, dirty: false, deleted: false, cover: null }, o);
}
function itemFromInk(page, o) {
  // o: {text, bx,by,bw,bh (תיבה משוערת), baseY, size?, family, origFont, bold, italic}
  const a = analyze(page.bg, o.bx, o.by, o.bw, o.bh, 2);
  let box = (a && a.box) ? a.box : { x: o.bx, y: o.by, w: o.bw, h: o.bh };
  const rtl = isRtlText(o.text);
  const it = newItem({ text: o.text, family: o.family || 'Arimo', origFont: o.origFont || '', bold: !!o.bold, italic: !!o.italic, rtl, align: rtl ? 'right' : 'left', bgc: a ? a.bg : [255, 255, 255], color: a ? hex(a.ink.map(v => lum(...a.ink) < 120 ? v * .7 : v)) : '#111111', density: a ? a.density : 0 });
  it.ox = box.x; it.oy = box.y; it.ow = box.w; it.oh = box.h;
  it.h = box.h;
  it.base = clamp((o.baseY != null ? o.baseY : box.y + box.h * .8) - box.y, box.h * .4, box.h * 1.3);
  it.inkCount = a ? a.count : 0;
  if (o.size) it.size = o.size;
  else {
    it.size = Math.max(4, it.base / .72);
    const rawW = rawMeasure(it, o.text, it.size), len = o.text.replace(/\s/g, '').length;
    it.hs = (len >= 3 && rawW > 0) ? clamp(box.w / rawW, .7, 1.6) : 1;
  }
  it.size = Math.max(4, it.size);
  it.w = Math.max(4, measure(it)); it.x = it.rtl ? box.x + box.w - it.w : box.x; it.y = box.y;
  if (!o.size && it.inkCount > 20) fitStroke(it);
  return it;
}

/* ---------- ציור ---------- */
function makeCover(page, it) {
  const pad = 3, cw = Math.ceil(it.ow + pad * 2), ch = Math.ceil(it.oh + pad * 2), cx = Math.floor(it.ox - pad), cy = Math.floor(it.oy - pad);
  const c = mk(cw, ch), ctx = c.getContext('2d'), out = ctx.createImageData(cw, ch);
  const sx = Math.max(0, cx - 5), sy = Math.max(0, cy - 5), ex = Math.min(page.bg.width, cx + cw + 5), ey = Math.min(page.bg.height, cy + ch + 5);
  const rw = ex - sx, rh = ey - sy; if (rw < 2 || rh < 2) return c;
  const d = page.bg.getContext('2d', { willReadFrequently: true }).getImageData(sx, sy, rw, rh).data;
  const bgc = it.bgc, bgL = lum(...bgc), thr = Math.max(40, .3 * bgL);
  const px = (x, y) => { x = clamp(x - sx, 0, rw - 1); y = clamp(y - sy, 0, rh - 1); const k = (y * rw + x) * 4; return [d[k], d[k + 1], d[k + 2]]; };
  const samp = (x, y, dx, dy) => { const v = []; for (let k = 1; k <= 3; k++) { const p = px(x + dx * k, y + dy * k); if (Math.abs(lum(...p) - bgL) < thr) v.push(p); } if (!v.length) return null; return [0, 1, 2].map(i => v.reduce((a, p) => a + p[i], 0) / v.length); };
  const fixSmooth = (arr, r) => {
    let last = null; for (let i = 0; i < arr.length; i++) { if (arr[i]) last = arr[i]; else if (last) arr[i] = last; }
    last = null; for (let i = arr.length - 1; i >= 0; i--) { if (arr[i]) last = arr[i]; else if (last) arr[i] = last; }
    return arr.map((v, i) => { const o = [0, 0, 0]; let n = 0; for (let j = Math.max(0, i - r); j <= Math.min(arr.length - 1, i + r); j++) { const q = arr[j] || bgc; o[0] += q[0]; o[1] += q[1]; o[2] += q[2]; n++; } return o.map(x => x / n); });
  };
  const Lc = [], Rc = [], Tc = [], Bc = [];
  for (let j = 0; j < ch; j++) { Lc.push(samp(cx, cy + j, -1, 0)); Rc.push(samp(cx + cw - 1, cy + j, 1, 0)); }
  for (let i = 0; i < cw; i++) { Tc.push(samp(cx + i, cy, 0, -1)); Bc.push(samp(cx + i, cy + ch - 1, 0, 1)); }
  const L = fixSmooth(Lc, 3), R = fixSmooth(Rc, 3), T = fixSmooth(Tc, 3), B = fixSmooth(Bc, 3);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const tx = cw > 1 ? i / (cw - 1) : 0, ty = ch > 1 ? j / (ch - 1) : 0, k = (j * cw + i) * 4;
    for (let q = 0; q < 3; q++) out.data[k + q] = .5 * (L[j][q] + (R[j][q] - L[j][q]) * tx) + .5 * (T[i][q] + (B[i][q] - T[i][q]) * ty);
    out.data[k + 3] = 255;
  }
  ctx.putImageData(out, 0, 0); return c;
}
function inkCoverage(it, stroke) {
  const pw = Math.ceil(it.w + 12), ph = Math.ceil(it.h * 1.8 + 8), c = mk(pw, ph), x = c.getContext('2d', { willReadFrequently: true });
  const t = { ...it, x: 6, y: 4, stroke }; drawText(x, t, '#000'); const d = x.getImageData(0, 0, pw, ph).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 110) n++; return n;
}
function fitStroke(it) {
  if (!it.text.trim() || it.w * it.h > 4e5) return; let best = 0, bd = 1e18; const target = it.inkCount * .92;
  for (const s of [0, .012, .024, .036, .05, .065, .08]) { const d = Math.abs(inkCoverage(it, s) - target); if (d < bd) { bd = d; best = s; } }
  it.stroke = best;
}
function drawText(ctx, it, colorOverride) {
  const col = colorOverride || it.color;
  ctx.save(); ctx.font = fontStr(it); ctx.fillStyle = col; ctx.textBaseline = 'alphabetic';
  ctx.direction = it.rtl ? 'rtl' : 'ltr'; ctx.textAlign = it.rtl ? 'right' : 'left';
  ctx.translate(it.rtl ? it.x + it.w : it.x, it.y + it.base); ctx.scale(it.hs || 1, 1);
  if (it.stroke > 0) { ctx.lineWidth = it.stroke * it.size; ctx.lineJoin = 'round'; ctx.strokeStyle = col; ctx.strokeText(it.text, 0, 0); }
  ctx.fillText(it.text, 0, 0); ctx.restore();
}
function compose(page, ctx) {
  ctx.clearRect(0, 0, page.w, page.h); ctx.drawImage(page.bg, 0, 0);
  for (const it of page.items) if (it.dirty && it.ow > 0) { if (!it.cover) it.cover = makeCover(page, it); ctx.drawImage(it.cover, Math.floor(it.ox - 3), Math.floor(it.oy - 3)); }
  for (const it of page.items) if (it.dirty && !it.deleted && it.text) drawText(ctx, it);
}
let raf = 0;
function render() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderNow(); }); }
function renderNow() {
  const p = getPage(); if (!p) return;
  const cv = $('#cv'), ui = $('#ui');
  if (cv.width !== p.w || cv.height !== p.h) { cv.width = ui.width = p.w; cv.height = ui.height = p.h; }
  compose(p, cv.getContext('2d'));
  const u = ui.getContext('2d'); u.clearRect(0, 0, p.w, p.h);
  const lw = 1.5 / S.zoom;
  if (S.boxes || S.sel) for (const it of p.items) {
    if (it.deleted) continue; const sel = it.id === S.sel; if (!S.boxes && !sel) continue;
    u.lineWidth = (sel ? 2.5 : 1) / S.zoom * (p.w / Math.max(1, $('#cv').clientWidth) * S.zoom); // קו קבוע על המסך
    u.strokeStyle = sel ? '#2563eb' : 'rgba(37,99,235,.40)'; u.fillStyle = sel ? 'rgba(37,99,235,.10)' : 'transparent';
    const bw = Math.max(it.w, 8), bx = it.x - 1, by = it.y - 1; u.fillRect(bx, by, bw + 2, it.h + 2); u.strokeRect(bx, by, bw + 2, it.h + 2);
  }
  placeHandle();
}
function sizeCanvases() {
  const p = getPage(); if (!p) return;
  const w = $('#wrap'); w.style.width = Math.round(p.w * S.zoom) + 'px';
  $('#zVal').textContent = Math.round(S.zoom * (p.w / (p.ptW || p.w)) * 100 / (p.w / (p.ptW || p.w))) + '%';
}
function fitZoom() { const p = getPage(); if (!p) return; const st = $('#stage'); S.zoom = clamp((st.clientWidth - 24) / p.w, .1, 3); sizeCanvases(); }
function setZoom(z) { S.zoom = clamp(z, .1, 4); sizeCanvases(); render(); }

/* ---------- היסטוריה ---------- */
const H = { undo: [], redo: [], key: '', t: 0 };
const clonePages = ps => ps.map(p => ({ ...p, items: p.items.map(i => ({ ...i })) }));
function checkpoint(key) {
  const n = Date.now(); if (key && key === H.key && n - H.t < 1500) { H.t = n; return; }
  H.key = key || ''; H.t = n; H.undo.push({ pages: clonePages(S.pages), cur: S.cur, sel: S.sel }); if (H.undo.length > 40) H.undo.shift(); H.redo = []; btns();
}
function undo() { if (!H.undo.length) return; H.redo.push({ pages: clonePages(S.pages), cur: S.cur, sel: S.sel }); const s = H.undo.pop(); S.pages = s.pages; S.cur = Math.min(s.cur, S.pages.length - 1); S.sel = s.sel; H.key = ''; afterStructure(); }
function redo() { if (!H.redo.length) return; H.undo.push({ pages: clonePages(S.pages), cur: S.cur, sel: S.sel }); const s = H.redo.pop(); S.pages = s.pages; S.cur = Math.min(s.cur, S.pages.length - 1); S.sel = s.sel; H.key = ''; afterStructure(); }
function btns() { $('#btnUndo').disabled = !H.undo.length; $('#btnRedo').disabled = !H.redo.length; }
function afterStructure() { sizeCanvases(); renderNow(); updatePanel(); updatePageBar(); btns(); }

/* ---------- עריכת פריטים ---------- */
function relayout(it, oldW) {
  if (it.text) { const nw = Math.max(4, measure(it)); if (it.align === 'right') it.x += oldW - nw; else if (it.align === 'center') it.x += (oldW - nw) / 2; it.w = nw; }
}
function mutate(it, fn, key) {
  checkpoint(key); const ow = it.w; fn(it); it.dirty = true; relayout(it, ow); render(); updatePanel(true);
}
function setSize(it, ns) { const r = ns / it.size, by = it.y + it.base; it.size = ns; it.base *= r; it.h *= r; it.y = by - it.base; }
async function setFamily(it, f) { await ensureFont(f); mutate(it, o => { o.family = f; }, 'fam' + it.id); }
function setText(it, t) { mutate(it, o => { o.text = t; if (t.trim()) o.rtl = isRtlText(t) || (o.rtl && !/[A-Za-z\u0590-\u05FF]/.test(t)); }, 'txt' + it.id); }
function selectItem(it) { S.sel = it ? it.id : null; render(); updatePanel(); }
function addTextAt(x, y) {
  const p = getPage(), ref = getSel() || p.items.find(i => !i.deleted) || {};
  const sizes = p.items.map(i => i.size).sort((a, b) => a - b), med = sizes.length ? sizes[sizes.length >> 1] : 24;
  checkpoint();
  const it = newItem({ text: '', x, y: y - (ref.size || med) * .8, size: ref.size || med, family: ref.family || 'Arimo', origFont: ref.origFont || '', bold: !!ref.bold, color: ref.color || '#111111', rtl: true, align: 'right', dirty: true });
  it.h = it.size * 1.15; it.base = it.size * .9; it.w = it.size * 4; it.x = x - it.w;
  p.items.push(it); S.adding = false; $('#wrap').classList.remove('adding'); selectItem(it); startInline(it);
}
function dupItem(it) { checkpoint(); const c = { ...it, id: 'i' + (S.uid++), ox: 0, oy: 0, ow: 0, oh: 0, cover: null, dirty: true, x: it.x + 12, y: it.y + it.h * 1.1 }; getPage().items.push(c); selectItem(c); }
function delItem(it) { checkpoint(); if (it.ow > 0) { it.deleted = true; it.dirty = true; it.text = ''; } else getPage().items = getPage().items.filter(i => i !== it); S.sel = null; render(); updatePanel(); }

/* ---------- שורות ---------- */
const overlapV = (a, b) => Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) / Math.min(a.h, b.h);
function scanRules(bg, y0, y1, x0, x1) {
  y0 = Math.max(0, Math.floor(y0)); y1 = Math.min(bg.height, Math.ceil(y1)); x0 = Math.max(0, Math.floor(x0)); x1 = Math.min(bg.width, Math.ceil(x1));
  if (y1 - y0 < 1 || x1 - x0 < 20) return [];
  const w = x1 - x0, Y = y1 - y0, d = bg.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, w, Y).data, all = [];
  for (let j = 0; j < Y; j += 2) for (let i = 0; i < w; i += 8) { const k = (j * w + i) * 4; all.push(lum(d[k], d[k + 1], d[k + 2])); }
  all.sort((a, b) => a - b); const ref = all[all.length >> 1] || 200, lim = ref * .62, out = [];
  for (let j = 0; j < Y; j++) { let dark = 0, tot = 0; for (let i = 0; i < w; i += 2) { const k = (j * w + i) * 4; tot++; if (lum(d[k], d[k + 1], d[k + 2]) < lim) dark++; } out.push(dark / tot > .5 ? y0 + j : -1); }
  return out;
}
function rowInfo(page, it) {
  const live = page.items.filter(o => !o.deleted);
  const xs0 = Math.min(...live.map(o => o.x)), xs1 = Math.max(...live.map(o => o.x + o.w));
  const maxD = Math.max(it.h * 9, 60), up = scanRules(page.bg, it.y - maxD, it.y, xs0, xs1), dn = scanRules(page.bg, it.y + it.h, it.y + it.h + maxD, xs0, xs1);
  let tr = -1, br = -1;
  for (let j = up.length - 1; j >= 0; j--) if (up[j] >= 0) { let k = j; while (k > 0 && up[k - 1] >= 0) k--; tr = up[k]; break; }
  for (let j = 0; j < dn.length; j++) if (dn[j] >= 0) { br = dn[j]; break; }
  if (tr >= 0 && br > tr) {
    const row = live.filter(o => o === it || (o.y + o.h / 2 > tr && o.y + o.h / 2 < br));
    return { row, topB: tr, botB: Math.min(page.h, br), ruled: true };
  }
  const row = live.filter(o => o === it || overlapV(o, it) > .5);
  const top = Math.min(...row.map(o => o.y)), bot = Math.max(...row.map(o => o.y + o.h)), mid = (top + bot) / 2, rh = bot - top;
  let above = 0, below = page.h;
  for (const o of live) { if (row.includes(o)) continue; const b = o.y + o.h; if (b <= mid && b > above) above = b; if (o.y >= mid && o.y < below) below = o.y; }
  const topB = above > 0 ? Math.round((above + top) / 2) : Math.max(0, Math.round(top - rh * .5));
  const botB = below < page.h ? Math.round((bot + below) / 2) : Math.min(page.h, Math.round(bot + rh * .5));
  return { row, topB: Math.max(0, topB), botB: Math.min(page.h, Math.max(botB, topB + 4)), ruled: false };
}
function bottomBlank(page, hh) {
  const y = Math.max(0, page.h - hh); if (page.items.some(o => !o.deleted && o.y + o.h > y)) return false;
  const a = analyze(page.bg, 0, y, page.w, hh, 0); return !a || a.count < 40;
}
function rowOp(kind) {
  const p = getPage(), it = getSel(); if (!it) return toast('בחר קודם טקסט בתוך השורה');
  checkpoint();
  const { row, topB, botB } = rowInfo(p, it), Hh = botB - topB, w = p.w, oh = p.h;
  if (kind === 'del') {
    const nb = mk(w, oh), c = nb.getContext('2d'); c.drawImage(p.bg, 0, 0, w, topB, 0, 0, w, topB); c.drawImage(p.bg, 0, botB, w, oh - botB, 0, topB, w, oh - botB);
    const a = analyze(p.bg, 0, oh - 6, w, 6, 0); c.fillStyle = rgb(a ? a.bg : [255, 255, 255]); c.fillRect(0, oh - Hh, w, Hh);
    p.items = p.items.filter(o => !row.includes(o));
    for (const o of p.items) if (o.y + o.h / 2 >= botB) { o.y -= Hh; o.oy -= Hh; }
    p.bg = nb; S.sel = null;
  } else {
    const below = kind !== 'above', at = below ? botB : topB, blank = bottomBlank(p, Hh), nh = blank ? oh : oh + Hh;
    const nb = mk(w, nh), c = nb.getContext('2d');
    c.drawImage(p.bg, 0, 0, w, at, 0, 0, w, at); c.drawImage(p.bg, 0, topB, w, Hh, 0, at, w, Hh);
    const rest = Math.min(oh - at, nh - at - Hh); if (rest > 0) c.drawImage(p.bg, 0, at, w, rest, 0, at + Hh, w, rest);
    const dups = row.map(o => ({ ...o, id: 'i' + (S.uid++), cover: null, dirty: kind === 'dupBelow' ? o.dirty : true, text: kind === 'dupBelow' ? o.text : '', deleted: false, y: below ? o.y + Hh : o.y, oy: below ? o.oy + Hh : o.oy }));
    for (const o of p.items) if (o.y + o.h / 2 >= at) { o.y += Hh; o.oy += Hh; }
    for (const d of dups) { if (kind === 'dupBelow' && !d.dirty && d.ow > 0) { /* עותק לא נערך – נשאר כציור מהרקע */ } }
    p.items.push(...dups); p.bg = nb; p.h = nh; S.sel = dups.find(d => overlapV(d, it) > .5 || true).id;
    const me = dups[row.indexOf(it)]; if (me) S.sel = me.id;
  }
  p.h = p.bg.height; p.ptH = p.ptW * p.h / p.w; $('#cv').width = 0; sizeCanvases(); renderNow(); updatePanel();
}

/* ---------- חיפוש והחלפה ---------- */
function replaceAll() {
  const f = $('#rFind').value, r = $('#rRepl').value; if (!f) return toast('כתוב מה לחפש');
  checkpoint(); let n = 0;
  for (const p of S.pages) for (const it of p.items) if (!it.deleted && it.text.includes(f)) { const ow = it.w; it.text = it.text.split(f).join(r); it.dirty = true; it.rtl = isRtlText(it.text) || it.rtl; relayout(it, ow); n++; }
  renderNow(); updatePanel(); toast(n ? `הוחלפו ${n} פריטים` : 'לא נמצא טקסט תואם');
}

/* ---------- אינטראקציה בקנבס ---------- */
function toPage(e) { const r = $('#ui').getBoundingClientRect(), p = getPage(); return { x: (e.clientX - r.left) * p.w / r.width, y: (e.clientY - r.top) * p.h / r.height }; }
function hit(pt) {
  const p = getPage(), tol = 5 / S.zoom; let best = null, ba = 1e12;
  for (const it of p.items) { if (it.deleted) continue; const bw = Math.max(it.w, 8); if (pt.x >= it.x - tol && pt.x <= it.x + bw + tol && pt.y >= it.y - tol && pt.y <= it.y + it.h + tol) { const a = bw * it.h; if (a < ba) { ba = a; best = it; } } }
  return best;
}
let drag = null, reg = null;
function regionMode(on) { S.region = on; $('#bRegion').classList.toggle('on', on); $('#ui').style.touchAction = on ? 'none' : ''; $('#wrap').classList.toggle('adding', on); if (on) toast('גרור מלבן סביב הטקסט שלא זוהה (מילה אחת או יותר), ואז הקלד את הטקסט'); }
function makeRegionItem(r) {
  const p = getPage(); if (r.w < 6 || r.h < 6) return; checkpoint();
  const a = analyze(p.bg, r.x, r.y, r.w, r.h, 1), box = a && a.box && a.box.w > 3 ? a.box : r;
  const it = itemFromInk(p, { text: '', bx: box.x, by: box.y, bw: box.w, bh: box.h, baseY: box.y + box.h * .85, family: 'Arimo' });
  it.rtl = true; it.align = 'right'; it.w = box.w; it.x = box.x; it.y = box.y; it.hs = 1; p.items.push(it); regionMode(false); selectItem(it); startInline(it);
}
$('#bRegion').onclick = () => regionMode(!S.region);
$('#ui').addEventListener('pointerdown', e => {
  const p = getPage(); if (!p) return; const pt = toPage(e);
  if (S.region) { reg = { x0: pt.x, y0: pt.y, x: pt.x, y: pt.y, w: 0, h: 0 }; $('#ui').setPointerCapture(e.pointerId); return; }
  if (S.adding) { addTextAt(pt.x, pt.y); return; }
  const it = hit(pt);
  if (S.painter && it) { applyStyle(it, S.painter); S.painter = null; selectItem(it); return; }
  const was = S.sel; selectItem(it);
  if (it && e.pointerType !== 'touch') { drag = { it, sx: pt.x, sy: pt.y, ix: it.x, iy: it.y, moved: false }; $('#ui').setPointerCapture(e.pointerId); }
  if (it && it.id === was && e.pointerType === 'touch') startInline(it);
});
$('#ui').addEventListener('pointermove', e => {
  if (reg) { const pt = toPage(e); reg.x = Math.min(reg.x0, pt.x); reg.y = Math.min(reg.y0, pt.y); reg.w = Math.abs(pt.x - reg.x0); reg.h = Math.abs(pt.y - reg.y0); renderNow(); const u = $('#ui').getContext('2d'); u.strokeStyle = '#e11d48'; u.lineWidth = 3 / S.zoom * 1.5; u.setLineDash([8, 6]); u.strokeRect(reg.x, reg.y, reg.w, reg.h); u.setLineDash([]); return; }
  if (!drag) return; const pt = toPage(e), dx = pt.x - drag.sx, dy = pt.y - drag.sy;
  if (!drag.moved && Math.hypot(dx, dy) * S.zoom < 4) return;
  if (!drag.moved) { checkpoint(); drag.moved = true; }
  drag.it.x = drag.ix + dx; drag.it.y = drag.iy + dy; drag.it.dirty = true; render();
});
$('#ui').addEventListener('pointerup', () => { drag = null; if (reg) { const r = reg; reg = null; makeRegionItem(r); } });
$('#ui').addEventListener('dblclick', e => { const it = hit(toPage(e)); if (it) startInline(it); });
// ידית הזזה (מגע)
(() => {
  const h = $('#handle'); let d = null;
  h.addEventListener('pointerdown', e => { const it = getSel(); if (!it) return; checkpoint(); d = { sx: e.clientX, sy: e.clientY, ix: it.x, iy: it.y, it }; h.setPointerCapture(e.pointerId); e.preventDefault(); });
  h.addEventListener('pointermove', e => { if (!d) return; const p = getPage(), r = $('#ui').getBoundingClientRect(); d.it.x = d.ix + (e.clientX - d.sx) * p.w / r.width; d.it.y = d.iy + (e.clientY - d.sy) * p.h / r.height; d.it.dirty = true; render(); });
  h.addEventListener('pointerup', () => d = null);
})();
function placeHandle() {
  const h = $('#handle'), it = getSel(), p = getPage();
  if (!it || !p || it.deleted) { h.hidden = true; return; }
  h.hidden = false; const k = $('#ui').clientWidth / p.w; h.style.left = (it.x * k + (it.rtl ? it.w * k : 0)) + 'px'; h.style.top = (it.y * k - 2) + 'px';
  h.style.transform = 'translate(' + (it.rtl ? '0' : '-100%') + ',-100%)'; h.style.margin = '0';
}
let inl = null;
function startInline(it) {
  const inp = $('#editInput'), p = getPage(), k = $('#ui').clientWidth / p.w; inl = it; selectItem(it); checkpoint('txt' + it.id);
  inp.hidden = false; inp.value = it.text; inp.dir = it.rtl ? 'rtl' : 'ltr';
  const place = () => {
    const w = Math.max(it.w * k + 24, 60); inp.style.width = w + 'px'; inp.style.height = Math.max(it.h * k + 4, 20) + 'px';
    inp.style.top = (it.y * k - 2) + 'px'; inp.style.font = fontStr(it, it.size * k); inp.style.fontSize = it.size * k + 'px'; inp.style.color = it.color; inp.style.background = rgb(it.bgc); inp.style.direction = it.rtl ? 'rtl' : 'ltr';
    inp.style.textAlign = it.rtl ? 'right' : 'left';
    if (it.rtl) { inp.style.left = (it.x * k + it.w * k - w) + 'px'; } else inp.style.left = (it.x * k) + 'px';
  };
  place(); inp.focus(); inp.select();
  inp.oninput = () => { setText(it, inp.value); inp.dir = it.rtl ? 'rtl' : 'ltr'; place(); };
  inp.onblur = () => { inp.hidden = true; inl = null; };
  inp.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === 'Escape') { inp.blur(); ev.preventDefault(); } ev.stopPropagation(); };
}

/* ---------- פאנל ---------- */
const fFont = $('#fFont'); FONTS.forEach(([v, l]) => fFont.add(new Option(l, v))); fFont.add(new Option('הגופן המקורי (PDF)', 'orig'));
function updatePanel(keepText) {
  const it = getSel(), on = !!it; $('#itemCtl').hidden = !on; $('#noSel').hidden = on; if (!on) return;
  const p = getPage(), pt = p.ptW / p.w;
  if (!keepText || document.activeElement !== $('#fText')) $('#fText').value = it.text;
  fFont.value = [...fFont.options].some(o => o.value === it.family) ? it.family : 'Arimo';
  $('#fSize').value = (it.size * pt).toFixed(1); $('#fStroke').value = Math.round((it.stroke || 0) * 1000); $('#fHs').value = Math.round((it.hs || 1) * 100); $('#fColor').value = it.color;
  $('#fBold').classList.toggle('on', it.bold); $('#fItalic').classList.toggle('on', it.italic);
  $('#aLeft').classList.toggle('on', it.align === 'left'); $('#aCenter').classList.toggle('on', it.align === 'center'); $('#aRight').classList.toggle('on', it.align === 'right');
  $('#fRtl').classList.toggle('on', it.rtl);
}
const withSel = fn => () => { const it = getSel(); if (it) fn(it); };
$('#fText').addEventListener('input', e => { const it = getSel(); if (it) setText(it, e.target.value); });
$('#fStroke').addEventListener('input', withSel(it => mutate(it, o => { o.stroke = $('#fStroke').value / 1000; }, 'st' + it.id)));
$('#fHs').addEventListener('input', withSel(it => mutate(it, o => { o.hs = $('#fHs').value / 100; }, 'hs' + it.id)));
fFont.addEventListener('change', withSel(it => setFamily(it, fFont.value)));
$('#fSize').addEventListener('input', withSel(it => { const v = parseFloat($('#fSize').value); if (v > 1) mutate(it, o => setSize(o, v / (getPage().ptW / getPage().w)), 'sz' + it.id); }));
$('#fColor').addEventListener('input', withSel(it => mutate(it, o => { o.color = $('#fColor').value; }, 'col' + it.id)));
$('#fBold').onclick = withSel(it => mutate(it, o => { o.bold = !o.bold; }));
$('#fItalic').onclick = withSel(it => mutate(it, o => { o.italic = !o.italic; }));
for (const [id, a] of [['aLeft', 'left'], ['aCenter', 'center'], ['aRight', 'right']]) $('#' + id).onclick = withSel(it => { checkpoint(); it.align = a; updatePanel(); });
$('#fRtl').onclick = withSel(it => mutate(it, o => { const old = o.w; o.rtl = !o.rtl; const nx = o.rtl ? o.x + old - o.w : o.x; }));
const nudge = (dx, dy) => withSel(it => { checkpoint('nudge'); const s = 2 / S.zoom * 1.5; it.x += dx * s; it.y += dy * s; it.dirty = true; render(); });
$('#nUp').onclick = nudge(0, -1); $('#nDown').onclick = nudge(0, 1); $('#nLeft').onclick = nudge(-1, 0); $('#nRight').onclick = nudge(1, 0);
function styleOf(it) { return { family: it.family, origFont: it.origFont, size: it.size, bold: it.bold, italic: it.italic, color: it.color, hs: it.hs, stroke: it.stroke }; }
function applyStyle(it, s) { mutate(it, o => { Object.assign(o, { family: s.family, origFont: s.origFont, bold: s.bold, italic: s.italic, color: s.color, hs: s.hs, stroke: s.stroke }); setSize(o, s.size); }); }
$('#bCopyStyle').onclick = withSel(it => { S.painter = styleOf(it); toast('העיצוב הועתק – לחץ על טקסט אחר כדי להדביק'); });
$('#bPasteStyle').onclick = withSel(it => { if (S.painter) { applyStyle(it, S.painter); S.painter = null; } else toast('קודם העתק עיצוב מפריט אחר'); });
$('#bDup').onclick = withSel(dupItem); $('#bDel').onclick = withSel(delItem);
$('#rAddBelow').onclick = () => rowOp('below'); $('#rAddAbove').onclick = () => rowOp('above'); $('#rDupBelow').onclick = () => rowOp('dupBelow'); $('#rDel').onclick = () => rowOp('del');
$('#bAddText').onclick = () => { S.adding = true; $('#wrap').classList.add('adding'); toast('לחץ על המקום במסמך שבו יתחיל הטקסט (הקצה הימני של הטקסט בעברית)'); };
$('#bReplace').onclick = replaceAll;
$('#grip').onclick = () => $('#panel').classList.toggle('min');
$('#chkBoxes').onchange = e => { S.boxes = e.target.checked; render(); };
$('#zIn').onclick = () => setZoom(S.zoom * 1.25); $('#zOut').onclick = () => setZoom(S.zoom / 1.25); $('#zFit').onclick = () => { fitZoom(); render(); };
$('#btnUndo').onclick = undo; $('#btnRedo').onclick = redo;
$('#pgPrev').onclick = () => gotoPage(S.cur - 1); $('#pgNext').onclick = () => gotoPage(S.cur + 1);
function gotoPage(i) { if (i < 0 || i >= S.pages.length) return; S.cur = i; S.sel = null; $('#cv').width = 0; fitZoom(); renderNow(); updatePanel(); updatePageBar(); }
function updatePageBar() { $('#pagebar').hidden = S.pages.length < 2; $('#pgInfo').textContent = `${S.cur + 1} / ${S.pages.length}`; }
document.addEventListener('keydown', e => {
  const t = e.target.tagName; if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { const it = getSel(); if (it) { e.preventDefault(); delItem(it); } }
  else if (e.key === 'Enter') { const it = getSel(); if (it) { e.preventDefault(); startInline(it); } }
  else if (e.key === 'Escape') { S.adding = false; $('#wrap').classList.remove('adding'); selectItem(null); }
  else if (e.key.startsWith('Arrow') && getSel()) { e.preventDefault(); const it = getSel(), s = e.shiftKey ? 10 : 1; checkpoint('nudge'); if (e.key === 'ArrowLeft') it.x -= s; if (e.key === 'ArrowRight') it.x += s; if (e.key === 'ArrowUp') it.y -= s; if (e.key === 'ArrowDown') it.y += s; it.dirty = true; render(); }
});
window.addEventListener('resize', () => { if (getPage()) { sizeCanvases(); render(); } });

/* ---------- טעינת קבצים ---------- */
function newPage(bg, ptW, src) {
  const w = bg.width, h = bg.height;
  return { bg, w, h, ptW, ptH: ptW * h / w, src, items: [] };
}
async function decodeImage(file) {
  const isHeic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
  try { return await createImageBitmap(file); } catch (e) { }
  if (isHeic) { await loadScript('vendor/heic2any.min.js'); const o = await heic2any({ blob: file, toType: 'image/jpeg', quality: .95 }); return await createImageBitmap(Array.isArray(o) ? o[0] : o); }
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url; await img.decode(); return img;
}
async function openFile(file) {
  if (!file) return; S.srcName = file.name.replace(/\.[^.]+$/, '') || 'invoice';
  try {
    busy('טוען קובץ…', .05); await tick(); await ensureFont('Arimo'); await ensureFont('Heebo');
    let pages;
    if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) pages = await loadPdf(file);
    else {
      const bmp = await decodeImage(file); busy(); let bg = await cropStep(bmp); if (!bg) return; busy('מיישר ומנקה…', .08); await tick(); bg = deskew(bg);
      busy('מזהה טקסט… (בפעם הראשונה זה לוקח כמה שניות)', .1); const pg = newPage(bg, bg.width * 72 / 150, 'image'); await ocrPage(pg); pages = [pg];
    }
    S.pages = pages; S.cur = 0; S.sel = null; H.undo = []; H.redo = [];
    $('#drop').hidden = true; $('#wrap').hidden = false; $('#zoombar').hidden = false; $('#btnExport').disabled = false; $('#cv').width = 0;
    fitZoom(); afterStructure(); toast(`זוהו ${pages.reduce((n, p) => n + p.items.length, 0)} קטעי טקסט. לחץ על טקסט כדי לערוך.`);
  } catch (err) { console.error(err); toast('שגיאה בטעינת הקובץ: ' + (err.message || err), 6000); } finally { busy(); }
}
async function loadPdf(file) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise, pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    busy(`מעבד עמוד ${n} מתוך ${doc.numPages}…`, n / (doc.numPages + 1)); await tick();
    const pp = await doc.getPage(n), v1 = pp.getViewport({ scale: 1 }), sc = clamp(2000 / v1.width, 1.5, 3.5), vp = pp.getViewport({ scale: sc });
    const cv = mk(vp.width, vp.height), ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await pp.render({ canvasContext: ctx, viewport: vp }).promise;
    const pg = newPage(cv, v1.width, 'pdf'); pg.ptH = v1.height;
    await pdfItems(pp, vp, pg);
    if (pg.items.length < 3) { busy('העמוד סרוק – מזהה טקסט (OCR)…', .5); await ocrPage(pg); }
    pages.push(pg);
  }
  return pages;
}
async function pdfItems(pp, vp, pg) {
  const tc = await pp.getTextContent(), runs = [];
  for (const t of tc.items) {
    if (!t.str) continue; const m = pdfjsLib.Util.transform(vp.transform, t.transform), fs = Math.hypot(m[2], m[3]);
    if (!(fs > 3) || Math.abs(m[1]) > .05 * fs) continue;
    const st = tc.styles[t.fontName] || {}; let fo = null; try { fo = pp.commonObjs.get(t.fontName); } catch (e) { }
    runs.push({ s: t.str, x: m[4], y: m[5], w: t.width * vp.scale, fs, fam: st.fontFamily || '', asc: st.ascent || .9, desc: st.descent == null ? -.2 : st.descent, name: fo && fo.name || '', bold: !!(fo && fo.bold) || /bold|black|heavy/i.test(fo && fo.name || ''), italic: !!(fo && fo.italic) || /italic|oblique/i.test(fo && fo.name || ''), fn: t.fontName });
  }
  runs.sort((a, b) => a.y - b.y || a.x - b.x);
  const groups = [];
  for (const r of runs) {
    const g = groups.find(g => Math.abs(g.y - r.y) < .3 * r.fs && g.fn === r.fn && Math.abs(g.fs - r.fs) < .06 * r.fs && r.x - (g.x1) < .5 * r.fs && r.x - g.x1 > -.5 * r.fs);
    if (g) { g.runs.push(r); g.x1 = Math.max(g.x1, r.x + r.w); } else groups.push({ y: r.y, fn: r.fn, fs: r.fs, x0: r.x, x1: r.x + r.w, runs: [r] });
  }
  for (const g of groups) {
    const rs = g.runs, text0 = rs.map(r => r.s).join(''); if (!text0.trim()) continue;
    const rtl = isRtlText(text0); const ordered = rtl ? [...rs].reverse() : rs; const text = ordered.map(r => r.s).join('').replace(/\s+$/, '');
    const r0 = rs[0], x0 = Math.min(...rs.map(r => r.x)), x1 = g.x1;
    const embedded = /g_d\d+_f\d+/.test(r0.fam), nm = (r0.name || '') + ' ' + r0.fam;
    const guess = /courier|mono|consol/i.test(nm) ? 'Cousine' : /times|serif(?!.*sans)|georgia|garamond|david|miriam|frank/i.test(nm) && !/sans/i.test(nm) ? 'Tinos' : 'Arimo';
    const it = itemFromInk(pg, { text, bx: x0, by: g.y - r0.asc * g.fs, bw: x1 - x0, bh: (r0.asc - r0.desc) * g.fs, baseY: g.y, size: g.fs, family: embedded ? 'orig' : guess, origFont: embedded ? r0.fam : '', bold: r0.bold, italic: r0.italic });
    if (!embedded) { const len = text.replace(/\s/g, '').length, rw = rawMeasure(it); if (len >= 3 && rw > 0) { it.hs = clamp((x1 - x0) / rw, .8, 1.25); it.w = Math.max(4, measure(it)); it.x = it.rtl ? x1 - it.w : x0; } }
    pg.items.push(it);
  }
}

/* ---------- OCR לתמונות ---------- */
let ocrWorker = null;
async function getWorker() {
  if (ocrWorker) return ocrWorker;
  ocrWorker = await Tesseract.createWorker(['heb', 'eng'], 1, {
    workerPath: 'vendor/tess/worker-wrap.js', corePath: 'vendor/tess/core', langPath: 'vendor/tess/lang', gzip: true, workerBlobURL: false,
    logger: m => { if (m.status === 'recognizing text') busy(null, .2 + .75 * m.progress); }
  });
  return ocrWorker;
}
function prepForOcr(bg) {
  // מנרמל תאורה: מחלק בצבע הרקע המקומי (מטשטש) כדי להעלים צללים וקמטים, ואז מחזק ניגודיות
  const w = bg.width, h = bg.height, g = mk(w, h), gx = g.getContext('2d', { willReadFrequently: true }); gx.drawImage(bg, 0, 0);
  const small = mk(w / 12, h / 12); small.getContext('2d').drawImage(bg, 0, 0, small.width, small.height);
  // "max-filter" גס: הרקע הוא הבהיר ביותר באזור
  const sx = small.getContext('2d', { willReadFrequently: true }), sd = sx.getImageData(0, 0, small.width, small.height), sl = new Float32Array(small.width * small.height);
  for (let i = 0; i < sl.length; i++) sl[i] = lum(sd.data[i * 4], sd.data[i * 4 + 1], sd.data[i * 4 + 2]);
  const bgL = new Float32Array(sl.length), R = 3;
  for (let y = 0; y < small.height; y++) for (let x = 0; x < small.width; x++) { let m = 0; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const yy = y + j, xx = x + i; if (yy >= 0 && yy < small.height && xx >= 0 && xx < small.width) { const v = sl[yy * small.width + xx]; if (v > m) m = v; } } bgL[y * small.width + x] = m; }
  const bc = mk(small.width, small.height), bx = bc.getContext('2d'), bi = bx.createImageData(small.width, small.height);
  for (let i = 0; i < bgL.length; i++) { bi.data[i * 4] = bi.data[i * 4 + 1] = bi.data[i * 4 + 2] = bgL[i]; bi.data[i * 4 + 3] = 255; } bx.putImageData(bi, 0, 0);
  const big = mk(w, h), bgx = big.getContext('2d', { willReadFrequently: true }); bgx.imageSmoothingQuality = 'high'; bgx.drawImage(bc, 0, 0, w, h);
  const A = gx.getImageData(0, 0, w, h), B = bgx.getImageData(0, 0, w, h);
  for (let i = 0; i < A.data.length; i += 4) { const r = lum(A.data[i], A.data[i + 1], A.data[i + 2]) / Math.max(30, B.data[i]); const v = clamp((r - .5) / .4, 0, 1) * 255; A.data[i] = A.data[i + 1] = A.data[i + 2] = v; A.data[i + 3] = 255; }
  gx.putImageData(A, 0, 0); return g;
}
async function ocrPage(pg) {
  const wk = await getWorker(); busy('מזהה טקסט…', .2); await tick();
  const prep = pg.src === 'image' ? prepForOcr(pg.bg) : pg.bg;
  try { await wk.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' }); } catch (e) { }
  const { data } = await wk.recognize(prep, {}, { blocks: true });
  let lines = data.lines; if (!lines && data.blocks) { lines = []; for (const b of data.blocks) for (const p of b.paragraphs) for (const l of p.lines) lines.push(l); }
  pg.items = []; await ensureFont('Arimo');
  const made = [];
  for (const ln of (lines || [])) {
    // כל מילה היא פריט נפרד וניתן לעריכה. מסננים רק רעש ברור.
    const ws = (ln.words || []).filter(w => w.text.replace(/[\s\u200e\u200f]/g, '') && w.confidence >= 8 && (w.bbox.x1 - w.bbox.x0) > 4 && (w.bbox.y1 - w.bbox.y0) > 6);
    for (const w of ws) {
      const text = w.text.replace(/[\u200e\u200f]/g, '').trim(), x0 = w.bbox.x0, x1 = w.bbox.x1, y0 = w.bbox.y0, y1 = w.bbox.y1;
      let baseY = null; const bl = ln.baseline; if (bl && bl.has_baseline && bl.x1 !== bl.x0) { const cx = (x0 + x1) / 2; baseY = bl.y0 + (bl.y1 - bl.y0) * (cx - bl.x0) / (bl.x1 - bl.x0); }
      if (baseY == null || baseY < y0 || baseY > y1 + 4) baseY = y1 - (y1 - y0) * .2;
      made.push(itemFromInk(pg, { text, bx: x0, by: y0, bw: x1 - x0, bh: y1 - y0, baseY, family: 'Arimo' }));
    }
  }
  const ds = made.map(i => i.density).filter(d => d > 0).sort((a, b) => a - b), md = ds[ds.length >> 1] || 0;
  for (const it of made) if (md && it.density > md * 1.3 && it.density > .22) { it.bold = true; it.w = Math.max(4, measure(it)); }
  pg.items = made.filter(it => { const t = it.text.replace(/[\s\u200e\u200f]/g, ''); if (!t) return false; if (/^[*\-=_.:|]+$/.test(t)) return t.length >= 3; if (t.length === 1 && !/[0-9A-Za-z\u0590-\u05FF]/.test(t)) return false; return it.w > 5 && it.h > 5; });
}
$('#bOcr').onclick = async () => { const p = getPage(); if (!p) return; checkpoint(); busy('מזהה טקסט…', .1); try { await ocrPage(p); S.sel = null; renderNow(); updatePanel(); } catch (e) { toast('שגיאת OCR: ' + e.message); } finally { busy(); } };

/* ---------- חיתוך וישור פרספקטיבה ---------- */
function solveH(src, dst) { // מחשב הומוגרפיה dst->src (8 נעלמים) באלימינציה גאוסית
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const [u, v] = dst[i], [x, y] = src[i]; A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x); A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y); }
  const n = 8; for (let i = 0; i < n; i++) A[i].push(b[i]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; } }
  return A.map((r, i) => r[n] / r[i]);
}
function warp(img, q, outW, outH) {
  const sw = img.width, sh = img.height, sc = mk(sw, sh), sx = sc.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0);
  const sd = sx.getImageData(0, 0, sw, sh).data, out = mk(outW, outH), ox = out.getContext('2d'), od = ox.createImageData(outW, outH);
  const h = solveH(q, [[0, 0], [outW, 0], [outW, outH], [0, outH]]);
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    const d = h[6] * x + h[7] * y + 1, fx = (h[0] * x + h[1] * y + h[2]) / d, fy = (h[3] * x + h[4] * y + h[5]) / d, k = (y * outW + x) * 4;
    if (fx < 0 || fy < 0 || fx >= sw - 1 || fy >= sh - 1) { od.data[k] = od.data[k + 1] = od.data[k + 2] = 255; od.data[k + 3] = 255; continue; }
    const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    for (let c = 0; c < 3; c++) od.data[k + c] = (sd[i00 + c] * (1 - ax) + sd[i10 + c] * ax) * (1 - ay) + (sd[i01 + c] * (1 - ax) + sd[i11 + c] * ax) * ay;
    od.data[k + 3] = 255;
  }
  ox.putImageData(od, 0, 0); return out;
}
function cropStep(bmp) {
  return new Promise(res => {
    const W = bmp.width, Hh = bmp.height, ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:90;background:#0f172a;display:flex;flex-direction:column;direction:rtl';
    ov.innerHTML = '<div style="color:#fff;padding:10px 14px;text-align:center;font-size:15px">גרור את 4 הפינות כך שיקיפו את הקבלה בלבד. כך הצילום יישר וישתפר הזיהוי.</div><div style="flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center"><canvas id="cc" style="max-width:100%;max-height:100%;touch-action:none"></canvas></div><div style="display:flex;gap:8px;justify-content:center;padding:12px"><button class="primary lg" id="cOk">אשר וישר</button><button id="cSkip">דלג – השתמש בתמונה כמו שהיא</button><button id="cX">ביטול</button></div>';
    document.body.appendChild(ov);
    const cc = ov.querySelector('#cc'), maxW = Math.min(innerWidth, 900), sc = Math.min(maxW / W, (innerHeight - 150) / Hh, 1);
    cc.width = Math.round(W * sc); cc.height = Math.round(Hh * sc); const cx = cc.getContext('2d');
    let q = [[.22, .07], [.78, .07], [.78, .93], [.22, .93]].map(([a, b]) => [a * cc.width, b * cc.height]), di = -1;
    // ניחוש אוטומטי: האזור הבהיר ביותר שאינו רקע כהה
    try { const g = autoQuad(bmp); if (g) q = g.map(([x, y]) => [x * sc, y * sc]); } catch (e) { }
    const draw = () => { cx.drawImage(bmp, 0, 0, cc.width, cc.height); cx.fillStyle = 'rgba(0,0,0,.35)'; cx.beginPath(); cx.rect(0, 0, cc.width, cc.height); cx.moveTo(q[0][0], q[0][1]); for (const i of [3, 2, 1]) cx.lineTo(q[i][0], q[i][1]); cx.closePath(); cx.fill('evenodd'); cx.strokeStyle = '#38bdf8'; cx.lineWidth = 2; cx.beginPath(); q.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])); cx.closePath(); cx.stroke(); for (const p of q) { cx.fillStyle = '#2563eb'; cx.strokeStyle = '#fff'; cx.lineWidth = 3; cx.beginPath(); cx.arc(p[0], p[1], 15, 0, 7); cx.fill(); cx.stroke(); } };
    const pos = e => { const r = cc.getBoundingClientRect(); return [(e.clientX - r.left) * cc.width / r.width, (e.clientY - r.top) * cc.height / r.height]; };
    cc.onpointerdown = e => { const p = pos(e); di = -1; let bd = 40 * 40; q.forEach((c, i) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2; if (d < bd) { bd = d; di = i; } }); if (di >= 0) cc.setPointerCapture(e.pointerId); };
    cc.onpointermove = e => { if (di < 0) return; const p = pos(e); q[di] = [clamp(p[0], 0, cc.width), clamp(p[1], 0, cc.height)]; draw(); };
    cc.onpointerup = () => di = -1;
    const done = v => { ov.remove(); res(v); };
    ov.querySelector('#cX').onclick = () => done(null);
    ov.querySelector('#cSkip').onclick = () => { const k = clamp(1600 / W, .5, 1.5), c = mk(W * k, Hh * k); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); done(c); };
    ov.querySelector('#cOk').onclick = () => {
      const Q = q.map(([x, y]) => [x / sc, y / sc]), d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      let ow = (d(Q[0], Q[1]) + d(Q[3], Q[2])) / 2, oh = (d(Q[0], Q[3]) + d(Q[1], Q[2])) / 2, k = clamp(1500 / ow, 1, 3); if (oh * k > 5000) k = 5000 / oh;
      busy('מיישר את התמונה…', .05); setTimeout(() => { const o = warp(bmp, Q, Math.round(ow * k), Math.round(oh * k)); busy(); done(o); }, 30);
    };
    draw();
  });
}
function autoQuad(bmp) { // מאתר את הקבלה: הרכיב הבהיר והגדול (Otsu + רכיב קשיר), ופינותיו הקיצוניות
  const s = 220 / Math.max(bmp.width, bmp.height), w = Math.round(bmp.width * s), h = Math.round(bmp.height * s), c = mk(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(bmp, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, L = new Uint8Array(w * h), hist = new Array(256).fill(0);
  for (let i = 0; i < w * h; i++) { L[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); hist[L[i]]++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i]; let wb = 0, sb = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) { wb += hist[t]; if (!wb) continue; const wf = w * h - wb; if (!wf) break; sb += t * hist[t]; const v = wb * wf * ((sb / wb) - ((sum - sb) / wf)) ** 2; if (v > best) { best = v; th = t; } }
  const m = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) m[i] = L[i] > th ? 1 : 0;
  // הסרת רעש דק: שחיקה קלה
  const e = new Uint8Array(w * h); for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; e[k] = m[k] & m[k - 1] & m[k + 1] & m[k - w] & m[k + w]; }
  const lab = new Int32Array(w * h); let bestN = 0, bestId = 0, id = 0; const st = [];
  for (let k0 = 0; k0 < w * h; k0++) if (e[k0] && !lab[k0]) { id++; let n = 0; st.push(k0); lab[k0] = id; while (st.length) { const k = st.pop(); n++; for (const q of [k - 1, k + 1, k - w, k + w]) if (q >= 0 && q < w * h && e[q] && !lab[q]) { lab[q] = id; st.push(q); } } const cxm = (k0 % w) / w, bonus = 1 - Math.abs(cxm - .5); if (n * bonus > bestN) { bestN = n * bonus; bestId = id; } }
  if (!bestId || bestN < w * h * .04) return null;
  let tl = [0, 1e9], tr = [0, -1e9], br = [0, -1e9], bl = [0, 1e9], p;
  for (let k = 0; k < w * h; k++) if (lab[k] === bestId) { const X = k % w, Y = (k / w) | 0, a = X + Y, b = X - Y; if (a < tl[1]) tl = [k, a]; if (a > br[1]) br = [k, a]; if (b > tr[1]) tr = [k, b]; if (b < bl[1]) bl = [k, b]; }
  const pt = k => [(k % w) / s, ((k / w) | 0) / s];
  const quad = [tl, tr, br, bl].map(a => pt(a[0])), bw = Math.hypot(quad[1][0] - quad[0][0], quad[1][1] - quad[0][1]) * s, bh = Math.hypot(quad[3][0] - quad[0][0], quad[3][1] - quad[0][1]) * s;
  if (bw * bh > w * h * .55 || bw < w * .12) return null; // התמזג עם הרקע – לא אמין
  return quad;
}

function deskew(c) {
  const s = 420 / Math.max(c.width, c.height), w = Math.max(20, Math.round(c.width * s)), h = Math.max(20, Math.round(c.height * s)), sm = mk(w, h), x = sm.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, L = new Float32Array(w * h); let mean = 0;
  for (let i = 0; i < w * h; i++) { L[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); mean += L[i]; } mean /= w * h;
  const pts = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (L[j * w + i] < mean * .72) pts.push(i, j);
  if (pts.length < 400) return c;
  let best = 0, bs = -1;
  for (let a = -7; a <= 7.01; a += .25) {
    const t = a * Math.PI / 180, sn = Math.sin(t), cs = Math.cos(t), off = w * Math.abs(sn) + 2, hist = new Float64Array(Math.ceil(h * cs + 2 * off) + 4);
    for (let k = 0; k < pts.length; k += 2) { const yy = Math.floor(pts[k + 1] * cs - pts[k] * sn + off); hist[yy]++; }
    let sc = 0; for (let i = 0; i < hist.length; i++) sc += hist[i] * hist[i]; if (sc > bs) { bs = sc; best = a; }
  }
  if (Math.abs(best) < .3) return c;
  const o = mk(c.width, c.height), ox = o.getContext('2d'); ox.fillStyle = '#fff'; ox.fillRect(0, 0, o.width, o.height);
  ox.translate(o.width / 2, o.height / 2); ox.rotate(-best * Math.PI / 180); ox.drawImage(c, -c.width / 2, -c.height / 2); return o;
}

/* ---------- ייצוא ושמירה ---------- */
async function dl(blob, name) {
  // בעמוד מפורסם ב-Claude: מנגנון ההורדות של הפלטפורמה. בדפדפן רגיל: הורדה רגילה.
  try {
    const d = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (d) { await d.save({ filename: name, data: blob }); toast('הקובץ נשמר'); return; }
  } catch (e) { if (e && e.code === 'declined') return; toast('השמירה נכשלה: ' + (e && (e.message || e.code) || ''), 5000); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
async function renderFinal(p) { await Promise.all([...new Set(p.items.map(i => i.family))].map(ensureFont)); const c = mk(p.w, p.h); compose(p, c.getContext('2d')); return c; }
async function exportAs(kind) {
  $('#exportMenu').hidden = true; if (!S.pages.length) return;
  try {
    busy('מכין קובץ…', .2); await tick();
    if (kind === 'png' || kind === 'jpg') { const c = await renderFinal(getPage()); dl(await toBlob(c, kind === 'png' ? 'image/png' : 'image/jpeg', .95), `${S.srcName}-edited.${kind}`); }
    else if (kind === 'pdf') {
      const doc = await PDFLib.PDFDocument.create();
      for (let i = 0; i < S.pages.length; i++) {
        busy(`בונה PDF – עמוד ${i + 1}/${S.pages.length}`, (i + 1) / (S.pages.length + 1)); await tick();
        const p = S.pages[i], c = await renderFinal(p), photo = p.src === 'image';
        const buf = await (await toBlob(c, photo ? 'image/jpeg' : 'image/png', .95)).arrayBuffer();
        const img = photo ? await doc.embedJpg(buf) : await doc.embedPng(buf), pg = doc.addPage([p.ptW, p.ptW * p.h / p.w]); pg.drawImage(img, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() });
      }
      dl(new Blob([await doc.save()], { type: 'application/pdf' }), `${S.srcName}-edited.pdf`);
    } else if (kind === 'proj') {
      const pages = []; for (const p of S.pages) pages.push({ w: p.w, h: p.h, ptW: p.ptW, src: p.src, bg: await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); toBlob(p.bg, 'image/png').then(b => f.readAsDataURL(b)); }), items: p.items.map(({ cover, ...i }) => i) });
      dl(new Blob([JSON.stringify({ v: 1, name: S.srcName, pages })], { type: 'application/json' }), `${S.srcName}.invoice.json`);
    }
  } catch (e) { console.error(e); toast('שגיאה בייצוא: ' + e.message, 6000); } finally { busy(); }
}
async function openProject(file) {
  try {
    busy('פותח פרויקט…', .3); const j = JSON.parse(await file.text()); S.srcName = j.name || 'invoice'; const pages = [];
    for (const q of j.pages) { const img = new Image(); img.src = q.bg; await img.decode(); const c = mk(img.width, img.height); c.getContext('2d').drawImage(img, 0, 0); pages.push({ w: q.w, h: q.h, ptW: q.ptW, ptH: q.ptW * q.h / q.w, src: q.src, bg: c, items: q.items.map(i => ({ ...i, cover: null })) }); }
    await Promise.all([...new Set(pages.flatMap(p => p.items.map(i => i.family)))].map(ensureFont));
    S.pages = pages; S.cur = 0; S.sel = null; H.undo = []; H.redo = []; $('#drop').hidden = true; $('#wrap').hidden = false; $('#zoombar').hidden = false; $('#btnExport').disabled = false; $('#cv').width = 0; fitZoom(); afterStructure();
  } catch (e) { toast('הקובץ אינו פרויקט תקין'); } finally { busy(); }
}

/* ---------- חיווט ---------- */
const fi = $('#fileInput');
$('#btnOpen').onclick = $('#btnOpen2').onclick = () => fi.click();
fi.onchange = () => { openFile(fi.files[0]); fi.value = ''; };
$('#btnProj').onclick = () => $('#projInput').click();
$('#projInput').onchange = e => { if (e.target.files[0]) openProject(e.target.files[0]); e.target.value = ''; };
$('#btnExport').onclick = e => { e.stopPropagation(); $('#exportMenu').hidden = !$('#exportMenu').hidden; };
document.addEventListener('click', () => $('#exportMenu').hidden = true);
document.querySelectorAll('[data-exp]').forEach(b => b.onclick = () => exportAs(b.dataset.exp));
const dz = $('#stage');
dz.addEventListener('dragover', e => { e.preventDefault(); $('#drop').classList.add('over'); });
dz.addEventListener('dragleave', () => $('#drop').classList.remove('over'));
dz.addEventListener('drop', e => { e.preventDefault(); $('#drop').classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) openFile(f); });
window.__S = S; // לבדיקות
