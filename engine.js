// PDF engine. Runs in a worker (worker.js) and, unchanged, in Node for the tests.
// Every edit is data: export(state) = original bytes + state -> new PDF. Nothing here changes the original.
// Coordinates are MuPDF page space: points, origin top left, y down, before any rotation added in this app.
import * as mu from "./mupdf/mupdf.js";
import { inkOps, linkShift } from "./shared.js";

const RGB = mu.ColorSpace.DeviceRGB;
let base = null;        // {bytes, pw, locked, doc}
const work = new Map(); // page number -> {key, doc} : copy of the file with that page's text changes applied
const n = v => (Math.abs(v) < 1e-6 ? 0 : +v.toFixed(4));
const mul = mu.Matrix.concat;
mu.setLog(null);

const open = () => {
  const doc = mu.Document.openDocument(base.bytes, "application/pdf");
  if (doc.needsPassword()) doc.authenticatePassword(base.pw || "");
  return doc;
};
const save = (doc, opt) => { const b = doc.saveToBuffer(opt), out = b.asUint8Array().slice(); b.destroy(); return out; };
const err = (code, msg) => Object.assign(new Error(msg || code), { code });

function dropWork(p) { const w = work.get(p); if (w) { w.doc.destroy(); work.delete(p); } }
function setBase(b) {
  for (const p of [...work.keys()]) dropWork(p);
  base?.doc?.destroy();
  base = b; base.doc = open();
  mu.emptyStore();
}
const sizes = (doc, from = 0) => {
  const out = [];
  for (let i = from; i < doc.countPages(); i++) {
    const p = doc.loadPage(i), b = p.getBounds();
    out.push({ n: i, x0: b[0], y0: b[1], w: b[2] - b[0], h: b[3] - b[1] }); p.destroy();
  }
  return out;
};

/* ---------- opening ---------- */
function load(bytes, pw) {
  let doc;
  try { doc = mu.Document.openDocument(bytes, "application/pdf"); } catch (e) { throw err("bad", "This file could not be read as a PDF."); }
  if (!doc.isPDF()) throw err("bad", "This file could not be read as a PDF.");
  let auth = 1;
  if (doc.needsPassword()) {
    auth = doc.authenticatePassword(pw || "");
    if (!auth) throw err("password", pw ? "That password did not work." : "This PDF needs a password.");
  } else if (pw) auth = doc.authenticatePassword(pw) || 1;
  const encrypted = !/^none$/i.test(doc.getMetaData("encryption") || "None");
  if (!doc.countPages()) throw err("bad", "This PDF has no pages.");
  return { doc, encrypted, locked: encrypted && !(auth & 4) && !doc.hasPermission("edit") };
}
export function openPdf({ bytes, pw }) {
  const l = load(bytes, pw), root = l.doc.getTrailer().get("Root"), form = root.get("AcroForm");
  const xfa = !form.isNull() && !form.get("XFA").isNull();
  const info = {
    locked: l.locked, encrypted: l.encrypted, form: !form.isNull() && form.get("Fields").length > 0, canFill: !l.locked || l.doc.hasPermission("form"),
    signed: !form.isNull() && !!(form.get("SigFlags").isNumber() && form.get("SigFlags").asNumber() & 1) && hasSignature(l.doc),
    dynamicXfa: xfa && root.get("NeedsRendering").isBoolean() && root.get("NeedsRendering").asBoolean(),
  };
  // An unlocked file is kept decrypted in memory so pages from other files can join it. A locked one stays as it came.
  const clean = l.encrypted && !l.locked ? save(l.doc, "decrypt=yes,garbage=1") : bytes;
  l.doc.destroy();
  setBase({ bytes: clean, pw: l.locked ? pw : "", locked: l.locked });
  return { ...info, pages: sizes(base.doc) };
}
function hasSignature(doc) {
  const seen = f => {
    if (f.isNull()) return false;
    for (let i = 0; i < f.length; i++) {
      const o = f.get(i);
      if (String(o.get("FT")) === "/Sig" && !o.get("V").isNull()) return true;
      const k = o.get("Kids"); if (k.isArray() && k.length < 5000 && seen(k)) return true;
    }
    return false;
  };
  try { return seen(doc.getTrailer().get("Root", "AcroForm", "Fields")); } catch { return false; }
}
export const getBase = () => base.bytes.slice();

function append(fn) {
  if (base.locked) throw err("locked", "This PDF is locked against changes.");
  const doc = open().asPDF(), from = doc.countPages();
  fn(doc);
  const bytes = save(doc, "garbage=1"); doc.destroy();
  setBase({ bytes, pw: "", locked: false });
  return { pages: sizes(base.doc, from) };
}
export function addPdf({ bytes, pw }) {
  const l = load(bytes, pw);
  if (l.locked) throw err("locked", "That PDF is locked against changes by its author.");
  const src = l.doc.asPDF(), c = src.countPages(), links = [];
  for (let i = 0; i < c; i++) links.push(readLinks(src, i));
  src.bake(true, true); // its form fields and notes become part of the page
  try {
    return append(doc => {
      const map = doc.newGraftMap(), from = doc.countPages(); for (let i = 0; i < c; i++) map.graftPage(-1, src, i);
      links.forEach((L, i) => { // a joined page arrives without its links, so they are made again
        const page = doc.loadPage(from + i), inv = mu.Matrix.invert(page.getTransform()); page.destroy();
        putLinks(doc, from + i, L.filter(k => k.to).map(k => {
          const o = newLink(doc); for (const key of ["Border", "C", "H", "BS", "F"]) { const v = k.obj.get(key); if (!v.isNull()) o.put(key, map.graftObject(v)); }
          o.put("Rect", rectOf(doc, k.boxes, inv)); aim(doc, o, k.to.replace(/^page:(\d+)$/, (_, p) => "page:" + (from + +p))); return doc.addObject(o);
        }));
      });
    });
  }
  finally { src.destroy(); }
}

