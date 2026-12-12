
from PIL import Image, ImageDraw, ImageFont
W,H=2400,1700
im=Image.new('RGB',(W,H),(246,241,226)); d=ImageDraw.Draw(im)
try: f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',54); fs=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',40)
except Exception: f=fs=ImageFont.load_default()
d.text((80,60),'DATE   TYPE   REG      FROM  TO    DEP    ARR',fill=(30,30,60),font=fs)
for i in range(1,12): d.line((60,140+i*120,W-60,140+i*120),fill=(150,170,200),width=3)
d.text((80,190),'12/11/26  C42  G-CMVD  EGTB  EGTB  10:05  11:10',fill=(10,20,90),font=f)
d.text((80,310),'14/11/26  C42  G-CMVD  EGTB  EGHO  09:05  10:20',fill=(10,20,90),font=f)
im.save('/workspace/nppl-logbook-20261212/tests/fixtures/logbook-page.jpg',quality=88)
print('fixture ok')
