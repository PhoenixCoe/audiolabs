import { Engine, type EnginePart } from '../src/lib/engine';
import { prepare } from '../src/lib/analyse';
import { SEATS } from '../src/lib/layout';
import type { Vec } from '../src/lib/types';
import { bandPower } from './spectrum';

const RATE = 48000;

function noise(seconds: number, seed = 3, level = 0.25) {
  const d = new Float32Array(Math.round(seconds * RATE));
  let s = seed;
  for (let i = 0; i < d.length; i++) d[i] = (((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1) * level;
  return d;
}

interface Spec { pos: Vec; data: Float32Array; width?: number; right?: Float32Array }

/** Plays parts through the real engine into memory and gives back what would reach your ears. */
async function render(specs: Spec[], opts: { seconds: number; yaw?: number; seek?: number; listener?: Vec; copies?: { pos: Vec; gain: number }[] }) {
  const ctx = new OfflineAudioContext(2, Math.round(opts.seconds * RATE), RATE);
  const engine = new Engine(ctx);
  engine.setListener(opts.listener ?? SEATS.band, ((opts.yaw ?? 0) * Math.PI) / 180);
  const parts: EnginePart[] = specs.map((s, i) => {
    const input = s.right ? [s.data, s.right] : [s.data];
    const ready = prepare(input, RATE, !!s.right, (n, r) => ctx.createBuffer(1, n, r));
    return { id: `p${i}`, channels: ready.channels, width: s.width ?? 0, pos: s.pos, duration: ready.duration };
  });
  engine.setParts(parts);
  if (opts.copies) engine.setPartCopies('p0', opts.copies);
  if (opts.seek) engine.seek(opts.seek);
  engine.play();
  const out = await ctx.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}

const rms = (d: Float32Array, a = 0, b = d.length) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); };
const db = (x: number) => 20 * Math.log10(x + 1e-12);
/** Energy of the fast changes, as a stand-in for treble. */
const bright = (d: Float32Array) => { let s = 0; for (let i = 1; i < d.length; i++) s += (d[i] - d[i - 1]) ** 2; return Math.sqrt(s / d.length) / rms(d); };
const onset = (d: Float32Array, over = 0.01) => { for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > over) return i / RATE; return -1; };

