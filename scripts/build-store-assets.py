from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent.parent
out = root / 'release/store'
out.mkdir(parents=True,exist_ok=True)
scale = 3
im = Image.new('RGB',(440*scale,280*scale),'#0e1421')
d = ImageDraw.Draw(im)
font_path = 'C:/Windows/Fonts/msyh.ttc'
def text(x,y,value,size,color):
    d.text((x*scale,y*scale),value,font=ImageFont.truetype(font_path,size*scale),fill=color)
mark = Image.open(root / 'extension/icons/icon128.png').resize((90*scale,90*scale),Image.Resampling.LANCZOS)
im.paste(mark,(20*scale,22*scale),mark)
text(115,36,'YoutuBilingo',26,'#ffffff')
text(115,69,'双语字幕',16,'#d3e3f6')
text(115,98,'Next_atmosphere',13,'#9db3cd')
d.rounded_rectangle((25*scale,132*scale,415*scale,237*scale),radius=12*scale,fill='#182438')
text(44,150,'双语字幕 · 学习模式',22,'#fff1a8')
text(44,191,'编辑 · 翻译 · 本地工作台 · 导出',16,'#d3e3f6')
im.resize((440,280),Image.Resampling.LANCZOS).save(out / 'promo-440x280.png')
Image.open(root / 'extension/icons/icon128.png').save(out / 'icon128.png')
for screenshot in out.glob('screenshot-*.png'):
    capture = Image.open(screenshot).convert('RGB')
    assert capture.width <= 1280 and capture.height <= 800
    # Browser captures exclude scrollbars on this host. Add neutral margins,
    # without scaling or changing the actual captured UI.
    canvas = Image.new('RGB',(1280,800),'#0e1421')
    canvas.paste(capture,(0,0))
    canvas.save(screenshot)
assert not list((root / 'release').rglob('*.pem'))
print('Store icon and 440x280 promo generated with no personal data')