/* ---------- links ---------- */
// PDF keeps a link as a box on the page, apart from the words under it. Here each link is tied to the letters it covers.
const cover = bs => [Math.min(...bs.map(b => b[0])), Math.min(...bs.map(b => b[1])), Math.max(...bs.map(b => b[2])), Math.max(...bs.map(b => b[3]))];
const flat = (m, b) => { const p = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]); return cover(p.map(([x, y]) => [x, y, x, y])); };
const rectOf = (doc, boxes, inv) => { const a = doc.newArray(); for (const v of flat(inv, cover(boxes))) a.push(n(v)); return a; };
const each = (a, fn) => { if (a.isArray()) for (let i = 0; i < a.length; i++) fn(a.get(i), i); };
function readLinks(doc, p) { // [{k: place in the page's list, obj, boxes, to}]; to is "" where the target is something this app can't show
  const page = doc.loadPage(p), T = page.getTransform(), out = [];
  const known = page.getLinks().map(l => { const inside = !l.isExternal(); return { b: l.getBounds(), to: inside ? "page:" + doc.resolveLink(l) : l.getURI() }; });
  each(page.getObject().get("Annots"), (obj, k) => {
    if (!obj.isDictionary() || String(obj.get("Subtype")) !== "/Link" || !obj.get("Rect").isArray()) return;
    const nums = a => { const v = []; each(a, x => v.push(x.isNumber() ? x.asNumber() : NaN)); return v; }, r = nums(obj.get("Rect")), q = nums(obj.get("QuadPoints")), A = obj.get("A"), uri = A.isDictionary() && String(A.get("S")) === "/URI" ? A.get("URI") : null;
    if (r.length !== 4 || r.some(isNaN)) return;
    const box = flat(T, r), boxes = q.length >= 8 && !(q.length % 8) && !q.some(isNaN) ? Array.from({ length: q.length / 8 }, (_, i) => q.slice(i * 8, i * 8 + 8)).map(v => flat(T, cover([0, 2, 4, 6].map(j => [v[j], v[j + 1], v[j], v[j + 1]])))) : [box];
    let to = uri?.isString() ? uri.asString() : ""; if (!uri) { const m = known.find(l => l.b.every((v, i) => Math.abs(v - box[i]) < .05)); if (m && !/^page:(-|NaN|undefined)/.test(m.to)) to = m.to; }
    out.push({ k, obj, boxes, to });
  });
  page.destroy(); return out;
}
const span = (l, i) => { const q = l.chars[i].quad, a = o => o[0] * l.dir[0] + o[1] * l.dir[1]; return [a(l.chars[i].o), Math.max(a([q[2], q[3]]), a([q[6], q[7]]))]; };
// The letters of a line that a link covers, as {s, e}, or null.
function stretch(l, boxes) {
  let s = -1, e = -1; const on = c => { const x = (c.quad[0] + c.quad[2] + c.quad[4] + c.quad[6]) / 4, y = (c.quad[1] + c.quad[3] + c.quad[5] + c.quad[7]) / 4; return boxes.some(b => x > b[0] - .5 && x < b[2] + .5 && y > b[1] - .5 && y < b[3] + .5); };
  l.chars.forEach((c, i) => { if (c.c.trim() && on(c)) { if (s < 0) s = i; e = i + 1; } });
  return s < 0 ? null : { s, e };
}
// The box around letters s to e of a line. at: where each letter starts and ends now; k: how much its size changed; near: the link's own box, whose margins are kept.
function boxFor(l, s, e, at, k = 1, near = null) {
  const d = l.dir, side = [-d[1], d[0]], up = o => o[0] * side[0] + o[1] * side[1], base = up(l.chars.find(c => c.g)?.g.m.slice(4) || l.chars[0].o), qs = l.chars.flatMap(c => [0, 2, 4, 6].map(i => up([c.quad[i], c.quad[i + 1]])));
  let lo = Math.min(...qs) - base, hi = Math.max(...qs) - base;
  if (near) {
    const c = [[near[0], near[1]], [near[2], near[1]], [near[0], near[3]], [near[2], near[3]]], v = c.map(up); lo = Math.max(Math.min(...v) - base, lo - 3); hi = Math.min(Math.max(...v) - base, hi + 3);
  }
  const from = Math.min(...at.slice(s, e).map(v => v[0])), to = Math.max(...at.slice(s, e).map(v => v[1])), pt = (a, u) => { const x = a * d[0] + (base + u) * side[0], y = a * d[1] + (base + u) * side[1]; return [x, y, x, y]; };
  return cover([pt(from, lo * k), pt(to, lo * k), pt(from, hi * k), pt(to, hi * k)]);
}
const tidyTo = to => to.replace(/[^\x21-\x7e]/g, encodeURIComponent);
const newLink = doc => { const o = doc.newDictionary(), b = doc.newArray(); for (let i = 0; i < 3; i++) b.push(0); o.put("Type", doc.newName("Annot")); o.put("Subtype", doc.newName("Link")); o.put("Border", b); o.put("F", 4); return o; };
function aim(doc, o, to) { // point a link at a new target, leaving no trace of the old one
  for (const k of ["A", "Dest", "PA", "AA", "Contents"]) o.delete(k);
  const m = /^page:(\d+)$/.exec(to);
  if (m) {
    const pg = doc.findPage(+m[1]), box = pg.getInheritable("CropBox").isArray() ? pg.getInheritable("CropBox") : pg.getInheritable("MediaBox"), d = doc.newArray();
    d.push(pg); d.push(doc.newName("XYZ")); d.push(box.get(0)); d.push(box.get(3)); d.push(doc.newNull()); o.put("Dest", d); return;
  }
  const a = doc.newDictionary(); a.put("Type", doc.newName("Action")); a.put("S", doc.newName("URI")); a.put("URI", doc.newString(tidyTo(to))); o.put("A", a);
}
const forget = o => { for (const k of ["A", "Dest", "PA", "AA", "Contents"]) o.delete(k); };
function splitLinks(doc, p) { // takes a page's links out of its list while its words change: the engine would drop the ones it touches
  const pg = doc.findPage(p), rest = doc.newArray(); let any = false;
  each(pg.get("Annots"), o => { if (o.isDictionary() && String(o.get("Subtype")) === "/Link") any = true; else rest.push(o); });
  if (any) pg.put("Annots", rest);
}
function putLinks(doc, p, objs) {
  if (!objs.length) return; const pg = doc.findPage(p), all = doc.newArray(); each(pg.get("Annots"), o => all.push(o)); for (const o of objs) all.push(o); pg.put("Annots", all);
}
// Which links sit on which letters, for the screen.
export function links({ p }) {
  const doc = base.doc.asPDF(), L = readLinks(doc, p); if (!L.length) return [];
  const page = doc.loadPage(p), { lines } = readLines(page); page.destroy();
  return L.map(({ k, boxes, to }) => ({ k, to, boxes, at: lines.filter(editable).map(l => ({ i: l.i, ...stretch(l, boxes) })).filter(x => x.e) }));
}

export const addBlank = ({ w, h }) => append(doc => doc.insertPage(-1, doc.addPage([0, 0, w, h], 0, {}, "")));
export const addImagePage = ({ bytes }) => append(doc => {
  const im = new mu.Image(bytes), iw = im.getWidth(), ih = im.getHeight(), land = iw > ih;
  const w = land ? 792 : 612, h = land ? 612 : 792, k = Math.min(w / iw, h / ih), dw = iw * k, dh = ih * k;
  const ref = doc.addImage(im);
  doc.insertPage(-1, doc.addPage([0, 0, w, h], 0, { XObject: { I: ref } }, `q ${n(dw)} 0 0 ${n(dh)} ${n((w - dw) / 2)} ${n((h - dh) / 2)} cm /I Do Q`));
});

