'use client';

// Opened on the owner's phone by scanning a TV's pairing QR (/tv/pair?code=ABC123), or from
// More → TV Screens → Add screen. Logged out → the code waits (lib/screens) while they log in, then
// the dashboard brings them back here. Owner / admin / manager only (the server checks).
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FaCheckCircle, FaTv } from 'react-icons/fa';
import apiClient from '../../../lib/api';
import { rememberPendingCode, takePendingCode, screenApiBase } from '../../../lib/screens';
import ScreenForm, { defaultSettings } from '../../../components/screens/ScreenForm';

export default function PairScreenPage() {
  return <Suspense fallback={null}><PairScreen /></Suspense>;
}

const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

function PairScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const [restaurants, setRestaurants] = useState([]);
  const [rid, setRid] = useState('');
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ kind: 'menu', name: '', settings: defaultSettings('menu') });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    const c = cleanCode(params.get('code') || takePendingCode({ peek: true }) || '');
    let user = null;
    try { user = JSON.parse(localStorage.getItem('user') || 'null'); } catch { user = null; }
    if (!localStorage.getItem('authToken') || !user) {
      if (c) rememberPendingCode(c);
      router.replace('/login');
      return;
    }
    takePendingCode(); // used now
    setCode(c);
    if (String(user.role || '').toLowerCase() === 'kitchen_display' || user.screen) {
      setErr('This device is a kitchen / TV screen. Scan the code with the owner’s or manager’s phone.');
      setReady(true);
      return;
    }
    apiClient.getRestaurants().then((r) => {
      const list = (r && r.restaurants) || [];
      setRestaurants(list);
      const saved = localStorage.getItem('selectedRestaurantId');
      setRid((list.find((x) => x.id === saved) || list.find((x) => x.id === r?.defaultRestaurantId) || list[0] || {}).id || '');
    }).catch((e) => setErr(e.message || 'Could not load your restaurants')).finally(() => setReady(true));
  }, [params, router]);

  // categories for the menu board's "only these categories"
  useEffect(() => {
    if (!rid) return;
    fetch(`${screenApiBase()}/api/public/menu/${rid}`).then((r) => r.json())
      .then((d) => setCategories((d?.categories || []).filter((c) => (d.menu || []).some((i) => String(i.category || '').toLowerCase() === String(c.id).toLowerCase() || String(i.category || '').toLowerCase() === String(c.name || '').toLowerCase()))))
      .catch(() => setCategories([]));
  }, [rid]);

  const pair = async () => {
    setErr('');
    if (code.length !== 6) { setErr('Enter the 6-letter code shown on the TV.'); return; }
    if (!rid) { setErr('Pick the restaurant.'); return; }
    setBusy(true);
    try {
      const r = await apiClient.request('/api/screens/claim', { method: 'POST', body: JSON.stringify({ code, restaurantId: rid, kind: form.kind, name: form.name, settings: form.settings }) });
      setDone(r.screen);
    } catch (e) {
      setErr(e.message || 'Could not pair the screen');
    } finally { setBusy(false); }
  };

  const shell = (children) => (
    <div style={{ minHeight: '100vh', background: '#f3f4f6', padding: '24px 16px', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif' }}>
      <div style={{ maxWidth: 480, margin: '0 auto', background: '#fff', borderRadius: 18, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}>{children}</div>
    </div>
  );

  if (!ready) return shell(<div style={{ color: '#6b7280' }}>Loading…</div>);

  if (done) {
    return shell(
      <div style={{ textAlign: 'center', padding: '12px 0' }}>
        <FaCheckCircle size={46} color="#16a34a" />
        <div style={{ fontSize: 21, fontWeight: 800, margin: '12px 0 6px', color: '#111827' }}>Paired!</div>
        <div style={{ color: '#4b5563', fontSize: 15, lineHeight: 1.5 }}>
          <b>{done.name}</b> ({done.kindLabel}) will appear on the TV in a few seconds.
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 20, flexWrap: 'wrap' }}>
          <button onClick={() => router.push('/screens')} style={btn(true)}>Manage screens</button>
          <button onClick={() => { setDone(null); setCode(''); }} style={btn(false)}>Pair another TV</button>
        </div>
      </div>
    );
  }

  return shell(
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <span style={{ width: 40, height: 40, borderRadius: 12, background: '#fff7ed', color: '#ea580c', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><FaTv size={19} /></span>
        <div>
          <div style={{ fontSize: 19, fontWeight: 800, color: '#111827' }}>Connect a TV</div>
          <div style={{ fontSize: 13, color: '#6b7280' }}>Nothing to type on the TV.</div>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <div style={lbl}>Code on the TV</div>
        <input value={code.length > 3 ? `${code.slice(0, 3)} ${code.slice(3)}` : code} onChange={(e) => setCode(cleanCode(e.target.value))}
          placeholder="ABC 123" autoCapitalize="characters" autoComplete="off" inputMode="text"
          style={{ width: '100%', boxSizing: 'border-box', padding: '12px 14px', borderRadius: 12, border: '1px solid #e5e7eb', fontSize: 26, fontWeight: 800, letterSpacing: '0.14em', textAlign: 'center', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }} />
      </div>

      {restaurants.length > 1 && (
        <div style={{ marginBottom: 16 }}>
          <div style={lbl}>Restaurant</div>
          <select value={rid} onChange={(e) => setRid(e.target.value)} style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 15, background: '#fff' }}>
            {restaurants.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
      )}

      <ScreenForm value={form} onChange={setForm} categories={categories} />

      {err && <div style={{ marginTop: 14, color: '#b91c1c', background: '#fef2f2', borderRadius: 10, padding: '10px 12px', fontSize: 14 }}>{err}</div>}
      <button onClick={pair} disabled={busy} style={{ ...btn(true), width: '100%', marginTop: 18, padding: '14px 18px', fontSize: 16, opacity: busy ? 0.7 : 1 }}>
        {busy ? 'Pairing…' : 'Pair this TV'}
      </button>
    </>
  );
}

const lbl = { fontSize: 12.5, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 };
const btn = (primary) => ({ padding: '11px 18px', borderRadius: 12, border: primary ? 'none' : '1px solid #e5e7eb', background: primary ? '#ea580c' : '#fff', color: primary ? '#fff' : '#111827', fontWeight: 700, fontSize: 14.5, cursor: 'pointer' });
