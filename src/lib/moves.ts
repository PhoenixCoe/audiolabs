// @ts-nocheck
// The 71 moves, ported from the plan page. Each gives the boxes a part shows at u (0 to 1) of the move.
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const env = (u) => Math.sin(Math.PI * clamp(u));
/* There and back again: out, hold, home. */
const go = (u) => (u < 0.35 ? ease(u / 0.35) : u < 0.65 ? 1 : ease((1 - u) / 0.35));
const at = (x, y, z, s = 1, o = 1) => ({ x, y, z, s, o });
const H = at(0, 0.34, -0.55);
const home = (o = {}) => Object.assign({}, H, o);
const to = (a, b, t) => at(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t), mix(a.s, b.s, t), mix(a.o, b.o, t));
/* A path through several points at a steady pace. */
const along = (points, t) => {
  const k = clamp(t) * (points.length - 1), i = Math.min(points.length - 2, Math.floor(k));
  return to(points[i], points[i + 1], k - i);
};
const curve = (a, c, b, t) => to(to(a, c, t), to(c, b, t), t);
/* Out along one path and home along the same one. */
const round = (points, u) => along(points, u < 0.5 ? ease(u * 2) : ease((1 - u) * 2));
const jumps = (points, u) => {
  const k = clamp(u) * (points.length - 1), i = Math.min(points.length - 2, Math.floor(k));
  return to(points[i], points[i + 1], ease((k - i) / 0.35));
};
const P = (x, y, z, s, o) => at(x, y, z, s, o);

