const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { devices } = require('playwright');

// Every file the page saves is checked by code that shares nothing with it: PNG, APNG and ZIP files
// are parsed here (chunks, CRCs, IHDR, acTL and fcTL), and tests/fixtures/gif-to-png/verify.py
// decodes each PNG, animated PNG and sprite sheet with Pillow and compares its pixels with
// ImageMagick's -coalesce of the GIF (for cut-off.gif and damaged.gif, which only browsers read
// that way, with the frames of Chromium's own ImageDecoder). Chromium's ImageDecoder also plays
// the animated PNGs back. The test GIFs are described in tests/fixtures/gif-to-png/make_fixtures.py.
module.exports = async ({ page, open, assert, fixtures, url }) => {
  const exp = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));
  const fx = f => path.join(fixtures, f);
  const read = f => fs.readFileSync(fx(f));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gif-to-png-test-'));
  const browser = page.context().browser();
  try {
    await run();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  async function run() {
    let tools = true;
    try {
      execFileSync('python3', ['-c', 'import numpy, PIL'], { stdio: 'ignore' });
      try { execFileSync('magick', ['-version'], { stdio: 'ignore' }); } catch (e) { execFileSync('convert', ['-version'], { stdio: 'ignore' }); }
    } catch (e) { tools = false; }
    if (!tools) console.log('  (gif-to-png: Pillow, numpy or ImageMagick is missing: files are checked by parsing and in Chromium only)');
    let saved = 0;
    const keep = (buf, name) => { const p = path.join(tmp, `${++saved}-${name}`); fs.writeFileSync(p, buf); return p; };
    // verify.py on files saved from the page; ref is a fixture GIF or { raw, width, height }.
    const verify = (ref, checks) => {
      if (!tools) return null;
      const job = keep(Buffer.from(JSON.stringify({ ref: typeof ref === 'string' ? fx(ref) : ref, checks })), 'job.json');
      return JSON.parse(execFileSync('python3', [fx('verify.py'), job], { maxBuffer: 64 << 20 }).toString());
    };
    const allOk = (v, label) => {
      if (!v) return;
      v.results.forEach((r, i) => assert.ok(r.ok, `${label}, check ${i + 1}: ${r.problem}`));
    };

    // ---------- Reading PNG and ZIP files ----------
    function chunks(buf) {
      assert.equal(buf.toString('hex', 0, 8), '89504e470d0a1a0a', 'PNG signature');
      const out = [];
      for (let p = 8; p < buf.length;) {
        const n = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
        assert.ok(p + 12 + n <= buf.length, `${type} fits`);
        if (zlib.crc32) assert.equal(buf.readUInt32BE(p + 8 + n), zlib.crc32(buf.subarray(p + 4, p + 8 + n)) >>> 0, `CRC of ${type}`);
        out.push({ type, data: buf.subarray(p + 8, p + 8 + n) });
        p += 12 + n;
      }
      assert.equal(out[out.length - 1].type, 'IEND');
      return out;
    }
    function ihdr(buf) {
      const c = chunks(buf)[0];
      assert.equal(c.type, 'IHDR');
      return { w: c.data.readUInt32BE(0), h: c.data.readUInt32BE(4), depth: c.data[8], type: c.data[9] };
    }
    // An animated PNG's control chunks, with their order checked against the PNG standard.
    function apng(buf) {
      const cs = chunks(buf), names = cs.map(c => c.type);
      const ac = cs.find(c => c.type === 'acTL');
      assert.ok(ac, 'acTL');
      assert.ok(names.indexOf('acTL') < names.indexOf('IDAT'), 'acTL before IDAT');
      const fc = [];
      let seq = 0;
      for (const c of cs) {
        if (c.type === 'fcTL') {
          assert.equal(c.data.readUInt32BE(0), seq++, 'sequence numbers in order');
          fc.push({ w: c.data.readUInt32BE(4), h: c.data.readUInt32BE(8), x: c.data.readUInt32BE(12), y: c.data.readUInt32BE(16), num: c.data.readUInt16BE(20), den: c.data.readUInt16BE(22), dispose: c.data[24], blend: c.data[25] });
        } else if (c.type === 'fdAT') {
          assert.equal(c.data.readUInt32BE(0), seq++, 'sequence numbers in order');
          assert.ok(c.data.length > 4, 'fdAT holds data');
        }
      }
      assert.equal(names.indexOf('fcTL'), names.indexOf('IDAT') - 1, 'the first frame is the default image');
      const head = ihdr(buf);
      assert.deepEqual([fc[0].w, fc[0].h, fc[0].x, fc[0].y], [head.w, head.h, 0, 0], 'the first frame covers the canvas');
      fc.forEach((f, i) => assert.ok(f.x + f.w <= head.w && f.y + f.h <= head.h && f.w > 0 && f.h > 0, `frame ${i + 1} lies on the canvas`));
      return { frames: ac.data.readUInt32BE(0), plays: ac.data.readUInt32BE(4), fc, ms: fc.map(f => f.num * 1000 / (f.den || 100)), ...head };
    }
    function parseZip(buf) {
      const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      assert.ok(eocd >= 0, 'ZIP end record');
      const n = buf.readUInt16LE(eocd + 10);
      let p = buf.readUInt32LE(eocd + 16);
      const out = [];
      for (let i = 0; i < n; i++) {
        assert.equal(buf.readUInt32LE(p), 0x02014b50, 'central directory entry');
        const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        let data = buf.subarray(dataAt, dataAt + size);
        if (method === 8) data = zlib.inflateRawSync(data);
        if (zlib.crc32) assert.equal(crc >>> 0, zlib.crc32(data) >>> 0, `${name}: CRC`);
        out.push({ name, method, data });
        p += 46 + nameLen + extra + comment;
      }
      return out;
    }
    // The palette depth (or RGB / RGBA) that a frame of these colours must get.
    const want = (colours, clear) => (colours <= 256 ? { type: 3, depth: colours <= 2 ? 1 : colours <= 4 ? 2 : colours <= 16 ? 4 : 8 } : { type: clear ? 6 : 2, depth: 8 });
    const kindOf = h => [h.type, h.depth];

    // ---------- Page helpers ----------
    const text = (sel, p = page) => p.textContent(sel);
    const state = (p = page) => p.evaluate(() => {
      const q = s => document.querySelector(s);
      return {
        info: q('#g2p-info').textContent, notes: q('#g2p-notes').hidden ? '' : q('#g2p-notes').textContent, caption: q('#g2p-caption').textContent,
        summary: q('#g2p-summary').textContent, save: q('#g2p-save').textContent, saveDisabled: q('#g2p-save').disabled, status: q('#g2p-status').textContent,
        error: q('#g2p-error').textContent, fileError: q('#g2p-file-error').textContent, result: q('#g2p-result').hidden ? null : q('#g2p-result-text').textContent,
        cells: [...document.querySelectorAll('.g2p-cell')].length, layers: q('#g2p-layers-row').hidden ? null : q('#g2p-layers').checked,
      };
    });
    async function load(file, p = page) {
      const item = typeof file === 'string' ? { name: path.basename(file), mimeType: 'image/gif', buffer: read(file) } : file;
      const before = await p.evaluate(() => [document.querySelector('#g2p-name').textContent, document.querySelector('#g2p-status').textContent]);
      await p.setInputFiles('#g2p-file', item);
      await p.waitForFunction(({ name, before }) => {
        const q = s => document.querySelector(s);
        if (q('#g2p-file-error').textContent) return true;
        return q('#g2p-name').textContent === name && q('#g2p-reading').hidden && !q('#g2p-work').hidden && q('#g2p-status').textContent !== before[1];
      }, { name: item.name, before }, { timeout: 60000 });
    }
    // The choices are labels with a radio button hidden inside, pressed as a visitor presses them
    // (tapped on a phone).
    const touchPages = new WeakSet();
    const choose = async (name, value, p) => {
      const radio = `input[name="${name}"][value="${value}"]`;
      if (await p.isChecked(radio)) return;
      if (touchPages.has(p)) await p.tap(`label:has(${radio})`);
      else await p.click(`label:has(${radio})`);
      assert.ok(await p.isChecked(radio), `${name} ${value} is chosen`);
    };
    const pick = (value, p = page) => choose('g2p-pick', value, p);
    const saveAs = (value, p = page) => choose('g2p-as', value, p);
    let downloads = 0;
    page.on('download', () => downloads++);
    // Presses Save and returns the file it downloads; a save that ends with a message and no file
    // fails at once with that message.
    async function save(p = page) {
      const dlp = p.waitForEvent('download', { timeout: 120000 });
      dlp.catch(() => {});
      await p.click('#g2p-save');
      const ended = p.waitForFunction(() => document.querySelector('#g2p-cancel').hidden && document.querySelector('#g2p-error').textContent, null, { timeout: 120000 }).then(() => null);
      ended.catch(() => {});
      let dl = await Promise.race([dlp, ended]);
      if (!dl) dl = await Promise.race([dlp, new Promise(r => setTimeout(r, 5000, null))]);
      if (!dl) throw new Error(`Save gave no file: ${await text('#g2p-error', p)}`);
      await p.waitForFunction(() => document.querySelector('#g2p-cancel').hidden);
      return { name: dl.suggestedFilename(), buf: fs.readFileSync(await dl.path()) };
    }
    const b64 = f => read(f).toString('base64');
    // Chromium's own frames of a GIF (ImageDecoder), as one raw RGBA file for verify.py.
    async function chromiumFrames(name, p = page) {
      const r = await p.evaluate(async data => {
        const dec = new ImageDecoder({ data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), type: 'image/gif', colorSpaceConversion: 'none' });
        await dec.tracks.ready;
        await dec.completed.catch(() => {});
        const parts = [];
        let w = 0, h = 0;
        for (let i = 0; i < dec.tracks.selectedTrack.frameCount; i++) {
          let vf;
          try { vf = (await dec.decode({ frameIndex: i, completeFramesOnly: true })).image; } catch (e) { break; }
          w = vf.displayWidth; h = vf.displayHeight;
          const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(vf, 0, 0);
          vf.close();
          parts.push(g.getImageData(0, 0, w, h).data);
        }
        dec.close();
        let s = '';
        for (const d of parts) for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
        return { w, h, n: parts.length, data: btoa(s) };
      }, b64(name));
      return { raw: keep(Buffer.from(r.data, 'base64'), name + '.rgba'), width: r.w, height: r.h, n: r.n };
    }
    // Plays an animated PNG in Chromium's ImageDecoder: frame count, repeats and durations in ms.
    const playApng = (buf, p = page) => p.evaluate(async data => {
      const dec = new ImageDecoder({ data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), type: 'image/png' });
      await dec.tracks.ready;
      await dec.completed;
      const t = dec.tracks.selectedTrack, ms = [];
      for (let i = 0; i < t.frameCount; i++) {
        const r = await dec.decode({ frameIndex: i });
        ms.push(Math.round(r.image.duration / 1000));
        r.image.close();
      }
      const out = { animated: t.animated, frames: t.frameCount, repeats: t.repetitionCount === Infinity ? 'Infinity' : t.repetitionCount, ms };
      dec.close();
      return out;
    }, buf.toString('base64'));

    // What a screen reader hears: each new text of a live region (role status or alert, or
    // aria-live) that is not hidden. A message must be heard once, not once per region.
    const listen = p => p.evaluate(() => {
      window.heard = [];
      const seen = new WeakMap();
      new MutationObserver(() => {
        document.querySelectorAll('[role="status"], [role="alert"], [aria-live]').forEach(el => {
          const t = el.textContent;
          if (t && seen.get(el) !== t && !el.closest('[hidden]')) window.heard.push(t);
          seen.set(el, t);
        });
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const heardOnce = async (msg, p = page) => {
      const h = await p.evaluate(() => window.heard.splice(0));
      assert.equal(h.filter(t => t.includes(msg)).length, 1, `heard once: ${msg} (heard: ${JSON.stringify(h)})`);
    };

    // ---------- As served ----------
    const requests = [];
    page.on('request', r => requests.push(r.url()));
    await open();
    await listen(page);
    assert.ok(await page.isVisible('#g2p-open'));
    assert.ok(await page.isHidden('#g2p-work'));
    assert.equal(await page.getAttribute('#g2p-file', 'accept'), 'image/gif,.gif');
    assert.equal(await text('#g2p-drop-hint'), 'Animated or still, of any size. It is read on this device and never uploaded.');
    assert.ok(!requests.some(u => /gif-frames|png-kit|zip\.js|omggif/.test(u)), 'no reader or writer is loaded before a GIF is chosen');

    // ---------- Files that are not GIFs, or GIFs without a picture ----------
    const refuse = async (file, re) => {
      await page.evaluate(() => { document.querySelector('#g2p-file-error').textContent = ''; });
      await page.setInputFiles('#g2p-file', file);
      await page.waitForFunction(() => document.querySelector('#g2p-file-error').textContent);
      const msg = await text('#g2p-file-error');
      assert.match(msg, re);
      assert.equal(await page.getAttribute('#g2p-open', 'aria-describedby'), 'g2p-file-error g2p-drop-hint');
      assert.equal(await page.getAttribute('#g2p-file-error', 'aria-live'), 'polite', 'file messages are polite');
      await heardOnce(msg);
      return msg;
    };
    const pngBytes = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(40)]);
    assert.equal(await refuse({ name: 'photo.gif', mimeType: 'image/gif', buffer: pngBytes }, /./), 'photo.gif is already a PNG image, not a GIF.');
    assert.ok(await page.isHidden('#g2p-work'));
    assert.equal(await refuse({ name: 'empty.gif', mimeType: 'image/gif', buffer: Buffer.alloc(0) }, /./), 'empty.gif is empty (0 bytes).');
    assert.equal(await refuse({ name: 'clip.gif', mimeType: 'image/gif', buffer: Buffer.concat([Buffer.from('0000001c66747970', 'hex'), Buffer.from('isom'), Buffer.alloc(40)]) }, /./), 'clip.gif is a video, not a GIF. To make a GIF from it, use Video to GIF.');
    assert.equal(await refuse({ name: 'notes.gif', mimeType: 'image/gif', buffer: Buffer.from('These are notes, not a picture.\n') }, /./), 'notes.gif is a text file, not a GIF. Choose a .gif file.');
    assert.equal(await refuse({ name: 'head.gif', mimeType: 'image/gif', buffer: read('still.gif').subarray(0, 30) }, /./), 'head.gif is a GIF with no picture that can be read: the file stops before its first whole frame.');
    const huge = Buffer.from(read('still.gif'));
    huge.writeUInt16LE(10000, 6);
    huge.writeUInt16LE(6000, 8);
    assert.equal(await refuse({ name: 'poster.gif', mimeType: 'image/gif', buffer: huge }, /./), 'poster.gif is 10,000 × 6,000 pixels, too large to open in a browser.');
    assert.ok(!requests.some(u => u.includes('omggif')), 'omggif is not loaded where the browser has ImageDecoder');
    // A GIF whose only frame is damaged opens nothing, and says why. (ImageDecoder refuses the
    // frame, and omggif, loaded for that, refuses it too.)
    const broken = Buffer.from(read('still.gif'));
    const sub = 13 + 12 + 10 + 1;
    assert.equal(broken[13 + 12], 0x2c, 'still.gif: the image descriptor follows the palette');
    broken.fill(0xff, sub + 1, sub + 1 + broken[sub]);
    assert.equal(await refuse({ name: 'broken.gif', mimeType: 'image/gif', buffer: broken }, /./), 'broken.gif: its first frame is damaged, so there is nothing to save.');
    assert.ok(await page.isHidden('#g2p-work'), 'nothing to show');
    assert.ok(requests.some(u => u.endsWith('/assets/js/gif-frames.js')) && requests.some(u => u.endsWith('/assets/js/png-kit.js')), 'the reader and writer load once a file is chosen');

    // ---------- A GIF of many kinds of frame: every frame as PNG files in a ZIP ----------
    const U = exp['unusual.gif'];
    await load('unusual.gif');
    assert.equal(await text('#g2p-file-error'), '', 'a GIF clears the earlier message');
    assert.equal(await page.getAttribute('#g2p-open', 'aria-describedby'), 'g2p-drop-hint');
    let s = await state();
    assert.equal(s.info, '2.5 KB · 101 × 75 px · 17 frames · 1.49 s · loops forever');
    assert.equal(s.status, 'unusual.gif: 101 × 75 pixels, 17 frames, 1.49 seconds, loops forever.');
    assert.equal(s.caption, 'Frame 1 of 17 · at 0.00 s · shows for 0.10 s');
    assert.equal(s.layers, false, 'frames with no delay between others: the choice to merge them is offered, not made');
    assert.equal(await text('#g2p-layers-hint'), '2 frames have a delay of 0. Browsers show each for 0.1 s; the GIF standard says to go straight on, which makes such a frame a layer under the next one.');
    assert.equal(s.save, 'Save 17 PNGs (ZIP)');
    assert.equal(s.summary, '17 PNG files of 101 × 75 px (frames 1–17) in unusual-frames.zip, with a JSON file of each frame’s time.');
    assert.equal(await page.getAttribute('#g2p-strip', 'role'), 'listbox');
    const cell5 = await page.evaluate(() => { const c = document.querySelector('.g2p-cell[data-k="4"]'); return [c.getAttribute('aria-label'), c.getAttribute('aria-selected'), c.getAttribute('aria-setsize'), c.textContent]; });
    const order = await page.$$eval('.g2p-cell', c => c.map(x => Number(x.dataset.k)));
    assert.deepEqual(order, [...order].sort((x, y) => x - y), 'cells in the order of their frames');
    assert.deepEqual(cell5, ['Frame 5, at 0.27 s, for 0.10 s', 'true', '17', '5 at 0.27 s for 0.10 s'], 'each cell: number, time and delay');
    const z1 = await save();
    assert.equal(z1.name, 'unusual-frames.zip');
    const zip1 = parseZip(z1.buf);
    const names17 = Array.from({ length: 17 }, (_, i) => `unusual-frame-${String(i + 1).padStart(3, '0')}.png`);
    assert.deepEqual(zip1.map(z => z.name), [...names17, 'unusual-frames.json']);
    assert.ok(zip1.slice(0, 17).every(z => z.method === 0), 'PNG files are stored, not compressed again');
    const times = JSON.parse(zip1[17].data.toString('utf8'));
    let at = 0;
    assert.deepEqual(times, {
      gif: 'unusual.gif', width: 101, height: 75, plays: 'forever',
      frames: U.durations.map((d, i) => { const f = { file: names17[i], frame: i + 1, start: at, duration: d }; at += d; return f; }),
    }, 'the JSON lists each frame with its time as browsers play it');
    assert.deepEqual(U.durations, [100, 50, 20, 100, 100, 30, 100, 40, 40, 40, 40, 40, 60, 60, 500, 70, 100], 'delays of 0 and 1 hundredth play as 0.1 s');
    zip1.slice(0, 17).forEach((z, i) => assert.deepEqual(kindOf(ihdr(z.data)), kindOf(want(U.colours[i], U.clear[i])), `${z.name}: the smallest exact PNG for ${U.colours[i]} colours`));
    allOk(verify('unusual.gif', zip1.slice(0, 17).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'unusual.gif frames');
    s = await state();
    assert.match(s.status, /^Saved unusual-frames\.zip: 17 PNG files and their times, [\d.]+ KB\.$/);
    assert.match(s.result, /^unusual-frames\.zip · 17 PNG files and unusual-frames\.json · [\d.]+ KB · 2 palette PNGs of 1 bit a pixel, 4 palette PNGs of 2 bits a pixel, 11 palette PNGs of 4 bits a pixel$/);
    // Save again with nothing changed: the same file, without making it again.
    await page.waitForTimeout(1600);
    const z1b = await save();
    assert.ok(z1b.buf.equals(z1.buf), 'saving again gives the same ZIP');
    assert.equal(await text('#g2p-status'), 'Downloading unusual-frames.zip again.');

    // ---------- One frame, with the keyboard ----------
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press('Shift+Tab');
      reached = await page.evaluate(() => document.activeElement.id === 'g2p-strip');
    }
    assert.ok(reached, 'the strip can be reached with the keyboard');
    assert.ok(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'with a visible focus ring');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    s = await state();
    assert.equal(s.caption, 'Frame 5 of 17 · at 0.27 s · shows for 0.10 s (the file says 0.00 s)');
    assert.equal(await text('#g2p-pick-one'), 'The frame shown (5)', 'the choice names the frame shown, before it is chosen');
    assert.equal(await page.evaluate(() => document.getElementById(document.querySelector('#g2p-strip').getAttribute('aria-activedescendant')).getAttribute('aria-label')), 'Frame 5, at 0.27 s, for 0.10 s', 'the list box names the frame shown');
    assert.match(s.result, /^unusual-frames\.zip /, 'with Every frame, the frame shown is not a choice: the saved ZIP stays');
    await page.keyboard.press('End');
    assert.match((await state()).caption, /^Frame 17 of 17 · at 1\.39 s/);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await pick('one');
    s = await state();
    assert.equal(s.result, null, 'a changed choice hides the file made for the old one');
    assert.equal(s.save, 'Save PNG');
    assert.equal(s.summary, 'Frame 5 as unusual-frame-005.png, 101 × 75 px.');
    assert.equal(await text('#g2p-pick-one'), 'The frame shown (5)');
    const one = await save();
    assert.equal(one.name, 'unusual-frame-005.png');
    assert.deepEqual(kindOf(ihdr(one.buf)), kindOf(want(U.colours[4], U.clear[4])));
    allOk(verify('unusual.gif', [{ kind: 'png', file: keep(one.buf, one.name), frame: 4 }]), 'frame 5');
    assert.match(await text('#g2p-status'), /^Saved unusual-frame-005\.png: 101 × 75 pixels, [\d,]+ bytes, a palette PNG of 4 bits a pixel\.$/);
    // Copy image puts the same PNG on the clipboard.
    await page.click('#g2p-result-actions button:has-text("Copy image")');
    await page.waitForFunction(() => /Copied/.test(document.querySelector('#g2p-result-actions').textContent));
    const clip = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const b = await items[0].getType('image/png');
      return btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer())));
    });
    // Chromium writes the image to the clipboard afresh, so its pixels are compared, not its bytes.
    allOk(verify('unusual.gif', [{ kind: 'png', file: keep(Buffer.from(clip, 'base64'), 'clip.png'), frame: 4 }]), 'Copy image');
    // Showing another frame drops the PNG of frame 5, so that Download again and Copy image never
    // give a frame other than the one chosen.
    await page.focus('#g2p-strip');
    await page.keyboard.press('ArrowRight');
    assert.equal((await state()).result, null, 'the PNG of frame 5 goes when frame 6 is shown');
    assert.equal(await text('#g2p-pick-one'), 'The frame shown (6)', 'the choice follows the frame shown');
    await page.click('#g2p-next');
    assert.deepEqual([await text('#g2p-pick-one'), (await state()).summary], ['The frame shown (7)', 'Frame 7 as unusual-frame-007.png, 101 × 75 px.'], 'Next: the choice names frame 7, as Save does');
    await page.click('#g2p-prev');
    await page.focus('#g2p-strip');
    await page.keyboard.press('ArrowLeft');
    // Space plays from the frame shown, and pausing keeps the frame it stopped on.
    await page.focus('#g2p-strip');
    await page.keyboard.press(' ');
    assert.equal(await page.getAttribute('#g2p-play', 'aria-pressed'), 'true');
    await page.waitForFunction(() => !/^Frame 5 /.test(document.querySelector('#g2p-caption').textContent), null, { timeout: 5000 });
    await page.keyboard.press(' ');
    assert.equal(await page.getAttribute('#g2p-play', 'aria-pressed'), 'false');
    const paused = (await state()).caption.match(/^Frame (\d+)/)[1];
    assert.equal(await text('#g2p-status'), `Paused at frame ${paused}.`);
    assert.equal((await state()).summary, `Frame ${paused} as unusual-frame-${paused.padStart(3, '0')}.png, 101 × 75 px.`, 'The frame shown follows the playing');
    await page.click('#g2p-next');
    assert.match((await state()).caption, new RegExp(`^Frame ${Math.min(17, Number(paused) + 1)} `));

    // ---------- A range: typed, with the strip and with Shift ----------
    await page.keyboard.press('Home');
    await page.focus('#g2p-strip');
    await page.keyboard.press('Home');
    await pick('range');
    assert.ok(await page.isVisible('#g2p-from'));
    assert.deepEqual([await page.inputValue('#g2p-from'), await page.inputValue('#g2p-to')], ['1', '17'], 'a new range runs from the frame shown to the last');
    const rangeState = async () => ({
      error: await text('#g2p-range-error'),
      from: [await page.getAttribute('#g2p-from', 'aria-invalid'), await page.getAttribute('#g2p-from', 'aria-describedby')],
      to: [await page.getAttribute('#g2p-to', 'aria-invalid'), await page.getAttribute('#g2p-to', 'aria-describedby')],
      summary: (await state()).summary,
    });
    await page.fill('#g2p-from', '3');
    await page.fill('#g2p-to', '8');
    let r = await rangeState();
    assert.deepEqual(r, { error: '', from: [null, 'g2p-range-hint'], to: [null, 'g2p-range-hint'], summary: '6 PNG files of 101 × 75 px (frames 3–8) in unusual-frames.zip, with a JSON file of each frame’s time.' });
    const sel = await page.evaluate(() => [...document.querySelectorAll('.g2p-cell')].filter(c => c.getAttribute('aria-selected') === 'true').map(c => c.querySelector('b').textContent));
    assert.deepEqual(sel, ['3', '4', '5', '6', '7', '8'], 'the strip marks the range');
    const z2 = await save();
    const zip2 = parseZip(z2.buf);
    assert.deepEqual(zip2.map(z => z.name), [...names17.slice(2, 8), 'unusual-frames.json']);
    assert.deepEqual(JSON.parse(zip2[6].data).frames.map(f => [f.frame, f.start]), [[3, 150], [4, 170], [5, 270], [6, 370], [7, 400], [8, 500]], 'times stay those of the whole GIF');
    allOk(verify('unusual.gif', zip2.slice(0, 6).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i + 2 }))), 'range 3-8');
    // Mistakes: each with its message, the field marked and described.
    const bad = async (from, to, msg, which) => {
      await page.fill('#g2p-from', from);
      await page.fill('#g2p-to', to);
      r = await rangeState();
      assert.equal(r.error, msg, `${from} to ${to}`);
      assert.deepEqual(r[which], ['true', 'g2p-range-error g2p-range-hint'], `${from} to ${to}: the ${which} field is marked`);
      assert.deepEqual(r[which === 'from' ? 'to' : 'from'], [null, 'g2p-range-hint']);
    };
    await bad('0', '8', 'There is no frame 0: the GIF has frames 1 to 17.', 'from');
    await bad('1,5', '8', 'The first frame is not a whole number. Enter frame numbers from 1 to 17.', 'from');
    await bad('2.5', '8', 'The first frame is not a whole number. Enter frame numbers from 1 to 17.', 'from');
    await bad('3', '', 'Enter the last frame to save. Enter frame numbers from 1 to 17.', 'to');
    await bad('9', '4', 'The first frame, 9, comes after the last, 4.', 'to');
    await bad('3', '1,000', 'There is no frame 1,000: the GIF has frames 1 to 17.', 'to');
    await bad('3', '1.000', 'There is no frame 1,000: the GIF has frames 1 to 17.', 'to');
    await bad('3', '1\t2', 'The last frame is not a whole number. Enter frame numbers from 1 to 17.', 'to');
    await bad('3', '1٫5', 'The last frame is not a whole number. Enter frame numbers from 1 to 17.', 'to');
    await bad('3', '¹⁰', 'The last frame is not a whole number. Enter frame numbers from 1 to 17.', 'to');
    // A group of thousands never comes after a lone 0 (as on the site's other number fields):
    // 0,005 and 0.010 are decimals, not 5 and 10.
    for (const v of ['0,005', '0.010', '0 012', '00,005', '٠٬٠١٠']) await bad('3', v, 'The last frame is not a whole number. Enter frame numbers from 1 to 17.', 'to');
    // Save goes to the field instead, and nothing starts.
    const before = downloads;
    await page.click('#g2p-save');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'g2p-to');
    assert.ok(await page.isHidden('#g2p-progress'));
    // Digits as other keyboards type them, and long input refused before it is read.
    for (const [from, to, want2] of [['٣', '١٢', 'frames 3–12'], ['３', '１２', 'frames 3–12'], [' 2 ', '012', 'frames 2–12']]) {
      await page.fill('#g2p-from', from);
      await page.fill('#g2p-to', to);
      r = await rangeState();
      assert.equal(r.error, '', `${from} to ${to}`);
      assert.match(r.summary, new RegExp(`\\(${want2}\\)`), `${from} to ${to}`);
    }
    await page.$eval('#g2p-to', el => { el.value = '1'.repeat(100000); el.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal((await rangeState()).error, 'The last frame is not a whole number. Enter frame numbers from 1 to 17.');
    assert.equal(downloads, before, 'no file was saved while the range had a mistake');
    // A press on the strip moves the nearer end; Shift with an arrow stretches the range.
    await page.fill('#g2p-from', '3');
    await page.fill('#g2p-to', '8');
    await page.click('.g2p-cell[data-k="11"]');
    assert.deepEqual([await page.inputValue('#g2p-from'), await page.inputValue('#g2p-to')], ['3', '12'], 'a click after the range moves its end');
    await page.click('.g2p-cell[data-k="3"]');
    assert.deepEqual([await page.inputValue('#g2p-from'), await page.inputValue('#g2p-to')], ['4', '12'], 'a click nearer the start moves the start');
    await pick('all');
    await page.focus('#g2p-strip');
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await page.isChecked('input[name="g2p-pick"][value="range"]'), true, 'Shift with an arrow makes a range');
    assert.deepEqual([await page.inputValue('#g2p-from'), await page.inputValue('#g2p-to')], ['1', '3']);
    assert.ok(await page.isVisible('#g2p-from'));

    // ---------- Animated PNG: timing, plays, and the same pixels ----------
    await pick('all');
    await saveAs('apng');
    s = await state();
    assert.equal(s.save, 'Save animated PNG');
    assert.equal(s.summary, 'unusual.png: 17 frames of 101 × 75 px, 1.49 s, loops forever.');
    assert.equal(await text('#g2p-plays-hint'), 'The GIF loops forever.');
    const a1 = await save();
    assert.equal(a1.name, 'unusual.png');
    const ap1 = apng(a1.buf);
    assert.deepEqual([ap1.frames, ap1.plays, ap1.fc.length], [17, 0, 17], '17 frames, played for ever');
    assert.deepEqual(ap1.ms, U.durations, 'each frame its time as browsers play the GIF');
    assert.deepEqual(ap1.fc.slice(0, 5).map(f => [f.num, f.den]), [[10, 100], [5, 100], [2, 100], [10, 100], [10, 100]], 'delays of 1 and 0 hundredth are written as 10');
    assert.ok(ap1.fc.every(f => f.dispose === 0 && f.blend === 0), 'frames replace their area (dispose none, blend source)');
    assert.ok(ap1.fc.slice(1).some(f => f.w * f.h < 101 * 75), 'later frames store only what changed');
    assert.deepEqual([ap1.type, ap1.depth], [3, 4], 'one palette for every frame, of 4 bits');
    const v1 = verify('unusual.gif', [{ kind: 'apng', file: keep(a1.buf, 'u.png'), frames: Array.from({ length: 17 }, (_, i) => i) }]);
    allOk(v1, 'unusual.png');
    if (v1) assert.deepEqual([v1.results[0].durations, v1.results[0].loop], [U.durations, 0], 'Pillow reads the same times and loops');
    const pb1 = await playApng(a1.buf);
    assert.deepEqual(pb1, { animated: true, frames: 17, repeats: 'Infinity', ms: U.durations }, 'Chromium plays it');
    assert.match(await text('#g2p-status'), /^Saved unusual\.png: an animated PNG of 17 frames, 1\.49 seconds, loops forever, [\d.]+ KB\.$/);
    assert.ok(await page.evaluate(() => { const i = document.querySelector('#g2p-result-pic img'); return i && i.complete && i.naturalWidth === 101; }), 'the result shows the animated PNG');
    // A loop count: loop3.gif loops 3 more times, so it plays 4 times; Plays can change that.
    await load('loop3.gif');
    assert.equal((await state()).info, '111 bytes · 20 × 10 px · 2 frames · 0.50 s · plays 4 times');
    assert.ok(await page.isChecked('input[name="g2p-as"][value="apng"]'), 'Save as stays as it was for the next GIF');
    const l3buf = (await save()).buf, l3 = apng(l3buf);
    assert.deepEqual([l3.frames, l3.plays, l3.ms], [2, 4, [250, 250]], 'the GIF plays 4 times, and so does the animated PNG');
    const pb3 = await playApng(l3buf);
    assert.deepEqual([pb3.frames, pb3.repeats, pb3.ms], [2, 3, [250, 250]], 'Chromium repeats it 3 times after the first play');
    await page.selectOption('#g2p-plays', '1');
    assert.equal((await state()).summary, 'loop3.png: 2 frames of 20 × 10 px, 0.50 s, plays once.');
    assert.equal(apng((await save()).buf).plays, 1, 'Once');
    await page.selectOption('#g2p-plays', '0');
    assert.equal(apng((await save()).buf).plays, 0, 'Forever is 0 in the file');
    await page.selectOption('#g2p-plays', 'gif');
    // One frame is not an animation.
    await pick('one');
    s = await state();
    assert.deepEqual([s.summary, s.saveDisabled], ['An animated PNG needs two frames or more: choose Every frame or a range.', true]);
    await pick('all');

    // ---------- Palettes of 1, 2, 4 and 8 bits, RGB and RGBA ----------
    const D = exp['depths.gif'];
    await load('depths.gif');
    assert.equal((await state()).info, '2.8 KB · 32 × 16 px · 6 frames · 0.62 s · plays 4 times');
    assert.deepEqual(D.colours, [2, 4, 16, 256, 384, 4], 'depths.gif: the colours of each frame');
    const ad = await save();
    const apd = apng(ad.buf);
    assert.deepEqual([apd.type, apd.depth, apd.plays, apd.ms], [6, 8, 4, [100, 100, 100, 50, 200, 70]], 'more than 256 colours in all: an RGBA animated PNG');
    allOk(verify('depths.gif', [{ kind: 'apng', file: keep(ad.buf, 'depths.png'), frames: [0, 1, 2, 3, 4, 5] }]), 'depths.png');
    await saveAs('png');
    const zd = parseZip((await save()).buf);
    assert.deepEqual(zd.slice(0, 6).map(z => kindOf(ihdr(z.data))), [[3, 1], [3, 2], [3, 4], [3, 8], [2, 8], [3, 2]], 'palettes of 1, 2, 4 and 8 bits, RGB for 384 colours, and 2 bits for 3 colours and clear');
    assert.ok(chunks(zd[5].data).some(c => c.type === 'tRNS') && !chunks(zd[4].data).some(c => c.type === 'tRNS'), 'tRNS only where pixels are clear');
    assert.deepEqual(JSON.parse(zd[6].data).frames.map(f => f.duration), [100, 100, 100, 50, 200, 70], 'delays of 0 and 1 hundredth as 0.1 s');
    allOk(verify('depths.gif', zd.slice(0, 6).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'depths.gif frames');
    await page.selectOption('#g2p-colours', 'full');
    const zf = parseZip((await save()).buf);
    assert.deepEqual(zf.slice(0, 6).map(z => kindOf(ihdr(z.data))), [[2, 8], [2, 8], [2, 8], [2, 8], [2, 8], [6, 8]], 'Full colour: RGB, or RGBA where pixels are clear');
    allOk(verify('depths.gif', zf.slice(0, 6).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'depths.gif in full colour');
    await page.selectOption('#g2p-colours', 'auto');

    // ---------- Sprite sheets and their JSON ----------
    await load('sprite.gif');
    await saveAs('sheet');
    assert.ok(await page.isVisible('#g2p-cols') && await page.isVisible('#g2p-gap') && await page.isHidden('#g2p-plays'));
    s = await state();
    assert.deepEqual([s.save, s.summary], ['Save sprite sheet', 'A sheet of 48 × 48 px: 8 frames of 16 × 16 in 3 columns and 3 rows, with its JSON.']);
    const sh1 = await save();
    assert.equal(sh1.name, 'sprite-sprite-sheet.png');
    assert.deepEqual(kindOf(ihdr(sh1.buf)), [3, 2], 'three colours and clear: a palette of 2 bits');
    assert.match(await text('#g2p-status'), /^Saved sprite-sprite-sheet\.png: 48 × 48 pixels, 8 frames, [\d,]+ bytes\. Download or copy its JSON below\.$/);
    const [jdl] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    assert.equal(jdl.suggestedFilename(), 'sprite-sprite-sheet.json');
    assert.equal(await text('#g2p-status'), 'Downloading sprite-sprite-sheet.json.');
    const json1 = fs.readFileSync(await jdl.path(), 'utf8');
    await page.click('#g2p-result-actions button:has-text("Copy JSON")');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), json1, 'Copy JSON copies the same JSON');
    const j1 = JSON.parse(json1), keys8 = ['0', '1', '2', '3', '4', '5', '6', '7'];
    assert.deepEqual(Object.keys(j1.frames), keys8, 'frames named 0, 1, 2 ... as Aseprite names them with {frame}');
    assert.deepEqual(j1.frames['4'], { frame: { x: 16, y: 16, w: 16, h: 16 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 16, h: 16 }, sourceSize: { w: 16, h: 16 }, duration: 80 });
    assert.deepEqual(j1.meta, { app: 'https://triplepdude.github.io/gif-to-png/', image: 'sprite-sprite-sheet.png', size: { w: 48, h: 48 }, scale: '1', frameTags: [{ name: 'sprite', from: 0, to: 7, direction: 'forward' }] });
    assert.deepEqual(j1.animations, { sprite: keys8 }, 'the animation list PixiJS reads');
    // What Phaser's createFromAseprite reads (phaserjs/phaser src/animations/AnimationManager.js):
    // meta.frameTags, then frames[String(i)] and their duration.
    const phaser = j1.meta.frameTags.map(t => { const f = []; for (let i = t.from; i <= t.to; i++) f.push(j1.frames[String(i)].duration); return [t.name, f]; });
    assert.deepEqual(phaser, [['sprite', [80, 80, 80, 80, 80, 80, 80, 80]]], 'Phaser makes one animation of 8 frames of 80 ms');
    allOk(verify('sprite.gif', [{ kind: 'sheet', file: keep(sh1.buf, sh1.name), json: keep(Buffer.from(json1), 'sprite.json'), frames: [0, 1, 2, 3, 4, 5, 6, 7] }]), 'sprite sheet');
    // Full colour, for a sheet and for an animated PNG: RGBA (the sprite has clear pixels), the
    // same pixels.
    await page.selectOption('#g2p-colours', 'full');
    const shf = await save();
    assert.deepEqual(kindOf(ihdr(shf.buf)), [6, 8], 'Full colour: an RGBA sheet');
    const [jdlf] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    allOk(verify('sprite.gif', [{ kind: 'sheet', file: keep(shf.buf, 'sheet-full.png'), json: keep(fs.readFileSync(await jdlf.path()), 'sheet-full.json'), frames: [0, 1, 2, 3, 4, 5, 6, 7] }]), 'sheet in full colour');
    await saveAs('apng');
    const apf = await save(), apfi = apng(apf.buf);
    assert.deepEqual([apfi.type, apfi.depth, apfi.frames, apfi.ms], [6, 8, 8, [80, 80, 80, 80, 80, 80, 80, 80]], 'Full colour: an RGBA animated PNG');
    allOk(verify('sprite.gif', [{ kind: 'apng', file: keep(apf.buf, 'sprite-full.png'), frames: [0, 1, 2, 3, 4, 5, 6, 7] }]), 'animated PNG in full colour');
    await page.selectOption('#g2p-colours', 'auto');
    await saveAs('sheet');
    // A range: the sheet holds frames 3 to 6 under the names 0 to 3, as its tag counts them.
    await pick('range');
    await page.fill('#g2p-from', '3');
    await page.fill('#g2p-to', '6');
    const shr = await save();
    const [jdlr] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    const jsonr = fs.readFileSync(await jdlr.path()), jr = JSON.parse(jsonr);
    assert.deepEqual([Object.keys(jr.frames), jr.meta.frameTags, jr.animations], [['0', '1', '2', '3'], [{ name: 'sprite', from: 0, to: 3, direction: 'forward' }], { sprite: ['0', '1', '2', '3'] }], 'a range: frames named from 0');
    allOk(verify('sprite.gif', [{ kind: 'sheet', file: keep(shr.buf, 'sheet-range.png'), json: keep(jsonr, 'sheet-range.json'), frames: [2, 3, 4, 5] }]), 'sheet of frames 3 to 6');
    await pick('all');
    // Spacing and columns, and their mistakes.
    await page.fill('#g2p-gap', '2');
    await page.fill('#g2p-cols', '8');
    assert.equal((await state()).summary, 'A sheet of 142 × 16 px: 8 frames of 16 × 16 in 8 columns and 1 row, with its JSON.');
    const sh2 = await save();
    const [jdl2] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    const json2 = fs.readFileSync(await jdl2.path(), 'utf8');
    assert.deepEqual(JSON.parse(json2).frames['1'].frame, { x: 18, y: 0, w: 16, h: 16 });
    allOk(verify('sprite.gif', [{ kind: 'sheet', file: keep(sh2.buf, 'sheet2.png'), json: keep(Buffer.from(json2), 'sheet2.json'), frames: [0, 1, 2, 3, 4, 5, 6, 7] }]), 'sheet with spacing');
    const fieldState = async id => [await text(`#${id}-error`), await page.getAttribute(`#${id}`, 'aria-invalid'), await page.getAttribute(`#${id}`, 'aria-describedby')];
    for (const v of ['0', '9', 'two', '2,5', '-1', '0,005']) {
      await page.fill('#g2p-cols', v);
      assert.deepEqual(await fieldState('g2p-cols'), ['Enter a whole number of columns from 1 to 8, or leave it empty for a sheet about as wide as it is tall.', 'true', 'g2p-cols-error g2p-cols-hint'], `columns "${v}"`);
    }
    await page.fill('#g2p-cols', '4');
    assert.deepEqual(await fieldState('g2p-cols'), ['', null, 'g2p-cols-hint']);
    for (const v of ['65', '-1', '1.5', 'x']) {
      await page.fill('#g2p-gap', v);
      assert.deepEqual(await fieldState('g2p-gap'), ['Enter the spacing as a whole number of pixels from 0 to 64.', 'true', 'g2p-gap-error g2p-gap-hint'], `spacing "${v}"`);
    }
    await page.click('#g2p-save');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'g2p-gap', 'Save goes to the field with the mistake');
    await page.fill('#g2p-gap', '0');
    await page.fill('#g2p-cols', '');
    // real.gif (made by ffmpeg) has one palette for all its frames: the sheet keeps it, with clear
    // added for the two empty cells.
    await load('real.gif');
    assert.equal((await state()).summary, 'A sheet of 960 × 1,088 px: 30 frames of 240 × 136 in 4 columns and 8 rows, with its JSON.');
    const sh3 = await save();
    assert.deepEqual(kindOf(ihdr(sh3.buf)), [3, 8]);
    const [jdl3] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    allOk(verify('real.gif', [{ kind: 'sheet', file: keep(sh3.buf, 'real-sheet.png'), json: keep(fs.readFileSync(await jdl3.path()), 'real-sheet.json'), frames: Array.from({ length: 30 }, (_, i) => i) }]), 'real.gif sheet');
    // In 5 columns the 30 frames fill every cell, and real.gif has no clear pixel: the palette is
    // its 255 colours alone, with no clear entry and no tRNS.
    await page.fill('#g2p-cols', '5');
    assert.equal((await state()).summary, 'A sheet of 1,200 × 816 px: 30 frames of 240 × 136 in 5 columns and 6 rows, with its JSON.');
    const sh3b = await save();
    assert.deepEqual(kindOf(ihdr(sh3b.buf)), [3, 8]);
    assert.ok(!chunks(sh3b.buf).some(c => c.type === 'tRNS'), 'no clear pixel anywhere: no tRNS');
    const [jdl3b] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    allOk(verify('real.gif', [{ kind: 'sheet', file: keep(sh3b.buf, 'real-sheet5.png'), json: keep(fs.readFileSync(await jdl3b.path()), 'real-sheet5.json'), frames: Array.from({ length: 30 }, (_, i) => i) }]), 'real.gif sheet with no empty cell');
    await page.fill('#g2p-cols', '');
    // Frames with more than 256 colours together: an RGBA sheet.
    await load('depths.gif');
    const sh4 = await save();
    assert.deepEqual(kindOf(ihdr(sh4.buf)), [6, 8]);
    const [jdl4] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    const j4 = fs.readFileSync(await jdl4.path());
    assert.deepEqual(JSON.parse(j4).frames['5'].duration, 70);
    allOk(verify('depths.gif', [{ kind: 'sheet', file: keep(sh4.buf, 'depths-sheet.png'), json: keep(j4, 'depths-sheet.json'), frames: [0, 1, 2, 3, 4, 5] }]), 'depths.gif sheet');

    // Names from the file: one called __proto__.gif keeps its animation list; a very long one is
    // cut by characters, and the JSON lists the files as the ZIP holds them.
    await load({ name: '__proto__.gif', mimeType: 'image/gif', buffer: read('sprite.gif') });
    const shp = await save();
    assert.equal(shp.name, '__proto__-sprite-sheet.png');
    const [jdlp] = await Promise.all([page.waitForEvent('download'), page.click('#g2p-result-actions button:has-text("Download JSON")')]);
    const jp = JSON.parse(fs.readFileSync(await jdlp.path(), 'utf8'));
    assert.deepEqual([Object.keys(jp.animations), jp.animations.__proto__, jp.meta.frameTags[0].name], [['__proto__'], keys8, '__proto__']);
    await saveAs('png');
    const emoji = '\u{1F600}'.repeat(150) + '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}.gif';
    await load({ name: emoji, mimeType: 'image/gif', buffer: read('loop3.gif') });
    const ze = parseZip((await save()).buf);
    const listed = JSON.parse(ze[ze.length - 1].data).frames.map(f => f.file);
    assert.deepEqual(listed, ze.slice(0, -1).map(z => z.name), 'the JSON names the files in the ZIP');
    for (const z of ze) {
      assert.ok(!/[\uD800-\uDFFF]/.test(z.name.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), `${z.name.length} characters: no half of a character`);
      assert.ok(Buffer.byteLength(z.name) <= 255, 'a name that every file system takes');
      assert.match(z.name, /^(\u{1F600})+\u2026(\u{1F600})*-(frame-00[12]\.png|frames\.json)$/u);
    }
    await saveAs('sheet');

    // ---------- Frames with no delay: layers ----------
    await saveAs('png');
    // ImageMagick shows the parts of the canvas that layers.gif's first frames leave uncovered in
    // its background colour, browsers show them clear: here Chromium's frames are the reference.
    const L = exp['layers.gif'], refL = exp['layers.gif'].imagemagick ? 'layers.gif' : await chromiumFrames('layers.gif');
    await load('layers.gif');
    s = await state();
    assert.equal(s.info, '2.5 KB · 24 × 24 px · 9 frames · 0.90 s · plays once');
    assert.equal(s.layers, true, 'only frames with no delay, played once: one picture made of layers, merged from the start');
    assert.equal(s.status, 'layers.gif: 24 × 24 pixels, 9 frames, 0.9 seconds, plays once. Its frames have no delay, so they are merged into one picture.');
    assert.equal(s.caption, 'Frame 9 (with layers 1–8), 1 of 1 · at 0.00 s · shows for 0.10 s (the file says 0.00 s)');
    assert.equal(s.cells, 1);
    const lay = await save();
    assert.equal(lay.name, 'layers-frame-009.png');
    assert.deepEqual(kindOf(ihdr(lay.buf)), [2, 8], '576 colours: RGB');
    allOk(verify('layers.gif', [{ kind: 'png', file: keep(lay.buf, lay.name), frame: 8 }]), 'the finished picture, against ImageMagick');
    allOk(verify(refL, [{ kind: 'png', file: keep(lay.buf, lay.name), frame: 8 }]), 'the finished picture, against Chromium');
    await page.uncheck('#g2p-layers');
    s = await state();
    assert.deepEqual([s.save, s.cells], ['Save 9 PNGs (ZIP)', 9], 'unticked: the frames as browsers play them');
    const zl = parseZip((await save()).buf);
    assert.deepEqual(zl.slice(0, 9).map(z => kindOf(ihdr(z.data))), L.colours.map((c, i) => kindOf(want(c, L.clear[i]))));
    allOk(verify(refL, zl.slice(0, 9).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'layers.gif frames');
    await load('mixed.gif');
    s = await state();
    assert.equal(s.layers, false, 'frames with no delay among others: offered, not ticked');
    assert.equal(s.cells, 5);
    await page.check('#g2p-layers');
    s = await state();
    assert.deepEqual([s.save, s.cells, s.caption], ['Save 3 PNGs (ZIP)', 3, 'Frame 2 (with layer 1), 1 of 3 · at 0.00 s · shows for 0.10 s']);
    assert.deepEqual(await page.$$eval('.g2p-cell b', b => b.map(x => x.textContent)), ['2', '4', '5']);
    // The ZIP's JSON gives the merged pictures' times: each starts when the one before it ends.
    const zm = parseZip((await save()).buf);
    assert.deepEqual(zm.map(z => z.name), ['mixed-frame-002.png', 'mixed-frame-004.png', 'mixed-frame-005.png', 'mixed-frames.json']);
    assert.deepEqual(JSON.parse(zm[3].data).frames.map(f => [f.frame, f.start, f.duration]), [[2, 0, 100], [4, 100, 100], [5, 200, 200]], 'merged frames: their own times, one after another');
    allOk(verify('mixed.gif', zm.slice(0, 3).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: [1, 3, 4][i] }))), 'mixed.gif merged frames');
    await saveAs('apng');
    const am = await save(), apm = apng(am.buf);
    assert.deepEqual([apm.frames, apm.ms], [3, [100, 100, 200]], 'the layers take no time of their own');
    allOk(verify('mixed.gif', [{ kind: 'apng', file: keep(am.buf, 'mixed.png'), frames: [1, 3, 4] }]), 'mixed.png');
    await page.uncheck('#g2p-layers');
    assert.equal((await state()).summary, 'mixed.png: 5 frames of 20 × 10 px, 0.60 s, loops forever.');
    // Back can bring the page back with the box ticked again after the script ran: pageshow
    // merges the frames again.
    await page.$eval('#g2p-layers', el => { el.checked = true; });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    s = await state();
    assert.deepEqual([s.cells, s.summary], [3, 'mixed.png: 3 frames of 20 × 10 px, 0.40 s, loops forever.'], 'pageshow reads the restored box');
    // A range keeps the finished pictures that lie in it: frames 1 to 3 hold frame 2 (with layer
    // 1), while frame 3 is a layer of frame 4, which lies outside it.
    await saveAs('png');
    await pick('range');
    await page.fill('#g2p-from', '1');
    await page.fill('#g2p-to', '3');
    s = await state();
    assert.deepEqual([s.save, s.summary], ['Save PNG', 'Frame 2 as mixed-frame-002.png, 20 × 10 px.'], 'frames 1 to 3, merged: frame 2 alone');
    await page.fill('#g2p-from', '3');
    assert.equal(await text('#g2p-range-error'), 'Frames 3 to 3 are layers merged into frame 4: include it.');
    await page.fill('#g2p-to', '5');
    s = await state();
    assert.deepEqual([s.save, s.summary], ['Save 2 PNGs (ZIP)', '2 PNG files of 20 × 10 px (frames 4–5) in mixed-frames.zip, with a JSON file of each frame’s time.'], 'frames 3 to 5, merged: frames 4 and 5');
    await pick('all');
    await page.uncheck('#g2p-layers');

    // ---------- Cut-off and damaged GIFs, a still GIF ----------
    await load('cut-off.gif');
    s = await state();
    assert.deepEqual([s.notes, s.save], ['The file is cut off in frame 4: the 3 whole frames before it were read.', 'Save 3 PNGs (ZIP)']);
    assert.match(s.status, /^cut-off\.gif: 40 × 30 pixels, 3 frames, 0\.3 seconds, loops forever\. The file is cut off in frame 4: the 3 whole frames before it were read\.$/);
    const zc = parseZip((await save()).buf);
    const refC = await chromiumFrames('cut-off.gif');
    assert.equal(refC.n, 3, 'Chromium shows 3 frames too');
    allOk(verify(refC, zc.slice(0, 3).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'cut-off.gif frames');
    // A GIF that stops between two frames, without its last byte (the trailer): every frame in it
    // is read, and the page says that later frames may be missing.
    await load({ name: 'no-end.gif', mimeType: 'image/gif', buffer: read('sprite.gif').subarray(0, -1) });
    s = await state();
    assert.deepEqual([s.notes, s.save], ['The file ends early, after frame 8: if it had more frames, they are missing.', 'Save 8 PNGs (ZIP)']);
    assert.equal(s.status, 'no-end.gif: 16 × 16 pixels, 8 frames, 0.64 seconds, loops forever. The file ends early, after frame 8: if it had more frames, they are missing.');
    const zne = parseZip((await save()).buf);
    allOk(verify('sprite.gif', zne.slice(0, 8).map((z, i) => ({ kind: 'png', file: keep(z.data, z.name), frame: i }))), 'no-end.gif frames');
    await load('damaged.gif');
    s = await state();
    assert.deepEqual([s.notes, s.save], ['Frame 2 is damaged, so only frame 1, before it, was read.', 'Save PNG']);
    const dmg = await save();
    assert.equal(dmg.name, 'damaged-frame-001.png');
    const refD = await chromiumFrames('damaged.gif');
    assert.equal(refD.n, 1, 'Chromium refuses frame 2 too');
    allOk(verify(refD, [{ kind: 'png', file: keep(dmg.buf, dmg.name), frame: 0 }]), 'damaged.gif frame 1');
    await load('still.gif');
    s = await state();
    assert.deepEqual([s.info, s.save, s.summary], ['110 bytes · 30 × 20 px · 1 frame', 'Save PNG', 'still.png, 30 × 20 px.']);
    assert.ok(await page.isHidden('#g2p-frames') && await page.isHidden('#g2p-pick-set') && await page.isHidden('#g2p-as-set'), 'a still GIF needs no strip or choices');
    const st1 = await save();
    assert.equal(st1.name, 'still.png');
    allOk(verify('still.gif', [{ kind: 'png', file: keep(st1.buf, st1.name), frame: 0 }]), 'still.png');

    // ---------- Double clicks, Cancel, files added during a save, Back ----------
    await load('pixel-art.gif');
    await page.waitForTimeout(1600);
    let n0 = downloads;
    await page.dblclick('#g2p-save');
    await page.waitForFunction(() => document.querySelector('#g2p-cancel').hidden && !document.querySelector('#g2p-result').hidden);
    await page.waitForTimeout(1000);
    assert.equal(downloads - n0, 1, 'a double click on Save saves one file');
    // A person's double click can come after a small GIF is already saved: the second press,
    // within 1.5 s, saves nothing more.
    await page.selectOption('#g2p-colours', 'full');
    await page.waitForTimeout(1600);
    n0 = downloads;
    await page.click('#g2p-save');
    await page.waitForFunction(() => document.querySelector('#g2p-cancel').hidden && !document.querySelector('#g2p-result').hidden);
    await page.click('#g2p-save');
    await page.waitForTimeout(1000);
    assert.equal(downloads - n0, 1, 'a slow double click on Save saves one file');
    n0 = downloads;
    await page.dblclick('#g2p-result-actions button:has-text("Download again")');
    await page.waitForTimeout(1000);
    assert.equal(downloads - n0, 1, 'a double click on Download again downloads once');
    // A changed choice hides the file made for the old one, so nothing out of date can be saved.
    await page.selectOption('#g2p-colours', 'auto');
    assert.equal((await state()).result, null);
    const long = makeGif({ w: 320, h: 180, frames: 400, delay: 4 });
    await load({ name: 'long.gif', mimeType: 'image/gif', buffer: long });
    assert.equal((await state()).info, `${(long.length / 1000).toFixed(long.length < 1e4 ? 1 : 0)} KB · 320 × 180 px · 400 frames · 16.00 s · loops forever`);
    // The save is held at its fourth PNG until the gate opens, so that it is surely running.
    await page.evaluate(() => {
      const real = TTPng.exact.png;
      let n = 0;
      window.realPng = real;
      window.gate = new Promise(r => { window.openGate = r; });
      TTPng.exact.png = async (...a) => { if (++n > 3) await window.gate; return real(...a); };
    });
    // A GIF chosen just before Save is pressed: it is still being read (held here) when the save
    // starts. When its reading ends, during the save, it is not opened, and the page says so
    // instead of dropping it without a word.
    await page.evaluate(() => {
      const scan = TTGif.scan;
      window.realScan = scan;
      window.scanGate = new Promise(r => { window.openScan = r; });
      TTGif.scan = async (...a) => { await window.scanGate; try { return await scan(...a); } finally { setTimeout(() => { window.scanned = true; }, 50); } };
    });
    await page.setInputFiles('#g2p-file', { name: 'chosen.gif', mimeType: 'image/gif', buffer: read('still.gif') });
    n0 = downloads;
    await page.click('#g2p-save');
    await page.waitForFunction(() => /Making PNG 3 of 400/.test(document.querySelector('#g2p-progress-text').textContent));
    assert.ok(await page.evaluate(() => document.querySelector('#g2p-opts').inert && document.querySelector('#g2p-frames').inert), 'choices cannot change during a save');
    const busyAdd = 'Wait until saving ends, then choose the GIF again.';
    await page.evaluate(() => { window.openScan(); TTGif.scan = window.realScan; });
    await page.waitForFunction(() => window.scanned);
    assert.deepEqual([await text('#g2p-file-error'), await text('#g2p-name')], [busyAdd, 'long.gif'], 'a GIF read while a save started: not opened, and the page says why');
    await page.evaluate(() => { document.querySelector('#g2p-file-error').textContent = ''; });
    await page.evaluate(b => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], 'dropped.gif', { type: 'image/gif' }));
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, b64('still.gif'));
    assert.equal(await text('#g2p-file-error'), busyAdd, 'a GIF dropped during a save: the visible message says why it was not opened');
    await page.evaluate(() => { document.querySelector('#g2p-file-error').textContent = ''; });
    const pasted = await page.evaluate(b => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], 'pasted.gif', { type: 'image/gif' }));
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, b64('still.gif'));
    assert.ok(pasted, 'the paste is taken by the page');
    assert.equal(await text('#g2p-file-error'), busyAdd, 'a GIF pasted during a save: the same message');
    await page.click('#g2p-cancel');
    await page.waitForFunction(() => document.querySelector('#g2p-cancel').hidden, null, { timeout: 30000 });
    s = await state();
    assert.deepEqual([s.status, s.error, s.result, s.fileError, await text('#g2p-name')], ['Saving was cancelled. Nothing was saved.', '', null, '', 'long.gif'], 'the message goes when the save ends');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'g2p-save', 'focus goes back to Save');
    await page.evaluate(() => { window.openGate(); TTPng.exact.png = window.realPng; });
    await page.waitForTimeout(500);
    assert.equal(downloads - n0, 0, 'a cancelled save saves nothing');
    assert.equal((await state()).result, null, 'nothing of the cancelled save shows up afterwards');
    // The browser can restore the controls after the script ran (Back): pageshow reads them again.
    await page.$eval('input[name="g2p-as"][value="sheet"]', el => { el.checked = true; });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    assert.ok(await page.isVisible('#g2p-cols'));
    assert.equal((await state()).save, 'Save sprite sheet');
    await saveAs('png');

    // ---------- Very long and very large GIFs ----------
    // Reading can be stopped part way; the frames read so far are kept.
    const many = makeGif({ w: 64, h: 36, frames: 3000, delay: 4 });
    await page.setInputFiles('#g2p-file', { name: 'many.gif', mimeType: 'image/gif', buffer: many });
    // The text left from the GIF read before ("Reading frame 400 of 400") must not count: only
    // this GIF's own progress, past its 40th frame.
    await page.waitForFunction(() => !document.querySelector('#g2p-reading').hidden && /Reading frame ([\d,]+) of 3,000/.test(document.querySelector('#g2p-read-text').textContent) && Number(RegExp.$1.replace(/,/g, '')) > 40);
    await page.click('#g2p-stop');
    await page.waitForFunction(() => document.querySelector('#g2p-reading').hidden);
    s = await state();
    const readN = Number(s.notes.replace(/,/g, '').match(/^Reading was stopped after frame (\d+): only frames 1 to \1 can be shown and saved\.$/)[1]);
    // The progress shows the frame being read, one more than those read.
    assert.ok(readN >= 40 && readN < 3000, `stopped after ${readN} frames`);
    assert.equal(s.save, `Save ${readN.toLocaleString('en-GB')} PNGs (ZIP)`);
    await saveAs('apng');
    const stopped = apng((await save()).buf);
    assert.equal(stopped.frames, readN, 'the frames read before the stop are saved');
    // Read whole: the strip makes cells only where they can be seen.
    await load({ name: 'many.gif', mimeType: 'image/gif', buffer: many });
    s = await state();
    assert.ok(s.cells < 40, `${s.cells} cells in the page for 3,000 frames`);
    await page.focus('#g2p-strip');
    await page.keyboard.press('End');
    s = await state();
    assert.equal(s.caption, 'Frame 3,000 of 3,000 · at 1 min 59.96 s · shows for 0.04 s');
    assert.equal(await page.evaluate(() => document.getElementById(document.querySelector('#g2p-strip').getAttribute('aria-activedescendant')).getAttribute('aria-posinset')), '3000');
    const all3000 = apng((await save()).buf);
    assert.deepEqual([all3000.frames, all3000.ms.every(m => m === 40)], [3000, true]);
    // A GIF chosen while another is being read replaces it.
    await page.setInputFiles('#g2p-file', { name: 'many.gif', mimeType: 'image/gif', buffer: many });
    await page.waitForFunction(() => /Reading frame/.test(document.querySelector('#g2p-read-text').textContent) && !document.querySelector('#g2p-reading').hidden);
    await load('unusual.gif');
    s = await state();
    assert.deepEqual([await text('#g2p-name'), s.info, s.notes], ['unusual.gif', '2.5 KB · 101 × 75 px · 17 frames · 1.49 s · loops forever', '']);
    // 1 GiB of comment, then three frames, dropped as one File made of a repeated 1 MiB Blob: read
    // in slices, in little main-thread time and memory.
    await saveAs('png');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const cpuMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ThreadTime').value * 1000;
    const heapMB = async () => (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6;
    const tiny = makeGif({ w: 40, h: 30, frames: 3, delay: 50 });
    const cpu0 = await cpuMs();
    await page.evaluate(({ gif, cut, n }) => {
      const bytes = Uint8Array.from(atob(gif), c => c.charCodeAt(0));
      const part = new Uint8Array(1 << 20);
      for (let i = 0; i < part.length; i += 256) part[i] = 255;
      const blob = new Blob([bytes.slice(0, cut), new Uint8Array([0x21, 0xfe]), ...new Array(n).fill(new Blob([part])), new Uint8Array([0]), bytes.slice(cut)]);
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'huge.gif', { type: 'image/gif' }));
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, { gif: tiny.toString('base64'), cut: tiny.indexOf(Buffer.from([0x21, 0xf9])), n: 1024 });
    await page.waitForFunction(() => document.querySelector('#g2p-name').textContent === 'huge.gif' && document.querySelector('#g2p-reading').hidden && /huge\.gif:/.test(document.querySelector('#g2p-status').textContent), null, { timeout: 120000 });
    assert.equal((await state()).info, '1.07 GB · 40 × 30 px · 3 frames · 1.50 s · loops forever');
    const readCpu = await cpuMs() - cpu0;
    assert.ok(readCpu < 15000, `reading 1 GB took ${Math.round(readCpu)} ms of main-thread CPU`);
    const hz = parseZip((await save()).buf);
    assert.deepEqual(hz.map(z => z.name), ['huge-frame-001.png', 'huge-frame-002.png', 'huge-frame-003.png', 'huge-frames.json']);
    assert.ok(await heapMB() < 100, `the page's heap after a 1 GB GIF: ${Math.round(await heapMB())} MB`);
    await cdp.detach();
    // A sheet past the largest size says so before anything starts.
    const wide = makeCanvasGif(4000, 4000, 5);
    await load({ name: 'wide.gif', mimeType: 'image/gif', buffer: wide });
    await saveAs('sheet');
    await page.fill('#g2p-cols', '5');
    s = await state();
    assert.deepEqual([s.summary, s.saveDisabled], ['The sheet would be 20,000 × 4,000 pixels, and a side can be at most 16,384: choose fewer columns.', true]);
    await page.fill('#g2p-cols', '1');
    assert.equal((await state()).summary, 'The sheet would be 4,000 × 20,000 pixels, and a side can be at most 16,384: choose more columns.');
    await page.fill('#g2p-cols', '');
    assert.deepEqual([(await state()).summary, (await state()).saveDisabled], ['A sheet of 8,000 × 12,000 px: 5 frames of 4000 × 4000 in 2 columns and 3 rows, with its JSON.', false]);
    await saveAs('png');

    // ---------- In the background, and the screen kept on ----------
    const bgCtx = await browser.newContext({ acceptDownloads: true });
    const bp = await bgCtx.newPage();
    await bp.addInitScript(() => {
      let hidden = false;
      window.setHidden = on => {
        hidden = on;
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
        document.dispatchEvent(new Event('visibilitychange'));
      };
      window.locks = [];
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => {
        const l = new EventTarget();
        l.release = async () => { window.locks.push('released'); };
        window.locks.push('locked');
        return l;
      } } });
    });
    await bp.goto(url);
    await bp.setInputFiles('#g2p-file', { name: 'long.gif', mimeType: 'image/gif', buffer: long });
    await bp.waitForFunction(() => /Reading frame (\d+)/.test(document.querySelector('#g2p-read-text').textContent) && Number(RegExp.$1) > 5);
    await bp.evaluate(() => window.setHidden(true));
    await bp.waitForFunction(() => document.querySelector('#g2p-reading').hidden && /long\.gif:/.test(document.querySelector('#g2p-status').textContent), null, { timeout: 120000 });
    assert.equal((await state(bp)).notes, '', 'all 400 frames were read in the background');
    await bp.evaluate(() => window.setHidden(false));
    const [bdl] = await Promise.all([bp.waitForEvent('download', { timeout: 120000 }), (async () => {
      await bp.click('#g2p-save');
      // Hidden once the save is under way (or, on a fast machine, already making the ZIP).
      await bp.waitForFunction(() => { const t = document.querySelector('#g2p-progress-text').textContent; return (/Making PNG (\d+)/.test(t) && Number(RegExp.$1) > 5) || /ZIP/.test(t) || document.querySelector('#g2p-cancel').hidden; });
      await bp.evaluate(() => window.setHidden(true));
    })()]);
    assert.equal(parseZip(fs.readFileSync(await bdl.path())).length, 401, 'the save finished in the background');
    await bp.evaluate(() => window.setHidden(false));
    assert.deepEqual(await bp.evaluate(() => window.locks), ['locked', 'released', 'locked', 'released'], 'the screen is kept on while reading and while saving, then let go');
    await bgCtx.close();

    // ---------- Without ImageDecoder: omggif in a worker, the same files ----------
    const noId = await browser.newContext({ acceptDownloads: true });
    await noId.addInitScript(() => { delete window.ImageDecoder; });
    const np = await noId.newPage();
    const nProblems = [], nReq = [];
    np.on('pageerror', e => nProblems.push(e.message));
    np.on('console', m => { if (m.type() === 'error') nProblems.push(m.text()); });
    np.on('request', q => nReq.push(q.url()));
    await np.goto(url);
    await load('unusual.gif', np);
    assert.equal((await state(np)).info, '2.5 KB · 101 × 75 px · 17 frames · 1.49 s · loops forever');
    const zn = parseZip((await save(np)).buf);
    zn.slice(0, 17).forEach((z, i) => assert.ok(z.data.equals(zip1[i].data), `${z.name}: the same bytes as with ImageDecoder`));
    assert.ok(nReq.some(q => q.endsWith('/assets/vendor/omggif/omggif.js')), 'omggif is loaded from this site');
    await noId.close();
    assert.deepEqual(nProblems, [], 'no errors without ImageDecoder');

    // ---------- Code that cannot be loaded ----------
    const offline = await browser.newContext({ acceptDownloads: true });
    const op = await offline.newPage();
    await op.goto(url);
    await op.route('**/assets/js/gif-frames.js', q => q.abort());
    await op.setInputFiles('#g2p-file', { name: 'real.gif', mimeType: 'image/gif', buffer: read('real.gif') });
    await op.waitForFunction(() => document.querySelector('#g2p-file-error').textContent);
    assert.equal(await text('#g2p-file-error', op), 'The GIF reader could not be loaded. Check your connection and choose the GIF again.');
    assert.ok(await op.isHidden('#g2p-work'));
    await op.unroute('**/assets/js/gif-frames.js');
    await op.route('**/assets/js/zip.js', q => q.abort());
    await load('pixel-art.gif', op);
    assert.equal(await text('#g2p-file-error', op), '', 'choosing again works');
    await listen(op);
    await op.click('#g2p-save');
    await op.waitForFunction(() => document.querySelector('#g2p-error').textContent);
    assert.equal(await text('#g2p-error', op), 'The ZIP maker could not be loaded. Check your connection and try again.');
    assert.equal(await op.getAttribute('#g2p-error', 'role'), 'alert');
    await heardOnce('The ZIP maker could not be loaded.', op);
    await op.unroute('**/assets/js/zip.js');
    const oz = await save(op);
    assert.equal(parseZip(oz.buf).length, 5, 'trying again works');
    assert.equal(await text('#g2p-error', op), '');
    await offline.close();

    // ---------- A PNG worker that stops part way ----------
    // The system can stop a worker that holds too much: here the PNG worker stops just before the
    // third frame of an animated PNG reaches it. The save ends with a message that says what
    // happened, and the next save, made on the page itself, gives the same file.
    const lost = await browser.newContext({ acceptDownloads: true });
    await lost.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      let adds = 0;
      Worker.prototype.postMessage = function (m, t) {
        if (m && m.op === 'exact' && m.cmd === 'add' && ++adds === 3) { this.terminate(); this.onerror({ preventDefault() {} }); return; }
        return post.call(this, m, t);
      };
    });
    const lp = await lost.newPage();
    await lp.goto(url);
    await load('unusual.gif', lp);
    await choose('g2p-as', 'apng', lp);
    await lp.click('#g2p-save');
    await lp.waitForFunction(() => document.querySelector('#g2p-error').textContent && document.querySelector('#g2p-cancel').hidden);
    assert.equal(await text('#g2p-error', lp), 'The PNG files could not be made: the device may have run out of memory. Try fewer frames.');
    const lb = await save(lp);
    assert.ok(lb.buf.equals(a1.buf), 'made on the page: the same animated PNG as in the worker');
    await lost.close();

    // ---------- A phone: touch, a German keyboard, and the limits of a phone ----------
    const phone = await browser.newContext({ ...devices['Pixel 7'], locale: 'de-DE', acceptDownloads: true });
    const pp = await phone.newPage();
    touchPages.add(pp);
    const problems = [];
    pp.on('pageerror', e => problems.push(e.message));
    pp.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
    await pp.route('**/*', route => {
      const u = route.request().url();
      if (u.startsWith(new URL(url).origin) || u.startsWith('blob:') || u.startsWith('data:')) return route.continue();
      problems.push('request to another host: ' + u);
      return route.abort();
    });
    await pp.goto(url);
    await listen(pp);
    await load('unusual.gif', pp);
    for (const sel of ['#g2p-open', '#g2p-save', '#g2p-prev', '#g2p-play', '#g2p-next', '.g2p-seg label', '#g2p-colours', '.g2p-cell', '#g2p-layers-row .check']) {
      const b = await pp.locator(sel).first().boundingBox();
      assert.ok(b.height >= 44 && b.width >= 44, `${sel} is ${b.width} x ${b.height}`);
    }
    assert.equal((await state(pp)).info, '2.5 KB · 101 × 75 px · 17 frames · 1.49 s · loops forever', 'numbers as on the rest of the site');
    await pick('one', pp);
    await pp.tap('.g2p-cell[data-k="2"]');
    assert.match((await state(pp)).caption, /^Frame 3 of 17 /, 'a tap shows the frame');
    assert.equal((await state(pp)).summary, 'Frame 3 as unusual-frame-003.png, 101 × 75 px.', 'and picks it');
    // A swipe along the strip scrolls it, and picks nothing.
    await pp.$eval('#g2p-strip', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // It starts on frame 2: a page that picked frames on the first touch would show frame 2.
    const box = await pp.locator('.g2p-cell[data-k="1"]').boundingBox();
    const tc = await phone.newCDPSession(pp);
    const touch = (type, x, y) => tc.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const y0 = box.y + box.height / 2;
    // A finger moving at about 15 px a frame.
    await touch('touchStart', box.x + 46, y0);
    for (let k = 1; k <= 10; k++) {
      await touch('touchMove', box.x + 46 - k * 15, y0 + (k % 2));
      await pp.waitForTimeout(16);
    }
    await touch('touchEnd', 0, 0);
    await pp.waitForTimeout(300);
    assert.ok(await pp.evaluate(() => document.querySelector('#g2p-strip').scrollLeft > 0), 'the strip scrolled');
    assert.match((await state(pp)).caption, /^Frame 3 of 17 /, 'a swipe picks nothing');
    // Frame numbers as a German keyboard types them: 1.000 is a thousand, 1,5 is not whole.
    await pick('range', pp);
    await pp.fill('#g2p-from', '2');
    await pp.fill('#g2p-to', '1.000');
    assert.equal(await text('#g2p-range-error', pp), 'There is no frame 1,000: the GIF has frames 1 to 17.');
    await pp.fill('#g2p-to', '1,5');
    assert.equal(await text('#g2p-range-error', pp), 'The last frame is not a whole number. Enter frame numbers from 1 to 17.');
    await pp.fill('#g2p-to', '0,010');
    assert.equal(await text('#g2p-range-error', pp), 'The last frame is not a whole number. Enter frame numbers from 1 to 17.', '0,010 is a hundredth, not 10');
    await pp.fill('#g2p-to', '1 2');
    assert.equal(await text('#g2p-range-error', pp), 'The last frame is not a whole number. Enter frame numbers from 1 to 17.');
    await pp.fill('#g2p-to', '12');
    assert.equal((await state(pp)).summary, '11 PNG files of 101 × 75 px (frames 2–12) in unusual-frames.zip, with a JSON file of each frame’s time.');
    // A phone holds at most 300 MB of PNG files in one save: past that it stops and says so. The
    // PNG files are made to report 160 MB each here.
    await pick('all', pp);
    await pp.evaluate(() => {
      const real = TTPng.exact.png;
      class Big extends Uint8Array { get length() { return 160e6; } }
      window.realPng = real;
      TTPng.exact.png = async (...a) => new Big(await real(...a));
    });
    const capped = await save(pp);
    assert.deepEqual(parseZip(capped.buf).map(z => z.name), ['unusual-frame-001.png', 'unusual-frame-002.png', 'unusual-frames.json']);
    assert.equal(await text('#g2p-error', pp), 'Only frames 1–2 were saved: their PNG files take 320.0 MB, as much as a phone can safely hold at once. Save frames 3–17 as a range of their own.');
    await heardOnce('Only frames 1–2 were saved', pp);
    await pp.evaluate(() => { TTPng.exact.png = window.realPng; });
    // So does an animated PNG, made here to report 160 MB more at each frame: nothing is saved.
    await saveAs('apng', pp);
    await pp.evaluate(() => {
      const real = TTPng.exact.apng;
      window.realApng = real;
      TTPng.exact.apng = o => {
        const w = real(o);
        let n = 0;
        return { add: async (px, ms) => (await w.add(px, ms)) + ++n * 160e6, finish: () => w.finish(), cancel: () => w.cancel() };
      };
    });
    let phoneDownloads = 0;
    pp.on('download', () => phoneDownloads++);
    await pp.tap('#g2p-save');
    await pp.waitForFunction(() => document.querySelector('#g2p-error').textContent && document.querySelector('#g2p-cancel').hidden);
    assert.equal(await text('#g2p-error', pp), 'The animated PNG passed 300 MB at its 2nd frame, as much as a phone can safely hold at once. Choose fewer frames.');
    assert.equal((await state(pp)).result, null);
    assert.equal(phoneDownloads, 0, 'nothing is saved');
    await pp.evaluate(() => { TTPng.exact.apng = window.realApng; });
    // A sheet on a phone: up to 64 million pixels.
    await load({ name: 'wide.gif', mimeType: 'image/gif', buffer: wide }, pp);
    await saveAs('sheet', pp);
    assert.deepEqual([(await state(pp)).summary, (await state(pp)).saveDisabled], ['The sheet would have 96 million pixels, more than a phone can make at once (64 million): choose fewer frames.', true]);
    await saveAs('png', pp);
    await load('unusual.gif', pp);
    await pp.tap('#g2p-save');
    await pp.waitForFunction(() => document.querySelector('#g2p-cancel').hidden && !document.querySelector('#g2p-result').hidden, null, { timeout: 60000 });
    // Nothing is cut off or scrolls sideways, from 320 to 540 px wide.
    for (const width of [320, 340, 360, 390, 412, 480, 540]) {
      await pp.setViewportSize({ width, height: 800 });
      await pp.waitForTimeout(100);
      const cut = await pp.$$eval('#g2p .btn, #g2p select, #g2p .g2p-seg label', els => els.filter(b => b.getClientRects().length).map(b => {
        const cs = getComputedStyle(b);
        if (b.tagName === 'SELECT') {
          const c = document.createElement('canvas').getContext('2d');
          c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const widest = Math.max(...[...b.options].map(o => c.measureText(o.text).width));
          return widest > b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16 ? b.id : null;
        }
        return b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().height > 64 ? b.textContent : null;
      }).filter(Boolean));
      assert.deepEqual(cut, [], `controls cut off at ${width} px`);
      assert.ok(await pp.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width} px`);
    }
    await phone.close();
    assert.deepEqual(problems, [], 'phone page errors');
  }

  // ---------- Test GIFs built here ----------
  // A GIF of `frames` frames, each with a bar in its own place, all `delay` hundredths long.
  function makeGif({ w, h, frames, delay }) {
    const out = [...Buffer.from('GIF89a'), w & 255, w >> 8, h & 255, h >> 8, 0xf1, 0, 0, 255, 255, 255, 200, 0, 0, 0, 150, 0, 0, 0, 200];
    out.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
    for (let i = 0; i < frames; i++) {
      const pix = new Uint8Array(w * h);
      const bar = Math.max(1, Math.round(w / 8)), x0 = (i * 3) % w;
      for (let y = 0; y < h; y++) for (let x = 0; x < bar; x++) pix[y * w + ((x0 + x) % w)] = 1 + (i % 3);
      out.push(0x21, 0xf9, 4, 4, delay & 255, delay >> 8, 0, 0, 0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 2);
      const data = lzw(pix, 2);
      for (let k = 0; k < data.length; k += 255) { const p = data.slice(k, k + 255); out.push(p.length, ...p); }
      out.push(0);
    }
    out.push(0x3b);
    return Buffer.from(out);
  }
  // A large canvas (the logical screen) with `frames` frames of one pixel each.
  function makeCanvasGif(w, h, frames) {
    const out = [...Buffer.from('GIF89a'), w & 255, w >> 8, h & 255, h >> 8, 0xf1, 0, 0, 255, 255, 255, 200, 0, 0, 0, 150, 0, 0, 0, 200];
    out.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
    for (let i = 0; i < frames; i++) {
      out.push(0x21, 0xf9, 4, 4, 10, 0, 0, 0, 0x2c, i, 0, 0, 0, 1, 0, 1, 0, 0, 2);
      const data = lzw([1 + (i % 3)], 2);
      out.push(data.length, ...data, 0);
    }
    out.push(0x3b);
    return Buffer.from(out);
  }
  // LZW as GIF decoders read it: codes widen when the decoder's table reaches the next power.
  function lzw(indices, minCode) {
    const clear = 1 << minCode, eoi = clear + 1, out = [];
    let size = minCode + 1, acc = 0, nbits = 0;
    const put = code => { acc |= code << nbits; nbits += size; while (nbits >= 8) { out.push(acc & 255); acc >>>= 8; nbits -= 8; } };
    let table = new Map(), next = eoi + 1, sent = 0, w = -1;
    put(clear);
    for (const k of indices) {
      if (w < 0) { w = k; continue; }
      const key = w * 256 + k;
      if (table.has(key)) { w = table.get(key); continue; }
      put(w);
      sent++;
      if (next < 4096) {
        table.set(key, next++);
        if (next - 1 >= (1 << size) && sent >= 2 && size < 12) size++;
      } else {
        put(clear);
        table = new Map();
        next = eoi + 1;
        sent = 0;
        size = minCode + 1;
      }
      w = k;
    }
    if (w >= 0) put(w);
    put(eoi);
    if (nbits) out.push(acc & 255);
    return out;
  }
};
