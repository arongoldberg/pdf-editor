// The page: shows pages, collects edits as plain data (S), and asks the engine to draw and save.
import { inkOps, fontName, linkTarget, linkMirror, linkFollow, linkShift, findAddresses } from "./shared.js";
import * as files from "./files.js";
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const icon = n => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#i-" + n); s.append(u); return s; };
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const css = c => `rgb(${c.map(v => Math.round(v * 255)).join()})`;
const INK = { Black: [.09, .1, .13], Blue: [.07, .22, .66], Red: [.78, .15, .11] };
const MARKER = { Yellow: [1, .9, .25], Green: [.6, .93, .55], Pink: [1, .68, .8], Blue: [.62, .83, 1] };
let FACES = {}; // the bundled fonts, by id
const phone = () => matchMedia("(max-width:760px)").matches;

/* ---------- engine ---------- */
let calls = new Map(), seq = 0, post, bootDone, bootFail;
const booted = new Promise((a, b) => { bootDone = a; bootFail = b; });
const eng = (fn, arg = {}) => booted.then(() => post(fn, arg));
async function boot() {
  const say = p => $("load").textContent = `Getting the editor ready, ${Math.round(p * 100)}%`;
  const [wasm, list] = await Promise.all([files.wasm(say), files.fonts()]);
  FACES = Object.fromEntries(list.map(f => [f.id, { label: f.label, css: `"Ed ${f.name}",sans-serif`, base: f.base, slant: !!f.files.i, script: !!f.script }]));
  await Promise.all(list.flatMap(f => Object.entries(f.files).map(([k, b]) => { const face = new FontFace("Ed " + f.name, b, { weight: /[bz]/.test(k) ? "700" : "400", style: /[iz]/.test(k) ? "italic" : "normal", ascentOverride: f.asc * 100 + "%", descentOverride: f.desc * 100 + "%", lineGapOverride: "0%" }); document.fonts.add(face); return face.load(); }))).catch(e => console.warn("PDF editor: font preview: " + e.message));
  try {
    await new Promise((ok, no) => {
      const w = files.worker();
      w.onerror = e => { e.preventDefault?.(); no(Error(e.message || "worker")); };
      w.onmessage = ({ data: d }) => {
        if (d.ready) return ok(); if (d.failed) return no(Error(d.failed));
        const c = calls.get(d.id); if (!c) return; calls.delete(d.id);
        d.err ? c.no(Object.assign(Error(d.err.message), d.err)) : c.ok(d.ok);
      };
      post = (fn, arg) => new Promise((ok, no) => { calls.set(++seq, { ok, no }); w.postMessage({ id: seq, fn, arg }); });
      w.postMessage({ wasm, fonts: list });
      setTimeout(() => no(Error("slow")), 30000);
    });
  } catch (e) { // no worker here: run on the page itself
    console.warn("PDF editor: worker unavailable, " + e.message);
    globalThis.$libmupdf_wasm_Module = { wasmBinary: wasm, locateFile: f => f };
    const m = await files.onPage(); m.setFonts(list);
    post = async (fn, arg) => { await new Promise(r => setTimeout(r)); return m[fn](arg); };
  }
}

/* ---------- state ---------- */
let S = null;                 // {name,pages,edits,objs,fields}: everything the person changed
let info = {}, dims = [], assets = new Map(), urls = new Map();
let undo = [], redo = [], before = null, savedAt = "";
let tool = "edit", sel = null, line = null, ref = null, cur = null, z = 1; // ref: a link chosen by itself, {n, k}
const cfg = { ink: "Black", size: 14, font: "arimo", bold: false, italic: false, pen: 2, marker: "Yellow", mark: "check", hide: "White" };
const texts = new Map(), forms = new Map(), notes = new Map(), linked = new Map(); // by page number
const snap = () => JSON.stringify(S);
const begin = () => { before ??= snap(); };
const settle = () => { if (before !== null) { if (before !== snap()) { undo.push(before); if (undo.length > 150) undo.shift(); redo = []; keep(); } before = null; } buttons(); };
const change = fn => { settle(); begin(); fn(); settle(); };
const buttons = () => { $("bUndo").disabled = !undo.length && before === null; $("bRedo").disabled = !redo.length; };
const pageOf = n => S.pages.find(p => p.n === n);
const list = n => S.objs[n] ||= [];
const findObj = () => sel && S.objs[sel.n]?.find(o => o.id === sel.id);
function step(from, to) {
  settle(); if (!from.length) return; to.push(snap()); const name = S.name; S = { ...JSON.parse(from.pop()), name };
  sel = line = ref = null; layout(); redrawAll(); bar(); buttons(); keep();
}

/* ---------- opening ---------- */
let toastT; const toast = (m, ms = 4500) => { $("toast").textContent = m; $("toast").hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $("toast").hidden = true, ms); };
const dlg = d => new Promise(r => { d.returnValue = "no"; d.onclose = () => r(d.returnValue === "yes"); d.showModal(); });
const ask = (t, p, y) => { $("askT").textContent = t; $("askP").textContent = p; $("askY").textContent = y; return dlg($("dAsk")); };
async function withPassword(fn) {
  let pw; $("pwNote").textContent = "";
  for (;;) try { return await fn(pw); } catch (e) {
    if (e.code !== "password") throw e;
    if (pw) $("pwNote").textContent = e.message; $("pw").value = ""; if (!await dlg($("dPw"))) return null; pw = $("pw").value;
  }
}
const isPdf = b => { for (let i = 0; i < Math.min(1024, b.length - 4); i++) if (b[i] === 37 && b[i + 1] === 80 && b[i + 2] === 68 && b[i + 3] === 70) return true; return false; };
async function picture(file, max = 2600) { // JPEG and PNG as they are; anything else, or anything huge, redrawn
  const bmp = await createImageBitmap(file).catch(() => { throw Error("This picture could not be read. Try a JPEG or PNG."); });
  const big = Math.max(bmp.width, bmp.height) > max, k = big ? max / Math.max(bmp.width, bmp.height) : 1, w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  if (!big && file.type === "image/png") return { bytes: new Uint8Array(await file.arrayBuffer()), w, h };
  const c = el("canvas", { width: w, height: h }); c.getContext("2d").drawImage(bmp, 0, 0, w, h); // also applies the photo's own rotation
  const type = file.type === "image/jpeg" || file.type === "image/heic" ? "image/jpeg" : "image/png";
  const b = await new Promise(r => c.toBlob(r, type, .9)); return { bytes: new Uint8Array(await b.arrayBuffer()), w, h };
}
async function openFile(file) {
  if (!file) return; busy("Opening " + file.name);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer()); await booted;
    if (isPdf(bytes)) await openBytes(bytes, file.name);
    else if (/^image\//.test(file.type)) {
      const im = await picture(file); await eng("openPdf", { bytes: await eng("sample") }); const add = await eng("addImagePage", { bytes: im.bytes });
      await start({ pages: add.pages }, file.name.replace(/\.\w+$/, "") + ".pdf");
    } else throw Error("That isn't a PDF. This app opens PDFs and pictures.");
  } catch (e) { toast(e.message || "This file could not be opened."); } finally { busy(""); }
}
async function openBytes(bytes, name) {
  const r = await withPassword(pw => eng("openPdf", { bytes, pw })); if (r) await start(r, name);
}
async function start(r, name, state) {
  info = r; dims = []; for (const p of r.pages) dims[p.n] = p;
  S = state || { name: name.replace(/\.pdf$/i, "") + ".pdf", pages: r.pages.map(p => ({ id: uid(), n: p.n, rot: 0 })), edits: {}, objs: {}, fields: {}, links: {} };
  S.links ||= {}; undo = []; redo = []; before = null; sel = line = ref = null; tool = "edit"; savedAt = snap(); baseKept = false;
  if (!state) { assets.clear(); for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear(); }
  texts.clear(); forms.clear(); notes.clear(); linked.clear(); els.forEach(e => e.el.remove()); els.clear();
  $("start").hidden = true; $("app").hidden = false; $("app").classList.toggle("noside", phone() || S.pages.length < 2);
  $("name").value = S.name; $("app").classList.toggle("locked", !!info.locked); cur = S.pages[0].id;
  fit(); layout(); tools(); bar(); buttons(); $("view").scrollTo(0, 0); keep(true);
  try { info.encrypted ? sessionStorage.removeItem("open") : sessionStorage.setItem("open", "1"); } catch { }
  if (info.dynamicXfa) toast("This form only works in Adobe Acrobat, so its fields can't be filled here.", 9000);
  else if (info.signed) toast("This PDF carries a digital signature. Any change you save will make that signature invalid.", 9000);
  else if (info.locked) toast(info.canFill ? "Its author locked this PDF, so you can fill in its fields but not change the rest." : "Its author locked this PDF against changes.", 8000);
  else if (info.encrypted) toast("The copy you save won't need the password unless you add one when saving.", 7000);
}
const busy = m => { $("load").textContent = m; if (m && !$("app").hidden) toast(m, 60000); else if (!m && /^(Opening|Adding|Making)/.test($("toast").textContent)) $("toast").hidden = true; };
async function addFiles(files) {
  const at = S.pages.findIndex(p => p.id === cur) + 1; let k = 0;
  for (const f of files) {
    busy("Adding " + f.name);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const r = isPdf(bytes) ? await withPassword(pw => eng("addPdf", { bytes, pw })) : await eng("addImagePage", { bytes: (await picture(f)).bytes });
      if (r) { insert(r.pages, at + k); k += r.pages.length; }
    } catch (e) { toast(e.message); }
  }
  busy("");
}
function insert(pages, at) {
  baseKept = false; for (const p of pages) dims[p.n] = p; const add = pages.map(p => ({ id: uid(), n: p.n, rot: 0 }));
  change(() => S.pages.splice(at, 0, ...add)); cur = add[0].id; layout(); show(cur);
}

