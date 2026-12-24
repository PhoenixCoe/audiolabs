import { stretches, type Analysis, type Ev, type Onset, type Note } from './analysis';
import { clamp, def, fromNote, g, median, over, type Params } from './events';

const BANDS = ['flux', 'fluxLo', 'fluxMid', 'fluxHi'] as const;

/** The part's new sounds, narrowed by what a trigger asks of them. */
function picked(a: Analysis, p: Params): Onset[] {
  const list = a.onsets(BANDS[g(p, 'band', 0)]);
  const f = a.f;
  return list.filter((o) => {
    if (o.s < g(p, 'minS', 0) || o.s > g(p, 'maxS', 9)) return false;
    if (o.level < g(p, 'minLvl', 0) || o.level > g(p, 'maxLvl', 9)) return false;
    if (p.maxCent || p.minCent) { const c = a.mean(f.cent, o.i, o.i + 3); if (p.maxCent && c > p.maxCent) return false; if (p.minCent && c < p.minCent) return false; }
    if (p.minFlat && a.mean(f.flat, o.i, o.i + 3) < p.minFlat) return false;
    if (p.maxFlat && a.mean(f.flat, o.i, o.i + 3) > p.maxFlat) return false;
    if (p.pitched && a.mean(f.clar, o.i, o.i + 4) < 0.55) return false;
    if (p.unpitched && a.mean(f.clar, o.i, o.i + 4) > 0.45) return false;
    if (p.minDecay || p.maxDecay) { const d = a.decay(o, 4); if (p.minDecay && d < p.minDecay) return false; if (p.maxDecay && d > p.maxDecay) return false; }
    if (p.hiShare) { const share = a.mean(f.fluxHi, o.i, o.i + 2) / Math.max(1e-9, a.mean(f.flux, o.i, o.i + 2)); if (share < p.hiShare) return false; }
    if (p.minMidi || p.maxMidi) { const m = median(Array.from({ length: 5 }, (_, k) => f.pitch[Math.min(a.n - 1, o.i + 1 + k)]).filter((v) => v > 0)); if (!m || (p.minMidi && m < p.minMidi) || (p.maxMidi && m > p.maxMidi)) return false; }
    return true;
  });
}

const hit = (a: Analysis, o: Onset, dur = 0.6): Ev => ({ t: Math.max(0, o.t - 0.02), dur, s: clamp(0.3 + o.s * 0.4 + o.level * 0.3), hi: undefined });

def('hit', (a, p) => picked(a, p).map((o) => hit(a, o, g(p, 'dur', 0.6))));

/** Each new note of a pitched part. */
def('plucked', (a, p) => a.notes().filter((n) => n.loud >= g(p, 'minLvl', 0.12)).map((n) => ({ ...fromNote(a, n, 0.3 + n.loud * 0.5, 0.6), t: n.t })));

def('isolated', (a, p) => {
  const all = a.onsets(BANDS[g(p, 'band', 0)]);
  const ok = new Set(picked(a, p));
  const out: Ev[] = [];
  all.forEach((o, k) => {
    if (!ok.has(o)) return;
    const before = k ? o.t - all[k - 1].t : 99;
    const after = k + 1 < all.length ? all[k + 1].t - o.t : 99;
    if (before >= g(p, 'gap', 1) && after >= g(p, 'after', 0)) out.push(hit(a, o, g(p, 'dur', 0.7)));
  });
  return out;
});

def('doubles', (a, p) => {
  const on = picked(a, p), out: Ev[] = [];
  for (let k = 0; k + 1 < on.length; k++) {
    const d = on[k + 1].t - on[k].t;
    if (d >= g(p, 'min', 0.03) && d <= g(p, 'max', 0.18) && (!p.louder || on[k + 1].s > on[k].s)) { out.push(hit(a, on[k], 0.5)); k++; }
  }
  return out;
});

/** Runs of hits with an even gap between them. */
function runs(on: Onset[], tol: number, maxGap: number): Onset[][] {
  const out: Onset[][] = [];
  let cur: Onset[] = [];
  for (const o of on) {
    if (!cur.length) { cur = [o]; continue; }
    const spacing = o.t - cur[cur.length - 1].t;
    if (cur.length === 1) { if (spacing <= maxGap) cur.push(o); else cur = [o]; continue; }
    const ref = median(cur.slice(1).map((x, i) => x.t - cur[i].t));
    if (Math.abs(spacing - ref) <= ref * tol) cur.push(o);
    else { out.push(cur); cur = [o]; }
  }
  if (cur.length) out.push(cur);
  return out.filter((r) => r.length >= 2);
}

