import { Analysis, stretches, type Ev, type Note, type Seg } from './analysis';
import type { Song } from './song';

/** Numbers that tune one detector, such as how long a note must be. */
export type Params = Record<string, number>;
export type Detector = (a: Analysis, p: Params, song: Song) => Ev[];

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const g = (p: Params, k: string, d: number) => (p[k] === undefined ? d : p[k]);
export const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

/** An event over a stretch of one part's frames. */
export const over = (a: Analysis, from: number, to: number, s: number, hi?: number) => a.ev(from, Math.max(to, from + 1), s, hi);
export const fromNote = (a: Analysis, n: Note, s = n.loud, cap = 3) => ({ ...a.ev(n.a, n.b, s, a.height(n.midi)), dur: Math.min(n.dur, cap) });

export const DETECTORS: Record<string, Detector> = {};
export const def = (name: string, fn: Detector) => { DETECTORS[name] = fn; };

// ---------------------------------------------------------------- Phrases: where something starts and stops

/** A stretch begins after at least `gap` seconds of quiet. */
def('starts', (a, p) => {
  const ph = a.phrases(g(p, 'merge', 0.3), g(p, 'min', 0.2));
  const out: Ev[] = [];
  ph.forEach((s, k) => {
    const before = k ? s.t - (ph[k - 1].t + ph[k - 1].dur) : s.t + 99;
    if (before < g(p, 'gap', 0.7) || s.peak < g(p, 'minLvl', 0.12)) return;
    out.push({ ...a.ev(s.a, s.b, s.peak), dur: clamp(s.dur, g(p, 'minMove', 0.8), g(p, 'maxMove', 2.5)) });
  });
  return out;
});

/** A stretch ends and is followed by at least `gap` seconds of quiet. The move is timed to finish with the sound. */
def('ends', (a, p) => {
  const ph = a.phrases(g(p, 'merge', 0.3), g(p, 'min', 0.2));
  const out: Ev[] = [];
  ph.forEach((s, k) => {
    const end = s.t + s.dur;
    const after = k + 1 < ph.length ? ph[k + 1].t - end : 99;
    if (after < g(p, 'gap', 0.7) || s.peak < g(p, 'minLvl', 0.12)) return;
    const dur = clamp(s.dur, g(p, 'minMove', 0.8), g(p, 'maxMove', 1.6));
    out.push({ t: Math.max(s.t, end - dur), dur, s: clamp(s.peak) });
  });
  return out;
});

/** A short pause between words or phrases, which the move leans into. */
def('gaps', (a, p) => {
  const ph = a.phrases(g(p, 'merge', 0.12), g(p, 'min', 0.1));
  const out: Ev[] = [];
  for (let k = 0; k + 1 < ph.length; k++) {
    const end = ph[k].t + ph[k].dur, gap = ph[k + 1].t - end;
    if (gap < g(p, 'min', 0.25) || gap > g(p, 'max', 0.9)) continue;
    out.push({ t: Math.max(ph[k].t, end - 0.2), dur: 0.8, s: clamp(Math.min(ph[k].peak, ph[k + 1].peak)) });
  }
  return out;
});

/** A soft rush of breath shortly before a line begins. */
def('breath', (a) => {
  const ph = a.phrases(0.3, 0.2);
  const out: Ev[] = [];
  for (const s of ph) {
    const from = Math.max(0, s.a - Math.round(0.7 * a.fps));
    const spans = stretches(a, (i) => i >= from && i < s.a && a.f.flat[i] > 0.3 && a.lvl[i] > 0.02 && a.lvl[i] < 0.3, 0.1);
    if (spans.length) out.push(over(a, spans[0][0], s.a + 3, 0.6));
  }
  return out;
});

// ---------------------------------------------------------------- Notes: one at a time

def('held', (a, p) => {
  const out: Ev[] = [];
  for (const n of a.notes()) {
    if (n.dur < g(p, 'minDur', 1.2) || n.dur > g(p, 'maxDur', 99)) continue;
    if (p.trend === 1 && n.trend < g(p, 'ratio', 1.35)) continue;
    if (p.trend === -1 && n.trend > g(p, 'ratio', 0.7)) continue;
    if (n.loud < g(p, 'minLvl', 0.1)) continue;
    if (p.smooth && (n.vib > 0.35 || Math.abs(n.drift) > 1.5)) continue;
    if (p.minCent || p.maxCent) { const c = a.mean(a.f.cent, n.a, n.b); if ((p.minCent && c < p.minCent) || (p.maxCent && c > p.maxCent)) continue; }
    if (p.minFlat && a.mean(a.f.flat, n.a, n.b) < p.minFlat) continue;
    out.push(fromNote(a, n, clamp(0.4 + n.loud * 0.6), g(p, 'cap', 3)));
  }
  return out;
});

def('vibrato', (a, p) => {
  const out: Ev[] = [];
  for (const n of a.notes()) {
    if (n.dur < g(p, 'minDur', 0.6)) continue;
    if (n.vib < g(p, 'minDepth', 0.18) || n.vibRate < g(p, 'minRate', 3.5) || n.vibRate > g(p, 'maxRate', 9)) continue;
    if (p.afterBend && n.start > n.midi - 0.8) continue;
    out.push(fromNote(a, n, clamp(0.4 + n.vib * 0.8)));
  }
  return out;
});

