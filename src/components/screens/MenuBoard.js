'use client';

// TV menu board (a screen paired as kind 'menu' — backend utils/screens.js). Shows the same menu the
// QR page shows (/api/public/menu: only active, available items, owner's order), laid out for a TV:
// columns of item rows sized from the screen, pages that move by themselves, offers along the
// bottom and an optional "Scan to order" QR. Re-reads the menu every minute, so price / stock /
// item changes appear on their own. Settings (screen.settings): theme, rotateSeconds, showImages,
// showDescriptions, showOrderQr, categories ([] = all), qrMenuId.
import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { screenApiBase } from '../../lib/screens';

const THEMES = {
  dark: { bg: '#0c0f14', panel: '#151b24', line: 'rgba(255,255,255,0.08)', text: '#f8fafc', muted: '#94a3b8', accent: '#fbbf24', head: '#fbbf24', pill: 'rgba(251,191,36,0.16)' },
  light: { bg: '#faf7f2', panel: '#ffffff', line: 'rgba(28,25,23,0.10)', text: '#1c1917', muted: '#6b6259', accent: '#c2410c', head: '#9a3412', pill: 'rgba(194,65,12,0.10)' },
};
const BADGE = { bestseller: 'Bestseller', new: 'New', chef: "Chef's special", recommended: 'Recommended' };
const lc = (v) => String(v || '').trim().toLowerCase();
const fmt = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '';
  return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2);
};

function priceOf(item) {
  const vs = Array.isArray(item.variants) ? item.variants.filter((v) => v && Number.isFinite(Number(v.price))) : [];
  if (!vs.length) return { main: fmt(item.price), from: false, variants: [] };
  const prices = vs.map((v) => Number(v.price));
  const min = Math.min(...prices);
  return { main: fmt(min), from: Math.max(...prices) !== min, variants: vs.slice(0, 4).map((v) => `${v.name || ''} ${fmt(v.price)}`.trim()) };
}

// Items grouped by category in the owner's saved category order (items keep their saved order).
function groupMenu(data, onlyCategories) {
  const items = (data?.menu || []).filter((i) => i.availableNow !== false);
  const cats = [...(data?.categories || [])].sort((a, b) => (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999));
  const byKey = new Map();
  cats.forEach((c) => { byKey.set(lc(c.id), c); byKey.set(lc(c.name), c); });
  const only = (onlyCategories || []).map(lc);
  const groups = new Map();
  items.forEach((it) => {
    const c = byKey.get(lc(it.category));
    const key = c ? c.id : `_${lc(it.category) || 'other'}`;
    if (only.length && !(c && (only.includes(lc(c.id)) || only.includes(lc(c.name)))) && !only.includes(lc(it.category))) return;
    if (!groups.has(key)) groups.set(key, { name: c ? c.name : (it.category || 'Other'), order: c ? cats.indexOf(c) : 99999, items: [] });
    groups.get(key).items.push(it);
  });
  return [...groups.values()].sort((a, b) => a.order - b.order);
}

// Fill columns slot by slot (a heading is one slot, never left alone at a column's foot); a category
// that carries on into the next column or page gets its heading again.
function paginate(groups, cols, rows) {
  const pages = [];
  let page = null, col = null;
  const newCol = () => {
    if (!page || page.length === cols) { page = []; pages.push(page); }
    col = []; page.push(col);
  };
  newCol();
  groups.forEach((g) => {
    let first = true;
    g.items.forEach((it, idx) => {
      const needHeading = first || col.length === 0;
      const need = needHeading ? 2 : 1; // heading + at least this item
      if (col.length + need > rows) newCol();
      if (first || col.length === 0) col.push({ heading: g.name, contd: !first && idx > 0 });
      col.push({ item: it });
      first = false;
    });
  });
  return pages.filter((p) => p.some((c) => c.length));
}

