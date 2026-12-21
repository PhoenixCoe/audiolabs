/** A short tune made in code, so the room can be heard before any song is split. */
export interface DemoPart { file: string; channels: Float32Array[] }

const BPM = 100;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS = 16;
const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
const hz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

export function makeDemo(rate: number): DemoPart[] {
  const length = Math.ceil((BARS * BAR + 1.5) * rate);
  let seed = 11;
  const noise = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;
  const track = (file: string, channels = 1): DemoPart => ({ file, channels: Array.from({ length: channels }, () => new Float32Array(length)) });
  const at = (bar: number, beat = 0) => Math.round((bar * BAR + beat * BEAT) * rate);
  const add = (data: Float32Array, start: number, seconds: number, fn: (t: number, i: number) => number) => {
    const n = Math.min(data.length - start, Math.round(seconds * rate));
    for (let i = 0; i < n; i++) data[start + i] += fn(i / rate, i);
  };

  const drums = track('drums', 2);
  for (let bar = 0; bar < BARS; bar++) {
    for (const beat of [0, 2, 2.5]) {
      let phase = 0;
      for (const side of [0, 1]) {
        phase = 0;
        add(drums.channels[side], at(bar, beat), 0.35, (t) => {
          phase += (2 * Math.PI * (45 + 90 * Math.exp(-t * 30))) / rate;
          return Math.sin(phase) * Math.exp(-t * 11) * (beat === 2.5 ? 0.25 : 0.5);
        });
      }
    }
    for (const beat of [1, 3]) {
      let last = 0;
      for (const side of [0, 1]) add(drums.channels[side], at(bar, beat), 0.2, (t) => { const n = noise(); const hp = n - last; last = n; return (hp * 0.5 + Math.sin(2 * Math.PI * 190 * t) * 0.4) * Math.exp(-t * 22) * 0.4; });
    }
    for (let e = 0; e < 8; e++) {
      let last = 0;
      add(drums.channels[e % 2], at(bar, e / 2), 0.05, (t) => { const n = noise(); const hp = n - last; last = n; return hp * Math.exp(-t * 90) * 0.16; });
    }
  }

  const bass = track('bass');
  for (let bar = 0; bar < BARS; bar++) {
    const root = hz(CHORDS[bar % 4][0] - 24);
    for (let e = 0; e < 8; e++) {
      let low = 0;
      add(bass.channels[0], at(bar, e / 2), BEAT / 2, (t) => {
        const saw = 2 * ((t * root) % 1) - 1;
        low += 0.09 * (saw - low);
        return (low * 0.5 + Math.sin(2 * Math.PI * root * t) * 0.35) * Math.min(1, t * 200) * Math.exp(-t * 3) * 0.5;
      });
    }
  }

  const pluck = (data: Float32Array, start: number, note: number, gain: number) => {
    const size = Math.round(rate / hz(note));
    const ring = Float32Array.from({ length: size }, () => noise());
    add(data, start, 1.1, (t, i) => {
      const a = i % size;
      const out = ring[a];
      ring[a] = 0.4975 * (ring[a] + ring[(i + 1) % size]);
      return out * gain * Math.min(1, (1.1 - t) * 8);
    });
  };
  const key = (data: Float32Array, start: number, note: number, gain: number, seconds = 1.0) => {
    const f = hz(note);
    add(data, start, seconds, (t) => {
      let s = 0;
      for (let h = 1; h <= 5; h++) s += (Math.sin(2 * Math.PI * f * h * t) / Math.pow(h, 1.6)) * Math.exp(-t * (1.6 + h));
      return s * gain * Math.min(1, t * 300) * Math.min(1, (seconds - t) * 20);
    });
  };

  // Call and response: the guitar asks in bars 5 and 7, the piano answers in 6 and 8, and again at 13 to 16.
  const guitar = track('guitar');
  const piano = track('piano', 2);
  const call = [[0, 69], [0.5, 72], [1, 76], [2, 74], [2.5, 72], [3, 69]];
  const answer = [[0, 76], [0.75, 74], [1.5, 72], [2, 69], [3, 67]];
  for (const bar of [4, 6, 12, 14]) for (const [beat, note] of call) pluck(guitar.channels[0], at(bar, beat), note, 0.32);
  for (const bar of [5, 7, 13, 15]) for (const [beat, note] of answer) { key(piano.channels[0], at(bar, beat), note, 0.3); key(piano.channels[1], at(bar, beat) + 90, note, 0.26); }
  for (let bar = 8; bar < 12; bar++) for (const beat of [1, 3]) CHORDS[bar % 4].forEach((n, i) => pluck(guitar.channels[0], at(bar, beat) + i * 600, n + 12, 0.12));
  for (let bar = 0; bar < 4; bar++) CHORDS[bar % 4].forEach((n, i) => { key(piano.channels[i % 2], at(bar), n, 0.14, 2.2); });

  const vocals = track('vocals');
  const tune = [[0, 2, 69], [2, 1, 72], [3, 1, 71], [4, 3, 72], [7, 1, 69], [8, 2, 67], [10, 2, 72], [12, 4, 71]];
  const sing = (bar: number) => {
    for (const [beat, beats, note] of tune) {
      const seconds = beats * BEAT * 0.95;
      const f = hz(note);
      let phase = 0;
      const bands = [bandpass(rate, 750, 5), bandpass(rate, 1150, 7)];
      add(vocals.channels[0], at(bar, beat), seconds, (t) => {
        phase = (phase + (f * (1 + 0.012 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t * 2))) / rate) % 1;
        const saw = 2 * phase - 1;
        return (bands[0](saw) * 0.9 + bands[1](saw) * 0.6) * Math.min(1, t * 25) * Math.min(1, (seconds - t) * 12) * 0.75;
      });
    }
  };
  sing(0);
  sing(8);

  const strings = track('strings', 2);
  for (let bar = 8; bar < 16; bar++) {
    CHORDS[bar % 4].forEach((n) => {
      [0, 1].forEach((side) => {
        const f = hz(n + 12) * (side ? 1.004 : 0.996);
        let low = 0;
        add(strings.channels[side], at(bar), BAR, (t) => {
          low += 0.16 * (2 * ((t * f) % 1) - 1 - low);
          return low * Math.min(1, t * 2.5) * Math.min(1, (BAR - t) * 4) * 0.07;
        });
      });
    });
  }

  const shaker = track('percussion');
  for (let bar = 8; bar < 16; bar++) {
    for (let s = 0; s < 16; s++) {
      let last = 0;
      add(shaker.channels[0], at(bar, s / 4), 0.07, (t) => { const n = noise(); const hp = n - last; last = n; return hp * Math.sin(Math.min(Math.PI, t * 45)) * (s % 4 === 2 ? 0.16 : 0.08); });
    }
  }

  return [vocals, bass, drums, guitar, piano, strings, shaker];
}

function bandpass(rate: number, f: number, q: number) {
  const w = (2 * Math.PI * f) / rate, alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  const b0 = alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => {
    const y = b0 * x - b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}
