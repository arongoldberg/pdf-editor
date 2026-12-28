import * as E from "../engine.js"; import fs from "fs"; import { fontName } from "../shared.js"; import { execFileSync } from "child_process";
import { fonts } from "./fonts.mjs"; E.setFonts(fonts());
{ const o = import.meta.dirname + "/out/engine.test" + (process.env.W || ""); fs.cpSync(import.meta.dirname + "/files", o, { recursive: true }); process.chdir(o); } const rd = f => new Uint8Array(fs.readFileSync(f)); let bad = 0;
const T = (n, f) => { try { const r = f(); console.log(r === false ? (bad++, "FAIL") : "ok  ", n, r === true || r === undefined || r === false ? "" : r); } catch (e) { bad++; console.log("ERR ", n, e.message, e.stack.split("\n").slice(1, 4).join("|")); } };
const py = (f, code) => execFileSync("python3", ["-c", `import pymupdf,sys\nd=pymupdf.open(${JSON.stringify(f)})\n${code}`], { encoding: "utf8" }).trim();
const st = (p, o = {}) => ({ pages: p.pages.map(x => ({ n: x.n, rot: 0 })), edits: {}, objs: {}, fields: {}, ...o });
const out = (name, s, o = {}) => { const r = E.exportPdf({ state: s, ...o }); fs.writeFileSync("out_" + name + ".pdf", r.bytes); return "out_" + name + ".pdf"; };
const line = (p, s) => { const l = E.text({ p }).find(l => l.text.includes(s)); if (!l) throw Error("no line " + s + " in " + E.text({ p }).map(l => l.text)); return l; };
const png = (f, i = 0) => py(f, `d[${i}].get_pixmap(dpi=80).save("${f.replace(".pdf", "")}_${i}.png")`);

for (const [file, ...subs] of [["ttf.pdf", ["Patient", "Jane Example", "Joan Q. Exampleton"], ["Tightly", "neighbour", "neighbor"], ["Red text", "amount 175", "sum 1750"], ["$175", "$175.00", "$1,175.00"]],
["lo.pdf", ["Claim number", "A-20417", "B-99017"], ["Amount billed", "412.50", "1,412.75"], ["Claim number", "June 5", "June 25 zZqQ"]], ["rot.pdf", ["Rotated", "100", "2001"]]])
  for (const [find, a, b] of subs) T(`${file}: ${a} -> ${b}`, () => {
    const p = E.openPdf({ bytes: rd(file) }), l = line(0, find), nt = l.text.replace(a, b), before = E.text({ p: 0 });
    const r = E.render({ p: 0, edits: [{ i: l.i, text: nt }], scale: 1 });
    const f = out(file.replace(".pdf", "") + "_" + b.replace(/\W/g, ""), st(p, { edits: { 0: [{ i: l.i, text: nt }] } })); png(f);
    const txt = py(f, "print(d[0].get_text())"), flat = txt.replace(/\s+/g, " ");
    const lost = before.filter(x => x.i !== l.i).filter(x => !flat.includes(x.text.trim().replace(/\s+/g, " ")));
    if (lost.length) throw Error("lost " + lost.map(x => x.text)); if (!flat.includes(b)) throw Error("missing: " + flat); if (flat.includes(a) && !b.includes(a)) throw Error("old still there");
    return JSON.stringify(r.notes);
  });
