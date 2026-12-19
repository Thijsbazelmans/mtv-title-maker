import {
  Output,
  Mp4OutputFormat,
  BufferTarget,
  VideoSampleSource,
  VideoSample,
  QUALITY_VERY_HIGH,
  canEncodeVideo,
} from '../vendor/mediabunny.min.mjs';
import { stylesFor, findStyle, drawFrame } from './styles/index.js';
import { typeset } from './type.js';
import { typesetDisplay, missingGlyphs, glyphFor } from './display-type.js';

// ---- Options ---------------------------------------------------------------

const FRAMES = {
  '16x9': { w: 1920, h: 1080 },
  '9x16': { w: 1080, h: 1920 },
  '1x1': { w: 1080, h: 1080 },
  '4x5': { w: 1080, h: 1350 },
};

// Frame rates as [numerator, denominator], so a fractional rate could be added later.
const RATES = {
  '24': [24, 1],
  '30': [30, 1],
  '48': [48, 1],
  '60': [60, 1],
};

// Settings each typeface keeps for itself: switching between Grotesk and
// Display brings back what was set there last. Everything else is shared.
const FACE_KEYS = ['inStyle', 'outStyle', 'mode', 'size', 'tracking', 'leading', 'kerns', 'lineGaps'];
const FACE_DEFAULTS = {
  grotesk: {
    inStyle: 'color-coin', // or 'hold'
    outStyle: 'word-pan', // or 'hold'
    mode: 'line',
    size: 1,
    tracking: 0, // thousandths of an em, on top of the house tracking
    leading: 1, // times the house line spacing
    kerns: {}, // per gap in the text: { index of the character after the gap: thousandths of an em }
    lineGaps: {}, // per line: { index of the line break above it: thousandths of an em }
  },
  display: {
    inStyle: 'color-pop',
    outStyle: 'color-pop',
    mode: 'letter',
    size: 1,
    tracking: 0, // Display: 200 = one dot column
    leading: 1,
    kerns: {},
    lineGaps: {},
  },
};
const MODES = { grotesk: ['line', 'word'], display: ['letter', 'word', 'line'] };
// Letter spacing slider range per typeface.
const TRACKING_RANGE = { grotesk: { min: -60, max: 60, step: 1 }, display: { min: -100, max: 200, step: 5 } };

const DEFAULTS = {
  typeface: 'grotesk', // or 'display'
  faces: {}, // the other typeface's own settings, while it isn't in use
  ...FACE_DEFAULTS.grotesk,
  text: 'Fake is real\nMike Teevee\nTitle Maker',
  align: 'left',
  frame: '16x9',
  speed: 1,
  length: 4,
  fps: '24',
  custom: { w: 1280, h: 720 }, // frame size when frame is 'custom'
  exportFormat: 'mp4', // 'mp4' | 'prores' | 'gif'
  exportScale: { mp4: 1, prores: 1, gif: 0.5 }, // remembered per format
};

const FORMATS = ['mp4', 'prores', 'gif'];
const SCALES = [0.25, 0.5, 1, 2];
const CUSTOM_MIN = 16;
const CUSTOM_MAX = 4096;

const SPACING_STEP = 10; // kerning and line spacing: thousandths of an em per click (Shift: 5x)

const STORAGE_KEY = 'mtv-title-maker:v1';

const REC709 = { primaries: 'bt709', transfer: 'bt709', matrix: 'rgb', fullRange: false };

// ---- State -----------------------------------------------------------------

const state = loadState();

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    // Settings saved by the first version: one style plus an Animate out / Hold switch.
    if (saved.style && !saved.inStyle) saved.inStyle = saved.style;
    if (saved.end === 'hold' && !saved.outStyle) saved.outStyle = 'hold';
    delete saved.style;
    delete saved.end;
    const s = { ...DEFAULTS, ...saved };
    if (!FRAMES[s.frame] && s.frame !== 'custom') s.frame = DEFAULTS.frame;
    s.custom = { w: clampSide(s.custom?.w, DEFAULTS.custom.w), h: clampSide(s.custom?.h, DEFAULTS.custom.h) };
    if (!FORMATS.includes(s.exportFormat)) s.exportFormat = DEFAULTS.exportFormat;
    s.exportScale = { ...DEFAULTS.exportScale, ...(typeof s.exportScale === 'object' ? s.exportScale : {}) };
    for (const f of FORMATS) if (!SCALES.includes(s.exportScale[f])) s.exportScale[f] = DEFAULTS.exportScale[f];
    if (!RATES[s.fps]) s.fps = DEFAULTS.fps;
    if (!FACE_DEFAULTS[s.typeface]) s.typeface = DEFAULTS.typeface;
    Object.assign(s, cleanFace(s.typeface, s));
    s.faces = s.faces && typeof s.faces === 'object' ? s.faces : {};
    delete s.faces[s.typeface];
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