def('pattern', (a, p) => {
  const out: Ev[] = [];
  for (const r of runs(picked(a, p), g(p, 'tol', 0.28), g(p, 'maxGap', 1.6))) {
    if (r.length < g(p, 'minN', 4)) continue;
    const secs = r[r.length - 1].t - r[0].t;
    const rate = (r.length - 1) / Math.max(0.01, secs);
    if (rate < g(p, 'minRate', 0.8) || rate > g(p, 'maxRate', 12)) continue;
    const s = r.reduce((x, o) => x + o.s, 0) / r.length;
    if (p.perHit) for (const o of r) out.push(hit(a, o, g(p, 'dur', 0.5)));
    else out.push({ t: r[0].t - 0.02, dur: clamp(secs, g(p, 'minMove', 1), g(p, 'maxMove', 3)), s: clamp(0.35 + s * 0.4) });
  }
  return out;
});

/** Hits close together, a flurry. */
function flurries(a: Analysis, p: Params): { on: Onset[]; secs: number; rate: number }[] {
  const on = picked(a, p), out: { on: Onset[]; secs: number; rate: number }[] = [];
  const maxGap = 1 / g(p, 'minRate', 8) * 1.5;
  let cur: Onset[] = [];
  const close = () => {
    if (cur.length >= 4) {
      const secs = cur[cur.length - 1].t - cur[0].t;
      if (secs >= g(p, 'minDur', 0.8)) out.push({ on: cur, secs, rate: (cur.length - 1) / secs });
    }
    cur = [];
  };
  for (const o of on) { if (cur.length && o.t - cur[cur.length - 1].t > maxGap) close(); cur.push(o); }
  close();
  return out;
}

def('fast', (a, p) => flurries(a, p).filter((f) => f.rate >= g(p, 'minRate', 8)).map((f) => ({ t: f.on[0].t, dur: clamp(f.secs, 1, 3), s: clamp(0.4 + f.on.reduce((x, o) => x + o.s, 0) / f.on.length * 0.5) })));

def('rollBuild', (a, p) => flurries(a, p).filter((f) => f.on[f.on.length - 1].level >= f.on[0].level * g(p, 'ratio', 1.6) && f.secs >= g(p, 'minDur', 1)).map((f) => ({ t: f.on[0].t, dur: clamp(f.secs, 1, 3.5), s: clamp(0.4 + f.on[f.on.length - 1].level * 0.5) })));

def('rollThenHit', (a, p) => {
  const all = a.onsets('flux'), out: Ev[] = [];
  for (const f of flurries(a, p)) {
    const last = f.on[f.on.length - 1];
    const next = all.find((o) => o.t > last.t + 0.03);
    if (next && next.t - last.t < 0.7 && next.s >= 0.7 && next.level >= last.level * 1.2) out.push({ t: f.on[0].t, dur: clamp(next.t - f.on[0].t + 0.3, 1, 3), s: clamp(0.5 + next.level * 0.4) });
  }
  return out;
});

/** A steady beat that stops dead. */
def('patternStop', (a, p) => {
  const out: Ev[] = [];
  const rs = runs(picked(a, p), 0.3, 1.2).filter((r) => r.length >= g(p, 'minN', 6));
  const all = a.onsets('flux');
  for (const r of rs) {
    const last = r[r.length - 1];
    const next = all.find((o) => o.t > last.t + 0.05);
    if (!next || next.t - last.t >= g(p, 'gap', 0.9)) out.push({ t: last.t - 0.3, dur: 0.9, s: 0.6 });
  }
  return out;
});

/** The first of a beat coming in after a gap. */
def('patternStart', (a, p) => {
  const on = picked(a, p), out: Ev[] = [];
  runs(on, 0.3, 1.2).filter((r) => r.length >= 3).forEach((r) => {
    const before = on[on.indexOf(r[0]) - 1];
    if (!before || r[0].t - before.t >= g(p, 'gap', 1)) out.push({ t: r[0].t - 0.02, dur: 1.4, s: clamp(0.4 + r[0].s * 0.4) });
  });
  return out;
});

def('bigHit', (a, p) => picked(a, { minS: 0.8, minLvl: 0.8, ...p }).map((o) => ({ ...hit(a, o, g(p, 'dur', 1.2)), s: clamp(0.6 + o.level * 0.4) })));

def('softHit', (a, p) => picked(a, { maxLvl: 0.4, ...p }).map((o) => hit(a, o, 0.5)));

/** Weak hits that sit between stronger ones. */
def('ghost', (a, p) => {
  const all = a.onsets(BANDS[g(p, 'band', 0)]);
  return all.filter((o) => o.s <= g(p, 'maxS', 0.32) && all.some((q) => q !== o && Math.abs(q.t - o.t) < 0.45 && q.s >= 0.6)).map((o) => hit(a, o, 0.4));
});

def('stab', (a, p) => picked(a, { minS: 0.4, maxDecay: g(p, 'maxDur', 0.25), ...p }).filter((o) => o.i + 8 < a.n).map((o) => hit(a, o, 0.6)));

