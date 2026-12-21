/** Follows which way your head is turned, using the webcam. Nothing leaves the computer. */

export interface Point { x: number; y: number; z: number }

/**
 * Head turn from two face points: the two sides of the face, as MediaPipe numbers them (234 is your right,
 * 454 is your left). Positive means you have turned to your right.
 */
export const yawFromFace = (right: Point, left: Point) => -Math.atan2(left.z - right.z, left.x - right.x);

function script(src: string) {
  return new Promise<void>((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => { el.remove(); reject(new Error('load')); };
    document.head.appendChild(el);
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function followHead(base: string, onYaw: (yaw: number) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' }, audio: false });
  let stopped = false;
  let mesh: any = null;
  const stop = () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
    void mesh?.close?.();
  };
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    await script(`${base}face_mesh.js`);
    mesh = new (window as any).FaceMesh({ locateFile: (file: string) => `${base}${file}` });
    mesh.setOptions({ maxNumFaces: 1, refineLandmarks: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    let zero = 0, count = 0, smooth = 0;
    mesh.onResults((result: any) => {
      const face = result.multiFaceLandmarks?.[0];
      if (!face || stopped) return;
      const raw = yawFromFace(face[234], face[454]);
      // The first few readings are taken as "facing the screen".
      if (count < 8) { zero += (raw - zero) / ++count; return; }
      smooth += 0.4 * (raw - zero - smooth);
      onYaw(smooth);
    });
    await mesh.send({ image: video });
    const tick = async () => {
      if (stopped) return;
      const began = performance.now();
      try { await mesh.send({ image: video }); } catch { /* a dropped frame does not matter */ }
      setTimeout(tick, Math.max(0, 50 - (performance.now() - began)));
    };
    void tick();
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}
