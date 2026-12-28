import * as E from "../engine.js"; import fs from "fs"; import { execFileSync } from "child_process";
import { fonts } from "./fonts.mjs"; E.setFonts(fonts());
{ const o = import.meta.dirname + "/out/fuzz" + (process.env.W || ""); fs.cpSync(import.meta.dirname + "/files", o, { recursive: true }); process.chdir(o); } const rd = f => new Uint8Array(fs.readFileSync(f)); let n = 0, bad = 0, fb = 0;
const STY = [{}, { font: "carlito", bold: true }, { size: 9 }, { size: 17, color: [1, 0, 0] }, { font: "cousine", size: 8 }]; let turn = 0;
for (const f of ["lo2.pdf", "lo.pdf", "ttf.pdf", "form.pdf", "rot.pdf"]) {
  const p = E.openPdf({ bytes: rd(f) }), L = E.text({ p: 0 }), norm = s => s.replace(/\s+/g, " ").trim();
  for (const l of L.filter(l => l.ok)) for (const mk of [t => t.replace(/[a-z0-9](?=\W*$)/i, "77"), t => "New " + t, t => t.slice(0, t.length >> 1), t => t.replace(/ /, " extra ")]) {
    const sty = STY[turn++ % STY.length], text = mk(l.text).trim(); if (norm(text) === norm(l.text)) continue; n++;
    const bytes = E.exportPdf({ state: { pages: p.pages.map(x => ({ n: x.n, rot: 0 })), edits: { 0: [{ i: l.i, text, ...sty }] }, objs: {}, fields: {} } }).bytes;
    const r = E.render({ p: 0, edits: [{ i: l.i, text, ...sty }], scale: .3 }); if (r.notes.fallback) fb++;
    E.openPdf({ bytes }); const got = E.text({ p: 0 }).map(x => norm(x.text)), all = got.join(" ").replace(/\s/g, ""), miss = L.filter(x => x !== l && !all.includes(norm(x.text).replace(/\s/g, "")));
    if (miss.length || !all.includes(norm(text).replace(/\s/g, ""))) { bad++; if (bad < 6) console.log(f, JSON.stringify(l.text), "->", JSON.stringify(text), "missing", miss.map(x => x.text), "got", got.filter(g => g.includes(norm(text).slice(0, 4)))); }
    E.openPdf({ bytes: rd(f) });
  }
}
console.log(`${n} random line changes, ${bad} wrong, ${fb} used a look-alike font`);
let t = performance.now(); const b = E.openPdf({ bytes: rd("big.pdf") }); console.log("300 pages open", Math.round(performance.now() - t), "ms"); t = performance.now(); E.render({ p: 150, scale: 2 }); console.log("render", Math.round(performance.now() - t)); t = performance.now(); E.text({ p: 150 }); console.log("text", Math.round(performance.now() - t)); t = performance.now(); E.exportPdf({ state: { pages: b.pages.map(x => ({ n: x.n, rot: 0 })).reverse(), edits: { 5: [{ i: 3, text: "Changed" }] }, objs: {}, fields: {} } }); console.log("export", Math.round(performance.now() - t));