// A typeface's own settings, checked: unknown styles or modes fall back to its defaults.
function cleanFace(face, saved = {}) {
  const d = FACE_DEFAULTS[face];
  const f = {};
  for (const k of FACE_KEYS) f[k] = saved && saved[k] !== undefined ? saved[k] : d[k];
  const ok = (id) => id === 'hold' || stylesFor(face).some((st) => st.id === id);
  if (!ok(f.inStyle)) f.inStyle = d.inStyle;
  if (!ok(f.outStyle)) f.outStyle = d.outStyle;
  if (!MODES[face].includes(f.mode)) f.mode = d.mode;
  for (const k of ['size', 'tracking', 'leading']) if (!Number.isFinite(Number(f[k]))) f[k] = d[k];
  for (const k of ['kerns', 'lineGaps']) if (!f[k] || typeof f[k] !== 'object') f[k] = {};
  return f;
}

function clampSide(v, fallback) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, n)) : fallback;
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode etc.: settings just won't be remembered */
  }
}

const $ = (sel) => document.querySelector(sel);
const canvas = $('#preview');
// Canvases keep their alpha channel (and are filled black): on an opaque canvas
// some browsers smooth text with coloured subpixel fringes, which show as
// blue and orange edges and hairlines where letters overlap.
const ctx = canvas.getContext('2d');

let layout = null;
let playing = true;
let startedAt = performance.now();
let time = 0; // seconds into the title
let exporting = false;

const inStyle = () => (state.inStyle === 'hold' ? null : findStyle(state.inStyle) || stylesFor(state.typeface)[0]);
const outStyle = () => (state.outStyle === 'hold' ? null : findStyle(state.outStyle));
const fpsFraction = () => RATES[state.fps];
const fps = () => fpsFraction()[0] / fpsFraction()[1];
const totalFrames = () => Math.max(1, Math.round(state.length * fps()));
const landsAt = () => (inStyle() ? inStyle().in.length(layout, state.mode) / state.speed : 0);

// ---- Layout + drawing ------------------------------------------------------

const frameSize = () => (state.frame === 'custom' ? state.custom : FRAMES[state.frame]);

// Pixel size of an export: the frame size times the chosen scale. H.264 needs even
// sides, so MP4 rounds to the nearest even number.
function exportSize(format = state.exportFormat, scale = state.exportScale[format]) {
  const { w, h } = frameSize();
  const side = (v) => (format === 'mp4' ? Math.max(2, Math.round((v * scale) / 2) * 2) : Math.max(1, Math.round(v * scale)));
  return { w: side(w), h: side(h) };
}

// The title set for a frame of w x h. Every style works in fractions of the frame
// and of the type size, so an export at another size is the same title, re-set.
function makeLayout(targetCtx, w, h) {
  const set = state.typeface === 'display' ? (o) => typesetDisplay(o) : (o) => typeset(targetCtx, o);
  return set({
    text: state.text,
    align: state.align,
    width: w,
    height: h,
    size: state.size,
    tracking: state.tracking,
    leading: state.leading,
    kerns: state.kerns,
    lineGaps: state.lineGaps,
  });
}

function relayout() {
  const { w, h } = frameSize();
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  layout = makeLayout(ctx, w, h);
  updateNotes();
}

// When the out starts (in seconds), timed so the last word is gone on the
// final frame and that frame is clean black. Null when the title just holds.
// `frames` and `rate` are the export's (a GIF may run at half the frame rate), so
// its own last frame is the empty one.
function outStart(L = layout, frames = totalFrames(), rate = fps()) {
  const out = outStyle();
  if (!out) return null;
  const lastFrame = (frames - 1) / rate;
  return lastFrame - out.out.length(L, state.mode) / state.speed;
}

function render(targetCtx, seconds, { L = layout, transparent = false, frames, rate } = {}) {
  const out = outStart(L, frames, rate);
  drawFrame(targetCtx, L, seconds * state.speed, {
    inStyle: inStyle(),
    outStyle: outStyle(),
    outAt: out === null ? null : out * state.speed,
    mode: state.mode,
    transparent,
  });
}

// Pause on the landed title (just before the out), e.g. while kerning.
function showLanded() {
  const out = outStart();
  const at = out === null ? landsAt() : Math.min(landsAt(), Math.max(0, out - 0.05));
  setPlaying(false);
  time = Math.min(state.length, at);
}

