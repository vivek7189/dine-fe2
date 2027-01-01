'use client';

// dineopen.com/tv — the one link for every TV (Smart TV browser, Fire TV / Android box, old tablet).
// Not paired: a 6-letter code + QR. The owner scans it with a logged-in phone (or types the code in
// More → TV Screens) and picks what the TV shows; this page picks up the screen token by itself.
// Paired: menu board / token display / self-order kiosk here, kitchen display on /kitchen-display
// (as a kitchen login).
// What it shows is re-read every minute, so the owner can switch or remove it from the dashboard.
// Backend: utils/screens.js, routes/screenRoutes.js.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import MenuBoard from '../../components/screens/MenuBoard';
import Kiosk from '../../components/kiosk/Kiosk';
import TokenDisplayPage from '../token-display/page';
import {
  getScreenToken, saveScreenToken, clearScreenToken, loadScreenMe, becomeKitchenLogin, keepAwake, screenApiBase,
} from '../../lib/screens';
import { auth } from '../../../firebase';

const BG = '#0c0f14';

async function liveUpdatesSignIn() {
  // Realtime order events (RTDB) need a Firebase session — same fallback a staff login uses.
  try {
    if (auth && !auth.currentUser) {
      const { signInAnonymously } = await import('firebase/auth');
      await signInAnonymously(auth);
    }
  } catch { /* the kitchen screen also refreshes on a timer */ }
}

// Someone's normal login on this browser (not a TV screen).
function normalLogin() {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    if (!localStorage.getItem('authToken') || !u) return null;
    if (u.screen) return null;
    return u;
  } catch { return null; }
}

export default function TvPage() {
  const router = useRouter();
  const [mode, setMode] = useState('checking'); // checking | confirm | pairing | showing | offline
  const [me, setMe] = useState(null);
  const [login, setLogin] = useState(null);
  const [msg, setMsg] = useState('');

  const apply = useCallback(async (r) => {
    if (r.removed) { clearScreenToken(); setMe(null); setMode('pairing'); return; }
    if (r.error) { setMsg(r.error); setMode((m) => (m === 'showing' ? m : 'offline')); return; }
    setMsg('');
    if (r.screen.kind === 'kitchen') {
      becomeKitchenLogin(r.screen, r.restaurant);
      await liveUpdatesSignIn();
      router.replace('/kitchen-display');
      return;
    }
    setMe((prev) => (prev && JSON.stringify(prev) === JSON.stringify(r) ? prev : r));
    setMode('showing');
  }, [router]);

  // first look: paired already? someone logged in here?
  useEffect(() => {
    if (getScreenToken()) { loadScreenMe().then(apply); return; }
    const u = normalLogin();
    if (u) { setLogin(u); setMode('confirm'); return; }
    setMode('pairing');
  }, [apply]);

  // paired: re-read what to show every minute; offline: retry every 15 s
  useEffect(() => {
    if (mode !== 'showing' && mode !== 'offline') return undefined;
    const t = setInterval(() => loadScreenMe().then(apply), mode === 'offline' ? 15000 : 60000);
    return () => clearInterval(t);
  }, [mode, apply]);

  useEffect(() => (mode === 'showing' ? keepAwake() : undefined), [mode]);

  const onPaired = useCallback((token) => {
    saveScreenToken(token);
    setMode('checking');
    loadScreenMe().then(apply);
  }, [apply]);

  if (mode === 'showing' && me) {
    return (
      <>
        {me.screen.kind === 'menu' && <MenuBoard restaurantId={me.restaurant.id} restaurant={me.restaurant} settings={me.screen.settings} />}
        {me.screen.kind === 'token' && <TokenDisplayPage screenToken={getScreenToken()} screenRestaurantId={me.restaurant.id} />}
        {me.screen.kind === 'kiosk' && <Kiosk screen={me.screen} restaurant={me.restaurant} />}
        <TvChrome touch={me.screen.kind === 'kiosk'} />
        {msg && <div style={{ position: 'fixed', top: 8, left: '50%', transform: 'translateX(-50%)', background: '#b45309', color: '#fff', padding: '4px 12px', borderRadius: 8, fontSize: 13, zIndex: 50 }}>{msg}</div>}
      </>
    );
  }
  if (mode === 'confirm' && login) {
    return (
      <Centered>
        <div style={{ fontSize: 26, fontWeight: 800 }}>Use this device as a TV screen?</div>
        <div style={{ color: '#94a3b8', fontSize: 17, maxWidth: 560, lineHeight: 1.5 }}>
          This browser is logged in to DineOpen as <b style={{ color: '#f8fafc' }}>{login.name || login.email || login.phone || 'a user'}</b>.
          Turning it into a TV screen logs that out here.
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Btn primary onClick={() => {
            import('../../lib/api').then(({ default: apiClient }) => { apiClient.forceLogout(); setMode('pairing'); });
          }}>Yes, use as TV screen</Btn>
          <Btn onClick={() => router.replace('/home')}>No, go back</Btn>
        </div>
      </Centered>
    );
  }
  if (mode === 'pairing') return <Pairing onPaired={onPaired} />;
  return (
    <Centered>
      <div style={{ color: '#94a3b8', fontSize: 20 }}>{mode === 'offline' ? (msg || 'Reconnecting…') : 'Loading…'}</div>
    </Centered>
  );
}

