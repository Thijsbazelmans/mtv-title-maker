// House typesetting shared by every style: Host Grotesk ExtraBold, sized to the
// frame, with the user's letter spacing, line spacing and per-gap kerning.
// Measured from the motion graphics guide's references (see the style files).

import { PALETTE } from './palette.js';

const FONT_FAMILY = '"Host Grotesk"';
const FONT_WEIGHT = 800;

const SIZE = 0.1507;      // font size = 15.07% of the short side (1080 -> ~163 px)
const LEADING = 0.837;    // line pitch = 83.7% of the font size
const TRACKING = -0.033;  // house letter spacing, in em
const SAFE = 0.86;        // the text block never grows past 86% of the frame

export const BACKGROUND = PALETTE.black;

export function font(px) {
  return `${FONT_WEIGHT} ${px}px ${FONT_FAMILY}`;
}

// Kerning is stored per gap in the text box: key = index of the character
// after the gap, value = thousandths of an em (as in After Effects).
// Line spacing per line is stored the same way on the line break above the
// line: key = index of that "\n", value = thousandths of an em added.
function setLines(ctx, { text, align, width, height, tracking, leading, kerns, lineGaps }, px) {
  ctx.font = font(px);
  ctx.letterSpacing = `${(TRACKING + tracking / 1000) * px}px`;
  const measure = (s) => (s ? ctx.measureText(s).width : 0);
  // x of character k inside s: includes the font's own kerning before it.
  const charX = (s, k) => measure(s.slice(0, k + 1)) - measure(s[k]);

  const raw = text.split('\n');
  let first = 0;
  let last = raw.length - 1;
  while (first < last && !raw[first].trim()) first++;
  while (last > first && !raw[last].trim()) last--;

  const lines = [];
  let offset = 0;
  let shift = 0; // extra space above this row, summed from the line breaks above it
  raw.forEach((line, i) => {
    const start = offset;
    offset += line.length + 1;
    if (i < first || i > last) return;
    if (i > first) shift += ((lineGaps[start - 1] || 0) / 1000) * px;
    const lead = line.length - line.trimStart().length;
    const t = line.trim();
    const rawStart = start + lead; // index of t[0] in the text box
    // cum[k] = manual kerning added before character k of this line
    const cum = new Array(t.length + 1).fill(0);
    for (let k = 1; k <= t.length; k++) {
      const v = k < t.length ? kerns[rawStart + k] || 0 : 0;
      cum[k] = cum[k - 1] + (v / 1000) * px;
    }
    const words = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(t))) {
      const k0 = m.index;
      const wx = measure(t.slice(0, k0)) + cum[k0];
      // Split the word where a gap was kerned by hand; elsewhere the font's
      // own kerning and shaping stay intact.
      const segs = [];
      let segStart = 0;
      for (let j = 1; j <= m[0].length; j++) {
        if (j === m[0].length || kerns[rawStart + k0 + j]) {
          const k = k0 + segStart;
          segs.push({ text: m[0].slice(segStart, j), x: charX(t, k) + cum[k] - wx });
          segStart = j;
        }
      }
      const end = k0 + m[0].length;
      words.push({
        text: m[0],
        x: wx,
        width: charX(t, end - 1) + measure(t[end - 1]) + cum[end - 1] - wx,
        segs,
      });
    }
    lines.push({ row: i - first, shift, words, width: t ? measure(t) + cum[t.length - 1] : 0 });
  });

  const asc = ctx.measureText('Hdfl').actualBoundingBoxAscent;
  const desc = ctx.measureText('gjpqy').actualBoundingBoxDescent;
  const pitch = px * LEADING * leading;
  const rows = last - first + 1;
  return {
    lines,
    asc,
    desc,
    pitch,
    blockWidth: Math.max(0, ...lines.map((l) => l.width)),
    blockHeight: asc + (rows - 1) * pitch + shift + desc,
  };
}

// Builds everything the drawing needs. Run again whenever a setting changes.
export function typeset(ctx, opts) {
  const o = { size: 1, tracking: 0, leading: 1, kerns: {}, lineGaps: {}, ...opts };
  const { width, height, align } = o;
  let px = Math.round(SIZE * Math.min(width, height) * o.size);
  let s = setLines(ctx, o, px);
  const fit = Math.min(1, (SAFE * width) / (s.blockWidth || 1), (SAFE * height) / (s.blockHeight || 1));
  const fitted = fit < 1;
  if (fitted) {
    px = Math.floor(px * fit);
    s = setLines(ctx, o, px);
  }

  const blockX = (width - s.blockWidth) / 2;
  const top = (height - s.blockHeight) / 2;
  const words = [];
  let line = 0;
  for (const l of s.lines) {
    if (!l.words.length) continue; // an empty line only adds space
    const x =
      align === 'center' ? blockX + (s.blockWidth - l.width) / 2 : align === 'right' ? blockX + s.blockWidth - l.width : blockX;
    const baseline = top + s.asc + l.row * s.pitch + l.shift;
    for (const w of l.words) words.push({ ...w, x: x + w.x, baseline, line, index: words.length });
    line++;
  }

  return {
    px,
    font: font(px),
    tracking: (TRACKING + o.tracking / 1000) * px,
    pitch: s.pitch,
    asc: s.asc,
    words,
    lines: line,
    width,
    height,
    fitted,
    empty: !words.length,
  };
}

// Draws one word at the current transform origin (its left end, on the baseline).
export function fillWord(ctx, w) {
  for (const seg of w.segs) ctx.fillText(seg.text, seg.x, 0);
}
