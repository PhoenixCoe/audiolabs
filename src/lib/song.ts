import { Analysis } from './analysis';
import { percentile } from './dsp';

/** One stretch of the song and what it seems to be. A guess from loudness, who is playing and who is singing. */
export interface Section {
  t0: number; t1: number;
  kind: 'intro' | 'verse' | 'pre' | 'chorus' | 'bridge' | 'breakdown' | 'part' | 'outro';
  /** Loudness in decibels against the loudest stretch of the song, and how many parts play. */
  db: number; count: number; lead: boolean;
}

const SLOT = 0.1;
const RHYTHM = new Set(['kick', 'snare', 'toms', 'hats', 'cymbals', 'percussion']);

export interface Tempo { period: number; phase: number; conf: number }

/** Everything about the whole song that single parts cannot tell: who plays when, how loud it all is, the beat. */
export class Song {
  readonly duration: number;
  readonly slots: number;
  /** Loudness of the whole mix in decibels, 0 for the loudest stretch, a value every tenth of a second. */
  readonly db: Float32Array;
  /** How many parts are sounding, a value every tenth of a second. */
  readonly count: Uint8Array;
  /** Each part's level per slot, against its own loud passages. */
  readonly lvl = new Map<string, Float32Array>();
  readonly leads: Analysis[];
  readonly tempo: Tempo | null;
  /** Tempo in beats a minute for each window of eight seconds, hopping four. */
  readonly pace: { t: number; bpm: number; conf: number }[];
  readonly sections: Section[];
  private byId = new Map<string, Analysis>();

  constructor(readonly parts: Analysis[]) {
    this.duration = parts.reduce((m, p) => Math.max(m, p.duration), 0);
    this.slots = Math.max(1, Math.ceil(this.duration / SLOT));
    const power = new Float32Array(this.slots);
    this.count = new Uint8Array(this.slots);
    for (const p of parts) {
      this.byId.set(p.id, p);
      const slot = new Float32Array(this.slots);
      for (let i = 0; i < p.n; i++) {
        const s = Math.min(this.slots - 1, Math.floor(p.time(i) / SLOT));
        if (p.lvl[i] > slot[s]) slot[s] = p.lvl[i];
        const raw = p.f.rms[i];
        power[s] += (raw * raw) / Math.max(1, Math.round(SLOT * p.fps));
      }
      this.lvl.set(p.id, slot);
      for (let s = 0; s < this.slots; s++) if (slot[s] > 0.1) this.count[s]++;
    }
    const level = new Float32Array(this.slots);
    for (let s = 0; s < this.slots; s++) level[s] = Math.sqrt(power[s]);
    const ref = percentile(level, 0.95, (v) => v > 1e-6) || 1e-6;
    this.db = new Float32Array(this.slots);
    for (let s = 0; s < this.slots; s++) this.db[s] = 20 * Math.log10(Math.max(1e-5, level[s] / ref));
    this.leads = parts.filter((p) => p.kind === 'lead');
    if (!this.leads.length) this.leads = parts.filter((p) => p.kind === 'narration');
    this.tempo = this.findTempo(0, this.duration);
    this.pace = [];
    for (let t = 0; t + 8 <= this.duration; t += 4) {
      const x = this.findTempo(t, t + 8);
      if (x) this.pace.push({ t, bpm: 60 / x.period, conf: x.conf });
    }
    this.sections = this.findSections();
  }

  part = (id: string) => this.byId.get(id);
  slot = (t: number) => Math.max(0, Math.min(this.slots - 1, Math.floor(t / SLOT)));
  at = (p: Analysis) => this.lvl.get(p.id)!;

  /** How much of [t0, t1) one of the lead parts is sounding, 0 to 1. */
  leadBusy(t0: number, t1: number) {
    if (!this.leads.length) return 0;
    const a = this.slot(t0), b = Math.max(a + 1, this.slot(t1));
    let on = 0;
    for (let s = a; s < b; s++) if (this.leads.some((p) => this.at(p)[s] > 0.1)) on++;
    return on / (b - a);
  }

  /** Where in the beat a moment falls, 0 on the beat and 0.5 halfway between two beats. */
  beatAt(t: number, tempo = this.tempo) {
    if (!tempo) return 0;
    const x = (t - tempo.phase) / tempo.period;
    return x - Math.floor(x);
  }

