// Where the app gets its own files. This one is for the web folder; the one-file version uses files-single.js.
export async function wasm(progress) {
  const r = await fetch("mupdf/mupdf-wasm.wasm"); if (!r.ok) throw Error("engine file " + r.status);
  const all = 10416688, rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; progress(Math.min(.99, got / all)); }
  return new Blob(parts).arrayBuffer();
}
export async function fonts() {
  const list = await (await fetch("fonts/fonts.json")).json();
  await Promise.all(list.flatMap(f => Object.keys(f.files).map(async k => { const r = await fetch("fonts/" + f.files[k]); if (!r.ok) throw Error("font file " + r.status); f.files[k] = new Uint8Array(await r.arrayBuffer()); })));
  return list;
}
export const worker = () => new Worker("worker.js", { type: "module" });
export const onPage = async () => (await import("./worker.js")).engine();
export const licenses = async () => (await fetch("licenses.txt")).text();
export async function offline(ready) { // keep a copy of the app on the device, so it opens without internet
  if (!("serviceWorker" in navigator) || !isSecureContext) return;
  await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready; ready();
}
