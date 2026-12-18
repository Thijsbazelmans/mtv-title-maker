// Apple ProRes 4444 with alpha (transparent background), encoded in the browser by
// FFmpeg compiled to WebAssembly (vendor/ffmpeg-core, GPL; see the licence file
// there). Loaded only when someone exports ProRes: the encoder is a 32 MB download
// the first time, cached by the browser after that.
import { FFmpeg } from '../vendor/ffmpeg/index.js';

const CORE_URL = new URL('../vendor/ffmpeg-core/ffmpeg-core.js', import.meta.url).href;
const WASM_URL = new URL('../vendor/ffmpeg-core/ffmpeg-core.wasm', import.meta.url).href;
const WASM_BYTES = 32232419; // for the progress bar (the server may send it compressed)

let encoder = null; // one FFmpeg per page, reused by later exports

async function download(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn’t load the ProRes encoder (${res.status}).`);
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / WASM_BYTES));
  }
  return URL.createObjectURL(new Blob(parts, { type: 'application/wasm' }));
}

function loadEncoder(onProgress) {
  if (!encoder) {
    encoder = (async () => {
      const wasmURL = await download(WASM_URL, onProgress);
      try {
        const ff = new FFmpeg();
        await ff.load({ coreURL: CORE_URL, wasmURL });
        return ff;
      } finally {
        URL.revokeObjectURL(wasmURL);
      }
    })().catch((err) => {
      encoder = null; // try again on the next export
      throw err;
    });
  }
  return encoder;
}

const canvasToPng = (canvas) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error('Couldn’t draw a frame.'))), 'image/png'),
  );

// Draws `frames` frames with draw(i) into `canvas` (transparent background) and
// returns the finished .mov as bytes. onProgress(stage, done, total) with stage
// 'load' (done = fraction), 'draw' or 'encode' (done = frames).
export async function encodeProRes({ canvas, frames, rate: [num, den], draw, onProgress, onFrame }) {
  const ff = await loadEncoder((p) => onProgress('load', p, 1));
  const names = [];
  const log = [];
  const onLog = ({ message }) => {
    log.push(message);
    if (log.length > 40) log.shift();
    const m = /frame=\s*(\d+)/.exec(message);
    if (m) onProgress('encode', Number(m[1]), frames);
  };
  try {
    for (let i = 0; i < frames; i++) {
      draw(i);
      onFrame?.(i);
      const name = `f${String(i).padStart(5, '0')}.png`;
      await ff.writeFile(name, await canvasToPng(canvas));
      names.push(name);
      onProgress('draw', i + 1, frames);
    }

    ff.on('log', onLog);
    const rate = `${num}/${den}`;
    const code = await ff.exec([
      '-hide_banner', '-nostdin', '-y',
      '-framerate', rate, '-i', 'f%05d.png',
      // RGBA -> 10-bit 4:4:4 + alpha at video levels, tagged Rec.709 (1-1-1) in the
      // file and in every frame header, like the MP4.
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le,' +
        'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le',
      '-alpha_bits', '16', '-vendor', 'apl0',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
      '-movflags', '+write_colr', '-r', rate,
      'out.mov',
    ]);
    ff.off('log', onLog);
    if (code !== 0) {
      console.error(log.join('\n'));
      throw new Error('The ProRes encoder stopped with an error.');
    }
    names.push('out.mov');
    const mov = repairForApple(await ff.readFile('out.mov'));
    onProgress('encode', frames, frames);
    return mov;
  } finally {
    ff.off('log', onLog);
    for (const name of names) await ff.deleteFile(name).catch(() => {});
  }
}

// ---- Making FFmpeg 5.1's ProRes 4444 + alpha readable by Apple ------------------
//
// This FFmpeg build (5.1) has three bugs in ProRes with alpha, all fixed upstream in
// December 2023 (FFmpeg 6.1.1 / 7.0) but not in any browser build yet:
//  1. frame headers say bitstream version 0, which by the spec (SMPTE RDD 36) means
//     4:2:2 without alpha, so Apple's decoder ignores the alpha (title on black);
//  2. reserved bits are set in the alpha byte of the frame header;
//  3. a slice's alpha data that ends on a new value misses its closing run code, so
//     Apple's decoder rejects that frame (FFmpeg ticket #10255, commit 9109273e3b:
//     "blinking black rectangles on random frames" in QuickTime).
// FFmpeg's own decoder shrugs all three off. repairForApple() fixes them in the
// finished file: 1 and 2 by rewriting two header fields, 3 by adding the missing
// one-bit run code, which fits in the slice's last byte unless that byte is full;
// then the slice grows by one byte and the frame and container sizes follow.
// Nothing else in the file changes.
export function repairForApple(mov) {
  const view = new DataView(mov.buffer, mov.byteOffset, mov.byteLength);
  const t = readTables(view);
  if (!t) throw new Error('Couldn’t finish the ProRes file.');

  const parts = [];
  const newSizes = [];
  const shiftBefore = []; // bytes added before each sample
  let cursor = 0;
  let growth = 0;
  t.samples.forEach(({ offset, size }, i) => {
    if (offset < cursor) throw new Error('Couldn’t finish the ProRes file.');
    shiftBefore.push(growth);
    const grown = repairFrame(mov, view, offset, size);
    if (grown) {
      parts.push(mov.subarray(cursor, offset), grown);
      cursor = offset + size;
      growth += grown.length - size;
      newSizes.push(grown.length);
    } else {
      newSizes.push(size);
    }
  });
  if (!growth) return mov;

  // Frames grew: rebuild the file and correct the sample tables and mdat size.
  if (t.tablesAt < cursor || t.stsz.fixed) throw new Error('Couldn’t finish the ProRes file.');
  parts.push(mov.subarray(cursor));
  const out = new Uint8Array(mov.length + growth);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  const o = new DataView(out.buffer);
  newSizes.forEach((size, i) => o.setUint32(t.stsz.entriesAt + growth + 4 * i, size));
  t.chunks.first.forEach((sample, c) => {
    const p = t.chunks.entriesAt + growth + (t.chunks.wide ? 8 : 4) * c;
    if (t.chunks.wide) o.setBigUint64(p, o.getBigUint64(p) + BigInt(shiftBefore[sample]));
    else o.setUint32(p, o.getUint32(p) + shiftBefore[sample]);
  });
  if (t.mdat.wide) o.setBigUint64(t.mdat.at + 8, o.getBigUint64(t.mdat.at + 8) + BigInt(growth));
  else if (o.getUint32(t.mdat.at) !== 0) o.setUint32(t.mdat.at, o.getUint32(t.mdat.at) + growth);
  return out;
}

// Fixes one frame. Header fixes and in-byte run codes are written in place; returns
// a new, longer copy of the frame only if a slice needs an extra byte.
function repairFrame(mov, view, at, size) {
  const fail = () => {
    throw new Error('Couldn’t finish the ProRes file.');
  };
  if (view.getUint32(at) !== size || view.getUint32(at + 4) !== 0x69637066) fail(); // 'icpf'
  const fh = at + 8;
  const fhSize = view.getUint16(fh);
  const width = view.getUint16(fh + 8);
  const height = view.getUint16(fh + 10);
  if ((mov[fh + 12] >> 2) & 3) fail(); // interlaced: never made here
  view.setUint16(fh + 2, 1); // fix 1: bitstream version 1
  mov[fh + 17] &= 0x0f; // fix 2: reserved bits off, alpha type kept
  const alphaType = mov[fh + 17];
  if (alphaType !== 1 && alphaType !== 2) return null; // no alpha
  const abits = alphaType === 1 ? 8 : 16;
  const dbits = abits === 8 ? 4 : 7;

  const pic = fh + fhSize;
  const picHdr = mov[pic] >> 3;
  const sliceCount = view.getUint16(pic + 5);
  const log2SliceMbs = mov[pic + 7] >> 4;
  const mbWidth = Math.ceil(width / 16);
  const index = pic + picHdr;
  let slice = index + 2 * sliceCount;
  let sliceMbs = 1 << log2SliceMbs;
  let mbX = 0;
  const grow = []; // slice numbers that need an extra byte

  for (let i = 0; i < sliceCount; i++) {
    const sliceSize = view.getUint16(index + 2 * i);
    while (mbWidth - mbX < sliceMbs) sliceMbs >>= 1;
    const coeffs = sliceMbs * 256;
    mbX += sliceMbs;
    if (mbX === mbWidth) {
      sliceMbs = 1 << log2SliceMbs;
      mbX = 0;
    }

    const sh = mov[slice] >> 3;
    const y = view.getUint16(slice + 2);
    const u = view.getUint16(slice + 4);
    const v = sh > 7 ? view.getUint16(slice + 6) : sliceSize - sh - y - u;
    const aStart = slice + sh + y + u + v;
    const aBits = (slice + sliceSize - aStart) * 8;
    if (aBits <= 0) fail();

    // Walk the alpha codes: [value][run code] ... A run code is '1' (no repeats)
    // or '0' + 4 bits (or 4 zero bits + 11 bits) repeats.
    let pos = 0;
    const bit = () => {
      if (pos >= aBits) fail();
      const b = (mov[aStart + (pos >> 3)] >> (7 - (pos & 7))) & 1;
      pos++;
      return b;
    };
    const bits = (n) => {
      let r = 0;
      for (let k = 0; k < n; k++) r = (r << 1) | bit();
      return r;
    };
    let idx = 0;
    let endsOnValue = false;
    for (;;) {
      const full = bit(); // read first: `pos += bit() ? …` would use the old pos
      pos += full ? abits : dbits; // a value: full, or a small difference
      if (pos > aBits) fail();
      if (++idx >= coeffs) {
        endsOnValue = true;
        break;
      }
      if (bit()) continue; // run code '1': the next value follows
      let run = bits(4);
      if (!run) run = bits(11);
      idx += run;
      if (idx >= coeffs) break;
    }
    if (endsOnValue) {
      // fix 3: the missing run code '1' after the last value
      if (pos < aBits) mov[aStart + (pos >> 3)] |= 0x80 >> (pos & 7);
      else grow.push(i);
    }
    slice += sliceSize;
  }
  if (slice - at !== size) fail();
  if (!grow.length) return null;

  // Rebuild the frame with one extra byte (the run code, then padding) per slice.
  const out = new Uint8Array(size + grow.length);
  const o = new DataView(out.buffer);
  let src = at;
  let dst = 0;
  slice = index + 2 * sliceCount;
  const growSet = new Set(grow);
  for (let i = 0; i < sliceCount; i++) {
    const end = slice + view.getUint16(index + 2 * i);
    if (growSet.has(i)) {
      out.set(mov.subarray(src, end), dst);
      dst += end - src;
      out[dst++] = 0x80;
      src = end;
    }
    slice = end;
  }
  out.set(mov.subarray(src, at + size), dst);
  const shift = (p) => p - at; // positions before the first grown slice don't move
  o.setUint32(0, out.length); // frame size
  o.setUint32(shift(pic) + 1, view.getUint32(pic + 1) + grow.length); // picture data size
  for (const i of grow) {
    const p = shift(index) + 2 * i;
    o.setUint16(p, view.getUint16(index + 2 * i) + 1);
  }
  return out;
}

// Sample positions and the tables that store them (stsz, stco/co64, stsc).
function readTables(view) {
  const box = (start, end, type) => {
    for (let at = start; at + 8 <= end; ) {
      let size = view.getUint32(at);
      let body = at + 8;
      if (size === 1) {
        size = Number(view.getBigUint64(at + 8));
        body = at + 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < 8) return null;
      if (view.getUint32(at + 4) === type) return { at, body, end: at + size, wide: body - at === 16 };
      at += size;
    }
    return null;
  };
  const fourcc = (s) => [...s].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  const mdat = box(0, view.byteLength, fourcc('mdat'));
  let node = { body: 0, end: view.byteLength };
  for (const name of ['moov', 'trak', 'mdia', 'minf', 'stbl']) {
    node = box(node.body, node.end, fourcc(name));
    if (!node) return null;
  }
  const stsz = box(node.body, node.end, fourcc('stsz'));
  const stsc = box(node.body, node.end, fourcc('stsc'));
  const co = box(node.body, node.end, fourcc('stco')) || box(node.body, node.end, fourcc('co64'));
  if (!mdat || !stsz || !stsc || !co) return null;
  const wide = view.getUint32(co.at + 4) === fourcc('co64');

  const fixed = view.getUint32(stsz.body + 4);
  const count = view.getUint32(stsz.body + 8);
  const sizeOf = (i) => fixed || view.getUint32(stsz.body + 12 + 4 * i);

  const runs = [];
  for (let k = 0, n = view.getUint32(stsc.body + 4); k < n; k++) {
    const p = stsc.body + 8 + 12 * k;
    runs.push({ first: view.getUint32(p), per: view.getUint32(p + 4) });
  }

  const chunkCount = view.getUint32(co.body + 4);
  const entriesAt = co.body + 8;
  const samples = [];
  const first = [];
  for (let c = 0; c < chunkCount && samples.length < count; c++) {
    let at = wide ? Number(view.getBigUint64(entriesAt + 8 * c)) : view.getUint32(entriesAt + 4 * c);
    first.push(samples.length);
    const run = runs.filter((r) => r.first <= c + 1).pop();
    for (let s = 0; s < (run ? run.per : 1) && samples.length < count; s++) {
      const size = sizeOf(samples.length);
      samples.push({ offset: at, size });
      at += size;
    }
  }
  if (samples.length !== count) return null;
  return {
    samples,
    tablesAt: Math.min(stsz.at, co.at),
    stsz: { fixed, entriesAt: stsz.body + 12 },
    chunks: { wide, entriesAt, first },
    mdat,
  };
}