const MOVES = {
  stepIn: ['Step in', 'Comes closer to you.', (u) => [to(H, P(0, 0.34, -0.2), go(u))]],
  stepBack: ['Step back', 'Moves away toward the front wall.', (u) => [to(H, P(0, 0.34, -0.95), go(u))]],
  slide: ['Slide', 'Glides out to one side.', (u) => [to(H, P(0.7, 0.34, -0.55), go(u))]],
  rise: ['Rise', 'Goes up.', (u) => [to(H, P(0, 0.92, -0.55), go(u))]],
  sink: ['Sink', 'Goes down low.', (u) => [to(H, P(0, 0.06, -0.55), go(u))]],
  climb: ['Climb', 'Goes up in steps.', (u) => [home({ y: 0.34 + 0.15 * (u < 0.8 ? jumps([P(0, 0, 0), P(0, 1, 0), P(0, 2, 0), P(0, 3, 0), P(0, 4, 0)], u / 0.75).y : 4 * ease((1 - u) / 0.2)) })]],
  tumble: ['Tumble', 'Comes down in steps, rocking.', (u) => [u < 0.8 ? jumps([H, P(0, 0.92, -0.55), P(0.12, 0.72, -0.55), P(-0.1, 0.52, -0.55), P(0.1, 0.3, -0.55), P(0, 0.07, -0.55)], u / 0.8) : to(P(0, 0.07, -0.55), H, ease((u - 0.8) / 0.2))]],
  hop: ['Hop', 'Jumps across in an arc.', (u) => [home({ x: 0.45 * go(u), y: 0.34 + 0.34 * Math.abs(Math.sin(TAU * u)) })]],
  skip: ['Skip', 'Small quick hops.', (u) => [home({ x: 0.65 * go(u), y: 0.34 + 0.15 * Math.abs(Math.sin(u * Math.PI * 8)) })]],
  overHead: ['Over your head', 'Travels over you to behind.', (u) => [to(H, P(0, 0.34, 0.65), go(u))].map((p) => Object.assign(p, { y: 0.34 + 0.66 * Math.sin(Math.PI * go(u)) }))],
  swoop: ['Swoop', 'Dives in from high up.', (u) => [u < 0.2 ? to(H, P(-0.9, 1, -0.85), ease(u / 0.2)) : u < 0.7 ? curve(P(-0.9, 1, -0.85), P(0, -0.3, -0.05), P(0.45, 0.5, -0.5), ease((u - 0.2) / 0.5)) : to(P(0.45, 0.5, -0.5), H, ease((u - 0.7) / 0.3))]],
  underUp: ['Scoop', 'Dips under, then comes up.', (u) => [home({ y: u < 0.5 ? 0.34 - 0.3 * env(u * 2) : 0.34 + 0.4 * env((u - 0.5) * 2) })]],
  zigzag: ['Zigzag', 'Sharp turns side to side.', (u) => [round([H, P(0.45, 0.34, -0.55), P(-0.45, 0.34, -0.4), P(0.45, 0.34, -0.28), P(0, 0.34, -0.18)], u)]],
  dash: ['Dash', 'Shoots to the side and back.', (u) => [home({ x: -0.85 * (u < 0.15 ? ease(u / 0.15) : u < 0.5 ? 1 : ease((1 - u) / 0.5)) })]],
  creep: ['Creep', 'Edges closer very slowly.', (u) => [to(H, P(0, 0.34, -0.16), u < 0.85 ? (u / 0.85) ** 2 : ease((1 - u) / 0.15))]],
  rush: ['Rush', 'Charges up to you.', (u) => [to(H, P(0, 0.34, -0.17), u < 0.18 ? ease(u / 0.18) : u < 0.45 ? 1 : ease((1 - u) / 0.55))]],
  recoil: ['Recoil', 'Jumps away and settles.', (u) => [home({ z: -0.55 - 0.42 * (u < 0.1 ? ease(u / 0.1) : Math.exp(-4 * (u - 0.1)) * (1 - ease((u - 0.8) / 0.2))) })]],
  cross: ['Cross', 'Goes from one side to the other.', (u) => [to(P(-0.75, 0.34, -0.5), P(0.75, 0.34, -0.5), go(u))]],
  passBehind: ['Pass behind', 'Travels behind your back to the other side.', (u) => [u < 0.75 ? curve(P(0.75, 0.4, -0.25), P(0, 0.4, 1.35), P(-0.75, 0.4, -0.25), ease(u / 0.75)) : to(P(-0.75, 0.4, -0.25), P(0.75, 0.4, -0.25), ease((u - 0.75) / 0.25))]],
  shoulder: ['Over your shoulder', 'Leans in just behind your ear.', (u) => [to(H, P(0.28, 0.45, 0.22), go(u))]],
  wallRun: ['Run the walls', 'Travels along the walls.', (u) => [round([H, P(-0.85, 0.34, -0.85), P(-0.85, 0.34, 0.8), P(0.85, 0.34, 0.8)], u)]],
  corners: ['Corners', 'Jumps from corner to corner.', (u) => [jumps([H, P(-0.8, 0.8, -0.8), P(0.8, 0.15, -0.8), P(0.8, 0.8, 0.55), P(-0.8, 0.15, 0.55), H], u)]],
  dart: ['Dart', 'Quick jumps to new spots.', (u) => [jumps([H, P(0.5, 0.65, -0.4), P(-0.3, 0.2, -0.75), P(0.15, 0.75, -0.6), P(-0.55, 0.45, -0.35), P(0.4, 0.2, -0.5), H], u)]],
  pitch: ['Follow the tune', 'Height follows each note.', (u) => [jumps([H, P(0, 0.55, -0.55), P(0, 0.45, -0.55), P(0, 0.8, -0.55), P(0, 0.68, -0.55), P(0, 0.2, -0.55), P(0, 0.5, -0.55), H], u)]],
  glide: ['Glide', 'One smooth sweep across.', (u) => [u < 0.5 ? curve(H, P(-0.9, 0.5, -0.8), P(-0.7, 0.34, -0.35), ease(u * 2)) : curve(P(-0.7, 0.34, -0.35), P(-0.2, 0.2, -0.2), H, ease(u * 2 - 1))]],
  drift: ['Drift', 'Floats slowly away and fades.', (u) => [to(H, P(0.6, 0.75, -0.9, 0.85, 0.25), u < 0.85 ? u / 0.85 : ease((1 - u) / 0.15))]],
  fall: ['Fall', 'Drops from high up.', (u) => [u < 0.18 ? to(H, P(0, 1, -0.55), ease(u / 0.18)) : u < 0.62 ? home({ y: 1 - 0.95 * ((u - 0.18) / 0.44) ** 2 }) : to(P(0, 0.05, -0.55), H, ease((u - 0.7) / 0.3))]],
  launch: ['Launch', 'Shoots up, then floats back.', (u) => [home({ y: 0.34 + 0.72 * (u < 0.2 ? 1 - (1 - u / 0.2) ** 3 : 1 - ease((u - 0.3) / 0.7)) })]],
  boomerang: ['Boomerang', 'Goes out one way and comes back another.', (u) => [u < 0.5 ? curve(H, P(0.9, 0.4, -0.95), P(0.8, 0.5, -0.3), ease(u * 2)) : curve(P(0.8, 0.5, -0.3), P(0.3, 0.6, 0.05), H, ease(u * 2 - 1))]],
  pingpong: ['Ping pong', 'Bounces left and right.', (u) => [jumps([H, P(-0.75, 0.34, -0.55), P(0.75, 0.34, -0.55), P(-0.75, 0.34, -0.55), P(0.75, 0.34, -0.55), H], u)]],
  ricochet: ['Ricochet', 'Bounces off the walls.', (u) => [along([H, P(0.92, 0.5, -0.2), P(0.1, 0.25, -0.92), P(-0.92, 0.6, -0.3), P(-0.2, 0.2, 0.6), H], u)]],
  pendulum: ['Pendulum', 'Swings side to side in an arc.', (u) => { const x = 0.65 * Math.sin(TAU * u * 1.5) * (1 - ease((u - 0.8) / 0.2)); return [home({ x, y: 0.25 + 0.4 * (x / 0.65) ** 2 })]; }],
  slingshot: ['Slingshot', 'Pulls back, then snaps forward.', (u) => [u < 0.55 ? to(H, P(0, 0.34, -0.95), ease(u / 0.55)) : u < 0.65 ? to(P(0, 0.34, -0.95), P(0, 0.34, -0.15), ease((u - 0.55) / 0.1)) : to(P(0, 0.34, -0.15), H, ease((u - 0.65) / 0.35))]],
  tiptoe: ['Tiptoe', 'Tiny careful steps.', (u) => [home({ x: 0.3 * go(u), y: 0.34 + 0.05 * Math.abs(Math.sin(u * Math.PI * 14)), s: 0.85 })]],
  march: ['March', 'Steps forward on the beat.', (u) => [home({ z: -0.55 + 0.11 * Math.floor(go(u) * 3.99), y: 0.34 + 0.09 * Math.abs(Math.sin(u * Math.PI * 8)) })]],
  stagger: ['Stagger', 'Uneven, off-beat steps.', (u) => [jumps([H, P(0.3, 0.4, -0.55), P(0.22, 0.3, -0.45), P(-0.35, 0.42, -0.5), P(-0.15, 0.28, -0.62), H], u)]],
  shake: ['Shake', 'Shakes side to side.', (u) => [home({ x: 0.09 * Math.sin(u * TAU * 9) * env(u) })]],
  tremble: ['Tremble', 'A fine, fast quiver.', (u) => [home({ x: 0.04 * Math.sin(u * TAU * 17) * env(u), y: 0.34 + 0.035 * Math.sin(u * TAU * 23) * env(u) })]],
  twang: ['Twang', 'Snaps aside and wobbles to rest.', (u) => [home({ x: 0.45 * Math.exp(-3.5 * u) * Math.sin(TAU * 5 * u) })]],
  nod: ['Nod', 'One small dip toward you.', (u) => { const k = env(clamp((u - 0.2) * 2.2)); return [home({ y: 0.34 - 0.09 * k, z: -0.55 + 0.13 * k })]; }],
  bounce: ['Bounce', 'Bounces in place.', (u) => [home({ y: 0.34 + 0.27 * Math.abs(Math.sin(u * Math.PI * 4)) })]],
  sway: ['Sway', 'Leans slowly side to side.', (u) => [home({ x: 0.22 * Math.sin(u * TAU * 2) })]],
  rock: ['Rock', 'Rocks toward you and away.', (u) => [home({ z: -0.55 + 0.17 * Math.sin(u * TAU * 3) * env(u) })]],
  breathe: ['Breathe', 'Swells bigger, then smaller.', (u) => [home({ s: 1 + 0.55 * env(u) })]],
  flutter: ['Flutter', 'A fast little rise and fall.', (u) => [home({ y: 0.34 + 0.11 * Math.sin(u * TAU * 10) * env(u) })]],
  twitch: ['Twitch', 'One sharp jerk.', (u) => [home({ x: u > 0.3 && u < 0.38 ? 0.17 : u >= 0.38 && u < 0.45 ? -0.11 : 0 })]],
  stomp: ['Stomp', 'Lifts, then slams to the floor.', (u) => [u < 0.3 ? home({ y: 0.34 + 0.28 * ease(u / 0.3) }) : u < 0.4 ? home({ y: mix(0.62, 0.05, ease((u - 0.3) / 0.1)) }) : home({ y: mix(0.05, 0.34, ease((u - 0.65) / 0.35)), s: 1 + 0.25 * env((u - 0.4) / 0.2) })]],
  spring: ['Spring', 'Squashes down, then jumps.', (u) => [u < 0.4 ? home({ y: 0.34 - 0.24 * ease(u / 0.4), s: 1 - 0.2 * ease(u / 0.4) }) : u < 0.55 ? home({ y: mix(0.1, 0.8, ease((u - 0.4) / 0.15)) }) : home({ y: 0.34 + 0.46 * Math.exp(-5 * (u - 0.55)) * Math.cos((u - 0.55) * 20) * (1 - ease((u - 0.85) / 0.15)) })]],
  dip: ['Dip', 'Ducks down and back up.', (u) => [home({ y: 0.34 - 0.27 * env(clamp((u - 0.15) * 1.5)) })]],

  split2: ['Split in two', 'Becomes two and goes to both edges.', (u) => [-1, 1].map((k) => to(H, P(0.78 * k, 0.34, -0.35, 0.8), go(u)))],
  split3: ['Split in three', 'Becomes three, one stays.', (u) => [-1, 0, 1].map((k) => to(H, P(0.78 * k, k ? 0.34 : 0.62, k ? -0.3 : -0.8, 0.75), go(u)))],
  fan: ['Fan out', 'Spreads wide across the front.', (u) => [-2, -1, 0, 1, 2].map((k) => to(H, P(0.42 * k, 0.34, -0.85 + 0.2 * Math.abs(k), 0.7), go(u)))],
  wrap: ['Wrap round you', 'Splits to sit on both sides of you.', (u) => [-1, 1].map((k) => curve(H, P(k, 0.4, -0.55), P(0.62 * k, 0.4, 0.14, 0.85), go(u)))],
  wallSound: ['Wall of sound', 'Stands in a tall row across the front.', (u) => [-2, -1, 0, 1, 2].flatMap((k) => [0, 1].map((j) => to(H, P(0.38 * k, 0.2 + 0.36 * j, -0.9, 0.95), go(u))))],
  surround: ['Surround', 'Goes to all four corners.', (u) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => to(H, P(0.75 * a, 0.34, 0.62 * b - 0.08, 0.75), go(u)))],
  gather: ['Gather', 'Spread parts come together.', (u) => [[-0.8, -0.8], [0.8, -0.8], [-0.7, 0.45], [0.7, 0.45]].map(([x, z]) => to(P(x, 0.34, z, 0.75), H, go(u)))],
  echo: ['Echo', 'Copies trail away behind it.', (u) => [home()].concat([1, 2, 3].map((k) => { const t = clamp((u - 0.14 * k) / 0.35); return P(0.24 * k * t, 0.34 + 0.07 * k * t, -0.55 - 0.13 * k * t, 1 - 0.17 * k, u < 0.14 * k ? 0 : (0.75 - 0.18 * k) * (1 - ease((u - 0.78) / 0.2))); }))],
  ripple: ['Ripple', 'Rises one after another along a line.', (u) => [0, 1, 2, 3, 4].map((i) => P(-0.64 + 0.32 * i, 0.24 + 0.42 * env(clamp((u - 0.1 * i) / 0.45)), -0.6, 0.6))],
  domino: ['Domino', 'Each one knocks the next.', (u) => [0, 1, 2, 3].map((i) => { const k = env(clamp((u - 0.17 * i) / 0.35)); return P(-0.54 + 0.36 * i + 0.16 * k, 0.48 - 0.38 * k, -0.6, 0.65); })],
  mirror: ['Mirror', 'Two move as reflections.', (u) => [-1, 1].map((k) => P(k * (0.25 + 0.5 * go(u)), 0.34 + 0.35 * Math.sin(TAU * u) * env(u), -0.55 + 0.3 * go(u), 0.75))],
  answer: ['Answer', 'The left calls, the right replies.', (u) => { const a = env(clamp(u / 0.45)), b = env(clamp((u - 0.5) / 0.45)); return [P(-0.62, 0.34 + 0.24 * a, -0.55 + 0.22 * a, 0.8 + 0.25 * a), P(0.62, 0.34 + 0.24 * b, -0.55 + 0.22 * b, 0.8 + 0.25 * b)]; }],
  shatter: ['Shatter', 'Bursts into pieces, then rebuilds.', (u) => { const k = u < 0.2 ? 1 - (1 - u / 0.2) ** 3 : 1 - ease((u - 0.45) / 0.5); return [[-0.7, 0.4, 0], [0.7, 0.3, 0.1], [-0.35, 0.55, -0.4], [0.4, 0.6, -0.35], [-0.45, -0.28, 0.35], [0.45, -0.28, 0.3]].map(([x, y, z]) => P(x * k, 0.34 + y * k, -0.55 + z * k, 1 - 0.5 * clamp(k * 3))); }],
  stack: ['Stack', 'Piles up high.', (u) => [0, 1, 2].map((i) => to(H, P(0, 0.14 + 0.34 * i, -0.55, 0.85), go(u)))],
  flyPast: ['Fly past', 'Passes you from front to back.', (u) => [u < 0.7 ? to(P(-0.95, 0.75, -0.95), P(0.6, 0.35, 0.9), ease(u / 0.7)) : to(P(0.6, 0.35, 0.9, 1, 0), P(0.6, 0.35, 0.9, 1, 0), 0)].map((p) => Object.assign(p, { o: u < 0.06 ? u / 0.06 : u < 0.62 ? 1 : 1 - ease((u - 0.62) / 0.08) }))],
  canopy: ['Canopy', 'Spreads out above your head.', (u) => [[-0.6, -0.4], [0.6, -0.4], [-0.5, 0.35], [0.5, 0.35], [0, -0.05]].map(([x, z]) => to(H, P(x, 1, z, 0.65), go(u)))],
  swap: ['Swap', 'Two change places.', (u) => { const t = go(u), k = env(t); return [P(mix(-0.6, 0.6, t), 0.34, -0.55 - 0.3 * k, 0.85), P(mix(0.6, -0.6, t), 0.34, -0.55 + 0.3 * k, 0.85)]; }],
  leapfrog: ['Leapfrog', 'Two take turns jumping over each other.', (u) => { const a = P(-0.55, 0.24, -0.55, 0.75), b = P(-0.15, 0.24, -0.55, 0.75); const hop = (from, dx, t) => P(from.x + dx * ease(t), 0.24 + 0.5 * env(t), -0.55, 0.75); if (u > 0.85) { const t = ease((u - 0.85) / 0.15); return [to(P(0.25, 0.24, -0.55, 0.75), a, t), to(P(0.65, 0.24, -0.55, 0.75), b, t)]; } return [u < 0.4 ? hop(a, 0.8, u / 0.4) : P(0.25, 0.24, -0.55, 0.75), u < 0.42 ? b : hop(b, 0.8, clamp((u - 0.42) / 0.4))]; }],
  pincer: ['Pincer', 'Closes in on you from both sides.', (u) => [-1, 1].map((k) => to(P(0.85 * k, 0.34, -0.3, 0.85), P(0.24 * k, 0.38, 0.02, 1), go(u)))],
  bloom: ['Bloom', 'Opens out from a point.', (u) => [[0, 0], [-0.42, 0], [0.42, 0], [0, 0.4], [-0.3, 0.27], [0.3, 0.27], [0, -0.24]].map(([x, y]) => to(P(0, 0.34, -0.55, 0.5), P(x, 0.34 + y, -0.55, 0.62), go(u)))],
  snake: ['Snake', 'A weaving line, one after another.', (u) => [0, 1, 2, 3].map((i) => { const t = clamp(u * 1.35 - 0.11 * i); return P(-0.9 + 1.8 * ease(t), 0.34 + 0.22 * Math.sin(t * TAU * 2), -0.55 + 0.16 * Math.sin(t * TAU * 2 + 1.6), 0.55, Math.min(1, t * 8, (1 - t) * 8)); })],
  shimmer: ['Shimmer', 'Sparkles around one spot.', (u) => [0, 1, 2, 3, 4, 5, 6].map((i) => P(((i * 0.37) % 1 - 0.5) * 0.7, 0.34 + ((i * 0.61) % 1 - 0.5) * 0.55, -0.55 + ((i * 0.83) % 1 - 0.5) * 0.3, 0.28, env(u) * (0.35 + 0.65 * Math.abs(Math.sin(u * 22 + i * 1.7)))))],
};