/* ---------- keeping unsaved work on this device ---------- */
let baseKept = false, keepT;
const db = () => new Promise((ok, no) => { const q = indexedDB.open("pdf-editor", 1); q.onupgradeneeded = () => q.result.createObjectStore("draft"); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const store = async (mode, fn) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction("draft", mode), r = fn(t.objectStore("draft")); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } };
function keep(now) { clearTimeout(keepT); if (!S || info.encrypted) return; keepT = setTimeout(keepNow, now ? 50 : 600); }
async function keepNow() {
  if (!S || info.encrypted) return;
  try {
    if (!baseKept) { const base = await eng("getBase"); await store("readwrite", s => s.put(base, "base")); baseKept = true; }
    const rec = { state: JSON.parse(before ?? snap()), assets: [...assets], dims: dims.filter(Boolean), info: { signed: info.signed }, at: Date.now() };
    await store("readwrite", s => s.put(rec, "work"));
  } catch { /* private window or no space: carry on without a kept copy */ }
}
async function dropKept() { clearTimeout(keepT); try { sessionStorage.removeItem("open"); } catch { } try { await store("readwrite", s => s.clear()); } catch { } $("resume").hidden = true; }
async function resume() {
  busy("Opening your unsaved work");
  try {
    const w = await store("readonly", s => s.get("work")), base = await store("readonly", s => s.get("base"));
    const r = await eng("openPdf", { bytes: base }); assets = new Map(w.assets); urls.clear();
    await start({ ...r, ...w.info, pages: w.dims }, w.state.name, w.state); savedAt = "";
  } catch { toast("Your earlier work could not be opened again."); await dropKept(); } finally { busy(""); }
}

/* ---------- drawing pages ---------- */
const els = new Map(); // page id -> its elements
const rotated = p => { const d = dims[p.n]; return p.rot % 180 ? { w: d.h, h: d.w } : d; };
function fit() { const w = Math.max(...S.pages.map(p => rotated(p).w)); z = clamp(($("view").clientWidth - (phone() ? 16 : 40)) / w, .2, 1.7); }
const io = new IntersectionObserver(es => { for (const e of es) { const x = els.get(e.target.dataset.id); if (x) { x.near = e.isIntersecting; if (x.near) wake(x); } } tidy(); }, { root: $("view"), rootMargin: "700px 200px" });
function layout() {
  const live = new Set(S.pages.map(p => p.id));
  for (const [id, x] of els) if (!live.has(id)) { io.unobserve(x.el); x.el.remove(); els.delete(id); }
  let prev = null;
  S.pages.forEach((p, i) => {
    let x = els.get(p.id);
    if (!x) {
      const canvas = el("canvas"), tint = el("div", { className: "layer tint" }), layer = el("div", { className: "layer" }), sheet = el("div", { className: "sheet" }, canvas, tint, layer), box = el("section", { className: "page" }, sheet);
      box.dataset.id = p.id; x = { id: p.id, n: p.n, el: box, sheet, canvas, tint, layer, key: "" }; els.set(p.id, x); pointer(x);
    }
    const want = prev ? prev.nextSibling : $("stack").firstChild; if (want !== x.el) $("stack").insertBefore(x.el, want); prev = x.el;
    io.unobserve(x.el); size(x); io.observe(x.el); x.el.setAttribute("aria-label", "Page " + (i + 1));
  });
  if (!live.has(cur)) cur = S.pages[0]?.id;
  $("bFit").textContent = Math.round(z * 100) + "%"; mode(); thumbs();
}
function size(x) {
  const p = pageOf(x.n), d = dims[x.n], v = rotated(p);
  x.el.style.cssText = `width:${v.w * z}px;height:${v.h * z}px`;
  x.sheet.style.cssText = `width:${d.w * z}px;height:${d.h * z}px;transform:translate(-50%,-50%) rotate(${p.rot}deg)`;
  x.layer.style.cssText = x.tint.style.cssText = `width:${d.w}px;height:${d.h}px;transform:scale(${z})`;
}
const editsOf = n => S.edits[n] || [];
let painting = Promise.resolve(); const paintQ = new Set();
function wake(x) { decorate(x); paintQ.add(x); painting = painting.then(next); }
async function next() {
  const x = [...paintQ].find(x => x.near) || [...paintQ][0]; if (!x) return; paintQ.delete(x);
  if (!x.near || !els.has(x.id) || !S) return;
  const d = dims[x.n], dpr = Math.min(devicePixelRatio || 1, 3), scale = Math.min(z * dpr, Math.sqrt(9e6 / (d.w * d.h))), ed = editsOf(x.n), key = scale.toFixed(3) + JSON.stringify(ed);
  if (x.key === key) return;
  try { const r = await eng("render", { p: x.n, edits: ed, scale }); put(x.canvas, r); x.key = key; if (r.notes) { notes.set(x.n, r.notes); marks(x); if (line?.n === x.n) barNote(); } line && line.n === x.n && (line.bad = ""); }
  catch (e) {
    if (e.code === "letters" && line?.n === x.n && line.i === e.line) { line.bad = e.message; barNote(); }
    else if (e.code === "letters") { S.edits[x.n] = (S.edits[x.n] || []).filter(q => q.i !== e.line); toast(e.message, 8000); wake(x); keep(); } else console.warn("PDF editor: page " + x.n + ": " + e.message);
  }
}
function put(c, r) { c.width = r.w; c.height = r.h; c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0); }
function tidy() { const far = [...els.values()].filter(x => !x.near && x.key); if (far.length > 6) for (const x of far.slice(0, far.length - 6)) { x.canvas.width = x.canvas.height = 0; x.key = ""; } }
const redraw = n => { if (!S) return; for (const x of els.values()) if (x.n === n && x.near) wake(x); thumbSoon(n); };
const redrawAll = () => { for (const x of els.values()) if (x.near) wake(x); };

function objNode(o) {
  const e = el("div", { className: "ob" });
  if (o.t === "hl") { e.className = "ob hl"; for (const q of o.quads) e.append(el("div", { style: `position:absolute;left:${q[0]}px;top:${q[1]}px;width:${q[2] - q[0]}px;height:${q[5] - q[1]}px;background:${css(o.color)}` })); return e; }
  if (o.t === "erase") { e.style.cssText = `left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;background:${css(o.color)}`; return e; }
  e.style.cssText = `left:${o.x}px;top:${o.y}px;transform:rotate(${o.a}deg)`;
  if (o.t === "text") { e.classList.add("tx"); e.style.cssText += `;font:${o.italic ? "italic" : "normal"} ${o.bold ? 700 : 400} ${o.s}px/1.2 ${FACES[o.font].css};color:${css(o.color)}`; e.textContent = o.text; if (rtl(o.text)) e.dir = "rtl"; }
  if (o.t === "img") { e.style.width = o.w0 * o.s + "px"; e.style.height = o.h0 * o.s + "px"; if (!urls.has(o.src)) urls.set(o.src, URL.createObjectURL(new Blob([assets.get(o.src)]))); e.append(el("img", { src: urls.get(o.src), alt: "", draggable: false })); }
  if (o.t === "ink") { e.style.width = o.w0 * o.s + "px"; e.style.height = o.h0 * o.s + "px"; e.append(inkSvg(o)); }
  return e;
}
const rtl = t => /^[^A-Za-z]*[\u0590-\u08ff\ufb1d-\ufefc]/.test(t);
const inkD = pts => inkOps(pts).map(([k, ...v]) => k + v.map(n => n.toFixed(2)).join(" ")).join("");
function inkSvg(o) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("width", o.w0 * o.s); s.setAttribute("height", o.h0 * o.s); s.setAttribute("viewBox", `0 0 ${Math.max(o.w0, .1)} ${Math.max(o.h0, .1)}`); s.setAttribute("preserveAspectRatio", "xMinYMin");
  const p = document.createElementNS(s.namespaceURI, "path"); p.setAttribute("d", o.strokes.map(inkD).join("")); p.setAttribute("stroke", css(o.color)); p.setAttribute("stroke-width", o.sw); s.append(p); return s;
}
// Everything above the page picture: the lines you can tap, form fields, and what the person added.
function decorate(x) {
  if (!S || !els.has(x.id)) return;
  const n = x.n, L = x.layer, act = document.activeElement;
  if (L.contains(act) && act.classList.contains("fd")) { objects(x); return; }
  if (!texts.has(n)) texts.set(n, eng("text", { p: n }).then(t => { texts.set(n, t); decorate(x); if (n === pageOfCur()?.n) bar(true); return t; }).catch(() => texts.set(n, [])));
  if (!forms.has(n)) forms.set(n, eng("fields", { p: n }).then(f => { forms.set(n, f); decorate(x); if (f.length) redraw(n); return f; }).catch(() => forms.set(n, [])));
  if (!linked.has(n)) linked.set(n, eng("links", { p: n }).then(k => { linked.set(n, k); if (n === pageOfCur()?.n && !line && !sel) bar(true); if (k.length) { decorate(x); if (line?.n === n && !line.held) { line.held = held(); bar(true); } } return k; }).catch(() => linked.set(n, [])));
  L.replaceChildren();
  if (Array.isArray(texts.get(n)) && !info.locked) for (const l of texts.get(n)) if (l.ok) {
    const e = (S.edits[n] || []).find(e => e.i === l.i), [x0, y0, x1, y1] = l.bbox, b = el("button", { className: "ln" + (e ? " done" : "") + (line?.n === n && line.i === l.i ? " on" : ""), style: `left:${x0 - 1}px;top:${y0}px;width:${x1 - x0 + 2}px;height:${y1 - y0}px` });
    b.setAttribute("aria-label", "Change text: " + (e ? e.text : l.text)); b.title = [fontLine(l).replace(/^Font: /, ""), ...heldBy(n, l).filter(q => q.e > q.s && goal(n, q)).map(q => "Link: " + shown(goal(n, q)))].join("\n"); b.onclick = ev => { ev.stopPropagation(); editLine(n, l, ev.clientX || ev.clientY ? where(x, ev) : null); }; L.append(b);
  }
  marks(x);
  if (Array.isArray(forms.get(n))) for (const f of forms.get(n)) field(L, n, f);
  objects(x);
}
// A line under everything that is linked, and a button on links that have no words of their own to tap, such as an icon.
function marks(x) {
  for (const e of x.layer.querySelectorAll(".mk,.lk")) e.remove(); const n = x.n, L = linked.get(n); if (info.locked || !S) return;
  const under = b => x.layer.append(el("div", { className: "mk", style: `left:${b[0]}px;top:${b[3] - 1}px;width:${b[2] - b[0]}px` })), moved = editsOf(n).length && notes.get(n)?.links || [];
  for (const q of moved) if (q.k === undefined) q.boxes.forEach(under);
  if (Array.isArray(L)) for (const q of L) if (S.links[n]?.[q.k] !== "") {
    if (q.at.length) { (moved.find(m => m.k === q.k) || q).boxes.forEach(under); continue; }
    const b = q.boxes[0], name = "Link: " + shown(goal(n, q)), e = el("button", { className: "lk" + (ref?.n === n && ref.k === q.k ? " on" : ""), title: name, style: `left:${b[0]}px;top:${b[1]}px;width:${b[2] - b[0]}px;height:${b[3] - b[1]}px` });
    e.setAttribute("aria-label", name); e.onclick = ev => { ev.stopPropagation(); drop(); begin(); ref = { n, k: q.k }; marks(x); bar(); }; x.layer.append(e);
  }
}
function objects(x) {
  for (const e of x.sheet.querySelectorAll(".ob")) e.remove();
  for (const t of ["erase", "hl", ""]) for (const o of S.objs[x.n] || []) if (t ? o.t === t : !/^(erase|hl)$/.test(o.t)) {
    const e = objNode(o); e.dataset.o = o.id;
    if (sel?.id === o.id) { e.classList.add("sel"); if (o.t !== "hl") { const h = el("div", { className: "hx" }); h.style.transform = `scale(${1 / z})`; e.append(h); } }
    (o.t === "hl" ? x.tint : x.layer).append(e); // the marker sits under the words, like ink
  }
}
const xOf = n => [...els.values()].find(x => x.n === n);
const paintObjs = n => { const x = xOf(n); if (x) objects(x); thumbSoon(n); };

