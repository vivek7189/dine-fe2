// Payment reference typed when a bill is paid by M-Pesa — the M-Pesa transaction code
// (e.g. SL45HX2K9P), saved on the order as paymentReference. Same cleaning as the backend
// (dine-backend utils/paymentReference.js): capitals, letters + digits only, max 30.

export const cleanPaymentReference = (v) => String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);

// An M-Pesa payment method: restaurants add it as a custom method ('m-pesa' / 'mpesa' / label 'M-PESA').
export const isMpesaMethod = (id, label) => /m[\s_-]*pesa/i.test(`${id || ''} ${label || ''}`);

// The order's M-Pesa transaction code, or '' (only for an M-Pesa bill, incl. an M-Pesa split part).
export const mpesaRefOf = (order) => {
  if (!order || !order.paymentReference) return '';
  if (isMpesaMethod(order.paymentMethod)) return order.paymentReference;
  const splits = Array.isArray(order.splitPayments) ? order.splitPayments : [];
  return splits.some(s => s && isMpesaMethod(s.method)) ? order.paymentReference : '';
};
