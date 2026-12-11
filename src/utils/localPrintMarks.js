// KOTs this till printed itself (the POS direct print in OrderSummary), recorded once really printed.
// useAutoPrint checks these before printing a realtime echo / poll-recovered event, for as long as
// its own 5-minute marks.
// The single window.__lastLocalPrinted* values hold ONE order and are wiped every 60 s, so an echo
// arriving after the wipe, or after the next order was printed, printed the ticket again (MFC 10 Dec:
// KOT 634 twice, a minute apart).
const MAX = 300;

export function markLocalPrinted(type, orderId) {
  if (typeof window === 'undefined' || !orderId) return;
  const m = window.__localPrintedMarks || (window.__localPrintedMarks = new Map());
  m.set(`${type}:${orderId}`, Date.now());
  if (m.size > MAX) m.delete(m.keys().next().value);
}

export function wasLocalPrinted(type, orderId, ttlMs) {
  if (typeof window === 'undefined' || !orderId) return false;
  const m = window.__localPrintedMarks;
  const ts = m && m.get(`${type}:${orderId}`);
  return !!ts && Date.now() - ts < ttlMs;
}

export function pruneLocalPrinted(ttlMs) {
  if (typeof window === 'undefined' || !window.__localPrintedMarks) return;
  const now = Date.now();
  for (const [k, ts] of window.__localPrintedMarks) if (now - ts > ttlMs) window.__localPrintedMarks.delete(k);
}
