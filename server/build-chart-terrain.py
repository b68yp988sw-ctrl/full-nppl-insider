"""Hypsometric (layer) tint + soft hill shading tiles for the 1:500,000 chart tab, built from the open
Terrarium elevation tiles (Mapzen / AWS Open Data: SRTM, GMTED, ETOPO1 etc.). Our own colour ramp; nothing is
copied from CAA charts. Output: tiles/terrain/{z}/{x}/{y}.webp for z5-z10 over the UK and Ireland."""
import io, math, os, sys, urllib.request, concurrent.futures as cf
import numpy as np
from PIL import Image
OUT = sys.argv[1]
CACHE = sys.argv[2]
W, S, E, N = -11.0, 49.4, 2.6, 61.2
FT = 3.28084
SHADE = '--shade' in sys.argv
# elevation (ft) -> colour, banded like a layer-tint aeronautical chart (cream lowland -> buff -> brown)
# v2: stepped layer tints in the manner of a 1:500,000 aeronautical chart (near-white lowland, buff to brown above
# 500 ft) with a thin darker edge where the band changes; no hill shading (the paper chart has none).
# v3: colours sampled from Christopher's photo of the paper chart (white-balanced) and matched by eye:
# pale green-cream lowland, peach/tan from 500 ft, darker browns higher. Band levels are our own choice.
STOPS = [(-1e9, (196, 226, 240)), (0, (232, 239, 221)), (500, (238, 211, 172)), (1000, (224, 189, 148)), (1500, (210, 169, 126)),
         (2000, (196, 151, 106)), (3000, (180, 133, 90)), (4000, (162, 116, 78))]

def tile_range(z):
    def tx(lon): return int((lon + 180) / 360 * 2 ** z)
    def ty(lat):
        r = math.radians(lat); return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z)
    return range(tx(W), tx(E) + 1), range(ty(N), ty(S) + 1)

def fetch(z, x, y):
    p = os.path.join(CACHE, f'{z}_{x}_{y}.png')
    if not os.path.exists(p):
        u = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
        for _ in range(3):
            try:
                d = urllib.request.urlopen(u, timeout=30).read(); open(p, 'wb').write(d); break
            except Exception:
                pass
    a = np.asarray(Image.open(p).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def elev_with_border(z, x, y):
    m = fetch(z, x, y)
    pad = np.pad(m, 1, mode='edge')
    return pad

def render(z, x, y):
    e = elev_with_border(z, x, y)
    ft = e * FT
    core = ft[1:-1, 1:-1]
    img = np.zeros(core.shape + (3,))
    band = np.zeros(core.shape, dtype=np.int8)
    for i, (lo, col) in enumerate(STOPS):
        img[core >= lo] = col; band[core >= lo] = i
    # thin edge line along each band boundary (on the higher side), like the contour edge of a layer tint
    pb = np.pad(band, 1, mode='edge')
    edge = (band > 1) & ((pb[:-2, 1:-1] < band) | (pb[2:, 1:-1] < band) | (pb[1:-1, :-2] < band) | (pb[1:-1, 2:] < band))
    sea = core < -10  # below -3 m: sea (the Fens and other low land stay land)
    img[sea] = STOPS[0][1]
    if not SHADE:
        img[edge] *= 0.88
        img[sea] = STOPS[0][1]
        d = os.path.join(OUT, str(z), str(x)); os.makedirs(d, exist_ok=True)
        Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(os.path.join(d, f'{y}.webp'), 'WEBP', quality=80, method=6)
        return
    # hill shading from the north-west, soft (so the chart stays readable)
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 0.5) / 2 ** z))))
    px = 40075016.7 * math.cos(math.radians(lat)) / (256 * 2 ** z)  # metres per pixel
    dzdx = (e[1:-1, 2:] - e[1:-1, :-2]) / (2 * px)
    dzdy = (e[2:, 1:-1] - e[:-2, 1:-1]) / (2 * px)
    ex = 2.5  # vertical exaggeration so lowland relief still shows at small scales
    slope = np.arctan(ex * np.hypot(dzdx, dzdy)); aspect = np.arctan2(dzdy, -dzdx)
    az, alt = math.radians(315), math.radians(45)
    hs = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect - math.pi / 2)
    shade = 1 + 0.55 * (hs - math.sin(alt))  # 1 on flat ground
    shade = np.clip(shade, 0.72, 1.12)
    shade[sea] = 1
    img = np.clip(img * shade[..., None], 0, 255).astype(np.uint8)
    d = os.path.join(OUT, str(z), str(x)); os.makedirs(d, exist_ok=True)
    Image.fromarray(img).save(os.path.join(d, f'{y}.webp'), 'WEBP', quality=72, method=6)

jobs = []
for z in range(5, 11):
    xs, ys = tile_range(z)
    jobs += [(z, x, y) for x in xs for y in ys]
os.makedirs(CACHE, exist_ok=True)
with cf.ThreadPoolExecutor(16) as ex:
    list(ex.map(lambda j: render(*j), jobs))
print(len(jobs), 'tiles')
