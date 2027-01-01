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
    ? { accent, bg: '#0b0f17', panel: '#131a26', card: '#182131', line: 'rgba(255,255,255,0.09)', text: '#f8fafc', muted: '#94a3b8', soft: `${accent}26`, onAccent: '#fff' }
    : { accent, bg: '#f6f5f2', panel: '#ffffff', card: '#ffffff', line: 'rgba(17,24,39,0.08)', text: '#111827', muted: '#6b7280', soft: `${accent}14`, onAccent: '#fff' };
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

  return (
    <div style={{ position: 'fixed', inset: 0, background: P.bg, color: P.text, fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif', overflow: 'hidden', userSelect: 'none', WebkitUserSelect: 'none', touchAction: 'manipulation' }}>
      {step === 'welcome' && (
        <Welcome ui={ui} restaurant={restaurant} title={title} subtitle={subtitle} types={types} holdProps={holdProps}
          ready={!!config && !!menu} onStart={start} />
      )}

      {(step === 'menu' || step === 'review') && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
          <TopBar ui={ui} restaurant={restaurant} holdProps={holdProps} orderType={orderType} types={types}
            onType={setOrderType} onStartOver={reset} step={step} onBack={() => setStep('menu')} />
          {step === 'menu' && (
            <MenuStep ui={ui} groups={groups} category={category} onCategory={setCategory} showImages={showImages}
              vegMarks={vegMarks} showDescriptions={settings.showDescriptions !== false} fromPrice={fromPrice} sizesOf={sizesOf}
              qtyOf={qtyOf} onPick={(it) => (sizesOf(it).length ? setSizeFor(it) : add(it))}
              cart={cart} count={count} subtotal={subtotal} change={change} onReview={() => setStep('review')} />
          )}
          {step === 'review' && (
            <ReviewStep ui={ui} cart={cart} change={change} quote={quote} quoteErr={quoteErr} subtotal={subtotal}
              upsell={(settings.upsellCategories || []).length ? allItems.filter((i) => (settings.upsellCategories || []).map(lc).includes(lc(i.category)) && !cart.some((l) => l.id === i.id)).slice(0, 6) : []}
              fromPrice={fromPrice} onUpsell={(it) => (sizesOf(it).length ? setSizeFor(it) : add(it))} showImages={showImages}
              needs={needs} details={details} setDetails={setDetails} detailsOk={detailsOk}
              payment={config?.payment || { counter: true, online: false }} busy={busy} err={err}
              onCounter={payCounter} onOnline={payOnline} onMore={() => setStep('menu')} />
          )}
        </div>
      )}

      {step === 'paying' && payment && (
        <Paying ui={ui} payment={payment} busy={busy} err={err} onCancel={() => cancelPayment(false)} />
      )}

      {step === 'done' && done && <Done ui={ui} done={done} onNew={reset} />}

      {sizeFor && (
        <SizeSheet ui={ui} item={sizeFor} sizes={sizesOf(sizeFor)} onClose={() => setSizeFor(null)}
          onPick={(s) => { add(sizeFor, s); setSizeFor(null); }} />
      )}

      {stillThere > 0 && (
        <Overlay ui={ui} onTap={() => { lastTouch.current = Date.now(); setStillThere(0); }}>
          <div style={{ fontSize: 34, fontWeight: 800 }}>Still there?</div>
          <div style={{ color: P.muted, fontSize: 19, marginTop: 8 }}>Starting over in {stillThere} s</div>
          <div style={{ display: 'flex', gap: 12, marginTop: 24, justifyContent: 'center' }}>
            <Big ui={ui} primary onClick={() => { lastTouch.current = Date.now(); setStillThere(0); }}>Yes, continue</Big>
            <Big ui={ui} onClick={reset}>Start over</Big>
          </div>
        </Overlay>
      )}

      {staff && <StaffPanel ui={ui} pin={settings.exitPin} onClose={() => setStaff(false)} />}
    </div>
  );
}

// ─── pieces ───

