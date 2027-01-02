'use client';

// Self-order kiosk (a tablet paired at /tv as kind 'kiosk' — backend utils/kiosk.js + the kiosk routes
// in routes/screenRoutes.js). Guests tap to start, pick dine-in / takeaway, build the order, then pay
// at the counter or scan a QR and pay on their own phone. The order goes through the same server path
// as a QR order (prices, tax, KOT, stock, reports, token display), tagged 'kiosk'.
//
// Steps: welcome → menu → review → (paying) → done. Idle → "Still there?" → back to welcome.
// Staff: hold the logo for 3 s → PIN (if set) → reload / exit full screen / unpair.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { screenFetch, screenApiBase, clearScreenToken } from '../../lib/screens';
import { resolveItemTierPrice, resolveVariantTierPrice, resolveOrderTypeRuleId } from '../../utils/variantPricing';

const PENDING_KEY = 'dineKioskPayment';
const DONE_SECONDS = 20;
const STILL_THERE_SECONDS = 15;
const TYPE_LABEL = { dine_in: 'Eat here', takeaway: 'Take away' };

const lc = (v) => String(v || '').trim().toLowerCase();
const tzq = () => `tz=${new Date().getTimezoneOffset()}`;
const money = (cs, n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `${cs}${Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2)}`;
};
const readPending = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch { return null; } };
const writePending = (v) => { try { if (v) localStorage.setItem(PENDING_KEY, JSON.stringify(v)); else localStorage.removeItem(PENDING_KEY); } catch { /* private mode */ } };

function palette(settings) {
  const accent = /^#[0-9a-f]{6}$/i.test(settings.accent || '') ? settings.accent : '#ef4444';
  const dark = settings.theme === 'dark';
  return dark
    ? { accent, bg: '#0d1016', panel: '#161a22', line: 'rgba(255,255,255,0.08)', text: '#f5f6f8', muted: '#9aa1ad', soft: `${accent}2e`, chip: '#1f2430' }
    : { accent, bg: '#f7f7f5', panel: '#ffffff', line: 'rgba(17,24,39,0.08)', text: '#16181d', muted: '#6b6f76', soft: `${accent}1a`, chip: '#f0efec' };
}

