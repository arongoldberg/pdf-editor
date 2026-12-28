// The one-file version: everything is inside the page itself, packed as text.
const take = id => { const e = document.getElementById(id), t = e.textContent; e.remove(); return t; };
const bytes = b64 => { const s = atob(b64.trim()), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
const unzip = a => new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
export const wasm = async progress => { progress(.3); await new Promise(r => setTimeout(r)); const b = await unzip(bytes(take("f-engine"))); progress(.9); return b; };
export async function fonts() {
  const pack = new Uint8Array(await unzip(bytes(take("f-fonts")))), n = new DataView(pack.buffer).getUint32(0), list = JSON.parse(new TextDecoder().decode(pack.subarray(4, 4 + n)));
  for (const f of list) for (const k in f.files) { const [at, len] = f.files[k]; f.files[k] = pack.slice(4 + n + at, 4 + n + at + len); }
  return list;
}
let url; const code = () => url ||= URL.createObjectURL(new Blob([take("f-worker")], { type: "text/javascript" }));
export const worker = () => new Worker(code(), { type: "module" });
export const onPage = async () => (await import(code())).engine();
let kept; export const licenses = async () => kept ||= new TextDecoder().decode(await unzip(bytes(take("f-licenses"))));
export const offline = async () => { };