// Show exactly the frames the export will contain.
function frameAt(seconds) {
  return Math.min(totalFrames() - 1, Math.floor(seconds * fps() + 1e-6));
}

function tick(now) {
  if (playing && !exporting) {
    time = (now - startedAt) / 1000;
    if (time >= state.length) {
      if ($('#loop').checked) {
        startedAt = now;
        time = 0;
      } else {
        time = state.length;
        setPlaying(false);
      }
    }
  }
  if (!exporting) {
    const f = frameAt(time);
    render(ctx, f / fps());
    updateClock(f);
  }
  requestAnimationFrame(tick);
}

function setPlaying(on) {
  playing = on;
  if (on) {
    if (time >= state.length) time = 0;
    startedAt = performance.now() - time * 1000;
  }
  $('#play').textContent = on ? 'Pause' : 'Play';
}

function restart() {
  time = 0;
  startedAt = performance.now();
  setPlaying(true);
}

// ---- UI --------------------------------------------------------------------

function updateClock(frame) {
  const scrub = $('#scrub');
  scrub.max = String(totalFrames() - 1);
  scrub.step = '1';
  if (document.activeElement !== scrub || playing) scrub.value = String(frame);
  $('#clock').textContent = `${(frame / fps()).toFixed(2)} s · frame ${frame + 1}/${totalFrames()}`;
}

function updateNotes() {
  $('.custom-row').classList.toggle('off', state.frame !== 'custom');
  const lines = state.text.split(/\r?\n/).filter((l) => l.trim()).length;
  $('#line-count').textContent = `${lines} line${lines === 1 ? '' : 's'}`;
  $('#speed-out').textContent = `${Number(state.speed).toFixed(2)}×`;
  $('#size-out').textContent = layout.fitted
    ? `${Math.round(state.size * 100)}% (shrunk to fit)`
    : `${Math.round(state.size * 100)}%`;
  $('#tracking-out').textContent = signed(state.tracking);
  $('#leading-out').textContent = `${Math.round(state.leading * 100)}%`;

  // "Animate by" only matters to the coin styles and Appear; Word Pan always goes
  // word by word and the pops go dot by dot.
  const moving = [inStyle(), outStyle()].filter(Boolean);
  const usesMode = moving.some((s) => s.usesMode);
  $('#mode-field').classList.toggle('off', !usesMode);
  $('#mode-note').hidden = usesMode;
  $('#mode-note').textContent = !moving.length
    ? 'Nothing animates: the title holds from start to end.'
    : state.typeface === 'display'
      ? 'Color Pop and White Pop pop dot by dot, in random order.'
      : 'Word Pan always moves word by word.';
  const missing = state.typeface === 'display' ? missingGlyphs(state.text) : [];
  const glyphNote = $('#glyph-note');
  glyphNote.hidden = !missing.length;
  glyphNote.textContent = missing.length
    ? `Display has no ${missing.map((c) => `\u2018${c}\u2019`).join(' ')}, so ${missing.length === 1 ? 'it is' : 'they are'} left out.`
    : '';
  updateSpacing();

  const lands = landsAt();
  const out = outStart();
  const length = Number(state.length).toFixed(1);
  const note = $('#timing-note');
  let text;
  let warn = false;
  if (layout.empty) {
    text = 'Type a title to see it animate.';
  } else if (!inStyle() && out === null) {
    text = `The title is on screen, still, for the whole ${length} s.`;
  } else if (!inStyle()) {
    warn = out < 0;
    const needed = state.length - out;
    text = warn
      ? `The out needs ${needed.toFixed(1)} s. Make the length at least ${(Math.ceil(needed * 2) / 2).toFixed(1)} s or the speed faster.`
      : `On screen from the first frame, holds, then animates out from ${out.toFixed(1)} s. The last frame is black.`;
  } else if (out === null) {
    warn = lands > state.length + 1e-6;
    text = warn
      ? `The animation needs ${lands.toFixed(1)} s to land. Make the length longer or the speed faster.`
      : `The animation lands at ${lands.toFixed(1)} s, then holds until ${length} s.`;
  } else {
    // The last part of the landing is a slow settle, so a little overlap is fine.
    const needed = lands - 0.6 + (state.length - out);
    warn = out < lands - 0.6;
    const enough = (Math.ceil((lands + state.length - out) * 2) / 2).toFixed(1);
    text = warn
      ? `No time to hold: the title starts leaving at ${Math.max(0, out).toFixed(1)} s, before it has landed. Make the length at least ${(Math.ceil(needed * 2) / 2).toFixed(1)} s or the speed faster.`
      : out < lands
        ? `Animates in until ${lands.toFixed(1)} s and out from ${out.toFixed(1)} s, with no hold in between. For a hold, make the length ${enough} s or more. The last frame is black.`
        : `Lands at ${lands.toFixed(1)} s, holds, then animates out from ${out.toFixed(1)} s. The last frame is black.`;
  }
  note.textContent = text;
  note.classList.toggle('warn', warn);
}

