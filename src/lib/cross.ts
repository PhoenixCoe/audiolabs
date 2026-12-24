import type { Analysis, Ev, Kind } from './analysis';
import type { Song, Section } from './song';
import { clamp, g, median, type Params } from './events';

/** Things that only show when parts are heard together. Each says which part it is about. */
export type SongEv = Ev & { part: string };
export type SongDetector = (song: Song, who: Analysis[], p: Params) => SongEv[];
export const SONG_DETECTORS: Record<string, SongDetector> = {};
const def = (name: string, fn: SongDetector) => { SONG_DETECTORS[name] = fn; };

const SMALL: Kind[] = ['lead', 'narration', 'bass', 'kick'];
const mean = (list: ArrayLike<number>, a: number, b: number) => { let s = 0, c = 0; for (let i = Math.max(0, a); i < Math.min(list.length, b); i++) { s += list[i]; c++; } return c ? s / c : 0; };

/** The loudest few of `who` in a stretch, leaving out the parts that only move a little when there are others to use. */
function loudest(song: Song, who: Analysis[], t0: number, t1: number, n: number): { part: Analysis; s: number }[] {
  const a = song.slot(t0), b = Math.max(a + 1, song.slot(t1));
  const scored = who.map((part) => ({ part, s: mean(song.at(part), a, b) })).filter((x) => x.s > 0.1).sort((x, y) => y.s - x.s);
  const free = scored.filter((x) => !SMALL.includes(x.part.kind));
  return (free.length >= n ? free : scored).slice(0, n);
}

const spread = (song: Song, who: Analysis[], t: number, dur: number, n: number, s = 0.7): SongEv[] =>
  loudest(song, who, t, t + Math.max(1, dur), n).map((x) => ({ part: x.part.id, t, dur, s: clamp(s * (0.6 + x.s * 0.5)) }));

// ---------------------------------------------------------------- Starts, stops and returns

def('firstSound', (song, who) => {
  let best: { part: Analysis; t: number } | null = null;
  for (const part of who) {
    const ph = part.phrases(0.5, 0.3)[0];
    if (ph && (!best || ph.t < best.t - 0.05 || (Math.abs(ph.t - best.t) < 0.05 && ph.peak > part.phrases(0.5, 0.3)[0].peak))) best = { part, t: ph.t };
  }
  return best ? [{ part: best.part.id, t: best.t, dur: 2.5, s: 0.6 }] : [];
});

def('countIn', (song, who) => {
  const out: SongEv[] = [];
  for (const part of who) {
    const on = part.onsets('flux').filter((o) => o.t < 10);
    for (let k = 0; k + 3 < on.length; k++) {
      const gaps = [1, 2, 3].map((i) => on[k + i].t - on[k + i - 1].t);
      const m = gaps.reduce((x, y) => x + y, 0) / 3;
      if (m < 0.3 || m > 1.2 || gaps.some((v) => Math.abs(v - m) > m * 0.12)) continue;
      // Only a count-in if the song proper has not begun: not much else is sounding.
      if (song.count[song.slot(on[k].t)] > 2) continue;
      out.push({ part: part.id, t: on[k].t, dur: clamp(on[k + 3].t - on[k].t + 0.4, 1, 3), s: 0.55 });
      break;
    }
  }
  return out;
});

def('enters', (song, who) => {
  const out: SongEv[] = [];
  for (const part of who) {
    const ph = part.phrases(0.5, 0.5)[0];
    if (!ph || ph.t < 2 || song.count[song.slot(Math.max(0, ph.t - 0.3))] < 1) continue;
    out.push({ part: part.id, t: ph.t, dur: clamp(ph.dur, 1.5, 3), s: clamp(0.4 + ph.peak * 0.5) });
  }
  return out;
});

def('dropsOut', (song, who, p) => {
  const out: SongEv[] = [];
  for (const part of who) {
    const ph = part.phrases(0.5, 0.5);
    ph.forEach((s, k) => {
      const end = s.t + s.dur, next = ph[k + 1]?.t ?? Infinity;
      if (next - end < g(p, 'gap', 4) || end > song.duration - 3) return;
      if (song.count[song.slot(end + 0.2)] < 1) return;
      out.push({ part: part.id, t: Math.max(s.t, end - 1.2), dur: 1.2, s: clamp(0.4 + s.peak * 0.5) });
    });
  }
  return out;
});

