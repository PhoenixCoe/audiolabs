export type Role =
  | 'vocal' | 'backing' | 'bass' | 'drums' | 'kick' | 'snare' | 'toms' | 'hats' | 'cymbals' | 'percussion'
  | 'guitar' | 'piano' | 'keys' | 'strings' | 'brass' | 'wind' | 'pads' | 'other';

export interface Vec { x: number; y: number; z: number }

export type Seat = 'front' | 'band';

/** A stretch where the part is actually playing. Silence is not kept in memory. */
export interface Clip { start: number; buffer: AudioBuffer }

import type { Features } from './features';

export interface PartData {
  id: string;
  name: string;
  role: Role;
  /** One list of clips for a point source, two (left, right) for a wide one. */
  channels: Clip[][];
  /** Loudness 0 to 1, ENVELOPE_RATE values a second, for the lights and nothing else. */
  envelope: Float32Array;
  duration: number;
  /** Metres from the left side of the object to its right. 0 is a point. */
  width: number;
  /** What listening to the part found, for the movement. Kept in memory because the sound itself is not. */
  features?: Features;
}