function signed(v) {
  return v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : '0';
}

// ---- Kerning and line spacing ------------------------------------------------
//
// Both work from the text box: put the cursor somewhere (or select a stretch)
// and nudge. Values are thousandths of an em, saved per spot in the text:
// kerning per gap between two characters (keyed by the index of the character
// after the gap), line spacing per line (keyed by the index of the line break
// above it).

// The kerning gaps the cursor points at: the one gap at the cursor, or every
// gap inside a selection.
function kernGaps() {
  const el = $('#text');
  const t = el.value;
  let from = el.selectionStart;
  let to = el.selectionEnd;
  if (from === to) {
    from -= 1;
    to += 1;
  }
  const gaps = [];
  for (let g = Math.max(1, from + 1); g <= Math.min(t.length - 1, to - 1); g++) {
    if (t[g - 1] === '\n' || t[g] === '\n') continue;
    if (!t.slice(0, g).split('\n').pop().trim() || !t.slice(g).split('\n')[0].trim()) continue; // line ends
    gaps.push(g);
  }
  return gaps;
}

// The rows the title uses: from the first line with text to the last one.
function textRows(t) {
  const lines = t.split('\n');
  let first = 0;
  let last = lines.length - 1;
  while (first < last && !lines[first].trim()) first++;
  while (last > first && !lines[last].trim()) last--;
  const starts = [];
  let o = 0;
  for (const l of lines) {
    starts.push(o);
    o += l.length + 1;
  }
  return { first, last, starts };
}

const lineOf = (t, pos) => t.slice(0, pos).split('\n').length - 1;

// The line breaks the cursor points at: the one above the cursor's line (in
// the first line, the one below it, as there is nothing above), or every break
// inside a selection that spans lines.
function lineGaps() {
  const el = $('#text');
  const t = el.value;
  const { first, last, starts } = textRows(t);
  if (last <= first) return []; // one line: nothing to space
  const a = lineOf(t, el.selectionStart);
  const b = lineOf(t, el.selectionEnd);
  const gaps = [];
  if (a === b) {
    gaps.push(starts[Math.min(last, Math.max(first + 1, a))] - 1);
  } else {
    for (let r = Math.max(a + 1, first + 1); r <= Math.min(b, last); r++) gaps.push(starts[r] - 1);
  }
  return gaps;
}

const describeChar = (c) => (c === ' ' ? 'space' : `\u2018${c}\u2019`);

const SPACING = {
  kern: {
    key: 'kerns',
    min: -500,
    max: 500,
    gaps: kernGaps,
    none: 'Click between two letters in the text',
    one: (g, t) => `${describeChar(t[g - 1])} and ${describeChar(t[g])}`,
    many: (n) => `${n} gaps selected`,
    clear: (n) => `Clear all kerning (${n} gap${n === 1 ? '' : 's'})`,
    span: (g) => [g - 1, g], // the characters a saved value hangs on
  },
  line: {
    key: 'lineGaps',
    min: -500,
    max: 1000,
    gaps: lineGaps,
    none: 'Needs a title of two lines or more',
    one: (g, t) => {
      const n = lineOf(t, g + 1) - textRows(t).first;
      return `Between lines ${n} and ${n + 1}`;
    },
    many: (n) => `${n} line breaks selected`,
    clear: (n) => `Clear all line spacing (${n} line${n === 1 ? '' : 's'})`,
    span: (g) => [g, g],
  },
};

function updateSpacing() {
  const t = $('#text').value;
  for (const [kind, sp] of Object.entries(SPACING)) {
    const gaps = sp.gaps();
    const values = state[sp.key];
    const total = Object.keys(values).length;
    const pair = $(`#${kind}-pair`);
    const value = $(`#${kind}-value`);
    if (!gaps.length) {
      pair.textContent = sp.none;
      value.textContent = '\u2013';
    } else if (gaps.length === 1) {
      pair.textContent = sp.one(gaps[0], t);
      value.textContent = signed(values[gaps[0]] || 0);
    } else {
      const vals = new Set(gaps.map((g) => values[g] || 0));
      pair.textContent = sp.many(gaps.length);
      value.textContent = vals.size === 1 ? signed([...vals][0]) : 'mixed';
    }
    // aria-disabled, not disabled: a disabled button would pull the cursor
    // out of the text box when clicked.
    for (const b of ['minus', 'plus', 'reset']) $(`#${kind}-${b}`).setAttribute('aria-disabled', String(!gaps.length));
    const clear = $(`#${kind}-clear`);
    clear.hidden = !total;
    clear.textContent = sp.clear(total);
  }
}