def('comesBack', (song, who, p) => {
  const out: SongEv[] = [];
  for (const part of who) {
    const ph = part.phrases(0.5, 0.5);
    ph.forEach((s, k) => {
      if (!k || s.t - (ph[k - 1].t + ph[k - 1].dur) < g(p, 'gap', 4)) return;
      out.push({ part: part.id, t: s.t, dur: clamp(s.dur, 1.2, 2.5), s: clamp(0.5 + s.peak * 0.5) });
    });
  }
  return out;
});

/** Only one part sounding, after many. */
def('onlyOne', (song, who) => {
  const out: SongEv[] = [];
  for (let s = Math.round(30); s < song.slots - 20; s++) {
    if (song.count[s] !== 1 || song.count[s - 1] === 1) continue;
    let end = s;
    while (end < song.slots && song.count[end] === 1) end++;
    if ((end - s) / 10 < 1.5 || mean(song.count, s - 30, s) < 3) continue;
    const part = who.find((x) => song.at(x)[s + 2] > 0.1);
    if (part) out.push({ part: part.id, t: s / 10, dur: clamp((end - s) / 10, 1.5, 3), s: 0.7 });
  }
  return out;
});

function silences(song: Song, min: number, max = 99): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = [];
  let from = -1;
  for (let s = 0; s <= song.slots; s++) {
    const quiet = s < song.slots && song.db[s] < -32;
    if (quiet && from < 0) from = s;
    if (!quiet && from >= 0) { const secs = (s - from) / 10; if (secs >= min && secs <= max && from > 0) out.push({ a: from, b: s }); from = -1; }
  }
  return out;
}

def('allStop', (song, who) => {
  const out: SongEv[] = [];
  for (const q of silences(song, 0.2)) {
    if (mean(song.db, q.a - 8, q.a - 1) < -16 || q.a / 10 > song.duration - 4) continue;
    out.push(...loudest(song, who, q.a / 10 - 1, q.a / 10, 3).map((x) => ({ part: x.part.id, t: Math.max(0, q.a / 10 - 0.7), dur: 0.7, s: clamp(0.5 + x.s * 0.5) })));
  }
  return out;
});

def('returns', (song, who) => {
  const out: SongEv[] = [];
  for (const q of silences(song, 0.35)) if (q.b < song.slots - 10) out.push(...spread(song, who, q.b / 10, 1.6, 3, 0.8));
  return out;
});

/** Sound that stops and starts again, more than once, in a few seconds. */
def('breaks', (song, who) => {
  const out: SongEv[] = [];
  const qs = silences(song, 0.12, 1);
  for (let k = 0; k + 1 < qs.length; k++) {
    if (qs[k + 1].a - qs[k].b > 40 || mean(song.db, qs[k].a - 10, qs[k].a) < -18) continue;
    out.push(...spread(song, who, qs[k].b / 10, 0.9, 3, 0.7));
    k++;
  }
  return out;
});

// ---------------------------------------------------------------- Sections

function sectionOf(song: Song, kind: Section['kind'], pick?: (s: Section, k: number, all: Section[]) => boolean): Section[] {
  const all = song.sections.filter((s) => s.kind === kind);
  return pick ? all.filter((s, k) => pick(s, k, all)) : all;
}

const forSections = (list: Section[], song: Song, who: Analysis[], dur = 3, n = 3, s = 0.75) => list.flatMap((sec) => spread(song, who, sec.t0, dur, n, s));

def('verse', (song, who) => forSections(sectionOf(song, 'verse'), song, who));
def('prechorus', (song, who) => forSections(sectionOf(song, 'pre'), song, who, 3, 2, 0.6));
def('chorus', (song, who) => forSections(sectionOf(song, 'chorus'), song, who, 3, 3, 0.85));
def('chorusSecond', (song, who) => forSections(sectionOf(song, 'chorus', (s, k, all) => k === 1 && s.db >= all[0].db - 0.5), song, who, 3.5, 3, 0.9));
def('chorusLast', (song, who) => forSections(sectionOf(song, 'chorus', (s, k, all) => k === all.length - 1 && all.length > 1), song, who, 3.5, 3, 0.9));
def('bridge', (song, who) => forSections(sectionOf(song, 'bridge'), song, who, 3, 2, 0.6));
def('breakdown', (song, who) => forSections(sectionOf(song, 'breakdown'), song, who, 2.5, 3, 0.7));

