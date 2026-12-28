import fs from "fs";
const dir = new URL("../fonts/", import.meta.url);
export const fonts = () => JSON.parse(fs.readFileSync(new URL("fonts.json", dir))).map(f => ({ ...f, files: Object.fromEntries(Object.entries(f.files).map(([k, n]) => [k, new Uint8Array(fs.readFileSync(new URL(n, dir)))])) }));
