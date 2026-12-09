"""Génère les icônes PNG de l'application (sans dépendance externe).

Usage : python3 tools/make_icons.py
Dessin : fond dégradé bleu doux, anneau blanc translucide, coche blanche.
"""
import math
import os
import struct
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
TOP = (0x6A, 0xAE, 0xE0)
BOTTOM = (0x3F, 0x80, 0xBA)
CHECK = [(0.32, 0.52), (0.45, 0.645), (0.69, 0.39)]


def write_png(path, size, rgba):
    rows = b"".join(b"\x00" + rgba[y * size * 4:(y + 1) * size * 4] for y in range(size))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(rows, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def rounded_rect_sdf(px, py, half, radius):
    qx = abs(px - 0.5) - (half - radius)
    qy = abs(py - 0.5) - (half - radius)
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    return outside + min(max(qx, qy), 0.0) - radius


def cov(d, size):
    # Anticrénelage analytique : distance signée (en unités normalisées) -> couverture du pixel
    return max(0.0, min(1.0, 0.5 - d * size))


def render(size, full_bleed):
    buf = bytearray(size * size * 4)
    for y in range(size):
        v = (y + 0.5) / size
        bg = [TOP[i] + (BOTTOM[i] - TOP[i]) * v for i in range(3)]
        for x in range(size):
            u = (x + 0.5) / size
            a_bg = 1.0 if full_bleed else cov(rounded_rect_sdf(u, v, 0.5, 0.225), size)
            if a_bg <= 0:
                continue
            ring = abs(math.hypot(u - 0.5, v - 0.5) - 0.3) - 0.022
            a_ring = cov(ring, size) * 0.35
            d = min(seg_dist(u, v, *CHECK[0], *CHECK[1]), seg_dist(u, v, *CHECK[1], *CHECK[2])) - 0.048
            a_check = cov(d, size)
            a_white = a_check + a_ring * (1 - a_check)
            col = [c * (1 - a_white) + 255 * a_white for c in bg]
            i = (y * size + x) * 4
            buf[i:i + 4] = bytes((round(col[0]), round(col[1]), round(col[2]), round(a_bg * 255)))
    return bytes(buf)


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),   # plein cadre : le système applique son propre masque
        ("apple-touch-icon.png", 180, True),    # iOS arrondit lui-même les coins
    ]
    for name, size, full in jobs:
        write_png(os.path.join(OUT, name), size, render(size, full))
        print("écrit", name)


if __name__ == "__main__":
    main()
