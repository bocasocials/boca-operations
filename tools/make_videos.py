"""Render short vertical sample videos (no audio) for the approval prototype."""
import math, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, FPS, SECS = 540, 960, 24, 6
BLACK = "/usr/share/fonts/opentype/inter/InterDisplay-Black.otf"
SEMI = "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"

VIDEOS = [
    ("bigjoe-burger", "#d7261e", "#2a0806", ["THE CRUNCH", "YOU CAN", "HEAR"], "@bigjoe"),
    ("lemondaddy-pour", "#f7d417", "#ff6a00", ["POUR", "IT", "UP"], "@lemondaddy"),
    ("ladylegal-attorney", "#e8508d", "#3d0c27", ["MEET", "YOUR", "ATTORNEY"], "@ladylegal"),
    ("justicelegal-teaser", "#2a2f8f", "#0a0c2a", ["THEY", "WON.", "HERE'S HOW"], "@justicelegal"),
    ("reservejet-cabin", "#5d8fb8", "#0e1c28", ["INSIDE", "THE", "CABIN"], "@reservejet"),
    ("dawn-routine", "#ff9e7a", "#4a2240", ["6:00 AM", "MORNING", "ROUTINE"], "@dawn"),
]

def hex2rgb(h):
    h = h.lstrip("#"); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def gradient(c0, c1):
    a, b = hex2rgb(c0), hex2rgb(c1)
    g = Image.new("RGB", (1, H))
    for y in range(H):
        t = y / (H - 1)
        g.putpixel((0, y), tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3)))
    return g.resize((W, H))

def blob(r, color, alpha):
    im = Image.new("RGBA", (r * 2 + 80, r * 2 + 80), (0, 0, 0, 0))
    ImageDraw.Draw(im).ellipse((40, 40, 40 + 2 * r, 40 + 2 * r), fill=hex2rgb(color) + (alpha,))
    return im.filter(ImageFilter.GaussianBlur(18))

def ease(t):
    t = max(0.0, min(1.0, t)); return 1 - (1 - t) ** 3

def render(name, c0, c1, words, handle, outdir):
    bg = gradient(c0, c1)
    b1, b2 = blob(230, c0, 150), blob(150, "#ffffff", 40)
    size = 92
    while max(ImageFont.truetype(BLACK, size).getlength(w) for w in words) > W - 80: size -= 2
    big = ImageFont.truetype(BLACK, size)
    lh = int(size * 1.06)
    small = ImageFont.truetype(SEMI, 24)
    tag = ImageFont.truetype(SEMI, 18)
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "27",
           "-pix_fmt", "yuv420p", "-movflags", "+faststart", f"{outdir}/{name}.mp4"]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    n = FPS * SECS
    for f in range(n):
        t = f / FPS
        fr = bg.copy().convert("RGBA")
        fr.alpha_composite(b1, (int(-120 + 60 * math.sin(t * 0.9)), int(120 + 80 * math.cos(t * 0.7))))
        fr.alpha_composite(b2, (int(330 + 40 * math.cos(t * 1.1)), int(420 + 60 * math.sin(t * 0.8))))
        d = ImageDraw.Draw(fr)
        y0 = H - 140 - lh * len(words)
        for k, w in enumerate(words):
            st = 0.35 + k * 0.45
            e = ease((t - st) / 0.45)
            if e <= 0: continue
            col = (230, 255, 0) if k == len(words) - 1 else (255, 255, 255)
            dy = int((1 - e) * 60)
            layer = Image.new("RGBA", (W, lh + 30), (0, 0, 0, 0))
            ImageDraw.Draw(layer).text((40, 6), w, font=big, fill=col + (int(255 * e),))
            fr.alpha_composite(layer, (0, y0 + k * lh + dy))
        d.rounded_rectangle((24, 24, 24 + 32 + int(tag.getlength("SAMPLE VIDEO")), 58), radius=17, fill=(0, 0, 0, 120))
        d.text((40, 30), "SAMPLE VIDEO", font=tag, fill=(255, 255, 255, 220))
        d.text((40, H - 90), handle, font=small, fill=(255, 255, 255, 230))
        d.rounded_rectangle((40, H - 52, 40 + int((W - 80) * 0.6), H - 44), radius=4, fill=(255, 255, 255, 110))
        p.stdin.write(fr.convert("RGB").tobytes())
    p.stdin.close(); p.wait()

if __name__ == "__main__":
    out = sys.argv[1]
    for v in VIDEOS:
        render(*v, out)
        print("ok", v[0])
