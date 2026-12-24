import assert from 'node:assert/strict';
import { roleFromName } from '../src/lib/roles';
import { prepare } from '../src/lib/analyse';
import { speakerGains, SPEAKERS, ROOM, inRoom } from '../src/lib/acoustics';
import { SEATS, place } from '../src/lib/layout';
import { yawFromFace } from '../src/lib/headtrack';
import type { Role, Seat } from '../src/lib/types';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('  ok', name); };

test('file names give the right part', () => {
  const cases: [string, Role][] = [
    ['vocals.wav', 'vocal'], ['no_vocals.wav', 'other'], ['Song - Backing Vocals.mp3', 'backing'], ['kick.flac', 'kick'],
    ['Bass Drum.wav', 'kick'], ['drums.wav', 'drums'], ["Tom's Song_bass.wav", 'bass'], ['hi-hat.wav', 'hats'], ['other.wav', 'other'],
    ['lead_guitar.wav', 'guitar'], ['Lead Vocal.wav', 'vocal'], ['synth.m4a', 'keys'], ['take 3.wav', 'other'], ['constructor.wav', 'other'],
  ];
  for (const [file, role] of cases) assert.equal(roleFromName(file).role, role, file);
});

test('silence is dropped and what is left starts at the right time', () => {
  const rate = 8000, data = new Float32Array(rate * 20);
  for (let i = rate * 5; i < rate * 7; i++) data[i] = Math.sin(i * 0.4) * 0.5;
  for (let i = rate * 15; i < rate * 16; i++) data[i] = Math.sin(i * 0.4) * 0.5;
  const make = (length: number) => { const d = new Float32Array(length); return { getChannelData: () => d, duration: length / rate } as unknown as AudioBuffer; };
  const out = prepare([data], rate, false, make);
  const clips = out.channels[0];
  assert.equal(clips.length, 2);
  assert.ok(Math.abs(clips[0].start - 4.8) < 0.03, `start ${clips[0].start}`);
  assert.ok(out.bytes < data.length * 4 * 0.3, 'kept under a third');
  for (const clip of clips) {
    const d = clip.buffer.getChannelData(0), from = Math.round(clip.start * rate);
    for (let i = 100; i < d.length - 100; i++) assert.equal(d[i], data[from + i], 'samples unchanged');
  }
  assert.equal(prepare([new Float32Array(rate)], rate, false, make).empty, true);
});

test('echo directions keep the same loudness all the way round', () => {
  for (let a = 0; a < 360; a += 7) for (let el = -80; el <= 80; el += 20) {
    const r = (a * Math.PI) / 180, e = (el * Math.PI) / 180;
    const shares = speakerGains({ x: Math.sin(r) * Math.cos(e), y: Math.sin(e), z: -Math.cos(r) * Math.cos(e) });
    const ring = shares[0][1] + shares[1][1], up = shares[2][1];
    assert.ok(Math.abs(ring * ring + up * up - 1) < 1e-6, `${a} ${el} ${ring} ${up}`);
    shares.forEach(([i]) => assert.ok(i >= 0 && i < SPEAKERS.length));
  }
});

test('nothing stands on top of anything, or on you, even with 30 parts', () => {
  const roles: Role[] = ['vocal', 'bass', 'drums', 'guitar', 'piano', 'other', 'strings', 'guitar', 'guitar', 'vocal', 'kick', 'snare', 'toms', 'hats', 'cymbals', 'brass', 'wind', 'pads', 'keys', 'backing', 'percussion'];
  for (const seat of ['band', 'front'] as Seat[]) {
    for (const count of [7, 12, 21, 30]) {
      const parts = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, role: roles[i % roles.length] }));
      const spots = [...place(parts, seat).values()];
      assert.equal(spots.length, count);
      spots.forEach((a, i) => {
        assert.deepEqual(a, inRoom(a));
        assert.ok(Math.hypot(a.x - SEATS[seat].x, a.z - SEATS[seat].z) > 1.19, `${seat} ${count} on you`);
        spots.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 0.99, `${seat} ${count} overlap`));
      });
    }
    const lead = place([{ id: 'v', role: 'vocal' }], seat).get('v')!;
    assert.equal(lead.x, 0);
    assert.ok(lead.z < SEATS[seat].z, 'the singer is in front of you');
  }
  assert.ok(place([{ id: 'v', role: 'vocal' }, { id: 'd', role: 'drums' }], 'band').get('d')!.z > SEATS.band.z, 'inside the band, drums are behind you');
  assert.equal(place([{ id: 'o', role: 'other' }], 'band').get('o')!.x, 0, 'one whole song stands ahead');
  assert.ok(ROOM.x1 - ROOM.x0 === 10);
});

test('head turn has the right sign', () => {
  // Face square to the camera, then turned 30 degrees to your right: your right side goes away from the camera.
  const face = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return { right: { x: 0.5 - 0.1 * Math.cos(a), y: 0.5, z: 0.1 * Math.sin(a) }, left: { x: 0.5 + 0.1 * Math.cos(a), y: 0.5, z: -0.1 * Math.sin(a) } };
  };
  for (const deg of [-40, 0, 30]) {
    const f = face(deg);
    assert.ok(Math.abs((yawFromFace(f.right, f.left) * 180) / Math.PI - deg) < 0.01, `${deg}`);
  }
});

console.log(`${passed} passed`);
