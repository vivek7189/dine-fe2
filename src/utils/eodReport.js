// End-of-day report, worked out from the day's actual bills (so it is exact for any day and the same on
// the cloud and the local-server app). Feeds the "Print EOD receipt" slip and the M-Pesa transactions
// list on Sales Summary.
//
//   Billed  = completed bills → Paid (money in) + Credit (still owed on due / part-paid bills)
//   Pending = bills still open (not billed yet)        Total = Paid + Credit + Pending
//   Voided  = cancelled bills                           Refunded = refunded bills
// Money per payment method counts only money in (a due bill has none; a part-paid bill its paid part;
// a settlement bill each of its parts).

import { isMpesaMethod } from './paymentReference';
import { toJsDate } from './dateParse';

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const CLOSED = new Set(['completed', 'cancelled', 'refunded', 'deleted', 'saved']);
const amountOf = (o) => Number(o.finalAmount ?? o.totalAmount ?? 0) || 0;

// Money already received on a billed bill.
function paidPart(o) {
  const amt = amountOf(o);
  if (o.paymentStatus === 'due') return 0;
  if (o.paymentStatus === 'partial') return Math.min(amt, Number(o.paidAmount) || 0);
  return amt;
}

function itemName(it) {
  const v = it.selectedVariant && it.selectedVariant.name;
  return v ? `${it.name} (${v})` : (it.name || 'Item');
}

/**
 * @param {Array} orders  the period's orders (any status)
 * @param {(id:string)=>string} labelOf  payment-method id → name shown (the restaurant's own labels)
 */
