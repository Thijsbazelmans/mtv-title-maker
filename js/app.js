import {
  Output,
  Mp4OutputFormat,
  BufferTarget,
  VideoSampleSource,
  VideoSample,
  QUALITY_VERY_HIGH,
  canEncodeVideo,
} from '../vendor/mediabunny.min.mjs';
import { STYLES, findStyle, drawFrame } from './styles/index.js';
import { typeset } from './type.js';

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

const DEFAULTS = {
  inStyle: 'color-coin',
  outStyle: 'word-pan', // or 'hold'
  text: 'Fake is real\nMike Teevee\nTitle Maker',
  align: 'left',
  mode: 'line',
  frame: '16x9',
  speed: 1,
  size: 1,
  tracking: 0, // thousandths of an em, on top of the house tracking
  leading: 1, // times the house line spacing
  kerns: {}, // per gap in the text: { index of the character after the gap: thousandths of an em }
  length: 4,
  fps: '24',
};

const KERN_STEP = 10; // thousandths of an em per click (Shift: 5x)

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
    if (!FRAMES[s.frame]) s.frame = DEFAULTS.frame;
    if (!RATES[s.fps]) s.fps = DEFAULTS.fps;
    if (!findStyle(s.inStyle)) s.inStyle = DEFAULTS.inStyle;
    if (s.outStyle !== 'hold' && !findStyle(s.outStyle)) s.outStyle = DEFAULTS.outStyle;
    if (!s.kerns || typeof s.kerns !== 'object') s.kerns = {};
    return s;
  } catch {
    return { ...DEFAULTS };
  }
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
const ctx = canvas.getContext('2d', { alpha: false });

let layout = null;
let playing = true;
let startedAt = performance.now();
let time = 0; // seconds into the title
let exporting = false;

const inStyle = () => findStyle(state.inStyle) || STYLES[0];
const outStyle = () => (state.outStyle === 'hold' ? null : findStyle(state.outStyle));
const fpsFraction = () => RATES[state.fps];
const fps = () => fpsFraction()[0] / fpsFraction()[1];
const totalFrames = () => Math.max(1, Math.round(state.length * fps()));
const landsAt = () => inStyle().in.length(layout, state.mode) / state.speed;

// ---- Layout + drawing ------------------------------------------------------

function relayout() {
  const { w, h } = FRAMES[state.frame];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  layout = typeset(ctx, {
    text: state.text,
    align: state.align,
    width: w,
    height: h,
    size: state.size,
    tracking: state.tracking,
    leading: state.leading,
    kerns: state.kerns,
  });
  updateNotes();
}

// When the out starts (in seconds), timed so the last word is gone on the
// final frame and that frame is clean black. Null when the title just holds.
function outStart() {
  const out = outStyle();
  if (!out) return null;
  const lastFrame = (totalFrames() - 1) / fps();
  return lastFrame - out.out.length(layout, state.mode) / state.speed;
}

