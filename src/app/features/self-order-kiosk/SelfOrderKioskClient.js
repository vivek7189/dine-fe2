'use client';

import { useState } from 'react';
import Link from 'next/link';
import CommonHeader from '../../../components/CommonHeader';
import Footer from '../../../components/Footer';
import { FaTabletAlt, FaQrcode, FaBolt, FaUtensils, FaArrowRight, FaCheck, FaChevronDown, FaMobileAlt, FaCashRegister, FaClock } from 'react-icons/fa';

const C = { ink: '#111827', muted: '#4b5563', soft: '#6b7280', line: '#e5e7eb', bg: '#f8fafc', brand: '#16a34a', brandDk: '#15803d', tint: '#ecfdf5', red: '#ef4444' };

const STEPS = [
  { img: 'kiosk-welcome', title: 'Guest taps to start', text: 'A clean welcome screen with your name and logo. Guests choose Eat here or Take away.' },
  { img: 'kiosk-menu', title: 'Orders from your menu', text: 'Big photos and buttons, your categories, sizes and prices. The order builds up on the side.' },
  { img: 'kiosk-review', title: 'Checks the order', text: 'The exact total with tax, an "Add something?" suggestion, and their name or table number if you ask for it.' },
  { img: 'kiosk-pay-qr', title: 'Pays their way', text: 'Pay at the counter, or scan the QR and pay on their own phone by UPI or card.' },
  { img: 'kiosk-done', title: 'Gets an order number', text: 'A big order number on the screen. The kitchen already has the ticket.' },
];

const BENEFITS = [
  { icon: FaClock, title: 'Shorter queues', text: 'Guests order while others are still deciding. The counter only hands over food and takes payment.' },
  { icon: FaUtensils, title: 'Bigger orders', text: 'Photos and an "Add something?" step before paying bring more drinks and sides into each order.' },
  { icon: FaBolt, title: 'Straight to the kitchen', text: 'Kiosk orders reach your POS, kitchen display and KOT printer instantly, with the right prices and taxes.' },
  { icon: FaTabletAlt, title: 'Any tablet', text: 'An Android tablet, an iPad or a Windows touch screen you already have. No special kiosk machine.' },
];

const SETTINGS = [
  'Welcome title and line, light or dark look, your brand colour',
  'Eat here, take away, or let the guest choose',
  'Pay at the counter, online, or both',
  'Cook right away, or only after the guest pays at the counter',
  'Ask for name, phone and table number — off, optional or required',
  'Which categories show, and which to suggest before paying',
  'Show or hide photos and descriptions',
  'How long before it goes back to the start screen',
  'A staff PIN to reload, leave full screen or unpair',
];

const SETUP = [
  ['Open dineopen.com/tv on the tablet', 'It shows a short code and a QR.'],
  ['Scan the QR with your phone', 'Use the phone where you are logged in to DineOpen.'],
  ['Choose "Self-order kiosk"', 'Pick payment, order types and the rest. Tap Pair.'],
  ['Done — it is your kiosk', 'Change anything later from More → TV Screens.'],
];

