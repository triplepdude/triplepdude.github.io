#!/usr/bin/env python3
"""Checks the files that tests/tools/gif-to-png.test.js saved from the page, with code that shares
nothing with the page: Pillow decodes every PNG, animated PNG and sprite sheet, and their pixels
are compared with ImageMagick's -coalesce of the GIF (or with frames given as raw RGBA, for GIFs
that only browsers read as browsers do). Pixels that are fully clear count as equal whatever
colour they carry.

    python3 verify.py <job.json>

job: {"ref": "<gif>" | {"raw": "<file>", "width": W, "height": H}, "checks": [check, ...]}
  {"kind": "png", "file": f, "frame": i}                        one PNG against frame i
  {"kind": "apng", "file": f, "frames": [i, ...]}               every frame of an animated PNG
  {"kind": "sheet", "file": f, "json": j, "frames": [i, ...]}   a sprite sheet and its JSON
Prints a JSON list with one result for each check.
"""
import json
import shutil
import struct
import subprocess
import sys
import zlib

import numpy as np
from PIL import Image


def magick(*args):
    exe = shutil.which('magick')
    return subprocess.run(([exe] if exe else ['convert']) + list(args), check=True, capture_output=True).stdout


def clear_zero(a):
    a = a.copy()
    a[a[..., 3] == 0] = 0
    return a


def reference(ref):
    if isinstance(ref, dict):
        w, h = ref['width'], ref['height']
        raw = open(ref['raw'], 'rb').read()
        return clear_zero(np.frombuffer(raw, np.uint8).reshape(-1, h, w, 4))
    first = subprocess.run(['identify', '-format', '%W %H\n', ref], check=True, capture_output=True, text=True).stdout.split('\n')[0].split()
    w, h = int(first[0]), int(first[1])
    raw = magick(ref, '-coalesce', '-depth', '8', 'rgba:-')
    return clear_zero(np.frombuffer(raw, np.uint8).reshape(-1, h, w, 4))


def chunks(path):
    """The PNG's chunks as (type, data), after checking the signature and every CRC."""
    b = open(path, 'rb').read()
    assert b[:8] == b'\x89PNG\r\n\x1a\n', 'PNG signature'
    out, p = [], 8
    while p < len(b):
        n = struct.unpack('>I', b[p:p + 4])[0]
        t = b[p + 4:p + 8]
        crc = struct.unpack('>I', b[p + 8 + n:p + 12 + n])[0]
        assert zlib.crc32(b[p + 4:p + 8 + n]) & 0xffffffff == crc, 'CRC of ' + t.decode('latin1')
        out.append((t.decode('latin1'), b[p + 8:p + 8 + n]))
        p += 12 + n
    assert out[-1][0] == 'IEND' and p == len(b), 'ends with IEND'
    return out


def ihdr(cs):
    w, h, depth, ctype = struct.unpack('>IIBB', cs[0][1][:10])
    return w, h, depth, ctype


def rgba(im):
    return clear_zero(np.array(im.convert('RGBA')))


def first_difference(got, want):
    if got.shape != want.shape:
        return 'size %s, expected %s' % (got.shape[1::-1], want.shape[1::-1])
    diff = np.argwhere((got != want).any(axis=2))
    if not len(diff):
        return None
    y, x = diff[0]
    return '%d pixels differ, the first at %d,%d: %s, expected %s' % (len(diff), x, y, got[y, x].tolist(), want[y, x].tolist())


def check_png(c, ref):
    cs = chunks(c['file'])
    w, h, depth, ctype = ihdr(cs)
    im = Image.open(c['file'])
    im.load()
    bad = first_difference(rgba(im), ref[c['frame']])
    return {'ok': bad is None, 'problem': bad, 'size': [w, h], 'type': ctype, 'depth': depth,
            'chunks': [t for t, _ in cs], 'animated': any(t == 'acTL' for t, _ in cs)}


def check_apng(c, ref):
    cs = chunks(c['file'])
    w, h, depth, ctype = ihdr(cs)
    im = Image.open(c['file'])
    problems, durations = [], []
    frames = c['frames']
    n = getattr(im, 'n_frames', 1)
    if n != len(frames):
        problems.append('%d frames, expected %d' % (n, len(frames)))
    for k in range(min(n, len(frames))):
        im.seek(k)
        durations.append(im.info.get('duration'))
        bad = first_difference(rgba(im), ref[frames[k]])
        if bad:
            problems.append('frame %d: %s' % (k + 1, bad))
    return {'ok': not problems, 'problem': '; '.join(problems[:4]) or None, 'size': [w, h], 'type': ctype, 'depth': depth,
            'frames': n, 'durations': durations, 'loop': im.info.get('loop')}


def check_sheet(c, ref):
    cs = chunks(c['file'])
    w, h, depth, ctype = ihdr(cs)
    sheet = rgba(Image.open(c['file']))
    data = json.load(open(c['json']))
    problems, used = [], np.zeros(sheet.shape[:2], bool)
    frames = data['frames']
    keys = [str(k) for k in range(len(c['frames']))]
    if list(frames.keys()) != keys:
        problems.append('frame names %s' % list(frames.keys())[:5])
    durations = []
    for k, i in enumerate(c['frames']):
        f = frames.get(str(k))
        if not f:
            continue
        r = f['frame']
        durations.append(f.get('duration'))
        part = sheet[r['y']:r['y'] + r['h'], r['x']:r['x'] + r['w']]
        bad = first_difference(part, ref[i])
        if bad:
            problems.append('frame %d at %d,%d: %s' % (k, r['x'], r['y'], bad))
        used[r['y']:r['y'] + r['h'], r['x']:r['x'] + r['w']] = True
        if f.get('sourceSize') != {'w': r['w'], 'h': r['h']} or f.get('spriteSourceSize') != {'x': 0, 'y': 0, 'w': r['w'], 'h': r['h']} or f.get('trimmed') or f.get('rotated'):
            problems.append('frame %d: sizes or flags' % k)
    if (sheet[~used] != 0).any():
        problems.append('%d pixels outside the frames are not clear' % int((sheet[~used] != 0).any(axis=1).sum()))
    meta = data.get('meta', {})
    if meta.get('size') != {'w': w, 'h': h}:
        problems.append('meta.size %s, the PNG is %dx%d' % (meta.get('size'), w, h))
    return {'ok': not problems, 'problem': '; '.join(problems[:4]) or None, 'size': [w, h], 'type': ctype, 'depth': depth,
            'durations': durations, 'meta': meta, 'animations': data.get('animations')}


def main():
    job = json.load(open(sys.argv[1]))
    ref = reference(job['ref'])
    out = []
    for c in job['checks']:
        try:
            out.append({'png': check_png, 'apng': check_apng, 'sheet': check_sheet}[c['kind']](c, ref))
        except Exception as e:  # a file that cannot be read is a failed check, not a crash
            out.append({'ok': False, 'problem': '%s: %s' % (type(e).__name__, e)})
    json.dump({'frames': int(ref.shape[0]), 'results': out}, sys.stdout)


if __name__ == '__main__':
    main()