/* ---------- reading text ---------- */
// Text layout from MuPDF, joined with the exact glyph and matrix that drew each letter.
function readLines(page) {
  const glyphs = new Map(), used = new Map(), joined = new Set(); let last = null;
  const take = (text, ctm, seen) => text.walk({
    showGlyph(font, trm, gid, uni) {
      mu.Font._finalizer?.unregister(font); // this wrapper is borrowed: it must not free the font
      const m = mul(trm, ctm), k = Math.round(m[4]) + "," + Math.round(m[5]);
      if (!glyphs.has(k)) glyphs.set(k, []);
      glyphs.get(k).push({ gid, uni, m, seen, font: font.pointer });
      if (!used.has(font.pointer)) used.set(font.pointer, new Map());
      // One glyph can stand for several letters ("fi"): the later letters arrive with no glyph of their own.
      const u = used.get(font.pointer);
      if (gid > 0) { last = { u, uni, gid }; if (uni > 0 && !joined.has(font.pointer + ":" + gid)) u.set(uni, gid); }
      else if (gid < 0 && last) { joined.add(font.pointer + ":" + last.gid); if (last.u.get(last.uni) === last.gid) last.u.delete(last.uni); }
    }
  });
  const dev = new mu.Device({
    fillText: (t, m) => take(t, m, true), strokeText: (t, s, m) => take(t, m, true),
    clipText: (t, m) => take(t, m, true), clipStrokeText: (t, s, m) => take(t, m, true), ignoreText: (t, m) => take(t, m, false)
  });
  page.runPageContents(dev, mu.Matrix.identity); dev.close(); dev.destroy();
  const find = (o, uni, font) => {
    let best = null, bd = 0.6;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const g of glyphs.get((Math.round(o[0]) + dx) + "," + (Math.round(o[1]) + dy)) || []) {
        const d = Math.hypot(g.m[4] - o[0], g.m[5] - o[1]) + (g.uni === uni ? 0 : 0.3) + (g.font === font ? 0 : 0.2);
        if (d < bd) { bd = d; best = g; }
      }
    return best;
  };
  const lines = []; let cur = null;
  const st = page.toStructuredText("preserve-whitespace,preserve-ligatures");
  st.walk({
    beginLine(bbox, wmode, dir) { cur = { bbox, dir, wmode, chars: [] }; },
    onChar(c, o, font, size, quad, color) {
      let g = find(o, c.codePointAt(0), font.pointer); const p = cur.chars.at(-1)?.g;
      if (p && c.trim() && (!g || g.gid < 0 || g.uni !== c.codePointAt(0)) && (p.gid < 0 || joined.has(p.font + ":" + p.gid))) { g = { ...p, gid: -1, m: p.m.slice() }; g.m[4] = o[0]; g.m[5] = o[1]; }
      cur.chars.push({ c, o, font, size, quad, color, g });
    },
    endLine() { if (cur?.chars.some(c => c.c.trim())) { cur.i = lines.length; lines.push(cur); } cur = null; }
  });
  st.destroy();
  return { lines, used };
}
const editable = l => l.wmode === 0 && l.chars.every(c => !c.g || c.g.seen) && l.chars.some(c => c.g) && !l.chars.some(c => /[\u0590-\u08ff\ufb1d-\ufefc]/.test(c.c));

export function text({ p }) {
  const page = base.doc.loadPage(p);
  try {
    return readLines(page).lines.map(l => {
      const f = l.chars.find(c => c.c.trim()), fonts = [];
      for (const c of l.chars) if (c.c.trim()) { const name = c.font.getName(), size = Math.round(c.size * 10) / 10; if (!fonts.some(q => q.name === name && q.size === size)) fonts.push({ name, size }); }
      return {
        i: l.i, text: l.chars.map(c => c.c).join(""), bbox: l.bbox, dir: l.dir, ok: editable(l), size: Math.round(f.size * 10) / 10, color: f.color, fonts, near: nearest(f.font),
        quads: l.chars.map(c => c.quad.map(v => +v.toFixed(2)))
      };
    });
  } finally { page.destroy(); }
}

