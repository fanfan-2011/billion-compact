"""Generate the billion-compact storefront icon (raster, for the plugin market).

Draws a rounded square with the brand gradient (#5b8cff -> #9b6bff) and three
converging bars that read as "long history summarised into a short one".
Outputs assets/icon-180.png (market tile) and assets/icon-512.png.
"""
import os
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "assets")
os.makedirs(OUT, exist_ok=True)

START = (0x5B, 0x8C, 0xFF)
END = (0x9B, 0x6B, 0xFF)
SS = 4  # supersampling factor


def rounded_mask(size, radius):
    big = Image.new("L", (size * SS, size * SS), 0)
    ImageDraw.Draw(big).rounded_rectangle(
        (0, 0, size * SS - 1, size * SS - 1), radius=radius * SS, fill=255
    )
    return big.resize((size, size), Image.LANCZOS)


def gradient(size):
    # Diagonal interpolation, then a soft vertical lighten towards the top.
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    t = (xx + yy) / (2.0 * (size - 1))
    t = np.clip(t, 0.0, 1.0)
    glow = np.clip(1.0 - yy / (size - 1), 0.0, 1.0) ** 2 * 0.12
    channels = []
    for i in range(3):
        base = START[i] + (END[i] - START[i]) * t
        lifted = base + (255 - base) * glow
        channels.append(np.clip(lifted, 0, 255).astype(np.uint8))
    return Image.fromarray(np.dstack(channels), "RGB")


def build(size):
    radius = int(round(size * 0.225))
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    body = gradient(size).convert("RGBA")
    body.putalpha(rounded_mask(size, radius))
    canvas.alpha_composite(body)

    bars = Image.new("RGBA", (size * SS, size * SS), (0, 0, 0, 0))
    draw = ImageDraw.Draw(bars)
    # Three converging bars centred in the tile: the whole history on top, the
    # one-paragraph summary at the bottom.
    rows = [
        (0.620, 0.345, 1.00),   # (width fraction, centre y, alpha)
        (0.440, 0.500, 0.90),
        (0.260, 0.655, 1.00),
    ]
    bar_h = int(round(size * 0.098 * SS))
    for width_f, cy_f, alpha in rows:
        w = int(round(size * width_f * SS))
        cx = size * SS / 2.0
        y = size * cy_f * SS - bar_h / 2.0
        draw.rounded_rectangle(
            (cx - w / 2.0, y, cx + w / 2.0, y + bar_h),
            radius=bar_h / 2.0,
            fill=(255, 255, 255, int(round(255 * alpha))),
        )
    canvas.alpha_composite(bars.resize((size, size), Image.LANCZOS))
    return canvas


for px in (180, 512):
    path = os.path.join(OUT, f"icon-{px}.png")
    build(px).save(path, optimize=True)
    print(f"wrote {path}")
