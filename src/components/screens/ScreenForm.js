'use client';

// What a TV screen shows + its options — used when pairing (/tv/pair) and when editing one
// (More → TV Screens). value = { kind, name, settings }; the server keeps only known settings.
import { FaUtensils, FaFire, FaBell } from 'react-icons/fa';
import { SCREEN_KINDS } from '../../lib/screens';

const ICON = { menu: FaUtensils, kitchen: FaFire, token: FaBell };
const C = { ink: '#111827', muted: '#6b7280', line: '#e5e7eb', brand: '#ea580c', soft: '#fff7ed' };

export const defaultSettings = (kind) => (
  kind === 'menu' ? { theme: 'dark', rotateSeconds: 15, showImages: true, showDescriptions: false, showOrderQr: true, categories: [] }
    : kind === 'kitchen' ? { canUpdateStatus: true, station: 'choose', stock: 'off' }
      : {}
);

export default function ScreenForm({ value, onChange, categories = [] }) {
  const kind = value.kind;
  const st = value.settings || {};
  const set = (patch) => onChange({ ...value, settings: { ...st, ...patch } });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <Label>What should this TV show?</Label>
        <div style={{ display: 'grid', gap: 8 }}>
          {SCREEN_KINDS.map((k) => {
            const Icon = ICON[k.value];
            const on = kind === k.value;
            return (
              <button key={k.value} type="button" onClick={() => onChange({ ...value, kind: k.value, settings: defaultSettings(k.value) })}
                style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left', padding: '12px 14px', borderRadius: 12, cursor: 'pointer', border: `2px solid ${on ? C.brand : C.line}`, background: on ? C.soft : '#fff' }}>
                <span style={{ width: 38, height: 38, borderRadius: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: on ? C.brand : '#f3f4f6', color: on ? '#fff' : C.muted, flexShrink: 0 }}><Icon size={17} /></span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontWeight: 700, color: C.ink, fontSize: 15 }}>{k.label}</span>
                  <span style={{ display: 'block', color: C.muted, fontSize: 12.5, lineHeight: 1.35 }}>{k.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <Label>Screen name</Label>
        <input value={value.name || ''} maxLength={60} onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder={kind === 'kitchen' ? 'e.g. Kitchen 1' : kind === 'token' ? 'e.g. Pickup counter' : 'e.g. Front TV'}
          style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: `1px solid ${C.line}`, fontSize: 15 }} />
      </div>

      {kind === 'menu' && (
        <>
          <Choice label="Look" value={st.theme || 'dark'} onPick={(v) => set({ theme: v })} options={[['dark', 'Dark'], ['light', 'Light']]} />
          <Choice label="Change page every" value={String(st.rotateSeconds || 15)} onPick={(v) => set({ rotateSeconds: Number(v) })}
            options={[['10', '10 s'], ['15', '15 s'], ['20', '20 s'], ['30', '30 s']]} />
          <Toggle label="Show item photos" on={st.showImages !== false} onClick={() => set({ showImages: st.showImages === false })} />
          <Toggle label="Show item descriptions" on={!!st.showDescriptions} onClick={() => set({ showDescriptions: !st.showDescriptions })} />
          <Toggle label={'"Scan to order" QR code on the TV'} on={st.showOrderQr !== false} onClick={() => set({ showOrderQr: st.showOrderQr === false })} />
          {categories.length > 0 && (
            <div>
              <Label>Categories</Label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <Chip on={!(st.categories || []).length} onClick={() => set({ categories: [] })}>All</Chip>
                {categories.map((c) => {
                  const on = (st.categories || []).includes(c.id);
                  return (
                    <Chip key={c.id} on={on} onClick={() => set({ categories: on ? st.categories.filter((x) => x !== c.id) : [...(st.categories || []), c.id] })}>{c.name}</Chip>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {kind === 'kitchen' && (
        <>
          <Toggle label="Can mark Start / Ready / Done" hint="Off = view only" on={st.canUpdateStatus !== false} onClick={() => set({ canUpdateStatus: st.canUpdateStatus === false })} />
          <Choice label="Items shown" value={st.station || 'choose'} onPick={(v) => set({ station: v })}
            options={[['choose', 'Pick on the TV'], ['all', 'All'], ['kitchen', 'Kitchen'], ['bar', 'Bar']]} />
          <Choice label="Stock on the TV" value={st.stock || 'off'} onPick={(v) => set({ stock: v })}
            options={[['off', 'Off'], ['view', 'View'], ['deduct', 'View + used / wasted']]} />
        </>
      )}

      {kind === 'token' && (
        <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.5, background: '#f9fafb', borderRadius: 10, padding: '10px 12px' }}>
          Shows today&apos;s order numbers: <b>Preparing</b> and <b>Ready</b>. A ready number chimes and clears by itself (timing in Settings → Token Display).
        </div>
      )}
    </div>
  );
}

function Label({ children }) {
  return <div style={{ fontSize: 12.5, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>{children}</div>;
}

function Choice({ label, value, options, onPick }) {
  return (
    <div>
      <Label>{label}</Label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {options.map(([v, t]) => <Chip key={v} on={value === v} onClick={() => onPick(v)}>{t}</Chip>)}
      </div>
    </div>
  );
}

function Chip({ on, onClick, children }) {
  return (
    <button type="button" onClick={onClick}
      style={{ padding: '7px 12px', borderRadius: 999, fontSize: 13.5, fontWeight: 600, cursor: 'pointer', border: `1px solid ${on ? C.brand : C.line}`, background: on ? C.brand : '#fff', color: on ? '#fff' : C.ink }}>
      {children}
    </button>
  );
}

function Toggle({ label, hint, on, onClick }) {
  return (
    <button type="button" onClick={onClick} role="switch" aria-checked={on}
      style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '8px 0', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ flex: 1 }}>
        <span style={{ display: 'block', fontSize: 14.5, color: C.ink, fontWeight: 600 }}>{label}</span>
        {hint && <span style={{ display: 'block', fontSize: 12, color: C.muted }}>{hint}</span>}
      </span>
      <span style={{ width: 44, height: 26, borderRadius: 13, background: on ? C.brand : '#d1d5db', position: 'relative', transition: 'background 150ms', flexShrink: 0 }}>
        <span style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left 150ms', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }} />
      </span>
    </button>
  );
}
