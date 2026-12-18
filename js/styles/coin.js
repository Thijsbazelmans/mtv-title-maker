// The coin family: Color Coin, White Coin and Circle Swipe.
//
// In: every line (or word) pops in squashed and a little low, flicks through
// green -> pink -> a third colour, lands on white, and eases up into place. It
// is a coin turning towards a camera at the frame centre: lower units start
// higher, flatter and open up more slowly, and words left of centre lean back
// while words right of centre lean forward (perspective), until they're flat.
// Out: the same move carried on upward. The unit keeps rising, turns away
// (squashing towards its top edge), flashes the colours in reverse and is gone.
//
// Measured frame by frame at 60 fps:
// - Color Coin: Expression 02 of the motion graphics guide, line by line.
// - Circle Swipe: the type in the guide's Circle Swipe example, word by word;
//   the same move, a word every 2.8 frames, always yellow as the third colour.
//   (The circles in that example reveal the footage, not the type.)
// - White Coin: Color Coin without the colour flashes.

import { PALETTE } from '../palette.js';

const SETTLE = 1.4;         // the in is fully at rest this long after appearing (s)
const RISE_TAU = 0.27;      // exponential ease of the rise (s)
const OUT_TIME = 0.9;       // the out takes this long per unit (s)
const CAMERA = 2.8;         // camera distance in short sides of the frame (perspective)

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// y = baseline height as a share of the frame (0 top, 1 bottom).
// Rise (in line pitches) and starting squash per style, measured per line.
const COLOR_COIN_RISE = (y) => clamp(0.65 - 0.106 * (y - 0.223), 0.45, 0.75);
const COLOR_COIN_SQUASH = (y) => clamp(0.778 - 0.272 * (y - 0.223), 0.5, 0.85);
// Circle Swipe rises further, and much more so near the top of the frame.
const CIRCLE_SWIPE_RISE = (y) => clamp(0.82 - 2.3 * (y - 0.49), 0.35, 1.05);
const CIRCLE_SWIPE_SQUASH = (y) => clamp(0.77 - 0.8 * (y - 0.49), 0.55, 0.85);
const unfoldTauAt = (y) => Math.min(0.16, Math.max(0.06, 0.075 + 0.09 * (y - 0.223)));

// 1 at a = 0, exponential decay, exactly 0 at a = end.
function decay(a, tau, end) {
  if (a <= 0) return 1;
  if (a >= end) return 0;
  const tail = Math.exp(-end / tau);
  return (Math.exp(-a / tau) - tail) / (1 - tail);
}

const unitOf = (w, mode) => (mode === 'word' ? w.index : w.line);
const unitCount = (L, mode) => (mode === 'word' ? L.words.length : L.lines);

// Horizontal lean (shear per unit of height) of a word tilted so that
// sin(angle) = s, seen from a camera at the frame centre.
function lean(w, L, s) {
  const xc = w.x + w.width / 2 - L.width / 2;
  return (xc * s) / (CAMERA * Math.min(L.width, L.height));
}

function makeCoin({ id, name, stagger, third, riseAt = COLOR_COIN_RISE, squashAt = COLOR_COIN_SQUASH }) {
  // Colour `a` seconds after a unit appears (or before it disappears).
  const colourAt = (a, unit) => {
    if (!third) return null;
    if (a < 4 / 60) return PALETTE.green;
    if (a < 8 / 60) return PALETTE.pink;
    if (a < 13 / 60) return third(unit);
    return null;
  };

  return {
    id,
    name,
    usesMode: true,

    in: {
      length: (L, mode) => (unitCount(L, mode) ? (unitCount(L, mode) - 1) * stagger + SETTLE : 0),
      at(w, t, L, mode) {
        const unit = unitOf(w, mode);
        // The microsecond nudge keeps float rounding from shifting a frame.
        const age = t - unit * stagger + 1e-6;
        if (age < 0) return { hidden: true };
        const y = w.baseline / L.height;
        const dy = riseAt(y) * L.pitch * decay(age, RISE_TAU, SETTLE);
        const sy = 1 - (1 - squashAt(y)) * decay(age, unfoldTauAt(y), SETTLE);
        const c = -lean(w, L, Math.sqrt(1 - sy * sy)); // top edge towards the camera
        return { dy, m: [1, 0, c, sy, 0, 0], colour: colourAt(age, unit) };
      },
    },

    out: {
      length: (L, mode) => (unitCount(L, mode) ? (unitCount(L, mode) - 1) * stagger + OUT_TIME : 0),
      // `t` = seconds since the out started. Units leave in reading order.
      at(w, t, L, mode) {
        const unit = unitOf(w, mode);
        const age = t - unit * stagger + 1e-6;
        if (age <= 0) return null;
        if (age >= OUT_TIME) return { hidden: true };
        const left = OUT_TIME - age; // time until gone: the in, played backwards
        const y = 1 - w.baseline / L.height; // mirrored: it rises away
        const dy = -riseAt(y) * L.pitch * decay(left, RISE_TAU, OUT_TIME);
        const sy = 1 - (1 - squashAt(y)) * decay(left, unfoldTauAt(y), OUT_TIME);
        const c = lean(w, L, Math.sqrt(1 - sy * sy)); // bottom edge towards the camera
        const top = L.asc; // squash towards the top edge
        return { dy, m: [1, 0, c, sy, c * top, top * (sy - 1)], colour: colourAt(left, unit) };
      },
    },
  };
}

export const colorCoin = makeCoin({
  id: 'color-coin',
  name: 'Color Coin',
  stagger: 6 / 60,
  third: (unit) => (unit % 2 === 0 ? PALETTE.yellow : PALETTE.red),
});

export const whiteCoin = makeCoin({
  id: 'white-coin',
  name: 'White Coin',
  stagger: 6 / 60,
  third: null,
});

export const circleSwipe = makeCoin({
  id: 'circle-swipe',
  name: 'Circle Swipe',
  stagger: 2.8 / 60,
  third: () => PALETTE.yellow,
  riseAt: CIRCLE_SWIPE_RISE,
  squashAt: CIRCLE_SWIPE_SQUASH,
});
