// Drives the real page code and the real engine in a simulated DOM (no layout engine, so sizes are computed here).
import { JSDOM } from "jsdom"; import * as C from "@napi-rs/canvas"; import "fake-indexeddb/auto"; import fs from "fs"; import { execFileSync } from "child_process";
const site = new URL("../", import.meta.url), W = +process.env.W || 1200, phone = W <= 760;
const dom = new JSDOM(fs.readFileSync(new URL("index.html", site), "utf8").replace(/<script[^]*?<\/script>/g, "").replace(/<link [^>]*>/g, ""), { url: "https://x.test/", pretendToBeVisual: true }), w = dom.window;
const saves = []; C.GlobalFonts.loadSystemFonts?.(); C.GlobalFonts.registerFromPath("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "Arimo");
const blobs = new Map(); URL.createObjectURL = b => { const u = "blob:t/" + blobs.size; blobs.set(u, b); return u; }; URL.revokeObjectURL = () => { };
w.HTMLAnchorElement.prototype.click = function () { blobs.get(this.getAttribute("href")).arrayBuffer().then(b => saves.push({ name: this.download, bytes: new Uint8Array(b) })); };
globalThis.FontFace = class { constructor(name) { faces.push(name); } async load() { } }; const faces = []; Object.defineProperty(w.document, "fonts", { value: { add() { } } });
for (const k of ["document", "HTMLElement", "Node", "Event", "MouseEvent", "KeyboardEvent", "File", "location", "sessionStorage", "localStorage", "addEventListener", "innerWidth"]) Object.defineProperty(globalThis, k, { value: typeof w[k] === "function" && k === "addEventListener" ? w[k].bind(w) : w[k], configurable: true, writable: true });
globalThis.window = w; globalThis.devicePixelRatio = 1; globalThis.matchMedia = () => ({ matches: phone }); globalThis.scrollTo = () => { };
globalThis.ImageData = C.ImageData; globalThis.Path2D = C.Path2D; globalThis.createImageBitmap = async f => C.loadImage(Buffer.from(await f.arrayBuffer()));
globalThis.fetch = async u => new Response(fs.readFileSync(new URL(u, site)));
const obs = []; globalThis.IntersectionObserver = class { constructor(f) { this.f = f; } observe(t) { queueMicrotask(() => this.f([{ target: t, isIntersecting: true }])); } unobserve() { } };
const EP = w.Element.prototype; EP.setPointerCapture = EP.scrollIntoView = EP.scrollTo = function () { }; EP.getClientRects ||= () => [];
w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); }; w.HTMLDialogElement.prototype.close = function (v) { if (v !== undefined) this.returnValue = v; this.removeAttribute("open"); this.onclose?.(); };
const real = new WeakMap(), cv = c => { let r = real.get(c); if (!r) { r = C.createCanvas(c.width, c.height); real.set(c, r); } if (r.width !== c.width || r.height !== c.height) { r.width = c.width; r.height = c.height; } return r; };
w.HTMLCanvasElement.prototype.getContext = function () { return cv(this).getContext("2d"); };
w.HTMLCanvasElement.prototype.toBlob = function (f, t) { cv(this).encode(t === "image/jpeg" ? "jpeg" : "png").then(b => f(new Blob([b], { type: t }))); };
for (const k of ['width', 'height']) { const d = Object.getOwnPropertyDescriptor(w.HTMLCanvasElement.prototype, k); Object.defineProperty(w.HTMLCanvasElement.prototype, k, { get: d.get, set(v) { d.set.call(this, v); if (real.has(this)) real.get(this)[k] = this[k]; }, configurable: true }); }
const px = v => parseFloat(v) || 0;
Object.defineProperty(w.HTMLElement.prototype, "clientWidth", { get() { return W; } }); Object.defineProperty(w.HTMLElement.prototype, "offsetWidth", { get() { return px(this.style.width) || 60; } }); Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get() { return px(this.style.height) || 16; } });
EP.getBoundingClientRect = function () {
  if (this.id === "view" || this.id === "thumbs") return new w.DOMRect(0, 0, W, 800); if (this.id === "pad") return new w.DOMRect(0, 0, 400, 180);
  if (this.classList.contains("page")) { let y = 0; for (let s = this.previousElementSibling; s; s = s.previousElementSibling) y += px(s.style.height) + 18; return new w.DOMRect(0, y, px(this.style.width), px(this.style.height)); } return new w.DOMRect(0, 0, 10, 10);
};
w.DOMRect ||= class { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }); } };
const errs = []; process.on("unhandledRejection", e => errs.push(e)); w.addEventListener("error", e => errs.push(e.error || e.message));
const warn = console.warn; console.warn = (...a) => { if (!/worker unavailable/.test(a[0])) { errs.push(a.join(" ")); warn(...a); } };
const $ = i => w.document.getElementById(i), sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what, ms = 20000) => { const t = Date.now(); for (;;) { const v = f(); if (v) return v; if (Date.now() - t > ms) throw Error("timeout: " + what + " | load=" + $("load").textContent + " toast=" + $("toast").textContent); await sleep(20); } };
let bad = 0, ran = 0; const T = async (n, f) => { ran++; try { const r = await f(); if (errs.length) throw errs.splice(0)[0]; console.log("ok   ", n, r ?? ""); } catch (e) { bad++; errs.length = 0; console.log("FAIL ", n, e.stack?.split("\n").slice(0, 3).join(" | ") || e); } };
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(JSON.stringify(a) + " != " + JSON.stringify(b)); };
const pages = () => [...w.document.querySelectorAll("#stack .page")], page = i => pages()[i], scale = i => px(page(i).querySelector(".layer").style.transform.slice(6));
const ptr = (t, type, x, y, on) => { const e = new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }); Object.defineProperty(e, "pointerId", { value: 1 }); (on || t).dispatchEvent(e); };
const at = (i, x, y) => { const r = page(i).getBoundingClientRect(), z = scale(i); return [r.left + x * z, r.top + y * z]; };
const swipe = (i, pts, on) => { ptr(page(i), "pointerdown", ...at(i, ...pts[0]), on); for (const p of pts.slice(1)) ptr(page(i), "pointermove", ...at(i, ...p)); ptr(page(i), "pointerup", ...at(i, ...pts.at(-1))); };
const tap = (i, x, y) => ptr(page(i), "click", ...at(i, x, y));
const tool = k => $("t-" + k).click(), type = v => { const t = $("typed"); t.value = v; t.dispatchEvent(new w.Event("input", { bubbles: true })); }, barBtn = l => [...$("bar").querySelectorAll("button")].find(b => b.getAttribute("aria-label") === l).click();
const give = (id, ...paths) => { const files = paths.map(p => new w.File([fs.readFileSync(p)], p.split("/").pop(), { type: p.endsWith(".png") ? "image/png" : "application/pdf" })); for (const [k, f] of files.entries()) f.arrayBuffer = async () => { const b = fs.readFileSync(paths[k]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }; $(id).onchange({ target: { files, value: "" } }); };
const lines = i => [...(page(i)?.querySelectorAll(".ln") || [])], find = (i, s) => lines(i).find(l => l.getAttribute("aria-label").includes(s));
const save = async (o = {}) => { const n = saves.length; $("bSave").click(); if (o.pages) $("sPages").value = o.pages; if (o.pw) $("sPw").value = o.pw; if (o.flat) $("sFlat").checked = true; $("sGo").click(); await until(() => saves.length > n || (/could not|Use /.test($("sNote").textContent)), "save"); if (saves.length === n) throw Error($("sNote").textContent); const f = `ui_${saves.length}.pdf`; fs.writeFileSync(f, saves.at(-1).bytes); return f; };
const py = (f, c) => execFileSync("python3", ["-W", "ignore", "-c", `import pymupdf\nd=pymupdf.open(${JSON.stringify(f)})\n${c}`], { encoding: "utf8" }).trim();
const words = (f, p = 0) => py(f, `print(d[${p}].get_text())`);
{ const o = import.meta.dirname + "/out/ui" + W; fs.cpSync(import.meta.dirname + "/files", o, { recursive: true }); process.chdir(o); }
await import("../app.js");

await T("engine loads", () => until(() => $("load").textContent === "Ready", "ready"));
await T("sample opens with its text ready to tap", async () => { $("try").click(); await until(() => pages().length === 2 && lines(0).length > 10, "lines"); return lines(0).length + " lines"; });
await T("change a line, then put it back, then change it again", async () => {
  find(0, "Jordan").click(); type("Riley Example, 9 Test Road"); barBtn("Done"); if (!find(0, "Riley")) throw Error("no change"); find(0, "Riley").click(); barBtn("Put back"); if (!find(0, "Jordan")) throw Error("not back"); find(0, "Jordan").click(); type("Riley Example, 9 Test Road"); barBtn("Done");
  find(0, "$240.00").click(); type("$1,240.00"); barBtn("Done"); find(0, "Travel").click(); barBtn("Delete this line");
});
await T("shows the font of a line, changes its font, size, colour", async () => {
  find(0, "Window").click(); const f = $("bar").querySelector(".facts").textContent; if (!/Helvetica, 12 pt/.test(f)) throw Error(f); const s = $("face"); s.value = "gelasio"; s.onchange(); eq($("face").value, "gelasio"); $("pt").value = "15"; $("pt").onchange(); eq($("pt").value, "15"); barBtn("Bold"); barBtn("Red"); barBtn("Done"); return f + " " + $("face");
});
await T("undo and redo", () => { for (let i = 0; i < 2; i++) $("bUndo").click(); if (!find(0, "Travel")) throw Error("undo"); for (let i = 0; i < 2; i++) $("bRedo").click(); if (find(0, "Travel")) throw Error("redo"); });
await T("add text, restyle, drag, resize", async () => {
  tool("text"); tap(0, 330, 485); type("March 9, 2026\nThank you"); barBtn("Bigger"); barBtn("Bold"); barBtn("Blue"); barBtn("Done"); const o = page(0).querySelector(".ob.tx"); if (!o || !/16|15px/.test(o.style.font + o.style.cssText)) throw Error("style " + o?.style.cssText);
  const x0 = px(o.style.left); swipe(0, [[340, 490], [350, 480], [360, 470]], o); const o2 = page(0).querySelector(".ob.tx"); if (Math.abs(px(o2.style.left) - x0 - 20) > .5) throw Error("drag " + x0 + " " + o2.style.left); const s0 = o2.style.cssText; swipe(0, [[400, 500], [430, 520]], o2.querySelector(".hx")); if (page(0).querySelector(".ob.tx").style.cssText === s0) throw Error("no resize"); const grown = parseFloat(/([\d.]+)px\//.exec(page(0).querySelector(".ob.tx").style.cssText)?.[1] || page(0).querySelector(".ob.tx").style.fontSize); if (!(grown > 16 && grown < 60)) throw Error("size " + grown); ptr(page(0), "click", ...at(0, 5, 5)); if (!page(0).querySelector(".ob.sel")) throw Error("deselected by its own click"); });
await sleep(400); await T("empty text box is not kept", () => { const n = page(0).querySelectorAll(".ob").length; tool("text"); tap(0, 100, 700); barBtn("Done"); eq(page(0).querySelectorAll(".ob").length, n); });
await T("draw, highlight across lines, tick, erase", () => {
  tool("draw"); swipe(0, [[300, 600], [320, 620], [350, 590], [380, 610]]); tool("hl"); swipe(0, [[60, 368], [200, 372], [150, 384]]); eq(page(0).querySelectorAll(".ob.hl>div").length, 2); tool("mark"); tap(0, 60, 650); tool("erase"); swipe(0, [[50, 172], [250, 190]]); return page(0).querySelectorAll(".ob").length + " things";
});
await T("typed signature and initials in script", () => {
  tool("sign"); $("sigText").value = "Riley Q. Example"; $("sigText").oninput(); eq($("sigFaces").children.length, 5); $("sigFaces").children[1].click(); $("padGo").click(); let t = page(0).querySelector(".ob.sel"); if (t.textContent !== "Riley Q. Example" || !/Allura/.test(t.style.cssText)) throw Error(t.style.cssText);
  if ([...$("face").options].length !== 5) throw Error("faces"); barBtn("Done"); tool("sign"); $("kIni").click(); eq($("sigText").value, "RQE"); $("padGo").click(); if (page(0).querySelector(".ob.sel").textContent !== "RQE") throw Error("initials"); barBtn("Done");
  tool("text"); tap(0, 400, 700); eq($("face").options.length, 8); barBtn("Done");
});
await T("drawn signature, kept on the device", () => { tool("sign"); $("kSig").click(); $("mDraw").click(); const c = $("pad"), e = (t, x, y) => { const v = new w.MouseEvent(t, { clientX: x, clientY: y }); v.pointerId = 1; c["on" + t](v); }; e("pointerdown", 40, 90); e("pointermove", 90, 40); e("pointermove", 150, 110); e("pointerup"); $("padKeep").checked = true; $("padGo").click(); if (!page(0).querySelector(".ob.sel svg")) throw Error("not placed"); if (!w.localStorage.getItem("pdf-editor-signature")) throw Error("not kept"); tool("sign"); eq($("padOld").hidden, false); $("kIni").click(); eq($("padOld").hidden, true); $("kSig").click(); $("padOld").click(); if (page(0).querySelectorAll(".ob svg").length < 2) throw Error("saved not placed"); });
await T("picture", async () => { give("pic", "scan_inner.png"); await until(() => page(0).querySelector(".ob img"), "img"); });
let f1; await T("save, and everything is in the file", async () => { f1 = await save(); const t = words(f1); for (const s of ["Riley Example, 9 Test Road", "$1,240.00", "March 9, 2026", "Thank you", "Riley Q. Example", "RQE"]) if (!t.includes(s)) throw Error("missing " + s + " in " + t.replace(/\n/g," / ")); for (const s of ["Jordan", "Travel", "Date:"]) if (t.includes(s)) throw Error("still has " + s); py(f1, "d[0].get_pixmap(dpi=110).save('ui_1.png')"); const fonts = py(f1, "print(sorted((s['font'],round(s['size'],1)) for b in d[0].get_text('dict')['blocks'] for l in b.get('lines',[]) for s in l['spans'] if 'Window' in s['text'] or 'March 9' in s['text']))"); if (!/Gelasio-Bold.*15/.test(fonts)) throw Error(fonts); return saves.at(-1).name + " " + saves.at(-1).bytes.length + " " + fonts; });
await T("pages: rotate, move, blank, merge, delete", async () => {
  if (phone) $("bPages").click(); const act = a => w.document.querySelector(`#side [data-a=${a}]`).click(), th = i => w.document.querySelectorAll(".th")[i]; await until(() => th(1), "thumbs");
  th(1).click(); if (phone) $("bPages").click(); act("turn"); act("up"); act("blank"); await until(() => pages().length === 3, "blank"); give("more", "form.pdf", "scan_inner.png"); await until(() => pages().length === 5, "merge"); act("del"); eq(pages().length, 4); $("bUndo").click(); eq(pages().length, 5); if (phone) $("bPages").click();
  const f = await save(); return py(f, "print(len(d),[p.rotation for p in d],[p.get_text()[:12] for p in d])");
});
await T("things added to a turned page stay upright", async () => { eq(page(0).querySelector(".sheet").style.transform.includes("90deg"), true); tool("text"); const v = page(0).getBoundingClientRect(), z = scale(0); ptr(page(0), "click", v.left + 300 * z, v.top + 200 * z); type("Upright"); barBtn("Done"); const f = await save(); py(f, "d[0].get_pixmap(dpi=60).save('ui_turn.png')"); return py(f, "p=d[0]; r=p.search_for('Upright')[0]*p.rotation_matrix; print([round(v) for v in r], [l['dir'] for b in p.get_text('dict')['blocks'] for l in b['lines'] if 'Upright' in l['spans'][0]['text']], p.rotation)"); });
await T("some pages, with a password", async () => { const f = await save({ pages: "2, 4-5", pw: "open me" }); return py(f, "print(d.needs_pass, d.authenticate('open me'), len(d))"); });
await T("bad page range is explained", async () => { try { await save({ pages: "9-12" }); } catch (e) { $("dSave").close(); return e.message; } throw Error("accepted"); });
await T("work is kept on the device", async () => { await sleep(900); const q = await new Promise(r => { const o = indexedDB.open("pdf-editor", 1); o.onsuccess = () => { const g = o.result.transaction("draft").objectStore("draft").getAll(); g.onsuccess = () => r(g.result.length); }; }); eq(q, 2); });
await T("close removes the kept copy", async () => { $("bClose").click(); await sleep(50); if ($("dAsk").hasAttribute("open")) $("dAsk").close("yes"); await until(() => !$("start").hidden, "start"); const q = await new Promise(r => { const o = indexedDB.open("pdf-editor", 1); o.onsuccess = () => { const g = o.result.transaction("draft").objectStore("draft").getAll(); g.onsuccess = () => r(g.result.length); }; }); eq(q, 0); });
await T("reopen the saved file and change it again", async () => { give("file", f1); await until(() => pages().length === 2 && find(0, "Riley"), "reopen"); find(0, "Riley").click(); type("Sam Example, 9 Test Road"); barBtn("Done"); const f = await save(); const t = words(f); if (!t.includes("Sam Example, 9 Test Road") || t.includes("Riley Example")) throw Error(t); });
const close = async () => { $("bClose").click(); await sleep(30); if ($("dAsk").hasAttribute("open")) $("dAsk").close("yes"); await until(() => !$("start").hidden, "closed"); };
await T("fill a form in the page", async () => {
  await close(); give("file", "form.pdf"); const fd = n => page(0)?.querySelector(`.fd[aria-label="${n}"]`); await until(() => fd("fullname"), "fields"); const put = (e, v) => { e.focus(); e.value = v; e.oninput?.(); e.onchange?.(); e.blur(); };
  put(fd("fullname"), "Test Person"); put(fd("state"), "CT"); const c = fd("agree"); c.checked = true; c.onchange(); const r = page(0).querySelectorAll("[type=radio]")[1]; r.checked = true; r.onchange(); const f = await save(); const flat = await save({ flat: true });
  return py(f, "print([(x.field_name,x.field_value) for x in d[0].widgets()])") + " flat: " + py(flat, "print(len(list(d[0].widgets())),'Test Person' in d[0].get_text())");
});
await T("password-protected file asks, refuses a wrong one, opens", async () => { await close(); give("file", "userpw.pdf"); await until(() => $("dPw").hasAttribute("open"), "ask"); $("pw").value = "nope"; $("dPw").close("yes"); await until(() => $("pwNote").textContent, "note"); $("pw").value = "open"; $("dPw").close("yes"); await until(() => pages().length === 1 && find(0, "Patient"), "open"); await sleep(800); const q = await new Promise(r => { const o = indexedDB.open("pdf-editor", 1); o.onsuccess = () => { const g = o.result.transaction("draft").objectStore("draft").getAll(); g.onsuccess = () => r(g.result.length); }; }); eq(q, 0); });
await T("locked file: only fields work", async () => { await close(); give("file", "locked.pdf"); await until(() => page(0)?.querySelector(".fd"), "fields"); eq(lines(0).length, 0); eq($("t-erase").disabled, true); return $("bar").textContent; });
await T("scan says its text can't be changed", async () => { await close(); give("file", "scan.pdf"); await until(() => /scan/.test($("bar").textContent), "hint"); return $("bar").textContent; });
await T("Hebrew text", async () => { tool("text"); tap(0, 200, 300); type("שלום עולם"); barBtn("Done"); const f = await save(); py(f, "d[0].get_pixmap(dpi=80,clip=(150,260,400,340)).save('ui_he.png')"); return py(f, "print(len(d[0].get_images()))"); });
await T("letters the line's font lacks", async () => { await close(); give("file", "ttf.pdf"); await until(() => find(0, "Patient"), "open"); find(0, "Patient").click(); type("Patient: 木"); await until(() => /can't write/.test($("bar").textContent), "warning"); const m = $("bar").querySelector(".warn").textContent; barBtn("Done"); if (!find(0, "Jane")) throw Error("not restored"); await save(); return m; });
await T("not a PDF", async () => { await close(); fs.writeFileSync("note.txt", "hello"); give("file", "note.txt"); await until(() => /isn't a PDF/.test($("toast").textContent), "msg"); });
await T("source and licenses", async () => {
  $("about").click(); await until(() => $("licText").textContent.length > 1e5, "license texts"); const t = $("licText").textContent, l = $("srcText").querySelector("a");
  for (const n of ["GNU AFFERO", "SIL OPEN FONT LICENSE", "Apache License", "Independent JPEG Group", "FreeType", "HarfBuzz"]) if (!t.includes(n)) throw Error("missing " + n);
  const at = u => { w.document.querySelector("meta[name=source-code]").content = u; $("about").click(); return $("srcText").querySelector("a")?.href; };
  eq(l, null); eq(at("https://example.com/me/pdf"), "https://example.com/me/pdf"); return $("srcText").textContent;
});
console.log(`${ran - bad}/${ran} pass at width ${W}`); process.exit(bad ? 1 : 0);
