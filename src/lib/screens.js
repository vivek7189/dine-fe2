'use client';

// TV screens paired with a code (backend utils/screens.js). The TV opens /tv, shows a code + QR, the
// owner claims it from a logged-in phone (/tv/pair) and the TV receives a screen token.
//
// The token is kept in localStorage AND in a host-only cookie: a logout anywhere in the app runs
// localStorage.clear(), and the cookie is how the TV (and /login) find their way back to /tv.
// A kitchen screen also becomes a normal kitchen-display login (authToken + user), so the existing
// /kitchen-display page runs unchanged.

import { DEFAULT_API_BASE } from './apiBase';

const KEY = 'dineScreen';
const COOKIE = 'dine_tv';
const MAX_AGE = 400 * 24 * 3600;

export const SCREEN_KINDS = [
  { value: 'menu', label: 'Menu board', hint: 'Your menu and prices on the TV, moving through the categories by itself' },
  { value: 'kitchen', label: 'Kitchen display', hint: 'Live KOTs for the kitchen — Start / Ready / Done' },
  { value: 'token', label: 'Token display', hint: '"Order ready" numbers for guests waiting at the counter' },
  { value: 'kiosk', label: 'Self-order kiosk', hint: 'A touch screen where guests order and pay themselves — no queue at the counter' },
];

// The TV has no login-based backend pin — always the default cloud API.
export const screenApiBase = () => String(DEFAULT_API_BASE || '').replace(/\/$/, '');

function readCookie() {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export function getScreenToken() {
  if (typeof window === 'undefined') return null;
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.token) return s.token;
  } catch { /* fall back to the cookie */ }
  return readCookie();
}

export function saveScreenToken(token) {
  if (typeof window === 'undefined' || !token) return;
  try { localStorage.setItem(KEY, JSON.stringify({ token })); } catch { /* cookie still holds it */ }
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${COOKIE}=${encodeURIComponent(token)}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${secure}`;
}

export function clearScreenToken() {
  if (typeof window === 'undefined') return;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  document.cookie = `${COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
}

export const isPairedTv = () => !!getScreenToken();

// Calls made by the TV itself (screen token, not the normal login). opts: { method, body }
export async function screenFetch(path, token = getScreenToken(), opts = {}) {
  const res = await fetch(`${screenApiBase()}${path}`, {
    method: opts.method || 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    cache: 'no-store',
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

// GET /api/screen/me — what this TV shows. Saves a renewed token when the server sends one.
// → { screen, restaurant } | { removed: true } | { error }
export async function loadScreenMe() {
  const token = getScreenToken();
  if (!token) return { removed: true };
  try {
    const { status, body } = await screenFetch('/api/screen/me', token);
    if (status === 401 || (status === 403 && body?.code !== 'SCREEN_CHECK_FAILED')) return { removed: true };
    if (status !== 200 || !body?.success) return { error: body?.error || 'Could not reach DineOpen' };
    if (body.token) {
      saveScreenToken(body.token);
      if (typeof window !== 'undefined' && localStorage.getItem('authToken') === token) localStorage.setItem('authToken', body.token);
    }
    return { screen: body.screen, restaurant: body.restaurant };
  } catch {
    return { error: 'No internet — retrying' };
  }
}

// Kitchen screen → a normal kitchen-display login on this browser (the /kitchen-display page).
export function becomeKitchenLogin(screen, restaurant) {
  const token = getScreenToken();
  if (!token) return;
  localStorage.setItem('authToken', token);
  localStorage.setItem('user', JSON.stringify({
    id: `screen_${screen.id}`, name: screen.name, role: 'kitchen_display', restaurantId: restaurant.id, screen: true,
  }));
  localStorage.setItem('selectedRestaurantId', restaurant.id);
  localStorage.setItem('selectedRestaurant', JSON.stringify({ id: restaurant.id, name: restaurant.name }));
}

// Keep the TV awake while a screen is showing (where the browser allows it).
export function keepAwake() {
  if (typeof navigator === 'undefined' || !navigator.wakeLock) return () => {};
  let lock = null;
  let stopped = false;
  const ask = () => { if (!stopped && document.visibilityState === 'visible') navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {}); };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => { stopped = true; document.removeEventListener('visibilitychange', ask); try { lock && lock.release(); } catch { /* ignore */ } };
}

// What the phone needs after scanning the TV's QR while logged out: the code waits in a 15-minute
// cookie (login can clear localStorage) and the dashboard sends the owner back to /tv/pair.
const PENDING = 'dine_pair_code';
export function rememberPendingCode(code) {
  if (typeof document === 'undefined') return;
  document.cookie = `${PENDING}=${encodeURIComponent(code)}; Max-Age=900; Path=/; SameSite=Lax`;
}
export function takePendingCode({ peek = false } = {}) {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${PENDING}=([^;]*)`));
  if (!peek && m) document.cookie = `${PENDING}=; Max-Age=0; Path=/; SameSite=Lax`;
  return m ? decodeURIComponent(m[1]) : null;
}
