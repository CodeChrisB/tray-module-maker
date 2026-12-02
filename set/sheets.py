# Contact sheets from renders/ into images/: one per footprint letter + one overview of all. python set/sheets.py
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
OUT = Path('D:/Printables/projects/modular_tray_set')  # same as OUT in designs.mjs
R, IMG = OUT / 'renders', OUT / 'images'
IMG.mkdir(exist_ok=True)
F = lambda s, b=False: ImageFont.truetype('C:/Windows/Fonts/' + ('segoeuib.ttf' if b else 'segoeui.ttf'), s)
BG, TXT, DIM, OR = (29, 29, 29), (230, 230, 230), (165, 165, 165), (255, 160, 40)
SIZE = {'A': '1×1 · 48.5 mm', 'B': '2×2 · 97 mm', 'C': '3×3 · 145.5 mm', 'D': '4×4 · 194 mm', 'E': '5×5 · 242.5 mm'}

def tile(p, w, h):  # renders are 1400×1050, the tray sits in the middle: trim the empty border a bit
    return Image.open(p).crop((140, 105, 1260, 945)).resize((w, h), Image.LANCZOS)

def sheet(files, cols, w, h, title, sub, out, label):
    rows = -(-len(files) // cols); top, lab = 110, (58 if label == 'long' else 34)
    im = Image.new('RGB', (cols * w + (cols + 1) * 16, top + rows * (h + lab + 16) + 10), BG); d = ImageDraw.Draw(im)
    d.text((16, 18), title, font=F(44, True), fill=TXT); d.text((16, 72), sub, font=F(22), fill=DIM)
    for i, p in enumerate(files):
        x, y = 16 + (i % cols) * (w + 16), top + (i // cols) * (h + lab + 16)
        im.paste(tile(p, w, h), (x, y))
        code, u, n, *rest = p.stem.split('_')
        d.text((x, y + h + 4), code, font=F(22 if label == 'long' else 18, True), fill=OR)
        if label == 'long': d.text((x + 64, y + h + 4), f'{n.replace("cell", " cell")} · {" ".join(rest)}', font=F(20), fill=TXT)
    im.save(out, quality=90); print(out.name, im.size)

all_ = sorted(R.glob('*.png'))
for L, s in SIZE.items():
    fs = [p for p in all_ if p.name[0] == L]
    sheet(fs, 4, 480, 360, f'Set {L} — {s}', f'{len(fs)} trays · all {s.split(" · ")[0]} trays share one footprint and stack on each other',
          IMG / f'sheet_{L}.jpg', 'long')
sheet(all_, 10, 300, 225, 'Modular Tray Set — 60 trays', 'A 1×1 · B 2×2 · C 3×3 · D 4×4 · E 5×5 · grid 48.5 mm · height 22 mm · stackable',
      IMG / 'sheet_all.jpg', 'short')

# size comparison: the open tray of each footprint, scaled to its real size (renders are framed per tray)
U = {'A': 1, 'B': 2, 'C': 3, 'D': 4, 'E': 5}
tiles = [(L, tile(next(R.glob(f'{L}01_*.png')), int(700 * U[L] / 5), int(525 * U[L] / 5))) for L in U]
W = sum(t.width for _, t in tiles) + 16 * 6; im = Image.new('RGB', (W, 525 + 190), BG); d = ImageDraw.Draw(im)
d.text((16, 18), 'Five footprints, one grid', font=F(44, True), fill=TXT)
d.text((16, 72), 'grid unit 48.5 mm · all 22 mm high · every tray stacks on trays of the same letter', font=F(22), fill=DIM)
x = 16
for L, t in tiles:
    im.paste(t, (x, 120 + 525 - t.height)); u, mmz = SIZE[L].split(' · '); d.text((x, 120 + 525 + 8), f'{L}  {u}', font=F(24, True), fill=OR); d.text((x, 120 + 525 + 40), mmz, font=F(20), fill=TXT); x += t.width + 16
im.save(IMG / 'sheet_sizes.jpg', quality=90); print('sheet_sizes.jpg', im.size)
