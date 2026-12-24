import { stretches, type Analysis, type Ev } from './analysis';
import { clamp, def, g, over } from './events';

/** Sound effects have no notes to follow, so they are told apart by texture, level and how they change. */

/** A sudden, loud, broad crash that rings on: an explosion. */
def('boom', (a) => {
  const out: Ev[] = [];
  for (const o of a.onsets('flux')) {
    if (o.s < 0.85 || o.level < 0.7) continue;
    if (a.mean(a.f.flat, o.i, o.i + 4) < 0.15 || a.mean(a.f.cent, o.i, o.i + 4) > 3500 || a.decay(o, 4) < 0.35) continue;
    out.push({ t: o.t, dur: 2, s: clamp(0.6 + o.level * 0.4) });
  }
  return out;
});

/** A long low rumble that swells and falls unevenly. */
def('rumble', (a) => stretches(a, (i) => a.lvl[i] > 0.15 && a.f.cent[i] > 0 && a.f.cent[i] < 1100 && a.f.flat[i] > 0.2, 1.5, 0.3)
  .filter(([x, y]) => (y - x) / a.fps < 12 && a.mean(a.f.amDepth, x, y) > 0.2).map(([x, y]) => ({ ...over(a, x, y, clamp(a.peak(x, y))), dur: clamp((y - x) / a.fps, 1.5, 4) })));

/** Steady noise with no hits in it. */
def('windy', (a) => stretches(a, (i) => a.lvl[i] > 0.1 && a.lvl[i] < 0.8 && a.f.flat[i] > 0.4 && a.f.cent[i] > 250 && a.f.cent[i] < 2600, 3, 0.4)
  .filter(([x, y]) => a.onsets('flux').filter((o) => o.i >= x && o.i < y).length / ((y - x) / a.fps) < 0.7).map(([x, y]) => ({ ...over(a, x, y, 0.5), dur: clamp((y - x) / a.fps, 2, 4) })));

/** Bright, steady hiss that patters: rain. */
def('rainy', (a) => stretches(a, (i) => a.lvl[i] > 0.1 && a.f.flat[i] > 0.4 && a.f.cent[i] >= 2400, 3, 0.4)
  .filter(([x, y]) => a.mean(a.f.amDepth, x, y) > 0.12).map(([x, y]) => ({ ...over(a, x, y, 0.45), dur: clamp((y - x) / a.fps, 2, 4) })));

/** Something that comes up out of the distance and goes away again, getting darker as it leaves. */
def('passBy', (a) => {
  const out: Ev[] = [];
  for (const [x, y] of stretches(a, (i) => a.lvl[i] > 0.06, 2, 0.4)) {
    const secs = (y - x) / a.fps;
    if (secs > 14) continue;
    let top = x;
    for (let i = x; i < y; i++) if (a.lvl[i] > a.lvl[top]) top = i;
    const pos = (top - x) / (y - x);
    if (pos < 0.25 || pos > 0.75 || a.lvl[top] < Math.max(0.05, a.mean(a.lvl, x, x + 4)) * 2.5 || a.lvl[top] < Math.max(0.05, a.mean(a.lvl, y - 4, y)) * 2.5) continue;
    out.push({ ...over(a, x, y, clamp(a.lvl[top])), dur: clamp(secs, 2, 4) });
  }
  return out;
});

/** Steadily rising low roar. */
def('rocket', (a) => {
  const out: Ev[] = [];
  const w = Math.round(3 * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps / 2)) {
    if (a.mean(a.f.flat, i, i + w) < 0.25 || a.mean(a.f.cent, i, i + w) > 1800) continue;
    const l0 = a.mean(a.lvl, i, i + 6), l1 = a.mean(a.lvl, i + w - 6, i + w);
    if (l1 >= Math.max(0.1, l0) * 3) { out.push({ ...over(a, i, i + w, clamp(l1)), dur: 4 }); i += w; }
  }
  return out;
});

/** A steady mechanical sound: noisy, low and mid, with a regular chatter. */
def('machine', (a) => stretches(a, (i) => a.lvl[i] > 0.15 && a.f.cent[i] < 2200 && a.f.flat[i] > 0.15 && a.f.amRate[i] >= 2.5 && a.f.amRate[i] <= 14, 3, 0.4)
  .map(([x, y]) => ({ ...over(a, x, y, 0.5), dur: clamp((y - x) / a.fps, 2, 4) })));

/** A thump and a smaller thump close behind it, then a rest. */
def('heartbeat', (a) => {
  const on = a.onsets('flux').filter((o) => a.mean(a.f.cent, o.i, o.i + 3) < 900), out: Ev[] = [];
  for (let k = 0; k + 5 < on.length; k++) {
    const pairs = [0, 2, 4].map((i) => on[k + i + 1].t - on[k + i].t);
    const beats = [0, 2].map((i) => on[k + i + 2].t - on[k + i].t);
    if (pairs.every((d) => d >= 0.12 && d <= 0.45) && beats.every((d) => d >= 0.55 && d <= 1.5) && on[k + 1].s <= on[k].s * 1.1) { out.push({ t: on[k].t, dur: clamp(on[k + 5].t - on[k].t, 1.5, 3), s: 0.5 }); k += 5; }
  }
  return out;
});

/** Broad noise that swells up to a plateau: a crowd. */
def('crowd', (a) => stretches(a, (i) => a.lvl[i] > 0.15 && a.f.flat[i] > 0.28 && a.f.cent[i] > 700 && a.f.cent[i] < 4000, 1.5, 0.3)
  .filter(([x, y]) => (y - x) / a.fps < 10 && a.mean(a.lvl, x + 12, x + 24) > Math.max(0.05, a.mean(a.lvl, x, x + 4)) * 1.8).map(([x, y]) => ({ ...over(a, x, y, 0.55), dur: clamp((y - x) / a.fps, 1.5, 4) })));

/** A pitch that goes up and down, round and round. */
def('siren', (a, p) => {
  const out: Ev[] = [];
  const w = Math.round(g(p, 'window', 5) * a.fps);
  for (let i = 0; i + w < a.n; i += Math.round(a.fps)) {
    const seq: number[] = [];
    for (let k = i; k < i + w; k++) if (a.f.pitch[k] > 0 && a.f.clar[k] > 0.4) seq.push(a.f.pitch[k]);
    if (seq.length < w * 0.6) continue;
    const lo = Math.min(...seq), hi = Math.max(...seq);
    if (hi - lo < 4) continue;
    const mid = (hi + lo) / 2;
    let turns = 0, up = seq[0] > mid;
    for (const v of seq) { if (up && v < mid - (hi - lo) * 0.2) { up = false; turns++; } else if (!up && v > mid + (hi - lo) * 0.2) { up = true; turns++; } }
    if (turns >= 3) { out.push({ ...a.ev(i, i + w, 0.5), dur: 3 }); i += w; }
  }
  return out;
});