/* ---------- changing existing text ---------- */
const adv = (font, gid) => font.advanceGlyph(gid, 0);
const median = a => a.length ? a.slice().sort((x, y) => x - y)[a.length >> 1] : 0;
const blankGlyph = (font, gid) => {
  const t = new mu.Text(); t.showGlyph(font, [100, 0, 0, 100, 0, 0], gid, 32);
  const b = t.getBounds(null, mu.Matrix.identity); t.destroy();
  return !(b[2] - b[0] > 0.01 && b[3] - b[1] > 0.01);
};
const draw = (w, h, fn) => {
  const px = new mu.Pixmap(mu.ColorSpace.DeviceGray, [0, 0, w, h], false); px.clear(255);
  const d = new mu.DrawDevice(mu.Matrix.identity, px); fn(d); d.close(); d.destroy();
  const a = px.getPixels().slice(); px.destroy(); return a;
};
// Can this font be written back into a PDF and still draw the same letters? Draw both ways and compare.
const fontOk = new Map();
function survives(font, gids) {
  const key = font.pointer + ":" + gids.join();
  if (fontOk.has(key)) return fontOk.get(key);
  let ok = false;
  try {
    const W = 40 * gids.length, H = 60, doc = new mu.PDFDocument();
    const pg = doc.addPage([0, 0, W, H], 0, { Font: { F: doc.addFont(font) } },
      gids.map((g, i) => `BT /F 30 Tf 1 0 0 1 ${i * 40 + 5} 20 Tm <${g.toString(16).padStart(4, "0")}> Tj ET`).join("\n"));
    doc.insertPage(-1, pg);
    const copy = new mu.PDFDocument(save(doc, "garbage=3"));
    const page = copy.loadPage(0), t = new mu.Text();
    gids.forEach((g, i) => t.showGlyph(font, [30, 0, 0, -30, i * 40 + 5, 40], g, 32));
    const a = draw(W, H, d => page.run(d, mu.Matrix.identity)), b = draw(W, H, d => d.fillText(t, mu.Matrix.identity, mu.ColorSpace.DeviceGray, [0], 1));
    let diff = 0, ink = 0;
    for (let i = 0; i < b.length; i++) { diff += Math.abs(a[i] - b[i]); ink += 255 - b[i]; }
    ok = ink > 0 && diff < ink * 0.12;
    t.destroy(); page.destroy(); copy.destroy(); doc.destroy();
  } catch { ok = false; }
  fontOk.set(key, ok); return ok;
}
// The fonts that ship with the app: {id: {base, files: {r, b, i, z}}}. base = where the first line sits, in font sizes.
const faces = {};
export function setFonts(list) { for (const f of list) faces[f.id] = { ...f, open: {} }; return Object.keys(faces).length; }
function face(id, b, i) {
  const f = faces[id] || faces.arimo, k = b && i && f.files.z ? "z" : b && f.files.b ? "b" : i && f.files.i ? "i" : "r";
  return f.open[k] ||= new mu.Font(f.name + (k === "r" ? "" : "-" + { b: "Bold", i: "Italic", z: "BoldItalic" }[k]), f.files[k]);
}
// The closest bundled font to one in the PDF.
function nearest(f) {
  const s = f.getName(), sans = /sans|arial|helvet|verdana|tahoma|segoe|lato|aptos|inter|gothic|futura|myriad/i.test(s);
  const id = /calibri|carlito|EditorSansC/i.test(s) ? "carlito" : /cambria|caladea/i.test(s) ? "caladea" : /georgia|gelasio/i.test(s) ? "gelasio" : /roboto/i.test(s) ? "roboto"
    : /courier|mono|consol|menlo/i.test(s) || f.isMono() ? "cousine" : !sans && (f.isSerif() || /times|serif|roman|garamond|minion|palatino/i.test(s)) ? "tinos" : "arimo";
  return { id, bold: f.isBold() || /bold|black|heavy|demi/i.test(s), italic: f.isItalic() || /italic|oblique/i.test(s) };
}
const lookalike = f => { const n = nearest(f); return face(n.id, n.bold, n.italic); };
const stdFonts = {};
function std(kind, b, i) {
  const s = (b ? "Bold" : "") + (i ? (kind === "serif" ? "Italic" : "Oblique") : "");
  const name = kind === "serif" ? "Times-" + (s || "Roman") : (kind === "mono" ? "Courier" : "Helvetica") + (s ? "-" + s : "");
  return stdFonts[name] ||= new mu.Font(name);
}
// The glyph for a letter in the line's own font, if that font really holds it.
function ownGlyph(font, used, u) {
  const m = used.get(font.pointer);
  if (m?.has(u)) return m.get(u);
  const g = font.encodeCharacter(u);
  if (!(g > 0) || !m || blankGlyph(font, g)) return 0;
  let hit = 0;
  for (const [c, id] of m) { if (c <= 32) continue; const e = font.encodeCharacter(c); if (e === id) hit++; else if (e > 0) return 0; }
  return hit >= 2 ? g : 0;
}
function planEdit(line, str, used, bounds) {
  const old = line.chars, now = [...str.replace(/[\r\n\t]+/g, " ")];
  let a = 0; while (a < old.length && a < now.length && old[a].c === now[a]) a++;
  let z = 0; while (z < old.length - a && z < now.length - a && old[old.length - 1 - z].c === now[now.length - 1 - z]) z++;
  const tied = i => i < old.length && old[i].g?.gid < 0; // second half of a joined "fi": never cut there
  while (a > 0 && tied(a)) a--;
  while (z > 0 && tied(old.length - z)) z--;
  const mid = now.slice(a, now.length - z), dir = line.dir, along = o => o[0] * dir[0] + o[1] * dir[1];
  const start = i => along(old[i].o), end = i => { const q = old[i].quad; return Math.max(along([q[2], q[3]]), along([q[6], q[7]])); };
  if (!mid.length && a + z === old.length) return { cut: [], out: [], at: now.map((_, i) => [start(i), end(i)]), same: true };
  const from = old.length - z, model = (from > a ? old.slice(a, from).find(c => c.g?.gid > 0) : null) || old.slice(0, a).reverse().find(c => c.g?.gid > 0) || old.find(c => c.g?.gid > 0);
  const font = model.font, M = model.g.m, unit = Math.hypot(M[0], M[1]);
  // letter spacing used by this line
  const extra = [], blanks = [];
  for (let i = 0; i + 1 < old.length; i++) {
    const c = old[i], d = old[i + 1]; if (!(c.g?.gid > 0) || tied(i + 1) || c.font.pointer !== font.pointer || Math.abs(c.size - model.size) > .1) continue;
    const step = start(i + 1) - start(i), w = adv(font, c.g.gid) * unit;
    if (c.c === " ") blanks.push(step); else if (d.c.trim()) extra.push(step - w);
  }
  let track = median(extra); if (Math.abs(track) < unit * .015 || Math.abs(track) > unit * .5) track = 0;
  // glyphs for the new letters: own font, or the closest standard font for the whole change
  let useFont = font, gids = mid.map(c => (c === " " || c === "\u00a0") ? -1 : ownGlyph(font, used, c.codePointAt(0))), fallback = false;
  const real = [...new Set(gids.filter(g => g > 0))];
  if (gids.some(g => g === 0) || (real.length && !survives(font, real))) {
    fallback = true; useFont = lookalike(font);
    gids = mid.map(c => (c === " " || c === "\u00a0") ? -1 : useFont.encodeCharacter(c.codePointAt(0)));
    const bad = mid.filter((c, i) => !gids[i]);
    if (bad.length) throw err("letters", `This line's font can't write “${[...new Set(bad)].join("")}”. Choose another font for the line.`);
  }
  const space = median(blanks) || (() => { const g = ownGlyph(font, used, 32) || useFont.encodeCharacter(32); return (g ? adv(useFont, useFont.encodeCharacter(32)) || .25 : .25) * unit; })();
  let pen = a < old.length ? start(a) : end(old.length - 1) + track; const s0 = pen, placed = [];
  mid.forEach((c, i) => { const w = gids[i] === -1 ? space : adv(useFont, gids[i]) * unit + track; placed.push({ c, gid: gids[i], at: pen, w }); pen += w; });
  const delta = from < old.length ? pen - start(from) : 0;
  // letters after the change move with it, up to the next wide gap (a column, or a second label on the line)
  const wide = i => { let j = i, blank = 0; while (j < old.length && !old[j].c.trim()) { j++; blank++; } const e = i ? end(i - 1) : start(0); return blank && j < old.length && (start(j) - e > unit * 1.2 || blank > 3); };
  let stop = from;
  if (Math.abs(delta) > .01) {
    for (stop = from; stop < old.length; stop++) if (wide(stop)) {
      let j = stop; while (!old[j].c.trim()) j++;
      const tail = stop > from ? end(stop - 1) + delta : pen;
      if (tail < start(j) - unit * .25) break;
    }
  }
  const tail = stop > from ? end(stop - 1) + delta : pen, limit = bounds[2] - 6, oldEnd = end(old.length - 1);
  let k = 1, slide = 0;
  if (dir[0] > .999 && tail > limit && oldEnd <= limit + 1) k = Math.max(.5, (limit - s0) / (tail - s0));
  const place = (m, at) => { const d = s0 + (at - s0) * k + slide, o = along([m[4], m[5]]), r = m.slice(); r[4] += dir[0] * (d - o); r[5] += dir[1] * (d - o); r[0] *= k; r[1] *= k; return r; };
  // Rewrite the unchanged start of the phrase too, so the saved line still reads (and edits) as one piece of text.
  let head = a; while (head > 0 && !(wide(head) && old[head].c.trim() === "")) head--;
  while (head < a && !old[head].c.trim()) head++;
  if (!old.slice(head, a).every(c => !(c.g?.gid > 0) || !c.c.trim() || survives(c.font, [c.g.gid]))) head = a;
  // An amount such as $175.00 keeps its right edge, because amounts usually sit in right-aligned columns.
  const money = t => AMOUNT.test(t);
  if (k === 1 && stop === old.length && money(old.slice(head).map(c => c.c).join("")) && money(now.slice(head).join(""))) { slide = -(tail - oldEnd); }
  const out = [];
  for (let i = head; i < a; i++) { const c = old[i]; if (tied(i)) { if (out.length) out.at(-1).u += c.c; } else if (c.g) out.push({ font: c.font, gid: c.g.gid, u: c.c, m: slide ? place(c.g.m, start(i)) : c.g.m, color: c.color }); }
  for (const g of placed) if (g.gid > 0) out.push({ font: useFont, gid: g.gid, u: g.c, m: place(M, g.at), color: model.color });
  for (let i = from; i < stop; i++) {
    const c = old[i]; if (!c.g || !c.c.trim()) continue;
    let f = c.font, gid = c.g.gid;
    if (gid < 0) { if (out.length && !out.at(-1).split) { out.at(-1).u += c.c; continue; } }
    let split = false;
    if (gid < 0 || !survives(f, [gid])) { f = lookalike(f); gid = f.encodeCharacter(c.c.codePointAt(0)); fallback = true; split = true; }
    if (gid > 0) out.push({ font: f, gid, u: c.c, m: place(c.g.m, start(i) + delta), color: c.color, split });
  }
  const warp = v => s0 + (v - s0) * k + slide, at = now.map((_, i) => {
    if (i < a) return i >= head ? [start(i) + slide, end(i) + slide] : [start(i), end(i)];
    if (i < a + mid.length) { const g = placed[i - a]; return [warp(g.at), warp(g.at + g.w)]; }
    const q = i - now.length + old.length; return q < stop ? [warp(start(q) + delta), warp(end(q) + delta)] : [start(q), end(q)];
  });
  return { cut: old.slice(head, stop).filter(c => c.g).map(c => c.quad), out, at, fallback, squeezed: k < 1 };
}
// A line given a new font, size or colour: every letter is set again from the start of the line.
const AMOUNT = /^[$€£(\s-]*\d[\d,]*\.\d\d\)?\s*$/;
function planStyled(line, e, used, bounds) {
  const old = line.chars, now = [...e.text.replace(/[\r\n\t]+/g, " ")], dir = line.dir, along = o => o[0] * dir[0] + o[1] * dir[1];
  const start = i => along(old[i].o), end = i => { const q = old[i].quad; return Math.max(along([q[2], q[3]]), along([q[6], q[7]])); }, tied = i => i < old.length && old[i].g?.gid < 0;
  let a = 0; while (a < old.length && a < now.length && old[a].c === now[a]) a++;
  let z = 0; while (z < old.length - a && z < now.length - a && old[old.length - 1 - z].c === now[now.length - 1 - z]) z++;
  while (a > 0 && tied(a)) a--; while (z > 0 && tied(old.length - z)) z--;
  const first = old.find(c => c.c.trim()), k = e.size ? e.size / first.size : 1, pick = e.font ? face(e.font, e.bold, e.italic) : null;
  const model = old.slice(0, a).reverse().find(c => c.g?.gid > 0) || old.find(c => c.g?.gid > 0), out = [], blanks = [];
  for (let i = 0; i + 1 < old.length; i++) if (old[i].c === " " && old[i + 1].c !== " ") blanks.push((start(i + 1) - start(i)) / old[i].size);
  const at = [], gap = Math.min(median(blanks) || .26, .6); let pen = start(0), fallback = false, split = false;
  for (let j = 0; j < now.length; j++) {
    const c = now[j], s = j < a ? j : j >= now.length - z ? old.length - (now.length - j) : -1, src = s >= 0 ? old[s] : null, m = src?.g?.gid > 0 ? src : model, size = m.size * k, u = c.codePointAt(0);
    if (!c.trim()) { at[j] = [pen, pen + gap * size]; pen += gap * size; continue; }
    // a wide gap marks a new column: what follows it stays where it was if there is room
    if (src && s > 0 && !old[s - 1].c.trim()) { let q = s - 1; while (q >= 0 && !old[q].c.trim()) q--; if (q >= 0 && start(s) - end(q) > src.size * 1.2 && start(s) > pen) pen = start(s); }
    const put = (font, gid) => {
      const L = pick ? [dir[0] * size, dir[1] * size, dir[1] * size, -dir[0] * size] : m.g.m.slice(0, 4).map(v => v * k), off = pen - along(m.o);
      at[j] = [pen, pen + adv(font, gid) * (pick ? size : Math.hypot(m.g.m[0], m.g.m[1]) * k)];
      out.push({ font, gid, u: c, m: [...L, m.o[0] + dir[0] * off, m.o[1] + dir[1] * off], color: e.color || m.color });
    };
    if (pick) { const g = pick.encodeCharacter(u); if (!(g > 0)) throw err("letters", `This font can't write “${c}”. Choose another font.`); put(pick, g); pen += adv(pick, g) * size; continue; }
    if (src?.g?.gid < 0 && out.length && !split) { out.at(-1).u += c; at[j] = at[j - 1]; continue; } // second half of a joined "fi"
    let f = m.font, g = src ? src.g?.gid : ownGlyph(f, used, u); split = false;
    if (!(g > 0) || !survives(f, [g])) { f = lookalike(f); g = f.encodeCharacter(u); fallback = split = true; if (!(g > 0)) throw err("letters", `This line's font can't write “${c}”. Choose another font for the line.`); }
    put(f, g); let t = s; if (src && !split) while (tied(t + 1)) t++;
    pen += src && !split && t + 1 < old.length && old[t + 1].c.trim() ? (start(t + 1) - start(s)) * k : adv(f, g) * Math.hypot(m.g.m[0], m.g.m[1]) * k;
  }
  let squeezed = false; const s0 = start(0), limit = bounds[2] - 6, last = end(old.length - 1), amount = AMOUNT.test(e.text) && AMOUNT.test(old.map(c => c.c).join(""));
  if (amount) { const d = last - pen; at.forEach((v, i) => at[i] = [v[0] + d, v[1] + d]); }
  else if (dir[0] > .999 && pen > limit && last <= limit + 1) { const q = Math.max(.5, (limit - s0) / (pen - s0)); at.forEach((v, i) => at[i] = v.map(x => s0 + (x - s0) * q)); }
  if (amount) for (const g of out) { g.m[4] += dir[0] * (last - pen); g.m[5] += dir[1] * (last - pen); }
  else if (dir[0] > .999 && pen > limit && last <= limit + 1) { const q = Math.max(.5, (limit - s0) / (pen - s0)); squeezed = true; for (const g of out) { g.m[4] = s0 + (g.m[4] - s0) * q; g.m[0] *= q; g.m[1] *= q; } }
  return { cut: old.filter(c => c.g).map(c => c.quad), out, at, k, fallback, squeezed };
}
const rgb = c => (c.length === 1 ? [c[0], c[0], c[0]] : c.length === 4 ? [0, 1, 2].map(i => (1 - c[i]) * (1 - c[3])) : c).map(n).join(" ");
const thin = q => { // a sliver through the middle of the letter, so neighbours on tight lines are left alone
  const mid = (a, b, t) => a + (b - a) * t, L = t => [mid(q[0], q[4], t), mid(q[1], q[5], t)], R = t => [mid(q[2], q[6], t), mid(q[3], q[7], t)];
  const [a, b, c, d] = [L(.45), R(.45), L(.6), R(.6)], x = (p, r, t) => [mid(p[0], r[0], t), mid(p[1], r[1], t)];
  return [...x(a, b, .25), ...x(a, b, .75), ...x(c, d, .25), ...x(c, d, .75)];
};

