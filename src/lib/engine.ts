import type { Clip, Vec } from './types';
import { singing, type Mix } from './priority';
import { ENVELOPE_RATE } from './analyse';
import { TONE, TONE_FILTERS } from './tone';
import { SPEAKERS, SPEED_OF_SOUND, airCutoff, dist, distanceGain, headward, images, speakerGains } from './acoustics';

export interface EnginePart {
  id: string; channels: Clip[][]; width: number; pos: Vec; duration: number;
  /** Left out, the part plays as it is. */
  mix?: Mix;
  envelope?: Float32Array;
}

const FADE = 0.06;
const TURN = 0.025;
const GAP = 0.09;
/** Changes are booked a little ahead: the clock read here runs slightly behind the sound being made. */
const LEAD = 0.025;

type Timer = { id: ReturnType<typeof setTimeout> };

/**
 * Runs `fn` once the sound itself has passed `time`. An ordinary timer can fire before a fade has been played,
 * and removing something mid fade would tick.
 */
function after(ctx: BaseAudioContext, time: number, fn: () => void): Timer {
  const timer: Timer = { id: 0 as unknown as Timer['id'] };
  const check = () => {
    const left = time - ctx.currentTime;
    if (left > 0 && ctx.state !== 'closed') timer.id = setTimeout(check, left * 1000 + 20);
    else fn();
  };
  timer.id = setTimeout(check, Math.max(0, time - ctx.currentTime) * 1000 + 20);
  return timer;
}

/** Sends one sound to a few of the fixed directions, and fades it across to others as it moves. */
class Spread {
  private sends = new Map<number, { gain: GainNode; going: Timer | null }>();
  constructor(private ctx: BaseAudioContext, private from: AudioNode, private to: AudioNode[]) {}

  set(targets: [number, number][]) {
    const now = this.ctx.currentTime;
    const wanted = new Set<number>();
    for (const [index, level] of targets) {
      if (level < 0.001) continue;
      wanted.add(index);
      let send = this.sends.get(index);
      if (!send) {
        const gain = this.ctx.createGain();
        gain.gain.value = now === 0 ? level : 0;
        this.from.connect(gain);
        gain.connect(this.to[index]);
        send = { gain, going: null };
        this.sends.set(index, send);
      }
      if (send.going) { clearTimeout(send.going.id); send.going = null; }
      if (now === 0) send.gain.gain.value = level;
      else send.gain.gain.setTargetAtTime(level, now + LEAD, TURN);
    }
    for (const [index, send] of this.sends) {
      if (wanted.has(index) || send.going) continue;
      if (now === 0) { this.remove(index); continue; }
      send.gain.gain.setTargetAtTime(0, now + LEAD, TURN);
      send.going = after(this.ctx, now + LEAD + TURN * 9, () => this.remove(index));
    }
  }

  private remove(index: number) {
    const send = this.sends.get(index);
    if (!send) return;
    if (send.going) clearTimeout(send.going.id);
    try { this.from.disconnect(send.gain); } catch { /* already gone */ }
    send.gain.disconnect();
    this.sends.delete(index);
  }

  close() {
    for (const index of [...this.sends.keys()]) this.remove(index);
  }
}

interface Voice { input: GainNode; level: GainNode; air: BiquadFilterNode; spread: Spread; live: AudioBufferSourceNode[]; duck: GainNode | null }
/** One echo off one surface. */
/** `rise` fades it in and `fall` fades it out, each booked once. A fade is never cut short and restarted, which ticks. */
interface Echo { delay: DelayNode; rise: GainNode; fall: GainNode; spread: Spread; from: Vec }
interface Part {
  spec: EnginePart;
  voices: Voice[];
  sum: GainNode;
  soften: BiquadFilterNode;
  walls: (Echo | null)[];
  moved: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** Where the part is heard from while it moves. Null means at home. */
  copies: { pos: Vec; gain: number }[] | null;
}

