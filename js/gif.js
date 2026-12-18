// Animated GIF export: black background, loops forever. gifenc (vendor/gifenc.esm.js,
// MIT) writes the file; the palette and colour matching are done here.
import { GIFEncoder } from '../vendor/gifenc.esm.js';
import { PALETTE } from './palette.js';

// Every pixel the styles draw is black, a text colour, or an anti-aliased mix of
// the two (letter edges, scaling). So one fixed palette fits every frame: black
// plus 51 steps from black to each text colour, 256 colours in all. No dithering,
// no per-frame palettes, so flat colours stay flat and nothing flickers.
const INKS = ['white', 'green', 'pink', 'yellow', 'red'].map((name) => {
  const n = parseInt(PALETTE[name].slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
});
const STEPS = 51;
const COLOURS = [[0, 0, 0]];
for (const ink of INKS) {
  for (let k = 1; k <= STEPS; k++) COLOURS.push(ink.map((v) => Math.round((v * k) / STEPS)));
}

// Nearest palette colour: for each text colour, find how far along black -> colour
// the pixel sits, and compare the palette steps around that point.
function nearest(r, g, b) {
  let best = 0;
  let bestErr = r * r + g * g + b * b;
  INKS.forEach(([cr, cg, cb], i) => {
    const along = (r * cr + g * cg + b * cb) / (cr * cr + cg * cg + cb * cb);
    const k = Math.round(along * STEPS);
    for (let s = Math.max(1, k - 1); s <= Math.min(STEPS, k + 1); s++) {
      const idx = 1 + i * STEPS + (s - 1);
      const [pr, pg, pb] = COLOURS[idx];
      const err = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (err < bestErr) {
        bestErr = err;
        best = idx;
      }
    }
  });
  return best;
}

// Draws `frames` frames with draw(i) into ctx and returns the GIF as bytes. delays
// are in hundredths of a second (what GIF stores). Frames identical to the one
// before (holds) are merged into one longer frame, which keeps the file small.
export async function encodeGif({ ctx, width, height, frames, delays, draw, onProgress, yieldToBrowser }) {
  const gif = GIFEncoder();
  const cache = new Map();
  let pending = null;
  let pendingDelay = 0;
  let first = true;
  const write = () => {
    gif.writeFrame(pending, width, height, {
      delay: pendingDelay * 10, // gifenc takes milliseconds
      ...(first ? { palette: COLOURS, repeat: 0 } : {}), // global palette, loop forever
    });
    first = false;
  };

  for (let i = 0; i < frames; i++) {
    draw(i);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const index = new Uint8Array(width * height);
    for (let p = 0, q = 0; p < index.length; p++, q += 4) {
      const r = rgba[q];
      const g = rgba[q + 1];
      const b = rgba[q + 2];
      if (!(r | g | b)) continue; // black: index 0
      const key = (r << 16) | (g << 8) | b;
      let c = cache.get(key);
      if (c === undefined) {
        c = nearest(r, g, b);
        cache.set(key, c);
      }
      index[p] = c;
    }
    if (pending && sameFrame(pending, index)) {
      pendingDelay += delays[i];
    } else {
      if (pending) write();
      pending = index;
      pendingDelay = delays[i];
    }
    onProgress(i + 1, frames);
    await yieldToBrowser();
  }
  write();
  gif.finish();
  return gif.bytesView();
}

function sameFrame(a, b) {
  const x = new Uint32Array(a.buffer, 0, a.length >> 2);
  const y = new Uint32Array(b.buffer, 0, b.length >> 2);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  for (let i = x.length << 2; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
