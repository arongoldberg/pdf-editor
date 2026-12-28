import pymupdf
from reportlab.pdfgen import canvas
# fonts named but not embedded, base fonts, and nameless / coded names
c=canvas.Canvas('names.pdf',pagesize=(612,792)); y=720
for f in ['Helvetica','Times-BoldItalic','Courier-Bold']: c.setFont(f,14); c.drawString(72,y,'Set in '+f); y-=30
c.showPage(); c.save()
d=pymupdf.open('names.pdf')
for x in range(1,d.xref_length()):
    o=d.xref_object(x)
    if '/BaseFont /Times-BoldItalic' in o: d.xref_set_key(x,'BaseFont','/ArialMT,Bold')
    if '/BaseFont /Courier-Bold' in o: d.xref_set_key(x,'BaseFont','/CIDFont+F3')
d.save('names2.pdf')