// delta in thousandths of an em, or null to reset.
function nudge(kind, delta) {
  const sp = SPACING[kind];
  const gaps = sp.gaps();
  if (!gaps.length) return;
  const values = { ...state[sp.key] };
  for (const g of gaps) {
    const v = delta === null ? 0 : Math.max(sp.min, Math.min(sp.max, (values[g] || 0) + delta));
    if (v) values[g] = v;
    else delete values[g];
  }
  set({ [sp.key]: values }, false);
  showLanded();
}

// Keeps kerning and line spacing on the same letters and lines while the text
// is edited: a value survives as long as the characters it hangs on are untouched.
function shiftSpacing(oldText, newText) {
  let p = 0;
  while (p < oldText.length && p < newText.length && oldText[p] === newText[p]) p++;
  let s = 0;
  while (
    s < oldText.length - p &&
    s < newText.length - p &&
    oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]
  )
    s++;
  const delta = newText.length - oldText.length;
  const remap = (values, sp) => {
    const out = {};
    for (const [k, v] of Object.entries(values || {})) {
      const [lo, hi] = sp.span(Number(k));
      if (hi < p) out[k] = v;
      else if (lo >= oldText.length - s) out[Number(k) + delta] = v;
    }
    return out;
  };
  const patch = {};
  const faces = {};
  for (const [face, saved] of Object.entries(state.faces)) faces[face] = { ...saved };
  for (const sp of Object.values(SPACING)) {
    patch[sp.key] = remap(state[sp.key], sp);
    // The other typeface keeps its own kerning, on the same letters.
    for (const saved of Object.values(faces)) if (saved[sp.key]) saved[sp.key] = remap(saved[sp.key], sp);
  }
  patch.faces = faces;
  return patch;
}

// Switches between Grotesk and Display: the current typeface's own settings are
// put aside and the other's come back.
function switchFace(face) {
  if (face === state.typeface || !FACE_DEFAULTS[face]) return;
  const keep = {};
  for (const k of FACE_KEYS) keep[k] = state[k];
  const next = cleanFace(face, state.faces[face]);
  const faces = { ...state.faces, [state.typeface]: keep };
  delete faces[face];
  Object.assign(state, next, { typeface: face, faces });
  syncControls();
  set({}, true);
}

// Puts the current settings into every control (on start and after a switch).
function syncControls() {
  const face = state.typeface;
  document.body.classList.toggle('face-display', face === 'display');
  for (const input of document.querySelectorAll('input[name="typeface"]')) input.checked = input.value === face;
  for (const id of ['in-style', 'out-style']) {
    const sel = $(`#${id}`);
    sel.length = 0;
    for (const st of stylesFor(face)) sel.add(new Option(st.name, st.id));
    sel.add(new Option(id === 'in-style' ? 'Hold (no in)' : 'Hold (no out)', 'hold'));
    sel.value = state[id === 'in-style' ? 'inStyle' : 'outStyle'];
  }
  for (const input of document.querySelectorAll('input[name="mode"]')) input.checked = input.value === state.mode;
  const range = TRACKING_RANGE[face];
  Object.assign($('#tracking'), { min: range.min, max: range.max, step: range.step });
  for (const key of ['size', 'tracking', 'leading']) $(`#${key}`).value = state[key];
}

