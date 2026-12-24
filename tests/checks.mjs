/** What the sound has to get right, whichever engine measured it. */
export function soundChecks(r) {
  return [
    ['a part that moves to your right is louder in the right ear', r.moved.right.r - r.moved.right.l > 4],
    ['a part that moves to your left is louder in the left ear', r.moved.left.l - r.moved.left.r > 4],
    ['a part split to both sides is even in both ears', Math.abs(r.moved.split.l - r.moved.split.r) < 2],
    [`a part split in two is not louder than one (${(Math.max(r.moved.split.l, r.moved.split.r) - Math.max(r.moved.one.l, r.moved.one.r)).toFixed(1)} dB)`, Math.max(r.moved.split.l, r.moved.split.r) - Math.max(r.moved.one.l, r.moved.one.r) < 3.5],
    ['a part on your left is louder in the left ear', r.left.l - r.left.r > 4],
    ['a part on your right is louder in the right ear', r.right.r - r.right.l > 4],
    ['straight ahead reaches both ears evenly', Math.abs(r.ahead.l - r.ahead.r) < 1.5],
    ['behind sounds different from ahead', Math.abs(r.ahead.bl - r.behind.bl) / r.ahead.bl > 0.05],
    ['turn right and what was ahead moves to your left ear', r.aheadTurnedRight.l - r.aheadTurnedRight.r > 4],
    ['far is quieter than near', r.near.l - r.far.l > 2.5],
    // Voices get their words from 2 to 5 kHz. The browser's 3D effect takes 4 to 7 dB of it off a sound behind you.
    [`a part to your side keeps its clarity (${r.clarity.side.toFixed(1)} dB against ahead)`, r.clarity.side > -4],
    [`a part behind and beside keeps its clarity (${r.clarity.behindSide.toFixed(1)} dB against ahead)`, r.clarity.behindSide > -4],
    [`a part right behind you keeps its clarity (${r.clarity.behind.toFixed(1)} dB against ahead)`, r.clarity.behind > -4],
    ['cut silence does not move the timing (within 1 ms)', Math.abs(r.clickCut - r.clickWhole) < 0.001],
    ['skipping lands on the right moment (within 1 ms)', Math.abs(r.clickSeek - r.clickCut) < 0.001],
    ['moving a part while it plays does not click', r.moveClick < 3],
    ['turning your head while it plays does not click', r.turnClick < 3],
    // Only measured where the run could record live sound.
    ...(r.live ? [['dragging and turning on a live clock does not tick', r.live.worst < 3 && r.live.seconds > 3]] : []),
    ['16 loud parts do not clip', r.peak <= 1],
    // Below 1 would stutter. Rendering is allowed to take its time, but playing must keep well ahead of the sound,
    // so these still leave room for a slow computer doing other things.
    [`a 16 part song has at least 2.5 times the speed it needs (${(20 / r.busySeconds).toFixed(1)} times)`, 20 / r.busySeconds > 2.5],
    [`a 6 part song has at least 3.5 times the speed it needs (${(20 / r.usualSeconds).toFixed(1)} times)`, 20 / r.usualSeconds > 3.5],
  ];
}