def('chug', (a, p) => {
  const short = picked(a, { maxDecay: 0.2, minLvl: 0.15, ...p });
  const out: Ev[] = [];
  for (const r of runs(short, 0.35, 0.4)) {
    if (r.length < g(p, 'minN', 5)) continue;
    const secs = r[r.length - 1].t - r[0].t;
    out.push({ t: r[0].t, dur: clamp(secs, 1, 3), s: clamp(0.4 + r.reduce((x, o) => x + o.s, 0) / r.length * 0.4) });
  }
  return out;
});

def('noiseBurst', (a, p) => stretches(a, (i) => a.f.flat[i] >= g(p, 'minFlat', 0.4) && a.lvl[i] > g(p, 'minLvl', 0.05), g(p, 'minDur', 0.1), 0.05)
  .filter(([x, y]) => (y - x) / a.fps <= g(p, 'maxDur', 0.5) && (!p.minCent || a.mean(a.f.cent, x, y) >= p.minCent)).map(([x, y]) => over(a, x, y, 0.45)));

def('click', (a, p) => picked(a, { maxDecay: g(p, 'maxDecay', 0.07), minLvl: 0.05, ...p }).map((o) => hit(a, o, 0.4)));

def('clap', (a, p) => picked(a, { minFlat: 0.2, maxDecay: 0.16, minLvl: 0.15, minCent: 800, ...p }).map((o) => hit(a, o, 0.5)));

def('rattle', (a, p) => stretches(a, (i) => a.f.amDepth[i] >= 0.5 && a.f.flat[i] >= 0.25 && a.lvl[i] > 0.1, g(p, 'minDur', 0.3), 0.1).map(([x, y]) => over(a, x, y, 0.5)));

/** A strike whose sound goes on ringing. */
def('ring', (a, p) => {
  const out: Ev[] = [];
  const need = Math.round(g(p, 'minDur', 1.5) * a.fps);
  for (const o of picked(a, { minS: 0.35, minLvl: 0.3, ...p })) {
    if (o.i + need >= a.n) continue;
    const peak = o.level;
    let ok = true;
    for (let i = o.i + 4; i < o.i + need; i++) if (a.mean(a.lvl, i - 1, i + 2) < peak * g(p, 'keep', 0.3)) { ok = false; break; }
    if (ok && (!p.minPitch || a.mean(a.f.pitch, o.i + 2, o.i + 8) >= p.minPitch)) out.push({ t: o.t, dur: clamp(g(p, 'minDur', 1.5), 1, 3), s: clamp(0.4 + peak * 0.5) });
  }
  return out;
});

def('lowHit', (a, p) => picked(a, { minS: 0.5, minLvl: 0.6, maxCent: 700, ...p }).map((o) => ({ ...hit(a, o, 1), s: clamp(0.5 + o.level * 0.5) })));

def('crash', (a, p) => {
  const out: Ev[] = [];
  for (const o of picked(a, { hiShare: 0.35, minLvl: 0.4, minS: 0.5, ...p })) {
    const d = a.decay(o, 4);
    if (d >= g(p, 'minDecay', 0.7) && d <= g(p, 'maxDecay', 4)) out.push({ ...hit(a, o, 1.4), s: clamp(0.5 + o.level * 0.5) });
  }
  return out;
});

/** Sound that is cut off at once. */
def('choke', (a, p) => {
  const out: Ev[] = [];
  const need = Math.round(g(p, 'minDur', 0.3) * a.fps);
  for (let i = need + 2; i < a.n - 2; i++) {
    if (a.lvl[i] < a.lvl[i - 2] * 0.15 && a.lvl[i - 2] >= 0.25 && a.lvl[i - 1] > a.lvl[i] * 1.2) {
      let held = 0;
      for (let k = i - 2; k > i - 2 - 40 && k > 0 && a.lvl[k] >= 0.2; k--) held++;
      if (held >= need) out.push({ t: a.time(i) - 0.4, dur: 0.7, s: clamp(0.4 + a.lvl[i - 2] * 0.4) });
    }
  }
  return out;
});

/** A rise that runs into a wall: something swells up then is cut off. */
def('reverse', (a, p) => {
  const out: Ev[] = [];
  for (let i = 2; i < a.n - 2; i++) {
    if (!(a.lvl[i + 1] < a.lvl[i - 1] * 0.15 && a.lvl[i - 1] >= 0.3)) continue;
    let k = i - 1;
    while (k > 0 && a.lvl[k - 1] <= a.lvl[k] * 1.04 && i - k < 6 * a.fps) k--;
    const secs = (i - k) / a.fps;
    if (secs >= g(p, 'minDur', 0.5) && a.lvl[i - 1] >= a.lvl[k] * g(p, 'ratio', 3)) { out.push({ t: a.time(k), dur: clamp(secs, 0.8, 3), s: clamp(0.4 + a.lvl[i - 1] * 0.4) }); i += 10; }
  }
  return out;
});