def('pitchTop', (a, p) => {
  const st = a.stats;
  if (!st.pitched) return [];
  const line = Math.max(g(p, 'minMidi', 0), st[g(p, 'pct', 0.9) >= 0.95 ? 'p97' : 'p90']);
  return a.notes().filter((n) => n.midi >= line && n.dur >= g(p, 'minDur', 0.15) && n.loud >= g(p, 'minLvl', 0.12)).map((n) => fromNote(a, n, clamp(0.35 + n.loud * 0.5), g(p, 'cap', 2)));
});

def('pitchBottom', (a, p) => {
  const st = a.stats;
  if (!st.pitched) return [];
  const line = Math.min(g(p, 'maxMidi', 200), st.p10);
  return a.notes().filter((n) => n.midi <= line && n.dur >= g(p, 'minDur', 0.2) && n.loud >= g(p, 'minLvl', 0.12)).map((n) => fromNote(a, n, clamp(0.35 + n.loud * 0.5), g(p, 'cap', 2)));
});

/** Loud, clean singing or playing in the upper half of the part's range. */
def('belt', (a, p) => {
  const st = a.stats;
  const out: Ev[] = [];
  for (const [x, y] of stretches(a, (i) => a.lvl[i] >= g(p, 'minLvl', 0.9) && a.f.pitch[i] > st.p50 && a.f.flat[i] < g(p, 'maxFlat', 0.12), g(p, 'minDur', 0.35))) out.push(over(a, x, y, a.peak(x, y) * 0.8));
  return out;
});

def('loud', (a, p) => {
  const out: Ev[] = [];
  const test = (i: number) => a.lvl[i] >= g(p, 'minLvl', 1) && a.f.flat[i] >= g(p, 'minFlat', 0.1) && (!p.minCent || a.f.cent[i] >= p.minCent);
  for (const [x, y] of stretches(a, test, g(p, 'minDur', 0.25))) out.push(over(a, x, y, a.peak(x, y) * 0.85));
  return out;
});

def('soft', (a, p) => {
  const out: Ev[] = [];
  const test = (i: number) => a.lvl[i] > g(p, 'minLvl', 0.06) && a.lvl[i] <= g(p, 'maxLvl', 0.3) && a.f.flat[i] >= g(p, 'minFlat', 0) && a.f.flat[i] <= g(p, 'maxFlat', 1) && (!p.voiced || a.f.clar[i] > 0.6);
  for (const [x, y] of stretches(a, test, g(p, 'minDur', 0.5), 0.15)) out.push(over(a, x, y, 0.45));
  return out;
});

def('falsetto', (a) => {
  const st = a.stats;
  return a.notes().filter((n) => n.midi >= st.p75 && n.loud < 0.7 && n.dur >= 0.4 && a.mean(a.f.cent, n.a, n.b) < 3.2 * 440 * Math.pow(2, (n.midi - 69) / 12) && a.mean(a.f.clar, n.a, n.b) > 0.8)
    .map((n) => fromNote(a, n, 0.55));
});

def('crack', (a) => {
  const out: Ev[] = [];
  const { pitch, clar } = a.f;
  for (let i = 3; i < a.n - 6; i++) {
    if (!(pitch[i] > 0 && clar[i] > 0.6) || pitch[i + 1] > 0 && clar[i + 1] > 0.5 || a.lvl[i] < 0.2) continue;
    for (let k = 2; k <= 4; k++) {
      if (pitch[i + k] > 0 && clar[i + k] > 0.6) {
        if (Math.abs(pitch[i + k] - pitch[i]) >= 4 && Math.abs(pitch[i + k] - pitch[i]) <= 14) out.push(over(a, i, i + k + 3, 0.5));
        break;
      }
    }
  }
  return out;
});

/** The pitch starts under the note and slides up into it. */
def('scoop', (a, p) => {
  const lo = g(p, 'min', 0.8), hi = g(p, 'max', 4);
  return a.notes().filter((n) => n.dur >= 0.3 && n.under >= lo && n.under <= hi && Math.abs(n.over) < 0.8 && n.steady > 0.5).map((n) => fromNote(a, n, clamp(0.4 + n.under * 0.15)));
});

def('fallOff', (a, p) => {
  const lo = g(p, 'min', 1.2);
  return a.notes().filter((n) => n.dur >= 0.3 && n.over <= -lo && n.under < 0.6 && n.trend < 0.9).map((n) => ({ ...fromNote(a, n, clamp(0.4 + -n.over * 0.1)), t: Math.max(n.t, n.t + n.dur - 0.9), dur: 0.9 }));
});

/** A jump between two notes that follow each other closely. */
def('leap', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const dir = g(p, 'dir', 0), lo = g(p, 'min', 5), hi = g(p, 'max', 30);
  for (let k = 1; k < notes.length; k++) {
    const x = notes[k - 1], y = notes[k], gap = y.t - (x.t + x.dur);
    const d = y.midi - x.midi;
    if (gap > g(p, 'gap', 0.35) || Math.abs(d) < lo || Math.abs(d) > hi || (dir && Math.sign(d) !== dir)) continue;
    if (p.heldAfter && y.dur < p.heldAfter) continue;
    out.push({ ...fromNote(a, y, clamp(0.35 + Math.abs(d) * 0.04 + y.loud * 0.3)), dur: clamp(y.dur, 0.5, 1.4) });
  }
  return out;
});