function bindControls() {
  for (const input of document.querySelectorAll('input[name="typeface"]')) {
    input.addEventListener('change', () => switchFace(input.value));
  }
  for (const id of ['in-style', 'out-style']) {
    const sel = $(`#${id}`);
    const key = id === 'in-style' ? 'inStyle' : 'outStyle';
    sel.addEventListener('change', () => set({ [key]: sel.value }, true));
  }

  const text = $('#text');
  text.value = state.text;
  text.addEventListener('input', () => {
    const patch = shiftSpacing(state.text, text.value);
    set({ text: text.value, ...patch }, false);
  });
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === text) updateSpacing();
  });
  for (const ev of ['keyup', 'click', 'focus', 'select']) text.addEventListener(ev, updateSpacing);
  // As in design apps: Option + left/right kerns, Option + up/down moves the
  // line closer to or further from the line above.
  const KEYS = { ArrowLeft: ['kern', -1], ArrowRight: ['kern', 1], ArrowUp: ['line', -1], ArrowDown: ['line', 1] };
  text.addEventListener('keydown', (e) => {
    if (e.altKey && KEYS[e.key]) {
      e.preventDefault();
      const [kind, dir] = KEYS[e.key];
      nudge(kind, dir * SPACING_STEP * (e.shiftKey ? 5 : 1));
    }
  });
  for (const kind of Object.keys(SPACING)) {
    // Buttons keep the cursor in the text box, so the gap stays selected.
    for (const [b, delta] of [['minus', -SPACING_STEP], ['plus', SPACING_STEP], ['reset', null]]) {
      const btn = $(`#${kind}-${b}`);
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => nudge(kind, delta === null ? null : delta * (e.shiftKey ? 5 : 1)));
    }
    $(`#${kind}-clear`).addEventListener('click', () => {
      set({ [SPACING[kind].key]: {} }, false);
      showLanded();
    });
  }

  for (const name of ['align', 'mode', 'frame']) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      if (name !== 'mode') input.checked = input.value === state[name];
      input.addEventListener('change', () => set({ [name]: input.value }, true));
    }
  }

  const speed = $('#speed');
  speed.value = state.speed;
  speed.addEventListener('input', () => set({ speed: Number(speed.value) }, false));
  speed.addEventListener('change', () => restart());

  for (const key of ['size', 'tracking', 'leading']) {
    const el = $(`#${key}`);
    el.addEventListener('input', () => set({ [key]: Number(el.value) }, false));
  }

  for (const btn of document.querySelectorAll('[data-reset]')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.reset;
      const value = key in FACE_DEFAULTS.grotesk ? FACE_DEFAULTS[state.typeface][key] : DEFAULTS[key];
      $(`#${key}`).value = value;
      set({ [key]: value }, true);
    });
  }

  const length = $('#length');
  length.value = state.length;
  length.addEventListener('change', () => {
    const v = Math.min(60, Math.max(0.5, Number(length.value) || DEFAULTS.length));
    length.value = v;
    set({ length: v }, false);
  });

  const fpsSel = $('#fps');
  fpsSel.value = state.fps;
  fpsSel.addEventListener('change', () => set({ fps: fpsSel.value }, false));

  $('#play').addEventListener('click', () => setPlaying(!playing));
  $('#restart').addEventListener('click', restart);
  $('#scrub').addEventListener('input', (e) => {
    setPlaying(false);
    time = Number(e.target.value) / fps();
  });

  // Custom frame size: typing in the boxes picks Custom.
  for (const key of ['w', 'h']) {
    const el = $(`#custom-${key}`);
    el.value = state.custom[key];
    el.addEventListener('focus', () => {
      if (state.frame !== 'custom') {
        $('input[name="frame"][value="custom"]').checked = true;
        set({ frame: 'custom' }, true);
      }
    });
    el.addEventListener('change', () => {
      const v = clampSide(el.value, state.custom[key]);
      el.value = v;
      set({ custom: { ...state.custom, [key]: v } }, true);
    });
  }

  bindExportDialog();
  drawFaceLabel();
  syncControls();

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/TEXTAREA|INPUT|SELECT|BUTTON/.test(document.activeElement.tagName)) {
      e.preventDefault();
      setPlaying(!playing);
    }
  });
}

function set(patch, replay) {
  Object.assign(state, patch);
  saveState();
  relayout();
  if (replay) restart();
}

// ---- Export ----------------------------------------------------------------

function fileName(ending, size) {
  const first = state.text.split(/\r?\n/).find((l) => l.trim()) || 'title';
  const slug =
    first
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 32) || 'title';
  const name = (s) => (s ? s.name.replace(/\s+/g, '') : 'Hold');
  const styleName = outStyle() ? `${name(inStyle())}-${name(outStyle())}` : name(inStyle());
  const base = frameSize();
  const frame = state.frame === 'custom' ? `${base.w}x${base.h}` : state.frame;
  const scaled = size && (size.w !== base.w || size.h !== base.h) ? `_${size.w}x${size.h}` : '';
  const face = state.typeface === 'display' ? 'Display_' : '';
  return `MTV_${face}${styleName}_${frame}${scaled}_${size?.fps || state.fps}fps_${slug}${ending}`;
}

function setStatus(text, isError = false) {
  const el = $('#export-status');
  el.textContent = text;
  el.classList.toggle('error', isError);
}

function setProgress(p) {
  $('#progress-bar').style.width = `${Math.round(p * 100)}%`;
}

// Lets the page repaint between frames. Unlike requestAnimationFrame this keeps
// running when the tab is in the background, so exports don't stall.
function yieldToBrowser() {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
}

function beginExport() {
  exporting = true;
  document.body.classList.add('busy');
  $('#export').disabled = true;
  setProgress(0);
  setStatus('Preparing…');
}