def('hatOpen', (a, p) => picked(a, { minDecay: g(p, 'minDecay', 0.14), maxDecay: 1.2, minFlat: 0.2, minLvl: 0.15, ...p }).map((o) => hit(a, o, 0.8)));

/** A quick group of hits that travels from bright to dark or the other way. */
def('fill', (a, p) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  const dir = g(p, 'dir', 0), n = g(p, 'minN', 3);
  let k = 0;
  while (k < on.length) {
    let e = k;
    while (e + 1 < on.length && on[e + 1].t - on[e].t <= 0.4 && on[e + 1].t - on[k].t <= 2) e++;
    if (e - k + 1 >= n) {
      const cs = on.slice(k, e + 1).map((o) => a.mean(a.f.cent, o.i, o.i + 3)).filter((c) => c > 0);
      if (cs.length >= n) {
        const first = median(cs.slice(0, Math.ceil(cs.length / 2))), last = median(cs.slice(-Math.ceil(cs.length / 2)));
        const spread = Math.max(...cs) / Math.min(...cs);
        const ok = dir > 0 ? last / first >= 1.2 : dir < 0 ? last / first <= 0.83 : spread >= 1.8;
        if (ok) out.push({ t: on[k].t, dur: clamp(on[e].t - on[k].t + 0.4, 0.8, 2.5), s: clamp(0.45 + on.slice(k, e + 1).reduce((x, o) => x + o.level, 0) / (e - k + 1) * 0.4) });
      }
    }
    k = e + 1;
  }
  return out;
});

/** The last flurry of a phrase, right before something else happens. */
def('fillEnd', (a) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  const f = flurries(a, { minRate: 4, minDur: 0.4 });
  for (const r of f) {
    const last = r.on[r.on.length - 1];
    const next = on.find((o) => o.t > last.t + 0.05);
    if ((!next || next.t - last.t >= 0.5 || next.s > 0.8) && r.on.length >= 5) out.push({ t: r.on[0].t, dur: clamp(r.secs + 0.3, 0.8, 2.5), s: 0.55 });
  }
  return out;
});

/** Pairs of hits, long then short, over and over. */
def('swing', (a, p) => {
  const on = picked(a, p), out: Ev[] = [];
  for (let k = 0; k + 6 < on.length; k++) {
    const gaps = Array.from({ length: 6 }, (_, i) => on[k + i + 1].t - on[k + i].t);
    if (gaps.some((x) => x > 0.9)) continue;
    const ratios = [0, 2, 4].map((i) => gaps[i] / gaps[i + 1]);
    if (ratios.every((r) => r >= 1.45 && r <= 2.9)) { out.push({ t: on[k].t, dur: clamp(on[k + 6].t - on[k].t, 1, 3), s: 0.5 }); k += 6; }
  }
  return out;
});

def('triplet', (a, p) => {
  const on = picked(a, p), out: Ev[] = [];
  for (let k = 0; k + 2 < on.length; k++) {
    const d1 = on[k + 1].t - on[k].t, d2 = on[k + 2].t - on[k + 1].t;
    const before = k ? on[k].t - on[k - 1].t : 9, after = k + 3 < on.length ? on[k + 3].t - on[k + 2].t : 9;
    if (d1 > 0.07 && d1 < 0.22 && Math.abs(d1 - d2) < d1 * 0.2 && before > d1 * 1.8 && after > d1 * 1.8) { out.push({ t: on[k].t, dur: 0.7, s: 0.5 }); k += 2; }
  }
  return out;
});

/** Hits that land between the beats. */
def('syncopated', (a, p, song) => {
  const out: Ev[] = [];
  if (!song.tempo) return out;
  const on = picked(a, p);
  for (let t = 0; t + 4 < a.duration; t += 4) {
    const here = on.filter((o) => o.t >= t && o.t < t + 4);
    if (here.length < 5) continue;
    const off = here.filter((o) => { const b = song.beatAt(o.t); return b > 0.3 && b < 0.7; }).length;
    if (off / here.length >= 0.4) out.push({ t, dur: 2.5, s: 0.5 });
  }
  return out;
});

// ---------------------------------------------------------------- Several notes in order

function sequences(a: Analysis, ok: (x: Note, y: Note) => boolean, n: number, maxGap = 0.4): Note[][] {
  const notes = a.notes(), out: Note[][] = [];
  let k = 0;
  while (k < notes.length) {
    let e = k;
    while (e + 1 < notes.length && notes[e + 1].t - (notes[e].t + notes[e].dur) < maxGap && ok(notes[e], notes[e + 1])) e++;
    if (e - k + 1 >= n) out.push(notes.slice(k, e + 1));
    k = e + 1;
  }
  return out;
}
const spanEv = (a: Analysis, s: Note[], v = 0.55): Ev => ({ ...a.ev(s[0].a, s[s.length - 1].b, v, a.height(s[0].midi)), dur: clamp(s[s.length - 1].t + s[s.length - 1].dur - s[0].t, 0.8, 3) });