function useViewport() {
  const [vp, setVp] = useState({ w: 1280, h: 800 });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

export default function Kiosk({ screen, restaurant }) {
  const settings = screen.settings || {};
  const P = palette(settings);
  const { w, h } = useViewport();
  const portrait = h > w || w < 900;

  const [config, setConfig] = useState(null);      // { payment:{counter,online}, orderTypes, currencySymbol }
  const [menu, setMenu] = useState(null);           // public menu response
  const [step, setStep] = useState('welcome');      // welcome | menu | review | paying | done
  const [orderType, setOrderType] = useState(null);
  const [cart, setCart] = useState([]);             // [{ key, id, name, size, price, qty }]
  const [category, setCategory] = useState(null);
  const [sizeFor, setSizeFor] = useState(null);     // item whose size is being picked
  const [details, setDetails] = useState({ name: '', phone: '', table: '' });
  const [quote, setQuote] = useState(null);
  const [quoteErr, setQuoteErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [payment, setPayment] = useState(null);     // { linkId, url, total, expiresAt, qr }
  const [done, setDone] = useState(null);           // { number, total, how: 'counter'|'held'|'paid'|'refunded', error? }
  const [stillThere, setStillThere] = useState(0);  // seconds left on the "Still there?" prompt
  const [staff, setStaff] = useState(false);
  const lastTouch = useRef(Date.now());
  const cs = config?.currencySymbol || restaurant?.currencySymbol || '₹';

  // ── data ──
  const loadConfig = useCallback(async () => {
    const r = await screenFetch('/api/screen/kiosk/config');
    if (r.status === 200 && r.body?.success) setConfig(r.body);
  }, []);
  const loadMenu = useCallback(async () => {
    try {
      const qs = settings.qrMenuId ? `?menu=${encodeURIComponent(settings.qrMenuId)}` : '';
      const res = await fetch(`${screenApiBase()}/api/public/menu/${restaurant.id}${qs}`, { cache: 'no-store' });
      const d = await res.json();
      if (res.ok && d.success !== false) setMenu(d);
    } catch { /* keep the last menu */ }
  }, [restaurant.id, settings.qrMenuId]);
  useEffect(() => {
    loadConfig(); loadMenu();
    const t = setInterval(() => { loadConfig(); loadMenu(); }, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [loadConfig, loadMenu]);

  // a payment that was open when the tablet reloaded → carry on waiting for it
  useEffect(() => {
    const p = readPending();
    if (p && p.linkId) { setPayment(p); setStep('paying'); }
  }, []);

  // ── menu shaping ──
  const pricingType = orderType === 'takeaway' ? 'takeaway' : 'dine-in';
  const ruleId = useMemo(() => resolveOrderTypeRuleId(pricingType, menu?.restaurant?.orderTypes, menu?.restaurant?.multiPricing),
    [pricingType, menu]);
  const rules = menu?.restaurant?.multiPricing?.rules;
  const only = useMemo(() => (settings.categories || []).map(lc), [settings.categories]);
  const groups = useMemo(() => {
    const items = (menu?.menu || []).filter((i) => i && i.availableNow !== false && i.isAvailable !== false);
    const cats = [...(menu?.categories || [])].sort((a, b) => (a.displayOrder ?? 9999) - (b.displayOrder ?? 9999));
    const byKey = new Map();
    cats.forEach((c) => { byKey.set(lc(c.id), c); byKey.set(lc(c.name), c); });
    const out = new Map();
    items.forEach((it) => {
      const c = byKey.get(lc(it.category));
      const key = c ? c.id : `_${lc(it.category) || 'other'}`;
      if (only.length && !(c && (only.includes(lc(c.id)) || only.includes(lc(c.name)))) && !only.includes(lc(it.category))) return;
      if (!out.has(key)) out.set(key, { id: key, name: c ? c.name : (it.category || 'More'), order: c ? cats.indexOf(c) : 99999, items: [] });
      out.get(key).items.push(it);
    });
    return [...out.values()].sort((a, b) => a.order - b.order);
  }, [menu, only]);
  useEffect(() => { if (groups.length && !groups.some((g) => g.id === category)) setCategory(groups[0].id); }, [groups, category]);
  const allItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const vegMarks = allItems.some((i) => i.isVeg === false);
  const showImages = settings.showImages !== false && !menu?.restaurant?.posSettings?.hideMenuImages;

  const sizesOf = useCallback((it) => (Array.isArray(it.variants) ? it.variants.filter((v) => v && v.name) : [])
    .map((v) => ({ name: v.name, price: resolveVariantTierPrice(v, ruleId, rules) })), [ruleId, rules]);
  const priceOf = useCallback((it) => resolveItemTierPrice(it, it.price, ruleId, rules), [ruleId, rules]);
  const fromPrice = (it) => { const s = sizesOf(it); return s.length ? Math.min(...s.map((x) => x.price)) : priceOf(it); };

  // ── cart ──
  const add = (it, size) => {
    const price = size ? size.price : priceOf(it);
    const key = `${it.id}::${size ? size.name : ''}`;
    setCart((c) => {
      const hit = c.find((l) => l.key === key);
      if (hit) return c.map((l) => (l.key === key ? { ...l, qty: Math.min(99, l.qty + 1) } : l));
      return [...c, { key, id: it.id, name: it.name, size: size ? size.name : null, price, qty: 1 }];
    });
  };
  const change = (key, d) => setCart((c) => c.map((l) => (l.key === key ? { ...l, qty: l.qty + d } : l)).filter((l) => l.qty > 0));
  const qtyOf = (id) => cart.filter((l) => l.id === id).reduce((n, l) => n + l.qty, 0);
  const count = cart.reduce((n, l) => n + l.qty, 0);
  const subtotal = cart.reduce((n, l) => n + l.price * l.qty, 0);
  const payload = useCallback((extra = {}) => ({
    items: cart.map((l) => ({ menuItemId: l.id, quantity: l.qty, ...(l.size ? { size: l.size } : {}) })),
    orderType,
    customerName: details.name.trim(),
    customerPhone: details.phone.trim(),
    table: details.table.trim(),
    ...extra,
  }), [cart, orderType, details]);
  // prices follow the order type (multi-pricing)
  useEffect(() => {
    if (!menu) return;
    setCart((c) => c.map((l) => {
      const it = allItems.find((i) => i.id === l.id);
      if (!it) return l;
      const p = l.size ? (sizesOf(it).find((s) => s.name === l.size)?.price ?? l.price) : priceOf(it);
      return p === l.price ? l : { ...l, price: p };
    }));
  }, [orderType, menu, allItems, sizesOf, priceOf]);

  // exact total from the server on the review step
  useEffect(() => {
    if (step !== 'review' || !cart.length) { setQuote(null); return undefined; }
    let alive = true;
    setQuoteErr('');
    const t = setTimeout(async () => {
      const r = await screenFetch(`/api/screen/kiosk/quote?${tzq()}`, undefined, { method: 'POST', body: { items: payload().items, orderType } }).catch(() => null);
      if (!alive) return;
      if (r && r.status === 200 && r.body?.quote) setQuote(r.body.quote);
      else { setQuote(null); setQuoteErr(r?.body?.error || 'Could not work out the total'); }
    }, 350);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, cart, orderType]);

  // ── flow ──
  const reset = useCallback(() => {
    setStep('welcome'); setCart([]); setOrderType(null); setDetails({ name: '', phone: '', table: '' });
    setQuote(null); setErr(''); setPayment(null); setDone(null); setSizeFor(null); setStillThere(0);
    setCategory(null); // the next guest starts at the first category
    writePending(null);
  }, []);
  const start = (type) => {
    const types = config?.orderTypes || ['dine_in', 'takeaway'];
    setOrderType(type || (types.length === 1 ? types[0] : null) || 'takeaway');
    setStep('menu');
  };
  const needs = {
    name: settings.askName === 'required' ? 'required' : settings.askName === 'optional' ? 'optional' : null,
    phone: settings.askPhone === 'required' ? 'required' : settings.askPhone === 'optional' ? 'optional' : null,
    table: orderType === 'dine_in' && settings.askTable === 'optional' ? 'optional' : null,
  };
  const detailsOk = (!needs.name || needs.name !== 'required' || details.name.trim())
    && (!needs.phone || needs.phone !== 'required' || details.phone.replace(/\D/g, '').length >= 7);

  const payCounter = async () => {
    setBusy(true); setErr('');
    const r = await screenFetch(`/api/screen/kiosk/order?${tzq()}`, undefined, { method: 'POST', body: payload() }).catch(() => null);
    setBusy(false);
    if (!r || r.status >= 300 || !r.body?.order) { setErr(r?.body?.error || 'Could not place the order — please try again'); return; }
    setDone({ number: r.body.order.dailyOrderId ?? r.body.order.orderNumber, total: r.body.order.totalAmount ?? quote?.total, how: r.body.awaitingApproval ? 'held' : 'counter' });
    setStep('done');
  };
  const payOnline = async () => {
    setBusy(true); setErr('');
    const r = await screenFetch(`/api/screen/kiosk/pay?${tzq()}`, undefined, { method: 'POST', body: payload() }).catch(() => null);
    setBusy(false);
    if (!r || r.status >= 300 || !r.body?.linkId) { setErr(r?.body?.error || 'Online payment is not available right now — please pay at the counter'); return; }
    const p = { linkId: r.body.linkId, url: r.body.url, total: r.body.total, expiresAt: r.body.expiresAt };
    writePending(p);
    setPayment(p);
    setStep('paying');
  };

  // waiting for the guest's phone payment
  useEffect(() => {
    if (step !== 'paying' || !payment?.linkId) return undefined;
    let alive = true;
    if (!payment.qr && payment.url) {
      QRCode.toDataURL(payment.url, { margin: 1, width: 520 }).then((qr) => alive && setPayment((p) => (p && p.linkId === payment.linkId ? { ...p, qr } : p))).catch(() => {});
    }
    const check = async () => {
      const r = await screenFetch(`/api/screen/kiosk/pay/${payment.linkId}`).catch(() => null);
      if (!alive || !r) return;
      if (r.status === 404) { writePending(null); reset(); return; }
      const st = r.body?.status;
      if (st === 'paid') {
        writePending(null);
        setDone({ number: r.body.order?.dailyOrderId ?? r.body.order?.orderNumber, total: payment.total, how: 'paid' });
        setStep('done');
      } else if (st === 'refunded') {
        writePending(null);
        setDone({ how: 'refunded', error: r.body.error, total: payment.total });
        setStep('done');
      } else if (payment.expiresAt && Date.now() > new Date(payment.expiresAt).getTime() + 60 * 1000) {
        cancelPayment(true);
      }
    };
    const t = setInterval(check, 3000);
    check();
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, payment?.linkId]);

  const cancelPayment = async (timedOut = false) => {
    if (!payment?.linkId) { setStep('review'); return; }
    setBusy(true);
    const r = await screenFetch(`/api/screen/kiosk/pay/${payment.linkId}/cancel`, undefined, { method: 'POST', body: {} }).catch(() => null);
    setBusy(false);
    const st = r?.body?.status;
    if (st === 'paid') {
      writePending(null);
      setDone({ number: r.body.order?.dailyOrderId ?? r.body.order?.orderNumber, total: payment.total, how: 'paid' });
      setStep('done');
      return;
    }
    if (st === 'refunded') { writePending(null); setDone({ how: 'refunded', error: r.body.error, total: payment.total }); setStep('done'); return; }
    if (!r || r.status >= 300) { setErr('Could not stop the payment — please check with the staff'); return; }
    writePending(null);
    setPayment(null);
    if (timedOut || !cart.length) reset(); else setStep('review');
  };

  // ── idle: "Still there?" then back to the welcome screen (never while a payment is open) ──
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now(); setStillThere(0); };
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => { window.removeEventListener('pointerdown', touch); window.removeEventListener('keydown', touch); };
  }, []);
  useEffect(() => {
    const idleMs = Math.max(30, Number(settings.idleSeconds) || 90) * 1000;
    const t = setInterval(() => {
      if (step === 'welcome' || step === 'paying' || staff) return;
      if (step === 'done') { if (Date.now() - lastTouch.current > DONE_SECONDS * 1000) reset(); return; }
      const left = Math.ceil((lastTouch.current + idleMs + STILL_THERE_SECONDS * 1000 - Date.now()) / 1000);
      if (left <= 0) reset();
      else if (left <= STILL_THERE_SECONDS) setStillThere(left);
    }, 1000);
    return () => clearInterval(t);
  }, [step, staff, settings.idleSeconds, reset]);
  useEffect(() => { if (step === 'done') lastTouch.current = Date.now(); }, [step]);

  // ── staff corner: hold the logo 3 s ──
  const holdT = useRef(null);
  const holdProps = {
    onPointerDown: () => { holdT.current = setTimeout(() => setStaff(true), 3000); },
    onPointerUp: () => clearTimeout(holdT.current),
    onPointerLeave: () => clearTimeout(holdT.current),
  };

  const ui = { P, cs, portrait, w, h };
  const title = settings.welcomeTitle || 'Order here';
  const subtitle = settings.welcomeText || 'Tap to start your order';
  const types = config?.orderTypes || [];

  // Photos only when enough dishes have one (as the TV menu board) — otherwise a clean text list.
  const photoMode = showImages && allItems.filter((i) => imgOf(i)).length >= Math.max(1, allItems.length * 0.3);
  const upsellIds = (settings.upsellCategories || []).map(lc);
  const upsell = upsellIds.length ? allItems.filter((i) => upsellIds.includes(lc(i.category)) && !cart.some((l) => l.id === i.id)).slice(0, 6) : [];
  const pick = (it) => (sizesOf(it).length ? setSizeFor(it) : add(it));
  const vars = {
    '--k-accent': P.accent, '--k-accent-soft': P.soft, '--k-bg': P.bg, '--k-surface': P.panel, '--k-line': P.line,
    '--k-ink': P.text, '--k-muted': P.muted, '--k-chip': P.chip,
  };

  return (
    <div className={`kiosk${portrait ? ' is-portrait' : ''}`} style={vars}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" />
      {step === 'welcome' && (
        <Welcome ui={ui} restaurant={restaurant} title={title} subtitle={subtitle} types={types} holdProps={holdProps}
          ready={!!config && !!menu} onStart={start} />
      )}

      {(step === 'menu' || step === 'review') && (
        <div className="k-shell">
          <TopBar restaurant={restaurant} holdProps={holdProps} orderType={orderType} types={types}
            onType={setOrderType} onStartOver={reset} step={step} onBack={() => setStep('menu')} />
          {step === 'menu' && (
            <MenuStep ui={ui} groups={groups} category={category} onCategory={setCategory} photoMode={photoMode}
              vegMarks={vegMarks} showDescriptions={settings.showDescriptions !== false} fromPrice={fromPrice} sizesOf={sizesOf}
              qtyOf={qtyOf} onPick={pick} cart={cart} count={count} subtotal={subtotal} change={change} onReview={() => setStep('review')} />
          )}
          {step === 'review' && (
            <ReviewStep ui={ui} cart={cart} change={change} quote={quote} quoteErr={quoteErr} subtotal={subtotal}
              upsell={upsell} fromPrice={fromPrice} onUpsell={pick} photoMode={photoMode}
              needs={needs} details={details} setDetails={setDetails} detailsOk={detailsOk}
              payment={config?.payment || { counter: true, online: false }} busy={busy} err={err}
              onCounter={payCounter} onOnline={payOnline} onMore={() => setStep('menu')} />
          )}
        </div>
      )}

      {step === 'paying' && payment && <Paying ui={ui} payment={payment} busy={busy} err={err} onCancel={() => cancelPayment(false)} />}

      {step === 'done' && done && <Done ui={ui} done={done} onNew={reset} />}

      {sizeFor && (
        <SizeSheet ui={ui} item={sizeFor} sizes={sizesOf(sizeFor)} onClose={() => setSizeFor(null)}
          onPick={(s) => { add(sizeFor, s); setSizeFor(null); }} />
      )}

      {stillThere > 0 && (
        <Sheet onClose={() => { lastTouch.current = Date.now(); setStillThere(0); }}>
          <div className="k-sheet-icon"><Icon name="clock" size={30} /></div>
          <h2 className="k-sheet-title">Still there?</h2>
          <p className="k-sheet-text">We&apos;ll start a new order in <b className="k-num">{stillThere}</b> seconds.</p>
          <div className="k-row k-center" style={{ marginTop: 26 }}>
            <button type="button" className="k-btn k-btn-primary" onClick={() => { lastTouch.current = Date.now(); setStillThere(0); }}>I&apos;m still ordering</button>
            <button type="button" className="k-btn k-btn-ghost" onClick={reset}>Start over</button>
          </div>
        </Sheet>
      )}

      {staff && <StaffPanel pin={settings.exitPin} onClose={() => setStaff(false)} />}
      <style>{KIOSK_CSS}</style>
    </div>
  );
}

// ─── pieces ───

const ICONS = {
  plate: <><circle cx="12" cy="12" r="7.5" /><circle cx="12" cy="12" r="3.5" /><path d="M2.5 4v5a2 2 0 0 0 2 2M4.5 4v16M21.5 4c-1.5 1-2.2 3-2.2 5.2V12h2.2v8" /></>,
  bag: <><path d="M5.5 8h13l-1 12.5h-11z" /><path d="M9 10V7a3 3 0 0 1 6 0v3" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  back: <path d="M15 5l-7 7 7 7" />,
  restart: <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2" /></>,
  cash: <><rect x="3" y="6.5" width="18" height="11" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6.5 9.5v5M17.5 9.5v5" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 17.5h2" /></>,
  camera: <><path d="M4 8.5h3l1.5-2.5h7L17 8.5h3v10H4z" /><circle cx="12" cy="13" r="3.2" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" /></>,
};
function Icon({ name, size = 22, stroke = 2 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

function imgOf(item) {
  if (!item || item.hideImage) return '';
  const first = (item.images || [])[0];
  const src = item.image || (first && (first.url || first));
  return typeof src === 'string' ? src : '';
}

function Logo({ restaurant, size, holdProps, ring }) {
  const initials = String(restaurant?.name || 'D').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div {...holdProps} className={`k-logo${ring ? ' k-logo-ring' : ''}`} style={{ width: size, height: size, fontSize: size * 0.36, borderRadius: size * 0.28 }}>
      {restaurant?.logo ? <img src={restaurant.logo} alt="" /> : initials}
    </div>
  );
}

function Welcome({ ui, restaurant, title, subtitle, types, holdProps, ready, onStart }) {
  const both = types.length > 1;
  return (
    <div className="k-welcome" onClick={() => { if (ready && !both) onStart(); }}>
      <div className="k-welcome-glow" />
      <Logo restaurant={restaurant} size={ui.portrait ? 92 : 104} holdProps={holdProps} ring />
      <div className="k-eyebrow">{restaurant?.name}</div>
      <h1 className="k-hero">{title}</h1>
      <p className="k-lead">{subtitle}</p>
      {!ready ? <div className="k-loading"><span /><span /><span /></div> : both ? (
        <div className="k-types">
          {types.map((t) => (
            <button key={t} type="button" className="k-type" onClick={(e) => { e.stopPropagation(); onStart(t); }}>
              <span className="k-type-icon"><Icon name={t === 'dine_in' ? 'plate' : 'bag'} size={34} stroke={1.8} /></span>
              <span className="k-type-title">{TYPE_LABEL[t]}</span>
              <span className="k-type-sub">{t === 'dine_in' ? 'Enjoy it here' : 'Packed to go'}</span>
            </button>
          ))}
        </div>
      ) : (
        <button type="button" className="k-btn k-btn-primary k-btn-xl k-pulse" onClick={(e) => { e.stopPropagation(); onStart(); }}>Tap to start</button>
      )}
    </div>
  );
}

function TopBar({ restaurant, holdProps, orderType, types, onType, onStartOver, step, onBack }) {
  return (
    <header className="k-top">
      {step === 'review'
        ? <button type="button" className="k-btn k-btn-ghost k-btn-sm" onClick={onBack}><Icon name="back" size={20} />Menu</button>
        : <div className="k-top-brand"><Logo restaurant={restaurant} size={44} holdProps={holdProps} /><span>{restaurant?.name}</span></div>}
      <div className="k-top-mid">
        {step === 'review' ? <span className="k-top-title">Review your order</span> : types.length > 1 ? (
          <div className="k-seg" role="tablist">
            {types.map((t) => (
              <button key={t} type="button" role="tab" aria-selected={orderType === t} className={orderType === t ? 'on' : ''} onClick={() => onType(t)}>
                <Icon name={t === 'dine_in' ? 'plate' : 'bag'} size={17} />{TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        ) : <span className="k-pill">{TYPE_LABEL[orderType] || ''}</span>}
      </div>
      <button type="button" className="k-btn k-btn-ghost k-btn-sm" onClick={onStartOver}><Icon name="restart" size={18} />Start over</button>
    </header>
  );
}

function VegMark({ veg }) {
  return <span className={`k-veg${veg ? '' : ' non'}`} title={veg ? 'Veg' : 'Non-veg'}><i /></span>;
}

function AddButton({ qty }) {
  return <span className={`k-add${qty ? ' has' : ''}`}>{qty ? <span className="k-num">{qty}</span> : <Icon name="plus" size={22} stroke={2.4} />}</span>;
}

function MenuStep({ ui, groups, category, onCategory, photoMode, vegMarks, showDescriptions, fromPrice, sizesOf, qtyOf, onPick, cart, count, subtotal, change, onReview }) {
  const { cs, portrait, w } = ui;
  const group = groups.find((g) => g.id === category) || groups[0];
  const listW = w - (portrait ? 0 : 236 + 380) - 56;
  const cols = photoMode ? Math.max(2, Math.min(4, Math.floor(listW / 250))) : Math.max(1, Math.min(3, Math.floor(listW / 290)));
  return (
    <div className="k-menu">
      <nav className="k-cats" aria-label="Categories">
        {groups.map((g) => (
          <button key={g.id} type="button" className={g.id === group?.id ? 'on' : ''} onClick={() => onCategory(g.id)}>
            <span>{g.name}</span><em className="k-num">{g.items.length}</em>
          </button>
        ))}
      </nav>

      <section className="k-items">
        <h2 className="k-h2">{group?.name}</h2>
        <div className={photoMode ? 'k-grid' : 'k-list'} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {(group?.items || []).map((it) => {
            const q = qtyOf(it.id);
            const sizes = sizesOf(it);
            const img = photoMode ? imgOf(it) : '';
            return (
              <button key={it.id} type="button" className={`k-item${q ? ' on' : ''}`} onClick={() => onPick(it)}>
                {photoMode && (
                  <span className="k-item-img">{img ? <img src={img} alt="" loading="lazy" /> : <span className="k-item-ph">{String(it.name || '?').trim().slice(0, 1)}</span>}</span>
                )}
                <span className="k-item-body">
                  <span className="k-item-name">{vegMarks && <VegMark veg={it.isVeg !== false} />}{it.name}</span>
                  {showDescriptions && it.description && <span className="k-item-desc">{it.description}</span>}
                  <span className="k-item-foot">
                    <span className="k-price k-num">{sizes.length > 1 && <small>from</small>}{money(cs, fromPrice(it))}</span>
                    <AddButton qty={q} />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {portrait ? (
        count > 0 && (
          <div className="k-float">
            <button type="button" className="k-btn k-btn-primary k-btn-bar" onClick={onReview}>
              <span className="k-badge k-num">{count}</span><span>Review order</span><span className="k-num">{money(cs, subtotal)}</span>
            </button>
          </div>
        )
      ) : (
        <aside className="k-cart">
          <div className="k-cart-head"><h2 className="k-h3">Your order</h2>{count > 0 && <span className="k-pill k-num">{count} item{count > 1 ? 's' : ''}</span>}</div>
          <div className="k-cart-lines">
            {!cart.length && (
              <div className="k-empty"><span><Icon name="bag" size={34} stroke={1.6} /></span>Your order is empty.<br />Tap a dish to add it.</div>
            )}
            {cart.map((l) => <CartLine key={l.key} cs={cs} line={l} change={change} />)}
          </div>
          <div className="k-cart-foot">
            <div className="k-sum"><span>Subtotal</span><b className="k-num">{money(cs, subtotal)}</b></div>
            <button type="button" className="k-btn k-btn-primary k-btn-block" disabled={!count} onClick={onReview}>Review order</button>
          </div>
        </aside>
      )}
    </div>
  );
}

function Stepper({ qty, onMinus, onPlus }) {
  return (
    <span className="k-stepper">
      <button type="button" onClick={onMinus} aria-label="One less"><Icon name="minus" size={18} stroke={2.4} /></button>
      <b className="k-num">{qty}</b>
      <button type="button" onClick={onPlus} aria-label="One more"><Icon name="plus" size={18} stroke={2.4} /></button>
    </span>
  );
}

function CartLine({ cs, line, change }) {
  return (
    <div className="k-line">
      <div className="k-line-text">
        <div className="k-line-name">{line.name}</div>
        <div className="k-line-sub k-num">{line.size ? `${line.size} · ` : ''}{money(cs, line.price * line.qty)}</div>
      </div>
      <Stepper qty={line.qty} onMinus={() => change(line.key, -1)} onPlus={() => change(line.key, 1)} />
    </div>
  );
}

function Field({ label, value, onChange, inputMode, placeholder, required }) {
  return (
    <label className="k-field">
      <span>{label}<em>{required ? 'Required' : 'Optional'}</em></span>
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode={inputMode} placeholder={placeholder} autoComplete="off" />
    </label>
  );
}

function ReviewStep({ ui, cart, change, quote, quoteErr, subtotal, upsell, fromPrice, onUpsell, photoMode, needs, details, setDetails, detailsOk, payment, busy, err, onCounter, onOnline, onMore }) {
  const { cs } = ui;
  const canPay = cart.length > 0 && detailsOk && !!quote && !busy;
  const row = (label, value) => <div className="k-sum"><span>{label}</span><span className="k-num">{value}</span></div>;
  return (
    <div className="k-review">
      <div className="k-review-grid">
        <section className="k-card">
          <div className="k-card-head"><h2 className="k-h3">Your order</h2><button type="button" className="k-link" onClick={onMore}><Icon name="plus" size={16} stroke={2.4} />Add more</button></div>
          {!cart.length && <div className="k-muted" style={{ padding: '18px 0' }}>Your order is empty.</div>}
          {cart.map((l) => <CartLine key={l.key} cs={cs} line={l} change={change} />)}
          {upsell.length > 0 && (
            <div className="k-upsell">
              <div className="k-upsell-title">Add something?</div>
              <div className="k-upsell-row">
                {upsell.map((it) => (
                  <button key={it.id} type="button" className="k-up" onClick={() => onUpsell(it)}>
                    {photoMode && imgOf(it) && <img src={imgOf(it)} alt="" loading="lazy" />}
                    <span className="k-up-name">{it.name}</span>
                    <span className="k-up-foot"><span className="k-num">{money(cs, fromPrice(it))}</span><AddButton qty={0} /></span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <div className="k-review-side">
          {(needs.name || needs.phone || needs.table) && (
            <section className="k-card k-fields">
              {needs.name && <Field label="Your name" value={details.name} onChange={(v) => setDetails((d) => ({ ...d, name: v.slice(0, 60) }))} placeholder="So we can call you" required={needs.name === 'required'} />}
              {needs.phone && <Field label="Phone number" value={details.phone} inputMode="tel" onChange={(v) => setDetails((d) => ({ ...d, phone: v.replace(/[^\d+ ]/g, '').slice(0, 16) }))} placeholder="For your bill on WhatsApp" required={needs.phone === 'required'} />}
              {needs.table && <Field label="Table number" value={details.table} inputMode="numeric" onChange={(v) => setDetails((d) => ({ ...d, table: v.slice(0, 12) }))} placeholder="Where should we bring it?" />}
            </section>
          )}

          <section className="k-card">
            {quote ? (
              <>
                {row('Items', money(cs, quote.subtotal))}
                {quote.discount > 0 && row('Discount', `− ${money(cs, quote.discount)}`)}
                {quote.serviceCharge > 0 && row('Service charge', money(cs, quote.serviceCharge))}
                {quote.charges > 0 && row('Charges', money(cs, quote.charges))}
                {quote.exclusiveTax > 0 && row('Tax', money(cs, quote.exclusiveTax))}
                <div className="k-total"><span>Total</span><b className="k-num">{money(cs, quote.total)}</b></div>
                {quote.inclusiveTax > 0 && <div className="k-muted k-small" style={{ textAlign: 'right' }}>Includes tax of {money(cs, quote.inclusiveTax)}</div>}
              </>
            ) : (
              <div className={quoteErr ? 'k-error-text' : 'k-muted'} style={{ padding: '6px 0' }}>{quoteErr || (cart.length ? 'Working out your total…' : `Items ${money(cs, subtotal)}`)}</div>
            )}
          </section>

          {err && <div className="k-alert">{err}</div>}
          {!detailsOk && cart.length > 0 && <div className="k-muted k-small">Please fill in the required details above.</div>}

          <div className="k-paywith">
            {payment.online && (
              <button type="button" className="k-pay k-pay-main" disabled={!canPay} onClick={onOnline}>
                <span className="k-pay-icon"><Icon name="qr" size={26} /></span>
                <span className="k-pay-text"><b>Pay now</b><small>UPI or card on your phone</small></span>
                {quote && <span className="k-pay-amt k-num">{money(cs, quote.total)}</span>}
              </button>
            )}
            {payment.counter && (
              <button type="button" className={`k-pay${payment.online ? '' : ' k-pay-main'}`} disabled={!canPay} onClick={onCounter}>
                <span className="k-pay-icon"><Icon name="cash" size={26} /></span>
                <span className="k-pay-text"><b>{busy ? 'Placing your order…' : 'Pay at the counter'}</b><small>Get your number and pay the cashier</small></span>
                {quote && !payment.online && <span className="k-pay-amt k-num">{money(cs, quote.total)}</span>}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Paying({ ui, payment, busy, err, onCancel }) {
  const { cs } = ui;
  const [left, setLeft] = useState(null);
  useEffect(() => {
    if (!payment.expiresAt) return undefined;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(payment.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [payment.expiresAt]);
  return (
    <div className="k-paying">
      <div className="k-qr-card">
        <div className="k-qr-frame">
          {payment.qr ? <img src={payment.qr} alt="Scan to pay" /> : <div className="k-qr-wait"><span className="k-spin" /></div>}
          <i className="tl" /><i className="tr" /><i className="bl" /><i className="br" />
        </div>
        <div className="k-qr-amount"><span>Total</span><b className="k-num">{money(cs, payment.total)}</b></div>
      </div>
      <div className="k-paying-text">
        <h1 className="k-h1">Scan to pay on your phone</h1>
        <ol className="k-steps">
          <li><span><Icon name="camera" size={20} /></span>Open your phone camera or a UPI app</li>
          <li><span><Icon name="qr" size={20} /></span>Point it at the code</li>
          <li><span><Icon name="phone" size={20} /></span>Pay by UPI or card — your order starts right away</li>
        </ol>
        <div className="k-waiting"><span className="k-spin" />Waiting for your payment{left != null && <em className="k-num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</em>}</div>
        {err && <div className="k-alert" style={{ marginTop: 14 }}>{err}</div>}
        <button type="button" className="k-btn k-btn-ghost" style={{ marginTop: 26 }} onClick={onCancel} disabled={busy}>{busy ? 'One moment…' : 'Cancel payment'}</button>
      </div>
    </div>
  );
}

function Done({ ui, done, onNew }) {
  const { cs } = ui;
  const refunded = done.how === 'refunded';
  const [left, setLeft] = useState(DONE_SECONDS);
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  const line = done.how === 'paid' ? 'Paid — we are preparing your order.'
    : done.how === 'held' ? `Please pay ${done.total != null ? money(cs, done.total) : ''} at the counter. We start cooking once it is paid.`
      : refunded ? (done.error || 'Your payment went through but the order could not be placed. The money is being refunded — please ask the staff.')
        : `Please pay ${done.total != null ? money(cs, done.total) : ''} at the counter.`;
  return (
    <div className="k-done">
      <div className={`k-ticket${refunded ? ' bad' : ''}`}>
        <div className={`k-done-mark${refunded ? ' bad' : ''}`}>{refunded ? <Icon name="x" size={40} stroke={3} /> : <Icon name="check" size={44} stroke={3} />}</div>
        {!refunded ? (
          <>
            <div className="k-done-label">Your order number</div>
            <div className="k-done-num k-num">{done.number ?? '—'}</div>
          </>
        ) : <div className="k-done-label" style={{ fontSize: 24, color: 'var(--k-ink)' }}>Payment could not be used</div>}
        <div className="k-ticket-cut"><i /><span /><i /></div>
        <p className="k-done-line">{line}</p>
        {!refunded && <p className="k-muted">Watch the screen for your number.</p>}
      </div>
      <button type="button" className="k-btn k-btn-primary k-btn-lg" onClick={onNew}>Start a new order</button>
      <div className="k-done-auto">
        <span style={{ width: `${(left / DONE_SECONDS) * 100}%` }} />
      </div>
      <div className="k-muted k-small">New order in <span className="k-num">{left}</span> s</div>
    </div>
  );
}

function SizeSheet({ ui, item, sizes, onClose, onPick }) {
  const { cs } = ui;
  return (
    <Sheet onClose={onClose}>
      <h2 className="k-sheet-title">{item.name}</h2>
      <p className="k-sheet-text">{item.choiceTitle || 'Choose a size'}</p>
      <div className="k-sizes">
        {sizes.map((s) => (
          <button key={s.name} type="button" className="k-size" onClick={() => onPick(s)}>
            <span>{s.name}</span><b className="k-num">{money(cs, s.price)}</b>
          </button>
        ))}
      </div>
      <button type="button" className="k-btn k-btn-ghost" style={{ marginTop: 18 }} onClick={onClose}>Cancel</button>
    </Sheet>
  );
}

function Sheet({ children, onClose }) {
  return (
    <div className="k-overlay" onClick={onClose}>
      <div className="k-sheet" onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

// Staff only: hold the logo 3 s. With a PIN set, the PIN first; without one, only reload / full screen.
function StaffPanel({ pin, onClose }) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(!pin);
  const [wrong, setWrong] = useState(false);
  const press = (d) => {
    const next = (typed + d).slice(0, 6);
    setTyped(next);
    setWrong(false);
    if (pin && next.length >= pin.length) {
      if (next === pin) setOpen(true);
      else setTimeout(() => { setTyped(''); setWrong(true); }, 250);
    }
  };
  return (
    <Sheet onClose={onClose}>
      <div className="k-sheet-icon"><Icon name="lock" size={28} /></div>
      <h2 className="k-sheet-title">Staff</h2>
      {!open ? (
        <>
          <p className="k-sheet-text">{wrong ? 'Wrong PIN — try again' : 'Enter the kiosk PIN'}</p>
          <div className="k-pin-dots">{Array.from({ length: Math.max(4, pin.length) }).map((_, i) => <i key={i} className={i < typed.length ? 'on' : ''} />)}</div>
          <div className="k-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) => (k === '' ? <span key="x" /> : (
              <button key={k} type="button" onClick={() => (k === '⌫' ? setTyped((t) => t.slice(0, -1)) : press(k))}>{k}</button>
            )))}
          </div>
        </>
      ) : (
        <div className="k-staff">
          <button type="button" className="k-btn k-btn-ghost k-btn-block" onClick={() => window.location.reload()}>Reload</button>
          <button type="button" className="k-btn k-btn-ghost k-btn-block" onClick={() => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); onClose(); }}>Exit full screen</button>
          {pin && <button type="button" className="k-btn k-btn-ghost k-btn-block k-danger" onClick={() => { writePending(null); clearScreenToken(); window.location.replace('/tv'); }}>Unpair this kiosk</button>}
          <p className="k-muted k-small">Settings: More → TV Screens on the dashboard</p>
        </div>
      )}
      <button type="button" className="k-btn k-btn-ghost k-btn-sm" style={{ marginTop: 14 }} onClick={onClose}>Close</button>
    </Sheet>
  );
}

const KIOSK_CSS = `
.kiosk{position:fixed;inset:0;overflow:hidden;background:var(--k-bg);color:var(--k-ink);font-family:Inter,"Segoe UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased;user-select:none;-webkit-user-select:none;touch-action:manipulation;letter-spacing:-.005em}
.kiosk *{box-sizing:border-box}
.kiosk button{font-family:inherit;color:inherit;-webkit-tap-highlight-color:transparent}
.kiosk .k-num{font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}
.kiosk .k-muted{color:var(--k-muted)}
.kiosk .k-small{font-size:14px}
.kiosk .k-row{display:flex;gap:12px;flex-wrap:wrap}
.kiosk .k-center{justify-content:center}
.kiosk .k-h1{font-size:34px;font-weight:800;letter-spacing:-.025em;line-height:1.1;margin:0}
.kiosk .k-h2{font-size:26px;font-weight:800;letter-spacing:-.02em;margin:0 0 18px}
.kiosk .k-h3{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}

.kiosk .k-btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:60px;padding:0 28px;border-radius:16px;border:1px solid transparent;font-size:18px;font-weight:700;cursor:pointer;transition:transform .12s ease,background-color .2s,box-shadow .2s,opacity .2s}
.kiosk .k-btn:active:not(:disabled){transform:scale(.97)}
.kiosk .k-btn:disabled{opacity:.45;cursor:default}
.kiosk .k-btn-primary{background:var(--k-accent);color:#fff;box-shadow:0 10px 24px -10px var(--k-accent)}
.kiosk .k-btn-ghost{background:var(--k-surface);border-color:var(--k-line);color:var(--k-ink)}
.kiosk .k-btn-sm{min-height:48px;padding:0 18px;font-size:16px;border-radius:14px}
.kiosk .k-btn-lg{min-height:68px;padding:0 40px;font-size:20px;border-radius:999px}
.kiosk .k-btn-xl{min-height:76px;padding:0 56px;font-size:22px;border-radius:999px}
.kiosk .k-btn-block{width:100%}
.kiosk .k-danger{color:#dc2626}
.kiosk .k-pulse{animation:kPulse 2.4s ease-in-out infinite}
@keyframes kPulse{0%,100%{box-shadow:0 10px 24px -10px var(--k-accent),0 0 0 0 var(--k-accent-soft)}50%{box-shadow:0 10px 24px -10px var(--k-accent),0 0 0 18px transparent}}
.kiosk .k-pill{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;background:var(--k-chip);color:var(--k-muted);font-size:14px;font-weight:600}
.kiosk .k-link{display:inline-flex;align-items:center;gap:6px;background:none;border:none;color:var(--k-accent);font-size:16px;font-weight:700;cursor:pointer;padding:8px 4px}
.kiosk .k-alert{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;border-radius:14px;padding:12px 16px;font-size:15px;font-weight:600}
.kiosk .k-error-text{color:#dc2626;font-weight:600}

.kiosk .k-logo{display:grid;place-items:center;flex-shrink:0;overflow:hidden;background:var(--k-accent);color:#fff;font-weight:800;letter-spacing:-.02em}
.kiosk .k-logo img{width:100%;height:100%;object-fit:cover}
.kiosk .k-logo-ring{box-shadow:0 0 0 8px var(--k-surface),0 0 0 9px var(--k-line),0 20px 40px -18px rgba(0,0,0,.35)}

/* welcome */
.kiosk .k-welcome{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px;gap:0}
.kiosk .k-welcome-glow{position:absolute;inset:0;pointer-events:none;background:radial-gradient(60% 45% at 50% 0%,var(--k-accent-soft),transparent 70%),radial-gradient(40% 30% at 85% 100%,var(--k-accent-soft),transparent 70%)}
.kiosk .k-eyebrow{margin-top:34px;font-size:15px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--k-muted);position:relative}
.kiosk .k-hero{font-size:clamp(48px,7vw,84px);font-weight:800;letter-spacing:-.04em;line-height:1;margin:14px 0 0;position:relative}
.kiosk .k-lead{font-size:clamp(18px,2vw,23px);color:var(--k-muted);margin:18px 0 44px;position:relative;max-width:640px}
.kiosk .k-types{display:flex;gap:22px;position:relative}
.kiosk .k-type{width:280px;padding:32px 24px 28px;border-radius:28px;background:var(--k-surface);border:1px solid var(--k-line);box-shadow:0 24px 48px -28px rgba(0,0,0,.25);display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;transition:transform .15s,box-shadow .2s,border-color .2s}
.kiosk .k-type:active{transform:scale(.97);border-color:var(--k-accent)}
.kiosk .k-type-icon{width:76px;height:76px;border-radius:22px;display:grid;place-items:center;background:var(--k-accent-soft);color:var(--k-accent);margin-bottom:12px}
.kiosk .k-type-title{font-size:26px;font-weight:800;letter-spacing:-.02em}
.kiosk .k-type-sub{font-size:16px;color:var(--k-muted)}
.kiosk .k-loading{display:flex;gap:8px;position:relative}
.kiosk .k-loading span{width:10px;height:10px;border-radius:50%;background:var(--k-muted);opacity:.4;animation:kDot 1.2s infinite}
.kiosk .k-loading span:nth-child(2){animation-delay:.15s}.kiosk .k-loading span:nth-child(3){animation-delay:.3s}
@keyframes kDot{50%{opacity:1;transform:translateY(-4px)}}

/* shell + top bar */
.kiosk .k-shell{position:absolute;inset:0;display:flex;flex-direction:column}
.kiosk .k-top{height:80px;flex-shrink:0;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:16px;padding:0 24px;background:var(--k-surface);border-bottom:1px solid var(--k-line)}
.kiosk .k-top>:first-child{justify-self:start}
.kiosk .k-top>:last-child{justify-self:end}
.kiosk .k-top-brand{display:flex;align-items:center;gap:12px;font-size:18px;font-weight:700;min-width:0}
.kiosk .k-top-brand span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kiosk .k-top-title{font-size:20px;font-weight:700}
.kiosk .k-seg{display:inline-flex;padding:4px;border-radius:14px;background:var(--k-chip);gap:4px}
.kiosk .k-seg button{display:inline-flex;align-items:center;gap:8px;border:none;background:transparent;border-radius:11px;padding:10px 18px;font-size:16px;font-weight:600;color:var(--k-muted);cursor:pointer;transition:background .2s,color .2s,box-shadow .2s}
.kiosk .k-seg button.on{background:var(--k-surface);color:var(--k-ink);box-shadow:0 2px 8px rgba(0,0,0,.08)}

/* menu */
.kiosk .k-menu{flex:1;min-height:0;display:flex}
.kiosk .k-cats{width:236px;flex-shrink:0;overflow-y:auto;padding:20px 14px;display:flex;flex-direction:column;gap:4px;border-right:1px solid var(--k-line)}
.kiosk .k-cats button{display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;border:none;background:transparent;border-radius:14px;padding:15px 16px;font-size:17px;font-weight:600;color:var(--k-muted);cursor:pointer;transition:background .2s,color .2s}
.kiosk .k-cats button em{font-style:normal;font-size:13px;font-weight:600;opacity:.7}
.kiosk .k-cats button.on{background:var(--k-accent-soft);color:var(--k-accent)}
.kiosk .k-items{flex:1;min-width:0;overflow-y:auto;padding:28px 28px 40px}
.kiosk .k-grid,.kiosk .k-list{display:grid;gap:16px}
.kiosk .k-item{position:relative;display:flex;flex-direction:column;text-align:left;padding:0;border-radius:22px;background:var(--k-surface);border:1px solid var(--k-line);cursor:pointer;overflow:hidden;transition:transform .12s,border-color .2s,box-shadow .2s}
.kiosk .k-item:active{transform:scale(.985)}
.kiosk .k-item.on{border-color:var(--k-accent);box-shadow:0 0 0 2px var(--k-accent) inset}
.kiosk .k-item-img{display:block;aspect-ratio:4/3;background:var(--k-chip);overflow:hidden}
.kiosk .k-item-img img{width:100%;height:100%;object-fit:cover;display:block}
.kiosk .k-item-ph{display:grid;place-items:center;height:100%;font-size:42px;font-weight:800;color:var(--k-muted);opacity:.5}
.kiosk .k-item-body{display:flex;flex-direction:column;gap:6px;padding:18px 18px 16px;flex:1}
.kiosk .k-list .k-item-body{padding:20px 20px 18px}
.kiosk .k-item-name{display:flex;align-items:flex-start;gap:8px;font-size:18px;font-weight:700;line-height:1.3;letter-spacing:-.01em}
.kiosk .k-item-desc{font-size:14.5px;line-height:1.45;color:var(--k-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.kiosk .k-item-foot{margin-top:auto;padding-top:8px;display:flex;align-items:center;justify-content:space-between;gap:10px}
.kiosk .k-price{font-size:19px;font-weight:700}
.kiosk .k-price small{font-size:13px;font-weight:600;color:var(--k-muted);margin-right:5px}
.kiosk .k-add{width:46px;height:46px;border-radius:50%;display:grid;place-items:center;flex-shrink:0;background:var(--k-accent-soft);color:var(--k-accent);font-size:18px;font-weight:800;transition:background .2s,color .2s,transform .2s}
.kiosk .k-add.has{background:var(--k-accent);color:#fff;animation:kBump .3s ease}
@keyframes kBump{50%{transform:scale(1.15)}}
.kiosk .k-veg{width:16px;height:16px;border:2px solid #16a34a;border-radius:4px;display:inline-grid;place-items:center;flex-shrink:0;margin-top:4px}
.kiosk .k-veg i{width:7px;height:7px;border-radius:50%;background:#16a34a}
.kiosk .k-veg.non{border-color:#dc2626}.kiosk .k-veg.non i{background:#dc2626}

/* cart */
.kiosk .k-cart{width:380px;flex-shrink:0;display:flex;flex-direction:column;background:var(--k-surface);border-left:1px solid var(--k-line)}
.kiosk .k-cart-head{display:flex;align-items:center;justify-content:space-between;padding:24px 24px 10px}
.kiosk .k-cart-lines{flex:1;min-height:0;overflow-y:auto;padding:0 24px}
.kiosk .k-empty{display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;color:var(--k-muted);font-size:16px;line-height:1.5;padding:60px 10px}
.kiosk .k-empty span{width:72px;height:72px;border-radius:50%;display:grid;place-items:center;background:var(--k-chip)}
.kiosk .k-cart-foot{padding:18px 24px 24px;border-top:1px solid var(--k-line);display:flex;flex-direction:column;gap:14px}
.kiosk .k-line{display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid var(--k-line)}
.kiosk .k-line:last-child{border-bottom:none}
.kiosk .k-line-text{flex:1;min-width:0}
.kiosk .k-line-name{font-size:17px;font-weight:600;line-height:1.3}
.kiosk .k-line-sub{font-size:14.5px;color:var(--k-muted);margin-top:2px}
.kiosk .k-stepper{display:inline-flex;align-items:center;gap:2px;padding:4px;border-radius:999px;background:var(--k-chip)}
.kiosk .k-stepper button{width:40px;height:40px;border-radius:50%;border:none;background:var(--k-surface);display:grid;place-items:center;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.08);transition:transform .1s}
.kiosk .k-stepper button:active{transform:scale(.9)}
.kiosk .k-stepper b{min-width:30px;text-align:center;font-size:17px}
.kiosk .k-sum{display:flex;justify-content:space-between;align-items:baseline;font-size:16px;color:var(--k-muted);padding:5px 0}
.kiosk .k-sum b{font-size:20px;color:var(--k-ink)}
.kiosk .k-total{display:flex;justify-content:space-between;align-items:baseline;margin-top:10px;padding-top:14px;border-top:1px dashed var(--k-line);font-size:20px;font-weight:700}
.kiosk .k-total b{font-size:32px;font-weight:800;letter-spacing:-.02em}

/* portrait */
.kiosk.is-portrait .k-menu{flex-direction:column}
.kiosk.is-portrait .k-cats{width:auto;flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:none;border-bottom:1px solid var(--k-line);padding:14px 18px;gap:8px;scrollbar-width:none}
.kiosk.is-portrait .k-cats button{white-space:nowrap;padding:12px 18px;border:1px solid var(--k-line);background:var(--k-surface)}
.kiosk.is-portrait .k-cats button.on{border-color:transparent;background:var(--k-accent);color:#fff}
.kiosk.is-portrait .k-cats button em{display:none}
.kiosk.is-portrait .k-items{padding:22px 18px 130px}
.kiosk .k-float{position:absolute;left:18px;right:18px;bottom:18px}
.kiosk .k-btn-bar{width:100%;min-height:76px;justify-content:space-between;font-size:20px;border-radius:20px;padding:0 22px}
.kiosk .k-badge{min-width:34px;height:34px;padding:0 8px;border-radius:999px;background:rgba(255,255,255,.22);display:grid;place-items:center;font-size:16px}
.kiosk.is-portrait .k-top{grid-template-columns:auto 1fr auto;padding:0 16px}
.kiosk.is-portrait .k-top-brand span{display:none}

/* review */
.kiosk .k-review{flex:1;min-height:0;overflow-y:auto;padding:28px}
.kiosk .k-review-grid{max-width:1120px;margin:0 auto;display:grid;grid-template-columns:1.15fr 1fr;gap:24px;align-items:start}
.kiosk.is-portrait .k-review{padding:18px}
.kiosk.is-portrait .k-review-grid{grid-template-columns:1fr;gap:16px}
.kiosk .k-review-side{display:flex;flex-direction:column;gap:16px}
.kiosk .k-card{background:var(--k-surface);border:1px solid var(--k-line);border-radius:24px;padding:22px 24px}
.kiosk .k-card-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:4px}
.kiosk .k-upsell{margin-top:18px;padding-top:18px;border-top:1px solid var(--k-line)}
.kiosk .k-upsell-title{font-size:17px;font-weight:700;margin-bottom:12px}
.kiosk .k-upsell-row{display:flex;gap:12px;overflow-x:auto;padding-bottom:4px;scrollbar-width:none}
.kiosk .k-up{flex:0 0 170px;display:flex;flex-direction:column;gap:8px;text-align:left;padding:12px;border-radius:18px;border:1px solid var(--k-line);background:var(--k-bg);cursor:pointer;transition:transform .12s}
.kiosk .k-up:active{transform:scale(.97)}
.kiosk .k-up img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px}
.kiosk .k-up-name{font-size:15.5px;font-weight:600;line-height:1.3;min-height:40px}
.kiosk .k-up-foot{display:flex;align-items:center;justify-content:space-between;font-weight:700}
.kiosk .k-up .k-add{width:38px;height:38px}
.kiosk .k-fields{display:grid;gap:16px}
.kiosk .k-field{display:block}
.kiosk .k-field>span{display:flex;justify-content:space-between;font-size:15px;font-weight:600;margin-bottom:8px}
.kiosk .k-field em{font-style:normal;font-weight:500;color:var(--k-muted);font-size:13.5px}
.kiosk .k-field input{width:100%;height:60px;border-radius:16px;border:1px solid var(--k-line);background:var(--k-bg);padding:0 18px;font-size:20px;font-weight:500;color:var(--k-ink);outline:none;font-family:inherit;transition:border-color .2s,box-shadow .2s}
.kiosk .k-field input:focus{border-color:var(--k-accent);box-shadow:0 0 0 4px var(--k-accent-soft)}
.kiosk .k-paywith{display:flex;flex-direction:column;gap:12px}
.kiosk .k-pay{display:flex;align-items:center;gap:16px;width:100%;text-align:left;padding:18px 20px;border-radius:22px;border:1px solid var(--k-line);background:var(--k-surface);cursor:pointer;transition:transform .12s,opacity .2s}
.kiosk .k-pay:active:not(:disabled){transform:scale(.985)}
.kiosk .k-pay:disabled{opacity:.45;cursor:default}
.kiosk .k-pay-icon{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;flex-shrink:0;background:var(--k-accent-soft);color:var(--k-accent)}
.kiosk .k-pay-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.kiosk .k-pay-text b{font-size:20px;font-weight:700}
.kiosk .k-pay-text small{font-size:15px;color:var(--k-muted)}
.kiosk .k-pay-amt{font-size:22px;font-weight:800}
.kiosk .k-pay-main{background:var(--k-accent);border-color:var(--k-accent);color:#fff;box-shadow:0 16px 32px -16px var(--k-accent)}
.kiosk .k-pay-main .k-pay-icon{background:rgba(255,255,255,.18);color:#fff}
.kiosk .k-pay-main .k-pay-text small{color:rgba(255,255,255,.82)}

/* paying */
.kiosk .k-paying{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:72px;padding:40px}
.kiosk.is-portrait .k-paying{flex-direction:column;gap:36px;text-align:center}
.kiosk .k-qr-card{background:var(--k-surface);border:1px solid var(--k-line);border-radius:32px;padding:26px;box-shadow:0 30px 60px -30px rgba(0,0,0,.3)}
.kiosk .k-qr-frame{position:relative;width:min(360px,42vmin);aspect-ratio:1;padding:14px;background:#fff;border-radius:18px}
.kiosk .k-qr-frame img{width:100%;height:100%;display:block}
.kiosk .k-qr-frame i{position:absolute;width:30px;height:30px;border:4px solid var(--k-accent)}
.kiosk .k-qr-frame .tl{top:0;left:0;border-right:none;border-bottom:none;border-radius:14px 0 0 0}
.kiosk .k-qr-frame .tr{top:0;right:0;border-left:none;border-bottom:none;border-radius:0 14px 0 0}
.kiosk .k-qr-frame .bl{bottom:0;left:0;border-right:none;border-top:none;border-radius:0 0 0 14px}
.kiosk .k-qr-frame .br{bottom:0;right:0;border-left:none;border-top:none;border-radius:0 0 14px 0}
.kiosk .k-qr-wait{height:100%;display:grid;place-items:center}
.kiosk .k-qr-amount{display:flex;justify-content:space-between;align-items:baseline;margin-top:18px;font-size:17px;color:var(--k-muted);font-weight:600}
.kiosk .k-qr-amount b{font-size:34px;font-weight:800;color:var(--k-ink);letter-spacing:-.02em}
.kiosk .k-paying-text{max-width:480px}
.kiosk .k-steps{list-style:none;padding:0;margin:26px 0 0;display:grid;gap:14px}
.kiosk.is-portrait .k-steps{text-align:left}
.kiosk .k-steps li{display:flex;align-items:center;gap:14px;font-size:18px;line-height:1.4}
.kiosk .k-steps li span{width:44px;height:44px;border-radius:14px;display:grid;place-items:center;flex-shrink:0;background:var(--k-accent-soft);color:var(--k-accent)}
.kiosk .k-waiting{display:inline-flex;align-items:center;gap:12px;margin-top:28px;padding:12px 18px;border-radius:999px;background:var(--k-chip);font-size:16px;font-weight:600}
.kiosk .k-waiting em{font-style:normal;color:var(--k-muted);padding-left:10px;border-left:1px solid var(--k-line)}
.kiosk .k-spin{width:18px;height:18px;border-radius:50%;border:2.5px solid var(--k-accent-soft);border-top-color:var(--k-accent);animation:kSpin .9s linear infinite;display:inline-block}
@keyframes kSpin{to{transform:rotate(360deg)}}

/* done */
.kiosk .k-done{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:40px;text-align:center;background:radial-gradient(50% 40% at 50% 20%,var(--k-accent-soft),transparent 70%)}
.kiosk .k-ticket{position:relative;width:min(560px,90vw);background:var(--k-surface);border:1px solid var(--k-line);border-radius:32px;padding:44px 40px 32px;box-shadow:0 40px 80px -40px rgba(0,0,0,.35);animation:kRise .5s cubic-bezier(.2,.8,.2,1)}
@keyframes kRise{from{opacity:0;transform:translateY(24px) scale(.98)}to{opacity:1;transform:none}}
.kiosk .k-done-mark{width:84px;height:84px;margin:-86px auto 18px;border-radius:50%;display:grid;place-items:center;background:#16a34a;color:#fff;box-shadow:0 0 0 10px var(--k-surface),0 16px 32px -12px rgba(22,163,74,.6);animation:kPop .45s .15s both cubic-bezier(.2,.9,.3,1.3)}
.kiosk .k-done-mark.bad{background:#dc2626;box-shadow:0 0 0 10px var(--k-surface),0 16px 32px -12px rgba(220,38,38,.5)}
@keyframes kPop{from{transform:scale(.4);opacity:0}to{transform:none;opacity:1}}
.kiosk .k-done-label{font-size:18px;font-weight:600;color:var(--k-muted);text-transform:uppercase;letter-spacing:.1em}
.kiosk .k-done-num{font-size:clamp(110px,16vw,168px);font-weight:800;line-height:1;letter-spacing:-.05em;color:var(--k-accent);margin-top:6px}
.kiosk .k-ticket-cut{display:flex;align-items:center;margin:26px -40px 22px}
.kiosk .k-ticket-cut i{width:28px;height:28px;border-radius:50%;background:var(--k-bg);flex-shrink:0;box-shadow:inset 0 0 0 1px var(--k-line)}
.kiosk .k-ticket-cut i:first-child{margin-left:-14px}.kiosk .k-ticket-cut i:last-child{margin-right:-14px}
.kiosk .k-ticket-cut span{flex:1;border-top:2px dashed var(--k-line)}
.kiosk .k-done-line{font-size:21px;font-weight:600;line-height:1.45;margin:0 0 8px}
.kiosk .k-done-auto{width:220px;height:5px;border-radius:999px;background:var(--k-chip);overflow:hidden}
.kiosk .k-done-auto span{display:block;height:100%;background:var(--k-accent);transition:width 1s linear}

/* sheets */
.kiosk .k-overlay{position:absolute;inset:0;z-index:20;display:grid;place-items:center;padding:24px;background:rgba(15,17,21,.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);animation:kFade .2s ease}
@keyframes kFade{from{opacity:0}to{opacity:1}}
.kiosk .k-sheet{width:min(520px,92vw);background:var(--k-surface);border-radius:32px;padding:34px 32px 28px;text-align:center;box-shadow:0 40px 80px -30px rgba(0,0,0,.5);animation:kRise .3s cubic-bezier(.2,.8,.2,1)}
.kiosk .k-sheet-icon{width:64px;height:64px;margin:0 auto 14px;border-radius:20px;display:grid;place-items:center;background:var(--k-accent-soft);color:var(--k-accent)}
.kiosk .k-sheet-title{font-size:28px;font-weight:800;letter-spacing:-.02em;margin:0}
.kiosk .k-sheet-text{font-size:17px;color:var(--k-muted);margin:8px 0 0}
.kiosk .k-sizes{display:grid;gap:10px;margin-top:22px}
.kiosk .k-size{display:flex;justify-content:space-between;align-items:center;min-height:68px;padding:0 22px;border-radius:18px;border:1px solid var(--k-line);background:var(--k-bg);font-size:19px;font-weight:600;cursor:pointer;transition:transform .12s,border-color .2s}
.kiosk .k-size:active{transform:scale(.98);border-color:var(--k-accent)}
.kiosk .k-size b{color:var(--k-accent);font-weight:700}
.kiosk .k-pin-dots{display:flex;justify-content:center;gap:14px;margin:20px 0 22px}
.kiosk .k-pin-dots i{width:14px;height:14px;border-radius:50%;border:2px solid var(--k-line);transition:background .15s,border-color .15s}
.kiosk .k-pin-dots i.on{background:var(--k-ink);border-color:var(--k-ink)}
.kiosk .k-pad{display:grid;grid-template-columns:repeat(3,84px);gap:12px;justify-content:center}
.kiosk .k-pad button{height:72px;border-radius:20px;border:1px solid var(--k-line);background:var(--k-bg);font-size:26px;font-weight:600;cursor:pointer;transition:transform .1s}
.kiosk .k-pad button:active{transform:scale(.94)}
.kiosk .k-staff{display:grid;gap:10px;margin-top:20px}
`;
