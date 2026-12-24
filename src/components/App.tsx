'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import RoomView from './RoomView';
import CoeBox from './CoeBox';
import { Engine } from '../lib/engine';
import { dist, inRoom } from '../lib/acoustics';
import { ENVELOPE_RATE } from '../lib/analyse';
import { followHead } from '../lib/headtrack';
import { SEATS, place } from '../lib/layout';
import { filesFromDrop, isAudio, loadDemo, loadFiles } from '../lib/load';
import { mixFor } from '../lib/priority';
import { Plan, type Copy } from '../lib/plan';
import { MOVE_LIST } from '../lib/moves';
import { TRIGGERS } from '../lib/triggers';
import { macBridge, webCoe, type AirInfo, type AirState, type Bridge } from '../lib/mac';
import type { PartData, Role, Seat, Vec } from '../lib/types';

const HEAD_TRACKING = process.env.NEXT_PUBLIC_HEAD_TRACKING !== '0';
type Places = Record<Seat, Record<string, Vec>>;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const turnWords = (deg: number) => (Math.round(deg) === 0 ? 'Straight ahead' : `${Math.abs(Math.round(deg))}° ${deg < 0 ? 'left' : 'right'}`);

/** Where something is from where you sit, in plain words. */
/** Listens to every part for the movement. A song with one part has no moves. */
function planFor(parts: PartData[]) {
  return new Plan(parts.filter((p) => p.features).map((p) => ({ id: p.id, name: p.name, role: p.role, features: p.features! })));
}

function whereWords(pos: Vec, seat: Vec, yaw: number) {
  let a = ((Math.atan2(pos.x - seat.x, -(pos.z - seat.z)) - yaw) * 180) / Math.PI;
  a = ((((a + 180) % 360) + 360) % 360) - 180;
  const side = a < 0 ? 'left' : 'right';
  const m = Math.abs(a);
  const words = m < 22.5 ? 'Ahead' : m < 67.5 ? `Front ${side}` : m < 112.5 ? (a < 0 ? 'Left' : 'Right') : m < 157.5 ? `Behind ${side}` : 'Behind';
  return `${words} · ${dist(pos, seat).toFixed(1)} m`;
}

