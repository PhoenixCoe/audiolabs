// Joins tools/triggers-list.txt (label | move | level) with tools/trigger-detectors.txt into src/lib/triggers.ts.
import { readFileSync, writeFileSync } from 'node:fs';
const KINDS = { 'Lead vocal': 'lead', Narration: 'narration', Backing: 'backing', 'Electric guitar': 'electric', 'Acoustic guitar': 'acoustic', Bass: 'bass', Kick: 'kick', Snare: 'snare', Toms: 'toms', 'Hi-hat': 'hats', Cymbals: 'cymbals', Percussion: 'percussion', Piano: 'piano', 'Organ and keys': 'keys', Synth: 'synth', Strings: 'strings', Brass: 'brass', 'Woodwind and sax': 'wind', Pads: 'pads', 'Sound effects': 'effects', 'Whole song': 'all' };
const det = new Map();
for (const l of readFileSync('tools/trigger-detectors.txt', 'utf8').trim().split('\n')) {
  const [n, name, ...kv] = l.split(' ');
  const params = {};
  for (const x of kv) { const [k, v] = x.split('='); params[k] = Number(v); }
  det.set(Number(n), { name, params });
}
const out = [];
let kind = '';
for (const l of readFileSync('tools/triggers-list.txt', 'utf8').split('\n')) {
  if (l.startsWith('## ')) { kind = KINDS[l.slice(3)]; if (!kind) throw new Error(l); continue; }
  const m = l.match(/^(\d+) (.*) \| (\w+) \| (\d)$/);
  if (!m) continue;
  const d = det.get(Number(m[1]));
  if (!d) throw new Error('no detector for ' + m[1]);
  out.push(`  [${m[1]}, ${JSON.stringify(m[2])}, '${m[3]}', ${m[4]}, '${kind}', '${d.name}', ${JSON.stringify(d.params)}],`);
}
writeFileSync('src/lib/triggers.ts', `// Made by tools/make-triggers.mjs. Do not edit by hand.
import type { Kind } from './analysis';
import type { Params } from './events';

export interface Trigger { n: number; label: string; move: string; level: 1 | 2 | 3; kind: Kind | 'all'; detector: string; params: Params }

const RAW: [number, string, string, 1 | 2 | 3, Kind | 'all', string, Params][] = [
${out.join('\n')}
];

export const TRIGGERS: Trigger[] = RAW.map(([n, label, move, level, kind, detector, params]) => ({ n, label, move, level, kind, detector, params }));
`);
console.log(out.length, 'triggers');
