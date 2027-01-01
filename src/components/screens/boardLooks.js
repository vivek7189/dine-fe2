'use client';

// Looks for the TV menu board (settings.look). 'classic' is the board as it always was (dark / light
// from settings.theme); the others bring their own fonts, background art, heading and price style and
// "Scan to order" panel. All art is CSS / inline SVG — nothing to download but the Google fonts.

const G = 'https://fonts.googleapis.com/css2?display=swap&family=';

export const LOOK_OPTIONS = [
  { id: 'classic', label: 'Classic', hint: 'Clean dark or light' },
  { id: 'cafe', label: 'Parisian Café', hint: 'Cream paper, elegant serif' },
  { id: 'chalk', label: 'Chalkboard', hint: 'Wood frame, hand-lettered' },
  { id: 'neon', label: 'Neon Night', hint: 'Glowing signs on black' },
  { id: 'poster', label: 'Bold Poster', hint: 'Big colourful headings' },
  { id: 'luxe', label: 'Luxe Gold', hint: 'Black and gold, fine dining' },
  { id: 'garden', label: 'Fresh Garden', hint: 'Light, green, healthy' },
];

const CLASSIC = {
  dark: { bg: '#0c0f14', panel: '#151b24', line: 'rgba(255,255,255,0.08)', text: '#f8fafc', muted: '#94a3b8', accent: '#fbbf24', head: '#fbbf24', pill: 'rgba(251,191,36,0.16)' },
  light: { bg: '#faf7f2', panel: '#ffffff', line: 'rgba(28,25,23,0.10)', text: '#1c1917', muted: '#6b6259', accent: '#c2410c', head: '#9a3412', pill: 'rgba(194,65,12,0.10)' },
};