export default function App() {
  const [status, setStatus] = useState<'empty' | 'loading' | 'ready'>('empty');
  const [progress, setProgress] = useState({ done: 0, total: 1 });
  const [parts, setParts] = useState<PartData[]>([]);
  const [places, setPlaces] = useState<Places>({ band: {}, front: {} });
  const [seat, setSeat] = useState<Seat>('band');
  const [slider, setSlider] = useState(0);
  const [camera, setCamera] = useState<'off' | 'starting' | 'looking' | 'on'>('off');
  const [tracked, setTracked] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const [bridge, setBridge] = useState<Bridge | null>(null);
  // Known once the page has looked for the Mac app, so Coe is never asked the wrong way first.
  const [looked, setLooked] = useState(false);
  const [air, setAir] = useState<AirState>('off');
  const [airYaw, setAirYaw] = useState(0);
  const airWanted = useRef(false);
  const [airInfo, setAirInfo] = useState<AirInfo | null>(null);
  // Coe is asked through the Mac app when there is one, and straight from the page otherwise.
  const coe = useMemo(() => bridge ?? webCoe(), [bridge]);
  const [airSince, setAirSince] = useState(0);
  // Parts that move when the music does. The plan is worked out once, when the song is opened.
  const [movement, setMovement] = useState(true);
  const [plan, setPlan] = useState<Plan | null>(null);
  const moving = useRef(new Map<string, Copy[]>());

  const audio = useRef<{ ctx: AudioContext; engine: Engine } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const stopCamera = useRef<(() => void) | null>(null);
  const cameraTry = useRef(0);
  const busy = useRef(false);
  const envelopes = useRef(new Map<string, Float32Array>());

  const yawDeg = camera === 'on' ? tracked : air === 'on' ? airYaw : slider;
  const yaw = (yawDeg * Math.PI) / 180;
  const current = useRef({ seat, yaw, places });
  current.current = { seat, yaw, places };

  const getAudio = () => {
    if (!audio.current) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx({ latencyHint: 'balanced' });
      const engine = new Engine(ctx);
      engine.onEnded = () => { setPlaying(false); setTime(0); };
      audio.current = { ctx, engine };
    }
    return audio.current;
  };

  const load = async (source: File[] | 'demo') => {
    if (busy.current) return;
    const files = source === 'demo' ? [] : source.filter(isAudio);
    if (source !== 'demo' && !files.length) return setMessage({ text: 'Those are not sound files.', bad: true });
    busy.current = true;
    const before = parts.length ? 'ready' : 'empty';
    try {
      const { ctx, engine } = getAudio();
      engine.pause();
      setPlaying(false);
      setStatus('loading');
      setMessage(null);
      const report = (done: number, total: number) => setProgress({ done, total });
      const result = source === 'demo' ? await loadDemo(ctx, report) : await loadFiles(ctx, files, report);
      if (!result.parts.length) {
        setMessage({ text: result.failed.length ? `Could not read ${result.failed.join(', ')}.` : 'Those files are silent.', bad: true });
        setStatus(before);
        return;
      }
      const next: Places = { band: Object.fromEntries(place(result.parts, 'band')), front: Object.fromEntries(place(result.parts, 'front')) };
      const now = current.current;
      envelopes.current = new Map(result.parts.map((p) => [p.id, p.envelope]));
      engine.setParts([]);
      engine.setListener(SEATS[now.seat], now.yaw);
      engine.setParts(result.parts.map((p) => ({ id: p.id, channels: p.channels, width: p.width, duration: p.duration, envelope: p.envelope, mix: mixFor(p.role, result.parts.length), pos: next[now.seat][p.id] })));
      setPlan(planFor(result.parts));
      setParts(result.parts);
      setPlaces(next);
      setTime(0);
      setSelected(null);
      setStatus('ready');
      const notes: string[] = [];
      if (result.failed.length) notes.push(`Could not read ${result.failed.join(', ')}.`);
      if (result.silent.length) notes.push(`Left out as silent: ${result.silent.join(', ')}.`);
      if (result.parts.length === 1) notes.push('One file is one instrument. Split the song into parts to fill the room.');
      if (notes.length) setMessage({ text: notes.join(' '), bad: result.failed.length > 0 });
    } catch {
      setMessage({ text: 'Something went wrong opening those files.', bad: true });
      setStatus(before);
    } finally {
      busy.current = false;
    }
  };

  // In the Mac app, AirPods say which way your head is turned.
  useEffect(() => {
    const found = macBridge();
    setLooked(true);
    if (!found) return;
    setBridge(found);
    const news = (e: Event) => {
      const { state, yaw: turned } = (e as CustomEvent<{ state: AirState; yaw: number }>).detail;
      if (!airWanted.current) return;
      setAir(state);
      if (state === 'on') setAirYaw(Math.round((turned * 180) / Math.PI));
      if (state === 'denied') airWanted.current = false;
    };
    const report = (e: Event) => setAirInfo((e as CustomEvent<AirInfo>).detail);
    window.addEventListener('room-head', news);
    window.addEventListener('room-air', report);
    return () => { window.removeEventListener('room-head', news); window.removeEventListener('room-air', report); };
  }, []);

  // How long head tracking has been waiting, so the checklist only shows when it is taking too long.
  useEffect(() => {
    if (air !== 'waiting') { setAirSince(0); return; }
    const began = Date.now();
    const tick = setInterval(() => setAirSince(Math.round((Date.now() - began) / 1000)), 1000);
    return () => clearInterval(tick);
  }, [air]);

  const following = air === 'waiting' || air === 'on';
  const switchAir = () => {
    if (!bridge) return;
    airWanted.current = !following;
    setAir(following ? 'off' : 'waiting');
    setAirYaw(0);
    setAirInfo(null);
    void bridge.postMessage({ do: following ? 'headStop' : 'headStart' });
  };

  const retryAir = () => {
    if (!bridge) return;
    airWanted.current = true;
    setAir('waiting');
    setAirYaw(0);
    setAirInfo(null);
    void bridge.postMessage({ do: 'headStop' }).then(() => bridge.postMessage({ do: 'headStart' }));
  };

  // Read through a ref, because Coe answers long after the button was pressed, sometimes after another song is open.
  const loaded = useRef(parts);
  loaded.current = parts;

  // Coe names parts one after another, so the moves are worked out once it has gone quiet.
  const replanTimer = useRef(0);
  const replan = () => {
    window.clearTimeout(replanTimer.current);
    replanTimer.current = window.setTimeout(() => setPlan(planFor(loaded.current)), 500);
  };

  /** Coe has said what a part is, so it takes that kind of place and mix. */
  const named = (part: PartData, role: Role, name: string) => {
    const list = loaded.current;
    if (!list.includes(part)) return;
    const id = part.id;
    const taken = list.filter((p) => p.id !== id && p.name.replace(/ \d+$/, '') === name).length;
    const next = list.map((p) => (p === part ? { ...p, role, name: taken ? `${name} ${taken + 1}` : name } : p));
    loaded.current = next;
    const engine = audio.current?.engine;
    const playingNow = engine?.playing ?? false;
    if (playingNow) engine?.pause();
    engine?.setPartMix(id, mixFor(role, next.length));
    const band = place(next, 'band').get(id)!, front = place(next, 'front').get(id)!;
    engine?.setPartPosition(id, current.current.seat === 'band' ? band : front);
    if (playingNow) engine?.play();
    replan();
    setParts(next);
    setPlaces((old) => ({ band: { ...old.band, [id]: band }, front: { ...old.front, [id]: front } }));
  };

  // Turning your head, or changing seat, moves your ears.
  useEffect(() => { audio.current?.engine.setListener(SEATS[seat], yaw); }, [seat, yaw]);
  useEffect(() => {
    const engine = audio.current?.engine;
    if (engine) for (const [id, pos] of Object.entries(current.current.places[seat])) engine.setPartPosition(id, pos);
  }, [seat]);

  // While the song plays, each part that has a move planned is heard, and drawn, where that move has taken it.
  useEffect(() => {
    const engine = audio.current?.engine;
    if (!playing || !movement || !plan || !engine) return;
    const timer = window.setInterval(() => {
      const { seat: at, places: all } = current.current;
      const t = engine.time + 0.06;
      for (const p of loaded.current) {
        const home = all[at][p.id];
        if (!home) continue;
        const copies = plan.copies(p.id, t, home, SEATS[at]);
        if (copies) { moving.current.set(p.id, copies); engine.setPartCopies(p.id, copies); }
        else if (moving.current.has(p.id)) { moving.current.delete(p.id); engine.setPartCopies(p.id, null); }
      }
    }, 33);
    return () => {
      window.clearInterval(timer);
      for (const id of moving.current.keys()) engine.setPartCopies(id, null);
      moving.current.clear();
    };
  }, [playing, movement, plan]);

  const move = useCallback((id: string, to: Vec) => {
    const pos = inRoom(to);
    const s = current.current.seat;
    audio.current?.engine.setPartPosition(id, pos);
    setPlaces((old) => ({ ...old, [s]: { ...old[s], [id]: pos } }));
  }, []);

  const toggle = useCallback(async () => {
    const a = audio.current;
    if (!a || busy.current) return;
    if (a.engine.playing) {
      a.engine.pause();
      setPlaying(false);
      setTime(a.engine.time);
      return;
    }
    await a.ctx.resume();
    a.engine.play();
    setPlaying(a.engine.playing);
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setTime(audio.current?.engine.time ?? 0), 80);
    return () => window.clearInterval(timer);
  }, [playing]);

  const levelOf = useCallback((id: string) => {
    const e = envelopes.current.get(id);
    return e?.[Math.floor((audio.current?.engine.time ?? 0) * ENVELOPE_RATE)] ?? 0;
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Space plays and pauses, sliders included. On a button it presses the button, as usual.
      if (e.key === ' ' && status === 'ready' && !target.closest('button, input:not([type="range"])')) {
        e.preventDefault();
        void toggle();
        return;
      }
      if (target.closest('input, [role="radiogroup"]')) return;
      const step = e.shiftKey ? 1 : 0.25;
      const way: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const d = way[e.key];
      if (!d || !selected) return;
      const pos = current.current.places[current.current.seat][selected];
      if (!pos) return;
      e.preventDefault();
      move(selected, { x: pos.x + d[0], y: pos.y, z: pos.z + d[1] });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [selected, status, move, toggle]);

  const switchCamera = async () => {
    const attempt = ++cameraTry.current;
    if (camera !== 'off') {
      stopCamera.current?.();
      stopCamera.current = null;
      setCamera('off');
      return;
    }
    setCamera('starting');
    setTracked(0);
    try {
      const stop = await followHead(`${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/facemesh/`, (r) => {
        if (attempt !== cameraTry.current) return;
        setCamera('on');
        setTracked(Math.round((r * 180) / Math.PI));
      });
      if (attempt !== cameraTry.current) return stop();
      stopCamera.current = stop;
      // The camera is running. Until it has seen a face, say so.
      setCamera((c) => (c === 'starting' ? 'looking' : c));
    } catch (error) {
      if (attempt !== cameraTry.current) return;
      setCamera('off');
      const refused = (error as Error)?.name === 'NotAllowedError';
      setMessage({ text: refused ? 'The camera was not allowed.' : 'The camera could not start.', bad: true });
    }
  };
  useEffect(() => () => stopCamera.current?.(), []);

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void filesFromDrop(e.dataTransfer).then((f) => { if (f.length) void load(f); });
  };

  const seatKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    setSeat(seat === 'band' ? 'front' : 'band');
    const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('button');
    buttons[seat === 'band' ? 1 : 0].focus();
  };

  const ready = status === 'ready';
  const duration = audio.current?.engine.duration ?? 0;
  const shown = scrub ?? time;
  const commit = () => {
    if (scrub === null) return;
    const engine = audio.current?.engine;
    engine?.seek(scrub);
    setTime(engine?.time ?? 0);
    setScrub(null);
  };
  const positions = places[seat];
  const doing = (id: string) => (playing && movement && plan ? plan.active(id, shown) : null);
  const level = (id: string) => (playing ? Math.min(1, levelOf(id) * 1.2) : 0);

  return (
    <div
      className={`app ${ready ? 'has-song' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={drop}
    >
      <header className="bar">
        <h1>Room</h1>
        {ready && <button type="button" className="btn small" onClick={() => input.current?.click()}>Open another song</button>}
      </header>
      <input
        ref={input} type="file" multiple hidden accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.opus,.aac,.aiff"
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) void load(f); }}
      />

      <main className="main">
        <div className="stage">
          <section className={`room ${over ? 'drop' : ''}`} aria-label="The room">
            <RoomView
              parts={ready ? parts : []} positions={positions} listener={SEATS[seat]} yaw={yaw} playing={playing} moving={moving}
              selected={selected} levelOf={levelOf} onMove={move} onSelect={setSelected}
            />
            {status === 'empty' && (
              <div className="centre">
                <div className="box note">
                  <p>Add one file for each instrument to fill the room.</p>
                  <div className="row">
                    <button type="button" className="btn primary" onClick={() => input.current?.click()}>Add parts</button>
                    <button type="button" className="btn" onClick={() => void load('demo')}>Try a test tune</button>
                  </div>
                </div>
              </div>
            )}
            {status === 'loading' && (
              <div className="centre">
                <div className="box note" role="status">
                  <p>Getting parts ready: {Math.min(progress.done + 1, progress.total)} of {progress.total}</p>
                  <span className="progress"><i style={{ transform: `scaleX(${(progress.done + 0.5) / (progress.total + 0.5)})` }} /></span>
                </div>
              </div>
            )}
            {message && (
              <div className={`message ${message.bad ? 'bad' : ''}`} role={message.bad ? 'alert' : 'status'}>
                <span>{message.text}</span>
                <button type="button" aria-label="Close message" onClick={() => setMessage(null)}>×</button>
              </div>
            )}
          </section>

          {ready && (
            <div className="transport">
              <button type="button" className="btn primary play" onClick={() => void toggle()}>{playing ? 'Pause' : 'Play'}</button>
              <input
                type="range" className="sld-in" aria-label="Place in the song" aria-valuetext={`${clock(shown)} of ${clock(duration)}`}
                min={0} max={duration || 1} step={0.1} value={shown}
                style={{ '--f': shown / (duration || 1) } as React.CSSProperties}
                onChange={(e) => setScrub(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
              />
              <span className="clock">{clock(shown)} / {clock(duration)}</span>
            </div>
          )}
        </div>

        {ready && (
          <aside className="side">
            <section className="box parts">
              <h2 className="head">Parts <span>{parts.length}</span></h2>
              <ul className="list">
                {parts.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="part" aria-pressed={selected === p.id} onClick={() => setSelected(p.id)}>
                      <span className="name">{p.name}</span>
                      <span className="where" title={doing(p.id) ? TRIGGERS[doing(p.id)!.ev.trigger - 1]?.label : undefined}>{doing(p.id) ? MOVE_LIST[doing(p.id)!.ev.move].name : positions[p.id] && whereWords(positions[p.id], SEATS[seat], yaw)}</span>
                      <span className="meter" aria-hidden="true"><i style={{ transform: `scaleX(${level(p.id)})` }} /></span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="hint">Drag one, or pick it and use the arrow keys.</p>
            </section>

            <section className="box you-box">
              <h2 className="head">You</h2>
              <div className="pad">
                <div className="seg" role="radiogroup" aria-label="Seat" onKeyDown={seatKey}>
                  {([['band', 'Inside the band'], ['front', 'Front row']] as const).map(([id, name]) => (
                    <button key={id} type="button" role="radio" aria-checked={seat === id} tabIndex={seat === id ? 0 : -1} onClick={() => setSeat(id)}>{name}</button>
                  ))}
                </div>
                <div className="swt">
                  <span><span className="swt-l" id="mov">Movement</span><span className="swt-h">Parts move with the music</span></span>
                  <button type="button" className="swt-b" role="switch" aria-checked={movement} aria-labelledby="mov" onClick={() => setMovement((v) => !v)}><i /></button>
                </div>
                <label className="turn" htmlFor="turn"><span>Head turn</span><output>{camera === 'starting' ? 'Starting camera' : camera === 'looking' ? 'Looking for you' : air === 'waiting' ? 'Waiting for AirPods' : turnWords(yawDeg)}</output></label>
                <input
                  id="turn" type="range" className="sld-in" min={-180} max={180} step={5} value={camera === 'on' ? tracked : air === 'on' ? airYaw : slider}
                  disabled={camera !== 'off' || following} aria-valuetext={turnWords(yawDeg)}
                  style={{ '--f': (yawDeg + 180) / 360 } as React.CSSProperties}
                  onChange={(e) => setSlider(Number(e.target.value))}
                />
                {bridge && (
                  <div className="swt">
                    <span><span className="swt-l" id="air">Follow my AirPods</span><span className="swt-h">AirPods Pro, 3, 4 or Max</span></span>
                    <button type="button" className="swt-b" role="switch" aria-checked={following} aria-labelledby="air" onClick={switchAir}><i /></button>
                  </div>
                )}
                {air === 'waiting' && airSince < 5 && <p className="hint plain">Looking for your AirPods.</p>}
                {(air === 'denied' || (air === 'waiting' && airSince >= 5)) && <AirCheck info={airInfo} denied={air === 'denied'} bridge={bridge} onRetry={retryAir} />}
                {air === 'on' && <button type="button" className="btn small" onClick={() => void bridge?.postMessage({ do: 'front' })}>This is front</button>}
                {HEAD_TRACKING && !bridge && (
                  <div className="swt">
                    <span><span className="swt-l" id="cam">Follow my head</span><span className="swt-h">Uses your camera</span></span>
                    <button type="button" className="swt-b" role="switch" aria-checked={camera !== 'off'} aria-labelledby="cam" onClick={() => void switchCamera()}><i /></button>
                  </div>
                )}
                {HEAD_TRACKING && !bridge && camera !== 'off' && <p className="hint plain">Look at the screen as it starts. The picture stays on this computer.</p>}
              </div>
            </section>

            {looked && <CoeBox bridge={coe} parts={parts} onNamed={named} />}
          </aside>
        )}
      </main>
    </div>
  );
}

/** What is in the way of head tracking, row by row, with the one thing to do about it. */
function AirCheck({ info, denied, bridge, onRetry }: { info: AirInfo | null; denied: boolean; bridge: Bridge | null; onRetry: () => void }) {
  const blocked = denied || info?.permission === 'denied' || info?.permission === 'restricted';
  const rows: [string, string, 'good' | 'bad' | 'wait'][] = [
    ['Room may use Motion & Fitness', blocked ? 'No' : info?.permission === 'allowed' ? 'Yes' : 'Not asked yet', blocked ? 'bad' : info?.permission === 'allowed' ? 'good' : 'wait'],
    ['AirPods connected to this Mac', info?.connected === 'yes' ? 'Yes' : info?.connected === 'no' ? 'No' : 'Not known', info?.connected === 'yes' ? 'good' : info?.connected === 'no' ? 'bad' : 'wait'],
    ['Head data arriving', info?.live ? 'Yes' : 'Not yet', info?.live ? 'good' : 'wait'],
  ];
  const next = blocked
    ? 'Switch Room on in Motion & Fitness, then turn Follow my AirPods off and on.'
    : info?.permission === 'not asked'
      ? 'The Mac should be asking. If no question came up, open Motion & Fitness and switch Room on.'
      : info?.connected === 'no'
        ? 'Put the AirPods in your ears and choose them under Sound in the menu bar.'
        : 'Only AirPods Pro, 3, 4 and Max can do this. They must be in your ears, chosen for sound, and not used as a microphone by another app.';
  return (
    <div className="aircheck" role="status">
      <ul>
        {rows.map(([name, value, kind]) => <li key={name}><span>{name}</span><b className={kind}>{value}</b></li>)}
      </ul>
      <p className="hint plain">{next}</p>
      {info?.problem && <p className="hint plain small-print">The Mac said: {info.problem}</p>}
      <div className="row">
        {(blocked || info?.permission === 'not asked') && <button type="button" className="btn small" onClick={() => void bridge?.postMessage({ do: 'motionSettings' })}>Open Motion &amp; Fitness</button>}
        <button type="button" className="btn small" onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}