function endExport() {
  exporting = false;
  document.body.classList.remove('busy');
  $('#export').disabled = false;
}

// Shows the frame being exported in the preview, scaled to fit, on black.
function showExportFrame(out) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(out, 0, 0, canvas.width, canvas.height);
}

// ---- Export dialog ---------------------------------------------------------

const FORMAT_NOTES = {
  mp4: 'H.264 on black, Rec.709. For review, social and most players.',
  prores:
    'Apple ProRes 4444 with a transparent background, for Premiere, Resolve and After Effects. The first export downloads a 32 MB encoder.',
  gif: 'On black, loops forever. GIFs play at up to 30 fps: 48 and 60 fps titles export at 24 and 30. Big GIFs get heavy; 25–50% is usually plenty.',
};

function bindExportDialog() {
  const dialog = $('#export-dialog');
  const sync = () => {
    const format = state.exportFormat;
    for (const input of document.querySelectorAll('input[name="format"]')) input.checked = input.value === format;
    for (const input of document.querySelectorAll('input[name="scale"]')) {
      const scale = Number(input.value);
      const { w, h } = exportSize(format, scale);
      input.checked = scale === state.exportScale[format];
      input.nextElementSibling.querySelector('i').textContent = `${w}×${h}`;
    }
    $('#format-note').textContent = FORMAT_NOTES[format];
    const { w, h } = exportSize();
    const base = frameSize();
    $('#scale-note').textContent =
      format === 'mp4' && (w !== Math.round(base.w * state.exportScale.mp4) || h !== Math.round(base.h * state.exportScale.mp4))
        ? `MP4 needs even sides, so this exports at ${w}×${h}.`
        : '';
  };
  for (const input of document.querySelectorAll('input[name="format"]')) {
    input.addEventListener('change', () => {
      state.exportFormat = input.value;
      saveState();
      sync();
    });
  }
  for (const input of document.querySelectorAll('input[name="scale"]')) {
    input.addEventListener('change', () => {
      state.exportScale = { ...state.exportScale, [state.exportFormat]: Number(input.value) };
      saveState();
      sync();
    });
  }
  $('#export').addEventListener('click', () => {
    if (exporting) return;
    sync();
    dialog.showModal();
  });
  $('#export-cancel').addEventListener('click', () => dialog.close());
  $('#export-go').addEventListener('click', () => {
    dialog.close();
    ({ mp4: exportMp4, prores: exportProRes, gif: exportGif })[state.exportFormat]();
  });
}

function saveFile(bytes, type, name) {
  const blob = new Blob([bytes], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  setStatus(`Saved ${name} (${(blob.size / 1e6).toFixed(1)} MB)`);
}

async function exportMp4() {
  if (exporting) return;
  if (!('VideoEncoder' in window)) {
    setStatus('This browser can’t make MP4 files. Use Chrome or Edge.', true);
    return;
  }

  const { w, h } = exportSize('mp4');
  const [num, den] = fpsFraction();
  const rate = num / den;
  const frames = totalFrames();

  beginExport();

  try {
    const ok = await canEncodeVideo('avc', { width: w, height: h, bitrate: QUALITY_VERY_HIGH });
    if (!ok) throw new Error('This browser can’t encode H.264 at this size. Try Chrome or Edge.');

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const outCtx = out.getContext('2d', { willReadFrequently: true });
    const L = makeLayout(outCtx, w, h);

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });
    const source = new VideoSampleSource({
      codec: 'avc',
      quality: QUALITY_VERY_HIGH,
      keyFrameInterval: 1,
      latencyMode: 'quality',
    });
    output.addVideoTrack(source, { frameRate: rate });
    await output.start();

    for (let i = 0; i < frames; i++) {
      const t = (i * den) / num;
      render(outCtx, t, { L });
      showExportFrame(out); // show the export as it renders
      // Hand the encoder raw pixels tagged as Rec.709, so the file is flagged
      // 1-1-1 at video levels like any other broadcast deliverable.
      const sample = new VideoSample(outCtx.getImageData(0, 0, w, h).data, {
        format: 'RGBX',
        codedWidth: w,
        codedHeight: h,
        timestamp: t,
        duration: den / num,
        colorSpace: REC709,
      });
      await source.add(sample);
      sample.close();
      if (i % 3 === 0) {
        setProgress(i / frames);
        setStatus(`Rendering frame ${i + 1} of ${frames}…`);
        await yieldToBrowser();
      }
    }

    setStatus('Finishing…');
    await output.finalize();
    setProgress(1);

    saveFile(output.target.buffer, 'video/mp4', fileName('.mp4', { w, h }));
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Export failed.', true);
  } finally {
    endExport();
  }
}

