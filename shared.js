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

/* ---------- links ---------- */
// A link's target is one string: a web address, "mailto:…", "tel:…", or "page:3" for the page numbered 3 inside the engine.
const EMAIL = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>().]{2,}$/, SITE = /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(:\d+)?([/?#]\S*)?$/i, digits = s => s.replace(/\D/g, "");
const PHONE = /^[+(]?[\d\s().\-–/]{6,}(\s*(x|ext\.?)\s*\d+)?$/i;
// What someone typed as an address -> a target, or null if it isn't one.
export function linkTarget(v) {
  v = v.trim(); if (!v) return null;
  if (/^(https?|ftp|mailto|tel|sms):\S+$/i.test(v)) return v.replace(/[^\x21-\x7e]/g, encodeURIComponent);
  if (EMAIL.test(v)) return "mailto:" + v.replace(/[^\x21-\x7e]/g, encodeURIComponent);
  if (PHONE.test(v) && digits(v).length >= 7) return "tel:" + (/^\s*\(?\+/.test(v) ? "+" : "") + digits(v.replace(/\s*(x|ext).*$/i, ""));
  return SITE.test(v) ? "https://" + v.replace(/[^\x21-\x7e]/g, encodeURIComponent) : null;
}
// Does the linked text spell out its own address, as an email or a web address on a resume often does? Then the two change together.
export function linkMirror(text, to) {
  text = text.trim(); let m;
  if ((m = /^mailto:([^?]*)(\?.*)?$/i.exec(to))) return m[1].toLowerCase() === text.toLowerCase() ? { is: "mail", pre: "mailto:", post: m[2] || "" } : null;
  if (/^tel:/i.test(to)) { const a = digits(to), b = digits(text); return b.length >= 7 && PHONE.test(text) && a.endsWith(b) ? { is: "tel", pre: /^\s*\(?\+/.test(text) ? "tel:" : to.slice(0, 4) + (to[4] === "+" ? "+" : "") + a.slice(0, a.length - b.length), post: "" } : null; }
  const bare = s => s.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
  if (!/^https?:/i.test(to) || !SITE.test(text) || bare(text) !== bare(to)) return null;
  const at = to.toLowerCase().indexOf(text.toLowerCase());
  return { is: "web", pre: at >= 0 ? to.slice(0, at) : /^http/i.test(text) ? "" : /^https?:\/\//i.exec(to)[0], post: at >= 0 ? to.slice(at + text.length) : "" };
}
export function linkFollow(m, text) { // the address for new linked text, or null while it isn't a whole address yet
  text = text.trim(); if (/[^\x20-\x7e–]/.test(text)) return null;
  if (m.is === "mail") return EMAIL.test(text) ? m.pre + text + m.post : null;
  if (m.is === "tel") return digits(text).length >= 7 && PHONE.test(text) ? (/^\s*\(?\+/.test(text) ? "tel:+" : m.pre) + digits(text) : null;
  return SITE.test(text) ? (/^https?:/i.test(text) ? "" : /^www\./i.test(text) ? m.pre.replace(/www\.$/i, "") : m.pre) + text + (/[/?#]/.test(text.replace(/^https?:\/\//i, "")) ? "" : m.post) : null;
}
// Linked stretches of a line, [{s, e, …}] in letters, carried through one change of its text. An emptied link waits where it was for new words.
export function linkShift(links, was, is) {
  const A = [...was.replace(/[\r\n\t]+/g, " ")], B = [...is.replace(/[\r\n\t]+/g, " ")]; let a = 0, z = 0;
  while (a < A.length && a < B.length && A[a] === B[a]) a++; while (z < A.length - a && z < B.length - a && A[A.length - 1 - z] === B[B.length - 1 - z]) z++;
  const a0 = a, from0 = A.length - z, to0 = B.length - z, d = to0 - from0, out = [];
  if (from0 === a && to0 === a) return links;
  for (const l of links) {
    let { s, e } = l, from = from0, to = to0; a = a0;
    // A letter typed before one just like it could be either: count it as typed at the end of the link.
    if (from0 === a0) { let k = 0; while (a0 - k > e && B[a0 - k - 1] === B[to0 - k - 1]) k++; if (k && a0 - k === e) { a -= k; from -= k; to -= k; } }
    const word = l.m && l.m.is !== "tel", solid = word ? /[^\s|·•,;()<>]/ : l.m ? (l.open ? /[\d().+\-– ]/ : /[\d().+\-–]/) : l.open ? /[^|·•]/ : /[^\s|·•,;]/; let open = false;
    if (a < s && from > e) continue; // everything around it was replaced as well
    if (s === e ? a <= s && from >= s : a <= e && from >= s) {
      const grow = i => { while (i < to && solid.test(B[i])) i++; return i; };
      if (s === e) { s = a; e = grow(a); open = true; }
      else if (a === from && a === e) { e = grow(a); open = !!l.open; }
      else if (a === from && a === s) { e += d; s = l.m && solid.test(B[to - 1]) ? a : s + d; } // typing in front of an address extends it; in front of other words it doesn't
      else { const s0 = s; if (a < s) s = to; e = from > e ? a : e + d; if (e < s) e = s = Math.min(s, Math.max(a, s0)); open = s === e || (!!l.open && a > s && from >= l.e); }
      if (word && e > s) { // an address is one word: of several, take the one that reads as an address
        const words = []; for (let i = s; i < e; i++) if (/\S/.test(B[i])) { if (i === s || /\s/.test(B[i - 1])) words.push([i, i]); words.at(-1)[1] = i + 1; }
        if (words.length) [s, e] = words.find(([p, q]) => linkFollow(l.m, B.slice(p, q).join(""))) || words.at(-1);
      }
    } else if (s >= from) { s += d; e += d; }
    const n = { ...l, s, e }; if (open) n.open = true; else delete n.open; out.push(n);
  }
  return out;
}
// Email and web addresses written out in a line: [{s, e, to}] in letters. Strict about bare names, since resumes are full of
// things that only look like one: Node.js, ASP.NET, README.md, 3.9/4.0, Amazon.com as an employer.
const ENDINGS = new Set("com org net edu gov mil int io dev app me co ai info biz name pro tech online site page blog design xyz us uk ca au de fr nl eu il nz ie ch at be se no dk fi es it pt pl cz gr br mx ar jp kr cn hk sg in za tv gg fm so to ly gl sh link cloud website studio space art works codes software engineer digital agency team world live store shop today network systems solutions academy social community".split(" "));
const WORDY = new Set("at be no it in so to sh".split(" ")), NAMES = new Set(["asp.net", "ado.net", "vb.net", "ml.net", "paint.net", "socket.io"]);
export function findAddresses(line) {
  const out = [], at = i => [...line.slice(0, i)].length, add = (i, t, to) => out.push({ s: at(i), e: at(i + t.length), to });
  for (const m of line.matchAll(/[^\s|·•,;<>"“”]+/g)) {
    let t = m[0], i = m.index; const lead = /^[([{'‘]+/.exec(t); if (lead) { t = t.slice(lead[0].length); i += lead[0].length; }
    const tag = /^[A-Za-z][A-Za-z ]*:(?=[\w.+-]+@|(?:https?:\/\/|www\.|[\w-]+\.)[\w-])/i.exec(t); if (tag && !/^(https?|mailto):/i.test(t)) { t = t.slice(tag[0].length); i += tag[0].length; } // "Email:riley@…"
    const whole = t; for (;;) { const u = t.replace(/[.:!?'’*]+$/, "").replace(/[)\]}]$/, c => (t.split(c).length > t.split({ ")": "(", "]": "[", "}": "{" }[c]).length ? "" : c)); if (u === t) break; t = u; }
    if (/^mailto:/i.test(t)) { if (EMAIL.test(t.slice(7))) add(i, t, "mailto:" + t.slice(7)); continue; }
    if (t.includes("@") && !/^https?:/i.test(t)) { if (/^[\w.+'%-]+@([\w-]+\.)+[a-z]{2,}$/i.test(t)) add(i, t, "mailto:" + t); continue; }
    const p = /^(https?:\/\/)?((?:[\w-]+\.)+([a-z]{2,}))(:\d+)?([/?#]\S*)?$/i.exec(t); if (!p) continue;
    const [, scheme, host, end, , path] = p, sure = scheme || /^www\./i.test(host);
    if (!sure && (!ENDINGS.has(end.toLowerCase()) || NAMES.has(host.toLowerCase()) || (!path && (/[A-Z]/.test(host) || WORDY.has(end))) || /^[\d.]+$/.test(host.slice(0, -end.length)))) continue;
    out.push({ s: at(i), e: at(i + t.length), to: linkTarget(t), ...((path || scheme) && i + whole.length === line.trimEnd().length && { last: /[-_=&?%]$/.test(whole) ? "cut" : "end" }) }); // it may run on to the next line
  }
  return out.filter(a => a.to);
}
