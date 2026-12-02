/*
 * The Apple Lossless (ALAC) decoder of TTAudio (assets/js/audio-engine.js),
 * run as a module worker: new Worker(url, { type: 'module' }). It holds one
 * file, opened with @mgz-dev/alac (assets/vendor/alac/alac.js), whose
 * WebAssembly is compiled with a synchronous call that Chrome before 115
 * refuses on a page's main thread. The engine starts one worker per file it
 * decodes and ends it with terminate(), which frees the file's memory.
 *
 * Messages, each answered with the same id:
 *   { id, op: 'open', file, channels, frameLength }  the File or Blob of an
 *       MP4/M4A file: read whole and copied into the decoder's memory.
 *       Answer: { id, info: { sampleRate, channels, bits, samples (per
 *       channel), bytesPerSample (bytes of one sample of every channel),
 *       damaged } }, info null when the file holds no ALAC track. damaged
 *       counts the frames of the first ALAC track (of `channels` channels,
 *       `frameLength` samples a frame, as its ALAC settings say) that start
 *       as no valid frame does: the decoder turns such a frame into
 *       full-scale noise instead of failing. Frames past the end of a file
 *       that is cut off are not counted.
 *   { id, op: 'read', from, count }  samples from..from + count - 1 (per
 *       channel). Answer: { id, bytes }: little-endian PCM of `bits` bits,
 *       the channels interleaved, fewer samples where the track ends first;
 *       bytes is transferred.
 *   An error is answered { id, error: message }.
 */
import { openTrack, decodeTrack } from '../vendor/alac/alac.js';

var track = null;

// The frames that cannot be valid (see 'open' above): an ALAC frame starts
// with its elements, of which a mono file has one SCE and a stereo file one
// CPE, after any fill or data stream elements: a 3-bit tag, a 4-bit
// instance tag, 12 bits that are zero, then the partial-frame flag, a shift
// of 0 to 2 bytes and the escape flag, and for a partial frame its length.
function frameOk(b, off, size, channels, frameLength) {
  var pos = 0, end = size * 8;
  function bits(n) {
    if (pos + n > end) throw new Error('past the frame');
    for (var v = 0, i = 0; i < n; i++, pos++) v = v * 2 + (b[off + (pos >> 3)] >> (7 - (pos & 7)) & 1);
    return v;
  }
  try {
    for (var el = 0; el < 16; el++) {
      var tag = bits(3);
      if (tag === 6) { var c = bits(4); if (c === 15) c += bits(8) - 1; pos += c * 8; continue; }   // fill
      if (tag === 4) {   // data stream
        bits(4);
        var align = bits(1), n = bits(8);
        if (n === 255) n += bits(8);
        if (align) pos = Math.ceil(pos / 8) * 8;
        pos += n * 8;
        continue;
      }
      if (tag !== (channels === 2 ? 1 : 0)) return false;
      bits(4);
      if (bits(12) !== 0) return false;
      var head = bits(4);
      if ((head >> 1 & 3) === 3) return false;
      if (head >> 3) { var len = bits(32); if (!len || len > frameLength) return false; }
      return true;
    }
  } catch (e) { /* an element runs past the frame */ }
  return false;
}
function damagedFrames(b, channels, frameLength) {
  var dv = new DataView(b.buffer, b.byteOffset, b.byteLength), bad = 0;
  function boxes(from, to) {
    var out = [];
    for (var p = from; p + 8 <= to;) {
      var size = dv.getUint32(p), head = 8;
      if (size === 1 && p + 16 <= to) { size = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12); head = 16; } else if (size === 0) size = to - p;
      if (size < head || p + size > to) break;
      out.push({ type: String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), from: p + head, to: p + size });
      p += size;
    }
    return out;
  }
  function child(box, type) { return box && boxes(box.from, box.to).filter(function (x) { return x.type === type; })[0]; }
  try {
    var moov = child({ from: 0, to: b.length }, 'moov');
    var traks = moov ? boxes(moov.from, moov.to).filter(function (x) { return x.type === 'trak'; }) : [];
    for (var i = 0; i < traks.length; i++) {
      var stbl = child(child(child(traks[i], 'mdia'), 'minf'), 'stbl'), stsd = child(stbl, 'stsd');
      if (!stsd || !boxes(stsd.from + 8, stsd.to).some(function (x) { return x.type === 'alac'; })) continue;
      var sz = child(stbl, 'stsz'), sc = child(stbl, 'stsc'), co = child(stbl, 'stco'), co64 = !co && child(stbl, 'co64');
      co = co || co64;
      if (!sz || !sc || !co) return 0;
      var fixed = dv.getUint32(sz.from + 4), n = dv.getUint32(sz.from + 8), chunks = dv.getUint32(co.from + 4), runs = dv.getUint32(sc.from + 4);
      for (var k = 0, r = 0, ch = 1; ch <= chunks && k < n; ch++) {
        while (r + 1 < runs && dv.getUint32(sc.from + 8 + (r + 1) * 12) <= ch) r++;
        var per = dv.getUint32(sc.from + 12 + r * 12);
        var at = co64 ? dv.getUint32(co.from + ch * 8) * 4294967296 + dv.getUint32(co.from + ch * 8 + 4) : dv.getUint32(co.from + 4 + ch * 4);
        for (var j = 0; j < per && k < n; j++, k++) {
          var size = fixed || dv.getUint32(sz.from + 12 + k * 4);
          if (at + size > b.length) return bad;   // cut off from here
          if (!frameOk(b, at, size, channels, frameLength)) bad++;
          at += size;
        }
      }
      return bad;
    }
  } catch (e) { /* tables that run past their boxes: what was read so far */ }
  return bad;
}

self.onmessage = function (ev) {
  var d = ev.data || {};
  if (d.op === 'open') {
    Promise.resolve(d.file).then(function (file) { return file.arrayBuffer(); }).then(function (buf) {
      // openTrack copies the bytes into the decoder; this copy is dropped.
      var bytes = new Uint8Array(buf), damaged = d.channels > 0 && d.frameLength > 0 ? damagedFrames(bytes, d.channels, d.frameLength) : 0;
      track = openTrack(bytes);
      buf = bytes = null;
      self.postMessage({
        id: d.id,
        info: track && { sampleRate: track.sampleRate, channels: track.channels, bits: track.bits, samples: track.samples, bytesPerSample: track.bytesPerSample, damaged: damaged }
      });
    }).catch(function (err) {
      self.postMessage({ id: d.id, error: String(err && err.message || err) });
    });
    return;
  }
  if (d.op === 'read') {
    try {
      if (!track) throw new Error('no ALAC track is open');
      var bytes = decodeTrack(track, d.from, d.count);
      self.postMessage({ id: d.id, bytes: bytes }, [bytes.buffer]);
    } catch (err) {
      self.postMessage({ id: d.id, error: String(err && err.message || err) });
    }
  }
};