/** A crash or hit that lands within a moment of a section starting. */
def('atSection', (song, who) => {
  const out: SongEv[] = [];
  for (const sec of song.sections.slice(1)) {
    for (const part of who) {
      const o = part.onsets('fluxHi').find((q) => Math.abs(q.t - sec.t0) < 0.25 && q.s >= 0.5 && q.level > 0.3);
      if (o) out.push({ part: part.id, t: o.t, dur: 1.4, s: clamp(0.6 + o.level * 0.4) });
    }
  }
  return out;
});

def('swellIntoChorus', (song, who) => {
  const out: SongEv[] = [];
  for (const sec of song.sections.filter((s) => s.kind === 'chorus')) {
    for (const part of who) {
      const a = song.slot(sec.t0 - 4), b = song.slot(sec.t0), lv = song.at(part);
      if (mean(lv, a, a + 5) < 0.3 && mean(lv, b - 5, b) > mean(lv, a, a + 5) * 1.6) out.push({ part: part.id, t: Math.max(0, sec.t0 - 3), dur: 3, s: 0.65 });
    }
  }
  return out;
});

def('build', (song, who) => {
  const out: SongEv[] = [];
  const w = 50;
  for (let s = 0; s + w < song.slots; s += 10) {
    const x = mean(song.db, s, s + 8), y = mean(song.db, s + w - 8, s + w);
    if (y - x >= 4 && mean(song.count, s + w - 8, s + w) >= mean(song.count, s, s + 8) - 0.5) {
      out.push(...spread(song, who, s / 10, 4, 3, 0.65));
      s += w;
    }
  }
  return out;
});

def('drop', (song, who) => {
  const out: SongEv[] = [];
  for (let s = 40; s + 10 < song.slots; s++) {
    const before = mean(song.db, s - 40, s - 2), after = mean(song.db, s + 2, s + 10);
    if (after - before >= 6 && song.db[s + 3] - song.db[s - 3] >= 4 && mean(song.count, s + 2, s + 10) > mean(song.count, s - 40, s - 2)) {
      out.push(...spread(song, who, s / 10, 2, 3, 0.95));
      s += 60;
    }
  }
  return out;
});

// ---------------------------------------------------------------- Key and tempo

def('keyChange', (song, who, p) => {
  const dir = g(p, 'dir', 1), out: SongEv[] = [];
  const pitched = who.filter((x) => x.stats.pitched && x.kind !== 'lead' || x.kind === 'lead');
  if (pitched.length < 1) return out;
  const win = (x: Analysis, t0: number, t1: number) => { const m = x.notes().filter((n) => n.t >= t0 && n.t < t1 && n.dur > 0.1).map((n) => n.midi); return m.length >= 5 ? median(m) : 0; };
  for (let t = 10; t + 10 < song.duration; t += 2) {
    let up = 0, total = 0;
    for (const x of pitched) {
      const a = win(x, t - 8, t), b = win(x, t, t + 8), c = win(x, t + 8, t + 16);
      if (!a || !b) continue;
      total++;
      const d = b - a;
      if (d * dir >= 1 && Math.abs(d) <= 4 && (!c || Math.abs(c - b) < 1.5)) up++;
    }
    if (total >= 2 && up / total >= 0.6) {
      out.push(...spread(song, who, t, 2.5, 2, 0.6));
      t += 12;
    }
  }
  return out;
});

def('tempoChange', (song, who, p) => {
  const dir = g(p, 'dir', 1), out: SongEv[] = [];
  const pace = song.pace;
  for (let k = 1; k + 1 < pace.length; k++) {
    const r = pace[k].bpm / pace[k - 1].bpm, r2 = pace[k + 1].bpm / pace[k - 1].bpm;
    if (pace[k].conf < 1.5 || pace[k - 1].conf < 1.5) continue;
    const ok = dir > 0 ? r >= 1.06 && r <= 1.4 && r2 >= 1.06 : r <= 0.94 && r >= 0.7 && r2 <= 0.94;
    if (ok) { out.push(...spread(song, who, pace[k].t + 4, 3, 3, 0.6)); k += 2; }
  }
  return out;
});

