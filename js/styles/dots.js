// Display styles: the dot typeface animated dot by dot.
//
// Measured frame by frame at 60 fps from the motion graphics guide
// (Typography: Display, the word MADE):
// - Appear (Expression 01, "Appearing"): a new letter every 4 frames. All its
//   dots appear at once as thin rings (31% of full size), jump to 63% two
//   frames later and then swell slowly into each other, full size after 83
//   frames (GROW below, averaged over all four letters; we stop at frame 63,
//   see GROW). The holes stay the
//   same size throughout.
// - Color Pop (Expression 03, "Popping up with color"): the dots pop in one by
//   one in random order (52 dots in 0.8 s), each on the same growth curve
//   from 3.25 frames in, flashing green 4 frames -> pink 4 -> yellow 5 -> white.
// - White Pop: Color Pop without the colours.
// Outs (not in the guide): the in played backwards, faster. Appear shrinks the
// letters away in reading order; the pops shrink the dots away in random order
// and flash the colours in reverse.

import { PALETTE } from '../palette.js';
import { BACKGROUND } from '../type.js';

const FPS = 60;
// Disc radius as a share of its full size, per frame (60 fps) after appearing.
// The reference keeps swelling by less than 1% until frame 83; the curve ends
// at frame 63 instead (scaled up by 0.9%), so a held title is truly still.
const GROW = [
  0.3137, 0.3708, 0.6389, 0.6981, 0.729, 0.755, 0.7743, 0.7906, 0.8048, 0.8173, 0.8303, 0.8402,
  0.8481, 0.8582, 0.8652, 0.8739, 0.8799, 0.8877, 0.8927, 0.8983, 0.9048, 0.9077, 0.913, 0.9189,
  0.9215, 0.925, 0.9309, 0.9344, 0.9363, 0.94, 0.9446, 0.9479, 0.9503, 0.9525, 0.9558, 0.9591,
  0.9619, 0.9641, 0.9664, 0.9678, 0.9701, 0.9728, 0.9753, 0.9777, 0.9798, 0.9811, 0.9816, 0.9829,
  0.9845, 0.9854, 0.9877, 0.9886, 0.9912, 0.9924, 0.9935, 0.9945, 0.9954, 0.996, 0.9965, 0.997,
  0.9979, 0.9987, 0.9994, 1,
];
const GROW_END = (GROW.length - 1) / FPS; // full size after 1.05 s

function grow(a) {
  const f = Math.max(0, a * FPS);
  if (f >= GROW.length - 1) return 1;
  const i = Math.floor(f);
  return GROW[i] + (GROW[i + 1] - GROW[i]) * (f - i);
}

// Colour `a` seconds after a dot appears (or before it disappears).
const flash = (a) => (a < 4 / 60 ? PALETTE.green : a < 8 / 60 ? PALETTE.pink : a < 13 / 60 ? PALETTE.yellow : null);

// ---- Appear ------------------------------------------------------------------

const APPEAR_STAGGER = 4 / 60;
const APPEAR_OUT = 0.6; // seconds per unit for the out

const unitOf = (d, mode) => (mode === 'line' ? d.line : mode === 'word' ? d.word : d.letter);
const unitCount = (L, mode) => (mode === 'line' ? L.lines : mode === 'word' ? L.words : L.letters);

export const appear = {
  id: 'appear',
  name: 'Appear',
  face: 'display',
  usesMode: true,

  in: {
    length: (L, mode) => (unitCount(L, mode) ? (unitCount(L, mode) - 1) * APPEAR_STAGGER + GROW_END : 0),
    at(d, t, L, mode) {
      const start = unitOf(d, mode) * APPEAR_STAGGER;
      const age = t - start + 1e-6; // the nudge keeps float rounding from shifting a frame
      if (age < 0) return { hidden: true };
      return { r: grow(age), z: start };
    },
  },

  out: {
    length: (L, mode) => (unitCount(L, mode) ? (unitCount(L, mode) - 1) * APPEAR_STAGGER + APPEAR_OUT : 0),
    at(d, t, L, mode) {
      const age = t - unitOf(d, mode) * APPEAR_STAGGER + 1e-6;
      if (age <= 0) return null;
      if (age >= APPEAR_OUT) return { hidden: true };
      return { r: grow(APPEAR_OUT - age) / grow(APPEAR_OUT) };
    },
  },
};

// ---- Pops --------------------------------------------------------------------

const POP_SPREAD = 0.8;     // the reference pops 52 dots in 0.8 s...
const POP_DOTS = 52;
const POP_OFFSET = 3.25 / 60; // ...each starting this far along the growth curve
const POP_OUT = 0.6;        // seconds per dot for the out

// Time over which all dots pop: grows with the cube root of the number of dots,
// so a long title takes a little longer without dragging on (330 dots: 1.5 s).
const spread = (L) => (L.dots.length > 1 ? POP_SPREAD * Math.cbrt(L.dots.length / POP_DOTS) : 0);

function makePop({ id, name, colours }) {
  return {
    id,
    name,
    face: 'display',
    usesMode: false,

    in: {
      length: (L) => (L.dots.length ? spread(L) + GROW_END - POP_OFFSET : 0),
      at(d, t, L) {
        const start = d.popIn * spread(L);
        const age = t - start + 1e-6;
        if (age < 0) return { hidden: true };
        return { r: grow(age + POP_OFFSET), colour: colours ? flash(age) : null, z: start };
      },
    },

    out: {
      length: (L) => (L.dots.length ? spread(L) + POP_OUT : 0),
      at(d, t, L) {
        const age = t - d.popOut * spread(L) + 1e-6;
        if (age <= 0) return null;
        if (age >= POP_OUT) return { hidden: true };
        const left = POP_OUT - age;
        return { r: grow(left + POP_OFFSET) / grow(POP_OUT + POP_OFFSET), colour: colours ? flash(left) : null };
      },
    },
  };
}

export const colorPop = makePop({ id: 'color-pop', name: 'Color Pop', colours: true });
export const whitePop = makePop({ id: 'white-pop', name: 'White Pop', colours: false });

// ---- Drawing -----------------------------------------------------------------

// Draws the dots of a Display title: discs first (newest on top), then every
// hole on top of all of them, as in the guide, where no disc ever covers a hole.
export function drawDots(ctx, L, t, { inStyle, outStyle, outAt, mode, transparent }) {
  const shown = [];
  for (const d of L.dots) {
    const a = inStyle ? inStyle.in.at(d, t, L, mode) : null;
    if (a && a.hidden) continue;
    const b = outStyle && outAt !== null ? outStyle.out.at(d, t - outAt, L, mode) : null;
    if (b && b.hidden) continue;
    shown.push({
      d,
      r: (a?.r ?? 1) * (b?.r ?? 1) * L.disc,
      colour: b?.colour || a?.colour || PALETTE.white,
      z: a?.z ?? 0,
    });
  }
  shown.sort((p, q) => p.z - q.z || p.d.index - q.d.index);

  for (const s of shown) {
    ctx.fillStyle = s.colour;
    ctx.beginPath();
    ctx.arc(s.d.x, s.d.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!shown.length) return;
  ctx.save();
  if (transparent) ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = BACKGROUND;
  ctx.beginPath();
  for (const s of shown) {
    ctx.moveTo(s.d.x + L.hole, s.d.y);
    ctx.arc(s.d.x, s.d.y, L.hole, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();
}
