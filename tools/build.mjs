// npm run build  ->  sw.js (the list of files kept for offline use) and dist/PDF editor.html (the app in one file)
// Run it after changing any file, or phones that installed the app will keep the old one.
import fs from "fs"; import path from "path"; import zlib from "zlib"; import crypto from "crypto"; import { build } from "esbuild";
process.chdir(path.join(import.meta.dirname, "..")); fs.mkdirSync("dist", { recursive: true });
const rd = f => fs.readFileSync(f), txt = f => fs.readFileSync(f, "utf8");
const app = ["index.html", "app.css", "app.js", "shared.js", "engine.js", "worker.js", "files.js", "app.webmanifest", "licenses.txt", "icon-192.png", "icon-512.png", "icon-mask.png"];
const list = [...app, ...["mupdf", "fonts"].flatMap(d => fs.readdirSync(d).map(f => d + "/" + f))].sort();
const mark = crypto.createHash("sha256"); for (const f of list) mark.update(f).update(rd(f));
fs.writeFileSync("sw.js", txt("tools/sw.template.js").replace("__VERSION__", mark.digest("hex").slice(0, 12)).replace("[/*FILES*/]", JSON.stringify(["./", ...list])));

// one file
const swap = { name: "files", setup(b) { b.onResolve({ filter: /^\.\/files\.js$/ }, () => ({ path: path.resolve("tools/files-single.js") })); } };
const pack = async (entry, plugins = []) => (await build({ entryPoints: [path.resolve(entry)], bundle: true, format: "esm", platform: "browser", target: "es2022", write: false, external: ["module", "node:*", "fs"], plugins, legalComments: "none" })).outputFiles[0].text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const page = await pack("app.js", [swap]), worker = await pack("worker.js");
const gz = b => zlib.gzipSync(b, { level: 9 }).toString("base64");
const info = JSON.parse(txt("fonts/fonts.json")), blobs = []; let at = 0;
for (const f of info) for (const k in f.files) { const b = rd("fonts/" + f.files[k]); f.files[k] = [at, b.length]; at += b.length; blobs.push(b); }
const head = Buffer.from(JSON.stringify(info)), size = Buffer.alloc(4); size.writeUInt32BE(head.length);
const css = txt("app.css").replace("url(fonts/ui.woff2)", () => `url(data:font/woff2;base64,${rd("fonts/ui.woff2").toString("base64")})`);
const put = (s, a, b) => { if (!s.includes(a)) throw Error("build: missing " + a); return s.replace(a, () => b); };
let h = txt("index.html");
h = put(h, "script-src 'self' blob: 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'", "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'; worker-src blob:; connect-src 'none'");
h = put(h, '<link rel="manifest" href="app.webmanifest"><link rel="icon" href="icon-192.png">', `<link rel="icon" href="data:image/png;base64,${rd("icon-192.png").toString("base64")}">`);
h = put(h, '<link rel="stylesheet" href="app.css">', `<style>\n${css}</style>`);
h = put(h, '<script type="module" src="app.js"></script>', `<script type="text/plain" id="f-engine">${gz(rd("mupdf/mupdf-wasm.wasm"))}</script>\n<script type="text/plain" id="f-fonts">${gz(Buffer.concat([size, head, ...blobs]))}</script>\n<script type="text/plain" id="f-licenses">${gz(rd("licenses.txt"))}</script>\n<script type="text/plain" id="f-worker">${worker}</script>\n<script type="module">\n${page}</script>`);
fs.writeFileSync("dist/PDF editor.html", h);
console.log(list.length, "files kept offline,", (h.length / 1e6).toFixed(1), "MB in one file");