/** The backbeat spaced twice as far apart, or half as far. */
def('feel', (song, who, p) => {
  const ratio = g(p, 'ratio', 2), out: SongEv[] = [];
  for (const part of who) {
    const on = part.onsets('flux');
    const spacing = (a: number, b: number) => { const l = on.filter((o) => o.t >= a && o.t < b).map((o, i, arr) => (i ? o.t - arr[i - 1].t : 0)).slice(1); return l.length >= 3 ? median(l) : 0; };
    for (let t = 6; t + 12 < part.duration; t += 3) {
      const x = spacing(t - 6, t), y = spacing(t, t + 6);
      if (x && y && Math.abs(y / x - ratio) < ratio * 0.12) { out.push({ part: part.id, t, dur: 3, s: 0.55 }); t += 10; }
    }
  }
  return out;
});

// ---------------------------------------------------------------- Pairs of parts

const phrasesOf = (x: Analysis) => x.phrases(0.4, 0.3);

def('trade', (song, who, p) => {
  const out: SongEv[] = [];
  const list = who.filter((x) => x.stats.activeShare < 0.85);
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = phrasesOf(list[i]).map((s) => ({ s, who: list[i] })), b = phrasesOf(list[j]).map((s) => ({ s, who: list[j] }));
    const all = [...a, ...b].sort((x, y) => x.s.t - y.s.t);
    let run: typeof all = [];
    const flush = () => {
      if (run.length >= g(p, 'n', 4)) for (const r of run) { const key = `${r.who.id}${r.s.t}`; if (!seen.has(key)) { seen.add(key); out.push({ part: r.who.id, t: r.s.t, dur: clamp(r.s.dur, 1, 2.5), s: clamp(0.4 + r.s.peak * 0.4) }); } }
      run = [];
    };
    for (const x of all) {
      const last = run[run.length - 1];
      if (last && (x.who === last.who || x.s.t - (last.s.t + last.s.dur) > 2 || x.s.t < last.s.t + last.s.dur - 0.3)) flush();
      run.push(x);
    }
    flush();
  }
  return out;
});

/** Two parts that rise and fall together, or one up while the other is down. */
function correlated(song: Song, who: Analysis[], sign: number, min: number): SongEv[] {
  const out: SongEv[] = [];
  const win = 60;
  const found: { a: Analysis; b: Analysis; t: number; r: number }[] = [];
  const list = who.filter((x) => x.stats.activeShare > 0.15);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const x = song.at(list[i]), y = song.at(list[j]);
    for (let s = 0; s + win < song.slots; s += win) {
      const mx = mean(x, s, s + win), my = mean(y, s, s + win);
      if (mx < 0.2 || my < 0.2) continue;
      let sxy = 0, sxx = 0, syy = 0;
      for (let k = s; k < s + win; k++) { const dx = x[k] - mx, dy = y[k] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
      const r = sxx > 1e-6 && syy > 1e-6 ? sxy / Math.sqrt(sxx * syy) : 0;
      if (sign > 0 ? r >= min : r <= -min) found.push({ a: list[i], b: list[j], t: s / 10, r: Math.abs(r) });
    }
  }
  found.sort((x, y) => y.r - x.r);
  for (const f of found.slice(0, 8)) for (const part of [f.a, f.b]) out.push({ part: part.id, t: f.t, dur: 3, s: 0.6 });
  return out;
}
def('asOne', (song, who) => correlated(song, who, 1, 0.9));
def('against', (song, who) => correlated(song, who, -1, 0.5));

/** One part answering another: it starts shortly after the other stops. */
def('callAnswer', (song, who, p) => {
  const out: SongEv[] = [];
  const callers = song.leads;
  if (!callers.length) return out;
  const gapMin = g(p, 'gapMin', 0.1), gapMax = g(p, 'gapMax', 2.5), maxDur = g(p, 'maxDur', 99);
  for (const part of who) {
    if (callers.includes(part)) continue;
    for (const s of part.phrases(0.4, 0.3)) {
      if (s.dur > maxDur || song.leadBusy(s.t, s.t + Math.min(0.5, s.dur)) > 0.3) continue;
      // The lead must have just finished.
      let ended = -1;
      for (let t = s.t - 0.05; t > s.t - gapMax - 0.5 && t > 0; t -= 0.1) if (song.leadBusy(t - 0.1, t) > 0.5) { ended = t; break; }
      if (ended < 0 || s.t - ended < gapMin || s.t - ended > gapMax) continue;
      out.push({ part: part.id, t: s.t, dur: clamp(s.dur, 1, 2.5), s: clamp(0.4 + s.peak * 0.4) });
    }
  }
  return out;
});

