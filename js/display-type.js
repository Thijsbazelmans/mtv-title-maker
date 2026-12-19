// The Display typeface: capitals built from dots on a grid, 5 dots tall. Every
// dot is a white disc with a small black hole; neighbouring discs overlap
// (also on the diagonal), so the letters read as soft, scalloped blobs.
//
// Measured from the motion graphics guide (Typography: Display, the word MADE,
// 4K slide, 16:9 card 2212 x 1244): dot pitch 84.8 px = 6.82% of the frame's
// short side, disc radius 78.4 px (0.924 of the pitch), hole radius 14.2 px
// (0.1675 of the pitch). Letters sit one empty column apart; M, A, D and E are
// the guide's own letters, the rest are drawn to match them.

const HOUSE_PITCH = 0.0682; // dot pitch as a share of the short side
export const DISC = 0.924;  // disc radius, in pitches
export const HOLE = 0.1675; // hole radius, in pitches
const GAP = 1;              // empty columns between letters
const SPACE = 1;            // a space is one empty column, so words are 3 apart
const LINE_PITCH = 7;       // rows from one line to the next (5 + 2 empty)
const EM = 5;               // "em" for spacing and kerning, in pitches: 200 = one column
const SAFE = 0.86;          // the title never grows past 86% of the frame

// Rows top to bottom; # = dot. A sixth row hangs below the line (commas).
const GLYPHS = {
  A: ['..##', '.#.#', '#..#', '####', '#..#'],
  B: ['###.', '#..#', '###.', '#..#', '###.'],
  C: ['.###', '#...', '#...', '#...', '.###'],
  D: ['###.', '#..#', '#..#', '#..#', '###.'],
  E: ['###', '#..', '###', '#..', '###'],
  F: ['###', '#..', '###', '#..', '#..'],
  G: ['.###', '#...', '#.##', '#..#', '.###'],
  H: ['#..#', '#..#', '####', '#..#', '#..#'],
  I: ['#', '#', '#', '#', '#'],
  J: ['..#', '..#', '..#', '#.#', '.#.'],
  K: ['#..#', '#.#.', '##..', '#.#.', '#..#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
  N: ['##.', '#.#', '#.#', '#.#', '#.#'],
  O: ['.##.', '#..#', '#..#', '#..#', '.##.'],
  P: ['###.', '#..#', '###.', '#...', '#...'],
  Q: ['.##.', '#..#', '#..#', '#.#.', '.#.#'],
  R: ['###.', '#..#', '###.', '#.#.', '#..#'],
  S: ['.###', '#...', '.##.', '...#', '###.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#..#', '#..#', '#..#', '#..#', '.##.'],
  V: ['#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
  W: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '.#.##'],
  X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  Y: ['#...#', '.#.#.', '..#..', '..#..', '..#..'],
  Z: ['####', '..#.', '.#..', '#...', '####'],
  0: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  1: ['.#', '##', '.#', '.#', '.#'],
  2: ['###.', '...#', '.##.', '#...', '####'],
  3: ['###.', '...#', '.##.', '...#', '###.'],
  4: ['..##', '.#.#', '#..#', '####', '...#'],
  5: ['####', '#...', '###.', '...#', '###.'],
  6: ['.##.', '#...', '###.', '#..#', '.##.'],
  7: ['####', '...#', '..#.', '.#..', '.#..'],
  8: ['.##.', '#..#', '.##.', '#..#', '.##.'],
  9: ['.##.', '#..#', '.###', '...#', '.##.'],
  '.': ['.', '.', '.', '.', '#'],
  ',': ['..', '..', '..', '..', '.#', '#.'],
  ':': ['.', '#', '.', '#', '.'],
  ';': ['..', '.#', '..', '..', '.#', '#.'],
  '!': ['#', '#', '#', '.', '#'],
  '?': ['###.', '...#', '.##.', '....', '.#..'],
  "'": ['#', '#', '.', '.', '.'],
  '"': ['#.#', '#.#', '...', '...', '...'],
  '-': ['...', '...', '###', '...', '...'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  '=': ['...', '###', '...', '###', '...'],
  '/': ['..#', '..#', '.#.', '#..', '#..'],
  '(': ['.#', '#.', '#.', '#.', '.#'],
  ')': ['#.', '.#', '.#', '.#', '#.'],
  '&': ['.#...', '#.#..', '.##.#', '#..#.', '.##.#'],
  '*': ['#.#', '.#.', '#.#', '...', '...'],
  '%': ['#...#', '...#.', '..#..', '.#...', '#...#'],
  _: ['...', '...', '...', '...', '###'],
};

// Characters that look like one we have.
const ALIASES = {
  '\u2018': "'", '\u2019': "'", '\u201A': ',', '`': "'", '\u00B4': "'",
  '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u00AB': '"', '\u00BB': '"',
  '\u2013': '-', '\u2014': '-', '\u2212': '-', '\u2010': '-', '\u2011': '-',
  '\u00D7': '*', '\u2026': '.', '\u00DF': 'S',
};

const shapes = {};
for (const [ch, rows] of Object.entries(GLYPHS)) {
  const dots = [];
  rows.forEach((row, r) => [...row].forEach((c, col) => c === '#' && dots.push([col, r])));
  shapes[ch] = { width: Math.max(...rows.map((r) => r.length)), dots };
}

// The glyph for one character of the text box: capitals only, accents dropped.
export function glyphFor(ch) {
  if (ch === ' ' || ch === '\u00A0') return { width: SPACE, dots: [], space: true };
  let c = ALIASES[ch] || ch;
  c = c.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return shapes[c] || shapes[ALIASES[c]] || null;
}

// Every character in the text that Display has no letter for.
export function missingGlyphs(text) {
  const missing = new Set();
  for (const ch of text) if (ch !== '\n' && ch !== '\r' && !glyphFor(ch)) missing.add(ch);
  return [...missing];
}

// Lays out the text in pitches (1 = one dot step). Same inputs as the Grotesk
// typesetting: tracking and kerning in thousandths of an em, line spacing per
// line in thousandths of an em, keyed by positions in the text box.
function setLines({ text, tracking, leading, kerns, lineGaps }) {
  const raw = text.split('\n');
  let first = 0;
  let last = raw.length - 1;
  while (first < last && !raw[first].trim()) first++;
  while (last > first && !raw[last].trim()) last--;

  const track = (tracking / 1000) * EM;
  const pitch = LINE_PITCH * leading;
  const lines = [];
  let offset = 0;
  let shift = 0;
  raw.forEach((line, i) => {
    const start = offset;
    offset += line.length + 1;
    if (i < first || i > last) return;
    if (i > first) shift += ((lineGaps[start - 1] || 0) / 1000) * EM;
    const lead = line.length - line.trimStart().length;
    const t = line.trim();
    const rawStart = start + lead;
    const glyphs = []; // { x, glyph, word }
    let x = 0;
    let word = -1;
    let inWord = false;
    let prev = null;
    [...t].forEach((ch, k) => {
      const g = glyphFor(ch);
      if (!g) return; // no letter for it: left out (the panel says so)
      if (prev) x += prev.width + GAP + track + ((kerns[rawStart + k] || 0) / 1000) * EM;
      if (g.space) inWord = false;
      else if (!inWord) {
        inWord = true;
        word++;
      }
      glyphs.push({ x, glyph: g, word });
      prev = g;
    });
    const inked = glyphs.filter((g) => !g.glyph.space);
    // Width from the first dot column to the last (the discs stick out DISC further).
    const left = inked.length ? Math.min(...inked.map((g) => g.x)) : 0;
    const right = inked.length ? Math.max(...inked.map((g) => g.x + g.glyph.width - 1)) : 0;
    lines.push({ y: (i - first) * pitch + shift, glyphs: inked, left, width: right - left });
  });
  const used = lines.filter((l) => l.glyphs.length);
  const top = used.length ? Math.min(...used.map((l) => l.y)) : 0;
  const bottom = used.length ? Math.max(...used.map((l) => l.y + 4)) : 0;
  return { lines, top, blockWidth: Math.max(0, ...used.map((l) => l.width)) + 2 * DISC, blockHeight: bottom - top + 2 * DISC };
}

// Small, stable pseudo-random numbers (the same title always pops the same way).
function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// The pop order: every dot gets its own slot in a shuffled sequence, plus a
// little jitter, so they come in one by one in no particular order.
function popOrder(n, seed) {
  const rnd = random(seed);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const at = new Array(n);
  order.forEach((dot, rank) => (at[dot] = n > 1 ? (rank + rnd()) / n : 0));
  return at;
}

export function typesetDisplay(opts) {
  const o = { size: 1, tracking: 0, leading: 1, kerns: {}, lineGaps: {}, ...opts };
  const { width, height, align } = o;
  const s = setLines(o);
  let pitch = HOUSE_PITCH * Math.min(width, height) * o.size;
  const fit = Math.min(1, (SAFE * width) / (s.blockWidth * pitch || 1), (SAFE * height) / (s.blockHeight * pitch || 1));
  const fitted = fit < 1;
  pitch *= fit;

  // Centre the block; the discs reach DISC beyond the outer dot centres.
  const blockX = (width - s.blockWidth * pitch) / 2 + DISC * pitch;
  const blockY = (height - s.blockHeight * pitch) / 2 + DISC * pitch;
  const inner = s.blockWidth - 2 * DISC;
  const dots = [];
  let letter = 0;
  let word = 0;
  let line = 0;
  for (const l of s.lines) {
    if (!l.glyphs.length) continue;
    const ax = align === 'center' ? (inner - l.width) / 2 : align === 'right' ? inner - l.width : 0;
    let lastWord = -1;
    for (const g of l.glyphs) {
      if (g.word !== lastWord) {
        if (lastWord !== -1) word++;
        lastWord = g.word;
      }
      for (const [c, r] of g.glyph.dots) {
        dots.push({
          x: blockX + (ax + g.x - l.left + c) * pitch,
          y: blockY + (l.y - s.top + r) * pitch,
          letter,
          word,
          line,
        });
      }
      letter++;
    }
    word++;
    line++;
  }
  const inAt = popOrder(dots.length, 0x4d5456 + dots.length);
  const outAt = popOrder(dots.length, 0x504f50 + dots.length * 7);
  dots.forEach((d, i) => {
    d.index = i;
    d.popIn = inAt[i];
    d.popOut = outAt[i];
  });

  return {
    face: 'display',
    pitch,
    disc: DISC * pitch,
    hole: HOLE * pitch,
    dots,
    letters: letter,
    words: word,
    lines: line,
    width,
    height,
    fitted,
    empty: !dots.length,
  };
}