export interface Box { x: number; y: number; z: number; s: number; o: number }
export interface Move {
  key: string; name: string; text: string;
  at: (u: number) => Box[];
  /** Shortest and longest the move should take, in seconds. */
  min: number; max: number;
  /** How far it goes, from 0 to 1. Only big moves count against the limit of three at once. */
  size: number;
  /** True if it starts and ends on one box at home, so nothing needs to fade. */
  seamless: boolean;
}

const QUICK = new Set(['twitch', 'nod', 'hop', 'dip', 'flutter', 'tremble', 'dart', 'skip', 'tiptoe', 'twang', 'domino', 'spring', 'recoil', 'shake', 'bounce', 'stomp', 'pitch', 'zigzag', 'pendulum', 'corners']);
const LONG = new Set(['drift', 'creep', 'canopy', 'wallSound', 'surround', 'bloom', 'breathe', 'wrap', 'glide', 'snake', 'sway', 'shimmer', 'fan', 'swoop', 'flyPast', 'overHead', 'wallRun']);
const same = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + Math.abs(a.s - b.s) + Math.abs(a.o - b.o) < 1e-3;

export const MOVE_LIST: Record<string, Move> = {};
for (const key of Object.keys(MOVES)) {
  const [name, text, at] = MOVES[key];
  let size = 0;
  for (let k = 0; k <= 20; k++) {
    const boxes = at(k / 20);
    boxes.forEach((b, i) => { size = Math.max(size, Math.hypot(b.x * 0.8, (b.y - H.y) * 1.2, (b.z - H.z) * 0.8) * (i ? 0.8 : 1)); });
    if (boxes.length > 1) size = Math.max(size, 0.5);
  }
  const a = at(0), b = at(1);
  MOVE_LIST[key] = {
    key, name, text, at,
    min: QUICK.has(key) ? 0.5 : LONG.has(key) ? 1.5 : 0.9,
    max: QUICK.has(key) ? 1.3 : LONG.has(key) ? 4 : 2.6,
    size: Math.min(1, size),
    seamless: a.length === 1 && b.length === 1 && same(a[0], H) && same(b[0], H),
  };
}
