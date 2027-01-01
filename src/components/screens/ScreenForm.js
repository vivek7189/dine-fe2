'use client';

// What a TV screen shows + its options — used when pairing (/tv/pair) and when editing one
// (More → TV Screens). value = { kind, name, settings }; the server keeps only known settings.
import { FaUtensils, FaFire, FaBell } from 'react-icons/fa';
import { SCREEN_KINDS } from '../../lib/screens';
import { LOOK_OPTIONS, lookFor } from './boardLooks';

const ICON = { menu: FaUtensils, kitchen: FaFire, token: FaBell };
const C = { ink: '#111827', muted: '#6b7280', line: '#e5e7eb', brand: '#ea580c', soft: '#fff7ed' };

export const defaultSettings = (kind) => (
  kind === 'menu' ? { look: 'classic', theme: 'dark', qrSize: 'small', rotateSeconds: 15, showImages: true, showDescriptions: false, showOrderQr: true, categories: [] }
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
          <LookPicker value={st.look || 'classic'} theme={st.theme} onPick={(v) => set({ look: v })} />
          {(st.look || 'classic') === 'classic' && (
            <Choice label="Classic colours" value={st.theme || 'dark'} onPick={(v) => set({ theme: v })} options={[['dark', 'Dark'], ['light', 'Light']]} />
          )}
          <Choice label="Change page every" value={String(st.rotateSeconds || 15)} onPick={(v) => set({ rotateSeconds: Number(v) })}
            options={[['10', '10 s'], ['15', '15 s'], ['20', '20 s'], ['30', '30 s']]} />
          <Toggle label="Show item photos" on={st.showImages !== false} onClick={() => set({ showImages: st.showImages === false })} />
          <Toggle label="Show item descriptions" on={!!st.showDescriptions} onClick={() => set({ showDescriptions: !st.showDescriptions })} />
          <Toggle label={'"Scan to order" QR code on the TV'} on={st.showOrderQr !== false} onClick={() => set({ showOrderQr: st.showOrderQr === false })} />
          {st.showOrderQr !== false && (
            <Choice label="QR code size" value={st.qrSize === 'large' ? 'large' : 'small'} onPick={(v) => set({ qrSize: v })}
              options={[['small', 'Small, in the corner'], ['large', 'Large panel, easy to scan']]} />
          )}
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

// Board styles as small TV previews (same colours / fonts the TV uses).
function LookPicker({ value, theme, onPick }) {
  return (
    <div>
      <Label>Look</Label>
      {LOOK_OPTIONS.map((o) => { const l = lookFor({ look: o.id }); return l.fonts ? <link key={o.id} rel="stylesheet" href={l.fonts} /> : null; })}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
        {LOOK_OPTIONS.map((o) => {
          const l = lookFor({ look: o.id, theme });
          const on = value === o.id;
          return (
            <button key={o.id} type="button" onClick={() => onPick(o.id)} aria-pressed={on}
              style={{ padding: 0, borderRadius: 12, overflow: 'hidden', cursor: 'pointer', textAlign: 'left', background: '#fff', border: `2px solid ${on ? C.brand : C.line}`, boxShadow: on ? `0 0 0 3px ${C.soft}` : 'none' }}>
              <div style={{ aspectRatio: '16 / 9', background: l.bg, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4, color: l.text, fontFamily: l.bodyFont || 'inherit' }}>
                <div style={{ fontFamily: l.titleFont || 'inherit', fontWeight: 800, fontSize: 14, lineHeight: 1.1, textAlign: l.headerCenter ? 'center' : 'left', ...(l.titleStyle || {}) }}>Your Cafe</div>
                <div style={{ fontFamily: l.headFont || 'inherit', fontSize: 10, fontWeight: 700, color: l.headStyle === 'band' ? '#fff' : l.head,
                  background: l.headStyle === 'band' ? l.bands[0] : 'none', alignSelf: l.headerCenter ? 'center' : 'flex-start', padding: l.headStyle === 'band' ? '0 6px' : 0, borderRadius: 6,
                  textShadow: l.headStyle === 'neon' ? `0 0 6px ${l.head}` : 'none', textTransform: l.headStyle === 'rule' || l.headStyle === 'luxe' ? 'uppercase' : 'none', letterSpacing: l.headStyle === 'luxe' ? '0.15em' : 0 }}>Coffee</div>
                {[['Cappuccino', '180'], ['Latte', '200']].map(([n, p]) => (
                  <div key={n} style={{ display: 'flex', alignItems: 'baseline', gap: 4, fontSize: 9.5 }}>
                    <span style={{ fontWeight: 600 }}>{n}</span>
                    <span style={{ flex: 1, borderBottom: l.leaders ? `1px ${l.leaders} ${l.line}` : 'none' }} />
                    <span style={{ fontWeight: 800, color: l.priceStyle === 'tag' ? l.bands[0] : l.priceStyle === 'neon' ? '#fff' : l.accent, textShadow: l.priceStyle === 'neon' ? `0 0 5px ${l.accent}` : 'none' }}>{p}</span>
                  </div>
                ))}
              </div>
              <div style={{ padding: '6px 9px 8px', borderTop: `1px solid ${C.line}` }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: on ? C.brand : C.ink }}>{o.label}</div>
                <div style={{ fontSize: 11.5, color: C.muted, lineHeight: 1.3 }}>{o.hint}</div>
              </div>
            </button>
          );
        })}
      </div>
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