/* ---------- form fields ---------- */
function field(L, n, f) {
  if (/^(signature|button|none)$/.test(f.type)) return;
  const [x0, y0, x1, y1] = f.rect, v = S.fields[f.k] ?? f.value, h = y1 - y0; let e;
  const set = (val, same = true) => { begin(); S.fields[f.k] = val; if (same) for (const [m, fs] of forms) if (Array.isArray(fs)) for (const g of fs) if (g !== f && g.name === f.name && g.type === f.type) { S.fields[g.k] = val; const o = xOf(m)?.layer.querySelector(`[data-k="${g.k}"]`); if (o) o.value = val; } buttons(); keep(); };
  if (f.type === "text") { e = el(f.multi ? "textarea" : "input", { value: v }); if (f.max) e.maxLength = f.max; if (f.secret) e.type = "password"; e.style.fontSize = (f.multi ? Math.min(11, h * .7) : clamp(h * .68, 4, 12)) + "px"; e.oninput = () => set(e.value); }
  else if (f.type === "checkbox") { e = el("input", { type: "checkbox", checked: v }); e.onchange = () => { set(e.checked, false); settle(); }; }
  else if (f.type === "radiobutton") { e = el("input", { type: "radio", name: "r:" + f.name, checked: v }); e.onchange = () => { begin(); for (const fs of forms.values()) if (Array.isArray(fs)) for (const g of fs) if (g.name === f.name) S.fields[g.k] = g === f; settle(); }; }
  else {
    e = el("select"); if (!f.options.includes(v) && !f.exports.includes(v)) e.append(el("option", { value: v, textContent: v }));
    f.options.forEach((o, i) => e.append(el("option", { value: o, textContent: o, selected: o === v || f.exports[i] === v }))); e.style.fontSize = clamp(h * .6, 4, 12) + "px"; e.onchange = () => { set(e.value); settle(); };
  }
  e.className = "fd"; e.dataset.k = f.k; e.autocomplete = "off"; e.disabled = f.ro || (info.locked && !info.canFill); e.setAttribute("aria-label", f.label || f.name);
  e.style.cssText += `;left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${h}px`;
  e.onfocus = () => { if (sel || line || ref) { sel = line = ref = null; settle(); refreshSel(); bar(); } }; e.onblur = settle; L.append(e);
}

/* ---------- pointer work on a page ---------- */
function where(x, ev) { // screen point -> page points, undoing the page's rotation
  const r = x.el.getBoundingClientRect(), vx = (ev.clientX - r.left) / z, vy = (ev.clientY - r.top) / z, d = dims[x.n], a = pageOf(x.n).rot;
  return a === 90 ? [vy, d.h - vx] : a === 180 ? [d.w - vx, d.h - vy] : a === 270 ? [d.w - vy, vx] : [vx, vy];
}
const turnBack = (dx, dy, a) => { const r = -a * Math.PI / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r)); return [dx * c - dy * s, dx * s + dy * c]; };
let drag = null, pinch = null, eaten = 0;
function pointer(x) {
  x.el.addEventListener("pointerdown", ev => {
    if (ev.button || drag || info.locked) return; setCur(x.id); const pt = where(x, ev), n = x.n;
    if (tool === "edit") {
      const node = ev.target.closest(".ob"); if (!node) return;
      const o = S.objs[n].find(o => o.id === node.dataset.o), grip = ev.target.classList.contains("hx"); pick(n, o); begin();
      drag = { x, id: ev.pointerId, o, grip, from: pt, was: { ...o }, b: boxOf(x, o), moved: false }; ev.preventDefault();
    } else if (/draw|hl|erase/.test(tool)) { drag = { x, id: ev.pointerId, from: pt, pts: [...pt], live: null }; ev.preventDefault(); }
    if (drag) x.el.setPointerCapture(ev.pointerId);
  });
  x.el.addEventListener("pointermove", ev => {
    if (!drag || drag.id !== ev.pointerId || drag.x !== x) return; const pt = where(x, ev), n = x.n;
    if (drag.o) {
      const { o, was, from } = drag, dx = pt[0] - from[0], dy = pt[1] - from[1]; if (!drag.moved && Math.hypot(dx, dy) * z < 4) return; drag.moved = true;
      if (o.t === "hl") return;
      if (!drag.grip) { const d = dims[n]; o.x = clamp(was.x + dx, -20, d.w); o.y = clamp(was.y + dy, -20, d.h); }
      else if (o.t === "erase") { o.w = Math.max(4, was.w + dx); o.h = Math.max(4, was.h + dy); }
      else { const b = drag.b, [lx, ly] = turnBack(dx, dy, o.a), k = Math.max((b.w + lx) / b.w, (b.h + ly) / b.h); o.s = clamp(was.s * k, o.t === "text" ? 4 : .02, o.t === "text" ? 200 : 40); }
      paintObjs(n); if (drag.grip) bar(true); return;
    }
    const evs = ev.getCoalescedEvents?.() || [], more = evs.length ? evs : [ev];
    drag.live?.remove(); let o = null;
    if (tool === "draw") { for (const e of more) { const q = where(x, e), P = drag.pts; if (Math.hypot(q[0] - P.at(-2), q[1] - P.at(-1)) * z > 1.5) P.push(...q); } o = inkObj([drag.pts], INK[cfg.ink], cfg.pen); }
    if (tool === "erase") o = box(drag.from, pt);
    if (tool === "hl") o = { t: "hl", color: MARKER[cfg.marker], quads: marked(n, drag.from, pt) };
    drag.obj = o; drag.live = objNode(o); drag.live.classList.add("live"); (o.t === "hl" ? x.tint : x.layer).append(drag.live);
  });
  const end = ev => {
    if (!drag || drag.id !== ev.pointerId) return; const d = drag, n = x.n; drag = null; d.live?.remove();
    if (d.o) { eaten = Date.now(); settle(); return; } // the click that follows this press must not deselect it
    if (ev.type === "pointercancel") return;
    if (tool === "draw" && !d.obj) d.obj = inkObj([d.pts], INK[cfg.ink], cfg.pen);
    if (!d.obj || (d.obj.t === "erase" && (d.obj.w < 2 || d.obj.h < 2)) || (d.obj.t === "hl" && !d.obj.quads.length)) return;
    change(() => list(n).push({ id: uid(), ...d.obj })); paintObjs(n);
  };
  x.el.addEventListener("pointerup", end); x.el.addEventListener("pointercancel", end);
  x.el.addEventListener("click", ev => {
    if (info.locked || Date.now() - eaten < 350) return; setCur(x.id); const [px, py] = where(x, ev), a = (360 - pageOf(x.n).rot) % 360;
    if (tool === "text") { ev.preventDefault(); const up = turnBack(0, -cfg.size * .7, -a); addObj(x.n, { t: "text", x: px + up[0], y: py + up[1], a, s: cfg.size, font: cfg.font, bold: cfg.bold, italic: cfg.italic, color: INK[cfg.ink], text: "" }, true); }
    else if (tool === "mark") { const o = markObj(cfg.mark, INK[cfg.ink]), c = turnBack(o.w0 / 2, o.h0 / 2, -a); change(() => list(x.n).push({ id: uid(), ...o, a, x: px - c[0], y: py - c[1] })); paintObjs(x.n); }
    else if (tool === "edit" && !ev.target.closest(".ob,.fd")) { // small print on a phone: take the nearest line within a fingertip
      const T = Array.isArray(texts.get(x.n)) ? texts.get(x.n) : []; let best = null, d = 13 / z;
      for (const l of T) if (l.ok) { const [x0, y0, x1, y1] = l.bbox, g = Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1)); if (g < d) { d = g; best = l; } }
      best && !line && !sel ? editLine(x.n, best) : drop();
    }
  });
}
const boxOf = (x, o) => { const e = x.layer.querySelector(`[data-o="${o.id}"]`); return { w: Math.max(e?.offsetWidth || 1, 4), h: Math.max(e?.offsetHeight || 1, 4) }; };
const box = (a, b) => ({ t: "erase", x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]), color: cfg.hide === "Black" ? [0, 0, 0] : [1, 1, 1] });
function inkObj(strokes, color, sw) {
  const xs = strokes.flatMap(s => s.filter((_, i) => !(i % 2))), ys = strokes.flatMap(s => s.filter((_, i) => i % 2)), x = Math.min(...xs), y = Math.min(...ys);
  return { t: "ink", x, y, a: 0, s: 1, sw, w0: Math.max(...xs) - x, h0: Math.max(...ys) - y, color, strokes: strokes.map(s => s.map((v, i) => +(v - (i % 2 ? y : x)).toFixed(2))) };
}
const markObj = (k, color) => k === "dot" ? { t: "ink", a: 0, s: 1, sw: 7, w0: 1, h0: 1, color, strokes: [[.5, .5]] } : { t: "ink", a: 0, s: 1, sw: 1.8, w0: 11, h0: 10, color, strokes: k === "check" ? [[0, 5.5, 4, 10], [4, 10, 11, 0]] : [[0, 0, 11, 10], [11, 0, 0, 10]] };
function marked(n, a, b) { // like selecting text: whole letters between the two points; a plain box where there is no text
  const T = Array.isArray(texts.get(n)) ? texts.get(n).filter(l => Math.abs(l.dir[0]) > .99) : [];
  const near = p => { let best = null, d = 14; T.forEach((l, i) => { const [x0, y0, x1, y1] = l.bbox, g = Math.hypot(Math.max(x0 - p[0], 0, p[0] - x1) * .5, Math.max(y0 - p[1], 0, p[1] - y1)); if (g < d) { d = g; best = i; } }); return best; };
  const at = (l, px) => { let k = 0; for (const q of l.quads) if ((q[0] + q[2]) / 2 < px) k++; return k; };
  let i = near(a), j = near(b);
  if (i === null) { const r = box(a, b); return r.w < 3 || r.h < 3 ? [] : [[r.x, r.y, r.x + r.w, r.y, r.x, r.y + r.h, r.x + r.w, r.y + r.h]]; }
  if (j === null) j = i; let ca = at(T[i], a[0]), cb = at(T[j], b[0]); if (i > j || (i === j && ca > cb)) [i, j, ca, cb] = [j, i, cb, ca];
  const out = [];
  for (let k = i; k <= j; k++) { const Q = T[k].quads.slice(k === i ? ca : 0, k === j ? cb : undefined); if (Q.length) { const y0 = Math.min(...Q.map(q => q[1])), y1 = Math.max(...Q.map(q => q[5])), x0 = Q[0][0], x1 = Q.at(-1)[2]; if (x1 > x0) out.push([x0, y0, x1, y0, x0, y1, x1, y1]); } }
  return out;
}
/* pinch to zoom, two fingers to move, in every tool */
const V = $("view"), mid = t => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2], gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
V.addEventListener("touchstart", e => { if (e.touches.length === 2) { if (drag) { drag.live?.remove(); if (drag.o) Object.assign(drag.o, drag.was); drag = null; before = null; } pinch = { d: gap(e.touches), z, m: mid(e.touches) }; e.preventDefault(); } }, { passive: false });
V.addEventListener("touchmove", e => { if (!pinch || e.touches.length < 2) return; e.preventDefault(); const m = mid(e.touches); V.scrollLeft -= m[0] - pinch.m[0]; V.scrollTop -= m[1] - pinch.m[1]; pinch.m = m; zoom(pinch.z * gap(e.touches) / pinch.d, m, true); }, { passive: false });
V.addEventListener("touchend", e => { if (pinch && e.touches.length < 2) { pinch = null; redrawAll(); } });
V.addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(z * Math.exp(-e.deltaY / 300), [e.clientX, e.clientY]); } }, { passive: false });
let zoomT;
function zoom(to, at, quick) {
  to = clamp(to, .2, 6); const r = V.getBoundingClientRect(); at ||= [r.left + r.width / 2, r.top + r.height / 2];
  const hit = [...els.values()].map(x => [x, x.el.getBoundingClientRect()]).find(([, b]) => b.bottom >= at[1]) || [...els.values()].map(x => [x, x.el.getBoundingClientRect()]).at(-1);
  const fx = (at[0] - hit[1].left) / z, fy = (at[1] - hit[1].top) / z; z = to; for (const x of els.values()) size(x);
  const b = hit[0].el.getBoundingClientRect(); V.scrollLeft += b.left + fx * z - at[0]; V.scrollTop += b.top + fy * z - at[1];
  $("bFit").textContent = Math.round(z * 100) + "%"; if (!quick) { clearTimeout(zoomT); zoomT = setTimeout(redrawAll, 160); }
}
V.addEventListener("scroll", () => { const r = V.getBoundingClientRect(), y = r.top + r.height / 3; for (const x of els.values()) { const b = x.el.getBoundingClientRect(); if (b.bottom > y) { setCur(x.id); break; } } }, { passive: true });
const pageOfCur = () => S?.pages.find(p => p.id === cur);
function setCur(id) { if (id === cur) return; cur = id; for (const t of $("thumbs").children) t.setAttribute("aria-current", t.dataset.id === id); if (!line && !sel) bar(true); }
const show = id => els.get(id)?.el.scrollIntoView({ block: "start" });