/** Several quick notes in a row. */
def('run', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const n = g(p, 'n', 4), maxDur = g(p, 'maxDur', 0.28), dir = g(p, 'dir', 0);
  let k = 0;
  while (k < notes.length) {
    let e = k;
    while (e + 1 < notes.length && notes[e + 1].t - (notes[e].t + notes[e].dur) < 0.15 && notes[e + 1].dur <= maxDur && notes[e].dur <= maxDur) e++;
    const len = e - k + 1;
    if (len >= n) {
      const first = notes[k], last = notes[e];
      const dMidi = last.midi - first.midi;
      if (!dir || Math.sign(dMidi) === dir && Math.abs(dMidi) >= g(p, 'span', 3)) {
        if ((!p.minLvl || a.mean(a.lvl, first.a, last.b) >= p.minLvl) && (!p.maxMidi || last.midi <= p.maxMidi) && (!p.minMidi || first.midi >= p.minMidi)) {
          out.push({ ...a.ev(first.a, last.b, clamp(0.4 + len * 0.04 + a.mean(a.lvl, first.a, last.b) * 0.3), a.height((first.midi + last.midi) / 2)), dur: clamp(last.t + last.dur - first.t, 0.6, 3) });
        }
      }
    }
    k = e + 1;
  }
  return out;
});

/** A steady climb or descent, one note at a time. */
def('stairs', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const dir = g(p, 'dir', 1), n = g(p, 'n', 4), gapMax = g(p, 'gap', 0.4);
  let k = 0;
  while (k + 1 < notes.length) {
    let e = k;
    while (e + 1 < notes.length && notes[e + 1].t - (notes[e].t + notes[e].dur) < gapMax) {
      const step = notes[e + 1].midi - notes[e].midi;
      if (dir === 0 ? Math.abs(step) < 1 || Math.abs(step) > 9 : step * dir < 0.7 || step * dir > 5) break;
      e++;
    }
    if (e - k + 1 >= n) out.push({ ...a.ev(notes[k].a, notes[e].b, clamp(0.4 + (e - k) * 0.05 + a.mean(a.lvl, notes[k].a, notes[e].b) * 0.3), a.height((notes[k].midi + notes[e].midi) / 2)), dur: clamp(notes[e].t + notes[e].dur - notes[k].t, 0.8, 3) });
    k = Math.max(k + 1, e + 1 - (e > k ? 0 : 0));
  }
  return out;
});

def('repeat', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const n = g(p, 'n', 3);
  let k = 0;
  while (k < notes.length) {
    let e = k;
    while (e + 1 < notes.length && notes[e + 1].t - (notes[e].t + notes[e].dur) < 0.4 && Math.abs(notes[e + 1].midi - notes[k].midi) < 0.7 && notes[e + 1].dur < g(p, 'maxDur', 1.2)) e++;
    if (e - k + 1 >= n) out.push({ ...a.ev(notes[k].a, notes[e].b, 0.5, a.height(notes[k].midi)), dur: clamp(notes[e].t + notes[e].dur - notes[k].t, 0.6, 2.5) });
    k = e + 1;
  }
  return out;
});

/** Many very short notes, or words, in a row. */
def('clipped', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const maxDur = g(p, 'maxDur', 0.22), n = g(p, 'n', 5);
  let k = 0;
  while (k < notes.length) {
    let e = k;
    while (e + 1 < notes.length && notes[e].dur <= maxDur && notes[e + 1].dur <= maxDur && notes[e + 1].t - (notes[e].t + notes[e].dur) < 0.25) e++;
    if (e - k + 1 >= n) out.push({ ...a.ev(notes[k].a, notes[e].b, 0.5), dur: clamp(notes[e].t + notes[e].dur - notes[k].t, 0.6, 3) });
    k = e + 1;
  }
  return out;
});

def('drawn', (a, p) => a.notes().filter((n) => n.dur >= g(p, 'minDur', 0.6) && n.dur < g(p, 'maxDur', 1.2) && n.loud > 0.12).map((n) => fromNote(a, n, 0.5)));

/** Notes that jump about with no pattern, very fast. */
def('scat', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 6 < notes.length; k++) {
    const slice = notes.slice(k, k + 6);
    const span = slice[5].t + slice[5].dur - slice[0].t;
    if (span > 2.2 || slice.some((x) => x.dur > 0.3)) continue;
    const steps = slice.slice(1).map((x, i) => x.midi - slice[i].midi);
    const mean = steps.reduce((s, v) => s + Math.abs(v), 0) / steps.length;
    const turns = steps.slice(1).filter((v, i) => v * steps[i] < 0).length;
    if (mean >= 2.5 && turns >= 3) { out.push({ ...a.ev(slice[0].a, slice[5].b, 0.6), dur: clamp(span, 0.8, 2.5) }); k += 5; }
  }
  return out;
});

def('yodel', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 4 < notes.length; k++) {
    const s = notes.slice(k, k + 5);
    if (s[4].t + s[4].dur - s[0].t > 2.5) continue;
    const leaps = s.slice(1).filter((x, i) => Math.abs(x.midi - s[i].midi) >= 6.5);
    const flips = s.slice(2).filter((x, i) => (x.midi - s[i + 1].midi) * (s[i + 1].midi - s[i].midi) < 0).length;
    if (leaps.length >= 4 && flips >= 2) { out.push({ ...a.ev(s[0].a, s[4].b, 0.6), dur: 1.5 }); k += 4; }
  }
  return out;
});

