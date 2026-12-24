import type { Features } from './features';
import type { Role, Vec } from './types';
import { Analysis, type Ev, type Kind } from './analysis';
import { Song } from './song';
import { DETECTORS, clamp, type Params } from './events';
import { SONG_DETECTORS } from './cross';
import './rhythm';
import './effects';
import { TRIGGERS, type Trigger } from './triggers';
import { MOVE_LIST, type Box } from './moves';
import { ROOM, inRoom } from './acoustics';

/** What a part is, as far as the triggers are concerned. A drum kit on one file counts as kick, snare, toms and cymbals. */
export interface Use { kind: Kind; band: number }

export function usesOf(role: Role, name: string): Use[] {
  const n = name.toLowerCase();
  const one = (kind: Kind, band = 0): Use[] => [{ kind, band }];
  switch (role) {
    case 'vocal': return one(/narrat|spoken|speech|voice ?over|dialog|announce/.test(n) ? 'narration' : 'lead');
    case 'backing': return one('backing');
    case 'bass': return one('bass');
    case 'drums': return [{ kind: 'kick', band: 1 }, { kind: 'snare', band: 2 }, { kind: 'toms', band: 2 }, { kind: 'cymbals', band: 3 }];
    case 'kick': case 'snare': case 'toms': case 'cymbals': return one(role);
    case 'hats': return one('hats');
    case 'percussion': return one('percussion');
    case 'guitar': return /acoust|nylon|classical|uke/.test(n) ? one('acoustic') : /electric|lead|rhythm|dist|overdr/.test(n) ? one('electric') : [{ kind: 'electric', band: 0 }, { kind: 'acoustic', band: 0 }];
    case 'piano': return one('piano');
    case 'keys': return /synth|arp|pluck/.test(n) ? one('synth') : /organ|clav|rhodes|wurli|e-?piano|electric piano/.test(n) ? one('keys') : [{ kind: 'keys', band: 0 }, { kind: 'synth', band: 0 }];
    case 'strings': return one('strings');
    case 'brass': return one('brass');
    case 'wind': return one('wind');
    case 'pads': return one('pads');
    default: return /sfx|fx|effect|foley|ambien|atmos/.test(n) ? [{ kind: 'effects', band: 0 }] : [{ kind: 'pads', band: 0 }];
  }
}

export interface PlanPart { id: string; name: string; role: Role; features: Features }

export interface Planned {
  part: string; t: number; dur: number; move: string; trigger: number;
  /** How far it goes: 0 to 1. */
  amp: number;
  big: boolean;
  /** How high the note is for this part, 0 to 1, if it is a pitched one. */
  hi?: number;
}

/** A place a part is heard from while it moves. The weights add up to one in power. */
export interface Copy { pos: Vec; gain: number; size: number }

const SMALL = new Set<Kind>(['lead', 'narration', 'bass', 'kick']);
const MAX_BIG = 3;
const BUCKET = 0.1;

interface Cand { part: string; t: number; dur: number; s: number; hi?: number; trigger: Trigger; score: number; small: boolean }

export class Plan {
  readonly events: Planned[] = [];
  private byPart = new Map<string, Planned[]>();
  /** How many candidates each trigger found before the scheduler thinned them. */
  readonly found = new Map<number, number>();

  constructor(parts: PlanPart[]) {
    if (parts.length < 2) return;
    const uses = new Map<string, Use[]>();
    const analyses = parts.map((p) => {
      const u = usesOf(p.role, p.name);
      uses.set(p.id, u);
      return new Analysis(p.id, p.name, p.role, u[0].kind, p.features);
    });
    const song = new Song(analyses);
    // Nothing moves unless the sound does: a move needs its own part to be playing while it happens.
    const sounding = new Map(analyses.map((a) => [a.id, (t: number, len: number) => {
      const i = a.index(t), j = Math.min(a.n, i + Math.max(1, Math.round(len * a.fps)));
      let peak = 0;
      for (let k = i; k < j; k++) peak = Math.max(peak, a.lvl[k]);
      return peak >= 0.06;
    }]));
    const cache = new Map<string, Ev[]>();
    const cands: Cand[] = [];

    for (const trig of TRIGGERS) {
      const who = analyses.filter((a) => trig.kind === 'all' || uses.get(a.id)!.some((u) => u.kind === trig.kind));
      if (!who.length) continue;
      const { pri = 0, ...rest } = trig.params;
      const add = (part: string, e: Ev) => {
        if (!(e.dur > 0) || e.t < 0 || !sounding.get(part)?.(e.t, Math.min(e.dur, 1.2))) return;
        const small = SMALL.has(uses.get(part)![0].kind);
        cands.push({ part, t: e.t, dur: e.dur, s: clamp(e.s), hi: e.hi, trigger: trig, score: clamp(e.s) + 0.15 * pri + (trig.level === 1 ? 0.05 : trig.level === 3 ? -0.05 : 0), small });
      };
      let n = 0;
      const song_ = SONG_DETECTORS[trig.detector];
      try {
        if (song_) {
          for (const e of song_(song, who, rest)) { add(e.part, e); n++; }
        } else if (DETECTORS[trig.detector]) {
          for (const a of who) {
            const use = uses.get(a.id)!.find((u) => u.kind === trig.kind);
            const params: Params = a.role === 'drums' && use ? { band: use.band, ...rest } : rest;
            const key = `${trig.detector}|${JSON.stringify(params)}|${a.id}`;
            let evs = cache.get(key);
            if (!evs) { evs = DETECTORS[trig.detector](a, params, song); cache.set(key, evs); }
            for (const e of evs) { add(a.id, e); n++; }
          }
        }
      } catch { /* a detector that fails costs its own moves and nothing else */ }
      this.found.set(trig.n, n);
    }
    this.schedule(cands, song.duration);
  }

