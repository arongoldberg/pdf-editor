import subprocess
from reportlab.pdfgen import canvas
open('lo2.html','w').write('<h1 style="font-family:Liberation Sans">Explanation of benefits</h1><table border=1 cellpadding=4><tr><th>Service</th><th>Billed</th><th>Paid</th></tr>'+''.join(f'<tr><td>Visit {i}, office</td><td align=right>{i*37}.50</td><td align=right>{i*21}.00</td></tr>' for i in range(1,8))+'</table><p align=justify style="font-family:DejaVu Serif;font-size:10pt">'+'This paragraph is justified, so the word spacing is stretched on nearly every line, and it runs on for long enough to wrap several times across the page. '*4+'</p><ul><li>First point</li><li><i>Second</i> point with <b>bold</b></li></ul>')
subprocess.run(['soffice','--headless','--convert-to','pdf:writer_web_pdf_Export','lo2.html'],capture_output=True)
c=canvas.Canvas('big.pdf')
for i in range(300):
    for j in range(45): c.drawString(60,790-j*16,f'Page {i+1} line {j+1} some ordinary words to fill the row 123.45')
    c.showPage()
c.save()