export class Engine {
  readonly ctx: BaseAudioContext;
  private master: GainNode;
  private roomSend: GainNode;
  private speakers: AudioNode[];
  private parts = new Map<string, Part>();
  private lead: Float32Array | null = null;
  private pos: Vec = { x: 0, y: 1.6, z: 0 };
  private yaw = 0;
  private startedAt = 0;
  private offset = 0;
  private clock: AudioScheduledSourceNode | null = null;
  playing = false;
  duration = 0;
  onEnded: (() => void) | null = null;

  constructor(ctx: BaseAudioContext, output: AudioNode = ctx.destination) {
    this.ctx = ctx;
    // A limiter with headroom in front of it, then a soft ceiling nothing can get through, so it never crackles.
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = softCeiling();
    ceiling.connect(output);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(ceiling);
    this.master = ctx.createGain();
    this.master.gain.value = 0.72;
    this.master.connect(limiter);

    const room = ctx.createConvolver();
    room.normalize = false;
    room.buffer = roomTail(ctx);
    this.roomSend = ctx.createGain();
    this.roomSend.gain.value = 0.09;
    this.roomSend.connect(room);
    room.connect(this.master);

    // The browser's 3D effect dulls the treble and swells the low end. These two put most of that back.
    const warmth = ctx.createBiquadFilter();
    warmth.type = 'peaking';
    warmth.frequency.value = 185;
    warmth.Q.value = 0.7;
    warmth.gain.value = -6.5;
    const clarity = ctx.createBiquadFilter();
    clarity.type = 'peaking';
    clarity.frequency.value = 8600;
    clarity.Q.value = 1.2;
    clarity.gain.value = 8;
    warmth.connect(clarity);
    clarity.connect(this.master);

    // The fixed directions. The browser's listener is left alone: turning your head is done in our own sums.
    // Each has its own small tone correction in front of it, so a sound off to the side or behind keeps its clarity.
    this.speakers = SPEAKERS.map((d, index) => {
      const p = ctx.createPanner();
      p.panningModel = 'HRTF';
      p.distanceModel = 'inverse';
      p.rolloffFactor = 0;
      if (p.positionX) {
        p.positionX.value = d.x * 2;
        p.positionY.value = d.y * 2;
        p.positionZ.value = d.z * 2;
      } else p.setPosition(d.x * 2, d.y * 2, d.z * 2);
      p.connect(warmth);
      const tone = TONE_FILTERS.flatMap((f, k) => {
        const gain = TONE[index]?.[k] ?? 0;
        if (Math.abs(gain) < 0.4) return [];
        const b = ctx.createBiquadFilter();
        b.type = f.type;
        b.frequency.value = f.hz;
        b.Q.value = f.q;
        b.gain.value = gain;
        return [b];
      });
      tone.forEach((b, k) => b.connect(tone[k + 1] ?? p));
      return tone[0] ?? p;
    });
  }

  private glide(param: AudioParam, value: number) {
    const now = this.ctx.currentTime;
    if (now === 0) param.value = value;
    else param.setTargetAtTime(value, now + LEAD, TURN);
  }

  /** Where you are and which way you face. Turning only turns your ears, the room stays put. */
  setListener(pos: Vec, yaw: number) {
    const moved = dist(pos, this.pos) > 0.001;
    const turned = yaw !== this.yaw;
    this.pos = { ...pos };
    this.yaw = yaw;
    for (const part of this.parts.values()) {
      if (moved) { this.placeVoices(part); this.echoes(part); }
      else if (turned) {
        this.placeVoices(part);
        for (const echo of part.walls) if (echo) this.aim(echo);
      }
    }
  }