function redact(page, quads, image, art) {
  const a = page.createAnnotation("Redact");
  const xs = quads.flatMap(q => [q[0], q[2], q[4], q[6]]), ys = quads.flatMap(q => [q[1], q[3], q[5], q[7]]);
  a.setRect([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  a.setQuadPoints(quads);
  a.applyRedaction(0, image, art, 0);
}
function edits(doc, p, list) {
  const L = readLinks(doc, p); splitLinks(doc, p);
  const page = doc.loadPage(p), notes = { fallback: false, squeezed: false, by: {} }, moved = new Map();
  const { lines, used } = readLines(page), bounds = page.getBounds(), plans = [];
  for (const e of list) {
    const l = lines[e.i]; if (!l || !editable(l)) continue;
    let pl; try { pl = e.text.trim() && (e.font || e.size || e.color) ? planStyled(l, e, used, bounds) : planEdit(l, e.text, used, bounds); } catch (x) { x.line = e.i; page.destroy(); throw x; }
    moved.set(e.i, { l, at: pl.at, k: pl.k, links: e.links || linkShift(L.map(q => ({ k: q.k, ...stretch(l, q.boxes) })).filter(q => q.e), l.chars.map(c => c.c).join(""), e.text) });
    if (pl.same) continue;
    plans.push(pl); notes.by[e.i] = { fallback: pl.fallback, squeezed: pl.squeezed }; notes.fallback ||= pl.fallback; notes.squeezed ||= pl.squeezed;
  }
  const cut = plans.flatMap(x => x.cut);
  if (cut.length) redact(page, cut.map(thin), 0, 0);
  const pen = writer(doc, page);
  for (const g of plans.flatMap(x => x.out)) pen.glyph(g);
  pen.done(); page.destroy();
  return { notes, links: settleLinks(L, lines, moved) };
}
// Where every link of a page sits once its lines have changed. [{k, obj, boxes, was}] for the PDF's own links, then {to, boxes} for new ones.
function settleLinks(L, lines, moved) {
  const near = (v, w) => Math.abs(v - w) < .05, out = L.map(q => {
    let same = true; const boxes = [], own = lines.filter(editable).map(l => ({ l, st: stretch(l, q.boxes) })).filter(x => x.st);
    for (const { l, st } of own) {
      const box = q.boxes.find(b => boxHit(b, l)) || null, m = moved.get(l.i), was = l.chars.map((_, i) => span(l, i));
      if (!m) { boxes.push(q.boxes.length === own.length && box ? box : boxFor(l, st.s, st.e, was, 1, box)); continue; }
      const now = m.links.filter(x => x.k === q.k && x.e > x.s);
      if (now.length === 1 && !m.k && near(m.at[now[0].s][0], was[st.s][0]) && near(m.at[now[0].e - 1][1], was[st.e - 1][1])) { boxes.push(q.boxes.length === own.length && box ? box : boxFor(l, st.s, st.e, was, 1, box)); continue; }
      same = false; for (const x of now) boxes.push(boxFor(l, x.s, x.e, m.at, m.k || 1, box));
    }
    return own.length && !same ? { ...q, boxes, new: true } : q;
  });
  for (const m of moved.values()) for (const x of m.links) if (x.k === undefined && x.to && x.e > x.s) out.push({ to: x.to, boxes: [boxFor(m.l, x.s, x.e, m.at, m.k || 1)], added: true });
  return out;
}
// The box taken up by something the person added, on the page.
function frame(o, assets) {
  const im = assets["t:" + o.id], f = o.t === "text" && !im && face(o.font, o.bold, o.italic), rows = o.t === "text" ? o.text.split("\n") : [];
  const w = o.t === "img" ? o.w0 * o.s : im ? im.w * o.s : Math.max(...rows.map(r => [...r].reduce((x, ch) => x + adv(f, f.encodeCharacter(ch.codePointAt(0))) * o.s, 0))), h = o.t === "img" ? o.h0 * o.s : im ? im.h * o.s : rows.length * 1.2 * o.s;
  const r = o.a * Math.PI / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r)); return flat([c, s, -s, c, o.x, o.y], [0, 0, w, h]);
}
const boxHit = (b, l) => b[0] < l.bbox[2] && b[2] > l.bbox[0] && Math.min(b[3], l.bbox[3]) - Math.max(b[1], l.bbox[1]) > (l.bbox[3] - l.bbox[1]) * .3;