function useViewport() {
  const [vp, setVp] = useState({ w: 1280, h: 720 });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

function Clock({ color, size }) {
  const [now, setNow] = useState(null);
  useEffect(() => { const t = () => setNow(new Date()); t(); const i = setInterval(t, 15000); return () => clearInterval(i); }, []);
  if (!now) return null;
  return <div style={{ color, fontSize: size, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>;
}

export default function MenuBoard({ restaurantId, restaurant, settings = {} }) {
  const th = THEMES[settings.theme === 'light' ? 'light' : 'dark'];
  const { w, h } = useViewport();
  const [data, setData] = useState(null);
  const [offers, setOffers] = useState([]);
  const [error, setError] = useState('');
  const [pageIdx, setPageIdx] = useState(0);
  const [visible, setVisible] = useState(true);
  const [offerIdx, setOfferIdx] = useState(0);
  const [qr, setQr] = useState('');
  const lastJson = useRef('');

  // menu + offers, every minute
  useEffect(() => {
    if (!restaurantId) return undefined;
    let alive = true;
    const qs = settings.qrMenuId ? `?menu=${encodeURIComponent(settings.qrMenuId)}` : '';
    const load = async () => {
      try {
        const r = await fetch(`${screenApiBase()}/api/public/menu/${restaurantId}${qs}`, { cache: 'no-store' });
        const d = await r.json();
        if (!alive) return;
        if (!r.ok || !d.success) { if (!lastJson.current) setError(d?.error || 'Could not load the menu'); return; }
        const j = JSON.stringify([d.menu, d.categories, d.restaurant]);
        if (j !== lastJson.current) { lastJson.current = j; setData(d); }
        setError('');
      } catch { if (alive && !lastJson.current) setError('No internet — retrying'); }
      try {
        const r = await fetch(`${screenApiBase()}/api/public/offers/${restaurantId}`, { cache: 'no-store' });
        const d = await r.json();
        if (alive && Array.isArray(d?.offers)) setOffers(d.offers.filter((o) => o && o.name).slice(0, 8));
      } catch { /* offers are optional */ }
    };
    load();
    const t = setInterval(load, 60 * 1000);
    return () => { alive = false; clearInterval(t); };
  }, [restaurantId, settings.qrMenuId]);

  // "Scan to order" QR → the restaurant's online order page
  useEffect(() => {
    if (!settings.showOrderQr || !restaurantId || typeof window === 'undefined') { setQr(''); return; }
    const url = `${window.location.origin}/placeorder?restaurant=${encodeURIComponent(restaurantId)}${settings.qrMenuId ? `&menu=${encodeURIComponent(settings.qrMenuId)}` : ''}`;
    QRCode.toDataURL(url, { margin: 1, width: 320, color: { dark: '#111111', light: '#ffffff' } }).then(setQr).catch(() => setQr(''));
  }, [restaurantId, settings.showOrderQr, settings.qrMenuId]);

  const groups = useMemo(() => groupMenu(data, settings.categories), [data, settings.categories]);
  const allItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const withImages = settings.showImages !== false && !data?.restaurant?.posSettings?.hideMenuImages
    && allItems.filter((i) => !i.hideImage && (i.image || (i.images || [])[0])).length >= Math.max(1, allItems.length * 0.3);
  const vegMarks = allItems.some((i) => i.isVeg === false); // only where the restaurant uses veg / non-veg
  const currency = data?.restaurant?.currencySymbol || '₹';

  // layout from the screen size
  const portrait = h > w;
  const headerH = Math.round(h * (portrait ? 0.08 : 0.12));
  const footerH = offers.length ? Math.round(h * 0.07) : Math.round(h * 0.035);
  const pad = Math.round(Math.min(w, h) * 0.03);
  const bodyH = h - headerH - footerH - pad;
  const cols = portrait ? (w < 700 ? 1 : 2) : (w < 900 ? 2 : 3);
  const twoLine = settings.showDescriptions || allItems.some((i) => Array.isArray(i.variants) && i.variants.length > 1);
  const rowsWanted = portrait ? (withImages ? 13 : 17) : (withImages ? 8 : 11);
  const rows = Math.max(4, twoLine ? Math.round(rowsWanted * 0.88) : rowsWanted);
  const rowH = Math.floor(bodyH / rows);
  const pages = useMemo(() => paginate(groups, cols, rows), [groups, cols, rows]);
  const page = pages[Math.min(pageIdx, Math.max(0, pages.length - 1))] || [];

  // pages move by themselves (fade out → next → fade in)
  useEffect(() => {
    if (pages.length <= 1) { setPageIdx(0); return undefined; }
    const every = Math.max(5, Number(settings.rotateSeconds) || 15) * 1000;
    let fade = null;
    const t = setInterval(() => {
      setVisible(false);
      fade = setTimeout(() => { setPageIdx((i) => (i + 1) % pages.length); setVisible(true); }, 500);
    }, every);
    return () => { clearInterval(t); if (fade) clearTimeout(fade); };
  }, [pages.length, settings.rotateSeconds]);

  useEffect(() => {
    if (offers.length <= 1) return undefined;
    const t = setInterval(() => setOfferIdx((i) => (i + 1) % offers.length), 8000);
    return () => clearInterval(t);
  }, [offers.length]);

  const name = data?.restaurant?.name || restaurant?.name || '';
  const logo = restaurant?.logo || '';
  // text sized by row height AND column width, so names fit (~24 characters) on a 16:9 TV
  const colW = (w - 2 * pad - (cols - 1) * pad * 1.2) / cols;
  const nameF = Math.round(headerH * 0.36);
  const itemF = Math.round(Math.min(rowH * (twoLine ? 0.3 : 0.36), colW * 0.05));
  const subF = Math.round(Math.min(rowH * 0.2, colW * 0.034));
  const headF = Math.round(Math.min(rowH * 0.36, colW * 0.058));
  const thumb = Math.round(rowH * 0.82);

  return (
    <div style={{ position: 'fixed', inset: 0, background: th.bg, color: th.text, fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <header style={{ height: headerH, display: 'flex', alignItems: 'center', gap: pad * 0.6, padding: `0 ${pad}px`, borderBottom: `1px solid ${th.line}`, flexShrink: 0 }}>
        {logo && <img src={logo} alt="" style={{ height: headerH * 0.66, width: headerH * 0.66, objectFit: 'cover', borderRadius: headerH * 0.16, background: th.panel }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: nameF, fontWeight: 800, letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
          <div style={{ fontSize: Math.round(nameF * 0.45), color: th.muted, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase' }}>Menu</div>
        </div>
        <Clock color={th.muted} size={Math.round(headerH * 0.26)} />
        {qr && (
          <div style={{ display: 'flex', alignItems: 'center', gap: pad * 0.4 }}>
            <div style={{ fontSize: Math.round(headerH * 0.15), color: th.muted, textAlign: 'right', lineHeight: 1.2, fontWeight: 600 }}>Scan<br />to order</div>
            <img src={qr} alt="Scan to order" style={{ height: headerH * 0.8, width: headerH * 0.8, borderRadius: 6, background: '#fff' }} />
          </div>
        )}
      </header>

      <main style={{ flex: 1, minHeight: 0, padding: `${Math.round(pad * 0.6)}px ${pad}px 0`, display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: pad * 1.2, opacity: visible ? 1 : 0, transition: 'opacity 450ms ease' }}>
        {error && !data && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>{error}</div>}
        {!error && data && !pages.length && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>No items to show yet — add items in DineOpen and they appear here.</div>}
        {!data && !error && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>Loading menu…</div>}
        {page.map((col, ci) => (
          <div key={ci} style={{ minWidth: 0 }}>
            {col.map((slot, si) => slot.heading ? (
              <div key={`h${si}`} style={{ height: rowH, display: 'flex', alignItems: 'flex-end', paddingBottom: rowH * 0.14, borderBottom: `2px solid ${th.head}`, marginBottom: 2 }}>
                <span style={{ fontSize: headF, fontWeight: 800, color: th.head, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{slot.heading}</span>
                {slot.contd && <span style={{ fontSize: subF, color: th.muted, marginLeft: 8, whiteSpace: 'nowrap' }}>contd.</span>}
              </div>
            ) : (
              <ItemRow key={slot.item.id || si} item={slot.item} th={th} rowH={rowH} itemF={itemF} subF={subF} thumb={withImages ? thumb : 0}
                currency={currency} vegMarks={vegMarks} showDescriptions={!!settings.showDescriptions} />
            ))}
          </div>
        ))}
      </main>

      <footer style={{ height: footerH, flexShrink: 0, display: 'flex', alignItems: 'center', gap: pad, padding: `0 ${pad}px` }}>
        <div style={{ flex: 1, minWidth: 0, fontSize: Math.round(footerH * 0.36), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {offers.length > 0 && (() => {
            const o = offers[offerIdx % offers.length];
            return (
              <span>
                <span style={{ background: th.pill, color: th.accent, fontWeight: 800, padding: '2px 10px', borderRadius: 999, marginRight: 10 }}>OFFER</span>
                <span style={{ fontWeight: 700 }}>{o.name}</span>
                {o.description ? <span style={{ color: th.muted }}> — {o.description}</span> : null}
              </span>
            );
          })()}
        </div>
        {pages.length > 1 && (
          <div style={{ display: 'flex', gap: 6 }}>
            {pages.map((_, i) => <span key={i} style={{ width: i === pageIdx ? 22 : 8, height: 8, borderRadius: 4, background: i === pageIdx ? th.accent : th.line, transition: 'width 300ms' }} />)}
          </div>
        )}
      </footer>
    </div>
  );
}

function ItemRow({ item, th, rowH, itemF, subF, thumb, currency, vegMarks, showDescriptions }) {
  const p = priceOf(item);
  const img = !item.hideImage && (item.image || (item.images || [])[0]);
  const badge = item.badge && BADGE[item.badge];
  const sub = showDescriptions && item.description ? item.description : (p.variants.length > 1 ? p.variants.join('  ·  ') : '');
  return (
    <div style={{ height: rowH, display: 'flex', alignItems: 'center', gap: Math.round(rowH * 0.2), borderBottom: `1px solid ${th.line}` }}>
      {thumb > 0 && (
        <div style={{ width: thumb, height: thumb, borderRadius: Math.round(thumb * 0.16), background: th.panel, flexShrink: 0, overflow: 'hidden' }}>
          {img && <img src={img} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: Math.round(itemF * 0.35), minWidth: 0 }}>
          {vegMarks && (
            <span title={item.isVeg === false ? 'Non-veg' : 'Veg'} style={{ width: itemF * 0.6, height: itemF * 0.6, flexShrink: 0, border: `2px solid ${item.isVeg === false ? '#dc2626' : '#16a34a'}`, borderRadius: 3, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ width: itemF * 0.26, height: itemF * 0.26, borderRadius: '50%', background: item.isVeg === false ? '#dc2626' : '#16a34a' }} />
            </span>
          )}
          <span style={{ fontSize: itemF, fontWeight: 650, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</span>
        </div>
        {(sub || badge) && (
          <div style={{ fontSize: subF, color: th.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 2 }}>
            {badge && <span style={{ fontWeight: 800, color: th.accent, background: th.pill, padding: '0 7px', borderRadius: 999, marginRight: sub ? 8 : 0 }}>{badge}</span>}
            {sub}
          </div>
        )}
      </div>
      <div style={{ flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {p.from && <div style={{ fontSize: subF * 0.9, color: th.muted, lineHeight: 1 }}>from</div>}
        <div style={{ fontSize: itemF, fontWeight: 800, color: th.accent, whiteSpace: 'nowrap' }}>
          {item.complimentary ? 'FREE' : <><span style={{ fontSize: itemF * 0.7, marginRight: 3 }}>{currency}</span>{p.main}</>}
        </div>
      </div>
    </div>
  );
}