/** Singing with the mouth closed: only the fundamental, soft, steady. */
def('hum', (a) => {
  const out: Ev[] = [];
  for (const n of a.notes()) {
    if (n.dur < 0.8 || n.loud > 0.8 || n.loud < 0.1) continue;
    const f0 = 440 * Math.pow(2, (n.midi - 69) / 12);
    if (a.mean(a.f.cent, n.a, n.b) < f0 * 2.4 && a.mean(a.f.clar, n.a, n.b) > 0.85) out.push(fromNote(a, n, 0.45));
  }
  return out;
});

/** Words, as opposed to song: sound with no steady notes. */
def('speech', (a, p) => {
  const out: Ev[] = [];
  const steady = new Uint8Array(a.n);
  for (const n of a.notes()) if (n.dur >= 0.3) steady.fill(1, n.a, n.b);
  const test = (i: number) => a.lvl[i] > 0.06 && !steady[i] && a.lvl[i] <= g(p, 'maxLvl', 9);
  for (const [x, y] of stretches(a, test, g(p, 'minDur', 0.5), 0.2)) {
    const secs = (y - x) / a.fps;
    if (secs > g(p, 'maxDur', 4)) continue;
    // In a part that is mostly sung, this has to stand out. In one that is mostly speech, it is everywhere.
    if (p.needSong && a.singing < 0.35) continue;
    out.push({ ...a.ev(x, y, 0.45), dur: clamp(secs, 0.6, 2.5) });
  }
  return out;
});

/** Speech with a steady beat to it, counted in beats of syllables a second. */
def('rap', (a, p) => {
  const on = a.onsets('flux');
  const out: Ev[] = [];
  const win = 2;
  for (let k = 0; k + 3 < on.length; k++) {
    let e = k;
    while (e + 1 < on.length && on[e + 1].t - on[e].t < 0.45) e++;
    const secs = on[e].t - on[k].t;
    if (secs >= win) {
      const rate = (e - k) / secs;
      if (rate >= g(p, 'minRate', 3) && rate < g(p, 'maxRate', 6.5) && a.singing < 0.6) out.push({ ...over(a, on[k].i, on[e].i, 0.55), dur: clamp(secs, 1, 3) });
    }
    k = Math.max(k, e);
  }
  return out;
});

/** Noisy and wobbly, in short bursts: laughing. */
def('laugh', (a) => stretches(a, (i) => a.f.amRate[i] >= 3 && a.f.amRate[i] <= 9 && a.f.amDepth[i] > 0.5 && a.f.flat[i] > 0.12 && a.lvl[i] > 0.1, 0.4, 0.1).filter(([x, y]) => (y - x) / a.fps < 3).map(([x, y]) => over(a, x, y, 0.5)));

/** Breath going out: noise that darkens and fades. */
def('sigh', (a) => {
  const out: Ev[] = [];
  for (const [x, y] of stretches(a, (i) => a.f.flat[i] > 0.3 && a.lvl[i] > 0.04 && a.lvl[i] < 0.45, 0.4, 0.1)) {
    const secs = (y - x) / a.fps;
    if (secs > 1.8) continue;
    const half = Math.floor((x + y) / 2);
    if (a.mean(a.f.cent, half, y) < a.mean(a.f.cent, x, half) * 0.9 && a.mean(a.lvl, half, y) < a.mean(a.lvl, x, half) * 0.8) out.push(over(a, x, y, 0.4));
  }
  return out;
});

/** The end of a sound that goes on, thin and quiet, after the sound itself has gone. */
def('tail', (a, p) => {
  const out: Ev[] = [];
  const min = g(p, 'minDur', 0.5);
  const ph = a.phrases(0.25, 0.25, 0.3);
  for (const s of ph) {
    const from = s.b;
    const spans = stretches(a, (i) => i >= from && i < from + Math.round(3 * a.fps) && a.lvl[i] > 0.04 && a.lvl[i] < 0.3 && a.lvl[i] < s.peak * 0.4, min, 0.1);
    if (spans.length && spans[0][0] - from < 6) out.push({ t: a.time(spans[0][0]), dur: clamp((spans[0][1] - spans[0][0]) / a.fps, 0.8, 2.5), s: clamp(0.3 + s.peak * 0.3) });
  }
  return out;
});

/** Sound that sits wide: a large share of it is only in one side. */
def('wide', (a, p) => {
  if (!a.f.stereo) return [];
  return stretches(a, (i) => a.f.side[i] >= g(p, 'side', 0.35) && a.lvl[i] > 0.1, g(p, 'minDur', 1), 0.2).map(([x, y]) => over(a, x, y, clamp(a.mean(a.f.side, x, y) * 1.4)));
});

/** A line that ends rising, and is then left. */
def('question', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 1; k < notes.length; k++) {
    const next = notes[k + 1];
    const after = next ? next.t - (notes[k].t + notes[k].dur) : 99;
    if (after < 0.8) continue;
    if (notes[k].midi - notes[k - 1].midi >= 2 && notes[k].t - (notes[k - 1].t + notes[k - 1].dur) < 0.3 && notes[k].dur >= 0.15) out.push({ ...fromNote(a, notes[k], 0.5), dur: 1 });
  }
  return out;
});

