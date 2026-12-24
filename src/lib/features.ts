import { FFT, decimate, hann, percentile } from './dsp';

/**
 * What the movement analysis knows about one part, a value every `1 / fps` seconds. Everything is worked out
 * before play is pressed, once, while the part is loading. The sound itself is not kept.
 */
export interface Features {
  fps: number;
  /** Time of frame 0, in seconds. Frame i is at t0 + i / fps. */
  t0: number;
  n: number;
  /** The level the part reaches in its loud stretches (95th percentile), for judging "loud" and "soft". */
  top: number;
  rms: Float32Array;
  /** Where the brightness sits, in hertz, and the frequency under which 85% of the energy lies. */
  cent: Float32Array;
  roll: Float32Array;
  /** 0 is a clean tone, 1 is hiss. */
  flat: Float32Array;
  /** How much new sound starts in each frame, in all of the spectrum and in three bands. */
  flux: Float32Array;
  fluxLo: Float32Array;
  fluxMid: Float32Array;
  fluxHi: Float32Array;
  /** Level in three bands: under 250 Hz, up to 2 kHz, above. */
  lo: Float32Array;
  mid: Float32Array;
  hi: Float32Array;
  /** The note being sung or played as a MIDI number with fractions, 0 where there is none, and how sure that is. */
  pitch: Float32Array;
  clar: Float32Array;
  /** How fast and how deep the loudness wobbles: times a second, and a fraction of the level. */
  amRate: Float32Array;
  amDepth: Float32Array;
  /** For two-sided parts: where the sound sits from -1 (left) to 1 (right), and how much is only in one side. */
  pan: Float32Array;
  side: Float32Array;
  stereo: boolean;
}

const BANDS = 32;
const LOW = 40, HIGH = 7500;

export const midiOf = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/**
 * Listens to one part and writes down how it sounds. Worked in small pieces so the screen can redraw between them.
 * `pitched` is false for drums, which have no notes to find.
 */