function Logo({ restaurant, size, P, holdProps }) {
  const initials = String(restaurant?.name || 'D').split(/\s+/).map((s) => s[0]).join('').slice(0, 2).toUpperCase();
  return (
    <div {...holdProps} style={{ width: size, height: size, borderRadius: size * 0.24, overflow: 'hidden', flexShrink: 0, background: P.accent, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: size * 0.38 }}>
      {restaurant?.logo ? <img src={restaurant.logo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials}
    </div>
  );
}

function Big({ ui, primary, children, onClick, disabled, style }) {
  const { P } = ui;
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      style={{ minHeight: 64, padding: '0 28px', borderRadius: 18, fontSize: 20, fontWeight: 800, cursor: disabled ? 'default' : 'pointer', border: primary ? 'none' : `2px solid ${P.line}`,
        background: primary ? P.accent : P.panel, color: primary ? P.onAccent : P.text, opacity: disabled ? 0.5 : 1, boxShadow: primary ? `0 10px 24px ${P.accent}40` : 'none', ...style }}>
      {children}
    </button>
  );
}

function Welcome({ ui, restaurant, title, subtitle, types, holdProps, ready, onStart }) {
  const { P, portrait } = ui;
  const both = types.length > 1;
  return (
    <div onClick={() => { if (ready && !both) onStart(); }}
      style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 28, padding: 32, textAlign: 'center',
        background: `radial-gradient(circle at 20% 15%, ${P.soft} 0%, transparent 45%), radial-gradient(circle at 85% 90%, ${P.soft} 0%, transparent 45%), ${P.bg}` }}>
      <Logo restaurant={restaurant} size={portrait ? 96 : 110} P={P} holdProps={holdProps} />
      <div>
        <div style={{ fontSize: portrait ? 22 : 26, color: P.muted, fontWeight: 700 }}>{restaurant?.name}</div>
        <div style={{ fontSize: portrait ? 56 : 76, fontWeight: 900, letterSpacing: '-0.02em', lineHeight: 1.05, marginTop: 6 }}>{title}</div>
        <div style={{ fontSize: portrait ? 20 : 24, color: P.muted, marginTop: 14 }}>{subtitle}</div>
      </div>
      {!ready ? <div style={{ color: P.muted, fontSize: 18 }}>Loading the menu…</div> : both ? (
        <div style={{ display: 'flex', gap: 20, flexDirection: portrait ? 'column' : 'row', width: portrait ? 'min(440px, 90vw)' : 'auto' }}>
          {types.map((t) => (
            <button key={t} type="button" onClick={(e) => { e.stopPropagation(); onStart(t); }}
              style={{ width: portrait ? '100%' : 300, padding: '30px 24px', borderRadius: 26, border: `2px solid ${P.line}`, background: P.panel, color: P.text, cursor: 'pointer', boxShadow: '0 18px 40px rgba(0,0,0,0.08)' }}>
              <div style={{ fontSize: 56 }}>{t === 'dine_in' ? '🍽️' : '🛍️'}</div>
              <div style={{ fontSize: 30, fontWeight: 900, marginTop: 8 }}>{TYPE_LABEL[t]}</div>
              <div style={{ fontSize: 16, color: P.muted, marginTop: 4 }}>{t === 'dine_in' ? 'Enjoy it here' : 'Packed to go'}</div>
            </button>
          ))}
        </div>
      ) : (
        <Big ui={ui} primary onClick={(e) => { e.stopPropagation(); onStart(); }} style={{ minHeight: 80, fontSize: 26, padding: '0 56px', borderRadius: 999 }}>Tap to start</Big>
      )}
    </div>
  );
}