/** A line that comes back: its tune matches one sung before. */
def('hook', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  const size = 5;
  const sig = (k: number) => Array.from({ length: size - 1 }, (_, i) => notes[k + i + 1].midi - notes[k + i].midi);
  const seen: { k: number; sig: number[] }[] = [];
  for (let k = 0; k + size <= notes.length; k++) {
    if (notes[k + size - 1].t - notes[k].t > 6) continue;
    const s = sig(k);
    if (s.every((v) => Math.abs(v) < 0.7)) continue;
    const match = seen.find((x) => notes[k].t - notes[x.k].t > 4 && x.sig.every((v, i) => Math.abs(v - s[i]) < 1.2));
    if (match) { out.push({ ...a.ev(notes[k].a, notes[k + size - 1].b, 0.7), dur: 1.5 }); k += size - 1; }
    else seen.push({ k, sig: s });
  }
  return out;
});

/** A sudden sped-up, louder stretch. */
def('urgent', (a) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  const rate = (t0: number, t1: number) => on.filter((o) => o.t >= t0 && o.t < t1).length / Math.max(0.1, t1 - t0);
  for (let t = 3; t < a.duration - 2; t += 1) {
    const now = rate(t, t + 2), before = rate(t - 3, t);
    const i = a.index(t), j = a.index(t + 2), k0 = a.index(t - 3);
    if (before > 0.3 && now >= before * 1.5 && a.mean(a.lvl, i, j) > a.mean(a.lvl, k0, i) * 1.2) { out.push({ t, dur: 2, s: 0.55 }); t += 3; }
  }
  return out;
});

/** The voice settles into a lower register than usual. */
def('lowVoice', (a) => {
  const st = a.stats, out: Ev[] = [];
  if (!st.pitched) return out;
  return a.notes().filter((n) => n.midi <= st.p25 - 2 && n.dur >= 0.3 && n.loud > 0.1).map((n) => fromNote(a, n, 0.5));
});

/** A thin, boxed-in sound, like a phone or a radio: no bass, no sparkle. */
def('bandLimited', (a) => {
  const typical = a.mean(a.f.lo, 0, a.n) / Math.max(1e-9, a.mean(a.f.mid, 0, a.n));
  return stretches(a, (i) => a.lvl[i] > 0.1 && a.f.lo[i] < a.f.mid[i] * Math.min(0.12, typical * 0.5) && a.f.hi[i] < a.f.mid[i] * 0.3, 1.2, 0.2).map(([x, y]) => over(a, x, y, 0.5));
});

/** A word hit harder and higher than those round it. */
def('stress', (a) => {
  const out: Ev[] = [];
  for (const n of a.notes()) {
    if (n.dur < 0.12) continue;
    const near = a.notes().filter((m) => Math.abs(m.t - n.t) < 2 && m !== n);
    if (near.length < 3) continue;
    const mid = median(near.map((m) => m.midi)), lvl = near.reduce((s, m) => s + m.loud, 0) / near.length;
    if (n.midi >= mid + 2 && n.loud >= lvl * 1.35) out.push(fromNote(a, n, 0.55, 1.2));
  }
  return out;
});

/** A new voice: the pitch level jumps for a whole phrase. */
def('speakerChange', (a) => {
  const ph = a.phrases(0.3, 0.4), out: Ev[] = [];
  const med = (s: Seg) => median(a.notes().filter((n) => n.a >= s.a && n.b <= s.b).map((n) => n.midi));
  for (let k = 1; k < ph.length; k++) {
    if (ph[k].t - (ph[k - 1].t + ph[k - 1].dur) > 3) continue;
    const x = med(ph[k - 1]), y = med(ph[k]);
    if (x && y && Math.abs(y - x) >= 4) out.push({ ...a.ev(ph[k].a, ph[k].b, 0.55), dur: clamp(ph[k].dur, 1, 2.5) });
  }
  return out;
});

// ---------------------------------------------------------------- Harmony and texture

/** Sustained sound that is not one clear note: a chord, or several voices. */
def('poly', (a, p) => {
  const lo = g(p, 'minClar', 0.25), hi = g(p, 'maxClar', 0.8);
  return stretches(a, (i) => a.lvl[i] > g(p, 'minLvl', 0.15) && a.f.clar[i] >= lo && a.f.clar[i] <= hi && a.f.flat[i] < 0.25, g(p, 'minDur', 1.5), 0.15).map(([x, y]) => over(a, x, y, clamp(a.mean(a.lvl, x, y))));
});

/** A single clear line that stays on one note. */
def('unison', (a, p) => stretches(a, (i) => a.lvl[i] > g(p, 'minLvl', 0.4) && a.f.clar[i] >= 0.88, g(p, 'minDur', 1.2), 0.15).map(([x, y]) => over(a, x, y, clamp(a.mean(a.lvl, x, y)))));

/** A clear line that breaks up into several. */
def('splitParts', (a) => {
  const out: Ev[] = [];
  const clar = a.f.clar;
  for (let i = Math.round(a.fps); i < a.n - Math.round(a.fps); i++) {
    const before = a.mean(clar, i - Math.round(a.fps), i), after = a.mean(clar, i, i + Math.round(a.fps));
    if (before > 0.85 && after < 0.6 && a.mean(a.lvl, i, i + 20) > 0.2 && a.mean(a.lvl, i - 20, i) > 0.2) { out.push(over(a, i, i + 30, 0.55)); i += 60; }
  }
  return out;
});