def('walk', (a, p) => sequences(a, (x, y) => Math.abs(y.midi - x.midi) <= 5 && y.dur > 0.08 && Math.abs(y.dur - x.dur) < Math.max(x.dur, y.dur) * 0.6, g(p, 'n', 5)).map((s) => spanEv(a, s)));

def('arpeggio', (a, p) => sequences(a, (x, y) => Math.abs(y.midi - x.midi) >= 2.5 && Math.abs(y.midi - x.midi) <= 10, g(p, 'n', 4)).map((s) => spanEv(a, s)));

/** The same few notes cycling, evenly. */
def('arp', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 8 <= notes.length; k++) {
    const s = notes.slice(k, k + 8);
    const gaps = s.slice(1).map((x, i) => x.t - s[i].t);
    const mean = gaps.reduce((x, y) => x + y, 0) / gaps.length;
    if (mean > 0.5 || gaps.some((v) => Math.abs(v - mean) > mean * 0.25)) continue;
    for (const period of [2, 3, 4, 5, 6]) {
      if (s.slice(period).every((x, i) => Math.abs(x.midi - s[i].midi) < 0.8) && new Set(s.slice(0, period).map((x) => Math.round(x.midi))).size >= 2) { out.push(spanEv(a, s)); k += 7; break; }
    }
  }
  return out;
});

def('registerSwap', (a, p) => {
  const notes = a.notes(), out: Ev[] = [];
  const mid = median(notes.map((n) => n.midi));
  for (let k = 0; k + 6 <= notes.length; k++) {
    const s = notes.slice(k, k + 6);
    if (s[5].t - s[0].t > g(p, 'span', 5)) continue;
    if (s.slice(1).every((x, i) => (x.midi > mid) !== (s[i].midi > mid) && Math.abs(x.midi - s[i].midi) >= 5)) { out.push(spanEv(a, s)); k += 5; }
  }
  return out;
});

def('oompah', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 6 <= notes.length; k++) {
    const s = notes.slice(k, k + 6);
    if (s.some((x) => x.dur > 0.4)) continue;
    const gaps = s.slice(1).map((x, i) => x.t - s[i].t);
    if (gaps.some((v) => v > 0.8 || v < 0.15)) continue;
    if (s.slice(1).every((x, i) => (i % 2 ? x.midi < s[i].midi - 3 : x.midi > s[i].midi + 3) || (i % 2 ? x.midi > s[i].midi + 3 : x.midi < s[i].midi - 3))) { out.push(spanEv(a, s)); k += 5; }
  }
  return out;
});

def('grace', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 1 < notes.length; k++) {
    const x = notes[k], y = notes[k + 1];
    if (x.dur <= 0.1 && y.t - (x.t + x.dur) < 0.07 && Math.abs(y.midi - x.midi) >= 1 && Math.abs(y.midi - x.midi) <= 3 && y.loud >= x.loud * 1.3) out.push(fromNote(a, y, 0.4, 0.5));
  }
  return out;
});

def('tinkle', (a, p) => {
  const notes = a.notes().filter((n) => n.midi >= g(p, 'minMidi', 84)), out: Ev[] = [];
  for (let k = 0; k + 3 <= notes.length; k++) if (notes[k + 2].t - notes[k].t < 1.8) { out.push(spanEv(a, notes.slice(k, k + 3), 0.45)); k += 2; }
  return out;
});

def('chirp', (a) => {
  const notes = a.notes().filter((n) => n.midi >= 78 && n.dur <= 0.2), out: Ev[] = [];
  for (let k = 0; k + 3 <= notes.length; k++) if (notes[k + 2].t - notes[k].t < 1.4) { out.push(spanEv(a, notes.slice(k, k + 3), 0.5)); k += 2; }
  return out;
});

def('bleep', (a) => a.notes().filter((n) => n.dur <= 0.3 && n.midi >= 66 && a.mean(a.f.clar, n.a, n.b) >= 0.8 && n.loud > 0.2).map((n) => fromNote(a, n, 0.5, 0.6)));

def('harmonic', (a) => {
  const st = a.stats;
  return a.notes().filter((n) => n.midi >= st.p75 && n.loud <= 0.5 && n.dur <= 1.4 && n.dur >= 0.2 && a.mean(a.f.cent, n.a, n.b) < 2.2 * 440 * Math.pow(2, (n.midi - 69) / 12)).map((n) => fromNote(a, n, 0.4, 1));
});

def('stiff', (a) => {
  const notes = a.notes();
  const flat = notes.filter((n) => n.vib < 0.07 && n.dur >= 0.25 && a.mean(a.f.clar, n.a, n.b) > 0.92);
  const out: Ev[] = [];
  for (let k = 0; k + 3 <= flat.length; k++) if (flat[k + 2].t - flat[k].t < 3) { out.push(spanEv(a, flat.slice(k, k + 3), 0.5)); k += 2; }
  return out;
});