const LOOKS = {
  cafe: {
    fonts: `${G}Playfair+Display:ital,wght@0,600;0,700;0,800;1,700;1,800`,
    bg: 'radial-gradient(ellipse at 50% 0%, #fffaf1 0%, rgba(255,250,241,0) 65%), radial-gradient(ellipse at 100% 100%, #e7d6b9 0%, rgba(231,214,185,0) 55%), repeating-linear-gradient(0deg, rgba(120,80,40,0.018) 0 2px, transparent 2px 4px), #f3e9d8',
    panel: 'rgba(255,251,244,0.7)', line: 'rgba(110,70,35,0.22)', text: '#2a1d12', muted: '#7d6650', accent: '#8b4a1c', head: '#7a3f17', pill: 'rgba(139,74,28,0.12)',
    titleFont: '"Playfair Display", Georgia, serif', titleStyle: { fontStyle: 'italic' },
    headFont: '"Playfair Display", Georgia, serif', headItalic: true, bodyFont: '"Playfair Display", Georgia, serif', itemWeight: 700,
    headStyle: 'ornament', leaders: 'dotted', headerCenter: true, frame: 'cafe', inset: 1.1, frameTop: 0.03,
    qr: { bg: 'rgba(255,250,242,0.85)', border: '2px solid rgba(122,63,23,0.35)', title: '#7a3f17' },
  },
  chalk: {
    fonts: `${G}Caveat:wght@600;700&family=Kalam:wght@400;700`,
    bg: 'radial-gradient(ellipse at 22% 30%, rgba(255,255,255,0.07) 0%, transparent 40%), radial-gradient(ellipse at 78% 70%, rgba(255,255,255,0.05) 0%, transparent 45%), radial-gradient(ellipse at 50% 50%, #2c3a33 0%, #1d2823 65%, #141c18 100%)',
    panel: 'rgba(255,255,255,0.05)', line: 'rgba(255,255,255,0.16)', text: '#f4f6f0', muted: '#c2ccbf', accent: '#ffe08a', head: '#ffe08a', pill: 'rgba(255,224,138,0.14)',
    titleFont: 'Caveat, "Comic Sans MS", cursive', titleScale: 1.35, headFont: 'Caveat, "Comic Sans MS", cursive', headScale: 1.45,
    bodyFont: 'Kalam, "Comic Sans MS", cursive', priceFont: 'Caveat, "Comic Sans MS", cursive', priceScale: 1.25, itemWeight: 400,
    headStyle: 'chalk', leaders: 'dashed', headerCenter: true, frame: 'chalk', inset: 1.5, frameTop: 0.035,
    qr: { bg: 'rgba(255,255,255,0.04)', border: '2px dashed rgba(255,255,255,0.35)', title: '#ffe08a' },
  },
  neon: {
    fonts: `${G}Bebas+Neue&family=Josefin+Sans:wght@500;600;700`,
    bg: 'radial-gradient(ellipse at 12% 8%, rgba(255,46,170,0.22) 0%, transparent 38%), radial-gradient(ellipse at 90% 95%, rgba(0,229,255,0.18) 0%, transparent 40%), linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px) 0 0 / 100% 48px, linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px) 0 0 / 48px 100%, #07040f',
    panel: 'rgba(255,255,255,0.03)', line: 'rgba(255,255,255,0.10)', text: '#f5f3ff', muted: '#a9a3c7', accent: '#ff4fd8', head: '#52f3ff', pill: 'rgba(255,79,216,0.14)',
    titleFont: '"Bebas Neue", Impact, sans-serif', titleScale: 1.3, titleStyle: { letterSpacing: '0.06em', color: '#fff', textShadow: '0 0 6px #ff4fd8, 0 0 18px #ff4fd8, 0 0 38px rgba(255,79,216,0.7)' },
    headFont: '"Bebas Neue", Impact, sans-serif', headScale: 1.35, bodyFont: '"Josefin Sans", "Segoe UI", sans-serif', itemWeight: 600,
    headStyle: 'neon', priceStyle: 'neon', headerCenter: false, frame: 'neon', inset: 1.2, frameTop: 0.025,
    qr: { bg: 'rgba(7,4,15,0.6)', border: '2px solid #ff4fd8', glow: '0 0 14px rgba(255,79,216,0.8), inset 0 0 14px rgba(255,79,216,0.35)', title: '#52f3ff', titleGlow: true },
  },
  poster: {
    fonts: `${G}Bebas+Neue&family=Poppins:wght@500;600;700;800`,
    bg: 'radial-gradient(circle at 0% 0%, rgba(255,107,53,0.20) 0%, transparent 28%), radial-gradient(circle at 100% 100%, rgba(17,138,178,0.18) 0%, transparent 30%), radial-gradient(circle at 100% 0%, rgba(244,162,97,0.15) 0%, transparent 22%), #fff8ef',
    panel: '#ffffff', line: 'rgba(20,20,20,0.08)', text: '#171717', muted: '#6b6b6b', accent: '#171717', head: '#ffffff', pill: 'rgba(0,0,0,0.06)',
    titleFont: '"Bebas Neue", Impact, sans-serif', titleScale: 1.45, titleStyle: { letterSpacing: '0.03em' }, titleMark: true,
    headFont: '"Bebas Neue", Impact, sans-serif', headScale: 1.3, bodyFont: 'Poppins, "Segoe UI", sans-serif', itemWeight: 600,
    headStyle: 'band', priceStyle: 'tag', headerCenter: false, inset: 1,
    bands: ['#ff6b35', '#1a936f', '#7b2cbf', '#e63946', '#118ab2', '#e09f3e', '#2b9348'],
    qr: { bg: '#171717', border: 'none', title: '#ffffff', muted: 'rgba(255,255,255,0.75)' },
  },
  luxe: {
    fonts: `${G}Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,600&family=Cinzel:wght@500;600;700`,
    bg: 'radial-gradient(ellipse at 50% 35%, #1d1a14 0%, #0d0c0a 60%, #060605 100%)',
    panel: 'rgba(255,255,255,0.02)', line: 'rgba(212,175,95,0.22)', text: '#f4ecd8', muted: '#b9ad92', accent: '#e2c178', head: '#e2c178', pill: 'rgba(226,193,120,0.12)',
    titleFont: 'Cinzel, "Times New Roman", serif', titleScale: 1.05, titleStyle: { letterSpacing: '0.08em', background: 'linear-gradient(180deg, #fbefc4 0%, #d9b45e 48%, #a87d2c 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' },
    headFont: 'Cinzel, "Times New Roman", serif', headScale: 0.95, bodyFont: '"Cormorant Garamond", Georgia, serif', itemScale: 1.12, itemWeight: 600,
    headStyle: 'luxe', leaders: 'dotted', headerCenter: true, frame: 'luxe', inset: 1.3, frameTop: 0.03,
    qr: { bg: 'rgba(13,12,10,0.8)', border: '1px solid rgba(226,193,120,0.55)', title: '#e2c178' },
  },
  garden: {
    fonts: `${G}Caveat:wght@700&family=Poppins:wght@400;500;600;700`,
    bg: 'radial-gradient(ellipse at 0% 0%, #e3f0dc 0%, transparent 45%), radial-gradient(ellipse at 100% 100%, #dcebd3 0%, transparent 45%), linear-gradient(160deg, #f6faf1 0%, #eef5e8 100%)',
    panel: '#ffffff', line: 'rgba(47,94,62,0.12)', text: '#1f3a29', muted: '#5f7a66', accent: '#2f7d4f', head: '#2f6b45', pill: 'rgba(47,125,79,0.12)',
    titleFont: 'Caveat, "Comic Sans MS", cursive', titleScale: 1.4, headFont: 'Caveat, "Comic Sans MS", cursive', headScale: 1.5,
    bodyFont: 'Poppins, "Segoe UI", sans-serif', itemWeight: 500,
    headStyle: 'leaf', priceStyle: 'pill', headerCenter: true, frame: 'garden', inset: 1.1,
    colCard: { background: 'rgba(255,255,255,0.93)', borderRadius: 22, boxShadow: '0 8px 28px rgba(47,94,62,0.10)' },
    qr: { bg: '#ffffff', border: 'none', glow: '0 10px 30px rgba(47,94,62,0.14)', title: '#2f6b45' },
  },
};

