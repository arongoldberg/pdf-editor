# A made-up resume whose addresses look like links (blue, underlined) but hold none, turned into a PDF by LibreOffice.
# python3 gen5.py   (needs LibreOffice)
import os, subprocess, zipfile
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
r = lambda t, x="": f'<w:r><w:rPr>{x}<w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">{t}</w:t></w:r>'
b = lambda t: r(t, '<w:color w:val="0563C1"/><w:u w:val="single"/>')
h = lambda i, t: f'<w:hyperlink r:id="L{i}">{b(t)}</w:hyperlink>'
p = lambda *k, x="": f"<w:p>{x}" + "".join(k) + "</w:p>"
MID = '<w:pPr><w:jc w:val="center"/></w:pPr>'
body = "".join([
    p(r("Riley Example", "<w:b/>"), x=MID),
    p(r("(555) 010-0199 | "), b("riley@example.com"), r(" | "), b("linkedin.com/in/riley-example"), r(" | "), b("github.com/riley-example"), x=MID),
    p(r("Skills: Node.js, ASP.NET, Socket.io, CI/CD, Python 3.11, TCP/IP. GPA 3.9/4.0. See README.md and setup.py.")),
    p(r("Amazon.com, Seattle, 2019-2021. Cut build times by 40%.")),
    p(r("Side project: "), h(0, "example.org/tool"), r(", and notes at "), b("https://notes.example.net/a_(b)"), r(".")),
    p(r("A longer address that runs over the end of this line is written out here: https://example.com/reports/2021/a-long-name-for-one-report/part-two-of-it")),
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>', p(r("References: "), b("sam@example.net"))])
with zipfile.ZipFile("resume-plain.docx", "w") as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="R1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/_rels/document.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="L0" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/tool" TargetMode="External"/></Relationships>')
    z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>')
subprocess.run(["soffice", "--headless", "--convert-to", "pdf:writer_pdf_Export", "resume-plain.docx"], check=True, capture_output=True); os.remove("resume-plain.docx")
