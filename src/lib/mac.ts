/** What only the Mac app can do. In a browser the bridge does not exist and none of this shows. */
import { ENVELOPE_RATE } from './analyse';
import { ROLE_NAMES, roleFromName } from './roles';
import type { PartData, Role } from './types';

export interface Bridge { postMessage(message: Record<string, unknown>): Promise<unknown> }
export const macBridge = (): Bridge | null =>
  (window as unknown as { webkit?: { messageHandlers?: { room?: Bridge } } }).webkit?.messageHandlers?.room ?? null;

export type AirState = 'off' | 'waiting' | 'on' | 'denied';

/** What the Mac app can tell about head tracking, once a second while it is switched on. */
export interface AirInfo {
  /** Whether Room may use Motion & Fitness. */
  permission: 'allowed' | 'denied' | 'restricted' | 'not asked' | 'unknown';
  /** Whether the Mac says headphones that can report motion are there. */
  available: boolean;
  connected: 'yes' | 'no' | 'unknown';
  samples: number;
  /** Head data came in during the last two seconds. */
  live: boolean;
  /** The last thing the Mac complained about, in its own words. */
  problem: string;
}

/** What Coe's server said. Status 0 means it was not reached. */
export interface CoeReply { status: number; body?: Record<string, unknown> | null }

const RATE = 16000;

/** Coe's website says where its server is, so the address never has to be built into Room. */
const COE_CONFIG = 'https://coe.pmcstudios.uk/coe-config.json';

/**
 * Coe from a web page, for where there is no Mac app to ask for us. The browser adds the page's own address as
 * the sender, and Coe only answers addresses its owner has allowed. Same two questions as the app asks.
 */
export function webCoe(): Bridge {
  let server: Promise<string | null> | null = null;
  const where = () => {
    server ??= fetch(COE_CONFIG)
      .then((r) => r.json())
      .then((j: { server?: unknown }) => (typeof j.server === 'string' && j.server.startsWith('https://') ? j.server.replace(/\/$/, '') : null))
      .catch(() => null)
      .then((found) => { if (!found) server = null; return found; });
    return server;
  };
  const call = async (path: string, init?: RequestInit): Promise<CoeReply> => {
    const root = await where();
    if (!root) return { status: 0 };
    try {
      const r = await fetch(`${root}/${path}`, init);
      let body: CoeReply['body'] = null;
      try { body = await r.json(); } catch { /* no body */ }
      return { status: r.status, body };
    } catch { return { status: 0 }; }
  };
  return {
    postMessage: async (m) => {
      if (m.do === 'coeCheck') return call('me');
      if (m.do === 'coeHear') {
        const sound = Uint8Array.from(atob(String(m.audio)), (c) => c.charCodeAt(0));
        return call('hear', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: sound });
      }
      return null;
    },
  };
}

/** The loudest half minute of a part as a small mono WAV, which is what Coe listens to. */
export function excerpt(part: PartData, seconds = 30): Uint8Array {
  const span = Math.min(seconds, part.duration);
  const window_ = Math.max(1, Math.round(span * ENVELOPE_RATE));
  const e = part.envelope;
  let sum = 0, best = -1, at = 0;
  for (let i = 0; i < e.length; i++) {
    sum += e[i];
    if (i >= window_) sum -= e[i - window_];
    if (sum > best) { best = sum; at = Math.max(0, i - window_ + 1); }
  }
  const from = Math.min(at / ENVELOPE_RATE, Math.max(0, part.duration - span));
  const length = Math.round(span * RATE);
  const mixed = new Float32Array(length);
  for (const channel of part.channels) {
    for (const clip of channel) {
      const data = clip.buffer.getChannelData(0), rate = clip.buffer.sampleRate;
      const first = Math.max(0, Math.floor((clip.start - from) * RATE));
      const last = Math.min(length, Math.ceil((clip.start + clip.buffer.duration - from) * RATE));
      for (let i = first; i < last; i++) {
        // Each new sample is the average of the old ones it covers.
        const a = Math.max(0, Math.floor((from + i / RATE - clip.start) * rate));
        const b = Math.min(data.length, Math.floor((from + (i + 1) / RATE - clip.start) * rate));
        let s = 0;
        for (let k = a; k < b; k++) s += data[k];
        if (b > a) mixed[i] += s / (b - a) / part.channels.length;
      }
    }
  }
  return wav(mixed, RATE);
}

function wav(samples: Float32Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, out.length - 8, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return out;
}

export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

/** The kind of part a name Coe used stands for, if Room knows it. */
function roleFromCoe(name: string): Role | null {
  const text = name.toLowerCase()
    .replace(/synthesi[sz]er/g, 'synth')
    .replace(/string section|\bstring\b/g, 'strings')
    .replace(/drum ?set|drum machine/g, 'drums')
    .replace(/singing|singer|voices?\b/g, 'vocals');
  const found = roleFromName(`${text}.wav`);
  return found.known && found.role !== 'other' ? found.role : null;
}

/** Turns what Coe heard into a name for a part: the two it is surest of, or nothing. */
export function nameFromCoe(heard: unknown): { role: Role; name: string } | null {
  const h = (heard ?? {}) as { instruments?: { name?: unknown; confidence?: unknown }[]; voices?: unknown[] };
  const rank = (c: unknown) => (c === 'high' ? 0 : c === 'low' ? 2 : 1);
  const roles: Role[] = [];
  for (const item of [...(Array.isArray(h.instruments) ? h.instruments : [])].sort((a, b) => rank(a?.confidence) - rank(b?.confidence))) {
    if (typeof item?.name !== 'string' || rank(item.confidence) === 2) continue;
    const role = roleFromCoe(item.name);
    if (role && !roles.includes(role)) roles.push(role);
  }
  if (!roles.length && Array.isArray(h.voices) && h.voices.length) roles.push('vocal');
  if (!roles.length) return null;
  return { role: roles[0], name: roles.slice(0, 2).map((r) => ROLE_NAMES[r]).join(' + ') };
}
