# Made-up resumes with links stored the ways Word, Google Docs and LaTeX store them.
# python3 gen4.py   (needs reportlab, pymupdf and LibreOffice)
import subprocess, zipfile, pymupdf
import os; os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

# A .docx written by hand, turned into a PDF by LibreOffice.
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
links = ["mailto:riley@example.com", "tel:+15550100199", "https://www.linkedin.com/in/riley-example", "https://github.com/riley-example", "https://example.com/projects/a-very-long-address/that/wraps"]
r = lambda t, b=0: f'<w:r><w:rPr>{"<w:b/>" if b else ""}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">{t}</w:t></w:r>'
h = lambda i, t: f'<w:hyperlink r:id="L{i}">{r(t)}</w:hyperlink>'
p = lambda *k: "<w:p>" + "".join(k) + "</w:p>"
body = "".join([
    p(r("Riley Example", 1)), p(h(0, "riley@example.com"), r(" | "), h(1, "(555) 010-0199"), r(" | "), h(2, "LinkedIn"), r(" | "), h(3, "github.com/riley-example")),
    p(r("Built a sample tool, described in "), h(4, "a write-up with a title long enough that the linked words run on to a second line of the page"), r(", with two others.")),
    p('<w:hyperlink w:anchor="skills">' + r("Jump to skills") + "</w:hyperlink>"), '<w:p><w:r><w:br w:type="page"/></w:r></w:p>', p('<w:bookmarkStart w:id="1" w:name="skills"/>', r("Skills", 1), '<w:bookmarkEnd w:id="1"/>')])
with zipfile.ZipFile("resume-word.docx", "w") as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/_rels/document.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(f'<Relationship Id="L{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="{u}" TargetMode="External"/>' for i, u in enumerate(links)) + "</Relationships>")
    z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>')
subprocess.run(["soffice", "--headless", "--convert-to", 'pdf:writer_pdf_Export:{"UseTaggedPDF":{"type":"boolean","value":"true"}}', "resume-word.docx"], check=True, capture_output=True)

pdfmetrics.registerFont(TTFont("DV", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"))
def page(c, y, parts, size=10):
    x = 72; out = []
    for t, u in parts:
        c.setFont("DV", size); c.drawString(x, y, t); w = pdfmetrics.stringWidth(t, "DV", size)
        if u: out.append((x, y, w, u))
        x += w
    return out

# LaTeX (hyperref): colored boxes, GoTo with a named destination, and a link over a small picture.
c = canvas.Canvas("resume-latex.pdf"); c.setFont("DV", 18); c.drawString(72, 760, "Riley Example")
L = page(c, 735, [("riley@example.com", "mailto:riley@example.com"), ("  ·  ", 0), ("+1 555 010 0199", "tel:+15550100199"), ("  ·  ", 0), ("example.com", "https://example.com/")])
G = page(c, 700, [("See ", 0), ("publications", "#pubs"), (" on the next page.", 0)])
c.rect(400, 750, 20, 20); c.showPage(); c.setFont("DV", 14); c.drawString(72, 700, "Publications"); c.showPage(); c.save()
d = pymupdf.open("resume-latex.pdf"); pg = d[0]; P2 = d[1].xref
def annot(x0, y0, x1, y1, a): n = d.get_new_xref(); d.update_object(n, f"<</Type/Annot/Subtype/Link/Border[0 0 1]/H/I/C[0 1 1]/Rect[{x0:.2f} {y0:.2f} {x1:.2f} {y1:.2f}]/A<<{a}>>>>"); return n
A = [annot(x - 1, y - 3, x + w + 1, y + 9, f"/Type/Action/S/URI/URI({u})") for x, y, w, u in L] + [annot(x - 1, y - 3, x + w + 1, y + 9, "/S/GoTo/D(pubs)") for x, y, w, u in G] + [annot(400, 750, 420, 770, "/Type/Action/S/URI/URI(https://github.com/riley-example)")]
d.xref_set_key(pg.xref, "Annots", "[" + " ".join(f"{n} 0 R" for n in A) + "]")
d.xref_set_key(d.pdf_catalog(), "Names", f"<</Dests<</Names[(pubs)[{P2} 0 R/XYZ 72 720 null]]>>>>"); d.save("resume-latex2.pdf"); d.close()

# Google Docs: no border, no tags, one annotation for each line. Also one annotation covering two lines with QuadPoints, and one with a direct destination.
c = canvas.Canvas("resume-docs.pdf"); L = page(c, 760, [("riley@example.com", "mailto:riley@example.com"), (" / ", 0), ("portfolio", "https://example.com/riley")])
page(c, 730, [("A linked sentence that", 0)]); page(c, 716, [("goes on to here", 0)]); page(c, 690, [("Back page", 0)]); c.showPage(); c.setFont("DV", 14); c.drawString(72, 700, "Second page"); c.showPage(); c.save()
d = pymupdf.open("resume-docs.pdf"); pg = d[0]; P2 = d[1].xref
def plain(x0, y0, x1, y1, a, more=""): n = d.get_new_xref(); d.update_object(n, f"<</Type/Annot/Subtype/Link/F 4/Border[0 0 0]/Rect[{x0:.2f} {y0:.2f} {x1:.2f} {y1:.2f}]{a}{more}>>"); return n
w1, w2, w3 = (pdfmetrics.stringWidth(t, "DV", 10) for t in ("A linked sentence that", "goes on to here", "Back page"))
A = [plain(x, y - 2, x + w, y + 9, f"/A<</Type/Action/S/URI/URI({u})>>") for x, y, w, u in L]
q = lambda x, y, w: f"{x} {y+9} {x+w:.2f} {y+9} {x} {y-2} {x+w:.2f} {y-2}"
A += [plain(72, 714, 72 + max(w1, w2), 739, "/A<</S/URI/URI(https://example.com/two-lines)>>", f"/QuadPoints[{q(72,730,w1)} {q(72,716,w2)}]"), plain(72, 688, 72 + w3, 699, f"/Dest[{P2} 0 R/Fit]")]
d.xref_set_key(pg.xref, "Annots", "[" + " ".join(f"{n} 0 R" for n in A) + "]"); d.save("resume-docs2.pdf"); d.close()
