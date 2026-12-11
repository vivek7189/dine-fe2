// Stale-order protection for a table edited on two devices (cashier POS + waiter app).
// The POS sends `baseItemsSignature` (the items AS LOADED) with item updates; the backend answers
// 409 ORDER_CHANGED if another device changed the order in between, instead of the POS silently
// overwriting (and removing) the items the waiter added (Mwikoo, Bar 3, 8 Oct: 5 items → 3).
import { getOrderItemKey } from './orderItemKey';

// Must stay identical to orderItemsSignature() in the backend (dine-backend index.js) and the app.
export function orderItemsSignature(items) {
  const totals = {};
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it) continue;
    const key = `${it.menuItemId || it.id || it.name || ''}|${(it.selectedVariant && it.selectedVariant.name) || ''}`;
    totals[key] = (totals[key] || 0) + (Number(it.quantity) || 0);
  }
  return Object.keys(totals).sort().map(k => `${k}#${Math.round(totals[k] * 1000) / 1000}`).join(';');
}

// Only a real "changed on another device" answer — never a plain 409 of another kind.
export const isOrderChangedError = (e) => !!e && (e.code === 'ORDER_CHANGED' || e.data?.code === 'ORDER_CHANGED');

// What this till added since it opened the order: cart quantity above the loaded quantity, per line
// (item + variant + add-ons + seat). Lowered / removed lines are not carried over — staff redo
// those on the latest items.
export function cartAdditionsSince(baseItems, cart) {
  const left = {};
  for (const it of (Array.isArray(baseItems) ? baseItems : [])) {
    if (!it) continue;
    const k = getOrderItemKey(it);
    left[k] = (left[k] || 0) + (Number(it.quantity) || 0);
  }
  const out = [];
  for (const line of (Array.isArray(cart) ? cart : [])) {
    if (!line) continue;
    const k = getOrderItemKey(line);
    const q = Number(line.quantity) || 0;
    const used = Math.min(q, left[k] || 0);
    left[k] = (left[k] || 0) - used;
    if (q - used > 0) {
      const { originalData: _o, ...rest } = line;
      out.push({ ...rest, quantity: q - used });
    }
  }
  return out;
}

// Put those additions on the freshly loaded cart: same line → more quantity, else a new line.
export function addLinesToCart(cart, additions) {
  const next = (Array.isArray(cart) ? cart : []).map(l => ({ ...l }));
  for (const a of additions) {
    const k = getOrderItemKey(a);
    const same = next.find(l => getOrderItemKey(l) === k);
    if (same) same.quantity = (Number(same.quantity) || 0) + a.quantity;
    else next.push(a);
  }
  return next;
}
