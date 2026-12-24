import type { PartData } from './types';
import { preparing } from './analyse';
import { featuring } from './features';
import { ROLE_ORDER, roleFromName } from './roles';
import { WIDTHS } from './layout';
import { makeDemo } from './demo';

const AUDIO = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|aif|aiff|webm|mp4)$/i;
export const isAudio = (file: File) => AUDIO.test(file.name) || file.type.startsWith('audio/');

export interface Loaded { parts: PartData[]; silent: string[]; failed: string[] }

/** Gives the screen a moment to redraw. A message is used because timers slow to a crawl in a hidden tab. */
const breathe = () => new Promise<void>((r) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); r(); };
  channel.port2.postMessage(null);
});

/** A whole song on its own stands as wide as a pair of speakers, so its own left and right stay clear. */
const WHOLE_WIDTH = 3;

async function build(ctx: BaseAudioContext, file: string, input: Float32Array[], rate: number, index: number, whole = false) {
  const { role, label } = roleFromName(file);
  const width = input.length > 1 ? (whole ? WHOLE_WIDTH : WIDTHS[role] ?? 0) : 0;
  const steps = preparing(input, rate, width > 0, (length, r) => ctx.createBuffer(1, length, r));
  let step = steps.next();
  for (let last = performance.now(); !step.done; step = steps.next()) {
    if (performance.now() - last < 30) continue;
    await breathe();
    last = performance.now();
  }
  const ready = step.value;
  const pitched = !['drums', 'kick', 'snare', 'toms', 'hats', 'cymbals'].includes(role);
  const listening = featuring(input, rate, pitched);
  let heard = listening.next();
  for (let last = performance.now(); !heard.done; heard = listening.next()) {
    if (performance.now() - last < 30) continue;
    await breathe();
    last = performance.now();
  }
  const part: PartData = {
    features: heard.value,
    id: `p${index}`, name: label, role, width,
    channels: ready.channels, envelope: ready.envelope, duration: ready.duration,
  };
  return { part, empty: ready.empty };
}

function finish(parts: PartData[]): PartData[] {
  parts.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name));
  const seen = new Map<string, number>();
  for (const part of parts) {
    const n = (seen.get(part.name) ?? 0) + 1;
    seen.set(part.name, n);
    if (n > 1) part.name = `${part.name} ${n}`;
  }
  return parts;
}

/** Decodes one file at a time, so memory does not spike on long songs. Everything is ready before play. */
export async function loadFiles(ctx: BaseAudioContext, files: File[], onProgress: (done: number, total: number) => void): Promise<Loaded> {
  const out: Loaded = { parts: [], silent: [], failed: [] };
  for (let i = 0; i < files.length; i++) {
    onProgress(i, files.length);
    await breathe();
    try {
      const audio = await ctx.decodeAudioData(await files[i].arrayBuffer());
      const input = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, c) => audio.getChannelData(c));
      const { part, empty } = await build(ctx, files[i].name, input, audio.sampleRate, i, files.length === 1);
      if (empty) out.silent.push(files[i].name);
      else out.parts.push(part);
    } catch {
      out.failed.push(files[i].name);
    }
  }
  onProgress(files.length, files.length);
  finish(out.parts);
  return out;
}

export async function loadDemo(ctx: BaseAudioContext, onProgress: (done: number, total: number) => void): Promise<Loaded> {
  onProgress(0, 1);
  await breathe();
  const tracks = makeDemo(ctx.sampleRate);
  const parts: PartData[] = [];
  for (let i = 0; i < tracks.length; i++) {
    onProgress(i, tracks.length);
    await breathe();
    parts.push((await build(ctx, tracks[i].file, tracks[i].channels, ctx.sampleRate, i)).part);
  }
  return { parts: finish(parts), silent: [], failed: [] };
}

/** Files from a drop, including whole folders such as the one a splitter makes. */
export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  const entries = Array.from(data.items).map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return Array.from(data.files);
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry, depth: number): Promise<void> => {
    if (out.length >= 64 || depth > 4) return;
    if (entry.isFile) {
      out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const child of batch) await walk(child, depth + 1);
    }
  };
  for (const entry of entries) await walk(entry, 0);
  return out;
}