// Apple ProRes 4444 .mov with a transparent background, for editing timelines.
// The encoder (FFmpeg in WebAssembly) loads on the first use.
async function exportProRes() {
  if (exporting) return;
  const { w, h } = exportSize('prores');
  const [num, den] = fpsFraction();
  const frames = totalFrames();

  beginExport();
  setStatus('Loading the ProRes encoder…');
  try {
    const { encodeProRes } = await import('./prores.js');
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const outCtx = out.getContext('2d');
    const L = makeLayout(outCtx, w, h);

    // One bar for all of it: loading 0–10%, drawing 10–30%, encoding 30–100%.
    let last = 0;
    const onProgress = (stage, done, total) => {
      const now = performance.now();
      if (now - last < 100 && done < total) return;
      last = now;
      if (stage === 'load') {
        setProgress(0.1 * done);
        setStatus(`Loading the ProRes encoder (32 MB, first time only)… ${Math.round(done * 100)}%`);
      } else if (stage === 'draw') {
        setProgress(0.1 + (0.2 * done) / total);
        setStatus(`Drawing frame ${done} of ${total}…`);
      } else {
        setProgress(0.3 + (0.7 * done) / total);
        setStatus(`Encoding ProRes 4444: frame ${done} of ${total}…`);
      }
    };

    const mov = await encodeProRes({
      canvas: out,
      frames,
      rate: [num, den],
      draw: (i) => render(outCtx, (i * den) / num, { L, transparent: true }),
      onFrame: () => showExportFrame(out), // on black, like the preview
      onProgress,
    });
    setProgress(1);
    saveFile(mov, 'video/quicktime', fileName('_ProRes4444.mov', { w, h }));
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Export failed.', true);
  } finally {
    endExport();
  }
}

// Animated GIF on black, looping. GIF stores delays in hundredths of a second and
// browsers slow down anything faster than 50 fps, so 48 and 60 fps titles export
// at half the rate.
async function exportGif() {
  if (exporting) return;
  const { w, h } = exportSize('gif');
  const [num, den] = fpsFraction();
  const half = num / den > 30 ? 2 : 1;
  const rate = num / den / half;
  const frames = Math.max(1, Math.round(state.length * rate));
  // Delays that add up exactly to the length: 24 fps = 4, 4, 5, 4, 4, 4 ...
  const at = (i) => Math.round((i * 100) / rate);
  const delays = Array.from({ length: frames }, (_, i) => at(i + 1) - at(i));

  beginExport();
  try {
    const { encodeGif } = await import('./gif.js');
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const outCtx = out.getContext('2d', { willReadFrequently: true });
    const L = makeLayout(outCtx, w, h);
    let last = 0;
    const bytes = await encodeGif({
      ctx: outCtx,
      width: w,
      height: h,
      frames,
      delays,
      draw: (i) => {
        render(outCtx, i / rate, { L, frames, rate });
        showExportFrame(out);
      },
      onProgress: (done, total) => {
        setProgress(done / total);
        const now = performance.now();
        if (now - last > 100 || done === total) {
          last = now;
          setStatus(`Rendering GIF frame ${done} of ${total}…`);
        }
      },
      yieldToBrowser,
    });
    setProgress(1);
    const fpsLabel = String(Math.round(rate * 100) / 100);
    saveFile(bytes, 'image/gif', fileName('.gif', { w, h, fps: fpsLabel }));
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Export failed.', true);
  } finally {
    endExport();
  }
}

// The word DISPLAY in the Display typeface, for its button.
function drawFaceLabel() {
  const word = 'DISPLAY';
  const step = 3;
  const dots = [];
  let x = 0;
  for (const ch of word) {
    const g = glyphFor(ch);
    for (const [c, r] of g.dots) dots.push([(x + c) * step + 2.6, r * step + 2.6]);
    x += g.width + 1;
  }
  const w = (x - 1) * step + 5.2;
  const h = 4 * step + 5.2;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('class', 'face-word');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    dots.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="2.6" fill="currentColor"/>`).join('') +
    dots.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="0.55" class="hole"/>`).join('');
  $('#face-display').prepend(svg);
}

// ---- Start -----------------------------------------------------------------

async function start() {
  await Promise.all([
    document.fonts.load('800 100px "Host Grotesk"'),
    document.fonts.load('800 100px "Host Grotesk"', 'ĀŁŐ'),
  ]).catch(() => {});
  bindControls();
  relayout();
  restart();
  requestAnimationFrame(tick);
  // Re-measure if a font finishes loading late (e.g. accented letters).
  document.fonts.addEventListener('loadingdone', () => relayout());
}

start();