T("cropped page edit lands", () => { const p = E.openPdf({ bytes: rd("rot.pdf") }), l = line(1, "Cropped"); const f = out("crop", st(p, { edits: { 1: [{ i: l.i, text: "Cropped page text 999" }] } })); png(f, 1); return py(f, "print(d[1].get_text(), d[1].get_text('words')[0][:4])"); });
T("form fill + reopen", () => {
  const p = E.openPdf({ bytes: rd("form.pdf") }), fs_ = E.fields({ p: 0 }); console.log(fs_.map(f => [f.k, f.type, f.name, f.value, f.multi, f.options + "", f.exports + ""].join("|")).join("\n"));
  const k = n => fs_.filter(f => f.name === n).map(f => f.k);
  const s = st(p, { fields: { [k("fullname")[0]]: "Test Person", [k("notes")[0]]: "line one\nline two", [k("agree")[0]]: true, [k("plan")[1]]: true, [k("state")[0]]: "CT" } });
  const f = out("form", s); png(f); const g = out("formflat", s, { flatten: true }); png(g);
  return py(f, "print([(w.field_name,w.field_value) for w in d[0].widgets()])") + " flat widgets:" + py(g, "print(len(list(d[0].widgets())), 'Test Person' in d[0].get_text())");
});
T("erase removes text, field value, image pixels", () => {
  const p = E.openPdf({ bytes: rd("form.pdf") }), f = out("erase", st(p, { objs: { 0: [{ id: "a", t: "erase", x: 60, y: 325, w: 300, h: 40, color: [0, 0, 0] }, { id: "b", t: "erase", x: 60, y: 50, w: 200, h: 30, color: [1, 1, 1] }] } })); png(f);
  const raw = py(f, "import re\ns=b''.join((d.xref_stream(i) or b'')+d.xref_object(i).encode() for i in range(1,d.xref_length()))\nprint(b'6789' in s, b'Reimburse' in s)"); if (raw !== "False False") throw Error(raw); return true;
});
T("erase inside a scan", () => { const p = E.openPdf({ bytes: rd("scan.pdf") }); console.log("   scan text ok flags", E.text({ p: 0 }).map(l => l.ok)); const f = out("scan", st(p, { objs: { 0: [{ id: "a", t: "erase", x: 60, y: 80, w: 250, h: 18, color: [1, 1, 1] }] } })); png(f); return py(f, "print(repr(d[0].get_text()), d.extract_image(d[0].get_images()[0][0])['width'])\npymupdf.Pixmap(d,d[0].get_images()[0][0]).save('scan_inner.png')"); });
T("password", () => { try { E.openPdf({ bytes: rd("userpw.pdf") }); return false; } catch (e) { if (e.code !== "password") throw e; } try { E.openPdf({ bytes: rd("userpw.pdf"), pw: "x" }); return false; } catch (e) { if (e.code !== "password") throw e; } const p = E.openPdf({ bytes: rd("userpw.pdf"), pw: "open" }); return JSON.stringify(p); });
T("locked form keeps lock", () => { const p = E.openPdf({ bytes: rd("locked.pdf") }); const f = out("locked", st(p, { fields: { "0/0": "Zed" } })); let r = ""; try { E.addBlank({ w: 9, h: 9 }); r = "NOT REFUSED"; } catch (e) { r = e.code; } const q = E.openPdf({ bytes: rd("locked.pdf"), pw: "own" }); return JSON.stringify([p.locked, p.canFill, r, q.locked]) + py(f, "print(d.metadata['encryption'], bool(d.permissions&pymupdf.PDF_PERM_MODIFY),[w.field_value for w in d[0].widgets()][0])"); });
T("objects, pages, merge, password", () => {
  E.openPdf({ bytes: E.sample() }); const add = E.addPdf({ bytes: rd("form.pdf") }), bl = E.addBlank({ w: 612, h: 792 }), im = E.addImagePage({ bytes: rd("scan_inner.png") });
  console.log("  ", JSON.stringify([add, bl, im]));
  const sig = { id: "s", t: "ink", x: 60, y: 450, a: 0, s: 1, sw: 2, w0: 120, h0: 30, color: [.05, .1, .5], strokes: [[0, 20, 10, 0, 20, 30, 40, 5, 60, 25, 120, 10]] };
  const objs = { 0: [{ id: "t", t: "text", x: 320, y: 470, a: 0, s: 14, font: "tinos", bold: true, italic: false, color: [.7, 0, 0], text: "March 5, 2026\nsecond “line” – é" }, sig, { id: "h", t: "hl", color: [1, .9, .2], quads: [[56, 80, 200, 80, 56, 100, 200, 100]] }, { id: "i", t: "img", src: "p", x: 450, y: 550, a: 0, s: .1, w0: 935, h0: 1210 }], 1: [{ id: "t2", t: "text", x: 500, y: 300, a: 90, s: 20, font: "arimo", color: [0, 0, 0], text: "Turned" }] };
  const s = { pages: [{ n: 4, rot: 0 }, { n: 1, rot: 270 }, { n: 0, rot: 0 }, { n: 2, rot: 0 }], edits: {}, objs, fields: {} };
  const f = out("mix", s, { assets: { p: rd("scan_inner.png") } }); for (let i = 0; i < 4; i++) png(f, i);
  const g = out("pw", s, { assets: { p: rd("scan_inner.png") }, password: "hunter2" });
  return py(f, "print(len(d),[p.rotation for p in d], d[2].get_text()[-60:].encode(), [a.type for a in d[2].annots()])") + py(g, "print(d.needs_pass, d.authenticate('hunter2'), len(d))") + " " + fs.statSync(f).size;
});
T("re-edit saved file", () => { const p = E.openPdf({ bytes: rd("out_ttf_JoanQExampleton.pdf") }), l = line(0, "Joan"); const f = out("again", st(p, { edits: { 0: [{ i: l.i, text: l.text.replace("Joan", "Jack") }] } })); png(f); return py(f, "print(d[0].get_text()[:80])"); });
T("new font, size, colour on existing lines", () => {
  const p = E.openPdf({ bytes: rd("ttf.pdf") }), a = line(0, "Patient"), b = line(0, "$175"), c = line(0, "Red text"), t = line(0, "Tightly");
  const f = out("styled", st(p, { edits: { 0: [{ i: a.i, text: a.text.trim(), font: "gelasio", bold: true, size: 16 }, { i: b.i, text: "$1,175.00", size: 20 }, { i: c.i, text: "Red text now blue, amount 175", color: [0, 0, 1] }, { i: t.i, text: t.text.trim(), font: "caveat", size: 14 }] } })); png(f);
  E.openPdf({ bytes: rd(f) }); const L = E.text({ p: 0 }); return "\n" + L.map(l => "      " + JSON.stringify(l.text) + " " + l.fonts.map(f => f.name + " " + f.size)).join("\n");
});
T("font names read from the PDF", () => { let r = []; for (const f of ["names2.pdf", "lo.pdf"]) { E.openPdf({ bytes: rd(f) }); r.push(...E.text({ p: 0 }).slice(0, 3).map(l => l.fonts.map(f => { const n = fontName(f.name); return n ? n.family + " " + n.style : "(code: " + f.name + ")"; }).join(" + ") + " " + l.size + " near " + l.near.id)); } return r.join("; "); });
T("bad file", () => { try { E.openPdf({ bytes: new TextEncoder().encode("hello") }); return false; } catch (e) { return e.message; } });
console.log(bad ? bad + " FAILED" : "ALL PASS");