  private schedule(cands: Cand[], duration: number) {
    cands.sort((a, b) => b.score - a.score || a.t - b.t);
    const taken = new Map<string, Planned[]>();
    const big = new Uint8Array(Math.ceil(duration / BUCKET) + 60);
    const perWindow = new Map<string, number>();
    for (const c of cands) {
      if (c.s < 0.25) continue;
      const move = MOVE_LIST[c.trigger.move];
      if (!move) continue;
      const dur = clamp(c.dur, move.min, move.max);
      const t = c.t;
      const list = taken.get(c.part) ?? [];
      const gap = c.small ? 0.5 : 0.2;
      if (list.some((e) => t < e.t + e.dur + gap && t + dur + gap > e.t)) continue;
      const win = `${c.part}|${Math.floor(t / 5)}`;
      if ((perWindow.get(win) ?? 0) >= (c.small ? 2 : 3)) continue;
      let amp = (0.35 + 0.65 * c.s) * (c.small ? 0.4 : 1);
      if (c.trigger.level === 3) amp *= 0.85;
      const isBig = move.size * amp >= 0.3;
      const a = Math.floor(t / BUCKET), b = Math.ceil((t + dur) / BUCKET);
      if (isBig) {
        let full = false;
        for (let k = a; k < b; k++) if (big[k] >= MAX_BIG) { full = true; break; }
        if (full) continue;
        for (let k = a; k < b; k++) big[k]++;
      }
      perWindow.set(win, (perWindow.get(win) ?? 0) + 1);
      const ev: Planned = { part: c.part, t, dur, move: move.key, trigger: c.trigger.n, amp: clamp(amp), big: isBig, hi: c.hi };
      list.push(ev);
      taken.set(c.part, list);
    }
    for (const [id, list] of taken) {
      list.sort((a, b) => a.t - b.t);
      this.byPart.set(id, list);
      this.events.push(...list);
    }
    this.events.sort((a, b) => a.t - b.t);
  }

  /** The move a part is making at a moment, and how far through it is. */
  active(part: string, t: number): { ev: Planned; u: number } | null {
    const list = this.byPart.get(part);
    if (!list) return null;
    let lo = 0, hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = list[mid];
      if (t < e.t) hi = mid - 1;
      else if (t >= e.t + e.dur) lo = mid + 1;
      else return { ev: e, u: (t - e.t) / e.dur };
    }
    return null;
  }

  /** Where a part is heard from at a moment. Null means at home, unmoved. */
  copies(part: string, t: number, home: Vec, listener: Vec): Copy[] | null {
    const a = this.active(part, t);
    if (!a) return null;
    return copiesFor(a.ev, a.u, home, listener);
  }
}

const smooth = (x: number) => { const v = clamp(x); return v * v * (3 - 2 * v); };
const STAGE_HOME = { x: 0, y: 0.34, z: -0.55 };

/** Turns one move, a way through the stage, into places in the room, round this part's own place. */
export function copiesFor(ev: Planned, u: number, home: Vec, listener: Vec): Copy[] {
  const move = MOVE_LIST[ev.move];
  const boxes: Box[] = move.at(u);
  let ax = home.x - listener.x, az = home.z - listener.z;
  const d0 = Math.hypot(ax, az) || 1;
  ax /= d0; az /= d0;
  const rx = -az, rz = ax;
  const reach = clamp(d0, 1.6, 5) / 0.55;
  const out: Copy[] = [];
  const weights: number[] = [];
  const place = (b: Box): Vec => {
    const dx = (b.x - STAGE_HOME.x) * ev.amp, dy = (b.y - STAGE_HOME.y) * ev.amp + (ev.hi === undefined ? 0 : (ev.hi - 0.5) * 0.16 * ev.amp), dz = (b.z - STAGE_HOME.z) * ev.amp;
    const lat = dx * 4.5, depth = dz * reach;
    let p: Vec = { x: home.x + rx * lat - ax * depth, y: home.y + dy * 3, z: home.z + rz * lat - az * depth };
    p = inRoom(p, 0.4);
    // Never right on top of the listener's head.
    const ex = p.x - listener.x, ez = p.z - listener.z, e = Math.hypot(ex, ez);
    if (e < 0.9) { const k = 0.9 / Math.max(e, 1e-3); p = { x: listener.x + (e < 1e-3 ? ax : ex) * k, y: p.y, z: listener.z + (e < 1e-3 ? az : ez) * k }; }
    return { x: clamp(p.x, ROOM.x0 + 0.4, ROOM.x1 - 0.4), y: p.y, z: clamp(p.z, ROOM.z0 + 0.4, ROOM.z1 - 0.4) };
  };
  if (move.seamless) return [{ pos: place(boxes[0]), gain: 1, size: boxes[0].s }];
  const c = smooth(u / 0.1) * smooth((1 - u) / 0.1);
  for (const b of boxes) { out.push({ pos: place(b), gain: 0, size: b.s }); weights.push(c * Math.max(0.15, b.o)); }
  if (c < 1) { out.push({ pos: home, gain: 0, size: 1 }); weights.push(1 - c); }
  const total = Math.sqrt(weights.reduce((s, w) => s + w * w, 0)) || 1;
  out.forEach((o, i) => { o.gain = weights[i] / total; });
  return out;
}