  setParts(specs: EnginePart[]) {
    this.stopSources();
    this.playing = false;
    this.offset = 0;
    for (const p of this.parts.values()) {
      if (p.timer) clearTimeout(p.timer);
      p.walls.forEach((w) => w && this.drop(p, w));
      p.voices.forEach((v) => { v.spread.close(); v.input.disconnect(); v.level.disconnect(); v.air.disconnect(); });
      p.sum.disconnect();
      p.soften.disconnect();
    }
    this.parts.clear();
    this.duration = specs.reduce((m, s) => Math.max(m, s.duration), 0);
    this.lead = singing(specs.flatMap((s) => (s.mix?.lead && s.envelope ? [s.envelope] : [])));
    const ctx = this.ctx;
    for (const spec of specs) {
      const sum = ctx.createGain();
      sum.connect(this.roomSend);
      // Walls soak up some of the top end.
      const soften = ctx.createBiquadFilter();
      soften.type = 'lowpass';
      soften.frequency.value = 6000;
      soften.Q.value = 0.5;
      sum.connect(soften);
      const voices: Voice[] = spec.channels.map(() => {
        const input = ctx.createGain();
        const level = ctx.createGain();
        const air = ctx.createBiquadFilter();
        air.type = 'lowpass';
        air.Q.value = 0.5;
        input.connect(level);
        level.connect(air);
        input.connect(sum);
        return { input, level, air, spread: new Spread(ctx, air, this.speakers), live: [], duck: null };
      });
      // Two sides of a wide part are added together for the echoes, so turn that sum down.
      sum.gain.value = (spec.channels.length > 1 ? 0.6 : 1) * (spec.mix?.room ?? 1) * (spec.mix?.gain ?? 1);
      const part: Part = {
        spec: { ...spec, pos: { ...spec.pos } }, voices, sum, soften,
        // In a crowded room the ceiling echo cannot be picked out, so it is dropped to save work.
        walls: images(spec.pos).slice(0, specs.length > 10 ? 4 : 5).map((): Echo | null => null), moved: -1, timer: null, copies: null,
      };
      this.parts.set(spec.id, part);
      this.placeVoices(part);
      this.echoes(part);
    }
  }

  /** A part has turned out to be something else. Its ducking follows from the next time play starts. */
  setPartMix(id: string, mix: Mix) {
    const part = this.parts.get(id);
    if (!part) return;
    part.spec.mix = mix;
    this.lead = singing([...this.parts.values()].flatMap((p) => (p.spec.mix?.lead && p.spec.envelope ? [p.spec.envelope] : [])));
    this.glide(part.sum.gain, (part.voices.length > 1 ? 0.6 : 1) * mix.room * mix.gain);
    this.placeVoices(part);
  }

  setPartPosition(id: string, pos: Vec) {
    const part = this.parts.get(id);
    if (!part) return;
    part.spec.pos = { ...pos };
    this.placeVoices(part);
    // Echoes are redone at most eleven times a second, plus once after you let go.
    if (part.timer) return;
    const wait = Math.max(0, GAP - (this.ctx.currentTime - part.moved));
    if (wait === 0 || this.ctx.currentTime === 0) this.echoes(part);
    else part.timer = setTimeout(() => { part.timer = null; this.echoes(part); }, wait * 1000);
  }

  /** A part that is moving is heard from one place, or from several at once that share its loudness. */
  setPartCopies(id: string, copies: { pos: Vec; gain: number }[] | null) {
    const part = this.parts.get(id);
    if (!part || (!copies && !part.copies)) return;
    part.copies = copies;
    this.placeVoices(part);
  }

