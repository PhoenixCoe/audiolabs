import type { Vec } from './types';

/** The room, in metres. The front wall is at z0, you look towards it. */
export const ROOM = { x0: -5, x1: 5, z0: -6, z1: 6, h: 3.6 };
export const SPEED_OF_SOUND = 343;

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function inRoom(p: Vec, margin = 0.35): Vec {
  return {
    x: clamp(p.x, ROOM.x0 + margin, ROOM.x1 - margin),
    y: clamp(p.y, 0.2, ROOM.h - 0.2),
    z: clamp(p.z, ROOM.z0 + margin, ROOM.z1 - margin),
  };
}

/**
 * How loud a part is at a distance. Gentler than real open air (half the drop in decibels), so the parts keep
 * roughly the volumes they had in the song. Distance is mostly heard from how much room comes with it.
 */
export const distanceGain = (d: number) => Math.min(1.25, Math.sqrt(2.5 / Math.max(d, 0.5)));

/** Far parts lose a little top end. */
export const airCutoff = (d: number) => clamp(20000 - (d - 2) * 1500, 8000, 20000);

export interface Image { pos: Vec; strength: number }

/** First echoes: the part mirrored in the four walls and the ceiling. The floor adds little you can hear, so it is left out. */
export function images(p: Vec): Image[] {
  // Kept quiet: louder echoes smear the sound and make it feel far off.
  return [
    { pos: { x: 2 * ROOM.x0 - p.x, y: p.y, z: p.z }, strength: 0.22 },
    { pos: { x: 2 * ROOM.x1 - p.x, y: p.y, z: p.z }, strength: 0.22 },
    { pos: { x: p.x, y: p.y, z: 2 * ROOM.z0 - p.z }, strength: 0.22 },
    { pos: { x: p.x, y: p.y, z: 2 * ROOM.z1 - p.z }, strength: 0.22 },
    { pos: { x: p.x, y: 2 * ROOM.h - p.y, z: p.z }, strength: 0.14 },
  ];
}

/**
 * Nothing gets a 3D voice of its own. Everything is faded between fixed directions around your head: a ring of
 * 48 (every 7.5 degrees), one above and one below. The directions never move, so moving a part or turning your
 * head only changes volumes, which cannot click, and the cost stays the same however many parts there are.
 * They are close enough that neighbours sound alike, so a sound between two keeps its colour and its bass.
 */
export const RING = 48;
export const SPEAKERS: Vec[] = [
  ...Array.from({ length: RING }, (_, i) => {
    const a = (i * 2 * Math.PI) / RING;
    return { x: Math.sin(a), y: 0, z: -Math.cos(a) };
  }),
  { x: 0, y: 1, z: 0 },
  { x: 0, y: -1, z: 0 },
];

/**
 * Which three directions carry a sound coming from `v` (seen from your head), and how much of it each gets.
 * Two neighbours on the ring carry the same sound a hair apart, so they add up like one source and their shares
 * add to the ring's share. The crossfade between them is steep and only happens close to halfway, so a sound
 * rests on one direction nearly everywhere and spends little time on both, where their slightly different
 * arrival times thin out the top end. Above or below the ring the sound is shared by loudness, since those
 * directions are far apart and do not add up like one.
 */
const BLEND = 0.35;
export function speakerGains(v: Vec): [number, number][] {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  const el = Math.asin(clamp(v.y / len, -1, 1));
  let az = Math.atan2(v.x, -v.z);
  if (az < 0) az += Math.PI * 2;
  const step = az / ((Math.PI * 2) / RING);
  const i = Math.floor(step) % RING;
  const f = step - Math.floor(step);
  const x = clamp((f - 0.5) / BLEND + 0.5, 0, 1);
  const s = x * x * (3 - 2 * x);
  const flat = Math.cos(el);
  return [
    [i, (1 - s) * flat],
    [(i + 1) % RING, s * flat],
    [el >= 0 ? RING : RING + 1, Math.abs(Math.sin(el))],
  ];
}

/** A direction in the room, as your head sees it when you have turned by `yaw`. */
export function headward(v: Vec, yaw: number): Vec {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: v.x * c + v.z * s, y: v.y, z: v.z * c - v.x * s };
}

/** Which way you face. 0 is the front wall, a positive turn is to your right. */
export const forward = (yaw: number): Vec => ({ x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) });
