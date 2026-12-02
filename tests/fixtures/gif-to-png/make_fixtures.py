#!/usr/bin/env python3
"""Makes the test GIFs for tests/tools/gif-to-png.test.js that the GIF to MP4 fixtures do not cover.

    python3 tests/fixtures/gif-to-png/make_fixtures.py

Needs Python 3 with numpy, and ImageMagick 6 or 7 (convert or magick).

These GIFs are written byte by byte, with a real LZW encoder, using disposal 1 and 2,
transparency and local palettes. Their frames as browsers show them come from a small model here
(each frame drawn over the ones before it on a canvas that starts clear; disposal 2 clears the
frame's area afterwards), and expected.json says for each GIF whether ImageMagick's -coalesce
shows the same frames. It does for all of them but layers.gif, whose first frames leave part of
the canvas uncovered: browsers show it clear, ImageMagick in its background colour. The test
checks the page's PNG files against ImageMagick's frames where they agree, and against Chromium's
own frames elsewhere.

  - depths.gif: frames of exactly 2, 4, 16 and 256 colours (palette PNGs of 1, 2, 4 and 8 bits),
    then a frame whose own 256 colours sit over the 256 before it (more than 256: RGB), then one
    over an area that disposal 2 cleared (3 colours and clear: 2 bits with tRNS). Delays of 0
    and 1 hundredth (both play as 0.1 s), and a loop count of 3 (4 plays).
  - layers.gif: a picture of 576 colours built from nine 8 x 8 tiles, each with its own palette,
    all with no delay and no loop count: a "true colour" GIF, made of layers.
  - mixed.gif: frames with no delay before frames with one, as layers of the frame after them.
  - sprite.gif: a small walking figure on a clear background (disposal 2), for sprite sheets.

The other GIFs here are copies of tests/fixtures/gif-to-mp4/ files (see its make_fixtures.py):
unusual.gif, real.gif, loop3.gif, still.gif and pixel-art.gif, which ImageMagick
shows as browsers do, and cut-off.gif and damaged.gif, which only browsers read that way.

expected.json keeps, for each GIF made here and each copy that ImageMagick shows as browsers do,
its size, delays, the number of colours in each frame as browsers show it (fully clear pixels
counting as one colour) and whether a frame has clear pixels.
"""
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def lzw(indices, min_code):
    """LZW as GIF decoders read it: codes widen when the decoder's table reaches the next power."""
    clear, eoi = 1 << min_code, (1 << min_code) + 1
    out, acc, nbits = bytearray(), 0, 0
    size = min_code + 1

    def put(code):
        nonlocal acc, nbits
        acc |= code << nbits
        nbits += size
        while nbits >= 8:
            out.append(acc & 0xFF)
            acc >>= 8
            nbits -= 8

    table, nxt, sent = {}, eoi + 1, 0
    put(clear)
    w = None
    for k in indices:
        if w is None:
            w = k
            continue
        key = (w, k)
        if key in table:
            w = table[key]
            continue
        put(w)
        sent += 1
        if nxt < 4096:
            table[key] = nxt
            nxt += 1
            if nxt - 1 >= (1 << size) and sent >= 2 and size < 12:
                size += 1
        else:
            put(clear)
            table, nxt, sent, size = {}, eoi + 1, 0, min_code + 1
        w = k
    if w is not None:
        put(w)
    put(eoi)
    if nbits:
        out.append(acc & 0xFF)
    return bytes(out)


def sub_blocks(data):
    b = bytearray()
    for i in range(0, len(data), 255):
        part = data[i:i + 255]
        b.append(len(part))
        b += part
    b.append(0)
    return bytes(b)


def bits_for(n):
    b = 1
    while (1 << b) < n:
        b += 1
    return b


def pal_bytes(pal, bits):
    pal = list(pal)[:1 << bits] + [(0, 0, 0)] * ((1 << bits) - len(pal))
    return b''.join(bytes(c) for c in pal)