/* ---------- choosing and changing things ---------- */
function refreshSel() { for (const x of els.values()) if (x.near) { objects(x); marks(x); for (const b of x.layer.querySelectorAll(".ln.on")) b.classList.remove("on"); } }
function closeText() { // an empty text box is never kept, nor a link that goes nowhere
  if (line?.held?.some(q => q.k === undefined && !q.to)) { line.held = line.held.filter(q => q.k !== undefined || q.to); setLine({}); }
  if (sel && findObj()?.link === "") delete findObj().link;
  const o = findObj(); if (o?.t === "text" && !o.text.trim()) { S.objs[sel.n] = S.objs[sel.n].filter(q => q !== o); thumbSoon(sel.n); }
  if (line?.bad) { const L = S.edits[line.n] || []; S.edits[line.n] = L.filter(e => e.i !== line.i); if (line.good) S.edits[line.n].push(line.good); redraw(line.n); }
  for (const k in S.edits) if (!S.edits[k].length) delete S.edits[k]; for (const k in S.objs) if (!S.objs[k].length) delete S.objs[k]; for (const k in S.links) if (!Object.keys(S.links[k]).length) delete S.links[k];
}
function drop() { if (!sel && !line && !ref) return; closeText(); sel = line = ref = null; settle(); refreshSel(); redrawAll(); bar(); }
function pick(n, o) { if (sel?.id === o.id) return; closeText(); settle(); line = ref = null; sel = { n, id: o.id }; refreshSel(); bar(); }
function addObj(n, o, typing) { drop(); begin(); const q = { id: uid(), ...o }; list(n).push(q); sel = { n, id: q.id }; setTool("edit", true); paintObjs(n); bar(); if (typing) { $("bar").querySelector("textarea")?.focus(); setTimeout(() => xOf(n)?.layer.querySelector(".sel")?.scrollIntoView({ block: "nearest", inline: "nearest" }), 350); } else settle(); }
function editLine(n, l, at) { // at: the point tapped, to open on the link that was tapped
  drop(); begin(); const e = (S.edits[n] || []).find(e => e.i === l.i); line = { n, i: l.i, l, good: e && { ...e }, bad: "", pick: 0 };
  if (Array.isArray(linked.get(n))) line.held = held();
  if (at && line.held) { const c = l.quads.findIndex(q => (q[2] + q[6]) / 2 > at[0]), i = live().findIndex(q => c >= q.s && c < q.e); if (i >= 0 && !e) line.pick = i; } refreshSel(); decorate(xOf(n)); bar();
  const t = $("bar").querySelector("textarea"); t.focus(); t.setSelectionRange(t.value.length, t.value.length);
  const x = xOf(n), b = x.layer.querySelector(".ln.on"); setTimeout(() => b?.isConnected && b.scrollIntoView({ block: "nearest", inline: "nearest" }), 350);
}
let typeT;
const entry = () => line && (S.edits[line.n] || []).find(e => e.i === line.i);
const plain = l => l.text.replace(/\s+$/, "");
/* links. S.links holds new targets for the PDF's own links ("" = removed); which letters of a changed line are linked sits with that line's edit */
const wordsAt = (t, q) => [...t.replace(/[\r\n\t]+/g, " ")].slice(q.s, q.e).join("");
const heldBy = (n, l) => (S.edits[n] || []).find(e => e.i === l.i)?.links || (Array.isArray(linked.get(n)) ? linked.get(n).flatMap(q => q.at.filter(a => a.i === l.i).map(a => ({ k: q.k, s: a.s, e: a.e }))).sort((a, b) => a.s - b.s) : []);
const goal = (n, q) => q.k === undefined ? q.to || "" : S.links[n]?.[q.k] ?? linked.get(n)?.find?.(o => o.k === q.k)?.to ?? "";
function held() { // the open line's links, each with how its text and its address go together
  const e = entry(), L = heldBy(line.n, line.l), base = e?.links ? e.text : line.l.text, was = Object.fromEntries((Array.isArray(linked.get(line.n)) ? linked.get(line.n) : []).map(q => [q.k, q.to]));
  const list = L.map(q => { const { m, first, open, ...r } = q, to = goal(line.n, q), mirror = linkMirror(wordsAt(base, q), to); return { ...r, ...(mirror && { m: mirror, first: to }) }; });
  return !e?.links && e ? linkShift(list, line.l.text, e.text) : list;
}
const live = () => (line?.held || []).filter(q => q.e > q.s && (q.k === undefined || S.links[line.n]?.[q.k] !== ""));
function shown(to) { const m = /^page:(\d+)$/.exec(to); if (!m) return to.replace(/^(mailto|tel):(?!.*\?)/i, "") || "something this app can't show"; const i = S.pages.findIndex(p => p.n === +m[1]); return i < 0 ? "a page that isn't here any more" : "Page " + (i + 1); }
const target = v => { const m = /^\s*page\s*(\d+)\s*$/i.exec(v); return m ? (S.pages[m[1] - 1] ? "page:" + S.pages[m[1] - 1].n : null) : linkTarget(v); };
const retarget = (n, q, to) => { if (q.k === undefined) q.to = to; else { const was = linked.get(n).find(o => o.k === q.k).to, L = S.links[n] ||= {}; if (to === was) delete L[q.k]; else L[q.k] = to; if (!Object.keys(L).length) delete S.links[n]; } };
const clean = L => L.map(({ m, first, open, ...q }) => q);
function linkRow(name, to, set, take, pickOne) { // one link: what it's on, where it goes, open it, take it off
  const i = el("input", { id: "goes", type: "text", value: to && !/^page:/.test(to) || S.pages.some(p => "page:" + p.n === to) ? shown(to) : "", placeholder: "Web address, email, phone or page 2", autocomplete: "off", spellcheck: false, autocapitalize: "off" }), w = el("span", { className: "warn", id: "goesNote" });
  const try_ = el("a", { target: "_blank", rel: "noopener", textContent: "Open", className: "wide" }), ready = t => { try_.hidden = !/^(https?|mailto|tel):/i.test(t); if (!try_.hidden) try_.href = t; }; ready(to);
  i.setAttribute("aria-label", "Where the link goes"); i.oninput = () => { const t = target(i.value); if (t) { set(t); ready(t); } w.textContent = ""; };
  i.onchange = () => { const t = target(i.value); w.textContent = t || (!i.value.trim() && !to) ? "" : i.value.trim() ? "That isn't an address this app can link to, so the link hasn't changed. Try a web address, an email, a phone number or “page 2”." : "The link hasn't changed. Use Remove link to take it off."; };
  i.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); i.blur(); } };
  return el("span", { className: "links" }, pickOne || el("span", { className: "on", textContent: name ? "Link on “" + name + "”" : "Link" }), i, try_, btn("Remove link", take, { icon: "unlink" }), w);
}
function lineLinks() {
  const { n } = line, L = live(); if (!L.length) return []; line.pick = clamp(line.pick || 0, 0, L.length - 1); const q = L[line.pick], text = entry()?.text ?? line.l.text, name = q => { const w = wordsAt(text, q).trim(); return w.length > 34 ? w.slice(0, 32) + "…" : w; };
  const s = L.length > 1 && el("select", { id: "which", onchange: () => { line.pick = +s.value; bar(); } }, ...L.map((q, i) => el("option", { value: i, textContent: name(q), selected: i === line.pick }))); if (s) s.setAttribute("aria-label", "Which link");
  const pickOne = s && el("label", { className: "one" }, "Link on", s);
  return [linkRow(name(q), goal(n, q), to => { begin(); retarget(n, q, to); const m = linkMirror(wordsAt(entry()?.text ?? line.l.text, q), to); if (m) { q.m = m; q.first = to; } else { delete q.m; delete q.first; } if (q.k === undefined) setLine({}); else { buttons(); marks(xOf(n)); } }, () => { begin(); if (q.k === undefined) { line.held = line.held.filter(o => o !== q); setLine({}); } else retarget(n, q, ""); line.pick = 0; settle(); begin(); marks(xOf(n)); bar(); }, pickOne)];
}
/* every address written out on a page that has no link yet */
function unlinked(n, only) { // {add: [{l, links}], objs, count, cut}: cut is how many seem to run on to the next line, which are left alone
  const T = texts.get(n), out = { add: [], objs: [], count: 0, cut: 0 }; if (!S || info.locked || !Array.isArray(T) || !Array.isArray(linked.get(n))) return out;
  const right = Math.max(0, ...T.map(l => l.bbox[2]));
  T.forEach(l => {
    if (!l.ok || (only !== undefined && l.i !== only)) return; const e = editsOf(n).find(e => e.i === l.i), text = e ? e.text : l.text, base = heldBy(n, l), has = (e && !e.links ? linkShift(base, l.text, e.text) : base), on = has.filter(q => q.e > q.s && goal(n, q)), links = [];
    for (const a of findAddresses(text)) {
      if (on.some(q => q.s < a.e && q.e > a.s)) continue; const h = l.bbox[3] - l.bbox[1], next = a.last && T.find(o => o !== l && o.bbox[1] > l.bbox[1] + h * .5 && o.bbox[1] < l.bbox[1] + h * 2.2 && Math.abs(o.bbox[0] - l.bbox[0]) < h * 12 && !/^\s/.test(o.text));
      if (next && (a.last === "cut" || (l.bbox[2] > right - h * 2.5 && /^(?![\d–./-]+(\s|$))[^\s]*[/_=&?%\d-][^\s]*(\s|$)/.test(next.text) && !findAddresses(next.text.split(/\s/)[0]).length))) { out.cut++; continue; }
      links.push({ s: a.s, e: a.e, to: a.to });
    }
    if (links.length) { out.add.push({ l, has, links }); out.count += links.length; }
  });
  if (only === undefined) for (const o of S.objs[n] || []) if (o.t === "text" && o.link === undefined) { const t = o.text.trim(), a = findAddresses(t); if (a.length === 1 && a[0].s === 0 && a[0].e === [...t].length) { out.objs.push({ o, to: a[0].to }); out.count++; } }
  return out;
}
const plural = (k, w) => `${k} ${w}${k === 1 ? "" : "es"}`;
function linkAll(n) {
  const u = unlinked(n); if (!u.count) return;
  change(() => {
    for (const { l, has, links } of u.add) { const E = S.edits[n] ||= [], k = E.findIndex(e => e.i === l.i), e = { text: plain(l), i: l.i, ...E[k], links: [...clean(has), ...links].sort((a, b) => a.s - b.s) }; if (k >= 0) E[k] = e; else E.push(e); }
    for (const { o, to } of u.objs) o.link = to;
  });
  redraw(n); bar(); toast(`Linked ${plural(u.count, "address")}. ` + (u.cut ? `${u.cut === 1 ? "One more runs" : u.cut + " more run"} on to the next line, so select the words and tap Add link there.` : "Undo takes " + (u.count === 1 ? "it" : "them") + " off again."), u.cut ? 9000 : 6000);
}
function addLink() { // on the selected words, else on every address in the line, else on the whole line
  const t = $("typed"), v = t.value, L = live(); let s = [...v.slice(0, t.selectionStart)].length, e = [...v.slice(0, t.selectionEnd)].length; const A = [...v];
  if (s === e) {
    const u = unlinked(line.n, line.i).add[0]; if (u) { begin(); line.held = [...(line.held || []), ...u.links.map(q => { const m = linkMirror(wordsAt(v, q), q.to); return { ...q, ...(m && { m, first: q.to }) }; })].sort((a, b) => a.s - b.s); line.pick = 0; setLine({}); bar(); return u.links.length > 1 && toast(`Linked ${plural(u.links.length, "address")}.`); }
    if (L.length) return toast("Select the words to link first."); s = 0; e = A.length; } while (s < e && !A[s].trim()) s++; while (e > s && !A[e - 1].trim()) e--; if (s >= e) return;
  const over = L.filter(q => q.s < e && q.e > s); begin(); for (const q of over) if (q.k !== undefined) retarget(line.n, q, ""); const words = A.slice(s, e).join(""), found = target(words), to = found && (!/^tel:/.test(found) || found.length > 13) ? found : "", m = to && linkMirror(words, to), q = { s, e, to, ...(m && { m, first: to }) };
  line.held = [...(line.held || []).filter(q => !over.includes(q)), q].sort((a, b) => a.s - b.s); line.pick = live().indexOf(q); setLine({}); bar(); if (!to) $("goes").focus();
}
function setLine(patch) { // new words, font, size or colour for the line being edited; undefined takes a setting off
  begin(); const { n, i, l } = line, E = S.edits[n] ||= [], k = E.findIndex(e => e.i === i), was = E[k]?.text ?? l.text, e = { i, text: plain(l), ...E[k], ...patch };
  if (line.held) {
    if ("text" in patch && patch.text !== was) {
      line.held = linkShift(line.held, was, patch.text);
      for (const q of line.held) if (q.m && q.e > q.s && (q.k === undefined || S.links[n]?.[q.k] !== "")) { const to = linkFollow(q.m, wordsAt(patch.text, q)) ?? q.first; if (to !== goal(n, q)) retarget(n, q, to); } // jane@old.com becomes jane@new.com in the text and in the link
    }
    if (line.held.length || e.links) e.links = clean(line.held);
  }
  for (const p of ["font", "size", "bold", "italic", "color"]) if (!e[p]) delete e[p];
  if (!e.font) { delete e.bold; delete e.italic; }
  const base = (linked.get(n)?.flatMap?.(q => q.at.filter(a => a.i === i).map(a => ({ k: q.k, s: a.s, e: a.e }))) || []).sort((a, b) => a.s - b.s), sameLinks = !e.links || JSON.stringify(e.links.map(q => [q.k ?? q.to, q.s, q.e])) === JSON.stringify(base.map(q => [q.k, q.s, q.e]));
  const nothing = (e.text === plain(l) || e.text === l.text) && !e.font && !e.size && !e.color && sameLinks;
  if (nothing) { if (k >= 0) E.splice(k, 1); } else if (k >= 0) E[k] = e; else E.push(e);
  line.bad = ""; clearTimeout(typeT); typeT = setTimeout(() => redraw(n), 180); buttons();
}
const typeLine = text => { setLine({ text }); relinkBar(); };
const relinkBar = () => { $("bar").querySelector(".links")?.remove(); const at = $("bar").querySelector(".opts"); if (at) at.before(...lineLinks()); };
const restyle = patch => { setLine(patch); bar(); };
const words = f => { const m = fontName(f.name); return m ? m.family + (m.style ? " " + m.style : "") + ", " + f.size + " pt" : null; };
function fontLine(l) { // what the PDF itself says about the line's font
  const near = FACES[l.near.id].label, seen = l.fonts.slice(0, 3).map(f => words(f));
  if (!seen.some(Boolean)) return `Font: this PDF gives no usable name for it. ${l.fonts[0].size} pt, closest here is ${near}.`;
  return "Font: " + [...new Set(seen.map(s => s || "one with no usable name"))].join(" and ") + ".";
}
const up = fn => { const o = findObj(); if (!o) return; begin(); fn(o); paintObjs(sel.n); };
const now = fn => { up(fn); settle(); bar(true); };