/* ---------- writing onto a page ---------- */
// Fonts written into a file, with the letters each glyph stands for, so saved text can be searched, copied and edited again.
const written = new WeakMap();
function embed(doc, font) {
  if (!written.has(doc)) written.set(doc, new Map());
  const m = written.get(doc);
  if (!m.has(font.pointer)) { // two handles on one font file share a single object in the PDF, so they must share its letter table
    const ref = doc.addFont(font), num = "#" + ref.asIndirect();
    if (!m.has(num)) m.set(num, { name: "Ed" + Math.random().toString(36).slice(2, 8), ref, map: new Map(), font });
    m.set(font.pointer, m.get(num));
  }
  return m.get(font.pointer);
}
function nameLetters(doc, f) {
  const hex = v => v.toString(16).padStart(4, "0"), u16 = u => u.split("").map(c => hex(c.charCodeAt(0))).join("");
  const rows = [...f.map].map(([g, u]) => `<${hex(g)}> <${u16(u)}>`), parts = [];
  for (let i = 0; i < rows.length; i += 100) { const x = rows.slice(i, i + 100); parts.push(`${x.length} beginbfchar\n${x.join("\n")}\nendbfchar`); }
  f.ref.put("ToUnicode", doc.addStream(`/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n/CMapName /Adobe-Identity-UCS def /CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n${parts.join("\n")}\nendcmap CMapName currentdict /CMap defineresource pop end end`, {}));
}
function writer(doc, page) {
  const obj = page.getObject(), out = [], fonts = new Map(), images = new Map(), inv = mu.Matrix.invert(page.getTransform());
  return {
    raw: s => out.push(s),
    glyph(g) {
      if (!fonts.has(g.font.pointer)) fonts.set(g.font.pointer, embed(doc, g.font));
      const f = fonts.get(g.font.pointer); f.map.set(g.gid, g.u);
      const m = g.m.map(n);
      out.push(`BT ${rgb(g.color)} rg /${f.name} 1 Tf ${m.join(" ")} Tm <${g.gid.toString(16).padStart(4, "0")}> Tj ET`);
    },
    image(bytes, w, h) {
      const name = "Im" + Math.random().toString(36).slice(2, 8), im = new mu.Image(bytes);
      images.set(name, doc.addImage(im)); im.destroy();
      out.push(`q ${n(w)} 0 0 ${n(-h)} 0 ${n(h)} cm /${name} Do Q`);
    },
    done() {
      if (!out.length) return;
      for (const f of fonts.values()) nameLetters(doc, f);
      let res = obj.getInheritable("Resources");
      const copy = doc.newDictionary(); // never write into resources that other pages share
      if (!res.isNull()) res.forEach((v, k) => copy.put(k, v));
      const sub = (key, items) => { if (!items.length) return; const d = doc.newDictionary(), had = copy.get(key); if (had.isDictionary()) had.forEach((v, k) => d.put(k, v)); for (const [k, v] of items) d.put(k, v); copy.put(key, d); };
      sub("Font", [...fonts.values()].map(f => [f.name, f.ref])); sub("XObject", [...images]);
      obj.put("Resources", copy);
      const arr = doc.newArray(), had = obj.get("Contents");
      arr.push(doc.addStream("q\n", {}));
      if (had.isArray()) had.forEach(v => arr.push(v)); else if (!had.isNull()) arr.push(had);
      arr.push(doc.addStream(`\nQ\nq ${inv.map(v => +v.toFixed(6)).join(" ")} cm\n${out.join("\n")}\nQ\n`, {}));
      obj.put("Contents", arr);
    }
  };
}
export function badLetters({ text, font, bold, italic }) {
  if (/[\u0590-\u08ff\ufb1d-\ufefc]/.test(text)) return true; // right-to-left text is shaped by the browser instead
  const f = face(font, bold, italic); return [...text].some(c => c !== "\n" && !f.encodeCharacter(c.codePointAt(0)));
}
function paint(pen, o, assets) {
  const r = o.a * Math.PI / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r)), T = [c, s, -s, c, o.x, o.y];
  if (o.t === "text" && !assets["t:" + o.id]) {
    const f = face(o.font, o.bold, o.italic), base = (faces[o.font] || faces.arimo).base;
    o.text.split("\n").forEach((line, i) => {
      let x = 0; const y = (i * 1.2 + base) * o.s;
      for (const ch of line) { const u = ch.codePointAt(0), gid = f.encodeCharacter(u); pen.glyph({ font: f, gid, u: ch, m: mul([o.s, 0, 0, -o.s, x, y], T), color: o.color }); x += adv(f, gid) * o.s; }
    });
    return;
  }
  pen.raw(`q ${T.map(n).join(" ")} cm`);
  if (o.t === "text") { const im = assets["t:" + o.id]; pen.image(im.bytes, im.w * o.s, im.h * o.s); }
  if (o.t === "img") pen.image(assets[o.src], o.w0 * o.s, o.h0 * o.s);
  if (o.t === "ink") {
    pen.raw(`${rgb(o.color)} RG ${n(o.sw * o.s)} w 1 J 1 j`);
    for (const st of o.strokes) pen.raw(inkOps(st).map(([k, ...v]) => v.map(q => n(q * o.s)).join(" ") + " " + { M: "m", L: "l", C: "c" }[k]).join(" ") + " S");
  }
  pen.raw("Q");
}

