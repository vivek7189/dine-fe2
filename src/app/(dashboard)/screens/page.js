'use client';

// More → TV Screens: every TV paired to this restaurant (backend utils/screens.js). Rename it, switch
// what it shows (the TV follows within a minute) or remove it (the TV goes back to a pairing code).
// Adding one: open dineopen.com/tv on the TV and scan its QR, or type its code here.
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FaTv, FaPlus, FaUtensils, FaFire, FaBell, FaPen, FaTrash, FaTabletAlt } from 'react-icons/fa';
import apiClient from '../../../lib/api';
import ScreenForm from '../../../components/screens/ScreenForm';
import { screenApiBase } from '../../../lib/screens';

const ICON = { menu: FaUtensils, kitchen: FaFire, token: FaBell, kiosk: FaTabletAlt };
const C = { ink: '#111827', muted: '#6b7280', line: '#e5e7eb', brand: '#ea580c', soft: '#fff7ed' };

function seen(at) {
  if (!at) return { online: false, text: 'Not seen yet' };
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (mins <= 3) return { online: true, text: 'Online' };
  if (mins < 60) return { online: false, text: `Last seen ${mins} min ago` };
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return { online: false, text: `Last seen ${hrs} h ago` };
  return { online: false, text: `Last seen ${new Date(at).toLocaleDateString()}` };
}

