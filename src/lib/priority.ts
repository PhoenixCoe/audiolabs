import type { Role } from './types';

/**
 * What gets heard first. The singer leads: a touch louder and almost dry. The rhythm holds them up with little
 * room. Everything else sits around them and steps down a little while they sing.
 */
export interface Mix {
  /** Loudness against the song's own mix. */
  gain: number;
  /** How much of the room's echo it gets. 1 is the full amount. */
  room: number;
  /** How far it drops while the lead is singing. 0.2 is about 2 decibels. */
  duck: number;
  lead: boolean;
}

const mix = (gain: number, room: number, duck: number, lead = false): Mix => ({ gain, room, duck, lead });

const BY_ROLE: Record<Role, Mix> = {
  vocal: mix(1.05, 0.25, 0, true),
  bass: mix(1, 0.1, 0), kick: mix(1, 0.1, 0), drums: mix(1, 0.45, 0), snare: mix(1, 0.6, 0), toms: mix(1, 0.6, 0),
  guitar: mix(1, 0.8, 0.2), piano: mix(1, 0.8, 0.2), keys: mix(1, 0.8, 0.2), strings: mix(1, 0.9, 0.18),
  brass: mix(1, 0.8, 0.2), wind: mix(1, 0.8, 0.18), other: mix(1, 0.7, 0.18),
  backing: mix(0.95, 0.9, 0.15), pads: mix(0.95, 1, 0.18), percussion: mix(1, 0.8, 0.12), hats: mix(1, 0.6, 0), cymbals: mix(1, 0.8, 0),
};

/** A whole song in one file is already mixed, so it is left alone and kept nearly dry. */
export function mixFor(role: Role, count: number): Mix {
  return count === 1 ? mix(1, 0.12, 0) : BY_ROLE[role];
}

/** When the lead is singing, 0 to 1, from their loudness. It starts a tenth of a second early and lets go slowly. */
export function singing(envelopes: Float32Array[]): Float32Array | null {
  if (!envelopes.length) return null;
  const length = envelopes.reduce((m, e) => Math.max(m, e.length), 0);
  const out = new Float32Array(length);
  let level = 0;
  for (let i = 0; i < length; i++) {
    let on = 0;
    for (let k = 0; k <= 3 && !on; k++) if (envelopes.some((e) => e[i + k] > 0.15)) on = 1;
    level += (on - level) * (on > level ? 0.45 : 0.09);
    out[i] = level;
  }
  return out;
}
