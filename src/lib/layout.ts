import type { Role, Seat, Vec } from './types';
import { inRoom } from './acoustics';

export const SEATS: Record<Seat, Vec> = {
  front: { x: 0, y: 1.6, z: 2.6 },
  band: { x: 0, y: 1.6, z: 0.4 },
};

const v = (x: number, y: number, z: number): Vec => ({ x, y, z });

/** Where each kind of part stands. The lead, bass and kick stay near the front-to-back centre line. */
const SLOTS: Record<Seat, Record<Role, Vec>> = {
  band: {
    vocal: v(0, 1.5, -2.4), bass: v(1.5, 1.0, -2.5), guitar: v(-2.3, 1.2, -1.4), piano: v(3.0, 1.0, 0.0),
    drums: v(0, 0.9, 3.4), other: v(-3.3, 1.3, 0.8), backing: v(-1.5, 1.6, -3.5), kick: v(0, 0.5, 3.4),
    snare: v(1.3, 0.9, 3.2), toms: v(-1.3, 0.9, 3.4), hats: v(2.4, 1.1, 2.4), cymbals: v(-2.5, 1.5, 3.4),
    percussion: v(-2.7, 1.1, 2.1), keys: v(-3.6, 1.1, -0.8), strings: v(3.2, 1.2, 3.5), brass: v(3.0, 1.5, -3.2),
    wind: v(-3.2, 1.4, -2.9), pads: v(3.9, 1.9, 1.7),
  },
  front: {
    vocal: v(0, 1.5, -0.4), drums: v(0, 0.9, -2.7), bass: v(1.85, 1.0, -1.1), guitar: v(-2.2, 1.2, -0.5),
    piano: v(2.8, 1.0, -0.4), keys: v(-3.3, 1.1, -1.6), other: v(-1.5, 1.3, -1.8), backing: v(1.3, 1.6, -3.9),
    kick: v(0, 0.5, -2.7), snare: v(1.2, 0.9, -2.7), toms: v(-1.2, 0.9, -3.1), hats: v(2.3, 1.1, -2.9),
    cymbals: v(-2.4, 1.5, -3.2), percussion: v(-3.3, 1.1, -3.0), strings: v(3.7, 1.4, -2.3),
    brass: v(2.6, 1.6, -4.3), wind: v(-2.4, 1.6, -4.4), pads: v(3.9, 1.9, 0.8),
  },
};

/** Wide things keep the left and right of their own stereo sound, this far apart. */
export const WIDTHS: Partial<Record<Role, number>> = {
  drums: 2.0, piano: 1.2, strings: 1.8, pads: 2.2, other: 1.4, backing: 1.4, percussion: 1.0, keys: 1.0,
};

const flat = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.z - b.z);

/** Gives every part a place. Two of a kind never stand on the same spot. */
export function place(parts: { id: string; role: Role }[], seat: Seat): Map<string, Vec> {
  const out = new Map<string, Vec>();
  const listener = SEATS[seat];
  for (const part of parts) {
    // A single file, such as a whole song, stands in front of you rather than off to one side.
    const slot = SLOTS[seat][parts.length === 1 ? 'vocal' : part.role];
    const free = (p: Vec) => flat(p, listener) > 1.2 && [...out.values()].every((q) => flat(p, q) >= 1.0);
    let spot = slot;
    // Try the slot, its mirror image, then small steps round from it.
    const tries: Vec[] = [slot, { ...slot, x: -slot.x }];
    for (let k = 1; k <= 24; k++) {
      const turn = ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 12;
      const dx = slot.x - listener.x, dz = slot.z - listener.z;
      for (const reach of [1, 1.35, 0.65]) {
        tries.push({ x: listener.x + (dx * Math.cos(turn) - dz * Math.sin(turn)) * reach, y: slot.y, z: listener.z + (dx * Math.sin(turn) + dz * Math.cos(turn)) * reach });
      }
    }
    spot = tries.map((p) => inRoom(p)).find(free) ?? inRoom(slot);
    out.set(part.id, spot);
  }
  return out;
}