def('alarm', (a) => {
  const notes = a.notes(), out: Ev[] = [];
  for (let k = 0; k + 5 <= notes.length; k++) {
    const s = notes.slice(k, k + 5);
    const d = Math.abs(s[1].midi - s[0].midi);
    if (d < 2 || d > 9 || s.some((x) => x.dur > 0.8) || s[4].t - s[0].t > 4) continue;
    if (s.every((x, i) => Math.abs(x.midi - s[i % 2].midi) < 0.8)) { out.push(spanEv(a, s, 0.6)); k += 4; }
  }
  return out;
});

/** Pan going to one side, steadily, or back and forth. */
def('panFlips', (a, p) => {
  if (!a.f.stereo) return [];
  const out: Ev[] = [];
  const w = Math.round(g(p, 'window', 3) * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps)) {
    if (a.mean(a.lvl, i, i + w) < 0.1) continue;
    let flips = 0, side = 0;
    for (let k = i; k < i + w; k++) {
      const s = a.f.pan[k] > 0.25 ? 1 : a.f.pan[k] < -0.25 ? -1 : 0;
      if (s && s !== side) { if (side) flips++; side = s; }
    }
    if (flips >= g(p, 'n', 3)) { out.push(over(a, i, i + w, 0.5)); i += w; }
  }
  return out;
});

def('panDrift', (a, p) => {
  if (!a.f.stereo) return [];
  const out: Ev[] = [];
  const w = Math.round(g(p, 'window', 2) * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps / 2)) {
    if (a.mean(a.lvl, i, i + w) < 0.1) continue;
    const x = a.mean(a.f.pan, i, i + 4), y = a.mean(a.f.pan, i + w - 4, i + w);
    let steady = 0;
    for (let k = i + 1; k < i + w; k++) if ((a.f.pan[k] - a.f.pan[k - 1]) * (y - x) >= -0.01) steady++;
    if (Math.abs(y - x) >= g(p, 'min', 0.5) && steady >= w * 0.8) { out.push(over(a, i, i + w, 0.6)); i += w; }
  }
  return out;
});

// ---------------------------------------------------------------- Strums and picks

def('strum', (a, p) => {
  const dir = g(p, 'dir', -1), out: Ev[] = [];
  for (const o of picked(a, { minS: 0.4, minLvl: 0.2, ...p })) {
    if (o.i < 1 || o.i + 6 >= a.n) continue;
    const x = a.mean(a.f.cent, o.i, o.i + 2), y = a.mean(a.f.cent, o.i + 3, o.i + 6);
    if (x <= 0) continue;
    const slope = y / x - 1;
    if (dir < 0 ? slope >= 0.2 : slope <= -0.12) out.push(hit(a, o, 0.5));
  }
  return out;
});

def('picking', (a) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  for (let k = 0; k + 6 <= on.length; k++) {
    const s = on.slice(k, k + 6);
    if (s[5].t - s[0].t > 2.2 || s.some((o) => o.level > 0.8)) continue;
    const gaps = s.slice(1).map((o, i) => o.t - s[i].t);
    const mean = gaps.reduce((x, y) => x + y, 0) / gaps.length;
    if (mean < 0.1 || gaps.some((v) => Math.abs(v - mean) > mean * 0.5)) continue;
    if (a.mean(a.f.clar, s[0].i, s[5].i) < 0.5) continue;
    out.push({ t: s[0].t, dur: clamp(s[5].t - s[0].t, 1, 3), s: 0.5 });
    k += 5;
  }
  return out;
});

/** A chord strummed slowly: the start is spread over several frames. */
def('rolled', (a, p) => {
  const out: Ev[] = [];
  for (const o of picked(a, { minS: 0.35, minLvl: 0.25, ...p })) {
    if (o.i < 1 || o.i + 4 >= a.n) continue;
    const f = a.f.flux;
    const top = f[o.i];
    if (f[o.i + 1] >= top * 0.45 && f[o.i + 2] >= top * 0.3 && a.mean(a.lvl, o.i + 4, o.i + 10) > o.level * 0.4) out.push(hit(a, o, 0.9));
  }
  return out;
});

def('bell', (a, p) => picked(a, { minCent: g(p, 'minCent', 1500), minLvl: 0.2, minDecay: 0.08, maxDecay: 0.9, ...p }).filter((o) => a.mean(a.f.clar, o.i, o.i + 5) >= 0.35).map((o) => hit(a, o, 0.6)));

def('longRing', (a, p) => picked(a, { minS: 0.4, minDecay: g(p, 'minDecay', 1.2), ...p }).map((o) => ({ ...hit(a, o, 2), s: clamp(0.5 + o.level * 0.5) })));