export default function SelfOrderKioskClient({ faqs }) {
  const [open, setOpen] = useState(0);
  return (
    <>
      <CommonHeader />
      <main style={{ paddingTop: 80, background: '#fff', color: C.ink, fontFamily: 'inherit' }}>
        {/* Hero */}
        <section style={{ background: `radial-gradient(circle at 12% 10%, #dcfce7 0%, transparent 40%), radial-gradient(circle at 90% 80%, #ecfdf5 0%, transparent 45%), ${C.bg}`, padding: '64px 20px 72px' }}>
          <div className="sok-hero" style={{ maxWidth: 1160, margin: '0 auto', display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: 48, alignItems: 'center' }}>
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.brandDk, background: C.tint, padding: '6px 12px', borderRadius: 999 }}>
                <FaTabletAlt /> Self-order kiosk
              </div>
              <h1 style={{ fontSize: 'clamp(34px, 4.6vw, 54px)', fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.02em', margin: '16px 0 0' }}>
                Let guests order and pay on a tablet
              </h1>
              <p style={{ fontSize: 19, color: C.muted, lineHeight: 1.55, marginTop: 18, maxWidth: 540 }}>
                Turn any tablet or touch screen into a self-order kiosk. Guests choose from your menu, pay at the counter or on their own phone, and the order goes straight to your POS and kitchen.
              </p>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 28 }}>
                <Link href="/login?ref=kiosk" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '15px 26px', borderRadius: 12, background: C.brand, color: '#fff', fontWeight: 800, textDecoration: 'none', boxShadow: '0 12px 26px rgba(22,163,74,0.3)' }}>
                  Start free <FaArrowRight size={13} />
                </Link>
                <a href="#how" style={{ padding: '15px 24px', borderRadius: 12, background: '#fff', color: C.ink, fontWeight: 800, textDecoration: 'none', border: `1px solid ${C.line}` }}>See how it works</a>
              </div>
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 22, color: C.soft, fontSize: 14, fontWeight: 600 }}>
                {['No special hardware', 'Set up in 2 minutes', 'Included in DineOpen'].map((t) => (
                  <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><FaCheck color={C.brand} size={12} />{t}</span>
                ))}
              </div>
            </div>
            <div style={{ position: 'relative' }}>
              <Device src="/images/kiosk/kiosk-menu.webp" alt="DineOpen self-order kiosk: menu with categories, dishes and the order on the side" />
              <div className="sok-phone" style={{ position: 'absolute', right: -10, bottom: -34, width: '26%', borderRadius: 22, background: '#0f172a', padding: 6, boxShadow: '0 24px 50px rgba(15,23,42,0.35)' }}>
                <img src="/images/kiosk/kiosk-portrait.webp" alt="The kiosk on a tablet in portrait" loading="lazy" style={{ width: '100%', display: 'block', borderRadius: 16 }} />
              </div>
            </div>
          </div>
        </section>

        {/* Benefits */}
        <section style={{ padding: '72px 20px' }}>
          <div style={{ maxWidth: 1160, margin: '0 auto' }}>
            <h2 style={{ fontSize: 'clamp(26px, 3vw, 36px)', fontWeight: 900, textAlign: 'center', letterSpacing: '-0.02em', margin: 0 }}>Why restaurants add a kiosk</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 18, marginTop: 34 }}>
              {BENEFITS.map((b) => (
                <div key={b.title} style={{ border: `1px solid ${C.line}`, borderRadius: 18, padding: 24, background: '#fff' }}>
                  <span style={{ width: 46, height: 46, borderRadius: 12, background: C.tint, color: C.brandDk, display: 'grid', placeItems: 'center' }}><b.icon size={20} /></span>
                  <h3 style={{ fontSize: 19, fontWeight: 800, margin: '14px 0 6px' }}>{b.title}</h3>
                  <p style={{ fontSize: 15, color: C.muted, lineHeight: 1.55, margin: 0 }}>{b.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" style={{ padding: '72px 20px', background: C.bg, scrollMarginTop: 80 }}>
          <div style={{ maxWidth: 1160, margin: '0 auto' }}>
            <h2 style={{ fontSize: 'clamp(26px, 3vw, 36px)', fontWeight: 900, textAlign: 'center', letterSpacing: '-0.02em', margin: 0 }}>What the guest sees</h2>
            <p style={{ textAlign: 'center', color: C.muted, fontSize: 17, marginTop: 10 }}>Real screens from the DineOpen kiosk.</p>
            <div style={{ display: 'grid', gap: 48, marginTop: 44 }}>
              {STEPS.map((s, i) => (
                <div key={s.img} className="sok-step" style={{ display: 'grid', gridTemplateColumns: i % 2 ? '1.2fr 1fr' : '1fr 1.2fr', gap: 40, alignItems: 'center' }}>
                  <div style={{ order: i % 2 ? 2 : 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 800, color: C.brandDk }}>Step {i + 1}</div>
                    <h3 style={{ fontSize: 28, fontWeight: 900, margin: '6px 0 10px', letterSpacing: '-0.01em' }}>{s.title}</h3>
                    <p style={{ fontSize: 17, color: C.muted, lineHeight: 1.6, margin: 0 }}>{s.text}</p>
                  </div>
                  <Device src={`/images/kiosk/${s.img}.webp`} alt={s.title} small />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Payments */}
        <section style={{ padding: '72px 20px' }}>
          <div style={{ maxWidth: 1160, margin: '0 auto' }}>
            <h2 style={{ fontSize: 'clamp(26px, 3vw, 36px)', fontWeight: 900, textAlign: 'center', letterSpacing: '-0.02em', margin: 0 }}>Payment the way you run your counter</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18, marginTop: 34 }}>
              <Pay icon={FaCashRegister} title="Pay at the counter" text="The guest gets an order number and pays your cashier. Works everywhere, with any payment you already take." note="Optional: cook only after they pay — the order waits on your POS until the cashier accepts it." />
              <Pay icon={FaQrcode} title="Scan to pay on their phone" text="The kiosk shows a QR for the exact total. The guest pays by UPI or card on their own phone, and the order is placed as soon as the payment is confirmed." note="Uses your own Razorpay account (India). If a paid order can't be placed, the money is refunded automatically." />
              <Pay icon={FaMobileAlt} title="Or offer both" text="Let each guest choose. Busy lunch hour? Switch the kiosk to online-only from your phone in a few taps." note="Change it any time in More → TV Screens. The kiosk updates within a minute." />
            </div>
          </div>
        </section>

        {/* Set up + settings */}
        <section style={{ padding: '72px 20px', background: C.bg }}>
          <div className="sok-two" style={{ maxWidth: 1160, margin: '0 auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 40 }}>
            <div>
              <h2 style={{ fontSize: 30, fontWeight: 900, margin: 0, letterSpacing: '-0.02em' }}>Set up in two minutes</h2>
              <div style={{ display: 'grid', gap: 14, marginTop: 24 }}>
                {SETUP.map(([t, d], i) => (
                  <div key={t} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', background: '#fff', border: `1px solid ${C.line}`, borderRadius: 16, padding: 16 }}>
                    <span style={{ width: 32, height: 32, borderRadius: '50%', background: C.brand, color: '#fff', fontWeight: 900, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{i + 1}</span>
                    <div><div style={{ fontWeight: 800, fontSize: 17 }}>{t}</div><div style={{ color: C.muted, fontSize: 15, marginTop: 2 }}>{d}</div></div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <h2 style={{ fontSize: 30, fontWeight: 900, margin: 0, letterSpacing: '-0.02em' }}>Set it up your way</h2>
              <ul style={{ listStyle: 'none', padding: 0, margin: '24px 0 0', display: 'grid', gap: 10 }}>
                {SETTINGS.map((t) => (
                  <li key={t} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 16, color: C.ink, lineHeight: 1.5 }}>
                    <span style={{ width: 22, height: 22, borderRadius: '50%', background: C.tint, color: C.brandDk, display: 'grid', placeItems: 'center', flexShrink: 0, marginTop: 1 }}><FaCheck size={10} /></span>{t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section style={{ padding: '72px 20px' }}>
          <div style={{ maxWidth: 820, margin: '0 auto' }}>
            <h2 style={{ fontSize: 'clamp(26px, 3vw, 36px)', fontWeight: 900, textAlign: 'center', letterSpacing: '-0.02em', margin: 0 }}>Questions owners ask</h2>
            <div style={{ marginTop: 28, display: 'grid', gap: 10 }}>
              {faqs.map((f, i) => (
                <div key={f.q} style={{ border: `1px solid ${C.line}`, borderRadius: 14, background: '#fff' }}>
                  <button type="button" onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}
                    style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '16px 18px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', fontSize: 17, fontWeight: 800, color: C.ink, fontFamily: 'inherit' }}>
                    {f.q}<FaChevronDown style={{ flexShrink: 0, transform: open === i ? 'rotate(180deg)' : 'none', transition: 'transform .2s', color: C.soft }} />
                  </button>
                  {open === i && <p style={{ margin: 0, padding: '0 18px 18px', color: C.muted, fontSize: 16, lineHeight: 1.6 }}>{f.a}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Works with */}
        <section style={{ padding: '48px 20px', background: C.bg }}>
          <div style={{ maxWidth: 900, margin: '0 auto', textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: 18 }}>Works with the rest of DineOpen</div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 16 }}>
              {[['Kitchen display', '/features/kitchen-display-system'], ['QR ordering at the table', '/features/online-ordering'], ['Restaurant POS', '/products/pos']].map(([t, h]) => (
                <Link key={t} href={h} style={{ padding: '10px 16px', borderRadius: 999, background: '#fff', border: `1px solid ${C.line}`, color: C.ink, textDecoration: 'none', fontWeight: 600, fontSize: 15 }}>{t}</Link>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section style={{ padding: '80px 20px', textAlign: 'center', background: 'linear-gradient(135deg, #064e3b 0%, #111827 100%)', color: '#fff' }}>
          <h2 style={{ fontSize: 'clamp(28px, 3.4vw, 40px)', fontWeight: 900, margin: 0, letterSpacing: '-0.02em' }}>Put a kiosk at your counter today</h2>
          <p style={{ fontSize: 18, opacity: 0.85, marginTop: 12 }}>Use a tablet you already have. Your first order can come in today.</p>
          <Link href="/login?ref=kiosk" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 26, padding: '16px 30px', borderRadius: 12, background: '#22c55e', color: '#06281a', fontWeight: 900, textDecoration: 'none' }}>
            Start free <FaArrowRight size={13} />
          </Link>
        </section>
      </main>
      <Footer />
      <style>{`
        @media (max-width: 900px) {
          .sok-hero, .sok-two { grid-template-columns: 1fr !important; }
          .sok-step { grid-template-columns: 1fr !important; gap: 18px !important; }
          .sok-step > div:first-child { order: 0 !important; }
          .sok-phone { display: none; }
        }
      `}</style>
    </>
  );
}

function Device({ src, alt, small }) {
  return (
    <div style={{ borderRadius: small ? 18 : 24, background: '#0f172a', padding: small ? 8 : 12, boxShadow: '0 30px 70px -20px rgba(15,23,42,0.45)' }}>
      <img src={src} alt={alt} loading={small ? 'lazy' : 'eager'} width={1280} height={800} style={{ width: '100%', height: 'auto', display: 'block', borderRadius: small ? 11 : 14 }} />
    </div>
  );
}

function Pay({ icon: Icon, title, text, note }) {
  return (
    <div style={{ border: `1px solid ${C.line}`, borderRadius: 20, padding: 24, background: '#fff', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span style={{ width: 48, height: 48, borderRadius: 14, background: C.tint, color: C.brandDk, display: 'grid', placeItems: 'center' }}><Icon size={21} /></span>
      <h3 style={{ fontSize: 20, fontWeight: 800, margin: '4px 0 0' }}>{title}</h3>
      <p style={{ fontSize: 15.5, color: C.muted, lineHeight: 1.55, margin: 0 }}>{text}</p>
      <p style={{ fontSize: 13.5, color: C.soft, lineHeight: 1.5, margin: 'auto 0 0', paddingTop: 8, borderTop: `1px dashed ${C.line}` }}>{note}</p>
    </div>
  );
}
