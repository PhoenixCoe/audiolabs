import type { Role } from './types';
import type { Features } from './features';
import { percentile } from './dsp';

/** What a part is, for picking which triggers apply to it. */
export type Kind =
  | 'lead' | 'narration' | 'backing' | 'electric' | 'acoustic' | 'bass' | 'kick' | 'snare' | 'toms' | 'hats' | 'cymbals'
  | 'percussion' | 'piano' | 'keys' | 'synth' | 'strings' | 'brass' | 'wind' | 'pads' | 'effects';

/** Something heard: when, for how long, and how strongly (0 to 1). `hi` says how high the note was within the part's range. */
export interface Ev { t: number; dur: number; s: number; hi?: number }

/** A stretch of frames, [a, b). */
export interface Seg { a: number; b: number; t: number; dur: number; peak: number; mean: number }

export interface Note {
  a: number; b: number; t: number; dur: number;
  /** The usual pitch, where it began and where it ended. */
  midi: number; start: number; end: number;
  /** How far the pitch drifted over the note, and how steadily. */
  drift: number; steady: number;
  /** The note's level, and the level at its end compared with its start. */
  loud: number; trend: number;
  /** Wobble in the pitch: how deep (semitones) and how fast (times a second). */
  vib: number; vibRate: number;
  /** How far under the main pitch the note began, and how far under it ended. */
  under: number; over: number;
}

export interface Onset { i: number; t: number; s: number; level: number }

const ACTIVE = 0.05;

export class Analysis {
  readonly n: number;
  readonly fps: number;
  /** Loudness against the part's own loud passages. 1 is loud for this part. */
  readonly lvl: Float32Array;
  private memo = new Map<string, unknown>();

  constructor(readonly id: string, readonly name: string, readonly role: Role, public kind: Kind, readonly f: Features) {
    this.n = f.n;
    this.fps = f.fps;
    this.lvl = new Float32Array(f.n);
    const top = f.top || 1;
    for (let i = 0; i < f.n; i++) this.lvl[i] = f.rms[i] / top;
  }

  time = (i: number) => this.f.t0 + i / this.fps;
  index = (t: number) => Math.max(0, Math.min(this.n - 1, Math.round((t - this.f.t0) * this.fps)));
  get duration() { return this.n / this.fps; }
  active = (i: number) => this.lvl[i] > ACTIVE;

  private cached<T>(key: string, make: () => T): T {
    if (!this.memo.has(key)) this.memo.set(key, make());
    return this.memo.get(key) as T;
  }