/** Several voices that become one. */
def('converge', (a) => {
  const out: Ev[] = [];
  const clar = a.f.clar, w = Math.round(a.fps);
  for (let i = w; i < a.n - w; i++) {
    if (a.mean(clar, i - w, i) < 0.6 && a.mean(clar, i, i + w) > 0.85 && a.mean(a.lvl, i - w, i + w) > 0.12) { out.push(over(a, i, i + 30, 0.55)); i += 60; }
  }
  return out;
});

// ---------------------------------------------------------------- Loudness and brightness over time

/** Level growing over a stretch. */
def('swell', (a, p) => {
  const out: Ev[] = [];
  const min = g(p, 'minDur', 1.2), ratio = g(p, 'minRatio', 1.8);
  const lvl = a.lvl;
  const sm = (i: number) => a.mean(lvl, i - 1, i + 2);
  let i = 0;
  while (i < a.n - 2) {
    if (lvl[i] < 0.03) { i++; continue; }
    let j = i, top = i;
    while (j + 1 < a.n && sm(j + 1) >= sm(j) * 0.96 && j - i < 20 * a.fps) { j++; if (sm(j) > sm(top)) top = j; }
    const secs = (top - i) / a.fps;
    if (secs >= min && sm(top) >= Math.max(0.05, sm(i)) * ratio && sm(top) >= g(p, 'minTop', 0.35)) {
      if (!p.pitched || a.mean(a.f.clar, i, top) > 0.6) out.push({ ...a.ev(i, top, clamp(sm(top)), undefined), dur: clamp(secs, 1, 4) });
      i = top + 1;
    } else i = Math.max(i + 1, Math.floor((i + top) / 2) + 1);
  }
  return out;
});

/** Level falling away steadily. */
def('decay', (a, p) => {
  const out: Ev[] = [];
  for (const s of a.phrases(0.2, 0.5, 0.05)) {
    const peakAt = (() => { let m = s.a; for (let i = s.a; i < s.b; i++) if (a.lvl[i] > a.lvl[m]) m = i; return m; })();
    const secs = (s.b - peakAt) / a.fps;
    if (secs >= g(p, 'minDur', 1.5) && a.lvl[peakAt] >= g(p, 'minLvl', 0.4) && a.mean(a.lvl, s.b - 4, s.b) < a.lvl[peakAt] * 0.2) out.push({ t: a.time(peakAt), dur: clamp(secs, 1.2, 3.5), s: clamp(a.lvl[peakAt]) });
  }
  return out;
});

def('fadeIn', (a, p) => {
  const out: Ev[] = [];
  const min = g(p, 'minDur', 2);
  for (const s of a.phrases(0.5, 1, 0.02)) {
    const rise = Math.round(min * a.fps);
    if (s.b - s.a < rise) continue;
    if (a.mean(a.lvl, s.a, s.a + 5) < 0.12 && a.mean(a.lvl, s.a + rise - 5, s.a + rise) > a.mean(a.lvl, s.a, s.a + 5) * 3) out.push({ t: s.t, dur: clamp(min + 1, 2, 4), s: clamp(s.peak) });
  }
  return out;
});

def('fadeOut', (a, p) => {
  const out: Ev[] = [];
  const min = g(p, 'minDur', 3);
  for (const s of a.phrases(0.5, 1, 0.02)) {
    const fall = Math.round(min * a.fps);
    if (s.b - s.a < fall) continue;
    const start = s.b - fall;
    if (a.mean(a.lvl, start, start + 5) > 0.2 && a.mean(a.lvl, s.b - 5, s.b) < a.mean(a.lvl, start, start + 5) * 0.4) out.push({ t: a.time(start), dur: clamp(min, 2, 5), s: clamp(a.mean(a.lvl, start, start + 5)) });
  }
  return out;
});

/** The brightness of a sustained sound moving one way. */
def('brightness', (a, p) => {
  const out: Ev[] = [];
  const dir = g(p, 'dir', 1), w = Math.round(g(p, 'window', 1.5) * a.fps);
  for (let i = w; i < a.n - w; i += Math.round(a.fps / 2)) {
    const before = a.mean(a.f.cent, i - w, i), after = a.mean(a.f.cent, i, i + w);
    if (before <= 0 || a.mean(a.lvl, i - w, i + w) < 0.15) continue;
    const ratio = after / before;
    const levelStable = a.mean(a.lvl, i, i + w) / Math.max(0.01, a.mean(a.lvl, i - w, i));
    if ((dir > 0 ? ratio >= g(p, 'ratio', 1.4) : ratio <= 1 / g(p, 'ratio', 1.4)) && levelStable > 0.6 && levelStable < 1.6 && a.mean(a.f.clar, i - w, i + w) > g(p, 'minClar', 0)) {
      out.push({ t: a.time(i - w / 2), dur: clamp(g(p, 'window', 1.5) * 2, 1.5, 4), s: 0.5 });
      i += w * 2;
    }
  }
  return out;
});