/* ---------- tools and the bar under them ---------- */
const TOOLS = [["edit", "Edit"], ["text", "Add text"], ["sign", "Sign"], ["hl", "Highlight"], ["draw", "Draw"], ["mark", "Tick"], ["erase", "Erase"], ["img", "Picture"]];
function tools() {
  $("tools").replaceChildren(...TOOLS.map(([k, name]) => { const b = el("button", { id: "t-" + k, onclick: () => k === "sign" ? sign() : k === "img" ? $("pic").click() : setTool(k) }, icon(k), name); b.setAttribute("aria-pressed", tool === k); b.disabled = !!info.locked && k !== "edit"; return b; }));
}
function mode() { for (const x of els.values()) x.el.className = "page t-" + tool; }
function setTool(t, keepSel) { if (!keepSel) drop(); tool = t; mode(); for (const [k] of TOOLS) $("t-" + k)?.setAttribute("aria-pressed", k === t); if (!keepSel) bar(); }
const btn = (label, fn, o = {}) => { const b = el("button", { type: "button", onclick: fn, title: label, className: o.icon ? "" : "wide" }, o.icon ? icon(o.icon) : label); b.setAttribute("aria-label", label); if ("on" in o) b.setAttribute("aria-pressed", o.on); b.disabled = !!o.off; return b; };
const dots = (set, on, fn) => el("span", { className: "dots" }, ...Object.entries(set).map(([k, c]) => { const b = el("button", { type: "button", title: k, onclick: () => fn(k, c) }, el("i", { style: "background:" + css(c) })); b.setAttribute("aria-label", k); b.setAttribute("aria-pressed", on(k, c)); return b; }));
const same = (a, b) => a.join() === b.join();
const opts = (...k) => el("span", { className: "opts" }, ...k);
const hint = t => el("span", { className: "hint", textContent: t });
const sizer = (v, fn) => [btn("Smaller", () => fn(-1), { icon: "minus" }), el("span", { className: "num", textContent: v }), btn("Bigger", () => fn(1), { icon: "plus" })];
const points = (v, fn) => { // font size: type it, or step it
  const set = x => { x = clamp(Math.round(x * 10) / 10, 4, 200); if (x && x !== v) fn(x); }, i = el("input", { id: "pt", type: "number", min: 4, max: 200, step: "any", value: v, inputMode: "decimal", onchange: () => set(+i.value || v), onkeydown: e => { if (e.key === "Enter") i.blur(); } }); i.setAttribute("aria-label", "Font size in points");
  return el("span", { className: "pts" }, btn("Smaller", () => set(Math.ceil(v) - 1), { icon: "minus" }), i, btn("Bigger", () => set(Math.floor(v) + 1), { icon: "plus" }));
};
const faces = (on, first, fn) => { const s = el("select", { id: "face", onchange: () => fn(s.value) }, ...(first ? [el("option", { value: "", textContent: first })] : []), ...Object.entries(FACES).filter(([, f]) => f.script === !!FACES[on]?.script).map(([k, f]) => el("option", { value: k, textContent: f.label, selected: k === on }))); s.setAttribute("aria-label", "Font"); return s; };
const area = (v, ph, fn) => { const t = el("textarea", { id: "typed", value: v, rows: Math.min(4, v.split("\n").length), placeholder: ph, oninput: () => { fn(t.value); t.rows = clamp(t.value.split("\n").length, 1, 4); } }); t.setAttribute("aria-label", ph); return t; };
const remove = () => { const n = sel.n, o = findObj(); begin(); S.objs[n] = S.objs[n].filter(q => q !== o); sel = null; closeText(); settle(); paintObjs(n); bar(); };
const copy = () => { const o = findObj(); addObj(sel.n, { ...structuredClone(o), x: (o.x ?? 0) + 14, y: (o.y ?? 0) + 14 }); };
const putBack = () => { const { n, l, i } = line; begin(); S.edits[n] = (S.edits[n] || []).filter(e => e.i !== i); if (S.links[n]) for (const q of linked.get(n) || []) if (q.at.some(a => a.i === i)) delete S.links[n][q.k]; line.bad = ""; drop(); redraw(n); };
function barNote() { const w = $("lineNote"); if (!w || !line) return; const x = notes.get(line.n)?.by?.[line.i]; w.textContent = line.bad || (!(S.edits[line.n] || []).some(e => e.i === line.i) ? "" : [x?.fallback && `The PDF's own font doesn't include every letter you typed, so ${FACES[line.l.near.id].label} fills in.`, x?.squeezed && "The line was narrowed to fit the page."].filter(Boolean).join(" ")); }
const linkAdd = o => o.link === undefined ? [btn("Add link", () => { const t = o.t === "text" ? target(o.text) : null; now(o => o.link = t || ""); bar(); if (!t) $("goes").focus(); })] : [];
const objLink = o => o.link === undefined ? [] : [linkRow("", o.link, to => up(o => o.link = to), () => { up(o => { delete o.link; }); settle(); bar(); })];
function bar(soft) { // soft: leave the box alone while someone is typing in it
  const B = $("bar"); if (!S || (soft && B.contains(document.activeElement) && /^(typed|goes)$/.test(document.activeElement.id))) return;
  const o = findObj(), kids = [];
  if (line) {
    const l = line.l, e = entry(), t = area(e ? e.text : plain(l), "Text on this line", typeLine), own = { font: e?.font || l.near.id, bold: e?.font ? !!e.bold : l.near.bold, italic: e?.font ? !!e.italic : l.near.italic };
    t.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); drop(); } };
    kids.push(t, btn("Done", drop), el("span", { className: "facts", textContent: fontLine(l) }), ...lineLinks(), opts(btn("Put back", putBack), btn("Delete this line", () => { typeLine(""); drop(); }, { icon: "bin" }), btn("Add link", addLink),
      faces(e?.font, "Keep its font", v => restyle(v ? { ...own, font: v } : { font: "" })), points(e?.size || l.size, v => restyle({ size: v === l.size ? 0 : v })),
      btn("Bold", () => restyle({ ...own, bold: !own.bold }), { on: own.bold }), btn("Italic", () => restyle({ ...own, italic: !own.italic }), { on: own.italic, off: !FACES[own.font].slant }), dots(INK, (k, c) => !!e?.color && same(c, e.color), (k, c) => restyle({ color: c }))), el("span", { className: "warn", id: "lineNote" }));
  } else if (o?.t === "text") {
    kids.push(area(o.text, "Type your text", v => up(o => o.text = v)), btn("Done", drop), opts(faces(o.font, "", v => { if (!FACES[v].script) cfg.font = v; now(o => o.font = v); }), points(Math.round(o.s * 10) / 10, v => now(o => { o.s = v; if (!FACES[o.font].script) cfg.size = v; })),
      dots(INK, (k, c) => same(c, o.color), (k, c) => { cfg.ink = k; now(o => o.color = c); }), btn("Bold", () => now(o => cfg.bold = o.bold = !o.bold), { on: !!o.bold, off: FACES[o.font].script }), btn("Italic", () => now(o => cfg.italic = o.italic = !o.italic), { on: !!o.italic, off: !FACES[o.font].slant }), btn("Duplicate", copy, { icon: "copy" }), btn("Delete", remove, { icon: "bin" }), ...linkAdd(o)), ...objLink(o));
  } else if (ref) {
    const { n, k } = ref, q = linked.get(n).find(q => q.k === k); kids.push(linkRow("", goal(n, q), to => { begin(); retarget(n, q, to); buttons(); }, () => { retarget(n, q, ""); drop(); }), btn("Done", drop));
  } else if (o) {
    if (o.t === "ink") kids.push(dots(INK, (k, c) => same(c, o.color), (k, c) => now(o => o.color = c)));
    if (o.t === "hl") kids.push(dots(MARKER, (k, c) => same(c, o.color), (k, c) => now(o => o.color = c)));
    if (o.t === "erase") kids.push(btn("White", () => now(o => o.color = [1, 1, 1]), { on: o.color[0] === 1 }), btn("Black", () => now(o => o.color = [0, 0, 0]), { on: o.color[0] === 0 }));
    if (o.t === "ink" || o.t === "img") kids.push(btn("Smaller", () => now(o => o.s *= .87), { icon: "minus" }), btn("Bigger", () => now(o => o.s /= .87), { icon: "plus" }));
    if (o.t !== "hl" && o.t !== "erase") kids.push(btn("Duplicate", copy, { icon: "copy" })); kids.push(btn("Delete", remove, { icon: "bin" }), ...(o.t === "img" ? linkAdd(o) : []), btn("Done", drop), ...(o.t === "img" ? objLink(o) : []));
  } else if (info.locked) kids.push(hint(info.canFill ? "Tap a field to fill it in. The rest of this PDF is locked by its author." : "This PDF is locked by its author. You can only read it."));
  else if (tool === "edit") {
    const n = pageOfCur()?.n, T = texts.get(n), F = forms.get(n), any = Array.isArray(T) && T.some(l => l.ok), fill = Array.isArray(F) && F.length;
    const u = n === undefined ? 0 : unlinked(n).count; if (u) { const b = btn("Link " + plural(u, "address"), () => linkAll(n)); b.classList.add("offer"); kids.push(b); }
    kids.push(hint(!Array.isArray(T) ? "" : any ? (fill ? "Tap a field to fill it in, or any text to change it." : "Tap any text to change it.") : fill ? "Tap a field to fill it in." : "There's no text to change on this page. If it's a scan, use Erase and Add text."));
  } else if (tool === "text") kids.push(hint("Tap where the text should go."));
  else if (tool === "hl") kids.push(dots(MARKER, k => k === cfg.marker, k => { cfg.marker = k; bar(); }), hint("Drag across the words. Scroll with two fingers."));
  else if (tool === "draw") kids.push(dots(INK, k => k === cfg.ink, k => { cfg.ink = k; bar(); }), ...sizer(cfg.pen, d => { cfg.pen = clamp(cfg.pen + d, 1, 20); bar(); }), hint("Draw on the page. Scroll with two fingers."));
  else if (tool === "mark") kids.push(...[["check", "Tick"], ["cross", "Cross"], ["dot", "Dot"]].map(([k, t]) => btn(t, () => { cfg.mark = k; bar(); }, { on: cfg.mark === k })), dots(INK, k => k === cfg.ink, k => { cfg.ink = k; bar(); }), hint("Tap a box on the page."));
  else if (tool === "erase") kids.push(...["White", "Black"].map(k => btn(k, () => { cfg.hide = k; bar(); }, { on: cfg.hide === k })), hint("Drag over what should go. The words underneath are removed from the saved copy, not only covered."));
  B.replaceChildren(...kids); barNote();
}