  /** Pitch range this part really uses. */
  get stats() {
    return this.cached('stats', () => {
      const voiced = (v: number, i?: number) => v > 0 && (i === undefined || this.f.clar[i] > 0.55);
      const pitches: number[] = [];
      for (let i = 0; i < this.n; i++) if (voiced(this.f.pitch[i], i) && this.lvl[i] > 0.08) pitches.push(this.f.pitch[i]);
      pitches.sort((a, b) => a - b);
      const at = (p: number) => pitches.length ? pitches[Math.min(pitches.length - 1, Math.floor(pitches.length * p))] : 0;
      let activeFrames = 0, voicedFrames = 0;
      for (let i = 0; i < this.n; i++) if (this.lvl[i] > ACTIVE) { activeFrames++; if (this.f.pitch[i] > 0 && this.f.clar[i] > 0.55) voicedFrames++; }
      return {
        p05: at(0.05), p10: at(0.1), p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9), p97: at(0.97),
        pitched: pitches.length > 10, voicedShare: activeFrames ? voicedFrames / activeFrames : 0, activeShare: activeFrames / this.n,
        activeSeconds: activeFrames / this.fps,
        centMed: percentile(this.f.cent, 0.5, (v) => v > 0),
      };
    });
  }

  /** Stretches where the part sounds, joining those less than `gap` seconds apart, dropping those shorter than `min`. */
  phrases(gap = 0.4, min = 0.12, threshold = ACTIVE * 1.4): Seg[] {
    return this.cached(`ph${gap}/${min}/${threshold}`, () => {
      const out: Seg[] = [];
      const hold = Math.max(1, Math.round(gap * this.fps));
      let a = -1, quiet = 0;
      const close = (end: number) => {
        const b = end;
        if ((b - a) / this.fps >= min) out.push(this.seg(a, b));
        a = -1;
      };
      for (let i = 0; i < this.n; i++) {
        if (this.lvl[i] > threshold) { if (a < 0) a = i; quiet = 0; }
        else if (a >= 0 && ++quiet > hold) close(i - quiet + 1);
      }
      if (a >= 0) close(this.n - quiet);
      return out;
    });
  }

  seg(a: number, b: number): Seg {
    let peak = 0, sum = 0;
    for (let i = a; i < b; i++) { peak = Math.max(peak, this.lvl[i]); sum += this.lvl[i]; }
    return { a, b, t: this.time(a), dur: (b - a) / this.fps, peak, mean: b > a ? sum / (b - a) : 0 };
  }

  ev(a: number, b: number, s: number, hi?: number): Ev {
    return { t: this.time(a), dur: Math.max(1 / this.fps, (b - a) / this.fps), s: Math.max(0.05, Math.min(1, s)), hi };
  }

  /** The loudest the part gets across [a, b). */
  peak(a: number, b: number) {
    let m = 0;
    for (let i = Math.max(0, a); i < Math.min(this.n, b); i++) m = Math.max(m, this.lvl[i]);
    return m;
  }

  mean(track: ArrayLike<number>, a: number, b: number) {
    a = Math.max(0, a); b = Math.min(this.n, b);
    let s = 0;
    for (let i = a; i < b; i++) s += track[i];
    return b > a ? s / (b - a) : 0;
  }

  /** Where in the part's range a pitch falls: 0 for its lowest notes, 1 for its highest. */
  height(midi: number) {
    const { p05, p97 } = this.stats;
    return p97 > p05 ? Math.max(0, Math.min(1, (midi - p05) / (p97 - p05))) : 0.5;
  }

  /** New sounds starting: peaks in how much of the spectrum is new, in all of it or in one band. */
  onsets(band: 'flux' | 'fluxLo' | 'fluxMid' | 'fluxHi' = 'flux'): Onset[] {
    return this.cached(`on${band}`, () => {
      const track = this.f[band];
      const live: number[] = [];
      for (let i = 0; i < this.n; i++) if (this.lvl[i] > 0.04 && track[i] > 0) live.push(track[i]);
      live.sort((a, b) => a - b);
      const top = live.length ? live[Math.floor(live.length * 0.95)] : 0;
      if (top <= 0) return [];
      const out: Onset[] = [];
      const span = Math.round(this.fps * 0.5);
      for (let i = 1; i < this.n - 1; i++) {
        const v = track[i] / top;
        if (v < 0.2 || track[i] < track[i - 1] || track[i] <= track[i + 1] * 0.999) continue;
        if (Math.max(this.lvl[i], this.lvl[i + 1]) < 0.035) continue;
        let m = 0;
        for (let k = Math.max(0, i - span), c = 0; k < Math.min(this.n, i + span); k++, c++) m += track[k] / top;
        m /= Math.min(this.n, i + span) - Math.max(0, i - span);
        if (v < m * 1.5 + 0.08) continue;
        const last = out[out.length - 1];
        if (last && i - last.i < 2) { if (v > last.s) { last.i = i; last.t = this.time(i); last.s = Math.min(1, v); } continue; }
        out.push({ i, t: this.time(i), s: Math.min(1, v), level: this.peak(i, i + 4) });
      }
      return out;
    });
  }

  /** Seconds for the level to fall to half of what it was just after the onset. */
  decay(o: Onset, limit = 3): number {
    const top = this.peak(o.i, o.i + 3);
    const stop = Math.min(this.n, o.i + Math.round(limit * this.fps));
    for (let i = o.i + 2; i < stop; i++) if (this.lvl[i] < top * 0.5) return (i - o.i) / this.fps;
    return limit;
  }

  /** Notes and slides: runs of steady pitch, broken wherever the pitch jumps. */
  notes(): Note[] {
    return this.cached('notes', () => {
      const { pitch, clar } = this.f;
      const out: Note[] = [];
      let a = -1, miss = 0;
      const close = (end: number) => {
        if (end - a >= 3) out.push(this.noteOf(a, end));
        a = -1;
      };
      for (let i = 0; i < this.n; i++) {
        const voiced = pitch[i] > 0 && clar[i] >= 0.5 && this.lvl[i] > 0.03;
        if (a < 0) { if (voiced) { a = i; miss = 0; } continue; }
        if (!voiced) { if (++miss > 2) close(i - miss + 1); continue; }
        // A drift of under 0.7 of a semitone from one frame to the next is a slide or a wobble. More is a new note.
        let prev = i - 1;
        while (prev > a && !(pitch[prev] > 0 && clar[prev] >= 0.5)) prev--;
        if (Math.abs(pitch[i] - pitch[prev]) >= 0.7) { close(i - miss); a = i; }
        miss = 0;
      }
      if (a >= 0) close(this.n - miss);
      return out;
    });
  }

  private noteOf(a: number, b: number): Note {
    const { pitch, clar } = this.f;
    const vals: number[] = [], where: number[] = [];
    for (let i = a; i < b; i++) if (pitch[i] > 0 && clar[i] >= 0.5) { vals.push(pitch[i]); where.push(i); }
    const med = (list: number[]) => { const s = [...list].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
    const k = Math.max(2, Math.min(4, Math.floor(vals.length / 3)));
    const start = med(vals.slice(0, k)), end = med(vals.slice(-k));
    const mid = med(vals.slice(Math.floor(vals.length * 0.25), Math.ceil(vals.length * 0.75)));
    // Steadiness: how much of the pitch change between frames goes the same way as the whole drift.
    const drift = end - start;
    let along = 0, total = 0;
    for (let j = 1; j < vals.length; j++) { const d = vals[j] - vals[j - 1]; total += Math.abs(d); if (d * drift > 0) along += Math.abs(d); }
    // Wobble: what is left once the slow movement is taken away.
    const dev: number[] = [];
    for (let j = 0; j < vals.length; j++) {
      let s = 0, c = 0;
      for (let q = Math.max(0, j - 3); q <= Math.min(vals.length - 1, j + 3); q++) { s += vals[q]; c++; }
      dev.push(vals[j] - s / c);
    }
    let sq = 0, cross = 0;
    for (let j = 0; j < dev.length; j++) { sq += dev[j] * dev[j]; if (j && dev[j] * dev[j - 1] < 0) cross++; }
    const seconds = (b - a) / this.fps;
    const thirds = Math.max(1, Math.floor((b - a) / 3));
    const first = this.mean(this.lvl, a, a + thirds), lastL = this.mean(this.lvl, b - thirds, b);
    return {
      a, b, t: this.time(a), dur: seconds, midi: mid, start, end, drift,
      steady: total > 0 ? along / total : 1,
      loud: this.mean(this.lvl, a, b), trend: first > 1e-4 ? lastL / first : 1,
      vib: dev.length ? Math.sqrt(sq / dev.length) * 1.414 : 0, vibRate: seconds > 0 ? cross / 2 / seconds : 0,
      under: mid - start, over: end - mid,
    };
  }

  /** The part's own speech-like or sung nature: how much of what it does sits on steady notes. */
  get singing() {
    return this.cached('singing', () => {
      let on = 0, voiced = 0;
      for (const note of this.notes()) if (note.dur >= 0.25) on += note.b - note.a;
      for (let i = 0; i < this.n; i++) if (this.lvl[i] > 0.1) voiced++;
      return voiced ? on / voiced : 0;
    });
  }
}

/** Turns a run of true values into stretches of at least `min` seconds. */
export function stretches(a: Analysis, test: (i: number) => boolean, min: number, join = 0.08): [number, number][] {
  const out: [number, number][] = [];
  const hold = Math.max(1, Math.round(join * a.fps));
  let from = -1, off = 0;
  for (let i = 0; i < a.n; i++) {
    if (test(i)) { if (from < 0) from = i; off = 0; }
    else if (from >= 0 && ++off > hold) {
      if ((i - off + 1 - from) / a.fps >= min) out.push([from, i - off + 1]);
      from = -1;
    }
  }
  if (from >= 0 && (a.n - off - from) / a.fps >= min) out.push([from, a.n - off]);
  return out;
}
