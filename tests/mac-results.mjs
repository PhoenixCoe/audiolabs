/** Reads what the Mac app's self test printed, and what the stand-in Coe heard from it. */
import { readFile } from 'node:fs/promises';
import { soundChecks } from './checks.mjs';

const [appLog, coeLog] = await Promise.all(process.argv.slice(2).map((f) => readFile(f, 'utf8')));
const line = (name) => JSON.parse(appLog.split('\n').find((l) => l.startsWith(`${name} `)).slice(name.length + 1));
const sound = line('SOUND'), link = line('LINK');
const asked = coeLog.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const hear = asked.find((a) => a.path === '/hear');
console.log('LINK', JSON.stringify(link), '\nASKED', JSON.stringify(asked));

const checks = [
  ...soundChecks(sound),
  ['the app serves its own page', link.page === 'app://room/index.html'],
  ['the page can ask Coe how it is', link.me?.status === 200],
  ['the page can send Coe a sound', link.hear?.status === 200 && hear?.type === 'audio/wav' && hear?.size === 12],
  ['Coe hears the name it has to allow', asked.length >= 2 && asked.every((a) => a.origin === 'app://room')],
  ['asking for AirPods motion does not crash, and the page hears back', link.states.length > 0],
];
let bad = 0;
for (const [name, ok] of checks) { console.log(ok ? '  ok' : '  FAIL', name); if (!ok) bad++; }
process.exit(bad ? 1 : 0);
