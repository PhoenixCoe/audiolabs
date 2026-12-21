/** Head tracking runs from files served by the app itself. This copies them out of the installed package. */
import { cp, mkdir, readdir } from 'node:fs/promises';

const from = new URL('../node_modules/@mediapipe/face_mesh/', import.meta.url);
const to = new URL('../public/facemesh/', import.meta.url);
await mkdir(to, { recursive: true });
for (const file of await readdir(from)) {
  if (/\.(wasm|data|binarypb|js)$/.test(file)) await cp(new URL(file, from), new URL(file, to));
}