/** Bright, fast, soft: a band-width rattling noise at the start of the song. */
def('delay', (a) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  for (let k = 0; k + 3 < on.length; k++) {
    const x = on[k];
    if (x.s < 0.5) continue;
    const rest = on.slice(k + 1, k + 4);
    const d = rest[0].t - x.t;
    if (d < 0.15 || d > 0.8 || rest[1].t - rest[0].t < d * 0.7 || rest[1].t - rest[0].t > d * 1.35) continue;
    if (rest[0].s < x.s && rest[1].s < rest[0].s && rest[0].s > 0.15) { out.push({ t: x.t, dur: clamp(rest[1].t - x.t + 0.4, 1, 2.5), s: 0.5 }); k += 2; }
  }
  return out;
});

// ---------------------------------------------------------------- Rises and sweeps

/** Brightness and loudness both climbing for a good while. */
def('riser', (a, p) => {
  const out: Ev[] = [];
  const min = g(p, 'minDur', 1.5), w = Math.round(min * a.fps), dir = g(p, 'dir', 1);
  const cent = a.f.cent;
  for (let i = 0; i + w < a.n; i += Math.round(a.fps / 2)) {
    const c0 = a.mean(cent, i, i + 6), c1 = a.mean(cent, i + w - 6, i + w);
    const l0 = a.mean(a.lvl, i, i + 6), l1 = a.mean(a.lvl, i + w - 6, i + w);
    if (c0 <= 0 || c1 <= 0 || Math.max(l0, l1) < 0.12) continue;
    const up = c1 / c0 >= 1.6 && l1 / Math.max(0.02, l0) >= 1.3;
    const down = c0 / c1 >= 1.6 && l0 / Math.max(0.02, l1) >= 1.3;
    if ((dir > 0 && up) || (dir < 0 && down)) {
      if (p.noisy && a.mean(a.f.flat, i, i + w) < 0.2) continue;
      let end = i + w;
      while (end + 1 < a.n && (dir > 0 ? a.lvl[end + 1] >= a.lvl[end] * 0.97 : a.lvl[end + 1] <= a.lvl[end] * 1.03) && end - i < 12 * a.fps) end++;
      out.push({ t: a.time(i), dur: clamp((end - i) / a.fps, 1.2, 4), s: clamp(0.5 + Math.max(l0, l1) * 0.4) });
      i = end;
    }
  }
  return out;
});

def('noiseSweep', (a, p) => {
  const out: Ev[] = [];
  const w = Math.round(g(p, 'minDur', 0.8) * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps / 3)) {
    if (a.mean(a.f.flat, i, i + w) < 0.25 || a.mean(a.lvl, i, i + w) < 0.12) continue;
    const c0 = a.mean(a.f.cent, i, i + 5), c1 = a.mean(a.f.cent, i + w - 5, i + w);
    if (c0 > 0 && c1 > 0 && (c1 / c0 >= 2 || c0 / c1 >= 2)) { out.push(over(a, i, i + w, 0.55)); i += w; }
  }
  return out;
});

def('drone', (a, p) => {
  const out: Ev[] = [];
  const need = g(p, 'minDur', 6);
  for (const [x, y] of stretches(a, (i) => a.lvl[i] > 0.15, need, 0.3)) {
    const w = Math.round(a.fps);
    let ok = true;
    const ref = a.mean(a.lvl, x, x + w);
    for (let i = x + w; i + w < y; i += w) { const m = a.mean(a.lvl, i, i + w); if (m < ref * 0.55 || m > ref * 1.8) { ok = false; break; } }
    const c = a.mean(a.f.cent, x, x + w);
    if (ok && c > 0 && Math.abs(a.mean(a.f.cent, y - w, y) / c - 1) < 0.4) out.push({ t: a.time(x), dur: 3, s: clamp(ref) });
  }
  return out;
});

/** The sound rises and falls in the middle of a note, like a squeezebox. */
def('bellows', (a) => {
  const out: Ev[] = [];
  for (const [x, y] of stretches(a, (i) => a.lvl[i] > 0.1, 1.5, 0.15)) {
    let top = x;
    for (let i = x; i < y; i++) if (a.lvl[i] > a.lvl[top]) top = i;
    const pos = (top - x) / (y - x);
    if (pos > 0.25 && pos < 0.75 && a.lvl[top] >= Math.max(a.mean(a.lvl, x, x + 4), a.mean(a.lvl, y - 4, y)) * 1.6) out.push(over(a, x, y, clamp(a.lvl[top])));
  }
  return out;
});

