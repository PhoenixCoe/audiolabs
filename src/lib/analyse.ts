import type { Clip } from './types';

export const ENVELOPE_RATE = 30;
const FRAME = 0.02;
/** Samples handled between pauses, a few hundredths of a second of work. */
const PIECE = 1 << 20;
/** A part that never gets louder than this is treated as not being in the song. About -50 dB. */
const SILENT = 0.0032;

export interface Prepared { channels: Clip[][]; envelope: Float32Array; duration: number; empty: boolean; bytes: number }

type MakeBuffer = (length: number, rate: number) => AudioBuffer;

/**
 * Turns one decoded part into what the player needs: only the stretches where it plays, in mono (or left and
 * right for wide things), and a small loudness track. All of this happens before play is pressed.
 */
export function prepare(input: Float32Array[], rate: number, wide: boolean, makeBuffer: MakeBuffer): Prepared {
  const steps = preparing(input, rate, wide, makeBuffer);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** The same work in small pieces, so the screen can redraw between them on a long song. */
export function* preparing(input: Float32Array[], rate: number, wide: boolean, makeBuffer: MakeBuffer): Generator<void, Prepared> {
  const length = input[0].length;
  const duration = length / rate;
  const stereo = wide && input.length > 1;
  let sides: Float32Array[];
  if (stereo) sides = [input[0], input[1]];
  else if (input.length === 1) sides = [input[0]];
  else {
    const mono = new Float32Array(length);
    for (let at = 0; at < length; at += PIECE) {
      for (let i = at, end = Math.min(length, at + PIECE); i < end; i++) mono[i] = (input[0][i] + input[1][i]) * 0.5;
      yield;
    }
    sides = [mono];
  }

  const step = Math.max(1, Math.round(rate * FRAME));
  const frames = Math.ceil(length / step);
  const rms = new Float32Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    const a = f * step, b = Math.min(length, a + step);
    let best = 0;
    for (const s of sides) {
      let sum = 0;
      for (let i = a; i < b; i++) sum += s[i] * s[i];
      best = Math.max(best, Math.sqrt(sum / Math.max(1, b - a)));
    }
    rms[f] = best;
    if (best > peak) peak = best;
    if (f % 250 === 249) yield;
  }

  const empty = peak < SILENT;
  const envelope = new Float32Array(Math.ceil(duration * ENVELOPE_RATE));
  const channels: Clip[][] = sides.map(() => []);
  if (empty) return { channels, envelope, duration, empty, bytes: 0 };

  const loud = [...rms].filter((x) => x > SILENT).sort((a, b) => a - b);
  const top = loud.length ? loud[Math.floor(loud.length * 0.95)] : peak;
  for (let i = 0; i < envelope.length; i++) {
    const f = Math.min(frames - 1, Math.floor(i / ENVELOPE_RATE / FRAME));
    envelope[i] = Math.min(1, rms[f] / top);
  }

  // Find where it plays. Keep a little before and after, so nothing is clipped off a note or its tail.
  const gate = Math.max(peak * 0.004, 0.0012);
  const before = Math.round(0.2 / FRAME), after = Math.round(0.5 / FRAME), join = Math.round(1 / FRAME);
  const spans: [number, number][] = [];
  for (let f = 0; f < frames; f++) {
    if (rms[f] <= gate) continue;
    const a = Math.max(0, f - before), b = Math.min(frames, f + 1 + after);
    const last = spans[spans.length - 1];
    if (last && a - last[1] <= join) last[1] = Math.max(last[1], b);
    else spans.push([a, b]);
  }

  let bytes = 0;
  const fade = Math.round(rate * 0.005);
  for (const [fa, fb] of spans) {
    const a = fa * step, b = Math.min(length, fb * step);
    sides.forEach((s, c) => {
      const buffer = makeBuffer(b - a, rate);
      const data = buffer.getChannelData(0);
      data.set(s.subarray(a, b));
      const n = Math.min(fade, data.length >> 1);
      for (let i = 0; i < n; i++) {
        if (a > 0) data[i] *= i / n;
        if (b < length) data[data.length - 1 - i] *= i / n;
      }
      channels[c].push({ start: a / rate, buffer });
      bytes += data.length * 4;
    });
    yield;
  }
  return { channels, envelope, duration, empty, bytes };
}