// Pairing code + QR. A new code is made when one runs out; the TV polls until it is claimed.
function Pairing({ onPaired }) {
  const [pair, setPair] = useState(null);
  const [qr, setQr] = useState('');
  const [err, setErr] = useState('');
  const [left, setLeft] = useState(0);
  const done = useRef(false);

  const make = useCallback(async () => {
    setErr('');
    try {
      const r = await fetch(`${screenApiBase()}/api/public/screens/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d?.error || 'Could not get a code');
      setPair(d);
      const link = `${window.location.origin}/tv/pair?code=${d.code}`;
      setQr(await QRCode.toDataURL(link, { margin: 1, width: 480, color: { dark: '#0c0f14', light: '#ffffff' } }));
    } catch (e) {
      setPair(null);
      setErr(e.message === 'Failed to fetch' ? 'No internet — retrying…' : e.message);
    }
  }, []);

  useEffect(() => { make(); }, [make]);
  useEffect(() => { if (err) { const t = setTimeout(make, 10000); return () => clearTimeout(t); } return undefined; }, [err, make]);

  // poll for the owner's claim
  useEffect(() => {
    if (!pair) return undefined;
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch(`${screenApiBase()}/api/public/screens/pair/${pair.pairId}?s=${encodeURIComponent(pair.secret)}`, { cache: 'no-store' });
        const d = await r.json();
        if (!alive || done.current) return;
        if (d.status === 'paired' && d.token) { done.current = true; onPaired(d.token); return; }
        if (d.status === 'expired' || d.status === 'unknown') make();
      } catch { /* next poll */ }
    };
    const t = setInterval(poll, pair.pollEveryMs || 3000);
    return () => { alive = false; clearInterval(t); };
  }, [pair, make, onPaired]);

  useEffect(() => {
    if (!pair) return undefined;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(pair.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [pair]);

  const code = pair ? `${pair.code.slice(0, 3)} ${pair.code.slice(3)}` : '';
  return (
    <div style={{ position: 'fixed', inset: 0, background: BG, color: '#f8fafc', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '4vmin', overflow: 'auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6vmin', flexWrap: 'wrap', justifyContent: 'center', maxWidth: 1400 }}>
        <div style={{ maxWidth: 620, minWidth: 280 }}>
          <div style={{ fontSize: 'clamp(14px, 2.2vmin, 22px)', fontWeight: 700, letterSpacing: '0.18em', color: '#fbbf24', textTransform: 'uppercase' }}>DineOpen TV</div>
          <div style={{ fontSize: 'clamp(26px, 5vmin, 52px)', fontWeight: 800, lineHeight: 1.1, margin: '1.5vmin 0 3vmin' }}>Connect this TV to your restaurant</div>
          <Step n={1}>On your phone, open the camera and <b>scan the QR code</b>.</Step>
          <Step n={2}>Log in if asked, then choose <b>Menu board</b>, <b>Kitchen display</b> or <b>Token display</b>.</Step>
          <Step n={3}>This TV switches by itself in a few seconds.</Step>
          <div style={{ marginTop: '3vmin', color: '#94a3b8', fontSize: 'clamp(13px, 2vmin, 19px)', lineHeight: 1.5 }}>
            No camera? In DineOpen go to <b style={{ color: '#e2e8f0' }}>More → TV Screens → Add screen</b> and type the code.
          </div>
        </div>
        <div style={{ textAlign: 'center', background: '#151b24', borderRadius: 24, padding: '4vmin', minWidth: 280 }}>
          {err && <div style={{ color: '#fca5a5', fontSize: 18, maxWidth: 320 }}>{err}</div>}
          {!err && !pair && <div style={{ color: '#94a3b8', fontSize: 18 }}>Getting a code…</div>}
          {pair && (
            <>
              {qr && <img src={qr} alt="Pairing QR code" style={{ width: 'min(38vmin, 340px)', height: 'min(38vmin, 340px)', borderRadius: 16, background: '#fff', display: 'block', margin: '0 auto' }} />}
              <div style={{ marginTop: '3vmin', color: '#94a3b8', fontSize: 'clamp(13px, 1.8vmin, 18px)', fontWeight: 600 }}>or type this code</div>
              <div style={{ fontSize: 'clamp(40px, 9vmin, 96px)', fontWeight: 800, letterSpacing: '0.12em', fontVariantNumeric: 'tabular-nums', fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' }}>{code}</div>
              <div style={{ color: '#64748b', fontSize: 'clamp(12px, 1.6vmin, 16px)' }}>
                {left > 0 ? `New code in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Getting a new code…'}
              </div>
            </>
          )}
        </div>
      </div>
      <TvChrome />
    </div>
  );
}

// Full screen on the first key / tap (browsers need a user action) and a hidden mouse pointer.
function TvChrome({ touch = false }) {
  const [hint, setHint] = useState(false);
  useEffect(() => {
    const isFull = () => !!document.fullscreenElement;
    const canFull = !!document.documentElement.requestFullscreen;
    if (canFull && !isFull()) setHint(true);
    const go = () => {
      setHint(false);
      if (canFull && !isFull()) document.documentElement.requestFullscreen().catch(() => {});
    };
    const hide = setTimeout(() => setHint(false), 12000);
    let idle = null;
    const showCursor = () => {
      document.body.style.cursor = '';
      clearTimeout(idle);
      idle = setTimeout(() => { document.body.style.cursor = 'none'; }, 3000);
    };
    window.addEventListener('keydown', go);
    window.addEventListener('click', go);
    window.addEventListener('mousemove', showCursor);
    showCursor();
    return () => {
      clearTimeout(hide); clearTimeout(idle);
      document.body.style.cursor = '';
      window.removeEventListener('keydown', go);
      window.removeEventListener('click', go);
      window.removeEventListener('mousemove', showCursor);
    };
  }, []);
  if (!hint) return null;
  return (
    <div style={{ position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', background: 'rgba(15,23,42,0.88)', color: '#e2e8f0', padding: '8px 16px', borderRadius: 999, fontSize: 14, zIndex: 60, pointerEvents: 'none', whiteSpace: 'nowrap' }}>
      {touch ? 'Tap anywhere for full screen' : 'Press OK on the remote (or tap) for full screen'}
    </div>
  );
}

function Step({ n, children }) {
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', margin: '1.6vmin 0', fontSize: 'clamp(15px, 2.4vmin, 24px)', lineHeight: 1.4 }}>
      <span style={{ flexShrink: 0, width: '1.6em', height: '1.6em', borderRadius: '50%', background: '#fbbf24', color: '#0c0f14', fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85em' }}>{n}</span>
      <span style={{ color: '#e2e8f0' }}>{children}</span>
    </div>
  );
}

function Centered({ children }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: BG, color: '#f8fafc', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 20, padding: 24, textAlign: 'center' }}>
      {children}
    </div>
  );
}

function Btn({ primary, children, onClick }) {
  return (
    <button onClick={onClick} style={{ padding: '14px 24px', borderRadius: 12, border: primary ? 'none' : '1px solid #334155', background: primary ? '#fbbf24' : 'transparent', color: primary ? '#0c0f14' : '#e2e8f0', fontWeight: 800, fontSize: 17, cursor: 'pointer' }}>{children}</button>
  );
}