export default function ScreensPage() {
  const router = useRouter();
  const [rid, setRid] = useState('');
  const [screens, setScreens] = useState(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(null); // { id, kind, name, settings }
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [categories, setCategories] = useState([]);
  const [host, setHost] = useState('dineopen.com');

  useEffect(() => {
    setRid(localStorage.getItem('selectedRestaurantId') || '');
    setHost(window.location.host.replace(/^www\./, ''));
  }, []);

  const load = useCallback(async () => {
    if (!rid) return;
    try {
      const r = await apiClient.request(`/api/screens/${rid}`);
      setScreens(r.screens || []);
      setErr('');
    } catch (e) { setErr(e.message || 'Could not load the screens'); }
  }, [rid]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!rid) return;
    fetch(`${screenApiBase()}/api/public/menu/${rid}`).then((r) => r.json())
      .then((d) => setCategories((d?.categories || []).filter((c) => (d.menu || []).some((i) => String(i.category || '').toLowerCase() === String(c.id).toLowerCase() || String(i.category || '').toLowerCase() === String(c.name || '').toLowerCase()))))
      .catch(() => setCategories([]));
  }, [rid]);

  const save = async () => {
    setBusy(true);
    try {
      await apiClient.request(`/api/screens/${rid}/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ name: editing.name, kind: editing.kind, settings: editing.settings }) });
      setEditing(null);
      await load();
    } catch (e) { setErr(e.message || 'Could not save'); } finally { setBusy(false); }
  };

  const remove = async (id) => {
    setBusy(true);
    try {
      await apiClient.request(`/api/screens/${rid}/${id}`, { method: 'DELETE' });
      setRemoving(null);
      await load();
    } catch (e) { setErr(e.message || 'Could not remove'); } finally { setBusy(false); }
  };

  const typed = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

  return (
    <div style={{ padding: '20px 16px 40px', maxWidth: 880, margin: '0 auto', fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <span style={{ width: 44, height: 44, borderRadius: 12, background: C.soft, color: C.brand, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><FaTv size={20} /></span>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: C.ink, margin: 0 }}>TV Screens</h1>
          <div style={{ fontSize: 13.5, color: C.muted }}>Menu board, kitchen display, token display or self-order kiosk on any TV or tablet — nothing to type on it.</div>
        </div>
      </div>

      <div style={{ background: '#fff', border: `1px solid ${C.line}`, borderRadius: 16, padding: 16, marginBottom: 18 }}>
        <div style={{ fontWeight: 800, color: C.ink, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}><FaPlus size={13} /> Add a screen</div>
        {[
          <>On the TV&apos;s browser (Smart TV, Fire TV Stick, Android box or a tablet) open <b style={{ color: C.brand }}>{host}/tv</b></>,
          <>Scan the QR code on the TV with your phone — or type the TV&apos;s code below</>,
          <>Choose what it shows. The TV switches by itself and remembers it after a restart.</>,
        ].map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', color: '#374151', fontSize: 14.5, lineHeight: 1.5, margin: '6px 0' }}>
            <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: '50%', background: C.soft, color: C.brand, fontWeight: 800, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>{i + 1}</span>
            <span>{t}</span>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <input value={typed.length > 3 ? `${typed.slice(0, 3)} ${typed.slice(3)}` : typed} onChange={(e) => setCode(e.target.value)} placeholder="Code on the TV"
            autoCapitalize="characters" autoComplete="off"
            style={{ flex: '1 1 180px', padding: '10px 12px', borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 17, fontWeight: 700, letterSpacing: '0.1em', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' }} />
          <button disabled={typed.length !== 6} onClick={() => router.push(`/tv/pair?code=${typed}`)}
            style={{ padding: '10px 18px', borderRadius: 10, border: 'none', background: C.brand, color: '#fff', fontWeight: 700, fontSize: 14.5, cursor: typed.length === 6 ? 'pointer' : 'default', opacity: typed.length === 6 ? 1 : 0.5 }}>
            Continue
          </button>
        </div>
      </div>

      {err && <div style={{ color: '#b91c1c', background: '#fef2f2', borderRadius: 10, padding: '10px 12px', fontSize: 14, marginBottom: 12 }}>{err}</div>}
      {screens === null && !err && <div style={{ color: C.muted }}>Loading…</div>}
      {screens && screens.length === 0 && (
        <div style={{ color: C.muted, textAlign: 'center', padding: '28px 12px', background: '#fff', borderRadius: 16, border: `1px dashed ${C.line}` }}>No TVs paired yet.</div>
      )}

      <div style={{ display: 'grid', gap: 10 }}>
        {(screens || []).map((s) => {
          const Icon = ICON[s.kind] || FaTv;
          const st = seen(s.lastSeenAt);
          const isEdit = editing && editing.id === s.id;
          return (
            <div key={s.id} style={{ background: '#fff', border: `1px solid ${isEdit ? C.brand : C.line}`, borderRadius: 16, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ width: 40, height: 40, borderRadius: 11, background: '#f3f4f6', color: '#374151', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon size={17} /></span>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <div style={{ fontWeight: 800, color: C.ink, fontSize: 15.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                  <div style={{ fontSize: 13, color: C.muted, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>{s.kindLabel}</span><span>·</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: st.online ? '#15803d' : C.muted, fontWeight: st.online ? 700 : 400 }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: st.online ? '#16a34a' : '#d1d5db' }} />{st.text}
                    </span>
                    {s.lastSeenDevice && <><span>·</span><span>{s.lastSeenDevice}</span></>}
                  </div>
                </div>
                {!isEdit && removing !== s.id && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button onClick={() => { setRemoving(null); setEditing({ id: s.id, kind: s.kind, name: s.name, settings: s.settings }); }} style={smallBtn}><FaPen size={11} /> Edit</button>
                    <button onClick={() => { setEditing(null); setRemoving(s.id); }} style={{ ...smallBtn, color: '#b91c1c' }}><FaTrash size={11} /> Remove</button>
                  </div>
                )}
              </div>

              {removing === s.id && (
                <div style={{ marginTop: 12, background: '#fef2f2', borderRadius: 12, padding: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 220px', fontSize: 14, color: '#7f1d1d' }}>Remove <b>{s.name}</b>? The TV stops showing it and goes back to a pairing code.</div>
                  <button disabled={busy} onClick={() => remove(s.id)} style={{ ...smallBtn, background: '#dc2626', color: '#fff', border: 'none' }}>Remove</button>
                  <button onClick={() => setRemoving(null)} style={smallBtn}>Cancel</button>
                </div>
              )}

              {isEdit && (
                <div style={{ marginTop: 14 }}>
                  <ScreenForm value={editing} onChange={(v) => setEditing({ ...v, id: s.id })} categories={categories} />
                  <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                    <button disabled={busy} onClick={save} style={{ ...smallBtn, background: C.brand, color: '#fff', border: 'none', padding: '10px 18px' }}>{busy ? 'Saving…' : 'Save'}</button>
                    <button onClick={() => setEditing(null)} style={{ ...smallBtn, padding: '10px 18px' }}>Cancel</button>
                  </div>
                  <div style={{ fontSize: 12.5, color: C.muted, marginTop: 8 }}>The TV picks up changes within a minute.</div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const smallBtn = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 9, border: `1px solid ${C.line}`, background: '#fff', color: C.ink, fontWeight: 700, fontSize: 13, cursor: 'pointer' };