  private placeVoices(part: Part) {
    const { pos, width } = part.spec;
    const places = part.copies ?? [{ pos, gain: 1 }];
    part.voices.forEach((voice, i) => {
      const side = part.voices.length > 1 ? (i === 0 ? -0.5 : 0.5) * width : 0;
      const seen = places.map((c) => {
        const dx = c.pos.x - this.pos.x, dz = c.pos.z - this.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        const p = { x: c.pos.x + (-dz / len) * side, y: c.pos.y, z: c.pos.z + (dx / len) * side };
        const d = dist(p, this.pos);
        return { p, d, r: c.gain * distanceGain(d) };
      });
      const total = Math.sqrt(seen.reduce((sum, c) => sum + c.r * c.r, 0)) || 1e-6;
      if (seen.length === 1) {
        const c = seen[0];
        voice.spread.set(speakerGains(headward({ x: c.p.x - this.pos.x, y: c.p.y - this.pos.y, z: c.p.z - this.pos.z }, this.yaw)));
        this.glide(voice.level.gain, c.r * (part.spec.mix?.gain ?? 1));
        this.glide(voice.air.frequency, airCutoff(c.d));
        return;
      }
      // Several places: each lane gets the power from every place that reaches it.
      const lanes = new Map<number, number>();
      let far = 0;
      for (const c of seen) {
        const w = (c.r * c.r) / (total * total);
        far += w * c.d;
        for (const [lane, share] of speakerGains(headward({ x: c.p.x - this.pos.x, y: c.p.y - this.pos.y, z: c.p.z - this.pos.z }, this.yaw))) lanes.set(lane, (lanes.get(lane) ?? 0) + w * share * share);
      }
      voice.spread.set([...lanes].map(([lane, power]) => [lane, Math.sqrt(power)] as [number, number]));
      this.glide(voice.level.gain, total * (part.spec.mix?.gain ?? 1));
      this.glide(voice.air.frequency, airCutoff(far));
    });
  }

  /** Points an echo the right way for where your head is now. */
  private aim(echo: Echo) {
    // The two strongest directions are enough, scaled so the loudness stays the same.
    const shares = speakerGains(headward(echo.from, this.yaw)).sort((a, b) => b[1] - a[1]).slice(0, 2);
    const whole = Math.hypot(shares[0][1], shares[1][1]) || 1;
    echo.spread.set(shares.map(([index, share]) => [index, share / whole]));
  }

  private drop(part: Part, echo: Echo) {
    echo.spread.close();
    try { part.soften.disconnect(echo.delay); } catch { /* already gone */ }
    echo.delay.disconnect();
    echo.rise.disconnect();
    echo.fall.disconnect();
  }