/** Brightness going up and then down, again and again. */
def('wah', (a) => {
  const out: Ev[] = [];
  const w = Math.round(2.4 * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps)) {
    if (a.mean(a.lvl, i, i + w) < 0.15) continue;
    const c = Array.from({ length: 6 }, (_, k) => a.mean(a.f.cent, i + k * Math.floor(w / 6), i + (k + 1) * Math.floor(w / 6)));
    if (c.some((v) => v <= 0)) continue;
    const turns = c.slice(2).filter((v, k) => (v - c[k + 1]) * (c[k + 1] - c[k]) < 0 && Math.abs(v / c[k + 1] - 1) > 0.15).length;
    if (turns >= 3) { out.push(over(a, i, i + w, 0.5)); i += w; }
  }
  return out;
});

/** The sound is chopped by sudden dips to nothing, in no pattern. */
def('glitch', (a) => {
  const out: Ev[] = [];
  const w = Math.round(a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps / 2)) {
    let dips = 0;
    for (let k = i + 1; k < i + w - 1; k++) if (a.lvl[k] < 0.05 && a.lvl[k - 1] > 0.3 && a.lvl[k + 1] > 0.15) dips++;
    if (dips >= 2) { out.push(over(a, i, i + w, 0.5)); i += w; }
  }
  return out;
});

/** The part's first sound after a long silence and how big it is. */
def('firstBig', (a, p) => {
  const on = a.onsets('flux'), out: Ev[] = [];
  const o = on.find((q) => q.s >= g(p, 'minS', 0.55) && q.level >= g(p, 'minLvl', 0.6));
  if (o && (a.phrases(0.5)[0]?.t ?? 99) >= 0 && o.t - (a.phrases(0.5)[0]?.t ?? 0) < 1.5) out.push({ ...hit(a, o, 1.6), s: clamp(0.6 + o.level * 0.4) });
  return out;
});

// ---------------------------------------------------------------- Solos and repeats

/** A stretch where this part plays the busy tune and the singer is not. */
export function soloSpans(a: Analysis, lead: (t0: number, t1: number) => number): [number, number][] {
  const notes = a.notes();
  const rate = (t0: number, t1: number) => notes.filter((n) => n.t >= t0 && n.t < t1).length / Math.max(0.1, t1 - t0);
  const spans: [number, number][] = [];
  let from = -1;
  for (let t = 0; t + 3 <= a.duration; t += 1) {
    const busy = rate(t, t + 3) >= 2.2 && a.mean(a.lvl, a.index(t), a.index(t + 3)) >= 0.35 && lead(t, t + 3) < 0.4;
    if (busy && from < 0) from = t;
    if (!busy && from >= 0) { if (t - from >= 5) spans.push([from, t]); from = -1; }
  }
  if (from >= 0 && a.duration - from >= 5) spans.push([from, a.duration]);
  return spans;
}

def('solo', (a, p, song) => soloSpans(a, (x, y) => song.leadBusy(x, y)).map(([x, y]) => ({ t: x, dur: clamp(y - x, 1.5, 3), s: 0.7 })));
def('soloPeak', (a, p, song) => {
  const out: Ev[] = [];
  for (const [x, y] of soloSpans(a, (u, v) => song.leadBusy(u, v))) {
    const inside = a.notes().filter((n) => n.t >= x && n.t < y);
    if (!inside.length) continue;
    const top = inside.reduce((m, n) => (n.midi > m.midi ? n : m));
    out.push(fromNote(a, top, 0.7, 1.5));
  }
  return out;
});
def('soloEnd', (a, p, song) => soloSpans(a, (x, y) => song.leadBusy(x, y)).map(([, y]) => ({ t: Math.max(0, y - 1.4), dur: 1.4, s: 0.6 })));

/** A short tune that comes round again, found from the steps between its notes. */
function repeats(a: Analysis, size: number, minLag: number, maxLag: number, span: number): Ev[] {
  const notes = a.notes(), out: Ev[] = [];
  const sig = (k: number) => Array.from({ length: size - 1 }, (_, i) => notes[k + i + 1].midi - notes[k + i].midi);
  const seen: { k: number; sig: number[] }[] = [];
  for (let k = 0; k + size <= notes.length; k++) {
    if (notes[k + size - 1].t - notes[k].t > span) continue;
    const s = sig(k);
    if (s.every((v) => Math.abs(v) < 0.7)) continue;
    const match = seen.find((x) => { const lag = notes[k].t - notes[x.k].t; return lag >= minLag && lag <= maxLag && x.sig.every((v, i) => Math.abs(v - s[i]) < 1.1); });
    if (match) { out.push({ ...a.ev(notes[k].a, notes[k + size - 1].b, 0.6), dur: clamp(notes[k + size - 1].t - notes[k].t + 0.4, 1, 3) }); k += size - 1; }
    else seen.push({ k, sig: s });
  }
  return out;
}
def('riff', (a) => repeats(a, 5, 0.8, 14, 4));
def('themeReturn', (a) => repeats(a, 7, 20, 400, 8));
def('round', (a) => repeats(a, 5, 1, 6, 4));
