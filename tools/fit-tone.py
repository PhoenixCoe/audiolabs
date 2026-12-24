"""Fits the per-direction tone table. Run: node tools/measure-direction.mjs dist/direction.json, then python3 tools/fit-tone.py dist/direction.json src/lib/tone.ts"""
import json, sys, numpy as np
from scipy.optimize import least_squares

FS = 48000.0
d = json.load(open(sys.argv[1]))
bands = d['bands']
centres = np.array([np.sqrt(bands[i] * bands[i + 1]) for i in range(len(bands) - 1)])
# The four filters in each direction: (kind, centre Hz, Q)
SHAPES = [('peak', 3200, 0.6), ('shelf', 10000, 0.0)]

def response_db(kind, f0, q, gain, f):
    A = 10 ** (gain / 40)
    w0 = 2 * np.pi * f0 / FS
    cw, sw = np.cos(w0), np.sin(w0)
    if kind == 'peak':
        al = sw / (2 * q)
        b = np.array([1 + al * A, -2 * cw, 1 - al * A])
        a = np.array([1 + al / A, -2 * cw, 1 - al / A])
    else:
        al = sw / 2 * np.sqrt(2)
        sq = 2 * np.sqrt(A) * al
        b = A * np.array([(A + 1) + (A - 1) * cw + sq, -2 * ((A - 1) + (A + 1) * cw), (A + 1) + (A - 1) * cw - sq])
        a = np.array([(A + 1) - (A - 1) * cw + sq, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sq])
    z = np.exp(-1j * 2 * np.pi * f / FS)
    h = (b[0] + b[1] * z + b[2] * z ** 2) / (a[0] + a[1] * z + a[2] * z ** 2)
    return 20 * np.log10(np.abs(h))

def chain(gains, f):
    return sum(response_db(k, f0, q, g, f) for (k, f0, q), g in zip(SHAPES, gains))

USE = centres >= 1000
def target(diff):
    t = np.where(diff < 0, -0.8 * diff, -0.55 * diff)
    t = np.clip(t, -3.5, 7.0)
    return t

def fit(diff):
    t = target(diff)
    w = np.where(centres >= 1600, 1.0, 0.6)
    res = least_squares(lambda g: (chain(g, centres[USE]) - t[USE]) * w[USE], np.zeros(len(SHAPES)), bounds=(-5, 8))
    return res.x, t

lanes = []
for i in range(48):
    key = str(i * 7.5)
    key = key[:-2] if key.endswith('.0') else key
    diff = np.array(d['table'][key])
    g, t = fit(diff)
    lanes.append(g)
# Left and right are the same up to noise, and neighbouring directions should not differ by a lot
ring = np.array(lanes)
ring = (ring + ring[[(-i) % 48 for i in range(48)]]) / 2
for _ in range(2):
    ring = 0.25 * np.roll(ring, 1, axis=0) + 0.5 * ring + 0.25 * np.roll(ring, -1, axis=0)
lanes = list(ring)
diff_top = np.array(d['top']['0']); diff_bot = np.array(d['bottom']['0'])
lanes.append(fit(diff_top)[0]); lanes.append(fit(diff_bot)[0])
out = [[round(float(x) * 2) / 2 for x in g] for g in lanes]

# What is left after the correction at each ring direction
worst = 0
for i in range(48):
    key = str(i * 7.5); key = key[:-2] if key.endswith('.0') else key
    diff = np.array(d['table'][key])
    after = diff + chain(out[i], centres)
    band = (centres >= 1600) & (centres <= 5000)
    worst = max(worst, np.max(np.abs(after[band])))
    if i % 6 == 0:
        print(f'{i*7.5:6.1f} gains {out[i]}  after (dB, 800..12.5k) ', ' '.join(f'{v:+.0f}' for v in after[USE]))
print('worst left in 1.6-5 kHz:', round(float(worst), 1))
src = '''/**
 * Tone correction for each of the fixed directions: gains in decibels for two filters (a wide bump at 3.2 kHz
 * and a shelf from 10 kHz), measured through the browser's own 3D effect so that a sound off to the side or
 * behind keeps the clarity it has straight ahead. Made by tools/measure-direction.mjs and tools/fit-tone.py.
 */
export const TONE_FILTERS: { type: 'peaking' | 'highshelf'; hz: number; q: number }[] = [
  { type: 'peaking', hz: 3200, q: 0.6 },
  { type: 'highshelf', hz: 10000, q: 1 },
];

/** One row per direction: the 48 on the ring, then the one above and the one below. */
export const TONE: number[][] = [
''' + '\n'.join('  [' + ', '.join(f'{x:.1f}' for x in row) + '],' for row in out) + '\n];\n'
open(sys.argv[2], 'w').write(src)
