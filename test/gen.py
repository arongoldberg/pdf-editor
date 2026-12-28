import io, subprocess
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import pymupdf, glob
ttf=[f for f in glob.glob('/usr/share/fonts/**/*.ttf',recursive=True)]
pick=next(f for f in ttf if 'DejaVuSans.ttf' in f or 'LiberationSans-Regular' in f)
pdfmetrics.registerFont(TTFont('T',pick))
c=canvas.Canvas('ttf.pdf',pagesize=(612,792)); c.setFont('T',12)
c.drawString(72,700,'Patient: Jane Example     Visit date: 12/14/2026'); c.drawString(72,684,'Tightly set neighbour line above and below'); c.drawString(72,672,'Second tight line that must survive'); c.drawRightString(540,640,'$175.00')
c.saveState(); c.setFillColorRGB(.8,0,0); c.drawString(72,600,'Red text amount 175'); c.restoreState(); c.showPage(); c.save()
# form
c=canvas.Canvas('form.pdf',pagesize=(612,792)); c.drawString(72,720,'Reimbursement form'); f=c.acroForm
f.textfield(name='fullname',x=72,y=680,width=250,height=20,value='',borderStyle='solid'); f.textfield(name='notes',x=72,y=600,width=250,height=60,fieldFlags='multiline')
f.checkbox(name='agree',x=72,y=560,size=16); f.radio(name='plan',value='A',x=72,y=530,selected=False); f.radio(name='plan',value='B',x=110,y=530,selected=False)
f.choice(name='state',x=72,y=490,width=120,height=20,options=['NY','NJ','CT'],value='NJ'); f.textfield(name='secret',x=72,y=440,width=200,height=20,value='SSN 123-45-6789'); c.showPage(); c.save()
# rotated + cropped
d=pymupdf.open(); p=d.new_page(width=792,height=612); p.insert_text((100,100),'Rotated page text 100',fontsize=14); p.set_rotation(90)
p=d.new_page(width=612,height=792); p.insert_text((150,200),'Cropped page text 200',fontsize=14); p.set_cropbox(pymupdf.Rect(100,100,500,600)); d.save('rot.pdf')
# encrypted
d=pymupdf.open('ttf.pdf'); d.save('userpw.pdf',encryption=pymupdf.PDF_ENCRYPT_AES_256,user_pw='open',owner_pw='own'); 
d=pymupdf.open('form.pdf'); d.save('locked.pdf',encryption=pymupdf.PDF_ENCRYPT_AES_256,user_pw='',owner_pw='own',permissions=int(pymupdf.PDF_PERM_PRINT|pymupdf.PDF_PERM_FORM))
# scan with hidden OCR
src=pymupdf.open('ttf.pdf')[0].get_pixmap(dpi=110); d=pymupdf.open(); p=d.new_page(width=612,height=792); p.insert_image(p.rect,pixmap=src); p.insert_text((72,92),'Patient: Jane Example',render_mode=3); d.save('scan.pdf')
# libreoffice
open('lo.html','w').write('<p style="font-family:Liberation Serif;font-size:12pt"><b>Claim number:</b> A-20417 was received on June 5 and is being reviewed by the plan. Please keep this letter for your records because it explains what happens next and who to call.</p><p style="font-family:Carlito;font-size:11pt">Amount billed <i>before</i> discounts was 412.50 dollars.</p>')
subprocess.run(['soffice','--headless','--convert-to','pdf:writer_web_pdf_Export','lo.html'],capture_output=True)
