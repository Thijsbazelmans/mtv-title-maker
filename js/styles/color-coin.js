// "Color Coin" (Expression 02 in the MTV motion graphics guide).
//
// In: every line (or word) pops in squashed and a little low, flicks through
// green -> pink -> yellow or red, lands on white, and eases up into place.
// Out (taken from the guide's Circle Swipe example): the words slide right,
// speeding up, the later ones a little ahead so the gaps widen, and blink out
// one by one, last word first.
// All numbers below were measured frame by frame from the 60 fps references.

import { PALETTE } from '../palette.js';

const FONT_FAMILY = '"Host Grotesk"';
const FONT_WEIGHT = 800;

// Type size and leading, relative to the frame's short side and the font size.
const SIZE = 0.1507;        // font size = 15.07% of the short side (1080 -> ~163 px)
const LEADING = 0.837;      // line pitch = 83.7% of the font size
const TRACKING = -0.033;    // letter spacing, in em
const SAFE = 0.86;          // the text block never grows past 86% of the frame

// Timing, in seconds at speed 1x.
const STAGGER = 6 / 60;     // a new line (or word) every 6 frames at 60 fps
const COLOURS = [           // colour sequence after a unit appears
  { until: 4 / 60, colour: () => PALETTE.green },
  { until: 8 / 60, colour: () => PALETTE.pink },
  { until: 13 / 60, colour: (i) => (i % 2 === 0 ? PALETTE.yellow : PALETTE.red) },
];
const SETTLE = 1.4;         // movement fully at rest this long after appearing

// Motion.
const RISE_TAU = 0.27;      // exponential ease of the rise (s)
// The unit stands up from its baseline like a coin turning towards a camera
// at the frame centre, so lower units start a little higher, flatter, and open
// up more slowly. y = baseline height as a share of the frame (0 top, 1 bottom).
const riseAt = (y) => Math.min(0.75, Math.max(0.45, 0.65 - 0.106 * (y - 0.223))); // in line pitches
const squashAt = (y) => Math.min(0.85, Math.max(0.5, 0.778 - 0.272 * (y - 0.223)));
const unfoldTauAt = (y) => Math.min(0.16, Math.max(0.06, 0.075 + 0.09 * (y - 0.223)));

// Out. Each word moves right by OUT_START em * (e^(age / OUT_TAU) - 1) and is
// cut once it has travelled OUT_CUT em. The word before it starts OUT_STAGGER
// later, so the last word leaves first.
const OUT_STAGGER = 3.1 / 60;
const OUT_TAU = 0.245;
const OUT_START = 0.033;    // em
const OUT_CUT = 0.95;       // em
const OUT_CUT_AGE = OUT_TAU * Math.log(OUT_CUT / OUT_START + 1); // ~0.83 s

function font(px) {
  return `${FONT_WEIGHT} ${px}px ${FONT_FAMILY}`;
}

// 1 at a = 0, exponential decay, exactly 0 at a = end.
function decay(a, tau, end) {
  if (a <= 0) return 1;
  if (a >= end) return 0;
  const tail = Math.exp(-end / tau);
  return (Math.exp(-a / tau) - tail) / (1 - tail);
}

function measureBlock(ctx, lines, px) {
  ctx.font = font(px);
  ctx.letterSpacing = `${TRACKING * px}px`;
  const widths = lines.map((l) => (l ? ctx.measureText(l).width : 0));
  // Font-level ascent and descent, so the layout doesn't jump with the content.
  const asc = ctx.measureText('Hdfl').actualBoundingBoxAscent;
  const desc = ctx.measureText('gjpqy').actualBoundingBoxDescent;
  const pitch = px * LEADING;
  return {
    widths,
    asc,
    desc,
    pitch,
    width: Math.max(0, ...widths),
    height: asc + (lines.length - 1) * pitch + desc,
  };
}

export default {
  id: 'color-coin',
  name: 'Color Coin',
  background: PALETTE.black,

  // Builds everything the drawing needs. Run again whenever a setting changes.
  layout(ctx, { text, align, mode, width, height, size = 1 }) {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    while (lines.length > 1 && lines[0] === '') lines.shift();

    let px = Math.round(SIZE * Math.min(width, height) * size);
    let m = measureBlock(ctx, lines, px);
    const fit = Math.min(1, (SAFE * width) / (m.width || 1), (SAFE * height) / (m.height || 1));
    const fitted = fit < 1;
    if (fitted) {
      px = Math.floor(px * fit);
      m = measureBlock(ctx, lines, px);
    }

    const blockX = (width - m.width) / 2;
    const top = (height - m.height) / 2;
    // Words are what gets drawn (the out always works word by word). Each word
    // also knows its "in" unit: its own index in word mode, its line's in line mode.
    const words = [];
    let units = 0;
    lines.forEach((line, li) => {
      if (!line) return;
      const w = m.widths[li];
      const x =
        align === 'center' ? blockX + (m.width - w) / 2 : align === 'right' ? blockX + m.width - w : blockX;
      const baseline = top + m.asc + li * m.pitch;
      const re = /\S+/g;
      let match;
      while ((match = re.exec(line))) {
        const before = line.slice(0, match.index);
        const offset = before ? ctx.measureText(before).width : 0;
        words.push({ text: match[0], x: x + offset, baseline, unit: mode === 'word' ? units++ : units });
      }
      if (mode !== 'word') units++;
    });
    words.forEach((w, i) => (w.index = i));

    return { px, font: font(px), tracking: TRACKING * px, pitch: m.pitch, words, units, width, height, fitted };
  },

  // How long the in takes to land, in seconds at speed 1x.
  animationLength(L) {
    return L.units ? (L.units - 1) * STAGGER + SETTLE : 0;
  },

  // How long the out takes, from the first movement to the last word gone.
  outLength(L) {
    return L.words.length ? (L.words.length - 1) * OUT_STAGGER + OUT_CUT_AGE : 0;
  },

  // Draws one frame. `t` is style time: seconds since the start, times the speed.
  // `outAt` is the style time at which the out starts (leave it out for no out).
  draw(ctx, L, t, { outAt = null } = {}) {
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, L.width, L.height);
    ctx.font = L.font;
    ctx.letterSpacing = `${L.tracking}px`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    const last = L.words.length - 1;
    for (const w of L.words) {
      // The microsecond nudges keep float rounding from shifting a frame.
      const age = t - w.unit * STAGGER + 1e-6;
      if (age < 0) continue;

      let dx = 0;
      if (outAt !== null) {
        const outAge = t - (outAt + (last - w.index) * OUT_STAGGER) + 1e-6;
        if (outAge >= OUT_CUT_AGE) continue;
        if (outAge > 0) dx = OUT_START * L.px * (Math.exp(outAge / OUT_TAU) - 1);
      }

      const phase = COLOURS.find((p) => age < p.until);
      const y = w.baseline / L.height;
      const dy = riseAt(y) * L.pitch * decay(age, RISE_TAU, SETTLE);
      const sy = 1 - (1 - squashAt(y)) * decay(age, unfoldTauAt(y), SETTLE);
      ctx.save();
      ctx.translate(w.x + dx, w.baseline + dy);
      ctx.scale(1, sy);
      ctx.fillStyle = phase ? phase.colour(w.unit) : PALETTE.white;
      ctx.fillText(w.text, 0, 0);
      ctx.restore();
    }
  },
};