/** A sound whose colour steps up or down while it keeps on: a filter opens, distortion comes in, a chord changes. */
def('timbreStep', (a, p) => {
  const out: Ev[] = [];
  const w = Math.round(0.4 * a.fps), after = Math.round(1.0 * a.fps);
  const dir = g(p, 'dir', 1);
  for (let i = w; i < a.n - after; i++) {
    const before = a.mean(a.f.cent, i - w, i), now = a.mean(a.f.cent, i + 2, i + after);
    if (before <= 0 || a.mean(a.lvl, i - w, i) < 0.15 || a.mean(a.lvl, i, i + after) < 0.15) continue;
    const ratio = now / before;
    const level = a.mean(a.lvl, i + 2, i + after) / Math.max(0.01, a.mean(a.lvl, i - w, i));
    const ok = dir > 0 ? ratio >= g(p, 'ratio', 1.5) : dir < 0 ? ratio <= 1 / g(p, 'ratio', 1.5) : ratio >= g(p, 'ratio', 1.4) || ratio <= 1 / g(p, 'ratio', 1.4);
    if (ok && level > 0.7 && level < 1.5) { out.push(over(a, i, i + 25, 0.55)); i += after; }
  }
  return out;
});

/** The sound opens or closes like a filter sweeping up or down. */
def('filterSweep', (a, p) => {
  const out: Ev[] = [];
  const dir = g(p, 'dir', 1), w = Math.round(g(p, 'window', 0.6) * a.fps);
  for (let i = w; i < a.n - w; i++) {
    const before = a.mean(a.f.cent, i - w, i), after = a.mean(a.f.cent, i, i + w);
    if (before <= 0 || a.mean(a.lvl, i - w, i + w) < 0.15) continue;
    const ratio = after / before;
    const f0 = a.f.pitch[i] > 0 ? Math.abs(a.f.pitch[i] - a.f.pitch[Math.max(0, i - w)]) : 9;
    if ((dir > 0 ? ratio >= 1.35 : ratio <= 1 / 1.35) && f0 < 2.5) { out.push({ ...over(a, i - w, i + w, 0.5), dur: 1.2 }); i += 2 * w; }
  }
  return out;
});

// ---------------------------------------------------------------- Pitch glides

/** Continuous pitch movement within one sound. */
def('glide', (a, p) => {
  const out: Ev[] = [];
  const dir = g(p, 'dir', 1), lo = g(p, 'min', 3), hi = g(p, 'max', 24), maxDur = g(p, 'maxDur', 1.2), minDur = g(p, 'minDur', 0.12);
  for (const n of a.notes()) {
    if (n.dur > maxDur || n.dur < minDur || n.steady < 0.7) continue;
    const d = n.end - n.start;
    if ((dir ? d * dir > lo : Math.abs(d) > lo) && Math.abs(d) < hi && Math.abs(d) / n.dur > g(p, 'rate', 2)) out.push(fromNote(a, n, clamp(0.4 + Math.abs(d) * 0.04), 2));
  }
  return out;
});

/** A pitch pushed up or down a little, held on the way. */
def('bend', (a, p) => {
  const out: Ev[] = [];
  const dir = g(p, 'dir', 1), lo = g(p, 'min', 0.8), hi = g(p, 'max', 3.6);
  for (const n of a.notes()) {
    if (n.dur < 0.25 || n.steady < 0.6) continue;
    const d = n.end - n.start;
    if ((dir ? d * dir >= lo : Math.abs(d) >= lo) && Math.abs(d) <= hi && n.vib < 0.5) out.push(fromNote(a, n, clamp(0.4 + Math.abs(d) * 0.12), 2));
  }
  return out;
});

/** A big fast drop. */
def('dive', (a, p) => {
  const out: Ev[] = [];
  for (const n of a.notes()) {
    const d = n.end - n.start;
    if (d <= -g(p, 'min', 5) && n.dur <= g(p, 'maxDur', 2) && n.steady > 0.7 && n.dur >= g(p, 'minDur', 0.2)) out.push(fromNote(a, n, clamp(0.45 + -d * 0.03), 2));
  }
  return out;
});

/** A very fast, very big drop in pitch: a laser. */
def('zap', (a) => {
  const { pitch, clar } = a.f, out: Ev[] = [];
  for (let i = 0; i + 8 < a.n; i++) {
    if (!(pitch[i] > 0 && clar[i] > 0.4 && a.lvl[i] > 0.15)) continue;
    let k = i;
    while (k + 1 < a.n && pitch[k + 1] > 0 && pitch[k + 1] <= pitch[k] + 0.3 && k - i < 14) k++;
    if (k - i >= 3 && pitch[i] - pitch[k] >= 10 && (k - i) / a.fps <= 0.45) { out.push(over(a, i, k, 0.6)); i = k; }
  }
  return out;
});

/** Two notes a step apart, back and forth. */
def('trill', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 4 < notes.length; k++) {
    const s = notes.slice(k, k + 5);
    if (s[4].t + s[4].dur - s[0].t > 1.2 || s.some((x) => x.dur > 0.3)) continue;
    const a0 = s[0].midi, b0 = s[1].midi;
    if (Math.abs(a0 - b0) < 0.7 || Math.abs(a0 - b0) > g(p, 'span', 3.5)) continue;
    if (s.every((x, i) => Math.abs(x.midi - (i % 2 ? b0 : a0)) < 0.7)) { out.push({ ...a.ev(s[0].a, s[4].b, 0.6, a.height(a0)), dur: 1 }); k += 4; }
  }
  return out;
});

