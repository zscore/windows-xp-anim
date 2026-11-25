"""
Convert the dancing-power-line GPU pack (build/gpu/ + skies/proc/) into web textures for the XP VJ
"Power Line" show (vj/shows/powerline.js).

  /Users/zblanton/Documents/repos/dancing-power-line/.venv/bin/python scripts/pack-powerline.py
      [--src ../dancing-power-line] [--out assets/shows/powerline] [--sky-w 640] [--q 85]

Everything is resampled to half resolution (1350x2400 -> 675x1200). Writes:
  meta.json     geometry (tile atlas rects, pivots), palettes, bay orderings, sky names
  tiles_col.png the 14 rig tiles + the static base, premultiplied RGBA, shelf-packed atlas
  tiles_msk.png same rects: R wires, G hardware, B ID-sign coverage (both signs; the side tells them apart)
  maps.png      R shaft mask, G shaft glow (scaled by meta.pole_glow_max), B diagonal visibility
  labels.png    R owner group (0 = static), G bay at rest (0..23), B big bay (0..12)  -- exact ids, read with texelFetch
  sky_NN.jpg    the 20 skies, 9:16 plate
  preview.jpg   a still to show while the rest loads
  CREDITS.md    sky attribution (CC licences; must travel with the skies)

Data PNGs must be decoded with premultiplyAlpha 'none' and colorSpaceConversion 'none'.
"""
import argparse
import json
import os
import shutil
import subprocess

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument('--src', default=os.path.join(HERE, '..', '..', 'dancing-power-line'))
ap.add_argument('--out', default=os.path.join(HERE, '..', 'assets', 'shows', 'powerline'))
ap.add_argument('--sky-w', type=int, default=640)
ap.add_argument('--q', type=int, default=85)
a = ap.parse_args()
SRC, OUT = os.path.abspath(a.src), os.path.abspath(a.out)
G = os.path.join(SRC, 'build', 'gpu')
os.makedirs(OUT, exist_ok=True)
meta = json.load(open(os.path.join(G, 'meta.json')))
W, H = meta['W'], meta['H']
HW, HH = W // 2, H // 2
ld = lambda n: np.load(os.path.join(G, n + '.npy'))


