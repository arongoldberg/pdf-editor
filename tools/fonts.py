# python3 tools/fonts.py node_modules/@expo-google-fonts fonts     (needs the fonttools package)
# Cuts the bundled fonts down to Latin (plus Hebrew where a font has it) and records their line metrics.
# Three of them reserve their name for unchanged copies, so the cut-down ones get another.
import json, sys, os
from fontTools.ttLib import TTFont
from fontTools.subset import Subsetter, Options
src, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
FAM = [("arimo", "Arimo", "Arial style"), ("tinos", "Tinos", "Times style"), ("carlito", "Carlito", "Calibri style"), ("gelasio", "Gelasio", "Georgia style"), ("caladea", "Caladea", "Cambria style"), ("roboto", "Roboto", "Roboto"), ("cousine", "Cousine", "Courier style"), ("caveat", "Caveat", "Handwriting"),
       # script faces, offered only for typed signatures and initials
       ("great-vibes", "GreatVibes", "Formal"), ("allura", "Allura", "Flowing"), ("sacramento", "Sacramento", "Light"), ("dancing-script", "DancingScript", "Lively"), ("homemade-apple", "HomemadeApple", "Handwritten")]
SCRIPT = 8
RENAME = {"carlito": ("EditorSansC", "sans-c"), "sacramento": ("EditorScriptLight", "script-light"), "dancing-script": ("EditorScriptLively", "script-lively")}
U = [*range(0x20, 0x7f), *range(0xa0, 0x250), *range(0x2c6, 0x2de), *range(0x590, 0x600), *range(0x1e80, 0x1e86), *range(0x1ef2, 0x1ef4), *range(0x2010, 0x2028), *range(0x2030, 0x203b), 0x2044, 0x20aa, 0x20ac, 0x2116, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2248, 0x2260, 0x2264, 0x2265, 0x25cf, 0x2713]
info = []
for pkg, name, label in FAM:
    new, stem = RENAME.get(pkg, (name, pkg)); f = {"id": pkg, "name": new, "label": label, "files": {}}
    if len(info) >= SCRIPT: f["script"] = True
    for key, d in [("r", "400Regular"), ("b", "700Bold"), ("i", "400Regular_Italic"), ("z", "700Bold_Italic")]:
        if f.get("script") and key != "r": continue
        p = f"{src}/{pkg}/{d}/{name}_{d}.ttf"
        if not os.path.exists(p): continue
        t = TTFont(p); o = Options(); o.layout_features = []; o.hinting = False; o.name_IDs = ["*"]; o.notdef_outline = True
        s = Subsetter(o); s.populate(unicodes=U); s.subset(t); fn = f"{stem}-{key}.ttf"
        if new != name:
            style = {"r": "Regular", "b": "Bold", "i": "Italic", "z": "Bold Italic"}[key]
            for i, v in {1: new, 2: style, 3: f"{new} {style}", 4: f"{new} {style}", 6: f"{new}-{style.replace(' ', '')}"}.items(): t["name"].setName(v, i, 3, 1, 0x409)
            t["name"].names = [n for n in t["name"].names if n.nameID in (0, 1, 2, 3, 4, 5, 6, 13, 14) and n.platformID == 3]
        t.save(f"{out}/{fn}")
        u = t["head"].unitsPerEm; asc, desc = t["hhea"].ascent / u, -t["hhea"].descent / u; f["files"][key] = fn
        if key == "r": f["asc"], f["desc"], f["base"] = round(asc, 4), round(desc, 4), round((1.2 - asc - desc) / 2 + asc, 4)
    info.append(f)
json.dump(info, open(f"{out}/fonts.json", "w"), indent=1)