export function* featuring(input: Float32Array[], rate: number, pitched: boolean): Generator<void, Features> {
  const factor = Math.max(1, Math.round(rate / 16000));
  const fs = rate / factor;
  const hop = Math.max(64, Math.round(0.032 * fs));
  let size = 1;
  while (size < hop * 2) size <<= 1;
  const x = decimate(input, factor);
  yield;

  const n = Math.max(1, Math.floor((x.length - size) / hop) + 1);
  const fps = fs / hop;
  const mk = () => new Float32Array(n);
  const f: Features = {
    fps, t0: (size * 0.25) / fs, n, top: 0,
    rms: mk(), cent: mk(), roll: mk(), flat: mk(), flux: mk(), fluxLo: mk(), fluxMid: mk(), fluxHi: mk(),
    lo: mk(), mid: mk(), hi: mk(), pitch: mk(), clar: mk(), amRate: mk(), amDepth: mk(), pan: mk(), side: mk(),
    stereo: input.length > 1,
  };

  const fft = new FFT(size);
  const win = hann(size);
  const bin = fs / size;
  const half = size / 2;
  // Bands spaced evenly in pitch, for the flux.
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.min(half, Math.max(1, Math.round((LOW * Math.pow(HIGH / LOW, b / BANDS)) / bin))));
  const where = (b: number) => (Math.sqrt(LOW * Math.pow(HIGH / LOW, (b + 0.5) / BANDS)) < 250 ? 0 : Math.sqrt(LOW * Math.pow(HIGH / LOW, (b + 0.5) / BANDS)) < 2000 ? 1 : 2);
  const zone = Array.from({ length: BANDS }, (_, b) => where(b));
  const last = new Float64Array(BANDS);
  const power = new Float64Array(half + 1);
  const k250 = Math.max(1, Math.round(250 / bin)), k2000 = Math.max(k250 + 1, Math.round(2000 / bin));
  const fa = Math.max(2, Math.round(60 / bin)), fb = Math.min(half, Math.round(4800 / bin));

  for (let i = 0; i < n; i++) {
    const s = i * hop;
    let sum = 0;
    for (let k = 0; k < size; k++) {
      const v = x[s + k] ?? 0;
      fft.re[k] = v * win[k];
      if (k >= size / 4 && k < size * 0.75) sum += v * v;
    }
    f.rms[i] = Math.sqrt(sum / (size / 2));
    fft.run();
    let total = 0, weighted = 0, ampSum = 0, lo = 0, mid = 0, hi = 0;
    for (let k = 1; k <= half; k++) {
      const p = fft.re[k] * fft.re[k] + fft.im[k] * fft.im[k];
      power[k] = p;
      const a = Math.sqrt(p);
      total += p;
      ampSum += a;
      weighted += a * k * bin;
      if (k < k250) lo += p; else if (k < k2000) mid += p; else hi += p;
    }
    f.cent[i] = ampSum > 1e-9 ? weighted / ampSum : 0;
    f.lo[i] = Math.sqrt(lo) / size * 4;
    f.mid[i] = Math.sqrt(mid) / size * 4;
    f.hi[i] = Math.sqrt(hi) / size * 4;
    let run = 0;
    f.roll[i] = 0;
    for (let k = 1; k <= half; k++) { run += power[k]; if (run >= total * 0.85) { f.roll[i] = k * bin; break; } }
    let logs = 0, arith = 0;
    for (let k = fa; k <= fb; k++) { logs += Math.log(power[k] + 1e-12); arith += power[k]; }
    const count = fb - fa + 1;
    f.flat[i] = arith > 1e-9 ? Math.min(1, Math.exp(logs / count) / (arith / count)) : 0;

    let flux = 0;
    const part = [0, 0, 0];
    for (let b = 0; b < BANDS; b++) {
      let e = 0;
      for (let k = edges[b]; k < Math.max(edges[b + 1], edges[b] + 1) && k <= half; k++) e += power[k];
      const l = Math.log(1 + 100 * e);
      const d = l - last[b];
      last[b] = l;
      if (d > 0) { flux += d; part[zone[b]] += d; }
    }
    f.flux[i] = flux; f.fluxLo[i] = part[0]; f.fluxMid[i] = part[1]; f.fluxHi[i] = part[2];
    if (i % 48 === 47) yield;
  }

  f.top = percentile(f.rms, 0.95, (v) => v > 1e-5) || 1e-5;
  const gate = f.top * 0.02;

  // Wobbles in loudness, from a loudness track ten times as fine as the frames.
  const block = Math.max(8, Math.round(fs * 0.01));
  const e100 = new Float32Array(Math.floor(x.length / block));
  for (let b = 0; b < e100.length; b++) {
    let s = 0;
    for (let k = 0; k < block; k++) { const v = x[b * block + k]; s += v * v; }
    e100[b] = Math.sqrt(s / block);
  }
  yield;
  const rate100 = fs / block;
  const wide = Math.round(rate100 * 0.4), span = Math.round(rate100 * 0.64);
  const pre = new Float64Array(e100.length + 1), cross = new Float64Array(e100.length + 1), dev = new Float64Array(e100.length + 1);
  for (let b = 0; b < e100.length; b++) pre[b + 1] = pre[b] + e100[b];
  let before = 0;
  for (let b = 0; b < e100.length; b++) {
    const a = Math.max(0, b - wide), c = Math.min(e100.length, b + wide + 1);
    const mean = (pre[c] - pre[a]) / (c - a);
    const d = e100[b] - mean;
    const sign = d > mean * 0.04 ? 1 : d < -mean * 0.04 ? -1 : 0;
    cross[b + 1] = cross[b] + (sign !== 0 && before !== 0 && sign !== before ? 1 : 0);
    if (sign !== 0) before = sign;
    dev[b + 1] = dev[b] + d * d;
  }
  for (let i = 0; i < n; i++) {
    const end = Math.min(e100.length, Math.round(((i * hop + size) / fs) * rate100));
    const start = Math.max(0, end - span);
    if (end - start < span / 2) continue;
    const mean = (pre[end] - pre[start]) / (end - start);
    if (mean < gate * 0.5) continue;
    f.amRate[i] = ((cross[end] - cross[start]) / 2) / ((end - start) / rate100);
    f.amDepth[i] = Math.min(2, Math.sqrt((dev[end] - dev[start]) / (end - start)) / mean);
  }
  yield;

  if (pitched) {
    const q = decimate([x], 4);
    const fs4 = fs / 4;
    const J = Math.round(0.064 * fs4), tmax = Math.round(fs4 / 36), tmin = Math.max(2, Math.round(fs4 / 1000));
    const d = new Float32Array(tmax + 2), cm = new Float32Array(tmax + 2);
    for (let i = 0; i < n; i++) {
      if (f.rms[i] < gate) continue;
      const s = Math.round((i * hop + size * 0.25) / 4);
      if (s + J + tmax >= q.length) continue;
      let r0 = 0;
      for (let j = 0; j < J; j++) r0 += q[s + j] * q[s + j];
      if (r0 < 1e-12) continue;
      let running = 0;
      for (let t = 1; t <= tmax; t++) {
        let acc = 0;
        for (let j = 0; j < J; j++) { const diff = q[s + j] - q[s + j + t]; acc += diff * diff; }
        d[t] = acc;
        running += acc;
        cm[t] = running > 0 ? (acc * t) / running : 1;
      }
      // The first dip under the line, followed down to its bottom. Failing that, the lowest point.
      let pick = 0;
      for (let t = tmin; t < tmax; t++) {
        if (cm[t] < 0.18) {
          while (t + 1 < tmax && cm[t + 1] < cm[t]) t++;
          pick = t;
          break;
        }
      }
      if (!pick) {
        let best = 1;
        for (let t = tmin; t < tmax; t++) if (cm[t] < best) { best = cm[t]; pick = t; }
        if (best > 0.3) continue;
      }
      // Fit a parabola through the dip for a finer period.
      let period = pick;
      if (pick > 1 && pick < tmax) {
        const a = cm[pick - 1], b = cm[pick], c = cm[pick + 1];
        const den = a - 2 * b + c;
        if (Math.abs(den) > 1e-9) period = pick + (0.5 * (a - c)) / den;
      }
      f.pitch[i] = midiOf(fs4 / period);
      f.clar[i] = Math.max(0, 1 - cm[pick]);
      if (i % 96 === 95) yield;
    }
    yield;
  }

  if (input.length > 1) {
    const [L, R] = input;
    const win0 = hop * factor, len0 = size * factor;
    for (let i = 0; i < n; i++) {
      const a = i * win0, b = Math.min(L.length, a + len0);
      let l = 0, r = 0, m = 0, sd = 0;
      for (let k = a; k < b; k++) {
        const u = L[k], v = R[k];
        l += u * u; r += v * v;
        const mm = (u + v) * 0.5, ss = (u - v) * 0.5;
        m += mm * mm; sd += ss * ss;
      }
      const t = l + r;
      f.pan[i] = t > 1e-12 ? (Math.sqrt(r) - Math.sqrt(l)) / (Math.sqrt(r) + Math.sqrt(l) + 1e-12) : 0;
      f.side[i] = m + sd > 1e-12 ? Math.sqrt(sd / (m + sd)) : 0;
      if (i % 400 === 399) yield;
    }
  }
  return f;
}

/** Runs the whole thing at once. */
export function features(input: Float32Array[], rate: number, pitched: boolean): Features {
  const steps = featuring(input, rate, pitched);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