  /** The beat the rhythm parts keep, found by seeing which spacing between hits comes up most. */
  private findTempo(t0: number, t1: number): Tempo | null {
    const rate = 50;
    const n = Math.ceil((t1 - t0) * rate) + 1;
    if (n < rate * 3) return null;
    const bins = new Float32Array(n);
    const rhythm = this.parts.some((p) => RHYTHM.has(p.kind));
    for (const p of this.parts) {
      const weight = RHYTHM.has(p.kind) ? 1 : rhythm ? 0.25 : 0.6;
      for (const o of p.onsets('flux')) {
        if (o.t < t0 || o.t >= t1) continue;
        bins[Math.round((o.t - t0) * rate)] += o.s * weight;
      }
    }
    let total = 0;
    for (let i = 0; i < n; i++) total += bins[i];
    if (total < 8) return null;
    // Spread each hit over a few bins so a little unevenness still lines up.
    const soft = new Float32Array(n);
    for (let i = 0; i < n; i++) soft[i] = bins[i] + 0.5 * ((bins[i - 1] ?? 0) + (bins[i + 1] ?? 0));
    const lo = Math.round(rate * 0.27), hi = Math.round(rate * 1.0);
    let best = 0, bestScore = 0, sum = 0, count = 0;
    const score = new Float32Array(hi + 1);
    for (let lag = lo; lag <= hi; lag++) {
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += soft[i] * soft[i + lag];
      // Two beats apart and four apart count too, which prefers the true beat over a faster subdivision.
      for (const m of [2, 4]) if (lag * m < n) { let q = 0; for (let i = 0; i + lag * m < n; i++) q += soft[i] * soft[i + lag * m]; s += q * 0.5; }
      score[lag] = s; sum += s; count++;
      if (s > bestScore) { bestScore = s; best = lag; }
    }
    if (!best) return null;
    const conf = bestScore / (sum / count + 1e-9);
    // Pick the beat position: the phase where the hits pile up most.
    const period = best / rate;
    let bx = 0, by = 0;
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * (i / rate)) / period; bx += bins[i] * Math.cos(a); by += bins[i] * Math.sin(a); }
    const phase = t0 + ((Math.atan2(by, bx) / (2 * Math.PI)) * period + period) % period;
    return { period, phase, conf };
  }

  /** Splits the song where loudness, number of parts or the singing change for good. */
  private findSections(): Section[] {
    const n = this.slots, w = Math.round(3 / SLOT);
    const sm = new Float32Array(n);
    let acc = 0;
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + this.db[i];
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 2), b = Math.min(n, i + 3); acc = (pre[b] - pre[a]) / (b - a); sm[i] = acc; }
    const lead = new Float32Array(n);
    for (let i = 0; i < n; i++) lead[i] = this.leads.some((p) => this.at(p)[i] > 0.1) ? 1 : 0;
    const mean = (arr: ArrayLike<number>, a: number, b: number) => { let s = 0, c = 0; for (let i = Math.max(0, a); i < Math.min(n, b); i++) { s += arr[i]; c++; } return c ? s / c : 0; };
    const score = new Float32Array(n);
    for (let i = w; i < n - w; i++) {
      const dDb = Math.abs(mean(sm, i, i + w) - mean(sm, i - w, i));
      const dCount = Math.abs(mean(this.count, i, i + w) - mean(this.count, i - w, i));
      const dLead = Math.abs(mean(lead, i, i + w) - mean(lead, i - w, i));
      score[i] = dDb / 3 + dCount / 2 + dLead * 1.2;
    }
    const cuts: number[] = [0];
    const spacing = Math.round(7 / SLOT);
    const order = Array.from({ length: n }, (_, i) => i).filter((i) => score[i] > 0.9).sort((x, y) => score[y] - score[x]);
    for (const i of order) if (cuts.every((c) => Math.abs(c - i) >= spacing)) cuts.push(i);
    cuts.sort((x, y) => x - y);
    cuts.push(n);
    const raw = cuts.slice(0, -1).map((c, k) => ({ a: c, b: cuts[k + 1] })).filter((s) => s.b - s.a > 2 / SLOT);
    if (!raw.length) return [];
    const out: Section[] = raw.map((s) => ({ t0: s.a * SLOT, t1: s.b * SLOT, kind: 'part' as const, db: mean(this.db, s.a, s.b), count: mean(this.count, s.a, s.b), lead: mean(lead, s.a, s.b) > 0.35 }));
    // Loud stretches that are sung are choruses. Sung and quieter are verses. A short rise just before a chorus is a pre-chorus.
    const dbs = out.map((s) => s.db).sort((x, y) => x - y);
    const top = dbs[Math.floor(dbs.length * 0.6)] ?? 0;
    out.forEach((s, k) => {
      const prevQuiet = k > 0 && out[k - 1].db < s.db - 2.5;
      if (k === 0 && !s.lead && out.length > 2) s.kind = 'intro';
      else if (k === out.length - 1 && s.db < dbs[0] + 4 && !s.lead && out.length > 3) s.kind = 'outro';
      else if (s.lead && s.db >= top - 0.5 && (prevQuiet || s.count >= (out.find((x) => x.lead)?.count ?? 0))) s.kind = 'chorus';
      else if (s.lead) s.kind = 'verse';
      else if (k > 1 && s.db < (out[k - 1].db - 3) && s.count < out[k - 1].count - 1) s.kind = 'breakdown';
      else if (k > 1 && k < out.length - 1) s.kind = 'bridge';
    });
    out.forEach((s, k) => {
      const next = out[k + 1];
      if (s.kind === 'verse' && next?.kind === 'chorus' && s.t1 - s.t0 < 14 && this.db[Math.min(n - 1, Math.round(s.t1 / SLOT) - 1)] > s.db + 1.5) s.kind = 'pre';
    });
    return out;
  }
}
