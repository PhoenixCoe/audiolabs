/** A plain spectrum measure for the tests: power in bands, from a few short stretches of a noise burst. */
/** Power of each band, from a plain DFT over a few short stretches (a noise burst has the same spectrum everywhere). */
export function bandPower(d: Float32Array, RATE: number, BANDS: number[]) {
  const N = 4096, power = new Float64Array(N / 2);
  const re = new Float64Array(N), im = new Float64Array(N);
  let count = 0;
  for (let at = RATE / 2; at + N <= d.length; at += N * 2) {
    for (let i = 0; i < N; i++) { re[i] = d[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    count++;
  }
  return BANDS.slice(0, -1).map((lo, b) => {
    const hi = BANDS[b + 1];
    let sum = 0, n = 0;
    for (let k = Math.round((lo * N) / RATE); k < Math.round((hi * N) / RATE); k++) { sum += power[k] / count; n++; }
    return sum / Math.max(1, n);
  });
}

export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(a * k), wi = Math.sin(a * k);
        const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi, xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi;
        re[i + k] += xr; im[i + k] += xi;
      }
    }
  }
}