/* ---------- signature ---------- */
// A signature or initials, typed (set in a script face) or drawn. Each can be kept on this device for next time.
const KIND = { sig: { word: "signature", key: "pdf-editor-signature", size: 30, box: [150, 50] }, ini: { word: "initials", key: "pdf-editor-initials", size: 24, box: [60, 34] } };
const saved = k => { try { return JSON.parse(localStorage.getItem(KIND[k].key)); } catch { return null; } };
let kind = "sig", how = "type", pad = { sig: [], ini: [] }, typed = { sig: "", ini: "" }, script = "", padInk = "Blue";
const initials = name => name.split(/[\s-]+/).filter(Boolean).map(w => [...w][0].toUpperCase()).join("");
function drawPad(live) {
  const c = $("pad"), r = c.getBoundingClientRect(), k = devicePixelRatio || 1; if (!r.width) return; if (c.width !== Math.round(r.width * k)) { c.width = r.width * k; c.height = r.height * k; }
  const g = c.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, r.width, r.height); g.strokeStyle = "#c3c8d2"; g.lineWidth = 1; g.beginPath(); g.moveTo(20, r.height - 44); g.lineTo(r.width - 20, r.height - 44); g.stroke();
  g.strokeStyle = css(INK[padInk]); g.lineWidth = 3; g.lineCap = g.lineJoin = "round"; for (const s of live ? [...pad[kind], live] : pad[kind]) g.stroke(new Path2D(inkD(s)));
}
function signPanel() {
  const K = KIND[kind], on = (id, v) => $(id).setAttribute("aria-pressed", v), t = typed[kind], old = saved(kind);
  $("sigTitle").textContent = "Your " + K.word; on("kSig", kind === "sig"); on("kIni", kind === "ini"); on("mType", how === "type"); on("mDraw", how === "draw");
  $("typeBox").hidden = how !== "type"; $("drawBox").hidden = $("padClear").hidden = how !== "draw";
  $("sigText").value = t; $("sigText").placeholder = kind === "sig" ? "Type your name" : "Type your initials"; $("sigText").setAttribute("aria-label", $("sigText").placeholder);
  $("sigInk").replaceChildren(...dots(INK, k => k === padInk, k => { padInk = k; signPanel(); }).children); signFaces();
  $("padOld").hidden = $("padForget").hidden = !old; $("padOld").textContent = "Use my saved " + K.word; $("padForget").textContent = "Delete my saved " + K.word; drawPad();
}
function signFaces() {
  const ids = Object.keys(FACES).filter(k => FACES[k].script); script ||= ids[0];
  $("sigFaces").replaceChildren(...ids.map(k => { const b = el("button", { type: "button", textContent: typed[kind].trim() || (kind === "sig" ? "Your name" : "AB"), style: `font-family:${FACES[k].css};color:${css(INK[padInk])};${typed[kind].trim() ? "" : "opacity:.45"}`, onclick: () => { script = k; signFaces(); } }); b.setAttribute("aria-label", FACES[k].label + " style"); b.setAttribute("aria-pressed", k === script); return b; }));
}
function sign() { drop(); pad = { sig: [], ini: [] }; $("padKeep").checked = false; $("dSign").showModal(); signPanel(); if (how === "type" && !phone()) $("sigText").focus(); }
$("kSig").onclick = () => { kind = "sig"; signPanel(); }; $("kIni").onclick = () => { kind = "ini"; typed.ini ||= initials(typed.sig); signPanel(); };
$("mType").onclick = () => { how = "type"; signPanel(); }; $("mDraw").onclick = () => { how = "draw"; signPanel(); };
$("sigText").oninput = () => { typed[kind] = $("sigText").value; signFaces(); };
{ const c = $("pad"); let s = null; const at = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); s = at(e); e.preventDefault(); };
  c.onpointermove = e => { if (!s) return; for (const q of (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e])) { const p = at(q); if (Math.hypot(p[0] - s.at(-2), p[1] - s.at(-1)) > 1.5) s.push(...p); } drawPad(s); };
  c.onpointerup = c.onpointercancel = () => { if (s) pad[kind].push(s); s = null; drawPad(); }; }