function render(targetCtx, seconds) {
  const out = outStart();
  drawFrame(targetCtx, layout, seconds * state.speed, {
    inStyle: inStyle(),
    outStyle: outStyle(),
    outAt: out === null ? null : out * state.speed,
    mode: state.mode,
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
  const lines = state.text.split(/\r?\n/).filter((l) => l.trim()).length;
  $('#line-count').textContent = `${lines} line${lines === 1 ? '' : 's'}`;
  $('#speed-out').textContent = `${Number(state.speed).toFixed(2)}×`;
  $('#size-out').textContent = layout.fitted
    ? `${Math.round(state.size * 100)}% (shrunk to fit)`
    : `${Math.round(state.size * 100)}%`;
  $('#tracking-out').textContent = signed(state.tracking);
  $('#leading-out').textContent = `${Math.round(state.leading * 100)}%`;

  // "Animate by" only matters to the coin styles; Word Pan always goes word by word.
  const usesMode = inStyle().usesMode || (outStyle() && outStyle().usesMode);
  $('#mode-field').classList.toggle('off', !usesMode);
  $('#mode-note').hidden = usesMode;
  updateKerning();

  const lands = landsAt();
  const out = outStart();
  const length = Number(state.length).toFixed(1);
  const note = $('#timing-note');
  let text;
  let warn = false;
  if (!layout.words.length) {
    text = 'Type a title to see it animate.';
  } else if (out === null) {
    warn = lands > state.length + 1e-6;
    text = warn
      ? `The animation needs ${lands.toFixed(1)} s to land. Make the length longer or the speed faster.`
      : `The animation lands at ${lands.toFixed(1)} s, then holds until ${length} s.`;
  } else {
    // The last part of the landing is a slow settle, so a little overlap is fine.
    const needed = lands - 0.6 + (state.length - out);
    warn = out < lands - 0.6;
    text = warn
      ? `No time to hold: the title starts leaving at ${Math.max(0, out).toFixed(1)} s, before it has landed. Make the length at least ${(Math.ceil(needed * 2) / 2).toFixed(1)} s or the speed faster.`
      : `Lands at ${lands.toFixed(1)} s, holds, then animates out from ${out.toFixed(1)} s. The last frame is black.`;
  }
  note.textContent = text;
  note.classList.toggle('warn', warn);
}

function signed(v) {
  return v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : '0';
}

// ---- Kerning ---------------------------------------------------------------

// The gaps the text cursor points at: the one gap at the cursor, or every gap
// inside a selection. A gap is keyed by the index of the character after it.
function selectedGaps() {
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

function describeChar(c) {
  return c === ' ' ? 'space' : `\u2018${c}\u2019`;
}

function updateKerning() {
  const el = $('#text');
  const gaps = selectedGaps();
  const total = Object.keys(state.kerns).length;
  const pair = $('#kern-pair');
  const value = $('#kern-value');
  if (!gaps.length) {
    pair.textContent = 'Click between two letters in the text';
    value.textContent = '\u2013';
  } else if (gaps.length === 1) {
    const g = gaps[0];
    pair.textContent = `${describeChar(el.value[g - 1])} and ${describeChar(el.value[g])}`;
    value.textContent = signed(state.kerns[g] || 0);
  } else {
    const vals = new Set(gaps.map((g) => state.kerns[g] || 0));
    pair.textContent = `${gaps.length} gaps selected`;
    value.textContent = vals.size === 1 ? signed([...vals][0]) : 'mixed';
  }
  for (const b of ['#kern-minus', '#kern-plus', '#kern-reset']) $(b).disabled = !gaps.length;
  $('#kern-clear').hidden = !total;
  $('#kern-clear').textContent = `Clear all kerning (${total} gap${total === 1 ? '' : 's'})`;
}

function nudgeKerning(delta) {
  const gaps = selectedGaps();
  if (!gaps.length) return;
  const kerns = { ...state.kerns };
  for (const g of gaps) {
    const v = delta === null ? 0 : Math.max(-500, Math.min(500, (kerns[g] || 0) + delta));
    if (v) kerns[g] = v;
    else delete kerns[g];
  }
  set({ kerns }, false);
  showLanded();
}

// Keeps kerning on the same letters while the text is edited: a gap survives
// as long as the two characters on either side of it are untouched.
function shiftKerns(oldText, newText) {
  const keys = Object.keys(state.kerns);
  if (!keys.length) return state.kerns;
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
  const kerns = {};
  for (const k of keys) {
    const g = Number(k);
    if (g < p) kerns[g] = state.kerns[k];
    else if (g - 1 >= oldText.length - s) kerns[g + delta] = state.kerns[k];
  }
  return kerns;
}

function bindControls() {
  for (const id of ['in-style', 'out-style']) {
    const sel = $(`#${id}`);
    for (const s of STYLES) sel.add(new Option(s.name, s.id));
    if (id === 'out-style') sel.add(new Option('Hold (no out)', 'hold'));
    const key = id === 'in-style' ? 'inStyle' : 'outStyle';
    sel.value = state[key];
    sel.addEventListener('change', () => set({ [key]: sel.value }, true));
  }

  const text = $('#text');
  text.value = state.text;
  text.addEventListener('input', () => {
    const kerns = shiftKerns(state.text, text.value);
    set({ text: text.value, kerns }, false);
  });
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === text) updateKerning();
  });
  for (const ev of ['keyup', 'click', 'focus', 'select']) text.addEventListener(ev, updateKerning);
  // Option + left/right kerns the gap at the cursor, as in design apps.
  text.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      nudgeKerning((e.key === 'ArrowLeft' ? -1 : 1) * KERN_STEP * (e.shiftKey ? 5 : 1));
    }
  });
  // Buttons keep the cursor in the text box, so the gap stays selected.
  for (const [id, delta] of [['#kern-minus', -KERN_STEP], ['#kern-plus', KERN_STEP], ['#kern-reset', null]]) {
    const btn = $(id);
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => nudgeKerning(delta === null ? null : delta * (e.shiftKey ? 5 : 1)));
  }
  $('#kern-clear').addEventListener('click', () => {
    set({ kerns: {} }, false);
    showLanded();
  });

  for (const name of ['align', 'mode', 'frame']) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === state[name];
      input.addEventListener('change', () => set({ [name]: input.value }, true));
    }
  }

  const speed = $('#speed');
  speed.value = state.speed;
  speed.addEventListener('input', () => set({ speed: Number(speed.value) }, false));
  speed.addEventListener('change', () => restart());

  for (const key of ['size', 'tracking', 'leading']) {
    const el = $(`#${key}`);
    el.value = state[key];
    el.addEventListener('input', () => set({ [key]: Number(el.value) }, false));
  }

  for (const btn of document.querySelectorAll('[data-reset]')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.reset;
      $(`#${key}`).value = DEFAULTS[key];
      set({ [key]: DEFAULTS[key] }, true);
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

  $('#export').addEventListener('click', exportMp4);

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

function fileName() {
  const first = state.text.split(/\r?\n/).find((l) => l.trim()) || 'title';
  const slug =
    first
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 32) || 'title';
  const name = (s) => s.name.replace(/\s+/g, '');
  const styleName = outStyle() ? `${name(inStyle())}-${name(outStyle())}` : name(inStyle());
  return `MTV_${styleName}_${state.frame}_${state.fps.replace('.', '')}fps_${slug}.mp4`;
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

async function exportMp4() {
  if (exporting) return;
  if (!('VideoEncoder' in window)) {
    setStatus('This browser can’t make MP4 files. Use Chrome or Edge.', true);
    return;
  }

  const { w, h } = FRAMES[state.frame];
  const [num, den] = fpsFraction();
  const rate = num / den;
  const frames = totalFrames();

  exporting = true;
  document.body.classList.add('busy');
  $('#export').disabled = true;
  setProgress(0);
  setStatus('Preparing…');

  try {
    const ok = await canEncodeVideo('avc', { width: w, height: h, bitrate: QUALITY_VERY_HIGH });
    if (!ok) throw new Error('This browser can’t encode H.264 at this size. Try Chrome or Edge.');

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const outCtx = out.getContext('2d', { alpha: false, willReadFrequently: true });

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
      render(outCtx, t);
      ctx.drawImage(out, 0, 0); // show the export as it renders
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

    const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    setStatus(`Saved ${a.download} (${(blob.size / 1e6).toFixed(1)} MB)`);
  } catch (err) {
    console.error(err);
    setStatus(err.message || 'Export failed.', true);
  } finally {
    exporting = false;
    document.body.classList.remove('busy');
    $('#export').disabled = false;
  }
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