async function measure() {
  const me = SEATS.band;
  const at = (x: number, z: number, y = me.y) => ({ x: me.x + x, y, z: me.z + z });
  const one = async (pos: Vec, yaw = 0) => {
    const [l, r] = await render([{ pos, data: noise(1.5) }], { seconds: 2, yaw });
    return { l: db(rms(l, RATE / 2, RATE)), r: db(rms(r, RATE / 2, RATE)), bl: bright(l.subarray(RATE / 2, RATE)) };
  };
  const res: Record<string, unknown> = {};
  res.left = await one(at(-2.5, 0));
  res.right = await one(at(2.5, 0));
  res.ahead = await one(at(0, -2.5));
  res.behind = await one(at(0, 2.5));
  res.aheadTurnedRight = await one(at(0, -2.5), 90);
  res.near = await one(at(0, -1.2));
  res.far = await one(at(0, -5.5));

  // Clarity: how much of the 2 to 5 kHz range, where voices get their words, a part keeps from each direction.
  const clarity = async (pos: Vec) => {
    const [l, r] = await render([{ pos, data: noise(2.5) }], { seconds: 3 });
    const [a] = bandPower(l, RATE, [2000, 5000]), [b] = bandPower(r, RATE, [2000, 5000]);
    return 10 * Math.log10(a + b);
  };
  const front = await clarity(at(0, -2.5));
  const around = (deg: number) => clarity(at(Math.sin((deg * Math.PI) / 180) * 2.5, -Math.cos((deg * Math.PI) / 180) * 2.5));
  res.clarity = { side: (await around(90)) - front, behindSide: (await around(135)) - front, behind: (await around(180)) - front };

  // Timing: a click two seconds in must come out at the same moment whether or not silence was cut before it.
  const click = (leadingSound: boolean) => {
    const d = new Float32Array(RATE * 3);
    if (leadingSound) d.set(noise(1.95, 5, 0.01), 0);
    for (let i = 0; i < 200; i++) d[RATE * 2 + i] = 0.8 * (i % 2 ? -1 : 1);
    return d;
  };
  const clickAt = async (data: Float32Array, seek = 0) => {
    const [l] = await render([{ pos: at(0, -2), data }], { seconds: 3, seek });
    return onset(l.map((v, i) => (i < (1.99 - seek) * RATE ? 0 : v)) as Float32Array, 0.03);
  };
  res.clickCut = await clickAt(click(false));
  res.clickWhole = await clickAt(click(true));
  res.clickSeek = (await clickAt(click(false), 1.0)) + 1.0;

  // Loud worst case: 16 parts, all at once, must not clip.
  const many = Array.from({ length: 16 }, (_, i) => ({ pos: at(Math.sin(i) * 3, Math.cos(i) * 3), data: noise(3, 100 + i, 0.5) }));
  const [l, r] = await render(many, { seconds: 3.5 });
  let peak = 0;
  for (const d of [l, r]) for (const v of d) peak = Math.max(peak, Math.abs(v));
  res.peak = peak;

  // Moving a part, and turning your head, while it plays must not click. A click shows as a sharp bend in a smooth tone.
  const moving = async (act: (engine: Engine, k: number) => void) => {
    const ctx = new OfflineAudioContext(2, RATE * 3, RATE);
    const engine = new Engine(ctx);
    engine.setListener(me, 0);
    const tone = Float32Array.from({ length: RATE * 3 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
    const ready = prepare([tone], RATE, false, (n, r) => ctx.createBuffer(1, n, r));
    engine.setParts([{ id: 'p0', channels: ready.channels, width: 0, pos: at(0, -2.5), duration: 3 }]);
    engine.play();
    for (let k = 1; k <= 18; k++) void ctx.suspend(0.8 + k * 0.1).then(() => { act(engine, k); void ctx.resume(); });
    const out = await ctx.startRendering();
    // Compare each sharp bend with how loud the tone is right there. A smooth tone scores 1, however loud it gets.
    const smooth = ((2 * Math.PI * 220) / RATE) ** 2;
    let worst = 0;
    for (const c of [0, 1]) {
      const d = out.getChannelData(c);
      for (let at = Math.round(0.4 * RATE); at + 240 < 2.8 * RATE; at += 240) {
        let loud = 0, sharp = 0;
        for (let i = at - 120; i < at + 360; i++) loud = Math.max(loud, Math.abs(d[i]));
        for (let i = at; i < at + 240; i++) sharp = Math.max(sharp, Math.abs(d[i] - 2 * d[i - 1] + d[i - 2]));
        if (loud > 0.01) worst = Math.max(worst, sharp / (loud * smooth));
      }
    }
    return worst;
  };
  res.moveClick = await moving((engine, k) => engine.setPartPosition('p0', at(-3 + k * 0.3, -2.5 + k * 0.2)));
  res.turnClick = await moving((engine, k) => engine.setListener(me, (k * 9 * Math.PI) / 180));

  // Speed: a busy song, 8 single parts and 8 wide ones.
  const busy: Spec[] = Array.from({ length: 16 }, (_, i) => ({
    pos: at(Math.sin(i) * 3, Math.cos(i) * 3), data: noise(20, 200 + i, 0.05),
    ...(i % 2 ? { right: noise(20, 300 + i, 0.05), width: 1.5 } : {}),
  }));
  const began = performance.now();
  await render(busy, { seconds: 20 });
  res.busySeconds = (performance.now() - began) / 1000;
  // A normal split song: six parts, three of them wide.
  const again = performance.now();
  await render(busy.slice(0, 6), { seconds: 20 });
  res.usualSeconds = (performance.now() - again) / 1000;
  return res;
}

/**
 * The same checks on a live audio clock, moving as often as a mouse drag does. This is how the app is really used,
 * so timers and clock lag are part of it.
 */
async function live() {
  const ctx = new AudioContext({ sampleRate: RATE });
  const code = `registerProcessor('tape', class extends AudioWorkletProcessor { process(inputs) { const i = inputs[0]; if (i.length) this.port.postMessage([i[0].slice(), (i[1] || i[0]).slice()]); return true; } });`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  const tape = new AudioWorkletNode(ctx, 'tape', { numberOfOutputs: 1, outputChannelCount: [2] });
  const heard: Float32Array[][] = [[], []];
  tape.port.onmessage = (e) => { heard[0].push(e.data[0]); heard[1].push(e.data[1]); };
  tape.connect(ctx.destination);
  const engine = new Engine(ctx, tape);
  const me = SEATS.band;
  engine.setListener(me, 0);
  const tone = Float32Array.from({ length: RATE * 8 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE));
  const ready = prepare([tone], RATE, false, (n, r) => ctx.createBuffer(1, n, r));
  engine.setParts([{ id: 'p0', channels: ready.channels, width: 0, pos: { x: 0, y: me.y, z: me.z - 2.5 }, duration: 8 }]);
  await ctx.resume();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  engine.play();
  await wait(1200);
  const from = heard[0].length;
  // Two seconds of dragging in a circle round you, then two seconds of turning your head.
  for (let k = 0; k < 125; k++) {
    const a = (k / 125) * Math.PI * 2;
    engine.setPartPosition('p0', { x: me.x + Math.sin(a) * 2.5, y: me.y, z: me.z - Math.cos(a) * 2.5 });
    await wait(16);
  }
  for (let k = 0; k < 40; k++) { engine.setListener(me, Math.sin(k / 6) * 1.5); await wait(50); }
  await wait(400);
  await ctx.close();
  const smooth = ((2 * Math.PI * 220) / RATE) ** 2;
  let worst = 0, ticks = 0;
  for (const side of heard) {
    const d = new Float32Array(side.length * 128);
    side.forEach((block, i) => d.set(block, i * 128));
    for (let at = from * 128; at + 360 < d.length; at += 240) {
      let loud = 0, sharp = 0;
      for (let i = at - 120; i < at + 360; i++) loud = Math.max(loud, Math.abs(d[i]));
      for (let i = at; i < at + 240; i++) sharp = Math.max(sharp, Math.abs(d[i] - 2 * d[i - 1] + d[i - 2]));
      if (loud < 0.01) continue;
      worst = Math.max(worst, sharp / (loud * smooth));
      if (sharp / (loud * smooth) > 3) ticks++;
    }
  }
  return { worst, ticks, seconds: (heard[0].length * 128) / RATE };
}

/** A part that moves is heard from where it has moved to, and splitting it does not change how loud it is. */
async function moved() {
  const me = SEATS.band;
  const at = (x: number, z: number) => ({ x: me.x + x, y: me.y, z: me.z + z });
  const data = noise(2, 11);
  const heard = async (copies?: { pos: Vec; gain: number }[]) => {
    const [l, r] = await render([{ pos: at(0, -3), data }], { seconds: 2, copies });
    return { l: db(rms(l, 20000, 80000)), r: db(rms(r, 20000, 80000)) };
  };
  const home = await heard();
  const right = await heard([{ pos: at(3, -1.5), gain: 1 }]);
  const left = await heard([{ pos: at(-3, -1.5), gain: 1 }]);
  const h = Math.SQRT1_2;
  const split = await heard([{ pos: at(-3, -1.5), gain: h }, { pos: at(3, -1.5), gain: h }]);
  const one = await heard([{ pos: at(3, -1.5), gain: 1 }]);
  return { home, right, left, split, one };
}

Object.assign(window, { measure, live, moved });