$("padClear").onclick = () => { pad[kind] = []; drawPad(); };
function signed() { // what the panel holds now, as something that can be placed
  if (how === "draw") return pad[kind].length ? inkObj(pad[kind], INK[padInk], 3) : null;
  const text = typed[kind].trim(); return text ? { t: "text", text, font: script, s: KIND[kind].size, color: INK[padInk] } : null;
}
$("padGo").onclick = () => {
  const o = signed(); if (!o) { toast(how === "draw" ? "Draw it in the box first." : "Type it first."); return; }
  if ($("padKeep").checked) try { localStorage.setItem(KIND[kind].key, JSON.stringify(o)); } catch { toast("This browser wouldn't keep it."); } placeSig(o);
};
$("dSign").querySelector("form").onsubmit = e => { e.preventDefault(); $("padGo").click(); };
$("padOld").onclick = () => placeSig(saved(kind));
$("padForget").onclick = () => { try { localStorage.removeItem(KIND[kind].key); } catch { } signPanel(); };
function placeSig(o) {
  $("dSign").close(); const [bw, bh] = KIND[kind].box;
  if (o.t === "text") { const g = el("canvas").getContext("2d"); g.font = "100px " + FACES[o.font].css; place({ ...o, w0: g.measureText(o.text).width / 100, h0: 1.2 }); }
  else place({ ...o, s: Math.min(bw / Math.max(o.w0, 1), bh / Math.max(o.h0, 1)) });
  toast("Drag it into place. The red dot changes its size.");
}
function place(o) { // the middle of what is on screen, upright to the reader
  const p = pageOfCur(), x = els.get(p.id), r = V.getBoundingClientRect(), b = x.el.getBoundingClientRect(), a = (360 - p.rot) % 360;
  const [cx, cy] = where(x, { clientX: (Math.max(r.left, b.left) + Math.min(r.right, b.right)) / 2, clientY: (Math.max(r.top, b.top) + Math.min(r.bottom, b.bottom)) / 2 }), c = turnBack(o.w0 * o.s / 2, o.h0 * o.s / 2, -a);
  addObj(p.n, { ...o, a, x: cx - c[0], y: cy - c[1] });
}
async function addPicture(f) {
  if (!f) return; try { const im = await picture(f, 2000), id = uid(); assets.set(id, im.bytes); const d = rotated(pageOfCur()); place({ t: "img", src: id, w0: im.w, h0: im.h, s: Math.min(d.w * .45 / im.w, d.h * .35 / im.h) }); toast("Drag it into place. The red dot changes its size."); } catch (e) { toast(e.message); }
}

