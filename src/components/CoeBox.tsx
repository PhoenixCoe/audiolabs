'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { base64, excerpt, nameFromCoe, type Bridge, type CoeReply } from '../lib/mac';
import type { PartData, Role } from '../lib/types';

/** Coe's own mark. */
const Mark = () => (
  <svg className="coe-mark" viewBox="0 0 64 64" aria-hidden="true">
    <rect x="7" y="7" width="57" height="57" fill="#1A4934" /><rect width="57" height="57" fill="#171717" /><rect x="3" y="3" width="51" height="51" fill="#F2E4CE" />
    <g transform="translate(-17.911 5.184) scale(0.05829)">
      <path fill="#337957" fillRule="evenodd" d="M786.886 22.9033C790.107 14.1976 802.421 14.1978 805.643 22.9033L825.213 75.79C875.855 212.649 983.761 320.556 1120.62 371.198L1173.51 390.768C1182.21 393.989 1182.21 406.304 1173.51 409.525L1120.62 429.095C983.761 479.737 875.855 587.643 825.213 724.503L805.643 777.39C802.421 786.095 790.107 786.095 786.886 777.39L767.316 724.503C716.674 587.643 608.768 479.737 471.908 429.095L419.021 409.525C410.316 406.304 410.316 393.989 419.021 390.768L471.908 371.198C608.768 320.556 716.674 212.65 767.316 75.79L786.886 22.9033ZM796.265 272.595C726.494 272.595 669.934 329.155 669.934 398.926C669.934 468.696 726.494 525.257 796.265 525.257C866.035 525.257 922.595 468.696 922.596 398.926C922.596 329.155 866.035 272.595 796.265 272.595Z" />
    </g>
  </svg>
);

type Link = 'checking' | 'ready' | 'refused' | 'offline';

const said = (reply: CoeReply) => {
  const message = (reply.body?.error as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' && message ? message : 'Coe could not be reached.';
};

interface Props {
  bridge: Bridge;
  parts: PartData[];
  onNamed: (part: PartData, role: Role, name: string) => void;
}

/** Coe listens to a part whose file name did not say what it is, and names it. */
export default function CoeBox({ bridge, parts, onNamed }: Props) {
  const [link, setLink] = useState<Link>('checking');
  const [left, setLeft] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  // Stops the listening if this box goes away, as it does when another song is opened.
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);

  // Asking how Coe is costs nothing: no listen is used.
  const check = useCallback(async () => {
    setLink('checking');
    const reply = (await bridge.postMessage({ do: 'coeCheck' }).catch(() => ({ status: 0 }))) as CoeReply;
    if (reply.status === 200) {
      const hear = (reply.body?.quotas as { hear?: { used: number; limit: number } } | undefined)?.hear;
      setLeft(hear ? Math.max(0, hear.limit - hear.used) : null);
      setLink('ready');
    } else {
      setNote(reply.status ? said(reply) : '');
      setLink(reply.status === 403 ? 'refused' : 'offline');
    }
  }, [bridge]);
  useEffect(() => { void check(); }, [check]);

  const unnamed = parts.filter((p) => p.role === 'other');

  const ask = async () => {
    setAsking(true);
    setNote('');
    for (const part of unnamed) {
      if (gone.current) break;
      const audio = base64(excerpt(part));
      const reply = (await bridge.postMessage({ do: 'coeHear', audio }).catch(() => ({ status: 0 }))) as CoeReply;
      if (gone.current) break;
      if (reply.status !== 200) { setNote(said(reply)); break; }
      const name = nameFromCoe(reply.body?.heard);
      if (name) onNamed(part, name.role, name.name);
      else setNote(`Coe could not tell what is in ${part.name}.`);
    }
    setAsking(false);
    const reply = (await bridge.postMessage({ do: 'coeCheck' }).catch(() => ({ status: 0 }))) as CoeReply;
    const hear = (reply.body?.quotas as { hear?: { used: number; limit: number } } | undefined)?.hear;
    if (hear) setLeft(Math.max(0, hear.limit - hear.used));
  };

  const status = link === 'checking' ? 'Checking' : link === 'refused' ? 'Coe is not letting Room in yet.' : link === 'offline' ? note || 'Coe could not be reached.'
    : left === null ? 'Connected' : `${left} ${left === 1 ? 'listen' : 'listens'} left today`;

  return (
    <section className="box coe-box">
      <h2 className="head"><span className="coe-name"><Mark />Coe</span></h2>
      <div className="pad">
        <p className="hint plain" role="status">{status}</p>
        {(link === 'refused' || link === 'offline') && <button type="button" className="btn small" onClick={() => void check()}>Try again</button>}
        {link === 'ready' && unnamed.length > 0 && (
          <>
            <button type="button" className="btn" disabled={asking || left === 0} onClick={() => void ask()}>
              {asking ? 'Coe is listening' : unnamed.length === 1 ? `Name “${unnamed[0].name}”` : `Name ${unnamed.length} parts`}
            </button>
            <p className="hint plain">Sends Coe up to 30 seconds of {unnamed.length === 1 ? 'that part' : 'each, one listen apiece'}.</p>
          </>
        )}
        {link === 'ready' && !unnamed.length && <p className="hint plain">Every part has a name.</p>}
        {link === 'ready' && note && <p className="hint plain" role="alert">{note}</p>}
      </div>
    </section>
  );
}