/* ---------- forms ---------- */
export function fields({ p }) {
  const page = base.doc.loadPage(p);
  const out = page.getWidgets().map((w, i) => {
    const type = w.getFieldType(), f = { k: p + "/" + i, type, name: w.getName(), label: w.getLabel(), rect: w.getBounds(), ro: w.isReadOnly() };
    if (type === "text") Object.assign(f, { value: w.getValue(), multi: w.isMultiline(), max: w.getMaxLen(), comb: w.isComb(), secret: w.isPassword() });
    else if (type === "checkbox" || type === "radiobutton") f.value = isOn(w);
    else if (type === "combobox" || type === "listbox") Object.assign(f, { value: w.getValue(), options: w.getOptions(), exports: w.getOptions(true) });
    return f;
  });
  page.destroy(); return out;
}
const isOn = w => { const s = w.getObject().get("AS"); return !s.isNull() && s.asName() !== "Off"; };
function fill(doc, values) {
  const by = {}; for (const k in values) { const [p, i] = k.split("/"); (by[p] ||= {})[i] = values[k]; }
  for (const p in by) {
    const page = doc.loadPage(+p), ws = page.getWidgets();
    for (const i in by[p]) {
      const w = ws[i], v = by[p][i]; if (!w || w.isReadOnly()) continue;
      if (w.isText()) w.setTextValue(v); else if (w.isChoice()) w.setChoiceValue(v);
      else if (w.isCheckbox()) { if (isOn(w) !== v) w.toggle(); } else if (w.isRadioButton()) { if (v && !isOn(w)) w.toggle(); }
    }
    page.update(); page.destroy();
  }
}

/* ---------- pictures of pages for the screen ---------- */
export function render({ p, edits: list = [], scale, blankFields = true }) {
  let doc = base.doc, notes = null;
  if (list.length) {
    const key = JSON.stringify(list), w = work.get(p);
    if (w?.key === key) { doc = w.doc; notes = w.notes; }
    else {
      dropWork(p); if (work.size > 5) dropWork(work.keys().next().value);
      const d = open().asPDF();
      try { const r = edits(d, p, list); notes = { ...r.notes, links: r.links.filter(q => q.new || q.added).map(({ k, to, boxes }) => ({ k, to, boxes })) }; } catch (e) { d.destroy(); throw e; }
      work.set(p, { key, doc: d, notes }); doc = d;
    }
  } else dropWork(p);
  const page = doc.loadPage(p), b = page.getBounds(), m = mu.Matrix.scale(scale, scale);
  const box = [Math.floor(b[0] * scale), Math.floor(b[1] * scale), Math.max(1, Math.round(b[2] * scale)), Math.max(1, Math.round(b[3] * scale))];
  const px = new mu.Pixmap(RGB, box, true); px.clear(255);
  const d = new mu.DrawDevice(m, px);
  page.runPageContents(d, mu.Matrix.identity); page.runPageAnnots(d, mu.Matrix.identity); if (!blankFields) page.runPageWidgets(d, mu.Matrix.identity);
  else for (const w of page.getWidgets()) if (/^(signature|button)$/.test(w.getFieldType())) w.run(d, mu.Matrix.identity); // the page draws the other fields itself
  d.close(); d.destroy();
  const out = { w: px.getWidth(), h: px.getHeight(), notes, data: new Uint8ClampedArray(px.getPixels()).buffer };
  px.destroy(); page.destroy();
  return out;
}