def half(arr):
    """2x2 box average (arr has even height/width), float in, float out."""
    h, w = arr.shape[:2]
    return arr.reshape(h // 2, 2, w // 2, 2, *arr.shape[2:]).mean(axis=(1, 3))


def to8(x):
    return np.clip(np.round(x * 255.0), 0, 255).astype(np.uint8)


# ---------------------------------------------------------------- tiles
# Each group tile is cropped to what is actually in it (the pack's boxes cover the whole rotation sweep),
# with its origin snapped to an even full-res pixel so the half-res tile lands on whole pixels.
tiles = []


def add_tile(name, col, msk, y0, x0, pivot, side, diag):
    """col: (h,w,4) premultiplied float 0..1; msk: (h,w,3) float. y0,x0: full-res origin."""
    nz = np.argwhere((col[..., 3] > 0) | (msk.max(-1) > 0))
    if len(nz) == 0:
        return
    (r0, c0), (r1, c1) = nz.min(0), nz.max(0) + 1
    r0, c0 = max(0, r0 - 2), max(0, c0 - 2)
    r1, c1 = r1 + 2, c1 + 2
    # snap to even canvas coordinates
    ay, ax = (y0 + r0) & ~1, (x0 + c0) & ~1
    by, bx = (y0 + r1 + 1) & ~1, (x0 + c1 + 1) & ~1
    by, bx = min(by, H), min(bx, W)
    h, w = by - ay, bx - ax
    cb = np.zeros((h, w, 4), np.float32)
    mb = np.zeros((h, w, 3), np.float32)
    sy0, sx0 = ay - y0, ax - x0                     # where the crop starts inside the tile
    ty0, tx0 = max(0, sy0), max(0, sx0)
    ty1, tx1 = min(col.shape[0], sy0 + h), min(col.shape[1], sx0 + w)
    cb[ty0 - sy0:ty1 - sy0, tx0 - sx0:tx1 - sx0] = col[ty0:ty1, tx0:tx1]
    mb[ty0 - sy0:ty1 - sy0, tx0 - sx0:tx1 - sx0] = msk[ty0:ty1, tx0:tx1]
    tiles.append(dict(name=name, col=half(cb), msk=half(mb), org=[int(ax // 2), int(ay // 2)],
                      c=[pivot[0] / 2.0, pivot[1] / 2.0], side=side, diag=diag))


for gi, g in enumerate(meta['groups']):
    y0, y1, x0, x1 = g['box']
    col = ld(f'g{gi}_col').astype(np.float32) / 255.0
    m4 = ld(f'g{gi}_msk').astype(np.float32) / 255.0
    msk = np.stack([m4[..., 0], m4[..., 1], np.clip(m4[..., 2] + m4[..., 3], 0, 1)], -1)
    add_tile(g['name'], col, msk, y0, x0, g['c'], g['side'], g['diag'])
n_groups = len(tiles)
bc = ld('base_col').astype(np.float32)
bm = ld('base_msk').astype(np.float32)
add_tile('base', bc, np.stack([bm[..., 0], bm[..., 1], np.clip(bm[..., 2] + bm[..., 3], 0, 1)], -1),
         0, 0, (0.0, 0.0), 0.0, False)
assert len(tiles) == len(meta['groups']) + 1, 'a tile came out empty'

# shelf-pack into an atlas, tallest first
AW = 1024
order = sorted(range(len(tiles)), key=lambda i: -tiles[i]['col'].shape[0])
x = y = shelf = 0
for i in order:
    th, tw = tiles[i]['col'].shape[:2]
    if tw > AW:
        AW = tw
    if x + tw > AW:
        x, y, shelf = 0, y + shelf + 1, 0
    tiles[i]["rect"] = [int(x), int(y), int(tw), int(th)]
    x += tw + 1
    shelf = max(shelf, th)
AH = y + shelf
atl_c = np.zeros((AH, AW, 4), np.float32)
atl_m = np.zeros((AH, AW, 3), np.float32)
for t in tiles:
    rx, ry, tw, th = t['rect']
    atl_c[ry:ry + th, rx:rx + tw] = t['col']
    atl_m[ry:ry + th, rx:rx + tw] = t['msk']
# keep premultiplied colour consistent after quantising: rgb <= a
c8 = to8(atl_c)
c8[..., :3] = np.minimum(c8[..., :3], c8[..., 3:4])
Image.fromarray(c8, 'RGBA').save(os.path.join(OUT, 'tiles_col.png'), optimize=True)
Image.fromarray(to8(atl_m), 'RGB').save(os.path.join(OUT, 'tiles_msk.png'), optimize=True)

# ---------------------------------------------------------------- static maps
pole = half(ld('pole').astype(np.float32) / 255.0)
pg = ld('pole_glow').astype(np.float32)
pg_max = float(pg.max())
pglow = half(pg / pg_max)
vis = half(ld('vis').astype(np.float32) / 255.0)
Image.fromarray(np.stack([to8(pole), to8(pglow), to8(vis)], -1), 'RGB').save(os.path.join(OUT, 'maps.png'), optimize=True)

# ids: nearest (top-left of each 2x2 block)
own = ld('own')[::2, ::2]
bay = ld('bay_rest')[::2, ::2]
big = ld('bay_big')[::2, ::2]
Image.fromarray(np.stack([own, bay, big], -1).astype(np.uint8), 'RGB').save(os.path.join(OUT, 'labels.png'), optimize=True)

# ---------------------------------------------------------------- the bay ladder, decimated
# bay_ladder.npy is the reel's labelling at every 0.25 deg (306 x 1350x2400, 1 GB). The live show keeps the uniform
# (whole-rig) rungs at whole degrees, -34..+34, at quarter resolution, four rungs to a texel (R,G,B,A), in a 6x3 grid
# of 338x600 cells. Below ~2 deg the show uses the full-resolution carry instead (exact enough there, and the ladder's
# labelling is at its least stable near zero -- NOTES.md).
LAD = meta.get('ladder')
lad_meta = None
if LAD and LAD.get('geom_key') == meta['geom_key'] and os.path.exists(os.path.join(G, 'bay_ladder.npy')):
    L = np.load(os.path.join(G, 'bay_ladder.npy'), mmap_mode='r')
    degs = list(range(-34, 35))
    cw, ch = (W + 3) // 4, H // 4                     # 338 x 600
    cols, rows = 6, (len(degs) + 23) // 24
    atl = np.zeros((rows * ch, cols * cw, 4), np.uint8)
    for k, d in enumerate(degs):
        i = int(round((d - LAD['uni_lo']) / LAD['step']))
        cell, chan = k // 4, k % 4
        cy, cx = (cell // cols) * ch, (cell % cols) * cw
        rung = np.asarray(L[i, 1::4, 1::4])          # (600, 338)
        atl[cy:cy + ch, cx:cx + cw, chan] = rung
    Image.fromarray(atl, 'RGBA').save(os.path.join(OUT, 'ladder.png'), optimize=True)
    lad_meta = dict(deg0=degs[0], n=len(degs), cell=[cw, ch], cols=cols, size=[cols * cw, rows * ch])
else:
    print('! no usable bay ladder in the pack; the show will use the carry only')

# ---------------------------------------------------------------- skies
SKY = os.path.join(SRC, 'skies', 'proc')
PW, PH = meta['plate']
sw = a.sky_w
sh = int(round(sw * PH / PW))
names, count = [], {}
LABEL = {'night': 'Night', 'dawn': 'Dawn', 'sunrise': 'Sunrise', 'morning': 'Morning', 'midday': 'Midday',
         'afternoon': 'Afternoon', 'storm': 'Storm', 'golden': 'Golden hour', 'sunset': 'Sunset', 'dusk': 'Dusk',
         'bluehour': 'Blue hour'}
phases = [fn.split('_')[1] for fn in meta['sky_files']]
total_of = {p: phases.count(p) for p in phases}
# number each phase in day order, so "Sunset 1" comes before "Sunset 2" in the reel's cycle
for si in meta['sky_order']:
    p = phases[si]
    count[p] = count.get(p, 0) + 1
    count[(si,)] = count[p]
for i, fn in enumerate(meta['sky_files']):
    p = phases[i]
    nm = LABEL.get(p, p.title()) + (f' {count[(i,)]}' if total_of[p] > 1 else '')
    names.append(nm)
    with Image.open(os.path.join(SKY, fn)) as im:
        im.convert('RGB').resize((sw, sh), Image.LANCZOS).save(
            os.path.join(OUT, f'sky_{i:02d}.jpg'), quality=a.q, optimize=True, progressive=False)

# ---------------------------------------------------------------- preview still
reel = os.path.join(SRC, 'out', 'reel_gpu.mp4')
pv = os.path.join(OUT, 'preview.jpg')
try:
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-ss', '3', '-i', reel, '-frames:v', '1',
                    '-vf', 'scale=270:480', '-q:v', '5', pv], check=True)
except Exception as e:                       # noqa: BLE001
    print('no preview:', e)

shutil.copy(os.path.join(SRC, 'skies', 'CREDITS.md'), os.path.join(OUT, 'CREDITS.md'))

# ---------------------------------------------------------------- meta
out = dict(
    src_geom_key=meta['geom_key'], W=HW, H=HH, plate=[PW / 2.0, PH / 2.0], sky_size=[sw, sh],
    atlas=[AW, AH],
    tiles=[dict(name=t['name'], rect=t['rect'], org=t['org'], c=t['c'], side=t['side'], diag=t['diag'])
           for t in tiles],
    n_groups=n_groups,
    ramp_lo=meta['ramp_lo'], ramp_hi=meta['ramp_hi'], axis=meta['axis_mean'] / 2.0,
    ladder=lad_meta, pole_glow_max=pg_max, n_panels=meta['n_panels'], n_big=meta['n_big'],
    orders=meta['orders'],
    order_ranks=np.load(os.path.join(G, 'orders.npy')).round().astype(int).tolist(),
    order_ranks_big=np.load(os.path.join(G, 'orders_big.npy')).round().astype(int).tolist(),
    sky_files=[f'sky_{i:02d}.jpg' for i in range(len(meta['sky_files']))],
    sky_names=names, sky_order=meta['sky_order'],
    accents=meta['accents'], comps=meta['comps'], keys=meta['keys'], shadows=meta['shadows'],
    bright=meta['bright'], clusters=meta['clusters'], sign_pool=meta['sign_pool'],
)
rnd = lambda v: round(v, 5) if isinstance(v, float) else [rnd(x) for x in v] if isinstance(v, list) else v
for k in ('accents', 'comps', 'keys', 'shadows', 'bright', 'clusters', 'sign_pool'):
    out[k] = rnd(out[k])
json.dump(out, open(os.path.join(OUT, 'meta.json'), 'w'), separators=(',', ':'))

tot = 0
for fn in sorted(os.listdir(OUT)):
    s = os.path.getsize(os.path.join(OUT, fn))
    tot += s
    print(f'{fn:16s} {s / 1024:8.1f} KB')
print(f'atlas {AW}x{AH}, {len(tiles)} tiles, sky {sw}x{sh}; total {tot / 1e6:.2f} MB -> {OUT}')
