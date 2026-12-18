import {
  Output,
  Mp4OutputFormat,
  BufferTarget,
  VideoSampleSource,
  VideoSample,
  QUALITY_VERY_HIGH,
  canEncodeVideo,
} from '../vendor/mediabunny.min.mjs';
import colorCoin from './styles/color-coin.js';

// ---- Options ---------------------------------------------------------------

const STYLES = [colorCoin];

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
  style: 'color-coin',
  text: 'Fake is real\nMike Teevee\nTitle Maker',
  align: 'left',
  mode: 'line',
  frame: '16x9',
  speed: 1,
  size: 1,
  length: 4,
  fps: '24',
  end: 'out',
};

const STORAGE_KEY = 'mtv-title-maker:v1';

const REC709 = { primaries: 'bt709', transfer: 'bt709', matrix: 'rgb', fullRange: false };

// ---- State -----------------------------------------------------------------

const state = loadState();

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const s = { ...DEFAULTS, ...saved };
    if (!FRAMES[s.frame]) s.frame = DEFAULTS.frame;
    if (!RATES[s.fps]) s.fps = DEFAULTS.fps;
    if (!STYLES.some((x) => x.id === s.style)) s.style = DEFAULTS.style;
    if (!['out', 'hold'].includes(s.end)) s.end = DEFAULTS.end;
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

const style = () => STYLES.find((s) => s.id === state.style) || STYLES[0];
const fpsFraction = () => RATES[state.fps];
const fps = () => fpsFraction()[0] / fpsFraction()[1];
const totalFrames = () => Math.max(1, Math.round(state.length * fps()));
const landsAt = () => style().animationLength(layout) / state.speed;

// ---- Layout + drawing ------------------------------------------------------

function relayout() {
  const { w, h } = FRAMES[state.frame];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  layout = style().layout(ctx, {
    text: state.text,
    align: state.align,
    mode: state.mode,
    width: w,
    height: h,
    size: state.size,
  });
  updateNotes();
}

// When the out starts (in seconds), timed so the first word leaves on the
// final frame and that frame is clean black. Null when the title just holds.
function outStart() {
  if (state.end !== 'out') return null;
  const lastFrame = (totalFrames() - 1) / fps();
  return lastFrame - style().outLength(layout) / state.speed;
}

function render(targetCtx, seconds) {
  const out = outStart();
  style().draw(targetCtx, layout, seconds * state.speed, {
    outAt: out === null ? null : out * state.speed,
  });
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

  const lands = landsAt();
  const out = outStart();
  const length = Number(state.length).toFixed(1);
  const note = $('#timing-note');
  let text;
  let warn = false;
  if (out === null) {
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

function bindControls() {
  const styleSel = $('#style');
  for (const s of STYLES) styleSel.add(new Option(s.name, s.id));
  styleSel.value = state.style;
  styleSel.addEventListener('change', () => set({ style: styleSel.value }, true));

  const text = $('#text');
  text.value = state.text;
  text.addEventListener('input', () => set({ text: text.value }, false));

  for (const name of ['align', 'mode', 'frame', 'end']) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === state[name];
      input.addEventListener('change', () => set({ [name]: input.value }, true));
    }
  }

  const speed = $('#speed');
  speed.value = state.speed;
  speed.addEventListener('input', () => set({ speed: Number(speed.value) }, false));
  speed.addEventListener('change', () => restart());

  const size = $('#size');
  size.value = state.size;
  size.addEventListener('input', () => set({ size: Number(size.value) }, false));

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
  const styleName = style().name.replace(/\s+/g, '');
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