/* ---------- page list ---------- */
const thumbT = new Map(), thumbQ = [];
function thumbs() {
  if ($("app").classList.contains("noside")) return; const old = new Map([...$("thumbs").children].map(t => [t.dataset.id, t]));
  $("thumbs").replaceChildren(...S.pages.map((p, i) => {
    const t = old.get(p.id) || thumb(p), v = rotated(p), d = dims[p.n], k = 128 / Math.max(v.w, v.h * .8); t.children[0].style.cssText = `width:${v.w * k}px;height:${v.h * k}px`;
    t.children[0].firstChild.style.cssText = `width:${d.w * k}px;height:${d.h * k}px;transform:translate(-50%,-50%) rotate(${p.rot}deg)`; t.k = k; t.lastChild.textContent = i + 1; t.setAttribute("aria-current", p.id === cur); if (!old.has(p.id)) thumbT.set(t, p.n); return t;
  })); thumbRun();
}
function thumb(p) {
  const t = el("button", { className: "th", draggable: !phone(), onclick: () => { cur = null; setCur(p.id); show(p.id); if (phone()) side(false); } }, el("div", { className: "pic" }, el("div", { className: "sheet" }, el("canvas"), el("div", { className: "layer" }))), el("span")); t.dataset.id = p.id;
  t.ondragstart = e => { e.dataTransfer.setData("text/plain", "page:" + p.id); e.dataTransfer.effectAllowed = "move"; }; t.ondragover = e => { e.preventDefault(); t.classList.add("over"); }; t.ondragleave = () => t.classList.remove("over");
  t.ondrop = e => { t.classList.remove("over"); const m = /^page:(\w+)$/.exec(e.dataTransfer.getData("text/plain")); if (!m || m[1] === p.id) return; e.preventDefault(); e.stopPropagation(); const from = S.pages.findIndex(q => q.id === m[1]), to = S.pages.findIndex(q => q.id === p.id); if (from < 0) return; change(() => S.pages.splice(to, 0, ...S.pages.splice(from, 1))); layout(); };
  return t;
}
let thumbBusy = false, soonT;
function thumbSoon(n) { if (!S) return; for (const t of $("thumbs").children) if (S.pages.find(p => p.id === t.dataset.id)?.n === n) thumbT.set(t, n); clearTimeout(soonT); soonT = setTimeout(thumbRun, 400); }
async function thumbRun() {
  if (thumbBusy || $("app").classList.contains("noside")) return; thumbBusy = true;
  while (thumbT.size && S) {
    const box = $("thumbs").getBoundingClientRect(), all = [...thumbT], [t, n] = all.find(([t]) => { const r = t.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; }) || all[0]; thumbT.delete(t); if (!t.isConnected) continue;
    const L = t.querySelector(".layer"), d = dims[n]; L.style.cssText = `width:${d.w}px;height:${d.h}px;transform:scale(${t.k})`; L.replaceChildren(...[...(S.objs[n] || [])].sort((a, b) => (b.t === "erase") - (a.t === "erase")).map(objNode));
    try { put(t.querySelector("canvas"), await eng("render", { p: n, edits: editsOf(n), scale: t.k * Math.min(devicePixelRatio || 1, 2), blankFields: false })); } catch { }
  }
  thumbBusy = false;
}
function side(on) { $("app").classList.toggle("noside", !on); if (on) thumbs(); if (!phone() && S) { fit(); layout(); redrawAll(); } }
const acts = {
  up: () => move(-1), down: () => move(1),
  turn: () => { const p = pageOfCur(); change(() => p.rot = (p.rot + 90) % 360); layout(); redraw(p.n); },
  del: () => { if (S.pages.length < 2) return toast("A PDF needs at least one page."); const i = S.pages.findIndex(p => p.id === cur); change(() => S.pages.splice(i, 1)); cur = S.pages[Math.min(i, S.pages.length - 1)].id; layout(); toast("Page deleted. Undo brings it back."); },
  pdf: () => $("more").click(),
  blank: async () => { try { const v = dims[pageOfCur().n], at = S.pages.findIndex(p => p.id === cur) + 1; insert((await eng("addBlank", { w: v.w, h: v.h })).pages, at); } catch (e) { toast(e.message); } }
};
function move(d) { const i = S.pages.findIndex(p => p.id === cur), j = i + d; if (j < 0 || j >= S.pages.length) return; change(() => S.pages.splice(j, 0, ...S.pages.splice(i, 1))); layout(); $("thumbs").querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" }); }
$("side").addEventListener("click", e => { const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return; if (info.locked) return toast("Its author locked this PDF, so its pages can't be changed."); drop(); acts[a](); });

/* ---------- saving ---------- */
function range(s, max) { if (!s.trim()) return null; const out = []; for (const part of s.split(",")) { const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part); if (!m) return []; const a = +m[1], b = +(m[2] || a); if (!a || a > b || b > max) return []; for (let i = a; i <= b; i++) if (!out.includes(i)) out.push(i); } return out; }
async function letterPics(n, pics) { // letters the built-in fonts lack (Hebrew, for example) are saved as a sharp picture of the text
  for (const o of S.objs[n] || []) if (o.t === "text" && await eng("badLetters", o)) {
    const c = el("canvas"), g = c.getContext("2d"), k = clamp(o.s * 4.2, 32, Math.max(32, 7000 / Math.max(...o.text.split("\n").map(l => l.length)))), f = `${o.italic ? "italic " : ""}${o.bold ? 700 : 400} ${k}px ${FACES[o.font].css}`, L = o.text.split("\n"); g.font = f;
    const w = Math.ceil(Math.max(...L.map(l => g.measureText(l).width)) + 2), right = rtl(o.text); c.width = w; c.height = Math.ceil(L.length * k * 1.2); g.font = f; g.fillStyle = css(o.color); g.textBaseline = "alphabetic"; g.direction = right ? "rtl" : "ltr"; g.textAlign = right ? "right" : "left";
    L.forEach((l, i) => g.fillText(l, right ? w - 1 : 0, (i * 1.2 + FACES[o.font].base) * k)); const b = await new Promise(r => c.toBlob(r, "image/png")); pics["t:" + o.id] = { bytes: new Uint8Array(await b.arrayBuffer()), w: c.width / k, h: c.height / k };
  }
}
async function build(pages, opt) {
  const pics = Object.fromEntries(assets); for (const p of pages) await letterPics(p.n, pics);
  return (await eng("exportPdf", { state: { pages: pages.map(({ n, rot }) => ({ n, rot })), edits: Object.fromEntries(Object.keys(S.edits).map(n => [n, editsOf(n)])), objs: S.objs, fields: S.fields, links: S.links }, assets: pics, ...opt })).bytes;
}
async function openSave() {
  if (!S) return; drop(); document.activeElement?.blur?.(); settle(); const hasForm = info.form;
  $("sName").value = S.name; $("sPages").value = $("sPw").value = $("sNote").textContent = ""; $("sFlat").checked = false; $("sFlatL").hidden = !hasForm || info.locked; $("sPwL").hidden = $("sPagesL").hidden = !!info.locked; $("sGo").disabled = false; $("dSave").showModal();
}
async function doSave() {
  const note = m => $("sNote").textContent = m, pw = $("sPw").value, r = range($("sPages").value, S.pages.length);
  if (r && !r.length) return note(`Use page numbers from 1 to ${S.pages.length}, such as 1-3, 5.`);
  if (/[,=]/.test(pw) || /[^\x20-\x7e]/.test(pw)) return note("Use a password with plain letters, digits and symbols, without a comma or equals sign.");
  const name = ($("sName").value.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\.pdf$/i, "") || "Document") + ".pdf"; $("sGo").disabled = true; note("Making your PDF");
  try {
    const bytes = await build(r ? r.map(i => S.pages[i - 1]) : S.pages, { flatten: $("sFlat").checked, password: pw }), blob = new Blob([bytes], { type: "application/pdf" }), link = el("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    S.name = $("name").value = name; if (!r) savedAt = snap(); $("dSave").close(); toast(`${name} is in your downloads. Your original file hasn't changed.`);
  } catch (e) { note("The file could not be saved: " + (e.message || e)); } finally { $("sGo").disabled = false; }
}

/* ---------- wiring ---------- */
// Anything unexpected is shown in words, so it can be reported.
const oops = m => { console.warn("PDF editor: " + m); toast("Something went wrong: " + m, 12000); };
addEventListener("error", e => { if (e.message && !/ResizeObserver/.test(e.message)) oops(e.message); });
addEventListener("unhandledrejection", e => oops(e.reason?.message || String(e.reason)));
$("open").onclick = () => $("file").click();
$("file").onchange = e => { openFile(e.target.files[0]); e.target.value = ""; };
$("more").onchange = e => { addFiles([...e.target.files]); e.target.value = ""; };
$("pic").onchange = e => { addPicture(e.target.files[0]); e.target.value = ""; };
$("try").onclick = async () => { busy("Opening the sample"); try { await openBytes(await eng("sample"), "Sample invoice.pdf"); } catch (e) { toast(e.message); } finally { busy(""); } };
let install; addEventListener("beforeinstallprompt", e => { e.preventDefault(); install = e; $("install").hidden = false; }); $("install").onclick = async () => { $("install").hidden = true; await install?.prompt(); };
// The AGPL asks that people who use the app are offered its source. On GitHub Pages the address gives the repository away.
function sourceUrl() {
  const set = document.querySelector("meta[name=source-code]").content.trim(); if (/^https:\/\//.test(set)) return set;
  const m = /^([\w-]+)\.github\.io$/i.exec(location.hostname); if (!m) return "";
  return `https://github.com/${m[1]}/${location.pathname.split("/").filter(Boolean).find(p => !p.includes(".")) || location.hostname}`;
}
$("about").onclick = async () => {
  const u = sourceUrl(); $("srcText").replaceChildren("The app's own source: ", u ? el("a", { href: u, target: "_blank", rel: "noopener", textContent: u.replace("https://", "") }) : "the PDF editor for GitHub zip that came with this file.");
  $("dAbout").showModal(); if (!$("licText").textContent) try { $("licText").textContent = await files.licenses(); } catch { $("licText").textContent = "The license texts are in licenses.txt, beside the app."; }
};
$("cont").onclick = resume; $("forget").onclick = dropKept;
$("bUndo").onclick = () => { settle(); step(undo, redo); }; $("bRedo").onclick = () => step(redo, undo);
$("bIn").onclick = () => zoom(z * 1.25); $("bOut").onclick = () => zoom(z / 1.25); $("bFit").onclick = () => { fit(); layout(); redrawAll(); };
$("bPages").onclick = () => side($("app").classList.contains("noside"));
$("bSave").onclick = openSave; $("dSave").querySelector("form").onsubmit = e => { e.preventDefault(); if (!$("sGo").disabled) doSave(); };
for (const b of document.querySelectorAll("[data-no]")) b.onclick = () => b.closest("dialog").close("no");
$("name").onchange = () => { S.name = $("name").value.trim() || S.name; keep(); };
$("bClose").onclick = async () => { drop(); if (snap() !== savedAt && !await ask("Close without saving?", "Your changes to this file will be lost.", "Close file")) return; S = null; clearTimeout(typeT); clearTimeout(soonT); thumbT.clear(); paintQ.clear(); await dropKept(); els.forEach(x => x.el.remove()); els.clear(); $("thumbs").replaceChildren(); $("app").hidden = true; $("start").hidden = false; $("toast").hidden = true; };
addEventListener("dragover", e => { e.preventDefault(); if (!S) $("start").classList.add("drop"); }); addEventListener("dragleave", () => $("start").classList.remove("drop"));
addEventListener("drop", e => { e.preventDefault(); $("start").classList.remove("drop"); const f = [...e.dataTransfer.files]; if (!f.length) return; if (!S) openFile(f[0]); else if (!info.locked) addFiles(f); });
addEventListener("keydown", e => {
  if (!S || document.querySelector("dialog[open]")) return; const m = e.ctrlKey || e.metaKey, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName), k = e.key.toLowerCase();
  if (m && k === "s") { e.preventDefault(); openSave(); } else if (m && k === "z" && !typing) { e.preventDefault(); e.shiftKey ? step(redo, undo) : step(undo, redo); } else if (m && k === "y" && !typing) { e.preventDefault(); step(redo, undo); }
  else if (e.key === "Escape") sel || line ? drop() : setTool("edit"); else if ((e.key === "Delete" || e.key === "Backspace") && sel && !typing) { e.preventDefault(); remove(); }
});
let wideT, wasW = innerWidth; addEventListener("resize", () => { if (innerWidth === wasW) return; wasW = innerWidth; clearTimeout(wideT); wideT = setTimeout(() => { if (S) { fit(); layout(); redrawAll(); } }, 200); });
addEventListener("pagehide", () => { if (S) { clearTimeout(keepT); keepNow(); } });
(async () => {
  let w = null; try { w = await store("readonly", s => s.get("work")); } catch { }
  if (w && Date.now() - w.at > 14 * 864e5) { await dropKept(); w = null; }
  if (w) { $("cont").textContent = "Continue " + w.state.name; $("cont").title = $("cont").textContent; $("resume").hidden = false; }
  boot().then(() => { bootDone(); if (/^Getting/.test($("load").textContent)) $("load").textContent = "Ready"; files.offline(() => { if ($("load").textContent === "Ready") $("load").textContent = "Ready, and it works without internet too"; }).catch(e => console.warn("PDF editor: offline copy: " + e.message)); let again = null; try { again = sessionStorage.getItem("open"); } catch { } if (w && again && !S) resume(); }, e => { bootFail(e); $("load").textContent = "The editor could not load. Reload the page to try again. Details: " + (e?.message || e); });
})();