export function lookFor(settings = {}) {
  const l = LOOKS[settings.look];
  if (l) return { id: settings.look, ...l };
  return { id: 'classic', ...CLASSIC[settings.theme === 'light' ? 'light' : 'dark'], headStyle: 'rule', inset: 1 };
}

// ─── background art (behind the menu, above the backdrop) ───

const Flourish = ({ color, size, style }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" style={style} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round">
    <path d="M6 94 C6 50 20 20 60 8" />
    <path d="M6 94 C30 80 40 60 44 36 C46 22 58 14 70 18" />
    <path d="M22 60 c8 -2 14 2 14 10" />
    <path d="M40 30 c6 0 10 4 10 10" />
    <circle cx="72" cy="18" r="3" fill={color} />
    <circle cx="60" cy="8" r="2" fill={color} />
  </svg>
);

const Leaf = ({ size, style, flip }) => (
  <svg width={size} height={size} viewBox="0 0 120 120" style={{ ...style, transform: `${flip ? 'scaleX(-1) ' : ''}${style?.transform || ''}` }} fill="none">
    <path d="M10 110 C40 80 70 50 112 8" stroke="#5c9a6a" strokeWidth="3" strokeLinecap="round" />
    {[[30, 88, -30], [48, 70, -28], [66, 52, -26], [84, 34, -24]].map(([x, y, r], i) => (
      <g key={i} transform={`translate(${x} ${y}) rotate(${r})`}>
        <path d="M0 0 C6 -16 22 -20 30 -14 C24 -4 12 2 0 0Z" fill="#8cc28f" opacity="0.85" />
        <path d="M0 0 C-14 6 -20 20 -14 28 C-4 22 2 10 0 0Z" fill="#6fae78" opacity="0.8" />
      </g>
    ))}
  </svg>
);

