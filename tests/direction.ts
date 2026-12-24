import { Engine } from '../src/lib/engine';
import { prepare } from '../src/lib/analyse';
import { SEATS } from '../src/lib/layout';
import { bandPower } from './spectrum';

const RATE = 48000;
/** Edges of the bands the treble is judged in, in Hz. */
export const BANDS = [200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];

function noise(seconds: number) {
  const d = new Float32Array(Math.round(seconds * RATE));
  let s = 11;
  for (let i = 0; i < d.length; i++) d[i] = (((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1) * 0.25;
  return d;
}

/** One noise burst at a bearing (0 is straight ahead, positive to your right, 180 behind), 2.5 m away at ear height. */
async function at(bearing: number, elevation = 0) {
  const me = SEATS.band, a = (bearing * Math.PI) / 180, r = 2.5, e = (elevation * Math.PI) / 180;
  const pos = { x: me.x + Math.sin(a) * r * Math.cos(e), y: me.y + Math.sin(e) * r, z: me.z - Math.cos(a) * r * Math.cos(e) };
  const ctx = new OfflineAudioContext(2, RATE * 3, RATE);
  const engine = new Engine(ctx);
  engine.setListener(me, 0);
  const ready = prepare([noise(2.5)], RATE, false, (n, rate) => ctx.createBuffer(1, n, rate));
  engine.setParts([{ id: 'p', channels: ready.channels, width: 0, pos, duration: ready.duration }]);
  engine.play();
  const out = await ctx.startRendering();
  const [l, rr] = [bandPower(out.getChannelData(0), RATE, BANDS), bandPower(out.getChannelData(1), RATE, BANDS)];
  return l.map((v, i) => v + rr[i]);
}

/** Each band's level against what the same band does straight ahead on the level, in decibels, for each bearing. */
async function byDirection(bearings: number[], elevation = 0) {
  const front = await at(0, 0);
  const table: Record<string, number[]> = {};
  for (const b of bearings) {
    const p = await at(b, elevation);
    table[String(b)] = p.map((v, i) => 10 * Math.log10(v / front[i]));
  }
  return table;
}

declare global { interface Window { byDirection: typeof byDirection; BANDS: number[] } }
window.byDirection = byDirection;
window.BANDS = BANDS;
