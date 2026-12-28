// Runs engine.js off the main thread. First message: {wasm, fonts}. Then {id, fn, arg} -> {id, ok} or {id, err}.
export const engine = () => import("./engine.js");
let ready;
const start = async (wasm, fonts) => { globalThis.$libmupdf_wasm_Module = { wasmBinary: wasm, locateFile: f => f }; const e = await engine(); e.setFonts(fonts); return e; };
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) self.onmessage = async ({ data: { id, fn, arg, wasm, fonts } }) => {
  if (wasm) { ready = start(wasm, fonts); ready.then(() => postMessage({ ready: true }), e => postMessage({ failed: String(e) })); return; }
  try {
    const ok = (await ready)[fn](arg), move = [];
    for (const v of [ok, ok?.data, ok?.bytes]) { const b = v instanceof Uint8Array ? v.buffer : v; if (b instanceof ArrayBuffer) move.push(b); }
    postMessage({ id, ok }, move);
  } catch (e) { postMessage({ id, err: { message: e.message, code: e.code || "", line: e.line } }); }
};
