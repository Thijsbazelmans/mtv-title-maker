// Every animation style. Each has an `in` and an `out`; pick any in with any out.
// To add a style: write a module like coin.js or word-pan.js and list it here.
//
// in.at(word, t, L, mode)  -> how the word looks t seconds into the title
// out.at(word, t, L, mode) -> how it looks t seconds after the out started
// Both return null (no change) or { hidden, dx, dy, m, colour }, where m is a
// canvas transform [a, b, c, d, e, f] around the word's left end on the baseline.

import { PALETTE } from '../palette.js';
import { BACKGROUND, fillWord } from '../type.js';
import { colorCoin, whiteCoin, circleSwipe } from './coin.js';
import { wordPan } from './word-pan.js';
import { colorPop, whitePop, appear, drawDots } from './dots.js';

// Grotesk styles move whole words; Display styles (face: 'display') move dots.
export const STYLES = [colorCoin, whiteCoin, circleSwipe, wordPan, colorPop, whitePop, appear];

export const stylesFor = (face) => STYLES.filter((s) => (s.face || 'grotesk') === face);

export const findStyle = (id) => STYLES.find((s) => s.id === id) || null;

// Draws one frame. `t` is style time (seconds times the speed); `outAt` is the
// style time the out starts, or null to hold to the end. A null inStyle means
// the title is on screen from the first frame. `transparent` leaves the
// background empty (for the ProRes 4444 export) instead of black.
export function drawFrame(ctx, L, t, { inStyle, outStyle, outAt, mode, transparent = false }) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (transparent) {
    ctx.clearRect(0, 0, L.width, L.height);
  } else {
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, L.width, L.height);
  }
  if (L.face === 'display') {
    drawDots(ctx, L, t, { inStyle, outStyle, outAt, mode, transparent });
    ctx.restore();
    return;
  }
  ctx.font = L.font;
  ctx.letterSpacing = `${L.tracking}px`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  for (const w of L.words) {
    const a = inStyle ? inStyle.in.at(w, t, L, mode) : null;
    if (a && a.hidden) continue;
    const b = outStyle && outAt !== null ? outStyle.out.at(w, t - outAt, L, mode) : null;
    if (b && b.hidden) continue;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(w.x + (a?.dx || 0) + (b?.dx || 0), w.baseline + (a?.dy || 0) + (b?.dy || 0));
    if (a?.m) ctx.transform(...a.m);
    if (b?.m) ctx.transform(...b.m);
    ctx.fillStyle = b?.colour || a?.colour || PALETTE.white;
    fillWord(ctx, w);
  }
  ctx.restore();
}