/* ---------- saving ---------- */
// state: {pages:[{n,rot}], edits:{page:[{i,text}]}, objs:{page:[...]}, fields:{key:value}}
export function exportPdf({ state, assets = {}, flatten = false, password = "" }) {
  const doc = open().asPDF(), root = doc.getTrailer().get("Root");
  try {
    if (Object.keys(state.fields).length) {
      const form = root.get("AcroForm"); if (!form.isNull() && !form.get("XFA").isNull()) form.delete("XFA");
      fill(doc, state.fields);
    }
    if (base.locked) return { bytes: save(doc, "encrypt=keep,compress=yes") };
    if (flatten) doc.bake(false, true);
    let erased = false;
    for (const { n: p, rot } of state.pages) {
      const list = state.edits[p] || [], objs = state.objs[p] || [], aimed = state.links?.[p] || {}, cuts = objs.filter(o => o.t === "erase");
      let L = null; // the page's links, once something here may touch them
      if (list.length) L = edits(doc, p, list).links;
      else if (cuts.length || objs.some(o => o.link) || Object.keys(aimed).length) { L = readLinks(doc, p); splitLinks(doc, p); }
      if (objs.length) {
        const page = doc.loadPage(p);
        if (cuts.length) {
          erased = true;
          const hits = b => cuts.some(o => b[0] < o.x + o.w && b[2] > o.x && b[1] < o.y + o.h && b[3] > o.y);
          for (const w of [...page.getWidgets()]) if (hits(w.getBounds())) { wipeField(w.getObject()); page.deleteAnnotation(w); }
          for (const a of [...page.getAnnotations()]) if (hits(a.getBounds())) page.deleteAnnotation(a);
          // a link's address is hidden text too: it goes with the words it was on
          const deep = b => cuts.some(o => Math.min(b[2], o.x + o.w) - Math.max(b[0], o.x) > 1 && Math.min(b[3], o.y + o.h) - Math.max(b[1], o.y) > 1);
          L = L.filter(q => { if (!q.boxes.some(deep)) return true; if (q.obj) forget(q.obj); return false; });
          for (const o of cuts) redact(page, [[o.x, o.y, o.x + o.w, o.y, o.x, o.y + o.h, o.x + o.w, o.y + o.h]], 2, 1);
          for (const k of ["Thumb", "PieceInfo", "Metadata"]) page.getObject().delete(k);
        }
        const pen = writer(doc, page);
        for (const o of cuts) pen.raw(`${rgb(o.color)} rg ${[o.x, o.y, o.w, o.h].map(n).join(" ")} re f`);
        for (const o of objs) if (o.t !== "erase" && o.t !== "hl") paint(pen, o, assets);
        pen.done();
        for (const o of objs) if (o.t === "hl") {
          const a = page.createAnnotation("Highlight"); a.setColor(o.color); a.setQuadPoints(o.quads); a.update();
        }
        page.destroy();
        for (const o of objs) if (o.link && /^(text|img)$/.test(o.t)) L.push({ to: o.link, boxes: [frame(o, assets)] });
      }
      if (L) {
        const page = doc.loadPage(p), inv = mu.Matrix.invert(page.getTransform()), done = []; page.destroy();
        for (const q of L) {
          const to = q.k !== undefined && q.k in aimed ? aimed[q.k] : q.obj ? null : q.to; // null: leave its target alone
          if (to === "" || !q.boxes.length) { if (q.obj) forget(q.obj); continue; }
          if (q.obj && !q.new) { if (to) aim(doc, q.obj, to); done.push(q.obj); continue; }
          q.boxes.forEach((b, i) => { // one box each: many viewers ignore a link's finer outline
            let o = i || !q.obj ? newLink(doc) : q.obj;
            if (i && q.obj) q.obj.forEach((v, k) => { if (!/^(Rect|QuadPoints|StructParent|NM|P)$/.test(k)) o.put(k, v); });
            o.delete("QuadPoints"); o.put("Rect", rectOf(doc, [b], inv)); if (to) aim(doc, o, to); done.push(o === q.obj ? o : doc.addObject(o));
          });
        }
        putLinks(doc, p, done);
      }
      if (rot) {
        const po = doc.findPage(p), r = po.getInheritable("Rotate"), was = r.isNumber() ? r.asNumber() : 0;
        po.put("Rotate", (((was + rot) % 360) + 360) % 360);
      }
    }
    if (erased) for (const k of ["StructTreeRoot", "MarkInfo", "PieceInfo"]) root.delete(k); // these can keep a second copy of the words
    const order = state.pages.map(x => x.n), total = doc.countPages();
    if (order.length !== total || order.some((v, i) => v !== i)) doc.rearrangePages(order);
    const lock = password ? `,encrypt=aes-256,user-password=${password},owner-password=${password}` : "";
    const bytes = save(doc, "garbage=3,compress=yes" + lock), back = mu.Document.openDocument(bytes, "application/pdf");
    if (password) back.authenticatePassword(password); // read the saved file back before handing it over
    const count = back.countPages(); back.destroy();
    if (count !== order.length) throw err("save", "The saved file did not read back correctly, so it was not saved.");
    return { bytes };
  } finally { doc.destroy(); }
}
function wipeField(o) { for (let x = o, i = 0; i < 8 && x && !x.isNull(); i++) { for (const k of ["V", "DV", "RV"]) x.delete(k); x = x.get("Parent"); } }

/* ---------- a page to practise on ---------- */
export function sample() {
  const doc = new mu.PDFDocument(), F = std("sans"), B = std("sans", true), S = std("serif");
  const esc = s => s.replace(/[\\()]/g, "\\$&");
  const t = (f, z, x, y, s, c = "0.09 0.1 0.13") => `BT ${c} rg /${f} ${z} Tf ${x} ${y} Td (${esc(s)}) Tj ET`;
  const right = (f, k, z, x, y, s) => t(k, z, n(x - [...s].reduce((w, c) => w + adv(f, f.encodeCharacter(c)) * z, 0)), y, s);
  const rows = [["Window cleaning, front and back", "$140.00"], ["Gutter clearing", "$85.00"], ["Travel", "$15.00"]];
  const c = [t("B", 26, 56, 700, "Invoice 1042"), t("F", 11, 56, 676, "Sample document. Every name and number on it is made up."),
  t("B", 11, 56, 630, "Bill to:"), t("F", 11, 108, 630, "Jordan Sample, 12 Example Street"), t("B", 11, 56, 612, "Date:"), t("F", 11, 108, 612, "March 3, 2026"),
  "0.09 0.1 0.13 RG 1 w 56 584 m 556 584 l S", ...rows.flatMap(([a, b], i) => [t("F", 12, 56, 560 - i * 24, a), right(F, "F", 12, 556, 560 - i * 24, b)]),
    "56 494 m 556 494 l S", t("B", 13, 56, 472, "Total due"), right(B, "B", 13, 556, 472, "$240.00"),
  t("S", 12, 56, 420, "Please pay within 30 days. If anything on this invoice looks wrong, tell us and"), t("S", 12, 56, 404, "we will send a corrected copy."),
  t("F", 11, 56, 340, "Paid by"), "0.5 w 56 300 m 276 300 l S", t("F", 9, 56, 288, "Signature"), "320 300 m 556 300 l S", t("F", 9, 320, 288, "Date")].join("\n");
  const res = { Font: { F: doc.addSimpleFont(F), B: doc.addSimpleFont(B), S: doc.addSimpleFont(S) } };
  doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, c));
  doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, [t("B", 20, 56, 700, "Notes"), t("F", 12, 56, 670, "A second page, for trying out page order, rotation and drawing.")].join("\n")));
  const out = save(doc, "garbage=3,compress=yes"); doc.destroy(); return out;
}