/** A fast, loud wobble on a held pitch: tremolo picking, tremolo strings. */
def('tremolo', (a, p) => stretches(a, (i) => a.f.amRate[i] >= g(p, 'minRate', 6) && a.f.amRate[i] <= g(p, 'maxRate', 20) && a.f.amDepth[i] >= g(p, 'minDepth', 0.25) && a.lvl[i] > 0.1 && (p.chords ? a.f.clar[i] < 0.7 : true), g(p, 'minDur', 0.4), 0.1).map(([x, y]) => over(a, x, y, clamp(a.mean(a.lvl, x, y)))));

/** A slow wobble: synth wobble, wah, rotary. */
def('wobble', (a, p) => stretches(a, (i) => a.f.amRate[i] >= g(p, 'minRate', 1.5) && a.f.amRate[i] <= g(p, 'maxRate', 8) && a.f.amDepth[i] >= g(p, 'minDepth', 0.35) && a.lvl[i] > 0.12, g(p, 'minDur', 0.8), 0.15).map(([x, y]) => over(a, x, y, clamp(a.mean(a.lvl, x, y)))));

/** Fast, deep gating: a sound chopped on and off. */
def('stutter', (a, p) => stretches(a, (i) => a.f.amRate[i] >= g(p, 'minRate', 5) && a.f.amDepth[i] >= 0.7 && a.lvl[i] > 0.1, g(p, 'minDur', 0.4), 0.1).map(([x, y]) => over(a, x, y, 0.55)));

/** The wobble speeds up or slows down on one held sound, as with a rotary speaker. */
def('rateChange', (a, p) => {
  const out: Ev[] = [];
  const w = Math.round(1.5 * a.fps), dir = g(p, 'dir', 1);
  for (let i = w; i < a.n - w; i += Math.round(a.fps / 2)) {
    const x = a.mean(a.f.amRate, i - w, i), y = a.mean(a.f.amRate, i, i + w);
    if (x < 1 || y < 1 || a.mean(a.lvl, i - w, i + w) < 0.15) continue;
    if (dir > 0 ? y >= x * 1.5 : y <= x / 1.5) { out.push(over(a, i - w, i + w, 0.5)); i += w * 2; }
  }
  return out;
});

/** Slow pitch-free sweep of brightness inside a sustained note. */
def('slowSweep', (a) => {
  const out: Ev[] = [];
  const w = Math.round(3 * a.fps);
  for (let i = 0; i + w < a.n; i += w) {
    if (a.mean(a.lvl, i, i + w) < 0.15) continue;
    let lo = Infinity, hi = 0;
    for (let k = i; k < i + w; k++) { lo = Math.min(lo, a.f.cent[k] || Infinity); hi = Math.max(hi, a.f.cent[k]); }
    if (hi > 0 && lo < Infinity && hi / lo > 1.3 && a.mean(a.f.amDepth, i, i + w) < 0.5) out.push(over(a, i, i + w, 0.4));
  }
  return out;
});

/** Level that stays put for a good while: a held chord, a pedal tone. */
def('sustain', (a, p) => {
  const out: Ev[] = [];
  const w = Math.round(a.fps / 2);
  for (const [x, y] of stretches(a, (i) => a.lvl[i] > g(p, 'minLvl', 0.2), g(p, 'minDur', 1.5), 0.15)) {
    let lo = Infinity, hi = 0;
    for (let i = x + w; i + w < y; i += w) { const m = a.mean(a.lvl, i, i + w); lo = Math.min(lo, m); hi = Math.max(hi, m); }
    if (lo === Infinity || hi <= lo * 2.2) out.push({ ...over(a, x, y, clamp(a.mean(a.lvl, x, y))), dur: clamp((y - x) / a.fps, 1.2, 3) });
  }
  return out;
});

/** Low notes that join where there were none: the bass of an orchestra coming in. */
def('lowEnter', (a) => {
  const out: Ev[] = [];
  const w = Math.round(a.fps);
  const share = (i: number) => { const t = a.f.lo[i] + a.f.mid[i] + a.f.hi[i]; return t > 0 ? a.f.lo[i] / t : 0; };
  for (let i = w * 3; i + w < a.n; i++) {
    if (a.lvl[i] < 0.12) continue;
    const before = a.mean(Float32Array.from({ length: w * 3 }, (_, k) => share(i - w * 3 + k)), 0, w * 3);
    const now = a.mean(Float32Array.from({ length: w }, (_, k) => share(i + k)), 0, w);
    if (before < 0.35 && now > 0.6) { out.push(over(a, i, i + 30, 0.55)); i += w * 5; }
  }
  return out;
});

/** Notes joined without a new pick: hammer-ons going up, pull-offs coming down. */
def('legato', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const dir = g(p, 'dir', 1);
  const top = Math.max(1e-9, ...Array.from(a.f.flux));
  for (let k = 1; k < notes.length; k++) {
    const x = notes[k - 1], y = notes[k];
    const step = y.midi - x.midi;
    if (y.t - (x.t + x.dur) > 0.07 || step * dir < 0.8 || step * dir > 4) continue;
    if (a.f.flux[y.a] / top > 0.35) continue;
    out.push(fromNote(a, y, 0.4, 0.5));
  }
  return out;
});