const Cup = ({ size, style }) => (
  <svg width={size} height={size} viewBox="0 0 100 100" style={style} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 44 h52 v14 c0 16 -12 28 -26 28 s-26 -12 -26 -28z" />
    <path d="M70 50 c12 0 14 16 0 16" />
    <path d="M34 34 c-4 -6 4 -10 0 -18 M46 34 c-4 -6 4 -10 0 -18 M58 34 c-4 -6 4 -10 0 -18" />
    <path d="M12 92 h64" />
  </svg>
);

const Star = ({ size, style, color }) => (
  <svg width={size} height={size} viewBox="0 0 40 40" style={style} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round">
    <path d="M20 4 v32 M4 20 h32 M9 9 l22 22 M31 9 l-22 22" />
  </svg>
);

export function LookArt({ look, w, h }) {
  const u = Math.min(w, h);
  if (look.frame === 'cafe') {
    const s = u * 0.1, c = 'rgba(122,63,23,0.55)', m = u * 0.022;
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        <div style={{ position: 'absolute', inset: m, border: `2px solid ${c}`, borderRadius: 4 }} />
        <div style={{ position: 'absolute', inset: m + 7, border: `1px solid ${c}`, borderRadius: 2 }} />
        <Flourish color={c} size={s} style={{ position: 'absolute', left: m + 14, top: m + 14, transform: 'scaleY(-1)', opacity: 0.55 }} />
        <Flourish color={c} size={s} style={{ position: 'absolute', left: m + 14, bottom: m + 14, opacity: 0.35 }} />
      </div>
    );
  }
  if (look.frame === 'chalk') {
    const b = Math.round(u * 0.028);
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        <div style={{ position: 'absolute', inset: 0, opacity: 0.07, background: 'repeating-radial-gradient(circle at 30% 40%, #fff 0 1px, transparent 1px 3px), repeating-radial-gradient(circle at 70% 60%, #fff 0 1px, transparent 1px 4px)' }} />
        <div style={{ position: 'absolute', inset: 0, border: `${b}px solid #6b4423`, borderImage: 'repeating-linear-gradient(45deg, #7a4e2a 0 14px, #6a4222 14px 22px, #845633 22px 34px) 30', boxShadow: `inset 0 0 0 2px rgba(0,0,0,0.35), inset 0 0 ${b * 2}px rgba(0,0,0,0.55)` }} />
        <Cup size={u * 0.1} style={{ position: 'absolute', left: b + u * 0.03, top: b + u * 0.02, transform: 'rotate(-8deg)' }} />
        <Star size={u * 0.035} color="rgba(255,224,138,0.6)" style={{ position: 'absolute', right: b + u * 0.32, top: b + u * 0.03 }} />
        <Star size={u * 0.022} color="rgba(255,255,255,0.45)" style={{ position: 'absolute', left: b + u * 0.16, top: b + u * 0.09 }} />
      </div>
    );
  }
  if (look.frame === 'neon') {
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        <div style={{ position: 'absolute', inset: u * 0.018, borderRadius: u * 0.02, border: '2px solid rgba(82,243,255,0.55)', boxShadow: '0 0 12px rgba(82,243,255,0.5), inset 0 0 12px rgba(82,243,255,0.25)' }} />
      </div>
    );
  }
  if (look.frame === 'luxe') {
    const m = u * 0.024, c = 'rgba(226,193,120,0.6)', d = u * 0.014;
    const Dia = ({ style }) => <div style={{ position: 'absolute', width: d, height: d, background: '#e2c178', transform: 'rotate(45deg)', ...style }} />;
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        <div style={{ position: 'absolute', inset: m, border: `1px solid ${c}` }} />
        <div style={{ position: 'absolute', inset: m + 6, border: `1px solid rgba(226,193,120,0.25)` }} />
        <Dia style={{ left: m - d / 2, top: m - d / 2 }} /><Dia style={{ right: m - d / 2, top: m - d / 2 }} />
        <Dia style={{ left: m - d / 2, bottom: m - d / 2 }} /><Dia style={{ right: m - d / 2, bottom: m - d / 2 }} />
      </div>
    );
  }
  if (look.frame === 'garden') {
    const s = u * 0.22;
    return (
      <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
        <Leaf size={s} style={{ position: 'absolute', left: -s * 0.08, bottom: -s * 0.08 }} />
        <Leaf size={s * 0.8} flip style={{ position: 'absolute', right: -s * 0.05, top: -s * 0.05, transform: 'rotate(180deg)' }} />
      </div>
    );
  }
  return null;
}

