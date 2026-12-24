import assert from 'node:assert/strict';
import { makeDemo } from '../src/lib/demo';
import { features } from '../src/lib/features';
import { roleFromName } from '../src/lib/roles';
import { Plan, copiesFor } from '../src/lib/plan';
import { TRIGGERS } from '../src/lib/triggers';
import { MOVE_LIST } from '../src/lib/moves';
import { DETECTORS } from '../src/lib/events';
import { SONG_DETECTORS } from '../src/lib/cross';
import { ROOM, dist } from '../src/lib/acoustics';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('  ok', name); };

test('every trigger has a detector and a move, and the counts are 379 and 71', () => {
  assert.equal(TRIGGERS.length, 379);
  assert.equal(Object.keys(MOVE_LIST).length, 71);
  assert.deepEqual(TRIGGERS.map((t) => t.n), TRIGGERS.map((_, i) => i + 1));
  for (const t of TRIGGERS) {
    assert.ok(DETECTORS[t.detector] || SONG_DETECTORS[t.detector], `detector ${t.detector} for ${t.n}`);
    assert.ok(MOVE_LIST[t.move], `move ${t.move} for ${t.n}`);
  }
});

const rate = 22050;
const demo = makeDemo(rate);
const t0 = performance.now();
const parts = demo.map((d, i) => {
  const { role, label } = roleFromName(d.file);
  const pitched = !['drums', 'kick', 'snare', 'toms', 'hats', 'cymbals'].includes(role);
  return { id: `p${i}`, name: label, role, features: features(d.channels, rate, pitched) };
});
const t1 = performance.now();
const plan = new Plan(parts);
const t2 = performance.now();
console.log(`  listening ${(t1 - t0).toFixed(0)} ms, planning ${(t2 - t1).toFixed(0)} ms, ${plan.events.length} moves in ${(demo[0].channels[0].length / rate).toFixed(0)} s`);

test('the demo song gets moves, from many triggers', () => {
  assert.ok(plan.events.length > 15, `${plan.events.length} moves`);
  const used = new Set(plan.events.map((e) => e.trigger));
  assert.ok(used.size >= 8, `${used.size} different triggers`);
});

test('a part never does two moves at once', () => {
  for (const p of parts) {
    const mine = plan.events.filter((e) => e.part === p.id).sort((a, b) => a.t - b.t);
    for (let i = 1; i < mine.length; i++) assert.ok(mine[i].t >= mine[i - 1].t + mine[i - 1].dur - 1e-9, `${p.name} overlaps at ${mine[i].t}`);
  }
});

test('never more than three big moves at the same moment', () => {
  const big = plan.events.filter((e) => e.big);
  for (let t = 0; t < 400; t += 0.05) assert.ok(big.filter((e) => t >= e.t && t < e.t + e.dur).length <= 3, `at ${t}`);
});

test('nothing moves in a silent part', () => {
  for (const e of plan.events) {
    const p = parts.find((x) => x.id === e.part)!;
    const f = p.features;
    const i = Math.min(f.n - 1, Math.max(0, Math.round((e.t + e.dur / 2 - f.t0) * f.fps)));
    let loud = 0;
    for (let k = Math.max(0, Math.round(i - f.fps * 2)); k < Math.min(f.n, Math.round(i + f.fps * 2)); k++) loud = Math.max(loud, f.rms[k] / f.top);
    assert.ok(loud > 0.03, `${p.name} moves at ${e.t.toFixed(1)} s with nothing playing`);
  }
});

test('every move stays in the room, away from the listener, and ends at home', () => {
  const listener = { x: 0, y: 1.2, z: 1.5 };
  const home = { x: 1.5, y: 1.0, z: -2.5 };
  for (const key of Object.keys(MOVE_LIST)) {
    const ev = { part: 'x', t: 0, dur: 2, move: key, trigger: 0, amp: 1, big: false };
    for (let k = 0; k <= 40; k++) {
      const cs = copiesFor(ev, k / 40, home, listener);
      let power = 0;
      for (const c of cs) {
        power += c.gain * c.gain;
        assert.ok(c.pos.x >= ROOM.x0 && c.pos.x <= ROOM.x1 && c.pos.z >= ROOM.z0 && c.pos.z <= ROOM.z1 && c.pos.y >= 0 && c.pos.y <= ROOM.h, `${key} out of the room at ${k}`);
        assert.ok(dist(c.pos, listener) >= 0.85, `${key} on the listener at ${k}`);
      }
      assert.ok(Math.abs(power - 1) < 1e-6, `${key} power ${power}`);
    }
    const end = copiesFor(ev, 0.999, home, listener);
    const heard = end.reduce((s, c) => s + c.gain * c.gain * dist(c.pos, home), 0);
    assert.ok(heard < 0.25, `${key} does not end at home (${heard.toFixed(2)})`);
  }
});

test('silence and one-part songs give no moves', () => {
  const quiet = { ...parts[0], features: features([new Float32Array(rate * 10)], rate, true) };
  assert.equal(new Plan([quiet]).events.length, 0);
  assert.equal(new Plan([quiet, { ...quiet, id: 'b' }]).events.length, 0);
});

console.log(`${passed} plan checks passed`);
