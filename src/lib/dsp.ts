/** Small signal tools for the movement analysis. Nothing here touches the audio clock. */

/** A fast Fourier transform of one fixed size, with its tables made once. */
export class FFT {
  readonly size: number;
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;
  readonly re: Float64Array;
  readonly im: Float64Array;

  constructor(size: number) {
    this.size = size;
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
    this.rev = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
  }

  /** Transforms what is in `re` (real input, `im` is cleared first) in place. */
  run() {
    const { size, re, im, rev, cos, sin } = this;
    im.fill(0);
    for (let i = 0; i < size; i++) {
      const j = rev[i];
      if (j > i) { const t = re[i]; re[i] = re[j]; re[j] = t; }
    }
    for (let half = 1; half < size; half <<= 1) {
      const step = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = start + k, b = a + half;
          const c = cos[k * step], s = sin[k * step];
          const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

export const hann = (size: number) => Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));

/**
 * Brings one or two channels down to about 16 000 samples a second, as a single mix. A triangle over two steps is
 * a much better filter than a plain average, for very little extra work, and it keeps the sound that would fold
 * back down as noise out of the results.
 */
export function decimate(inputs: Float32Array[], factor: number): Float32Array {
  const length = inputs[0].length;
  const out = new Float32Array(Math.floor(length / factor));
  const gain = 1 / inputs.length;
  const taps = factor * 2;
  const weights = Float64Array.from({ length: taps }, (_, k) => 1 - Math.abs((k + 0.5 - factor) / factor));
  const total = weights.reduce((a, b) => a + b, 0);
  for (let o = 0; o < out.length; o++) {
    const first = o * factor - Math.floor(factor / 2);
    let sum = 0;
    for (let k = 0; k < taps; k++) {
      const i = first + k;
      if (i < 0 || i >= length) continue;
      let v = inputs[0][i];
      if (inputs.length > 1) v += inputs[1][i];
      sum += v * weights[k];
    }
    out[o] = (sum * gain) / total;
  }
  return out;
}

export const percentile = (values: ArrayLike<number>, p: number, keep: (v: number) => boolean = () => true): number => {
  const list: number[] = [];
  for (let i = 0; i < values.length; i++) if (keep(values[i])) list.push(values[i]);
  if (!list.length) return 0;
  list.sort((a, b) => a - b);
  return list[Math.min(list.length - 1, Math.floor(list.length * p))];
};

/** A moving average of `width` values, same length out. */
export function smooth(values: ArrayLike<number>, width: number): Float32Array {
  const n = values.length, out = new Float32Array(n);
  const half = Math.max(0, Math.floor(width / 2));
  let sum = 0, count = 0;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + values[i];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half), b = Math.min(n, i + half + 1);
    sum = prefix[b] - prefix[a];
    count = b - a;
    out[i] = sum / count;
  }
  return out;
}
