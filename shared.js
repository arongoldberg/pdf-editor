// Used by the page (app.js) and the engine, so the preview and the saved file agree.
export function inkOps(pts) { // smooth curve through the midpoints; shared with the on-screen preview
  const o = [["M", pts[0], pts[1]]], c = pts.length / 2;
  if (c === 1) return [...o, ["L", pts[0] + .01, pts[1]]];
  let x = pts[0], y = pts[1];
  for (let i = 1; i < c - 1; i++) {
    const cx = pts[2 * i], cy = pts[2 * i + 1], ex = (cx + pts[2 * i + 2]) / 2, ey = (cy + pts[2 * i + 3]) / 2;
    o.push(["C", x + (cx - x) * 2 / 3, y + (cy - y) * 2 / 3, ex + (cx - ex) * 2 / 3, ey + (cy - ey) * 2 / 3, ex, ey]); x = ex; y = ey;
  }
  o.push(["L", pts[2 * c - 2], pts[2 * c - 1]]); return o;
}
// A font name from a PDF, tidied for reading: "ABCDEF+TimesNewRomanPS-BoldMT" -> {family:"Times New Roman", style:"bold"}.
// Returns null when the file only has a code there, such as "CIDFont+F3".
export function fontName(raw) {
  let s = String(raw || "").replace(/^\/?([A-Z]{6}\+)?/, "").replace(/#20/g, " ").trim();
  if (!s || /^(CIDFont|T3Font|Type3|Unnamed|Untitled|Font|Fnt|TT|FT|F|T|R|C|G|g_d|fz)[\W_]*[\dF_+]*$/i.test(s) || /^CIDFont\+/i.test(s) || /^g_d\d/i.test(s) || /^[A-F\d-]{8,}$/i.test(s) || !/[A-Za-z]{3}/.test(s)) return null;
  const words = { bolditalic: "bold italic", boldoblique: "bold italic", bold: "bold", italic: "italic", oblique: "italic", light: "light", medium: "medium", semibold: "semibold", demibold: "semibold", black: "black", heavy: "heavy", thin: "thin", condensed: "condensed", regular: "", roman: "", normal: "", book: "book" };
  const m = /^(.*?)[-,]([^-,]*)$/.exec(s); let style = "";
  if (m) { const k = m[2].replace(/PSMT$|MT$|PS$/, "").replace(/[ _]/g, "").toLowerCase(); if (k in words) { s = m[1]; style = words[k]; } else if (/^(PSMT|MT|PS)$/.test(m[2])) s = m[1]; }
  s = s.replace(/(PSMT|PS|MT)$/, "").replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").replace("Deja Vu", "DejaVu").trim();
  return { family: s, style };
}