function TopBar({ ui, restaurant, holdProps, orderType, types, onType, onStartOver, step, onBack }) {
  const { P, portrait } = ui;
  return (
    <div style={{ height: portrait ? 76 : 84, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 14, padding: '0 20px', background: P.panel, borderBottom: `1px solid ${P.line}` }}>
      <Logo restaurant={restaurant} size={48} P={P} holdProps={holdProps} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontWeight: 800, fontSize: 20, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{step === 'review' ? 'Your order' : restaurant?.name}</div>
        {types.length > 1 ? (
          <div style={{ display: 'inline-flex', gap: 4, marginTop: 4, background: P.bg, borderRadius: 999, padding: 3 }}>
            {types.map((t) => (
              <button key={t} type="button" onClick={() => onType(t)}
                style={{ border: 'none', borderRadius: 999, padding: '5px 14px', fontSize: 14, fontWeight: 700, cursor: 'pointer', background: orderType === t ? P.accent : 'transparent', color: orderType === t ? '#fff' : P.muted }}>
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        ) : <div style={{ color: P.muted, fontSize: 14, fontWeight: 600 }}>{TYPE_LABEL[orderType] || ''}</div>}
      </div>
      {step === 'review' && <Big ui={ui} onClick={onBack} style={{ minHeight: 52, fontSize: 17, padding: '0 18px' }}>← Menu</Big>}
      <Big ui={ui} onClick={onStartOver} style={{ minHeight: 52, fontSize: 17, padding: '0 18px' }}>Start over</Big>
    </div>
  );
}

function Tile({ item, size, P }) {
  const img = !item.hideImage && (item.image || (item.images || [])[0]?.url || (item.images || [])[0]);
  const src = typeof img === 'string' ? img : '';
  const hue = [...String(item.name || '')].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
  return (
    <div style={{ width: '100%', height: size, borderRadius: 16, overflow: 'hidden', background: src ? P.bg : `linear-gradient(135deg, hsl(${hue} 70% 88%), hsl(${(hue + 40) % 360} 70% 80%))`, display: 'grid', placeItems: 'center' }}>
      {src ? <img src={src} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : <span style={{ fontSize: size * 0.34, fontWeight: 900, color: `hsl(${hue} 45% 35%)` }}>{String(item.name || '?').trim().slice(0, 1).toUpperCase()}</span>}
    </div>
  );
}

function VegMark({ veg }) {
  const c = veg ? '#16a34a' : '#dc2626';
  return <span style={{ width: 16, height: 16, border: `2px solid ${c}`, borderRadius: 3, display: 'inline-grid', placeItems: 'center', flexShrink: 0 }}><span style={{ width: 7, height: 7, borderRadius: '50%', background: c }} /></span>;
}

function MenuStep({ ui, groups, category, onCategory, showImages, vegMarks, showDescriptions, fromPrice, sizesOf, qtyOf, onPick, cart, count, subtotal, change, onReview }) {
  const { P, cs, portrait, w } = ui;
  const group = groups.find((g) => g.id === category) || groups[0];
  const sideW = portrait ? 0 : Math.min(380, Math.round(w * 0.28));
  const railW = portrait ? 0 : 200;
  const gridW = w - sideW - railW - 40;
  const cols = Math.max(2, Math.min(5, Math.floor(gridW / (showImages ? 230 : 260))));
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: portrait ? 'column' : 'row' }}>
      {/* categories */}
      <div style={portrait
        ? { display: 'flex', gap: 10, overflowX: 'auto', padding: '14px 16px', flexShrink: 0, scrollbarWidth: 'none' }
        : { width: railW, flexShrink: 0, overflowY: 'auto', padding: '16px 12px', display: 'flex', flexDirection: 'column', gap: 8, borderRight: `1px solid ${P.line}`, background: P.panel }}>
        {groups.map((g) => {
          const on = g.id === group?.id;
          return (
            <button key={g.id} type="button" onClick={() => onCategory(g.id)}
              style={{ textAlign: 'left', padding: portrait ? '12px 20px' : '16px 16px', borderRadius: 16, fontSize: 18, fontWeight: 800, whiteSpace: portrait ? 'nowrap' : 'normal', cursor: 'pointer', flexShrink: 0,
                border: on ? 'none' : `1.5px solid ${P.line}`, background: on ? P.accent : portrait ? P.panel : 'transparent', color: on ? '#fff' : P.text }}>
              {g.name}
            </button>
          );
        })}
      </div>

      {/* items */}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: portrait ? '4px 16px 120px' : '20px' }}>
        <div style={{ fontSize: 28, fontWeight: 900, margin: '4px 4px 14px' }}>{group?.name}</div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 16 }}>
          {(group?.items || []).map((it) => {
            const q = qtyOf(it.id);
            const sizes = sizesOf(it);
            return (
              <button key={it.id} type="button" onClick={() => onPick(it)}
                style={{ position: 'relative', textAlign: 'left', padding: 12, borderRadius: 22, cursor: 'pointer', background: P.card, color: P.text, border: q ? `3px solid ${P.accent}` : `1.5px solid ${P.line}`, boxShadow: '0 8px 22px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {showImages && <Tile item={it} size={130} P={P} />}
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  {vegMarks && <span style={{ marginTop: 4 }}><VegMark veg={it.isVeg !== false} /></span>}
                  <span style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.25 }}>{it.name}</span>
                </div>
                {showDescriptions && it.description && <div style={{ fontSize: 14, color: P.muted, lineHeight: 1.35, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{it.description}</div>}
                <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 19, fontWeight: 900 }}>{sizes.length > 1 ? <span style={{ fontSize: 13, color: P.muted, fontWeight: 700 }}>from </span> : null}{money(cs, fromPrice(it))}</span>
                  <span style={{ width: 44, height: 44, borderRadius: 14, display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 800, background: q ? P.accent : P.soft, color: q ? '#fff' : P.accent }}>{q || '+'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* cart */}
      {portrait ? (
        count > 0 && (
          <div style={{ position: 'absolute', left: 16, right: 16, bottom: 16 }}>
            <Big ui={ui} primary onClick={onReview} style={{ width: '100%', minHeight: 76, fontSize: 22, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>View order · {count} item{count > 1 ? 's' : ''}</span><span>{money(cs, subtotal)} →</span>
            </Big>
          </div>
        )
      ) : (
        <div style={{ width: sideW, flexShrink: 0, borderLeft: `1px solid ${P.line}`, background: P.panel, display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '18px 18px 8px', fontSize: 22, fontWeight: 900 }}>Your order</div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 18px' }}>
            {!cart.length && <div style={{ color: P.muted, fontSize: 17, padding: '30px 0', textAlign: 'center' }}>Tap a dish to add it</div>}
            {cart.map((l) => <CartLine key={l.key} ui={ui} line={l} change={change} />)}
          </div>
          <div style={{ padding: 18, borderTop: `1px solid ${P.line}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 18, fontWeight: 800, marginBottom: 12 }}><span>Items</span><span>{money(cs, subtotal)}</span></div>
            <Big ui={ui} primary disabled={!count} onClick={onReview} style={{ width: '100%', minHeight: 72 }}>Review &amp; pay →</Big>
          </div>
        </div>
      )}
    </div>
  );
}

function Stepper({ ui, qty, onMinus, onPlus }) {
  const { P } = ui;
  const b = { width: 46, height: 46, borderRadius: 14, border: `2px solid ${P.line}`, background: P.panel, color: P.text, fontSize: 24, fontWeight: 800, cursor: 'pointer' };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <button type="button" onClick={onMinus} style={b} aria-label="One less">−</button>
      <span style={{ minWidth: 26, textAlign: 'center', fontSize: 20, fontWeight: 900 }}>{qty}</span>
      <button type="button" onClick={onPlus} style={{ ...b, background: P.accent, color: '#fff', border: 'none' }} aria-label="One more">+</button>
    </div>
  );
}

function CartLine({ ui, line, change }) {
  const { P, cs } = ui;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: `1px solid ${P.line}` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 17, fontWeight: 800, lineHeight: 1.25 }}>{line.name}</div>
        <div style={{ fontSize: 14, color: P.muted }}>{line.size ? `${line.size} · ` : ''}{money(cs, line.price)}</div>
      </div>
      <Stepper ui={ui} qty={line.qty} onMinus={() => change(line.key, -1)} onPlus={() => change(line.key, 1)} />
    </div>
  );
}

function Field({ ui, label, value, onChange, inputMode, placeholder, required }) {
  const { P } = ui;
  return (
    <label style={{ display: 'block' }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: P.muted, marginBottom: 6 }}>{label}{required ? ' *' : ' (optional)'}</div>
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode={inputMode} placeholder={placeholder} autoComplete="off"
        style={{ width: '100%', boxSizing: 'border-box', height: 60, borderRadius: 16, border: `2px solid ${P.line}`, padding: '0 18px', fontSize: 21, fontWeight: 600, background: P.panel, color: P.text, outline: 'none' }} />
    </label>
  );
}

function ReviewStep({ ui, cart, change, quote, quoteErr, subtotal, upsell, fromPrice, onUpsell, showImages, needs, details, setDetails, detailsOk, payment, busy, err, onCounter, onOnline, onMore }) {
  const { P, cs, portrait } = ui;
  const row = (label, value, strong) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: strong ? 26 : 17, fontWeight: strong ? 900 : 600, color: strong ? P.text : P.muted, padding: '4px 0' }}>
      <span>{label}</span><span>{value}</span>
    </div>
  );
  const canPay = cart.length > 0 && detailsOk && !!quote && !busy;
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: portrait ? 16 : 28 }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', display: 'grid', gridTemplateColumns: portrait ? '1fr' : '1.2fr 1fr', gap: 24, alignItems: 'start' }}>
        <div style={{ background: P.panel, borderRadius: 24, padding: 22, border: `1px solid ${P.line}` }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ fontSize: 24, fontWeight: 900 }}>Items</div>
            <Big ui={ui} onClick={onMore} style={{ minHeight: 48, fontSize: 16, padding: '0 16px' }}>+ Add more</Big>
          </div>
          {!cart.length && <div style={{ color: P.muted, fontSize: 18, padding: '24px 0' }}>Your order is empty.</div>}
          {cart.map((l) => <CartLine key={l.key} ui={ui} line={l} change={change} />)}
          {upsell.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ fontSize: 19, fontWeight: 900, marginBottom: 10 }}>Add something?</div>
              <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 6 }}>
                {upsell.map((it) => (
                  <button key={it.id} type="button" onClick={() => onUpsell(it)}
                    style={{ flex: '0 0 160px', textAlign: 'left', padding: 10, borderRadius: 18, border: `1.5px solid ${P.line}`, background: P.card, color: P.text, cursor: 'pointer' }}>
                    {showImages && <Tile item={it} size={84} P={P} />}
                    <div style={{ fontSize: 15, fontWeight: 800, marginTop: 8, lineHeight: 1.2 }}>{it.name}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                      <span style={{ fontWeight: 800 }}>{money(cs, fromPrice(it))}</span>
                      <span style={{ width: 32, height: 32, borderRadius: 10, display: 'grid', placeItems: 'center', background: P.accent, color: '#fff', fontWeight: 900 }}>+</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(needs.name || needs.phone || needs.table) && (
            <div style={{ background: P.panel, borderRadius: 24, padding: 22, border: `1px solid ${P.line}`, display: 'grid', gap: 14 }}>
              {needs.name && <Field ui={ui} label="Your name" value={details.name} onChange={(v) => setDetails((d) => ({ ...d, name: v.slice(0, 60) }))} placeholder="So we can call you" required={needs.name === 'required'} />}
              {needs.phone && <Field ui={ui} label="Phone number" value={details.phone} inputMode="tel" onChange={(v) => setDetails((d) => ({ ...d, phone: v.replace(/[^\d+ ]/g, '').slice(0, 16) }))} placeholder="For your bill on WhatsApp" required={needs.phone === 'required'} />}
              {needs.table && <Field ui={ui} label="Table number" value={details.table} inputMode="numeric" onChange={(v) => setDetails((d) => ({ ...d, table: v.slice(0, 12) }))} placeholder="Where should we bring it?" />}
            </div>
          )}
          <div style={{ background: P.panel, borderRadius: 24, padding: 22, border: `1px solid ${P.line}` }}>
            {quote ? (
              <>
                {row('Items', money(cs, quote.subtotal))}
                {quote.discount > 0 && row('Discount', `− ${money(cs, quote.discount)}`)}
                {quote.serviceCharge > 0 && row('Service charge', money(cs, quote.serviceCharge))}
                {quote.charges > 0 && row('Charges', money(cs, quote.charges))}
                {quote.exclusiveTax > 0 && row('Tax', money(cs, quote.exclusiveTax))}
                <div style={{ borderTop: `1px dashed ${P.line}`, margin: '10px 0 6px' }} />
                {row('Total', money(cs, quote.total), true)}
                {quote.inclusiveTax > 0 && <div style={{ fontSize: 13, color: P.muted, textAlign: 'right' }}>incl. tax {money(cs, quote.inclusiveTax)}</div>}
              </>
            ) : (
              <div style={{ color: quoteErr ? '#dc2626' : P.muted, fontSize: 17, padding: '8px 0' }}>{quoteErr || (cart.length ? 'Working out your total…' : `Items ${money(cs, subtotal)}`)}</div>
            )}
          </div>
          {err && <div style={{ background: '#fef2f2', color: '#b91c1c', borderRadius: 16, padding: '12px 16px', fontSize: 16, fontWeight: 600 }}>{err}</div>}
          {!detailsOk && cart.length > 0 && <div style={{ color: P.muted, fontSize: 15 }}>Please fill in the details marked *</div>}
          {payment.online && (
            <Big ui={ui} primary disabled={!canPay} onClick={onOnline} style={{ minHeight: 84, fontSize: 23 }}>
              Pay now · UPI or card{quote ? ` · ${money(cs, quote.total)}` : ''}
            </Big>
          )}
          {payment.counter && (
            <Big ui={ui} primary={!payment.online} disabled={!canPay} onClick={onCounter} style={{ minHeight: payment.online ? 68 : 84, fontSize: payment.online ? 19 : 23 }}>
              {busy ? 'Placing your order…' : `Pay at the counter${quote && !payment.online ? ` · ${money(cs, quote.total)}` : ''}`}
            </Big>
          )}
        </div>
      </div>
    </div>
  );
}

function Paying({ ui, payment, busy, err, onCancel }) {
  const { P, cs, portrait } = ui;
  const [left, setLeft] = useState(null);
  useEffect(() => {
    if (!payment.expiresAt) return undefined;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(payment.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [payment.expiresAt]);
  const qrSize = Math.min(portrait ? 420 : 380, Math.round(Math.min(ui.w, ui.h) * 0.5));
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: portrait ? 'column' : 'row', alignItems: 'center', justifyContent: 'center', gap: portrait ? 28 : 64, padding: 32, textAlign: portrait ? 'center' : 'left' }}>
      <div style={{ background: '#fff', padding: 18, borderRadius: 28, boxShadow: '0 24px 60px rgba(0,0,0,0.15)' }}>
        {payment.qr ? <img src={payment.qr} alt="Scan to pay" style={{ width: qrSize, height: qrSize, display: 'block' }} />
          : <div style={{ width: qrSize, height: qrSize, display: 'grid', placeItems: 'center', color: '#6b7280' }}>Loading…</div>}
      </div>
      <div style={{ maxWidth: 480 }}>
        <div style={{ fontSize: 20, color: P.muted, fontWeight: 700 }}>Total to pay</div>
        <div style={{ fontSize: 64, fontWeight: 900, letterSpacing: '-0.02em' }}>{money(cs, payment.total)}</div>
        <div style={{ fontSize: 28, fontWeight: 900, marginTop: 18 }}>Scan with your phone to pay</div>
        <div style={{ fontSize: 18, color: P.muted, lineHeight: 1.5, marginTop: 8 }}>
          Open your camera or any UPI app (GPay, PhonePe, Paytm) and scan the code. You can pay by UPI or card on your phone.
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, marginTop: 18, padding: '10px 16px', borderRadius: 999, background: P.soft, color: P.accent, fontWeight: 800, fontSize: 17 }}>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: P.accent, animation: 'kioskPulse 1.2s ease-in-out infinite' }} />
          Waiting for your payment{left != null ? ` · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : ''}
        </div>
        {err && <div style={{ color: '#b91c1c', marginTop: 14, fontWeight: 600 }}>{err}</div>}
        <div style={{ marginTop: 26 }}>
          <Big ui={ui} onClick={onCancel} disabled={busy}>{busy ? 'One moment…' : 'Cancel payment'}</Big>
        </div>
      </div>
      <style>{'@keyframes kioskPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}'}</style>
    </div>
  );
}

function Done({ ui, done, onNew }) {
  const { P, cs } = ui;
  const refunded = done.how === 'refunded';
  const line = done.how === 'paid' ? 'Paid — we are preparing your order.'
    : done.how === 'held' ? `Please pay ${done.total != null ? money(cs, done.total) : ''} at the counter. We start cooking once it is paid.`
      : refunded ? (done.error || 'Your payment went through but the order could not be placed. The money is being refunded — please ask the staff.')
        : `Please pay ${done.total != null ? money(cs, done.total) : ''} at the counter.`;
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 32, textAlign: 'center',
      background: `radial-gradient(circle at 50% 30%, ${refunded ? '#fee2e2' : P.soft} 0%, transparent 55%), ${P.bg}` }}>
      <div style={{ width: 110, height: 110, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: 60, color: '#fff', background: refunded ? '#dc2626' : '#16a34a', boxShadow: '0 16px 40px rgba(22,163,74,0.35)' }}>{refunded ? '!' : '✓'}</div>
      {!refunded && (
        <>
          <div style={{ fontSize: 26, color: P.muted, fontWeight: 700 }}>Thank you! Your order number</div>
          <div style={{ fontSize: 150, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em', color: P.accent }}>{done.number ?? '—'}</div>
        </>
      )}
      <div style={{ fontSize: 24, fontWeight: 700, maxWidth: 720, lineHeight: 1.4 }}>{line}</div>
      {!refunded && <div style={{ fontSize: 18, color: P.muted }}>Watch for your number on the screen.</div>}
      <Big ui={ui} primary onClick={onNew} style={{ marginTop: 12, minHeight: 72, padding: '0 44px', borderRadius: 999 }}>Start a new order</Big>
    </div>
  );
}

function SizeSheet({ ui, item, sizes, onClose, onPick }) {
  const { P, cs } = ui;
  return (
    <Overlay ui={ui} onTap={onClose}>
      <div style={{ fontSize: 28, fontWeight: 900 }}>{item.name}</div>
      <div style={{ color: P.muted, fontSize: 18, marginTop: 4 }}>Choose a size</div>
      <div style={{ display: 'grid', gap: 12, marginTop: 20, minWidth: 'min(460px, 80vw)' }}>
        {sizes.map((s) => (
          <button key={s.name} type="button" onClick={(e) => { e.stopPropagation(); onPick(s); }}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 70, padding: '0 22px', borderRadius: 18, border: `2px solid ${P.line}`, background: P.panel, color: P.text, fontSize: 21, fontWeight: 800, cursor: 'pointer' }}>
            <span>{s.name}</span><span style={{ color: P.accent }}>{money(cs, s.price)}</span>
          </button>
        ))}
      </div>
      <Big ui={ui} onClick={(e) => { e.stopPropagation(); onClose(); }} style={{ marginTop: 18 }}>Cancel</Big>
    </Overlay>
  );
}

function Overlay({ ui, children, onTap }) {
  const { P } = ui;
  return (
    <div onClick={onTap} style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'grid', placeItems: 'center', zIndex: 20, padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: P.bg, color: P.text, borderRadius: 28, padding: 32, textAlign: 'center', boxShadow: '0 30px 80px rgba(0,0,0,0.35)', maxWidth: '92vw' }}>
        {children}
      </div>
    </div>
  );
}

// Staff only: hold the logo 3 s. With a PIN set, the PIN first; without one, only reload / full screen.
function StaffPanel({ ui, pin, onClose }) {
  const { P } = ui;
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(!pin);
  const press = (d) => {
    const next = (typed + d).slice(0, 6);
    setTyped(next);
    if (pin && next.length >= pin.length) {
      if (next === pin) setOpen(true);
      else setTimeout(() => setTyped(''), 300);
    }
  };
  return (
    <Overlay ui={ui} onTap={onClose}>
      <div style={{ fontSize: 24, fontWeight: 900 }}>Staff</div>
      {!open ? (
        <>
          <div style={{ color: P.muted, marginTop: 6 }}>Enter the kiosk PIN</div>
          <div style={{ fontSize: 34, letterSpacing: '0.4em', margin: '14px 0', minHeight: 44 }}>{'•'.repeat(typed.length)}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 76px)', gap: 10, justifyContent: 'center' }}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) => (k === '' ? <span key="x" /> : (
              <button key={k} type="button" onClick={() => (k === '⌫' ? setTyped((t) => t.slice(0, -1)) : press(k))}
                style={{ height: 66, borderRadius: 16, border: `2px solid ${P.line}`, background: P.panel, color: P.text, fontSize: 26, fontWeight: 800, cursor: 'pointer' }}>{k}</button>
            )))}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: 10, marginTop: 16, minWidth: 300 }}>
          <Big ui={ui} onClick={() => window.location.reload()}>Reload</Big>
          <Big ui={ui} onClick={() => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); onClose(); }}>Exit full screen</Big>
          {pin && <Big ui={ui} onClick={() => { writePending(null); clearScreenToken(); window.location.replace('/tv'); }} style={{ color: '#b91c1c' }}>Unpair this kiosk</Big>}
          <div style={{ color: P.muted, fontSize: 13, marginTop: 4 }}>Settings: More → TV Screens on the dashboard</div>
        </div>
      )}
      <Big ui={ui} onClick={onClose} style={{ marginTop: 16, minHeight: 52 }}>Close</Big>
    </Overlay>
  );
}