export function summarizeEod(orders, labelOf = (id) => id) {
  const out = {
    billCount: 0, paid: 0, credit: 0, pending: 0, pendingCount: 0, total: 0,
    voided: 0, voidedCount: 0, refunded: 0, refundedCount: 0, discount: 0,
    items: [], itemQty: 0, methods: [], taxes: [], mpesa: [],
  };
  const items = new Map(); const methods = new Map(); const taxes = new Map();
  const addMethod = (id, amt) => {
    if (!(amt > 0)) return;
    const key = id || 'cash';
    const m = methods.get(key) || { id: key, label: labelOf(key) || key, amount: 0, count: 0 };
    m.amount += amt; m.count += 1; methods.set(key, m);
  };

  for (const o of Array.isArray(orders) ? orders : []) {
    if (!o) continue;
    const status = String(o.status || '').toLowerCase();
    if (status === 'deleted' || status === 'saved') continue;
    if (status === 'cancelled') { out.voidedCount += 1; out.voided += amountOf(o); continue; }
    if (status === 'refunded') { out.refundedCount += 1; out.refunded += Number(o.refundAmount) || amountOf(o); continue; }
    if (!CLOSED.has(status)) { out.pendingCount += 1; out.pending += amountOf(o); continue; }

    // billed
    out.billCount += 1;
    const paid = paidPart(o);
    out.paid += paid;
    out.credit += Math.max(0, amountOf(o) - paid);
    out.discount += Number(o.totalDiscountAmount ?? o.discountAmount ?? 0) || 0;

    const splits = Array.isArray(o.splitPayments) ? o.splitPayments.filter(s => s && Number(s.amount) > 0) : [];
    if (splits.length >= 2 && paid > 0) splits.forEach(s => addMethod(s.method, Number(s.amount)));
    else addMethod(o.paymentMethod, paid);

    const isMpesa = isMpesaMethod(o.paymentMethod) || splits.some(s => isMpesaMethod(s.method));
    if (isMpesa && paid > 0) {
      const mp = splits.length >= 2 ? splits.filter(s => isMpesaMethod(s.method)).reduce((s, x) => s + Number(x.amount), 0) : paid;
      // times arrive as server timestamps ({_seconds}) or strings → a Date (or null)
      out.mpesa.push({ id: o.id, order: o, at: toJsDate(o.completedAt) || toJsDate(o.createdAt), amount: r2(mp), ref: o.paymentReference || '' });
    }

    for (const it of Array.isArray(o.items) ? o.items : []) {
      if (!it || !it.name) continue;
      const qty = Number(it.quantity) || 0;
      const name = itemName(it);
      const line = items.get(name) || { name, qty: 0, amount: 0 };
      line.qty += qty;
      line.amount += it.total != null ? (Number(it.total) || 0) : qty * (Number(it.price) || 0);
      items.set(name, line);
      out.itemQty += qty;
    }
    for (const t of Array.isArray(o.taxBreakdown) ? o.taxBreakdown : []) {
      if (!t || !t.name) continue;
      const key = t.rate != null ? `${t.name} (${t.rate}%)` : t.name;
      taxes.set(key, (taxes.get(key) || 0) + (Number(t.amount) || 0));
    }
  }

  out.items = [...items.values()].map(i => ({ ...i, qty: r2(i.qty), amount: r2(i.amount) })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  out.methods = [...methods.values()].map(m => ({ ...m, amount: r2(m.amount) })).sort((a, b) => b.amount - a.amount);
  out.taxes = [...taxes.entries()].map(([name, amount]) => ({ name, amount: r2(amount) }));
  const timeOf = (m) => (m.at ? m.at.getTime() : Infinity); // no time → last
  out.mpesa.sort((a, b) => timeOf(a) - timeOf(b));
  for (const k of ['paid', 'credit', 'pending', 'voided', 'refunded', 'discount', 'itemQty']) out[k] = r2(out[k]);
  out.total = r2(out.paid + out.credit + out.pending);
  return out;
}

// The slip for buildReportSlip: Items sold → Totals → Payment methods → Taxes.
export function eodSlipSections(s, fc) {
  const sections = [];
  sections.push({ title: `Items sold (${s.itemQty})`, rows: s.items.length ? s.items.map(i => [`${i.name} x${i.qty}`, fc(i.amount)]) : ['No items sold'] });
  sections.push({ title: 'Totals', rows: [
    ['Bills', String(s.billCount)],
    ['Paid', fc(s.paid), true],
    ['Credit', fc(s.credit)],
    ['Pending', `${fc(s.pending)}${s.pendingCount ? ` (${s.pendingCount})` : ''}`],
    ['Total', fc(s.total), true],
    ...(s.discount > 0 ? [['Discounts', fc(s.discount)]] : []),
    ['Voided', `${fc(s.voided)}${s.voidedCount ? ` (${s.voidedCount})` : ''}`],
    ...(s.refundedCount ? [['Refunded', `${fc(s.refunded)} (${s.refundedCount})`]] : []),
  ] });
  sections.push({ title: 'Payment methods', rows: s.methods.length ? s.methods.map(m => [`${m.label} (${m.count})`, fc(m.amount)]) : ['No payments'] });
  if (s.taxes.length) sections.push({ title: 'Taxes', rows: s.taxes.map(t => [t.name, fc(t.amount)]) });
  return sections;
}

// The Sales Summary period as a local time range on business days (day starts at dayStartHour):
// today / yesterday / 7d / 30d / custom (YYYY-MM-DD … YYYY-MM-DD, both days included).
export function periodRange(period, { customStart, customEnd, dayStartHour = 0, now = new Date() } = {}) {
  const dayStartOf = (d) => { const x = new Date(d); x.setHours(dayStartHour, 0, 0, 0); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  let today = dayStartOf(now);
  if (now < today) today = addDays(today, -1); // before the business day starts → still yesterday's day
  let start; let endExcl;
  if (period === 'custom' && customStart && customEnd) {
    const [y1, m1, d1] = String(customStart).split('-').map(Number);
    const [y2, m2, d2] = String(customEnd).split('-').map(Number);
    start = dayStartOf(new Date(y1, m1 - 1, d1));
    endExcl = addDays(dayStartOf(new Date(y2, m2 - 1, d2)), 1);
  } else if (period === 'yesterday') { start = addDays(today, -1); endExcl = today; }
  else if (period === '7d') { start = addDays(today, -6); endExcl = addDays(today, 1); }
  else if (period === '30d') { start = addDays(today, -29); endExcl = addDays(today, 1); }
  else { start = today; endExcl = addDays(today, 1); }
  return { start, end: new Date(endExcl.getTime() - 1) };
}

// All orders of a time range: pages through the cloud list (the local-server app answers in one go).
export async function fetchOrdersInRange(apiClient, restaurantId, { start, end }) {
  const seen = new Map();
  for (let page = 1; page <= 40; page++) {
    const r = await apiClient.getOrders(restaurantId, { startDate: start.toISOString(), endDate: end.toISOString(), limit: 500, page });
    const list = Array.isArray(r) ? r : (r && r.orders) || [];
    list.forEach(o => { if (o && o.id && !seen.has(o.id)) seen.set(o.id, o); });
    if (!(r && r.pagination && r.pagination.hasNextPage)) break;
  }
  return [...seen.values()];
}