class Gif:
    def __init__(self, w, h, pal, loop=0):
        self.w, self.h, self.pal, self.frames = w, h, pal, []
        self.out = bytearray(b'GIF89a' + struct.pack('<HH', w, h))
        if pal:
            bits = bits_for(len(pal))
            self.out += bytes([0x80 | ((bits - 1) << 4) | (bits - 1), 0, 0]) + pal_bytes(pal, bits)
        else:
            self.out += bytes([0, 0, 0])
        if loop is not None:
            self.out += b'\x21\xff\x0bNETSCAPE2.0\x03\x01' + struct.pack('<H', loop) + b'\x00'

    def frame(self, x, y, w, h, pix, delay, disposal=1, transparent=None, local=None):
        assert len(pix) == w * h
        self.frames.append((x, y, w, h, list(pix), disposal, transparent, local or self.pal))
        self.out += b'\x21\xf9\x04' + bytes([(disposal << 2) | (1 if transparent is not None else 0)]) + struct.pack('<H', delay) + bytes([transparent or 0]) + b'\x00'
        flags, lct = 0, b''
        if local is not None:
            lb = bits_for(len(local))
            flags = 0x80 | (lb - 1)
            lct = pal_bytes(local, lb)
        mc = max(2, bits_for(max(pix) + 1))
        self.out += b'\x2c' + struct.pack('<HHHH', x, y, w, h) + bytes([flags]) + lct + bytes([mc]) + sub_blocks(lzw(pix, mc))
        return self

    def bytes(self):
        return bytes(self.out) + b'\x3b'

    def model(self):
        """The frames as browsers show them (only what these GIFs use: frames inside the canvas,
        disposal 1 and 2, a transparent index, local palettes)."""
        canvas, out = np.zeros((self.h, self.w, 4), np.uint8), []
        for x, y, w, h, pix, disposal, transparent, pal in self.frames:
            for k, v in enumerate(pix):
                if v != transparent:
                    canvas[y + k // w, x + k % w] = list(pal[v]) + [255]
            out.append(canvas.copy())
            if disposal == 2:
                canvas[y:y + h, x:x + w] = 0
        return np.array(out)


def distinct(n, seed):
    """n different colours, none of them repeated across calls with other seeds."""
    out, seen, s = [], set(), seed
    while len(out) < n:
        s = (s * 1103515245 + 12345) & 0x7fffffff
        c = ((s >> 16) & 255, (s >> 8) & 255, (s >> 3) & 255)
        if c not in seen and c not in distinct.used:
            seen.add(c)
            out.append(c)
    distinct.used |= seen
    return out


distinct.used = set()


def depths():
    W, H = 32, 16
    g = Gif(W, H, [(20, 40, 200), (250, 250, 250)], loop=3)
    g.frame(0, 0, W, H, [(x // 4 + y // 4) % 2 for y in range(H) for x in range(W)], 10)
    g.frame(0, 0, W, H, [(x // 8) % 4 for y in range(H) for x in range(W)], 0, local=distinct(4, 1))
    g.frame(0, 0, W, H, [(x // 2) % 16 for y in range(H) for x in range(W)], 1, local=distinct(16, 2))
    g.frame(0, 0, W, H, [(y * W + x) % 256 for y in range(H) for x in range(W)], 5, local=distinct(256, 3))
    g.frame(0, 0, 16, 16, list(range(256)), 20, disposal=2, local=distinct(256, 4))
    g.frame(16, 0, 16, 16, [(x + y) % 3 for y in range(16) for x in range(16)], 7, local=distinct(3, 5))
    return g


def layers():
    g = Gif(24, 24, None, loop=None)
    for t in range(9):
        tx, ty = t % 3, t // 3
        g.frame(tx * 8, ty * 8, 8, 8, list(range(64)), 0, local=distinct(64, 10 + t))
    return g


def mixed():
    W, H = 20, 10
    pal = [(255, 255, 255), (200, 30, 30), (30, 160, 60), (40, 60, 200), (240, 200, 0)]
    g = Gif(W, H, pal, loop=0)
    g.frame(0, 0, W, H, [1] * (W * H), 0)
    g.frame(5, 2, 6, 6, [3] * 36, 10)
    g.frame(0, 0, W, H, [2] * (W * H), 0)
    g.frame(9, 2, 6, 6, [4] * 36, 10)
    g.frame(0, 0, W, H, [0] * (W * H), 20)
    return g


def sprite():
    S = 16
    pal = [(0, 0, 0), (255, 214, 170), (40, 90, 200), (30, 30, 30)]
    g = Gif(S, S, pal, loop=0)
    for f in range(8):
        pix = [0] * (S * S)
        x0 = 2 + f
        for y in range(3, 13):
            for x in range(x0, x0 + 5):
                if x < S:
                    pix[y * S + x] = 1 if y < 7 else 2
        for x in range(x0, min(S, x0 + 5)):
            pix[13 * S + x] = 3 if (x + f) % 2 else 0
        g.frame(0, 0, S, S, pix, 8, disposal=2, transparent=0)
    return g


def magick(*args):
    exe = shutil.which('magick')
    return subprocess.run(([exe] if exe else ['convert']) + list(args), check=True, capture_output=True).stdout


def coalesced(path):
    """ImageMagick's frames: [(w, h, rgba)], with clear pixels as 0, 0, 0, 0, and the delays."""
    info = subprocess.run(['identify', '-format', '%W %H %T\n', path], check=True, capture_output=True, text=True).stdout.split('\n')
    info = [l.split() for l in info if l.strip()]
    W, H = int(info[0][0]), int(info[0][1])
    raw = magick(path, '-coalesce', '-depth', '8', 'rgba:-')
    n = len(raw) // (W * H * 4)
    frames = np.frombuffer(raw, np.uint8).reshape(n, H, W, 4).copy()
    frames[frames[..., 3] == 0] = 0
    return W, H, frames, [int(x[2]) for x in info]


def main():
    made = {'depths.gif': depths(), 'layers.gif': layers(), 'mixed.gif': mixed(), 'sprite.gif': sprite()}
    models = {}
    for name, gif in made.items():
        with open(os.path.join(HERE, name), 'wb') as f:
            f.write(gif.bytes())
        models[name] = gif.model()
    expected = {}
    for name in ['depths.gif', 'layers.gif', 'mixed.gif', 'sprite.gif', 'unusual.gif', 'real.gif', 'loop3.gif', 'still.gif', 'pixel-art.gif']:
        W, H, frames, delays = coalesced(os.path.join(HERE, name))
        im = True
        if name in models:
            im = bool(models[name].shape == frames.shape and (models[name] == frames).all())
            frames = models[name]
        counts = []
        for fr in frames:
            px = np.ascontiguousarray(fr).reshape(-1, 4)
            counts.append(int(len(np.unique(px.view(np.uint32)))))
        expected[name] = {
            'width': W, 'height': H, 'frames': len(frames), 'delays': delays,
            'durations': [100 if d <= 1 else d * 10 for d in delays],
            'colours': counts, 'clear': [bool((fr[..., 3] == 0).any()) for fr in frames], 'imagemagick': im,
            'sha256': hashlib.sha256(open(os.path.join(HERE, name), 'rb').read()).hexdigest(),
        }
    with open(os.path.join(HERE, 'expected.json'), 'w') as f:
        json.dump(expected, f, indent=1)
    for k, v in expected.items():
        print(k, v['width'], 'x', v['height'], v['frames'], 'frames, colours', v['colours'][:12], 'delays', v['delays'][:12], 'ImageMagick as browsers:', v['imagemagick'])


if __name__ == '__main__':
    sys.exit(main())
