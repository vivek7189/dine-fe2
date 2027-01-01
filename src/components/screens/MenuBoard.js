'use client';

// TV menu board (a screen paired as kind 'menu' — backend utils/screens.js). Shows the same menu the
// QR page shows (/api/public/menu: only active, available items, owner's order), laid out for a TV:
// columns of item rows sized from the screen, pages that move by themselves, offers along the
// bottom and an optional "Scan to order" QR. Re-reads the menu every minute, so price / stock /
// item changes appear on their own. Settings (screen.settings): theme, rotateSeconds, showImages,
// showDescriptions, showOrderQr, categories ([] = all), qrMenuId, look (boardLooks.js — 'classic' is
// the board as before) and qrSize ('small' in the header, 'large' = a side panel you can scan from afar).
import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { screenApiBase } from '../../lib/screens';
import { lookFor, LookArt, Heading } from './boardLooks';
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
  groups.forEach((g, gi) => {
    let first = true;
    g.items.forEach((it, idx) => {
      const needHeading = first || col.length === 0;
      const need = needHeading ? 2 : 1; // heading + at least this item
      if (col.length + need > rows) newCol();
      if (first || col.length === 0) col.push({ heading: g.name, contd: !first && idx > 0, gi });
      col.push({ item: it, gi });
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
  const th = lookFor(settings);
  const classic = th.id === 'classic';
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
  const headerH = Math.round(h * (portrait ? 0.08 : classic ? 0.12 : 0.14));
  const footerH = offers.length ? Math.round(h * 0.07) : Math.round(h * 0.035);
  const pad = Math.round(Math.min(w, h) * 0.03 * (th.inset || 1));
  // large QR: a side panel (landscape) or a band above the footer (portrait)
  const qrPanel = settings.qrSize === 'large' && qr ? (portrait ? { w, h: Math.round(h * 0.2) } : { w: Math.round(w * 0.24), h }) : null;
  const menuW = qrPanel && !portrait ? w - qrPanel.w : w;
  const bodyH = h - headerH - footerH - pad - (qrPanel && portrait ? qrPanel.h : 0) - Math.round(Math.min(w, h) * (th.frameTop || 0) * 1.6);
  const cols = portrait ? (w < 700 ? 1 : 2) : (menuW < 900 ? 2 : 3);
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
  const colW = (menuW - 2 * pad - (cols - 1) * pad * 1.2) / cols - (th.colCard ? pad * 0.9 : 0);
  const nameF = Math.round(headerH * 0.36 * (th.titleScale || 1));
  const itemF = Math.round(Math.min(rowH * (twoLine ? 0.3 : 0.36), colW * (classic ? 0.05 : 0.045)) * (th.itemScale || 1));
  const subF = Math.round(Math.min(rowH * 0.2, colW * 0.034));
  const headF = Math.round(Math.min(rowH * 0.36, colW * 0.058));
  const thumb = Math.round(rowH * 0.82);

  return (
    <div style={{ position: 'fixed', inset: 0, background: th.bg, color: th.text, fontFamily: th.bodyFont || 'Inter, "Segoe UI", system-ui, sans-serif', overflow: 'hidden', display: 'flex', flexDirection: qrPanel && !portrait ? 'row' : 'column' }}>
      {th.fonts && <link rel="stylesheet" href={th.fonts} />}
      <LookArt look={th} w={w} h={h} />
      <div style={{ position: 'relative', zIndex: 1, flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <header style={{ height: headerH, marginTop: Math.round(Math.min(w, h) * (th.frameTop || 0)), display: 'flex', alignItems: 'center', gap: pad * 0.6, padding: `0 ${pad}px`, borderBottom: classic ? `1px solid ${th.line}` : 'none', flexShrink: 0, position: 'relative' }}>
        {logo && <img src={logo} alt="" style={{ height: headerH * 0.66, width: headerH * 0.66, objectFit: 'cover', borderRadius: headerH * 0.16, background: th.panel }} />}
        <div style={{ flex: 1, minWidth: 0, textAlign: th.headerCenter ? 'center' : 'left' }}>
          <div style={{ fontSize: nameF, fontWeight: 800, letterSpacing: '-0.01em', fontFamily: th.titleFont || 'inherit', lineHeight: classic ? 'normal' : 1.05, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(th.titleStyle || {}) }}>
            {th.titleMark ? <span style={{ boxShadow: `inset 0 -${Math.round(nameF * 0.28)}px 0 ${th.bands[0]}66` }}>{name}</span> : name}
          </div>
          <div style={{ fontSize: Math.round(nameF * (classic ? 0.45 : 0.3)), color: th.muted, fontWeight: 600, letterSpacing: classic ? '0.12em' : '0.4em', textTransform: 'uppercase', fontFamily: classic ? 'inherit' : 'Inter, "Segoe UI", system-ui, sans-serif' }}>
            {th.headerCenter ? `— Menu —` : 'Menu'}
          </div>
        </div>
        <div style={th.headerCenter ? { position: 'absolute', right: pad, top: '50%', transform: 'translateY(-50%)' } : undefined}>
          <Clock color={th.muted} size={Math.round(headerH * 0.26)} />
        </div>
        {qr && !qrPanel && (
          <div style={{ display: 'flex', alignItems: 'center', gap: pad * 0.4 }}>
            <div style={{ fontSize: Math.round(headerH * 0.15), color: th.muted, textAlign: 'right', lineHeight: 1.2, fontWeight: 600 }}>Scan<br />to order</div>
            <img src={qr} alt="Scan to order" style={{ height: headerH * 0.8, width: headerH * 0.8, borderRadius: 6, background: '#fff' }} />
          </div>
        )}
      </header>

      <main style={{ flex: 1, minHeight: 0, padding: `${Math.round(pad * 0.6)}px ${pad}px 0`, fontFamily: 'inherit', display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: pad * 1.2, opacity: visible ? 1 : 0, transition: 'opacity 450ms ease' }}>
        {error && !data && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>{error}</div>}
        {!error && data && !pages.length && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>No items to show yet — add items in DineOpen and they appear here.</div>}
        {!data && !error && <div style={{ gridColumn: `1 / span ${cols}`, alignSelf: 'center', textAlign: 'center', color: th.muted, fontSize: Math.round(h * 0.03) }}>Loading menu…</div>}
        {page.map((col, ci) => (
          <div key={ci} style={{ minWidth: 0, ...(th.colCard ? { ...th.colCard, padding: `0 ${Math.round(pad * 0.45)}px`, alignSelf: 'start' } : {}) }}>
            {col.map((slot, si) => slot.heading ? (
              <Heading key={`h${si}`} look={th} text={slot.heading} contd={slot.contd} rowH={rowH} headF={headF} subF={subF} gi={slot.gi} />
            ) : (
              <ItemRow key={slot.item.id || si} item={slot.item} th={th} gi={slot.gi} rowH={rowH} itemF={itemF} subF={subF} thumb={withImages ? thumb : 0}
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
      {qrPanel && portrait && <QrPanel qr={qr} th={th} w={qrPanel.w} h={qrPanel.h} pad={pad} portrait />}
      </div>
      {qrPanel && !portrait && <QrPanel qr={qr} th={th} w={qrPanel.w} h={qrPanel.h} pad={pad} name={name} />}
    </div>
  );
}

// Large "Scan to order" panel: big enough to scan from across the room.
function QrPanel({ qr, th, w, h, pad, portrait, name }) {
  const q = th.qr || { bg: th.panel, border: 'none', title: th.head };
  const size = Math.round(portrait ? h * 0.78 : Math.min(w * 0.74, h * 0.44));
  const unit = portrait ? h : w;
  return (
    <aside style={{ position: 'relative', zIndex: 1, width: w, height: portrait ? h : '100%', flexShrink: 0, display: 'flex', flexDirection: portrait ? 'row' : 'column', alignItems: 'center', justifyContent: 'center', gap: pad * 0.7, padding: pad, textAlign: 'center' }}>
      <div style={{ position: 'absolute', inset: portrait ? `${pad * 0.3}px ${pad}px` : `${pad}px ${pad}px ${pad}px 0`, background: q.bg, border: q.border, borderRadius: pad * 0.7, boxShadow: q.glow || 'none', zIndex: -1 }} />
      <div style={{ fontFamily: th.titleFont || 'inherit', fontSize: Math.round(unit * (portrait ? 0.2 : 0.1)), fontWeight: 800, color: q.title, lineHeight: 1.05,
        textShadow: q.titleGlow ? `0 0 6px ${q.title}, 0 0 18px ${q.title}` : 'none', letterSpacing: th.id === 'neon' || th.id === 'poster' ? '0.06em' : 'normal' }}>Scan<br />to order</div>
      <div style={{ background: '#fff', padding: Math.round(size * 0.05), borderRadius: Math.round(size * 0.08), boxShadow: '0 10px 30px rgba(0,0,0,0.25)' }}>
        <img src={qr} alt="Scan to order" style={{ width: size, height: size, display: 'block' }} />
      </div>
      <div style={{ fontSize: Math.round(unit * (portrait ? 0.085 : 0.045)), color: q.muted || th.muted, fontWeight: 600, lineHeight: 1.4 }}>
        Point your phone camera here<br />Order &amp; pay from your table
      </div>
      {name && !portrait && <div style={{ fontFamily: th.titleFont || 'inherit', fontSize: Math.round(w * 0.055), color: q.muted ? '#fff' : th.text, opacity: 0.85, fontWeight: 700, ...(th.id === 'luxe' ? th.titleStyle : {}) }}>{name}</div>}
    </aside>
  );
}

function Price({ th, gi, itemF, children }) {
  if (th.priceStyle === 'pill') return <span style={{ background: th.pill, color: th.accent, padding: `${Math.round(itemF * 0.06)}px ${Math.round(itemF * 0.45)}px`, borderRadius: 999 }}>{children}</span>;
  if (th.priceStyle === 'neon') return <span style={{ color: '#fff', textShadow: `0 0 4px ${th.accent}, 0 0 12px ${th.accent}`, border: `2px solid ${th.accent}`, boxShadow: `0 0 8px ${th.accent}, inset 0 0 6px ${th.accent}66`, padding: `0 ${Math.round(itemF * 0.4)}px`, borderRadius: itemF * 0.3 }}>{children}</span>;
  if (th.priceStyle === 'tag') {
    const c = th.bands[(gi || 0) % th.bands.length];
    return <span style={{ color: c }}>{children}</span>;
  }
  return children;
}

function ItemRow({ item, th, gi, rowH, itemF, subF, thumb, currency, vegMarks, showDescriptions }) {
  const p = priceOf(item);
  const img = !item.hideImage && (item.image || (item.images || [])[0]);
  const badge = item.badge && BADGE[item.badge];
  const sub = showDescriptions && item.description ? item.description : (p.variants.length > 1 ? p.variants.join('  ·  ') : '');
  return (
    <div style={{ height: rowH, display: 'flex', alignItems: 'center', gap: Math.round(rowH * 0.2), borderBottom: th.leaders ? 'none' : `1px solid ${th.line}` }}>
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
          <span style={{ fontSize: itemF, fontWeight: th.itemWeight || 650, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</span>
          {th.leaders && <span aria-hidden style={{ flex: 1, minWidth: itemF, borderBottom: `2px ${th.leaders} ${th.line}`, transform: `translateY(${Math.round(itemF * 0.3)}px)` }} />}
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
        <div style={{ fontSize: Math.round(itemF * (th.priceScale || 1)), fontWeight: 800, color: th.accent, whiteSpace: 'nowrap', fontFamily: th.priceFont || 'inherit' }}>
          <Price th={th} gi={gi} itemF={itemF}>{item.complimentary ? 'FREE' : <><span style={{ fontSize: itemF * 0.7, marginRight: 3 }}>{currency}</span>{p.main}</>}</Price>
        </div>
      </div>
    </div>
  );
}