/** The lead calls, this answers, the lead calls again. */
def('callAnswerCall', (song, who) => {
  const out: SongEv[] = [];
  for (const e of SONG_DETECTORS.callAnswer(song, who, { gapMax: 3 })) {
    const after = song.leadBusy(e.t + e.dur, e.t + e.dur + 2.5);
    if (after > 0.3) out.push(e);
  }
  return out;
});

/** Singing together with the lead. */
def('together', (song, who, p) => {
  const out: SongEv[] = [];
  for (const part of who) {
    if (song.leads.includes(part)) continue;
    const lv = song.at(part), win = 30;
    for (let s = 0; s + win < song.slots; s += win) {
      const lead = song.leads.map((l) => song.at(l)).reduce((acc, arr) => acc.map((v, i) => Math.max(v, arr[i])), new Float32Array(song.slots));
      const mx = mean(lv, s, s + win), my = mean(lead, s, s + win);
      if (mx < 0.2 || my < 0.2) continue;
      let sxy = 0, sxx = 0, syy = 0;
      for (let k = s; k < s + win; k++) { const dx = lv[k] - mx, dy = lead[k] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
      const r = sxx > 1e-6 && syy > 1e-6 ? sxy / Math.sqrt(sxx * syy) : 0;
      if (r >= g(p, 'r', 0.5)) out.push({ part: part.id, t: s / 10, dur: 3, s: 0.55 });
    }
  }
  return out;
});

/** The part gets louder than the lead, having been quieter. */
def('overtake', (song, who) => {
  const out: SongEv[] = [];
  for (const part of who) {
    for (const lead of song.leads) {
      if (lead === part) continue;
      for (let t = 4; t + 3 < song.duration; t += 0.5) {
        const i0 = part.index(t - 2), i1 = part.index(t), j0 = part.index(t), j1 = part.index(t + 2);
        const l0 = lead.index(t - 2), l1 = lead.index(t), m0 = lead.index(t), m1 = lead.index(t + 2);
        const rawPart = (a: number, b: number) => mean(part.f.rms, a, b), rawLead = (a: number, b: number) => mean(lead.f.rms, a, b);
        if (rawPart(i0, i1) < rawLead(l0, l1) * 0.8 && rawPart(j0, j1) > rawLead(m0, m1) * 1.1 && rawPart(j0, j1) > 0.0004) { out.push({ part: part.id, t, dur: 2, s: 0.7 }); t += 6; }
      }
    }
  }
  return out;
});

/** The part dips every time the kick hits. */
def('sidechain', (song, who) => {
  const out: SongEv[] = [];
  const kicks = song.parts.filter((x) => x.kind === 'kick').flatMap((x) => x.onsets('flux').filter((o) => o.s > 0.4).map((o) => o.t));
  const own = song.parts.filter((x) => x.kind === 'kick').length ? [] : song.parts.filter((x) => (x.role === 'drums')).flatMap((x) => x.onsets('fluxLo').filter((o) => o.s > 0.4).map((o) => o.t));
  const hits = (kicks.length ? kicks : own).sort((x, y) => x - y);
  if (hits.length < 8) return out;
  for (const part of who) {
    if (song.parts.some((x) => x === part && (x.kind === 'kick' || x.role === 'drums'))) continue;
    let run = 0, start = 0, k = 0;
    for (const t of hits) {
      const i = part.index(t);
      const before = part.mean(part.lvl, i - 3, i - 1), low = Math.min(...Array.from({ length: 4 }, (_, q) => part.lvl[Math.min(part.n - 1, i + 1 + q)]));
      if (before > 0.2 && low < before * 0.75) { if (!run) start = t; run++; k++; }
      else { if (run >= 5) out.push({ part: part.id, t: start, dur: clamp(t - start, 1.5, 3), s: 0.5 }); run = 0; }
    }
    if (run >= 5) out.push({ part: part.id, t: start, dur: 2, s: 0.5 });
    void k;
  }
  return out;
});

/** This part plays in the gaps in the singing. */
def('gapFill', (song, who) => {
  const out: SongEv[] = [];
  if (!song.leads.length) return out;
  for (const part of who) {
    if (song.leads.includes(part)) continue;
    for (const s of part.phrases(0.3, 0.3)) {
      if (s.dur > 4 || song.leadBusy(s.t - 0.4, s.t + Math.min(s.dur, 1)) > 0.2) continue;
      if (song.leadBusy(s.t - 4, s.t) < 0.3) continue;
      out.push({ part: part.id, t: s.t, dur: clamp(s.dur, 1, 2.5), s: clamp(0.4 + s.peak * 0.4) });
    }
  }
  return out;
});

/** Two parts hitting the same notes at the same moments. */
def('doublesRiff', (song, who) => {
  const out: SongEv[] = [];
  const others = song.parts.filter((x) => x.kind === 'electric' || x.kind === 'acoustic' || x.kind === 'keys' || x.kind === 'piano');
  for (const part of who) {
    const mine = part.onsets('flux');
    for (const other of others) {
      const theirs = other.onsets('flux');
      for (let t = 0; t + 6 < song.duration; t += 3) {
        const a = mine.filter((o) => o.t >= t && o.t < t + 6), b = theirs.filter((o) => o.t >= t && o.t < t + 6);
        if (a.length < 8 || b.length < 8) continue;
        const hits = a.filter((o) => b.some((q) => Math.abs(q.t - o.t) < 0.06)).length;
        if (hits / Math.max(a.length, b.length) >= 0.7) { out.push({ part: part.id, t, dur: 3, s: 0.55 }); t += 6; }
      }
    }
  }
  return out;
});

/** A part becomes much stronger, or settles back. */
def('intense', (song, who, p) => {
  const dir = g(p, 'dir', 1), out: SongEv[] = [];
  for (const part of who) {
    const w = Math.round(part.fps);
    for (let i = w * 2; i + w * 2 < part.n; i += Math.round(part.fps / 2)) {
      const before = part.mean(part.lvl, i - w * 2, i), after = part.mean(part.lvl, i, i + w);
      const flux = part.mean(part.f.flux, i, i + w) / Math.max(1e-6, part.mean(part.f.flux, i - w * 2, i));
      if (dir > 0 ? after >= Math.max(0.3, before * 2) && after >= 0.6 && flux > 1.2 : before >= 0.6 && after <= before * 0.5 && part.mean(part.lvl, i + w, i + w * 2) <= before * 0.6) {
        out.push({ part: part.id, t: part.time(i), dur: 3, s: clamp(0.5 + Math.max(before, after) * 0.4) });
        i += w * 6;
      }
    }
  }
  return out;
});

/** A chain of different parts, each taking over just as the last ends. */
def('passedRound', (song, who) => {
  const out: SongEv[] = [];
  const all = who.flatMap((x) => phrasesOf(x).filter((s) => s.dur <= 3).map((s) => ({ s, x }))).sort((p, q) => p.s.t - q.s.t);
  let chain: typeof all = [];
  const flush = () => {
    if (chain.length >= 3 && new Set(chain.map((c) => c.x.id)).size >= 3) for (const c of chain) out.push({ part: c.x.id, t: c.s.t, dur: clamp(c.s.dur, 1, 2.5), s: 0.55 });
    chain = [];
  };
  for (const c of all) {
    const last = chain[chain.length - 1];
    if (last && (c.x === last.x || c.s.t - (last.s.t + last.s.dur) > 0.8 || c.s.t < last.s.t - 0.1)) flush();
    chain.push(c);
  }
  flush();
  return out;
});

/** The very last big sound. */
def('finalChord', (song, who) => {
  const out: SongEv[] = [];
  let best = 0, bt = 0;
  for (const part of who) for (const o of part.onsets('flux')) if (o.t > song.duration - 12 && o.s > 0.6 && o.level > 0.5 && o.t > bt) { bt = o.t; best = 1; }
  if (!best) return out;
  for (const part of who) {
    const o = part.onsets('flux').find((q) => Math.abs(q.t - bt) < 0.25 && q.level > 0.35);
    if (o && part.decay(o, 5) >= 1) out.push({ part: part.id, t: o.t, dur: 2.5, s: clamp(0.6 + o.level * 0.4) });
  }
  return out;
});

/** Everything dying away over the last stretch. */
def('fadeOutSong', (song, who) => {
  const out: SongEv[] = [];
  for (let s = song.slots - 40; s > Math.max(0, song.slots - 250); s -= 10) {
    let ok = true;
    for (let k = s; k + 10 < song.slots; k += 10) if (mean(song.db, k + 10, k + 20) > mean(song.db, k, k + 10) + 0.5) { ok = false; break; }
    if (ok && mean(song.db, s, s + 10) - mean(song.db, song.slots - 10, song.slots) >= 8 && mean(song.db, s, s + 10) > -20) {
      out.push(...spread(song, who, s / 10, Math.min(5, (song.slots - s) / 10), 3, 0.6));
      break;
    }
  }
  return out;
});