// ─── category heading ───

export function Heading({ look, text, contd, rowH, headF, subF, gi }) {
  const f = Math.round(headF * (look.headScale || 1));
  const base = { fontSize: f, fontFamily: look.headFont || 'inherit', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
  const cont = contd ? <span style={{ fontSize: subF, color: look.muted, marginLeft: 8, whiteSpace: 'nowrap', fontFamily: 'inherit', fontStyle: 'italic' }}>contd.</span> : null;
  const wrap = (children, extra = {}) => <div style={{ height: rowH, display: 'flex', alignItems: 'flex-end', paddingBottom: rowH * 0.14, marginBottom: 2, gap: 10, ...extra }}>{children}</div>;
  const rule = <span style={{ flex: 1, height: 1, background: look.line, marginBottom: f * 0.42 }} />;

  switch (look.headStyle) {
    case 'ornament':
      return wrap(<>{rule}<span style={{ ...base, color: look.head, fontWeight: 800, fontStyle: look.headItalic ? 'italic' : 'normal' }}>❦ {text} ❦</span>{cont}{rule}</>, { justifyContent: 'center' });
    case 'luxe':
      return wrap(<>{rule}<span style={{ ...base, color: look.head, fontWeight: 600, letterSpacing: '0.22em', textTransform: 'uppercase' }}>◆ {text} ◆</span>{cont}{rule}</>, { justifyContent: 'center' });
    case 'chalk':
      return wrap(
        <span style={{ position: 'relative', display: 'inline-block', paddingBottom: f * 0.16 }}>
          <span style={{ ...base, color: look.head, fontWeight: 700 }}>{text}</span>{cont}
          <svg viewBox="0 0 200 12" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, width: '100%', height: f * 0.22 }}>
            <path d="M2 8 C30 2 50 11 80 6 S140 2 170 7 S195 6 198 5" stroke="rgba(255,255,255,0.7)" strokeWidth="2.6" fill="none" strokeLinecap="round" />
          </svg>
        </span>, { justifyContent: 'center' });
    case 'neon':
      return wrap(<><span style={{ ...base, overflow: 'visible', color: '#eaffff', letterSpacing: '0.12em', textShadow: `0 0 4px ${look.head}, 0 0 12px ${look.head}, 0 0 26px ${look.head}` }}>{text}</span>{cont}<span style={{ flex: 1, height: 2, marginBottom: f * 0.38, background: `linear-gradient(90deg, ${look.head}, transparent)`, boxShadow: `0 0 8px ${look.head}` }} /></>);
    case 'band': {
      const color = look.bands[(gi || 0) % look.bands.length];
      return wrap(<span style={{ ...base, background: color, color: '#fff', padding: `${Math.round(f * 0.08)}px ${Math.round(f * 0.45)}px`, borderRadius: f * 0.5, letterSpacing: '0.06em', boxShadow: `0 6px 16px ${color}55`, lineHeight: 1.15 }}>{text}{contd ? <span style={{ fontSize: f * 0.5, marginLeft: 8, opacity: 0.85 }}>contd.</span> : null}</span>);
    }
    case 'leaf':
      return wrap(<><span style={{ ...base, color: look.head, fontWeight: 700 }}>🌿 {text}</span>{cont}{rule}</>);
    default: // classic
      return wrap(<><span style={{ fontSize: headF, fontWeight: 800, color: look.head, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span>{contd && <span style={{ fontSize: subF, color: look.muted, marginLeft: 8, whiteSpace: 'nowrap' }}>contd.</span>}</>,
        { gap: 0, borderBottom: `2px solid ${look.head}` });
  }
}