  /**
   * A moved part gets new echo delays that fade in as the old ones fade out. Sliding a delay instead would bend
   * the pitch. A new delay is empty for a moment, so the fade waits for it. The old ones are then removed.
   */
  private echoes(part: Part) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const direct = dist(part.spec.pos, this.pos);
    const base = distanceGain(direct);
    images(part.spec.pos).slice(0, part.walls.length).forEach((image, i) => {
      const d = dist(image.pos, this.pos);
      const strength = image.strength * base * Math.min(1, direct / Math.max(d, 0.1) + 0.15);
      const wait = Math.max(0, (d - direct) / SPEED_OF_SOUND);
      const delay = ctx.createDelay(0.25);
      // The delay never changes once made, so reading it once a block is enough, and much cheaper.
      delay.delayTime.automationRate = 'k-rate';
      delay.delayTime.value = wait;
      const rise = ctx.createGain();
      const fall = ctx.createGain();
      part.soften.connect(delay);
      delay.connect(rise);
      rise.connect(fall);
      const echo: Echo = {
        delay, rise, fall, spread: new Spread(ctx, fall, this.speakers),
        from: { x: image.pos.x - this.pos.x, y: image.pos.y - this.pos.y, z: image.pos.z - this.pos.z },
      };
      this.aim(echo);
      const from = now + LEAD + wait;
      if (now === 0) rise.gain.value = strength;
      else {
        rise.gain.value = 0;
        rise.gain.setValueAtTime(0, from);
        rise.gain.linearRampToValueAtTime(strength, from + FADE);
      }
      const old = part.walls[i];
      part.walls[i] = echo;
      if (!old) return;
      if (now === 0) return this.drop(part, old);
      old.fall.gain.setValueAtTime(1, from);
      old.fall.gain.linearRampToValueAtTime(0, from + FADE);
      after(ctx, from + FADE + 0.02, () => this.drop(part, old));
    });
    part.moved = now;
  }

  get time(): number {
    if (!this.playing) return this.offset;
    return Math.min(this.duration, Math.max(this.offset, this.offset + this.ctx.currentTime - this.startedAt));
  }

  /** Every clip of every part is booked on the same audio clock, so the parts cannot drift apart. */
  play() {
    if (this.playing || !this.parts.size) return;
    if (this.offset >= this.duration - 0.05) this.offset = 0;
    const start = this.ctx.currentTime + 0.08;
    const from = this.offset;
    for (const part of this.parts.values()) {
      const duck = part.spec.mix?.duck ?? 0;
      // While the lead sings, the others step down. The whole song is already known, so it is booked in advance.
      const curve = duck && this.lead ? this.lead.slice(Math.floor(from * ENVELOPE_RATE)).map((on) => 1 - duck * on) : null;
      part.voices.forEach((voice, i) => {
        if (curve && curve.length > 1) {
          voice.duck = this.ctx.createGain();
          voice.duck.gain.value = curve[0];
          voice.duck.gain.setValueCurveAtTime(curve, start, (curve.length - 1) / ENVELOPE_RATE);
          voice.duck.connect(voice.input);
        }
        for (const clip of part.spec.channels[i]) {
          if (clip.start + clip.buffer.duration <= from) continue;
          const source = this.ctx.createBufferSource();
          source.buffer = clip.buffer;
          source.connect(voice.duck ?? voice.input);
          source.start(start + Math.max(0, clip.start - from), Math.max(0, from - clip.start));
          voice.live.push(source);
        }
      });
    }
    // A silent marker that ends when the song does.
    const end = this.ctx.createConstantSource();
    end.offset.value = 0;
    end.connect(this.master);
    end.start(start);
    end.stop(start + this.duration - from);
    end.onended = () => {
      if (this.clock !== end) return;
      this.stopSources();
      this.playing = false;
      this.offset = 0;
      this.onEnded?.();
    };
    this.clock = end;
    this.startedAt = start;
    this.playing = true;
  }

  private stopSources() {
    if (this.clock) {
      const c = this.clock;
      this.clock = null;
      try { c.stop(); } catch { /* already stopped */ }
      c.disconnect();
    }
    for (const part of this.parts.values()) {
      for (const voice of part.voices) {
        for (const s of voice.live) {
          try { s.stop(); } catch { /* already stopped */ }
          s.disconnect();
        }
        voice.live = [];
        voice.duck?.disconnect();
        voice.duck = null;
      }
    }
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.time;
    this.stopSources();
    this.playing = false;
  }

  seek(seconds: number) {
    const was = this.playing;
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, seconds));
    if (!was) return;
    // Skipping to the very end finishes the song, the same as playing to it.
    if (this.offset >= this.duration - 0.05) {
      this.offset = 0;
      this.onEnded?.();
    } else this.play();
  }
}

/** Leaves everything below 0.8 alone and rounds off what is above, never passing 0.95. */
function softCeiling() {
  return Float32Array.from({ length: 2049 }, (_, i) => {
    const x = (i - 1024) / 1024, a = Math.abs(x);
    return a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19));
  });
}

/** The room's soft tail: fading noise, different in each ear, made once. */
function roomTail(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.round(rate * 0.7);
  const buffer = ctx.createBuffer(2, length, rate);
  const pre = Math.round(rate * 0.025);
  let seed = 7;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let smooth = 0, energy = 0;
    for (let i = pre; i < length; i++) {
      smooth += 0.45 * (random() - smooth);
      data[i] = smooth * Math.exp(-(i - pre) / (rate * 0.1));
      energy += data[i] * data[i];
    }
    const k = 1 / Math.sqrt(energy);
    for (let i = pre; i < length; i++) data[i] *= k;
  }
  return buffer;
}
