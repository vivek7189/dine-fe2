'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import apiClient from '../lib/api';
import { etimsActiveFor, etimsAskPerBillFor } from '../lib/etimsDecision';
import { t } from '../lib/i18n';
import { useCurrency } from '../contexts/CurrencyContext';
import useCustomerLookup, { getPhoneMinLength } from '../hooks/useCustomerLookup';
import useOfferEngine, { calculateDiscountForOffer } from '../hooks/useOfferEngine';
import { getKOTPrintCSS, buildTokenSlipHTML, buildTokenSlipsDocumentHTML } from '../utils/printFontSizes';
import { inclusiveSplit, totalRate, inclusiveTaxSummary } from '../utils/inclusiveTax';
import { attachInclusiveSplits } from '../utils/printTemplates/helpers';
import { useTerminalLock } from '../contexts/TerminalLockContext';
import ServedByPicker from './ServedByPicker';
import { setServedByEnabled } from '../lib/servedBy';

// Order-type tax gating (Phase 3). A tax with NO `orderTypes` (absent/empty)
// applies to ALL order types — exactly today's behavior. When the list is set,
// the tax applies only to the listed order types. Normalizes dine_in/dine-in.
// This exact rule is mirrored in dine-backend/index.js and dine-app.
const _canonOT = (ot) => String(ot || '').toLowerCase().replace(/[_\s]+/g, '-');
const taxAppliesToOrderType = (tax, orderType) => {
  const list = tax && tax.orderTypes;
  if (!Array.isArray(list) || list.length === 0) return true;
  const cur = _canonOT(orderType);
  return list.some((x) => _canonOT(x) === cur);
};

// DISPLAY-ONLY India GST split for the on-screen summary/invoice preview, so what
// the cashier sees matches the printed bill (CGST + SGST). Returns a COPY — never
// mutates the stored taxBreakdown that goes onto the order. Mirrors splitIndiaGst.
const splitGstForDisplay = (tb, countryCode) => {
  if (String(countryCode || '').toUpperCase() !== 'IN' || !Array.isArray(tb)) return tb || [];
  return tb.flatMap((t) => {
    const nm = String((t && t.name) || '').trim();
    if (!t || !/^gst$/i.test(nm) || !(Number(t.rate) > 0)) return [t];
    const half = Number(t.rate) / 2, amt = Number(t.amount) || 0;
    const cgst = Math.round((amt / 2) * 100) / 100, sgst = Math.round((amt - cgst) * 100) / 100;
    return [{ ...t, name: 'CGST', rate: half, amount: cgst }, { ...t, name: 'SGST', rate: half, amount: sgst }];
  });
};
import { generateBillHTML, generateKOTHTML } from '../utils/printHtmlGenerator';
import { orderDisplayNumber, billNumberLabel } from '../utils/orderNumber';
import { cleanPaymentReference, isMpesaMethod } from '../utils/paymentReference';
import { buildSplitInvoice } from '../utils/printTemplates/helpers';
import { seatLabel, sanitizeSeat, getOrderItemKey } from '../utils/orderItemKey';
import { printDocument, printHtmlInHiddenFrame, supportsNativeAutoPrint, buildKotDedupKey } from '../utils/printBridge';
import { isElectron } from '../utils/platform';
import { resolveVariantTierPrice, resolveItemTierPrice } from '../utils/variantPricing';
import { isItemTaxInclusive as engineIsItemTaxInclusive, resolveTaxesForItem as engineResolveTaxesForItem, calculatePerItemTax as engineCalculatePerItemTax } from '../utils/taxEngine';
import { resolveAdditionalCharges } from '../utils/additionalCharges';
import { calcPricingAdjustment, findTableFloor, orderZoneSurchargeFor, serverPricingRuleId } from '../utils/areaCharge';

const NO_ADDITIONAL_CHARGES = { charges: [], total: 0, foldTaxableTotal: 0, ownTaxTotal: 0, taxLines: [] };

// Content equality for small plain values (tax lines, charge info). Used so the tax effect never
// replaces state with a NEW array/object holding the same figures — a fresh reference re-renders,
// and the re-render re-runs the effect (getTotalAmount is a fresh function each parent render),
// which was an endless render loop even with an empty cart.
const sameJson = (a, b) => {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; }
};

const CustomerDetailModal = dynamic(() => import('./CustomerDetailModal'), { ssr: false });
const DiscountApprovalModal = dynamic(() => import('./DiscountApprovalModal'), { ssr: false });

// Options for the settlement / split-payment pickers. Prefer the restaurant's configured
// settlement methods (billingSettings.settlementMethods); if none are set, mirror the POS
// payment methods so a store's real methods (e.g. M-Pesa for Kenya) appear here instead of
// a hardcoded India default (UPI). Only when neither is configured fall back to cash/card/UPI.
// Configured settlement methods keep their order and on/off state; POS methods are only added to the default list.
function settlementMethodOptions(billingSettings, posSettings) {
  const pos = Array.isArray(posSettings?.paymentMethods) ? posSettings.paymentMethods : [];
  if (Array.isArray(billingSettings?.settlementMethods)) {
    // Admin saves Cash/Card/UPI here by default, which hid the store's own POS methods (M-Pesa…)
    // from Split Bill. Only while the list is still that untouched default (or empty), add the POS
    // methods missing from it. A list the owner edited is used exactly as saved.
    const sm = billingSettings.settlementMethods;
    const ids = sm.map(m => String(m?.id || '').toLowerCase());
    const untouched = sm.length === 0 || (ids.length === 3 && ['cash', 'card', 'upi'].every(id => ids.includes(id)));
    if (!untouched) return sm;
    const have = new Set(ids);
    return [...sm, ...pos.filter(m => m?.id && m.enabled && !have.has(String(m.id).toLowerCase()))];
  }
  if (pos.length) return pos;
  return [{ id: 'cash', label: 'Cash', enabled: true }, { id: 'card', label: 'Card', enabled: true }, { id: 'upi', label: 'UPI', enabled: true }];
}
// A guest who never touched the method picker: Cash when it is offered (as before), else the first
// method offered — never a 'cash' the picker doesn't even show.
function defaultSplitMethod(billingSettings, posSettings) {
  const opts = settlementMethodOptions(billingSettings, posSettings).filter(m => m && m.enabled);
  return opts.some(m => m.id === 'cash') ? 'cash' : (opts[0]?.id || 'cash');
}
import UpiPaymentModal from './UpiPaymentModal';
import { posUpiFor, showPosUpiAfterBill } from '../utils/posUpiAfterBill';
import EcrStatusModal from './EcrStatusModal';
import useEcr from '../services/ecr/useEcr';
import { ECR_STATUS, ECR_RESPONSE_CODES } from '../services/ecr/ecrConstants';
import {
  FaShoppingCart,
  FaTimes,
  FaUtensils,
  FaMinus,
  FaPlus,
  FaCreditCard,
  FaMoneyBillWave,
  FaSave,
  FaCheckCircle,
  FaSpinner,
  FaQrcode,
  FaTrash,
  FaPrint,
  FaMicrophone,
  FaMicrophoneSlash,
  FaChair,
  FaExchangeAlt,
  FaTable,
  FaBed,
  FaStickyNote,
  FaTag,
  FaInfoCircle,
  FaHandHoldingUsd,
  FaConciergeBell,
  FaDivide,
  FaGift,
  FaBan,
  FaWallet,
  FaChevronDown,
  FaChevronUp,
  FaUser,
  FaWhatsapp,
  FaArrowLeft,
  FaRedo,
  FaExclamationCircle,
  FaUserPlus,
  FaStar,
  FaCalendarAlt,
  FaTruck,
  FaPencilAlt,
  FaEdit,
  FaMapMarkerAlt,
  FaExclamationTriangle,
  FaUsers,
  FaExpand,
  FaCompress
} from 'react-icons/fa';
import { fmtDateTime } from '../lib/restaurantTime';
import { filterAllowedOrderTypes } from '../lib/staffAccessClient';
import { markLocalPrinted } from '../utils/localPrintMarks';

const OrderSummary = ({
  cart,
  setCart,
  orderType,
  setOrderType,
  paymentMethod,
  setPaymentMethod,
  onClearCart,
  onProcessOrder,
  onSaveOrder,
  onPlaceOrder,
  // Optional: receives the computed bill totals (customer-facing display etc.).
  onTotalsChange,
  onRemoveFromCart,
  onAddToCart,
  onUpdateCartItemQuantity,
  onTableNumberChange,
  onChangeTable,
  onCustomerNameChange,
  onCustomerMobileChange,
  customerTin,            // #20 walk-in KRA PIN (Kenya eTIMS)
  onCustomerTinChange,
  paymentReference,       // M-Pesa transaction code typed at billing (box shown only for an M-Pesa method)
  onPaymentReferenceChange,
  etimsEnabled,           // only show the KRA PIN field when eTIMS is on
  restaurant,             // full restaurant object — drives the Kenya eTIMS fiscalise decision
  onEtimsError,           // optional: surface a KRA fiscalisation error (dashboards pass a notifier)
  processing,
  placingOrder,
  savingOrder = false, // Separate loading state for save order button
  onProcessingTimeout, // Optional: called if the billing button stays busy too long (watchdog)
  orderSuccess,
  setOrderSuccess,
  error,
  getTotalAmount,
  tableNumber,
  selectedTable,
  customerName,
  customerMobile,
  orderLookup,
  setOrderLookup,
  currentOrder,
  setCurrentOrder,
  onShowQRCode,
  restaurantId,
  staffPerkSupported = false, // host forwards taxData.staffPerk to the order (Staff button shown)
  restaurantName,
  taxSettings,
  printSettings,
  menuItems = [],
  onClose,
  inRoomDiningEnabled = false,
  locationType = 'table',
  setLocationType,
  manualRoomNumber = '',
  setManualRoomNumber,
  occupiedRooms = [], // [{roomNumber, guestName, balanceAmount, checkInId}] — currently checked-in rooms

  billingMode = false, // When true, hides Save/Place Order buttons, only shows Complete Billing
  allowCompletedEdit = false, // When true (order-history edit), the action button stays enabled for a COMPLETED order so edits can be saved
  onBillingComplete, // Callback when billing is completed in billingMode
  onStartVoiceOrder, // Callback to start voice ordering from dashboard
  // Saved orders props
  savedOrders = [],
  activeSavedOrderId = null,
  loadingSavedOrderId = null,
  deletingSavedOrderId = null,
  onLoadSavedOrder,
  onDeleteSavedOrder,
  // Templates props
  templates = [],
  onSaveAsTemplate,
  posSettings = {},
  businessType = 'restaurant',
  userRole = 'waiter',
  countryCode = 'IN',
  defaultTaxName = 'Tax',
  onCustomerDataChange,
  // Billing feature settings
  billingSettings = {},
  // Multi-pricing props
  multiPricingEnabled = false,
  pricingRules = [],
  pricingRulesLoading = false,
  activePricingRuleId = null,
  setActivePricingRuleId,
  autoSelectedRule = false,
  setAutoSelectedRule,
  upiSettings = {},
  ecrSettings = null,
  whatsappConnected = false,
  // Scheduled/future order props
  isScheduledOrder = false,
  setIsScheduledOrder,
  scheduledDate = '',
  setScheduledDate,
  scheduledTime = '',
  setScheduledTime,
  onUpdateWithoutKOT,
  onPlaceOrderAndPrint,
  assignedStaff = null,
  onAssignedStaffChange,
  onBarcodeScanned,
  canCompleteBill = true,
  darkMode = false,
  // Seat-level ordering (feature-flagged; defaults keep all other callers unchanged)
  seatOrderingEnabled = false,
  activeSeat = null,
  setActiveSeat,
  // Per-chair ordering (order-level chair; separate order per chair, like per-seat QR).
  // Distinct from seatOrderingEnabled (per-item). Defaults keep all other callers unchanged.
  chairModeEnabled = false,
  selectedChair = null,
  setSelectedChair,
  // Floors (with their tables) — used to mirror the server's floor area charge on a new order.
  floors = [],
  // Full pricing settings ({ multiPricing, zonePricing }) as the server reads them.
  pricingSettings = null,
  // Wide 2-column order panel (desktop only; controlled by dashboard, persisted in localStorage)
  expanded = false,
  onToggleExpanded,
}) => {
  // Dark-mode color mapping for V2
  const dm = darkMode ? {
    bg: '#0f172a',         // page background
    card: '#1e293b',       // card/section background
    cardHover: '#334155',  // elevated/hover background
    border: '#334155',     // borders (replaces #e5e7eb, #e2e8f0, #d1d5db)
    text: '#e2e8f0',       // primary text (replaces #1f2937, #111827)
    textSec: '#94a3b8',    // secondary text (replaces #6b7280, #4b5563)
    textMuted: '#64748b',  // muted text (replaces #9ca3af)
    white: '#1e293b',      // where 'white'/#fff is used as bg
    inputBg: '#0f172a',    // input backgrounds (replaces #f9fafb, white)
    inputBorder: '#475569', // input borders
    greenBg: 'rgba(22,163,74,0.15)',   // replaces #f0fdf4, #dcfce7
    orangeBg: 'rgba(234,88,12,0.15)',  // replaces #fff7ed, #ffedd5
    redBg: 'rgba(239,68,68,0.15)',     // replaces #fee2e2, #fef2f2
    blueBg: 'rgba(59,130,246,0.15)',   // replaces #eff6ff, #dbeafe
    greenText: '#4ade80',   // replaces #166534, #15803d, #065f46
    orangeText: '#fb923c',  // replaces #9a3412, #c2410c
    redText: '#f87171',     // replaces #991b1b, #dc2626 (text only)
  } : null;

  const [barcodeInput, setBarcodeInput] = useState('');
  const [barcodeResult, setBarcodeResult] = useState(null); // { type: 'success'|'error', text: string }

  // Persistent SC override — stored per restaurant in localStorage
  const scOverrideKey = restaurantId ? `dineopen_sc_override_${restaurantId}` : null;
  const readScOverride = () => {
    if (!scOverrideKey) return null;
    try {
      const val = localStorage.getItem(scOverrideKey);
      if (val === 'true') return true;
      if (val === 'false') return false;
      return null;
    } catch { return null; }
  };

  // Business-type-aware billing labels (i18n — Arabic gets bilingual ar/en)
  const billingLabels = {
    restaurant: { billTitle: t('invoice.billInvoice'), itemCol: t('invoice.item'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.customer'), footer: t('invoice.footerRestaurant'), billLabel: t('invoice.bill') },
    bar: { billTitle: t('invoice.barTab'), itemCol: t('invoice.drinkItem'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.guest'), footer: t('invoice.footerBar'), billLabel: t('invoice.tab') },
    bakery: { billTitle: t('invoice.receipt'), itemCol: t('invoice.item'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.customer'), footer: t('invoice.footerBakery'), billLabel: t('invoice.bill') },
    ice_cream: { billTitle: t('invoice.receipt'), itemCol: t('invoice.itemFlavor'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.customer'), footer: t('invoice.footerIceCream'), billLabel: t('invoice.bill') },
    cafe: { billTitle: t('invoice.receipt'), itemCol: t('invoice.item'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.name'), footer: t('invoice.footerCafe'), billLabel: t('invoice.bill') },
    qsr: { billTitle: t('invoice.orderReceipt'), itemCol: t('invoice.item'), qtyCol: t('invoice.qty'), customerLabel: t('invoice.token'), footer: t('invoice.footerQsr'), billLabel: t('invoice.bill') }
  };
  const bLabels = billingLabels[businessType] || billingLabels.restaurant;

  // Labels printed on bills (this business type's words) — every bill print on this screen.
  const billPrintLabels = () => ({
    billTitle: bLabels.billTitle, billLabel: bLabels.billLabel,
    itemCol: bLabels.itemCol, qtyCol: bLabels.qtyCol, amt: t('invoice.amt'),
    date: t('invoice.date'), table: t('invoice.table'), room: t('invoice.room'),
    customer: bLabels.customerLabel, payment: t('invoice.payment'),
    subtotal: t('invoice.subtotal'), offer: t('invoice.offer'),
    manualDiscount: t('invoice.manualDiscount'), loyaltyRedeem: t('invoice.loyaltyRedeem'),
    serviceCharge: t('invoice.serviceCharge'), tip: t('invoice.tip'),
    roundOff: t('invoice.roundOff'), total: t('invoice.total'),
    splitPayment: t('invoice.splitPayment'), cashReceived: t('invoice.cashReceived'),
    change: t('invoice.change'), partialPayment: t('invoice.partialPayment'),
    paid: t('invoice.paid'), outstanding: t('invoice.outstanding'),
    walletApplied: t('dashboard.walletApplied'), amountToPay: t('dashboard.amountToPay'),
    footer: bLabels.footer, poweredBy: t('invoice.poweredBy'),
    tel: t('invoice.tel'),
  });

  const getItemSubline = (item) => {
    const parts = [];
    if (item.spiritCategory) parts.push(item.spiritCategory);
    if (item.abv) parts.push(`${item.abv}% ABV`);
    if (item.bottleSize) parts.push(item.bottleSize);
    if (item.servingUnit && item.servingUnit !== item.bottleSize) parts.push(item.servingUnit);
    if (item.weight) parts.push(item.weight);
    if (item.unit) parts.push(`per ${item.unit}`);
    if (item.servingSize) parts.push(item.servingSize);
    if (item.scoopOptions) parts.push(`${item.scoopOptions} scoop${item.scoopOptions > 1 ? 's' : ''}`);
    return parts;
  };

  // Track whether edit-mode pre-fill (SC, discount) is still pending — prevents amount flicker
  const [editPreFillPending, setEditPreFillPending] = useState(false);
  const editPreFillPendingRef = useRef(false); // Synchronous flag for cross-hook blocking
  // One-click "KOT + Bill" (printSettings.kotThenBill): after the order places + KOT prints,
  // this ref tells the effect below to also print the bill (without settling/paying).
  const kotThenBillRef = useRef(false);
  const kotBillAmountRef = useRef(0); // grand total captured at KOT+Bill click, for the settle step
  const kotBillMethodRef = useRef('cash'); // payment method already chosen on the billing UI, captured at click
  const kotBillTaxRef = useRef(null); // FULL tax/discount snapshot captured at click (cart still intact),
  // so the bill printed ~900ms later reflects the real discount/total instead of a re-computed empty cart.
  // After KOT+Bill prints, this holds the placed order so the cashier can record the tender.
  const [kotBillSettle, setKotBillSettle] = useState(null); // { orderId, amount } | null
  const [kotBillSettling, setKotBillSettling] = useState(false);

  // "Served by" is a POS setting (off by default). Record it for this terminal once the settings are
  // loaded (an empty object = not loaded yet), so new orders are only credited to a waiter when it's on.
  const servedByOn = posSettings?.servedByPicker === true;
  const posSettingsLoaded = !!posSettings && Object.keys(posSettings).length > 0;
  useEffect(() => {
    if (restaurantId && posSettingsLoaded) setServedByEnabled(restaurantId, servedByOn);
  }, [restaurantId, posSettingsLoaded, servedByOn]);
  // Unified flag: disables ALL order buttons when any action is in progress
  const orderBusy = processing || placingOrder || savingOrder || editPreFillPending;

  // ---- Stuck-button watchdog (belt-and-suspenders) --------------------------
  // The ApiClient already times out any request (75s for mutations) so the
  // parent's finally/error handler resets `processing`. This watchdog is a
  // last resort for a pure FE state bug where a button stays busy even though
  // the request already settled. It fires only AFTER the request timeout would
  // have, and asks the parent to release the button (and show its own "couldn't
  // confirm — check before retrying" toast) via onProcessingTimeout. No-op if
  // the prop isn't passed. It never touches the print flow and never retries.
  const WATCHDOG_MS = 85000; // > mutation request timeout (75s), so requests resolve first
  useEffect(() => {
    if (!orderBusy || typeof onProcessingTimeout !== 'function') return;
    const t = setTimeout(() => {
      try { onProcessingTimeout(); } catch { /* ignore */ }
    }, WATCHDOG_MS);
    return () => clearTimeout(t);
  }, [orderBusy, onProcessingTimeout]);
  // Normally the billing action is blocked for an already-completed order (no
  // double-completion). But the order-history edit modal (allowCompletedEdit)
  // re-bills completed orders on purpose, so the "Save Changes" button must stay
  // enabled there.
  const completedBillingBlocked = currentOrder && currentOrder.status === 'completed' && !allowCompletedEdit;
  // True when editing a loaded saved order (disable save button, keep place order text normal)
  const isEditingSavedOrder = currentOrder && currentOrder.status === 'saved';

  const { formatCurrency, getCurrencySymbol } = useCurrency();
  const { operator: terminalOperator, lockAfterOrder: _lockAfterOrder } = useTerminalLock();
  // Terminal re-lock, KRA-aware: if a Kenya "Send to KRA?" prompt is open (__etimsPromptPending),
  // do NOT lock over it — wait until the cashier answers Yes/No, then lock. Otherwise lock now.
  // Wrapping here means every existing lockAfterOrder() call site defers automatically.
  const lockAfterOrder = useCallback(() => {
    if (typeof window !== 'undefined' && window.__etimsPromptPending) {
      const onResolved = () => {
        try { window.removeEventListener('etims:prompt-resolved', onResolved); } catch (_) {}
        try { _lockAfterOrder(); } catch (_) {}
      };
      window.addEventListener('etims:prompt-resolved', onResolved);
      return;
    }
    try { _lockAfterOrder(); } catch (_) {}
  }, [_lockAfterOrder]);
  // Re-lock the terminal ~1.5s after ANY order action (place / update / save / complete /
  // bill&print) — the delay lets the KOT/bill print fire first. No-op unless the lock is on.
  const armLockAfterAction = () => { setTimeout(() => { try { lockAfterOrder(); } catch (_) {} }, 1500); };

  // ── Kenya KRA eTIMS — the SINGLE decision point for every billing screen that renders
  // OrderSummary (dashboard, tables "Bill" modal, order-history "Complete", tables panel, mobile).
  const etimsActive = etimsActiveFor(restaurant);
  const etimsAskPerBill = etimsAskPerBillFor(restaurant);
  const [kraPrompt, setKraPrompt] = useState(null); // { orderId } while awaiting the Yes/No answer
  const etimsHandledRef = useRef(null);             // last orderId fiscalised — act once per bill

  // Tell useAutoPrint (dedicated print terminals) to skip the plain bill on eTIMS-active devices —
  // the fiscal receipt handles printing. (Formerly set by EtimsBillingGate on the dashboard.)
  useEffect(() => {
    if (typeof window !== 'undefined') window.__etimsFiscalActive = etimsActive;
  }, [etimsActive]);

  // Fiscalise a completed order against the local VSCU and print the combined bill+KRA receipt.
  // sendToKra=false → skip KRA, print a plain bill (per-bill opt-out). Never blocks the POS.
  const runEtims = useCallback(async (orderId, sendToKra) => {
    if (!orderId) return;
    try {
      if (typeof window !== 'undefined') window.__lastLocalPrintedBill = orderId; // dedup vs useAutoPrint
      const { fiscaliseAndPrint } = await import('../lib/etimsPrint');
      const res = await fiscaliseAndPrint({ restaurantId, order: { id: orderId }, restaurant, printSettings: printSettings || {}, sendToKra });
      if (res && res.error && typeof onEtimsError === 'function') onEtimsError(res);
    } catch (_) { /* never block the POS on fiscalisation */ }
  }, [restaurantId, restaurant, printSettings, onEtimsError]);

  // Cashier answered the "Send to KRA?" prompt → clear the pending flag (releases a deferred lock)
  // and run the fiscal or plain print per their choice.
  const chooseKra = useCallback((sendToKra) => {
    const oid = kraPrompt && kraPrompt.orderId;
    setKraPrompt(null);
    if (typeof window !== 'undefined') {
      window.__etimsPromptPending = false;
      try { window.dispatchEvent(new Event('etims:prompt-resolved')); } catch (_) {}
    }
    if (oid) runEtims(oid, sendToKra);
  }, [kraPrompt, runEtims]);
  const [invoice, setInvoice] = useState(null);
  const [preBillBusy, setPreBillBusy] = useState(false); // POS Pre-bill print in progress
  const [showInvoicePermanently, setShowInvoicePermanently] = useState(false);
  const [taxBreakdown, setTaxBreakdownRaw] = useState([]);
  // Keep the same array when the figures did not change (see sameJson).
  const setTaxBreakdown = useCallback((next) => setTaxBreakdownRaw(prev => (sameJson(prev, next) ? prev : next)), []);
  const [totalTax, setTotalTax] = useState(0);
  const [grandTotal, setGrandTotal] = useState(null);
  const [restaurantCategories, setRestaurantCategories] = useState([]); // For per-item tax resolution

  // Load categories when tax groups exist (needed for per-item tax resolution)
  useEffect(() => {
    if (restaurantId && taxSettings?.taxGroups?.length > 0) {
      apiClient.getCategories(restaurantId).then(res => {
        setRestaurantCategories(res?.categories || []);
      }).catch(() => setRestaurantCategories([]));
    }
  }, [restaurantId, taxSettings?.taxGroups?.length]);

  // WhatsApp bill sending state
  const [waSending, setWaSending] = useState(false);
  const [waSent, setWaSent] = useState(false);
  // Bills already go out on WhatsApp by themselves when the bill is completed (billingSettings.whatsappBillingEnabled)
  // and there is a customer phone — then the button is only for re-sending, and says so.

  // Special Instructions State
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [showInstructionsModal, setShowInstructionsModal] = useState(false);

  // Per-item kitchen note — tracks which cart item's note input is expanded
  const [expandedNoteId, setExpandedNoteId] = useState(null);
  const [showCustomItemForm, setShowCustomItemForm] = useState(false);
  const [customItemName, setCustomItemName] = useState('');
  const [customItemPrice, setCustomItemPrice] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [editingPriceId, setEditingPriceId] = useState(null);

  // Seat-level ordering — extra chips added via "+" and per-line seat picker
  const [extraSeatCount, setExtraSeatCount] = useState(0);
  const [seatPickerItemId, setSeatPickerItemId] = useState(null);
  const highestCartSeat = seatOrderingEnabled
    ? cart.reduce((mx, c) => Math.max(mx, sanitizeSeat(c?.seat) || 0), 0)
    : 0;
  // Base chip count = THIS table's real seat count (dynamic: 2, 4, 6…), from the table's
  // capacity/seats. Falls back to 4 when the table's capacity is unknown (e.g. an edited
  // order that didn't carry it) so existing behaviour is preserved. highestCartSeat and
  // activeSeat still expand it, so a seat that already has items — or the edited order's
  // pre-selected chair — is always visible.
  const tableSeatCount = (() => {
    const n = parseInt(selectedTable?.capacity ?? selectedTable?.seats, 10);
    return Number.isFinite(n) && n >= 1 ? Math.min(n, 26) : 4;
  })();
  const seatChipCount = Math.min(26, Math.max(tableSeatCount, highestCartSeat, sanitizeSeat(activeSeat) || 0) + extraSeatCount);
  // Cart line identity: cartId when present, else id + seat. Before seats,
  // two no-cartId lines could never share an id (they always merged); with
  // seats they can (same item on 7B and 7C), so the fallback must include
  // the seat or note/price/seat editors would target BOTH lines.
  const cartLineId = (it) => it.cartId || `${it.id}|s${sanitizeSeat(it?.seat) ?? ''}`;

  // ── Void-on-remove (removing an already-sent item from a running order) ──────
  // Editing a KOT'd order? ('saved'/parked orders were never sent to the kitchen,
  // so removing from them is a plain edit — no void needed.)
  const isEditingSentOrder = !!(currentOrder && Array.isArray(currentOrder.items) && currentOrder.items.length > 0 && currentOrder.status !== 'saved');
  // How many units of this cart line were already sent to the kitchen (canonical key).
  const sentQtyFor = (item) => {
    if (!isEditingSentOrder) return 0;
    const key = getOrderItemKey(item);
    const orig = currentOrder.items.find((o) => getOrderItemKey(o) === key);
    return orig ? (orig.quantity || 0) : 0;
  };
  // "−" on a line: removing a not-yet-fired (new) unit is a plain decrement; removing an
  // already-sent unit routes through the void prompt (reason + optional manager PIN).
  const handleQtyMinus = (item) => {
    const sq = sentQtyFor(item);
    if (isEditingSentOrder && sq > 0 && (item.quantity || 0) <= sq) {
      setVoidPromptReason('');
      setVoidPromptPin('');
      setVoidPromptError('');
      setVoidPrompt({ item });
    } else {
      onRemoveFromCart(item.cartId || item.id);
    }
  };
  // Confirm a void: (verify manager PIN if required) → record it for the audit/report →
  // remove the unit from the cart (which recomputes the total + fires the cancellation KOT).
  const confirmVoidRemove = async () => {
    if (!voidPrompt?.item || voidPromptBusy) return;
    const item = voidPrompt.item;
    const reason = (voidPromptReason || '').trim();
    if (!reason) { setVoidPromptError('Please choose or enter a reason.'); return; }
    setVoidPromptBusy(true);
    setVoidPromptError('');
    try {
      // Removing a KOT-fired item is PIN-gated only when the owner explicitly opts in via
      // `voidRemoveRequiresPin` (default OFF for everyone — decoupled from the Comp/Void
      // billing toggle, which used to bury this setting and default it ON).
      if (billingSettings?.voidRemoveRequiresPin) {
        const pin = (voidPromptPin || '').trim();
        if (!pin) { setVoidPromptError('Manager PIN required.'); setVoidPromptBusy(false); return; }
        const check = await apiClient.validateManagerPin(restaurantId, pin);
        if (!check?.valid) { setVoidPromptError('Invalid manager PIN.'); setVoidPromptBusy(false); return; }
      }
      let staffName = '';
      try { staffName = JSON.parse(localStorage.getItem('user') || '{}')?.name || ''; } catch { /* ignore */ }
      setRemovedVoidItems((prev) => [...prev, {
        type: 'void',
        name: item.name,
        quantity: 1,
        amount: Math.round((item.price || 0) * 100) / 100,
        reason,
        authorizedBy: staffName || null,
        authorizedAt: new Date().toISOString(),
      }]);
      onRemoveFromCart(item.cartId || item.id); // decrement one unit
      setVoidPrompt(null);
      setVoidPromptReason('');
      setVoidPromptPin('');
    } catch (e) {
      setVoidPromptError(e?.message || 'Could not void the item. Try again.');
    } finally {
      setVoidPromptBusy(false);
    }
  };
  // voidItems payload = comp/void PANEL voids + the remove-flow voids (audit → Order History).
  const buildVoidItemsPayload = () => {
    const panelVoids = compVoidItems.filter((cv) => cv.type === 'void');
    const all = [...panelVoids, ...removedVoidItems];
    return all.length > 0 ? all : null;
  };
  const VOID_REASONS = ['Out of stock', 'Wrong item', 'Customer changed mind', 'Wastage', 'Other'];
  // Units that will actually fire on the next KOT (new items + increased quantities) —
  // shown on the Update & KOT button so the waiter sees exactly what will print.
  const newKotCount = isEditingSentOrder
    ? cart.reduce((n, it) => n + Math.max(0, (it.quantity || 0) - sentQtyFor(it)), 0)
    : 0;

  // Staff assignment state
  const [staffList, setStaffList] = useState([]);
  const [staffQuery, setStaffQuery] = useState('');
  const [staffDropdownOpen, setStaffDropdownOpen] = useState(false);
  const [staffFetched, setStaffFetched] = useState(false);
  const [covers, setCovers] = useState(1);

  const fetchStaffList = async () => {
    if (staffFetched || !restaurantId) return;
    setStaffFetched(true);
    try {
      const res = await apiClient.getWaiters(restaurantId);
      setStaffList(res.waiters || []);
    } catch { setStaffFetched(false); }
  };

  const filteredStaff = staffList.filter(s =>
    !staffQuery || s.name?.toLowerCase().includes(staffQuery.toLowerCase())
  );

  // Wallet State
  const [walletBalance, setWalletBalance] = useState(0);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletRedeemAmount, setWalletRedeemAmount] = useState('');
  // true = "Use" means "cover the bill" → the amount follows the bill as items change;
  // false = the cashier typed an amount by hand → keep it (only clamped to the bill).
  const walletAutoAmountRef = useRef(true);
  const [useWallet, setUseWallet] = useState(false);

  // Voice Assistant State
  const [isListening, setIsListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceProcessing, setVoiceProcessing] = useState(false);
  const [recognizedItems, setRecognizedItems] = useState([]);
  const [showVoiceConfirm, setShowVoiceConfirm] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [useFullChatGPT, setUseFullChatGPT] = useState(true); // Feature flag - Set to true for full ChatGPT processing
  const [isMobile, setIsMobile] = useState(false);
  const [isTablet, setIsTablet] = useState(false);
  const isMobileEmbed = typeof window !== 'undefined' && !!window.__DINEOPEN_MOBILE_EMBED__;

  // Customer Lookup Hook
  const { customerData, lookupStatus, triggerLookup, clearCustomer } = useCustomerLookup({ restaurantId, countryCode });

  // Card scan lookup — triggers customer lookup by wallet card number
  const handleCardScan = useCallback(async (cardNumber) => {
    if (!cardNumber || !restaurantId) return;
    try {
      const result = await apiClient.lookupCustomerByCard(cardNumber, restaurantId);
      if (result.customerId && result.phone) {
        triggerLookup(result.phone.replace(/\D/g, ''));
      }
    } catch (err) {
      console.error('Card lookup failed:', err.message);
    }
  }, [restaurantId, triggerLookup]);

  // Auto-trigger customer lookup when phone is pre-filled (e.g., billing modal from order history/tables)
  const initialLookupDone = useRef(false);
  useEffect(() => {
    if (initialLookupDone.current) return;
    if (customerMobile && restaurantId) {
      const digits = (customerMobile || '').replace(/\D/g, '');
      const minLen = getPhoneMinLength(countryCode);
      if (digits.length >= minLen) {
        initialLookupDone.current = true;
        triggerLookup(digits);
      }
    }
  }, [customerMobile, restaurantId, countryCode, triggerLookup]);

  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showUpiQr, setShowUpiQr] = useState(false);
  const [pendingUpiAction, setPendingUpiAction] = useState(null); // 'place' | 'complete'

  // ── Customer name autocomplete — search existing customers by name (also phone) ──
  const [nameSuggestions, setNameSuggestions] = useState([]);
  const [showNameSuggest, setShowNameSuggest] = useState(false);
  const nameSearchTimer = useRef(null);
  const searchCustomersByName = useCallback((term) => {
    const q = (term || '').trim();
    if (nameSearchTimer.current) clearTimeout(nameSearchTimer.current);
    if (q.length < 2 || !restaurantId) { setNameSuggestions([]); setShowNameSuggest(false); return; }
    nameSearchTimer.current = setTimeout(async () => {
      try {
        const res = await apiClient.getCustomers(restaurantId, 1, 8, q);
        const list = (res?.customers || []).filter((c) => c && (c.name || c.phone));
        setNameSuggestions(list);
        setShowNameSuggest(list.length > 0);
      } catch {
        setNameSuggestions([]); setShowNameSuggest(false);
      }
    }, 250);
  }, [restaurantId]);
  const pickCustomerSuggestion = useCallback((cust) => {
    setShowNameSuggest(false);
    setNameSuggestions([]);
    onCustomerNameChange?.(cust.name || '');
    if (cust.phone) {
      onCustomerMobileChange?.(cust.phone);
      const digits = String(cust.phone).replace(/\D/g, '');
      if (digits.length >= getPhoneMinLength(countryCode)) triggerLookup(digits);
    }
  }, [onCustomerNameChange, onCustomerMobileChange, triggerLookup, countryCode]);

  const router = useRouter();
  // Open the found customer's profile page. Web opens a NEW browser tab; the installed
  // desktop/mobile app (static export, no dynamic route) redirects IN-APP via the static
  // alias. Mirrors goToCustomer() in customers/page.js. No-op unless the customer is in our
  // DB (has an id).
  const openCustomerProfile = useCallback(() => {
    const id = customerData?.id;
    if (!id || typeof window === 'undefined') return;
    if (window.__DINEOPEN_MOBILE_EMBED__) return router.push('/mobile/customers/' + id);
    if (window.electronAPI || window.Capacitor) return router.push('/customers/view/?id=' + id);
    window.open('/customers/' + id, '_blank', 'noopener');
  }, [customerData?.id, router]);

  // Compute unit price for an item considering variant and selected customizations
  // Uses item.price (which reflects the active pricing rule) over item.basePrice
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getItemUnitPrice = useCallback((cartItem) => {
    let unitPrice;
    if (cartItem?.priceEdited === true && typeof cartItem?.price === 'number' && cartItem?.selectedVariant?.price == null) {
      // A manually edited price is the line's base (toppings still added below) — honored even
      // when a pricing rule is active; the tier resolver would silently undo the edit. Not for
      // variant lines: the server re-prices those from the menu variant.
      unitPrice = cartItem.price;
    } else if (cartItem?.selectedVariant?.price != null && cartItem?.priceEdited === true) {
      // Server: a variant line flagged as edited gets the plain menu variant price (no tier).
      const fi = cartItem?.id != null ? menuItems.find(m => m.id === cartItem.id) : undefined;
      const fv = fi?.variants?.find(v => v.name === cartItem.selectedVariant.name);
      unitPrice = typeof fv?.price === 'number' ? fv.price : cartItem.selectedVariant.price;
    } else if (cartItem?.selectedVariant?.price != null) {
      // Variant selected — resolve its per-variant tier price for the active rule (prefer the
      // fresh menu variant so newly-set tier prices apply; falls back to the variant base).
      if (multiPricingEnabled && activePricingRuleId) {
        const freshItem = cartItem?.id != null ? menuItems.find(m => m.id === cartItem.id) : undefined;
        const freshVariant = freshItem?.variants?.find(v => v.name === cartItem.selectedVariant.name);
        // No fresh menu variant → the stored variant price is already resolved (avoid a 2nd markup).
        unitPrice = freshVariant ? resolveVariantTierPrice(freshVariant, activePricingRuleId, pricingRules) : cartItem.selectedVariant.price;
      } else {
        unitPrice = cartItem.selectedVariant.price;
      }
    } else if (multiPricingEnabled && activePricingRuleId) {
      // Resolve the item's tier price via the SHARED resolver so the cart line/total
      // matches the menu card exactly: per-item override → zone Dine-In inherit →
      // rule default markup (e.g. Delivery +20%) → base. Previously this branch only
      // handled the per-item override and fell straight to base, so a rule's default
      // markup was applied on the card but NOT in the cart total (card 238.80 / cart 199).
      // Prefer the CURRENT menu item's pricingRules (fresh) over the cart's snapshot,
      // and use the authoritative base price (fresh menu price → original → basePrice).
      const freshMenuItem = cartItem?.id != null ? menuItems.find(m => m.id === cartItem.id) : undefined;
      const base = typeof freshMenuItem?.price === 'number' ? freshMenuItem.price
        : typeof cartItem?._originalPrice === 'number' ? cartItem._originalPrice
        : typeof cartItem?.basePrice === 'number' ? cartItem.basePrice
        : typeof cartItem?.price === 'number' ? cartItem.price : 0;
      const mergedRules = { ...(cartItem?.pricingRules || {}), ...(freshMenuItem?.pricingRules || {}) };
      unitPrice = resolveItemTierPrice({ pricingRules: mergedRules }, base, activePricingRuleId, pricingRules);
    } else {
      // No multi-pricing — use price as-is
      unitPrice = typeof cartItem?.price === 'number' ? cartItem.price
        : typeof cartItem?.basePrice === 'number' ? cartItem.basePrice : 0;
    }
    // Validate customization prices against current menu when possible
    let extras = 0;
    if (Array.isArray(cartItem?.selectedCustomizations) && cartItem.selectedCustomizations.length > 0) {
      const menuItem = menuItems.find(m => m.id === cartItem.id);
      const menuCustomizations = menuItem?.customizations || [];
      extras = cartItem.selectedCustomizations.reduce((sum, c) => {
        // Try to find the matching customization in current menu for price validation
        if (menuCustomizations.length > 0) {
          // Id first: size-linked groups repeat names (Mushroom in Regular / Large) at different prices.
          const menuCust = (c.id != null && menuCustomizations.find(mc => mc.id === c.id))
            || menuCustomizations.find(mc => mc.id === c.id || mc.name === c.name);
          if (menuCust && typeof menuCust.price === 'number') return sum + menuCust.price;
        }
        // Fallback: search modifierGroups if menu item has them
        if (menuItem?.modifierGroups) {
          const groupItems = menuItem.modifierGroups.flatMap(group => group.items || []);
          const match = (c.id != null && groupItems.find(gi => gi.id === c.id))
            || groupItems.find(gi => gi.id === c.id || gi.name === c.name);
          if (match && typeof match.price === 'number') return sum + match.price;
        }
        return sum + (c?.price || 0);
      }, 0);
    } else if (typeof cartItem?.customizationPrice === 'number') {
      extras = cartItem.customizationPrice;
    }
    return (unitPrice || 0) + (extras || 0);
  }, [multiPricingEnabled, activePricingRuleId, menuItems, pricingRules]);
  
  // Per-item tax fields: the cart line's own value, else the menu item's (saved-order → cart
  // mappings and older carts often lack taxInclusive / discountApplicable / taxGroupId — without
  // the fallback a tax-INCLUSIVE item was taxed on top: ₹30 → ₹31.50). Custom items have no menu.
  const withMenuTaxFields = useCallback((item) => {
    if (!item || item.isCustomItem || item.id == null) return item;
    const mi = menuItems.find(m => m.id === item.id);
    if (!mi) return item;
    return {
      ...item,
      taxInclusive: item.taxInclusive ?? mi.taxInclusive,
      discountApplicable: item.discountApplicable ?? mi.discountApplicable,
      taxGroupId: item.taxGroupId || mi.taxGroupId || null,
      category: item.category || mi.category,
      categoryId: item.categoryId || mi.categoryId,
    };
  }, [menuItems]);

  // Quantity factor of a line: weight for sold-by-weight lines (same as getTotalAmount), else qty.
  const lineQtyFactor = (ci) => ((ci?.soldByWeight && ci?.itemWeight)
    ? (ci.priceUnit === 'per_100g' ? ci.itemWeight / 100 : ci.itemWeight)
    : (ci?.quantity || 1));

  // Area / zone surcharge — the server's rule exactly (utils/areaCharge): an EXISTING order keeps
  // its own surcharge (percentage re-applied to the current items); a NEW order at a table gets
  // the table floor's area charge (else zone pricing by section) unless a multi-tier pricing rule
  // is active. It is part of the subtotal the server bills (base for offers, service charge and
  // additional charges) and is taxed with the items (folded into the tax base).
  const areaChargeInfo = (() => {
    try {
      const itemsSub = getTotalAmount();
      if (currentOrder && (currentOrder.id || currentOrder.orderId)) {
        const amt = orderZoneSurchargeFor(currentOrder, itemsSub);
        const rule = (Array.isArray(currentOrder.appliedPricingRules) ? currentOrder.appliedPricingRules : [])
          .find(r => r && (r.type === 'floor_area_charge' || r.type === 'zone'));
        return { amount: amt, rule: rule || null };
      }
      // A room order is sent without a table number (dashboard isRoomOrder) → no table, no charge.
      if ((inRoomDiningEnabled && locationType === 'room') || selectedTable?.isRoom) return { amount: 0, rule: null };
      const tableName = String(tableNumber || selectedTable?.name || '').trim();
      if (!tableName) return { amount: 0, rule: null };
      const hit = findTableFloor(floors, selectedTable, tableName);
      if (!hit) return { amount: 0, rule: null };
      const ps = pricingSettings || restaurant?.pricingSettings || null;
      // The server skips the surcharge whenever it resolves a pricing rule: table floor mapping →
      // the client's pricingRuleId (an active rule) → the order-type rule.
      const mp = ps?.multiPricing || (multiPricingEnabled ? { enabled: true, rules: pricingRules } : null);
      if (serverPricingRuleId(mp, hit.floor?.name, activePricingRuleId, orderType, posSettings?.orderTypes)) return { amount: 0, rule: null };
      const adj = calcPricingAdjustment({
        floorData: hit.floor,
        tableSection: hit.table?.section || hit.floor?.section || null,
        pricingSettings: ps,
        subtotal: itemsSub,
      });
      return { amount: adj.zoneSurcharge, rule: adj.rule };
    } catch (_) { return { amount: 0, rule: null }; }
  })();
  const areaCharge = areaChargeInfo.amount || 0;
  const areaChargeLabel = () => {
    const r = areaChargeInfo.rule;
    const base = r?.type === 'zone' ? (r.zoneName || 'Zone charge') : (t('tables.areaCharge') || 'Area charge');
    return r?.markupType === 'percentage' && Number(r.markupValue) > 0 ? `${base} (${r.markupValue}%)` : base;
  };

  // Cart as the offer engine sees it on the server: a line is "no discount" when the line says so,
  // else when its menu item does (server offerDiscountApplicable). Memoised — the hook's effects
  // depend on the cart reference.
  // Lines are PRICED like the server's (price = the line's unit price incl. variant / tier /
  // toppings / edit, total = unit × quantity or weight) — a raw cart line holds the base price.
  const offerCart = useMemo(() => (cart || []).map(ci => {
    const unit = getItemUnitPrice(ci);
    const line = { ...withMenuTaxFields(ci), price: unit, total: unit * lineQtyFactor(ci) };
    if (ci?.discountApplicable === false) return { ...line, discountApplicable: false };
    const id = ci?.menuItemId || ci?.id;
    const mi = id != null ? menuItems.find(m => m && m.id === id) : null;
    return { ...line, discountApplicable: !(mi && mi.discountApplicable === false) };
  }), [cart, menuItems, getItemUnitPrice, withMenuTaxFields]); // eslint-disable-line react-hooks/exhaustive-deps

  // Staff perks state (rest of it further down, by the staff picker) — here because a staff order
  // switches customer offers off unless the owner allows them (Staff perks → Customer offers).
  const [staffPerkCfg, setStaffPerkCfg] = useState(null); // { settings, staff } when switched on
  const [staffPerk, setStaffPerk] = useState(null); // { staffId, staffName }
  const staffBlocksOffers = !!staffPerk && !!staffPerkCfg && !staffPerkCfg.settings?.allowOffers;

  // Offer Engine Hook
  const {
    applicableOffers, genericOffers, personalizedOffers,
    selectedOfferId, setSelectedOfferId,
    selectedOfferIds, toggleOffer, selectOffers,
    offerDiscount, selectedOfferName, resetOffers, getCashbackForAmount,
    autoApplied, firstOrderOfferRejected,
    offerSettings, loyaltySettings,
    freeItems,
    customerGroups: customerOfferGroups,
  } = useOfferEngine({
    restaurantId,
    cart: offerCart,
    // Server evaluates offers on items + area surcharge (subtotalForDiscount).
    subtotal: getTotalAmount() + areaCharge,
    customerInfo: customerData,
    taxSettings,
    customerContext: customerData ? {
      customerId: customerData.id,
      customerPhone: customerData.phone,
      isFirstOrder: customerData.isFirstOrder,
    } : null,
    // Re-billing an already-completed order (order-history edit) must NOT
    // auto-apply a new offer — preserve exactly what was saved on the bill.
    disableAutoApply: currentOrder?.status === 'completed',
    disabled: staffBlocksOffers,
  });

  // Manual Discount State (kept local — not part of offer engine)
  const [manualDiscountValue, setManualDiscountValue] = useState('');
  const [manualDiscountTypeState, setManualDiscountTypeState] = useState('flat'); // 'flat' or 'percentage'
  const [discountReason, setDiscountReason] = useState('');

  // Discount Approval State
  const [showDiscountApproval, setShowDiscountApproval] = useState(false);
  const [pendingDiscountAction, setPendingDiscountAction] = useState(null); // 'place' | 'complete' | 'placeAndPrint'
  const [discountApproved, setDiscountApproved] = useState(false);
  const [discountApprovalSettings, setDiscountApprovalSettings] = useState(null);
  // Tax-tab "Require WhatsApp OTP for manual discounts": the manual discount counts toward the bill
  // ONLY once a code sent to the configured approver number has been verified for this exact
  // discount (type + value). Key of the verified discount, or null.
  const [discountOtpApprovedKey, setDiscountOtpApprovedKey] = useState(null);
  const [showDiscountOtp, setShowDiscountOtp] = useState(false);
  const [discountOtpRequestKey, setDiscountOtpRequestKey] = useState(null);

  // Load discount approval settings
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.getRestaurant(restaurantId);
        if (!cancelled && res?.restaurant?.discountApprovalSettings?.enabled) {
          setDiscountApprovalSettings(res.restaurant.discountApprovalSettings);
        }
      } catch (_) {}
    })();
    return () => { cancelled = true; };
  }, [restaurantId]);

  // Reset approval when discount changes
  useEffect(() => { setDiscountApproved(false); }, [manualDiscountValue, manualDiscountTypeState]);

  // Coupon State
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null); // { id, code, discountAmount, discountType, value }
  const [couponError, setCouponError] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);
  const [customerCoupons, setCustomerCoupons] = useState([]);

  // Delivery Person Info
  const [deliveryInfo, setDeliveryInfo] = useState({ personName: '', personPhone: '', cashHandedOver: false });
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [addressForm, setAddressForm] = useState({ building: '', landmark: '', city: '', state: '', pincode: '' });
  const [deliveryStaffList, setDeliveryStaffList] = useState([]);
  const [deliveryStaffLoaded, setDeliveryStaffLoaded] = useState(false);
  const [showDeliveryStaffDropdown, setShowDeliveryStaffDropdown] = useState(false);

  // Loyalty Points Redemption State
  const [redeemLoyaltyPoints, setRedeemLoyaltyPoints] = useState(0);
  const [sliderDragging, setSliderDragging] = useState(false);
  const [sliderLocalValue, setSliderLocalValue] = useState(0);
  const loyaltyPreFilled = useRef(false);
  const editPreFilled = useRef(false);
  const offersPreFilled = useRef(false);
  const offersReselectedIds = useRef(null); // Track which saved offer IDs have been re-selected
  const prevCustomerId = useRef(null);

  // Offers & Rewards Modal
  const [showOffersModal, setShowOffersModal] = useState(false);

  // Billing features state
  const [activeBillingPanel, setActiveBillingPanel] = useState(null);
  const [cashReceived, setCashReceived] = useState('');
  const [splitPayments, setSplitPayments] = useState([{ method: 'cash', amount: '' }, { method: 'upi', amount: '' }]);
  const [tipAmount, setTipAmount] = useState(0);
  const [tipPercentage, setTipPercentage] = useState(null);
  const [serviceChargeAmount, setServiceChargeAmount] = useState(0);
  // Additional charges (packaging etc.) resolved for the current cart — see calculateTax.
  const [additionalChargesInfo, setAdditionalChargesInfoRaw] = useState(NO_ADDITIONAL_CHARGES);
  const setAdditionalChargesInfo = useCallback((next) => setAdditionalChargesInfoRaw(prev => (sameJson(prev, next) ? prev : next)), []);
  // Warning shown when the server saved a different bill total than the cart computed.
  const [billMismatchNote, setBillMismatchNote] = useState(null);
  useEffect(() => {
    if (!billMismatchNote) return;
    const tid = setTimeout(() => setBillMismatchNote(null), 8000);
    return () => clearTimeout(tid);
  }, [billMismatchNote]);
  const [serviceChargeOverride, setServiceChargeOverride] = useState(() => readScOverride()); // persisted per device
  const [serviceChargeRateOverride, setServiceChargeRateOverride] = useState(null); // null=use billingSettings rate

  // Wrapper that persists SC override to localStorage when user clicks the toggle
  const setServiceChargeOverridePersistent = useCallback((val) => {
    setServiceChargeOverride(val);
    if (scOverrideKey) {
      try {
        if (val === null) localStorage.removeItem(scOverrideKey);
        else localStorage.setItem(scOverrideKey, String(val));
      } catch {}
    }
  }, [scOverrideKey]);
  const [roundOffAmount, setRoundOffAmount] = useState(0);
  const [compVoidItems, setCompVoidItems] = useState([]);
  const [compVoidType, setCompVoidType] = useState('comp');
  const [compVoidReason, setCompVoidReason] = useState('');
  const [managerPin, setManagerPin] = useState('');
  // Void-on-remove (edit mode): removing an ALREADY-SENT unit requires a reason (+ manager
  // PIN when billingSettings.compVoidRequiresPin). These voids are recorded in the order's
  // voidItems for the audit / Order-History report; the cart removal itself still recomputes
  // the total and fires the cancellation KOT via the existing delta engine.
  const [removedVoidItems, setRemovedVoidItems] = useState([]);
  const [voidPrompt, setVoidPrompt] = useState(null); // { item } | null
  const [voidPromptReason, setVoidPromptReason] = useState('');
  const [voidPromptPin, setVoidPromptPin] = useState('');
  const [voidPromptBusy, setVoidPromptBusy] = useState(false);
  const [voidPromptError, setVoidPromptError] = useState('');
  const [partialPayAmount, setPartialPayAmount] = useState('');
  const [fullDueMode, setFullDueMode] = useState(false);

  // Split Bill state (divide order among guests)
  const [splitBillMode, setSplitBillMode] = useState(null); // 'equal' | 'by-item' | 'by-amount' | null
  const [splitBillGuests, setSplitBillGuests] = useState(2);
  const [splitBillSplits, setSplitBillSplits] = useState([]);
  const [splitBillItemAssignments, setSplitBillItemAssignments] = useState({}); // { cartItemIndex: guestIndex }
  const [splitBillAmounts, setSplitBillAmounts] = useState({}); // { guestIndex: amount string }
  const [splitBillPaymentMethods, setSplitBillPaymentMethods] = useState({}); // { guestIndex: method }
  const [splitBillGuestNames, setSplitBillGuestNames] = useState({}); // { 0: "Alice", 1: "Bob" }
  const [showSplitBillPopup, setShowSplitBillPopup] = useState(false);
  const [activeAssignGuest, setActiveAssignGuest] = useState(0); // By Item: which guest is selected

  // Distinct seats present in the cart (seat-level ordering). Detected straight
  // from the items — they only carry a seat when seat ordering is on — so the
  // one-tap "By Seat" split surfaces wherever OrderSummary is used (dashboard or
  // the table-billing modal on the floor), regardless of how the flag is wired.
  const distinctCartSeats = [...new Set((cart || []).map(it => sanitizeSeat(it?.seat)).filter(s => s != null && s > 0))].sort((a, b) => a - b);

  // One-tap split-by-seat: reuse the existing "by-item" machinery, but auto-map
  // each item to a guest by the seat it was ordered for. Shared/no-seat items go
  // to the first guest. The server can still tweak assignments afterward.
  const applySplitBySeat = () => {
    if (distinctCartSeats.length < 2) return;
    const seatToGuest = {};
    distinctCartSeats.forEach((s, i) => { seatToGuest[s] = i; });
    const assignments = {};
    (cart || []).forEach((it, idx) => {
      const s = sanitizeSeat(it?.seat);
      assignments[idx] = (s != null && seatToGuest[s] != null) ? seatToGuest[s] : 0;
    });
    const names = {}, methods = {};
    distinctCartSeats.forEach((s, i) => { names[i] = `Seat ${seatLabel(s)}`; methods[i] = 'cash'; });
    setSplitBillMode('by-item');
    setSplitBillGuests(distinctCartSeats.length);
    setSplitBillItemAssignments(assignments);
    setSplitBillGuestNames(names);
    setSplitBillPaymentMethods(methods);
    setActiveAssignGuest(0);
  };

  // Calculate service charge
  const calcServiceCharge = useCallback((discountedAmount) => {
    // If user explicitly turned off SC for this order
    if (serviceChargeOverride === false) return 0;
    // If SC is not enabled globally and user hasn't forced it on
    if (!billingSettings.serviceChargeEnabled && serviceChargeOverride !== true) return 0;
    const rate = serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate;
    if (!rate) return 0;
    return Math.round(discountedAmount * rate / 100 * 100) / 100;
  }, [billingSettings.serviceChargeEnabled, billingSettings.serviceChargeRate, serviceChargeOverride, serviceChargeRateOverride]);

  // Calculate round-off
  const calcRoundOff = useCallback((amount) => {
    if (!billingSettings.roundOffEnabled) return 0;
    const roundTo = billingSettings.roundOffTo || 1;
    const rounded = Math.round(amount / roundTo) * roundTo;
    return Math.round((rounded - amount) * 100) / 100;
  }, [billingSettings.roundOffEnabled, billingSettings.roundOffTo]);

  // Bubble customerData up to dashboard
  useEffect(() => { onCustomerDataChange?.(customerData); }, [customerData, onCustomerDataChange]);

  // Reset loyalty redemption when customer changes (but not if pre-filling from saved order)
  useEffect(() => {
    if (prevCustomerId.current !== null && prevCustomerId.current !== customerData?.id) {
      // Customer actually changed (not first load) — reset loyalty
      setRedeemLoyaltyPoints(0);
      setSliderLocalValue(0);
      loyaltyPreFilled.current = false;
    }
    prevCustomerId.current = customerData?.id || null;
  }, [customerData?.id]);

  // Fetch wallet balance when customer is found
  useEffect(() => {
    if (lookupStatus === 'found' && customerData?.id) {
      setWalletLoading(true);
      apiClient.getCustomerWallet(customerData.id)
        .then(res => {
          setWalletBalance(Math.round((res.walletBalance || 0) * 100) / 100);
        })
        .catch(() => setWalletBalance(0))
        .finally(() => setWalletLoading(false));
    } else {
      setWalletBalance(0);
      // Don't wipe a restored wallet redemption while editing an order that used
      // wallet — the customer lookup may still be resolving to 'found'. Once it
      // resolves the branch above loads the real balance and keeps the amount.
      if (!(Number(currentOrder?.walletRedeemAmount) > 0)) {
        setUseWallet(false);
        setWalletRedeemAmount('');
      }
    }
  }, [lookupStatus, customerData?.id]);

  // Auto-fill customer name when found
  useEffect(() => {
    if (customerData?.name) {
      onCustomerNameChange?.(customerData.name);
    }
  }, [customerData]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch staff list when delivery is selected (for delivery person search)
  useEffect(() => {
    if (orderType === 'delivery' && restaurantId && !deliveryStaffLoaded) {
      apiClient.getStaff(restaurantId).then(res => {
        setDeliveryStaffList(res?.staff || []);
        setDeliveryStaffLoaded(true);
      }).catch(() => setDeliveryStaffLoaded(true));
    }
  }, [orderType, restaurantId, deliveryStaffLoaded]);

  // Reset delivery info when switching away from delivery
  useEffect(() => {
    if (orderType !== 'delivery') {
      setDeliveryInfo({ personName: '', personPhone: '', cashHandedOver: false });
      setDeliveryAddress('');
      setAddressForm({ building: '', landmark: '', city: '', state: '', pincode: '' });
    }
  }, [orderType]);

  // Auto-fill delivery address from customer lookup
  useEffect(() => {
    if (orderType === 'delivery' && lookupStatus === 'found' && customerData) {
      const parts = [customerData.address, customerData.locality, customerData.city].filter(Boolean);
      if (parts.length > 0) {
        setDeliveryAddress(parts.join(', '));
      }
    } else if (orderType === 'delivery' && (lookupStatus === 'not_found' || lookupStatus === 'idle')) {
      setDeliveryAddress('');
      setAddressForm({ building: '', landmark: '', city: '', state: '', pincode: '' });
    }
  }, [orderType, lookupStatus, customerData]);

  const kotPrintWindowRef = useRef(null);
  const invoicePrintWindowRef = useRef(null);
  const [foodCourtTokenPreview, setFoodCourtTokenPreview] = useState(null);

  const printFoodCourtTokens = useCallback(async (tokenRestaurantId, orderId, { delay = 900 } = {}) => {
    if (!printSettings?.tokenBillingEnabled || !tokenRestaurantId || !orderId) return;

    const isNativePrint = supportsNativeAutoPrint();
    try {
      const tokenRes = await apiClient.getTokenRender(tokenRestaurantId, orderId);
      const tokens = tokenRes?.tokens || [];
      if (!tokenRes?.success || tokens.length === 0) {
        setFoodCourtTokenPreview(null);
        return;
      }

      if (isNativePrint) {
        const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
        if (delay > 0) {
          await pause(delay);
        }
        for (const token of tokens) {
          const tokenHtml = buildTokenSlipHTML(token, printSettings);
          await printDocument({ html: tokenHtml, type: 'bill', printSettings: printSettings || {} });
          await pause(350);
        }
        return;
      }

      setTimeout(() => {
        setFoodCourtTokenPreview({
          restaurantId: tokenRestaurantId,
          orderId,
          tokens,
        });
      }, delay);
    } catch (err) {
      console.error('Token print error:', err);
    }
  }, [printSettings]);

  // Dismiss KOT/billing summary when user starts a new action (adds items, loads saved order)
  // Also reset all offer/loyalty/discount state since this is a fresh order
  const prevCartLength = useRef(cart?.length || 0);
  useEffect(() => {
    prevCartLength.current = cart?.length || 0;

    if (cart?.length > 0 && orderSuccess?.show) {
      setOrderSuccess(null);
      setInvoice(null);
      setShowInvoicePermanently(false);
      setWaSent(false);
      setWaSending(false);
      setCovers(1);
      // Fresh order: reset all customer-specific state
      resetOffers();
      setManualDiscountValue('');
      setManualDiscountTypeState('flat');
      setAppliedCoupon(null);
      setCouponCode('');
      setCouponError('');
      setCustomerCoupons([]);
      setRedeemLoyaltyPoints(0);
      setSliderLocalValue(0);
      setUseWallet(false);
      setWalletRedeemAmount('');
      loyaltyPreFilled.current = false;
      editPreFilled.current = false;
      offersPreFilled.current = false;
      offersReselectedIds.current = null;
      editPreFillPendingRef.current = false;
      setEditPreFillPending(false);
      prevCustomerId.current = null;
      initialLookupDone.current = false;
      clearCustomer();
      setActiveBillingPanel(null);
      setCashReceived('');
      setSplitPayments([{ method: 'cash', amount: '' }, { method: 'upi', amount: '' }]);
      setTipAmount(0);
      setTipPercentage(null);
      setServiceChargeAmount(0);
      setServiceChargeOverride(readScOverride());
      setServiceChargeRateOverride(null);
      setRoundOffAmount(0);
      setCompVoidItems([]);
      setCompVoidReason('');
      setManagerPin('');
      setRemovedVoidItems([]);
      setVoidPrompt(null);
      setPartialPayAmount('');
      setFullDueMode(false);
      // Reset split bill state
      setSplitBillMode(null);
      setSplitBillGuests(2);
      setSplitBillSplits([]);
      setSplitBillItemAssignments({});
      setSplitBillAmounts({});
      setSplitBillPaymentMethods({});
      setSplitBillGuestNames({});
      setShowSplitBillPopup(false);
      setActiveAssignGuest(0);
    }
  }, [cart?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset all offer/loyalty/discount state when cart becomes empty (new order)
  // This prevents stale customer-specific offers, loyalty points, and discounts
  // from leaking into the next order
  useEffect(() => {
    if (cart?.length === 0) {
      resetOffers();
      setManualDiscountValue('');
      setManualDiscountTypeState('flat');
      setAppliedCoupon(null);
      setCouponCode('');
      setCouponError('');
      setCustomerCoupons([]);
      setRedeemLoyaltyPoints(0);
      setSliderLocalValue(0);
      setUseWallet(false);
      setWalletRedeemAmount('');
      loyaltyPreFilled.current = false;
      editPreFilled.current = false;
      offersPreFilled.current = false;
      offersReselectedIds.current = null;
      editPreFillPendingRef.current = false;
      setEditPreFillPending(false);
      prevCustomerId.current = null;
      initialLookupDone.current = false;
      clearCustomer();
      // Reset billing panel state
      setActiveBillingPanel(null);
      setCashReceived('');
      setSplitPayments([{ method: 'cash', amount: '' }, { method: 'upi', amount: '' }]);
      setTipAmount(0);
      setTipPercentage(null);
      setServiceChargeAmount(0);
      setServiceChargeOverride(readScOverride());
      setServiceChargeRateOverride(null);
      setRoundOffAmount(0);
      setCompVoidItems([]);
      setCompVoidReason('');
      setManagerPin('');
      setRemovedVoidItems([]);
      setVoidPrompt(null);
      setPartialPayAmount('');
      setFullDueMode(false);
      setWaSent(false);
      setWaSending(false);
      setCovers(1);
    }
  }, [cart?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-print KOT when order is placed
  // Prints if: user clicked "KOT & Print" button (checks autoPrintOnKOTAndPrint flag)
  //        OR: autoPrintOnPlaceOrder setting is ON (auto-print on every Place Order)
  useEffect(() => {
    if (!orderSuccess?.kotData || typeof window === 'undefined') return;
    // Skip optimistic render (orderId is null before API returns) to avoid double-printing
    if (!orderSuccess.kotData.orderId) return;
    // Multi-terminal (only when the master switch is ON): a desktop printing station owns and
    // directly prints its own order's KOT (the realtime echo is de-duped). A NON-desktop device
    // (tablet / phone / web) does NOT own it → skip the local direct print; the Main terminal
    // prints it via realtime. Default OFF → unchanged for single-POS / existing customers.
    if (printSettings?.multiTerminalPrinting && !isElectron()) { window.__autoPrintKOT = false; return; }

    const isNative = supportsNativeAutoPrint();
    const isRNWebView = typeof window !== 'undefined' && !!window.ReactNativeWebView;
    const isElectronApp = typeof window !== 'undefined' && !!window.electronAPI;

    // RN WebView with 2+ stations: the dashboard direct-print handles routing there.
    // (Electron station routing is handled BELOW — split locally, with NO dependency
    // on the real-time print events / dine-app path.)
    if (isRNWebView && printSettings?.__stationCount >= 2) {
      window.__autoPrintKOT = false;
      return;
    }
    // Electron + 1 or more KOT stations → we split per station locally further down.
    const hasElectronStations = isElectronApp && printSettings?.__stationCount >= 1;

    const buttonPrintRequested = window.__autoPrintKOT;
    // autoPrintOnPlaceOrder = web/Electron/Tauri flag (from admin settings)
    // autoPrintOnKOT = dine-app native flag (from native PrintSettings)
    // Only check autoPrintOnKOT when inside React Native WebView (dine-app),
    // NOT on Electron/Tauri/web — autoPrintOnKOT defaults true and would cause unwanted prints.
    const autoPrintEnabled = !!printSettings?.autoPrintOnPlaceOrder
      || (isRNWebView && !!printSettings?.autoPrintOnKOT);

    // On Electron/Tauri: KOT & Print button respects its own setting flag
    // On web + React Native WebView: KOT & Print always prints (user explicitly tapped the button)
    const kotAndPrintAllowed = (isNative && !isRNWebView) ? (printSettings?.autoPrintOnKOTAndPrint !== false) : true;
    const shouldPrint = (buttonPrintRequested && kotAndPrintAllowed) || autoPrintEnabled;

    console.log('[OrderSummary] KOT print effect fired:', { isNative, buttonPrintRequested, autoPrintEnabled, kotAndPrintAllowed, orderId: orderSuccess?.kotData?.orderId });

    if (!shouldPrint) {
      window.__autoPrintKOT = false;
      return;
    }

    // Dedup: skip if this exact orderId was already printed by this effect or by useAutoPrint
    const thisOrderId = orderSuccess.kotData.orderId;
    if (thisOrderId && window.__lastKOTPrintedByEffect === thisOrderId) {
      console.log('[OrderSummary] KOT skipped — already printed by this effect:', thisOrderId);
      window.__autoPrintKOT = false;
      return;
    }
    if (thisOrderId && window.__lastLocalPrintedKOT === thisOrderId) {
      console.log('[OrderSummary] KOT skipped — already printed by useAutoPrint:', thisOrderId);
      window.__autoPrintKOT = false;
      return;
    }

    window.__autoPrintKOT = false;
    // Set dedup flag immediately (not inside setTimeout) to prevent race with effect re-fires
    if (thisOrderId) window.__lastKOTPrintedByEffect = thisOrderId;

    // ── Electron + KOT stations: split the KOT PER STATION locally ──
    // This makes multi-outlet/kitchen routing work for LOCAL orders without any
    // dependency on "Enable Real-time Print Events" (that path is only for the
    // dine-app / remote terminals). Each station's printer gets ONLY its
    // categories' items; the default station also catches unassigned categories.
    // We mark __lastLocalPrintedKOT so useAutoPrint skips this order (no double
    // print if real-time events are also on). Single-printer setups (no stations)
    // are untouched and fall through to the normal combined print below.
    if (hasElectronStations) {
      window.__lastLocalPrintedKOT = thisOrderId; // dedup vs useAutoPrint
      const kotLabels = {
        kitchenOrder: t('invoice.kitchenOrder'), orderHash: t('invoice.orderHash'),
        table: t('invoice.table'), room: t('invoice.room'), time: t('invoice.time'),
        date: t('invoice.date'), customer: t('invoice.customer'), type: t('invoice.type'),
        waiter: t('invoice.waiter'), qty: t('invoice.qty'), item: t('invoice.item'),
        totalItems: t('invoice.totalItems'), specialInstructions: t('invoice.specialInstructions'),
        note: t('invoice.note'),
      };
      const kotPS = { ...(printSettings || {}), showPriceOnKot: !!posSettings?.showPriceOnKot, currencySymbol: getCurrencySymbol() };
      const printCombinedFallback = async () => {
        const k = orderSuccess.kotData;
        const html = k && generateKOTHTML(k, kotPS, kotLabels);
        if (html) {
          await printDocument({ html, type: 'kot', orderId: thisOrderId, restaurantId, printSettings: printSettings || {}, dedupKey: buildKotDedupKey(k, null) });
          markLocalPrinted('kot', thisOrderId);
        }
      };
      (async () => {
        try {
          // Safe KOT printing (printSettings.kotSafePrint, default off): fresh station list (1 min),
          // and each station printed on its own (see the loop below).
          const safeKot = printSettings?.kotSafePrint === true;
          const res = await apiClient.getPrintStations(restaurantId, safeKot ? 60 * 1000 : undefined);
          const stations = (res?.printStations || []).filter(s => s.enabled);
          if (stations.length === 0) { await printCombinedFallback(); return; }
          const hasDefaultStation = stations.some(s => s.isDefault);
          // On an UPDATE, only the delta prints (newOnly). On a NEW order it's false → whole order.
          const isIncremental = !!orderSuccess.kotData?.isIncremental;
          let printedAny = false;
          for (const station of stations) {
           let stationHtml = null;
           try {
            const rd = await apiClient.getKOTRender(restaurantId, thisOrderId, { stationId: station.id, newOnly: isIncremental });
            const items = rd?.kot?.items || [];
            const removedItems = rd?.kot?.removedItems || [];
            // Skip a station that has nothing to print (no added AND no removed items for it)
            if (rd?.empty || (items.length === 0 && removedItems.length === 0)) {
              if (isIncremental) console.log(`[KOT][station:${station.name}] update → no changes, skipped`);
              continue;
            }
            const kotData = { ...rd.kot, restaurantName: rd?.restaurant?.name || rd.kot.restaurantName || '' };
            const html = generateKOTHTML(kotData, kotPS, kotLabels);
            stationHtml = html;
            if (html) {
              await printDocument({ html, type: 'kot', orderId: `${thisOrderId}-${station.id}`, stationId: station.id, restaurantId, printSettings: printSettings || {}, dedupKey: buildKotDedupKey(rd.kot, station.id) });
              printedAny = true;
              if (isIncremental) {
                const newCount = items.filter(i => i.isNew || (i.isUpdated && i.quantityDelta > 0)).length;
                const reducedCount = items.filter(i => i.isUpdated && i.quantityDelta < 0).length;
                console.log(`[KOT][station:${station.name}] update → NEW:${newCount} REDUCED:${reducedCount} CANCELLED:${removedItems.length}`);
              } else {
                console.log(`[KOT][station:${station.name}] new → items:${items.length}`);
              }
            }
           } catch (stationErr) {
            if (!safeKot) throw stationErr; // today's behaviour: one failure → whole-order fallback below
            // Safe mode: this station alone failed. Its own ticket goes to the default KOT printer;
            // the other stations keep printing (no whole-order duplicate, no lost tickets).
            console.warn(`[KOT][station:${station.name}] print failed (${stationErr?.message}) → this station's ticket to the default printer`);
            if (stationHtml) {
              try {
                await printDocument({ html: stationHtml, type: 'kot', orderId: `${thisOrderId}-${station.id}-fallback`, restaurantId, printSettings: printSettings || {}, dedupKey: null });
                printedAny = true;
              } catch (fbErr) { console.warn(`[KOT][station:${station.name}] fallback print failed too:`, fbErr?.message); }
            }
           }
          }
          // No default station → send a combined KOT to the default printer so unassigned items aren't lost.
          if (!hasDefaultStation) {
            const rd = await apiClient.getKOTRender(restaurantId, thisOrderId, { newOnly: isIncremental });
            const items = rd?.kot?.items || [];
            const removedItems = rd?.kot?.removedItems || [];
            if (!rd?.empty && (items.length > 0 || removedItems.length > 0)) {
              const html = rd?.kot && generateKOTHTML({ ...rd.kot, restaurantName: rd?.restaurant?.name || '' }, kotPS, kotLabels);
              if (html) {
                await printDocument({ html, type: 'kot', orderId: `${thisOrderId}-default`, restaurantId, printSettings: printSettings || {}, dedupKey: buildKotDedupKey(rd.kot, null) });
                printedAny = true;
                console.log(`[KOT][station:default/unassigned] ${isIncremental ? 'update' : 'new'} → items:${items.length} CANCELLED:${removedItems.length}`);
              }
            }
          }
          // Printed here → the realtime echo / poll recovery must not print it again (only once it really
          // went out: a failed print stays recoverable).
          if (printedAny) markLocalPrinted('kot', thisOrderId);
          if (!printedAny) await printCombinedFallback();
        } catch (e) {
          console.warn('[OrderSummary] Local station split failed, printing combined:', e?.message);
          try { await printCombinedFallback(); } catch { /* ignore */ }
        }
      })();
      return; // stations handled — do NOT fall through to the combined print below
    }

    // Native (WebView/Electron/Capacitor): print almost immediately — postMessage is synchronous,
    // no DOM rendering needed. Web: 800ms delay for window.open + print dialog setup.
    const printDelay = isNative ? 50 : 800;
    const timer = setTimeout(() => {
      const k = orderSuccess.kotData;
      if (!k) return;

      const kotLabels = {
        kitchenOrder: t('invoice.kitchenOrder'), orderHash: t('invoice.orderHash'),
        table: t('invoice.table'), room: t('invoice.room'), time: t('invoice.time'),
        date: t('invoice.date'), customer: t('invoice.customer'), type: t('invoice.type'),
        waiter: t('invoice.waiter'), qty: t('invoice.qty'), item: t('invoice.item'),
        totalItems: t('invoice.totalItems'), specialInstructions: t('invoice.specialInstructions'),
        note: t('invoice.note'),
      };
      const kotPrintSettings = { ...(printSettings || {}), showPriceOnKot: !!posSettings?.showPriceOnKot, currencySymbol: getCurrencySymbol() };
      const kotContent = generateKOTHTML(k, kotPrintSettings, kotLabels);

      if (isNative) {
        console.log('[OrderSummary] Sending KOT to native printer...');
        const kotPrinted = printDocument({
          html: kotContent, type: 'kot', orderId: k.orderId, restaurantId, printSettings: printSettings || {},
          orderData: {
            restaurantName: k.restaurantName || '',
            tableNumber: k.tableNumber || k.tableName || '',
            chairNumber: k.chairNumber || selectedChair || null, // per-seat QR or POS per-chair — shown next to table on KOT
            floorName: k.floorName || '',
            roomNumber: k.roomNumber || '',
            orderNumber: orderDisplayNumber(k),
            dailyOrderId: k.dailyOrderId || k.orderNumber || '',
            orderNumberDisplay: k.orderNumberDisplay || '',
            orderId: k.orderId,
            orderType: k.orderType || 'dine-in',
            waiterName: k.waiterName || '',
            customerName: k.customerName || '',
            timestamp: k.timestamp || new Date().toISOString(),
            items: k.items || [],
            removedItems: k.removedItems || [],
            isIncremental: k.isIncremental || false,
            specialInstructions: k.specialInstructions || '',
            covers: k.covers || 1,
          },
        });
        // Track printed order to prevent duplicate from Pusher auto-print / effect re-fire
        if (k.orderId) {
          window.__lastLocalPrintedKOT = k.orderId;
          window.__lastKOTPrintedByEffect = k.orderId;
          Promise.resolve(kotPrinted).then(() => markLocalPrinted('kot', k.orderId)).catch(() => { /* failed → stays recoverable */ });
        }
      } else {
        // Web: window.open + print dialog
        const newPw = window.open('', '_blank', 'width=400,height=600');
        if (newPw) {
          kotPrintWindowRef.current = newPw;
          newPw.document.write(kotContent);
          newPw.document.close();
          newPw.focus();
          setTimeout(() => newPw.print(), 400);
        }
      }
    }, printDelay);
    return () => clearTimeout(timer);
  }, [orderSuccess?.kotData]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-print Bill when billing completes
  // Prints if: user clicked "Bill & Print" button (checks autoPrintOnBillAndPrint flag)
  //        OR: autoPrintOnCompleteBilling setting is ON (auto-print on every Complete Billing)
  useEffect(() => {
    if (!showInvoicePermanently || !invoice || typeof window === 'undefined') return;
    // NOTE: bills are NOT routed by multi-terminal ownership — they print as today (a bill
    // prints where it's settled). Only kitchen tickets (KOT) use multi-terminal ownership.

    const isNative = supportsNativeAutoPrint();
    const isRNWebView = typeof window !== 'undefined' && !!window.ReactNativeWebView;
    const buttonPrintRequested = window.__autoPrintBill;
    // autoPrintOnCompleteBilling = web/Electron/Tauri flag (from admin settings)
    // autoPrintOnBilling = dine-app native flag (from native PrintSettings)
    // Only check autoPrintOnBilling when inside React Native WebView (dine-app).
    const autoPrintEnabled = !!printSettings?.autoPrintOnCompleteBilling
      || (isRNWebView && !!printSettings?.autoPrintOnBilling);

    // On native (Tauri): Bill & Print button respects its own flag
    // On web: Bill & Print always prints (no flag control)
    const billAndPrintAllowed = isNative ? (printSettings?.autoPrintOnBillAndPrint !== false) : true;
    const shouldPrint = (buttonPrintRequested && billAndPrintAllowed) || autoPrintEnabled;

    console.log('[OrderSummary] Bill print effect fired:', { isNative, buttonPrintRequested, autoPrintEnabled, billAndPrintAllowed, invoiceId: invoice?.id });

    // Kenya KRA eTIMS: when live, fiscalise this completed bill against the local VSCU and print
    // ONE combined receipt (bill + KRA block/QR) instead of the plain bill below. This is the
    // single chokepoint — it fires the same on every screen that renders OrderSummary. If the
    // store opted into the per-bill prompt, ask "Send to KRA?" first; else auto-send. Guarded to
    // fiscalise once per order. Non-Kenya / web (no VSCU) → etimsActive false → normal print.
    if (etimsActive) {
      const etimsOrderId = invoice?.orderId || invoice?.id;
      if (etimsOrderId) {
        window.__autoPrintBill = false;
        if (etimsHandledRef.current !== etimsOrderId) {
          etimsHandledRef.current = etimsOrderId;
          if (etimsAskPerBill) {
            if (typeof window !== 'undefined') window.__etimsPromptPending = true; // lock waits for the answer
            setKraPrompt({ orderId: etimsOrderId });
          } else {
            runEtims(etimsOrderId, true);
          }
        }
        return; // eTIMS owns the print for this bill
      }
      // etimsActive but no order id (unexpected) → fall through to the normal bill print as a safety net.
    }

    if (!shouldPrint) {
      window.__autoPrintBill = false;
      return;
    }

    window.__autoPrintBill = false;
    const timer = setTimeout(() => {
        if (!invoice) return;
        // Skip if AutoPrint (useAutoPrint) already printed this bill via Firebase event
        const localOrderId = invoice?.id || invoice?.orderId;
        if (localOrderId && typeof window !== 'undefined' && window.__lastLocalPrintedBill === localOrderId) {
          console.log('[OrderSummary] Bill print skipped — already printed by AutoPrint:', localOrderId);
          return;
        }
        const currencySymbol = getCurrencySymbol();

        // Build bill labels from i18n
        const billLabels = billPrintLabels();

        const invoiceData = {
          ...invoice,
          items: invoice?.items || orderSuccess?.kotData?.items || [],
          currencySymbol,
          // Reason typed with the discount — named on a complimentary bill (printSettings.complimentaryTag)
          discountReason: invoice?.discountReason || (discountReason || '').trim() || '',
        };

        // Split Bill: print one receipt per guest
        if (invoiceData.splitBill && invoiceData.splitBill.splits && invoiceData.splitBill.splits.length >= 2) {
          const splitCount = invoiceData.splitBill.splits.length;
          const allHtmlParts = [];
          for (let si = 0; si < splitCount; si++) {
            const guestInvoice = buildSplitInvoice(invoiceData, si);
            if (guestInvoice) {
              allHtmlParts.push(generateBillHTML(guestInvoice, printSettings || {}, billLabels));
            }
          }
          if (supportsNativeAutoPrint()) {
            const localOrderId = invoice?.id || invoice?.orderId;
            if (localOrderId) {
              window.__lastLocalPrintedBill = localOrderId;
              window.__lastLocalPrintedTokens = localOrderId;
            }
            allHtmlParts.forEach((html, i) => {
              setTimeout(() => printDocument({ html, type: 'bill', orderId: invoice?.id || invoice?.orderId, restaurantId, printSettings: printSettings || {}, orderData: invoiceData }), i * 600);
            });
            printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: splitCount * 600 + 900 });
          } else {
            // Web: combine all guest bills into one window with page breaks
            const combined = allHtmlParts.join('<div style="page-break-before:always;"></div>');
            const win = window.open('', '_blank', 'width=800,height=600');
            if (win) {
              invoicePrintWindowRef.current = win;
              win.document.write(combined);
              win.document.close();
              win.focus();
              setTimeout(() => {
                win.print();
                printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: 900 });
              }, 500);
            }
          }
        } else {
          // Normal single bill print
          const invoiceContent = generateBillHTML(invoiceData, printSettings || {}, billLabels);

          // Native (Tauri/Capacitor): use native print bridge — works offline
          if (supportsNativeAutoPrint()) {
            // Track printed order BEFORE printing to prevent duplicate from Pusher auto-print
            const localOrderId = invoice?.id || invoice?.orderId;
            if (localOrderId) {
              window.__lastLocalPrintedBill = localOrderId;
              window.__lastLocalPrintedTokens = localOrderId;
            }
            printDocument({ html: invoiceContent, type: 'bill', orderId: invoice?.id || invoice?.orderId, restaurantId, printSettings: printSettings || {}, orderData: invoiceData });
            // Print food court tokens after bill on native (each token = separate print job with auto-cut)
            printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: 900 });
          } else {
            // Web: window.open + print dialog
            const win = window.open('', '_blank', 'width=800,height=600');
            if (win) {
              invoicePrintWindowRef.current = win;
              win.document.write(invoiceContent);
              win.document.close();
              win.focus();
              setTimeout(() => {
                win.print();
                printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: 900 });
              }, 500);
            }
          }
        }
      }, 800);
      return () => clearTimeout(timer);
  }, [showInvoicePermanently, invoice]); // eslint-disable-line react-hooks/exhaustive-deps

  // Send bill on WhatsApp (via API)
  const autoWhatsAppBill = !!billingSettings?.whatsappBillingEnabled && !!(invoice?.customerPhone || invoice?.customerMobile || customerMobile);
  const handleSendBillWhatsApp = async () => {
    if (!restaurantId || !invoice) return;
    const phone = invoice?.customerPhone || invoice?.customerMobile || customerMobile;
    if (!phone) {
      alert('Customer phone number not available. Add customer phone to send bill on WhatsApp.');
      return;
    }
    setWaSending(true);
    try {
      const res = await apiClient.sendBillOnWhatsApp(restaurantId, {
        customerPhone: phone,
        customerName: invoice?.customerName || customerName || '',
        amount: invoice?.grandTotal ?? grandTotal ?? 0,
        orderId: invoice?.dailyOrderId || invoice?.orderId || '',
        restaurantName: invoice?.restaurantName || restaurantName || '',
      });
      if (res?.success) {
        setWaSent(true);
      } else {
        alert(res?.error || 'Failed to send bill on WhatsApp');
      }
    } catch (err) {
      alert(err?.error || err?.message || 'Failed to send bill on WhatsApp');
    } finally {
      setWaSending(false);
    }
  };

  const printPreviewedFoodCourtTokens = () => {
    if (!foodCourtTokenPreview?.tokens?.length) return;
    const html = buildTokenSlipsDocumentHTML(foodCourtTokenPreview.tokens, printSettings || {});
    printHtmlInHiddenFrame(html).catch((err) => {
      console.error('Food court token preview print failed:', err);
      alert('Token preview could not be printed.');
    });
  };

  const tokenSlipPalette = [
    { bg: '#fef2f2', fg: '#b91c1c', border: '#fecaca', icon: FaTag },
    { bg: '#eff6ff', fg: '#1d4ed8', border: '#bfdbfe', icon: FaUtensils },
    { bg: '#f0fdf4', fg: '#15803d', border: '#bbf7d0', icon: FaConciergeBell },
    { bg: '#fff7ed', fg: '#c2410c', border: '#fed7aa', icon: FaPrint },
    { bg: '#f5f3ff', fg: '#6d28d9', border: '#ddd6fe', icon: FaCreditCard },
    { bg: '#ecfeff', fg: '#0e7490', border: '#a5f3fc', icon: FaShoppingCart },
  ];

  const getTokenSlipTheme = (index) => tokenSlipPalette[index % tokenSlipPalette.length];

  // Check if mobile
  useEffect(() => {
    const checkMobile = () => {
      const w = window.innerWidth;
      setIsMobile(w <= 768);
      setIsTablet(w > 768 && w <= 1180);
    };
    
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // WhatsApp-OTP gate for manual discounts (Admin → Tax → Discount Settings). Owner/admin are the
  // approvers and never need a code. While a discount is awaiting its code it counts as 0 everywhere
  // (totals, tax, every order button and the order payload), so it can't reach an order unapproved.
  const _discOtpSettings = taxSettings?.discountSettings || {};
  const _discOtpRole = String(userRole || '').toLowerCase().trim();
  const discountOtpRequired = _discOtpSettings.enabled === true &&
    _discOtpSettings.allowManualDiscount !== false &&
    _discOtpSettings.requireOtpApproval === true &&
    _discOtpRole !== 'owner' && _discOtpRole !== 'admin';
  const manualDiscountKey = `${manualDiscountTypeState}:${parseFloat(manualDiscountValue) || 0}`;
  const manualDiscountPendingOtp = discountOtpRequired &&
    (parseFloat(manualDiscountValue) || 0) > 0 &&
    discountOtpApprovedKey !== manualDiscountKey;

  // Staff perks (Admin → Billing → Staff perks): a staff member's own order gets their free items
  // and % off. The server works the amount out (quote) and checks it again when the order is saved;
  // it goes on the order as the manual discount (type 'staff_perk').
  const [staffPerkQuote, setStaffPerkQuote] = useState(null);
  const [staffPerkMsg, setStaffPerkMsg] = useState('');
  const [showStaffPicker, setShowStaffPicker] = useState(false);
  const [staffSearch, setStaffSearch] = useState('');
  const staffPerkRestoredFor = useRef(null);
  useEffect(() => {
    if (!staffPerkSupported || !restaurantId) { setStaffPerkCfg(null); return; }
    let live = true;
    apiClient.getStaffPerks(restaurantId)
      .then(r => { if (live) setStaffPerkCfg(r?.settings?.enabled ? { settings: r.settings, staff: r.staff || [] } : null); })
      .catch(() => { if (live) setStaffPerkCfg(null); });
    return () => { live = false; };
  }, [staffPerkSupported, restaurantId]);
  // An order billed with a staff perk keeps it when it is opened again.
  useEffect(() => {
    const oid = currentOrder?.id || currentOrder?.orderId || null;
    if (!oid || !cart.length || staffPerkRestoredFor.current === oid) return;
    staffPerkRestoredFor.current = oid;
    const sp = currentOrder?.staffPerk;
    if (sp?.staffId) setStaffPerk({ staffId: sp.staffId, staffName: sp.staffName || 'Staff' });
  }, [currentOrder, cart.length]);
  useEffect(() => {
    if (cart.length === 0) { setStaffPerk(null); setStaffPerkQuote(null); setStaffPerkMsg(''); staffPerkRestoredFor.current = null; }
  }, [cart.length]);
  const staffPerkLines = useMemo(() => cart.map(ci => ({
    menuItemId: ci.id, name: ci.name, quantity: ci.quantity || 1,
    total: Math.round(getItemUnitPrice(ci) * lineQtyFactor(ci) * 100) / 100,
    selectedVariant: ci.selectedVariant?.name ? { name: ci.selectedVariant.name } : null,
    ...(ci.noteLine ? { noteLine: true } : {}), ...(ci.isVoided ? { isVoided: true } : {}),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [cart, getItemUnitPrice]);
  useEffect(() => {
    if (!staffPerk?.staffId || !restaurantId || !staffPerkLines.length) { setStaffPerkQuote(null); return; }
    let live = true;
    const t = setTimeout(() => {
      apiClient.quoteStaffPerk(restaurantId, { staffId: staffPerk.staffId, items: staffPerkLines, orderId: currentOrder?.id || currentOrder?.orderId || null })
        .then(r => { if (live) { setStaffPerkQuote(r?.quote || null); setStaffPerkMsg(''); } })
        .catch(e => { if (live) { setStaffPerkQuote(null); setStaffPerkMsg(e?.message || 'Could not work out the staff discount'); } });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [staffPerk?.staffId, staffPerkLines, restaurantId, currentOrder?.id, currentOrder?.orderId]);
  const pickStaffPerk = (st) => {
    setShowStaffPicker(false); setStaffSearch('');
    if (!st) { setStaffPerk(null); setStaffPerkQuote(null); setStaffPerkMsg(''); return; }
    setManualDiscountValue(''); setDiscountReason('');
    setStaffPerk({ staffId: st.id, staffName: st.name });
    // A staff order is not a customer's order: drop any customer typed in (no loyalty/wallet/CRM on it).
    onCustomerMobileChange?.(''); onCustomerNameChange?.('');
    setUseWallet(false); setWalletRedeemAmount(''); setRedeemLoyaltyPoints(0); setSliderLocalValue(0);
    prevCustomerId.current = null;
    clearCustomer();
  };
  // "Free: Masala Chai · 40% off: -₹64 · free left today: 0" for the staff-order card.
  const staffPerkSummaryText = () => {
    if (staffPerkMsg) return staffPerkMsg;
    const q = staffPerkQuote;
    if (!q) return 'Working out staff discount…';
    const freeNames = q.lines.filter(l => l.freeUnits > 0).map(l => `${l.freeUnits > 1 ? `${l.freeUnits}× ` : ''}${l.name}${l.size ? ` (${l.size})` : ''}`);
    const parts = [];
    if (freeNames.length) parts.push(`Free: ${freeNames.join(', ')}`);
    if (q.percentValue > 0) parts.push(`${q.percent}% off: -${formatCurrency(q.percentValue)}`);
    if (!parts.length) parts.push('No staff discount on these items');
    const tail = q.freeBlockedNoClockIn ? ' · no free item: not clocked in today'
      : q.freePerDay > 0 ? ` · free left today: ${q.freeLeftAfter}` : '';
    return `${parts.join(' · ')}${tail}`;
  };

  // Manual discount as entered (before the OTP gate) — used only for the pending display + approval request.
  const getRawManualDiscountAmount = useCallback(() => {
    const val = parseFloat(manualDiscountValue) || 0;
    const subtotal = getTotalAmount();
    if (manualDiscountTypeState === 'percentage') {
      return Math.round((subtotal * val / 100) * 100) / 100;
    }
    return Math.round(Math.min(val, subtotal) * 100) / 100;
  }, [manualDiscountValue, manualDiscountTypeState, getTotalAmount]);

  // Calculate manual discount amount (must be defined before calculateTax which depends on it)
  const getManualDiscountAmount = useCallback(() => {
    if (staffPerk) return staffPerkQuote ? Math.round(Math.min(staffPerkQuote.total, getTotalAmount()) * 100) / 100 : 0;
    if (manualDiscountPendingOtp) return 0;
    return getRawManualDiscountAmount();
  }, [manualDiscountPendingOtp, getRawManualDiscountAmount, staffPerk, staffPerkQuote, getTotalAmount]);

  // A verified approval belongs to the current cart only — clear it once the cart is emptied
  // (order placed / billed / cleared) so the next order needs its own code.
  useEffect(() => {
    if (cart.length === 0) setDiscountOtpApprovedKey(null);
  }, [cart.length]);

  // Loyalty discount calculation — points / redemptionRate = discount amount
  // redemptionRate=1 → 1pt=₹1, redemptionRate=10 → 10pts=₹1, redemptionRate=100 → 100pts=₹1
  const getLoyaltyDiscountAmount = useCallback(() => {
    if (!loyaltySettings?.enabled || !redeemLoyaltyPoints || redeemLoyaltyPoints <= 0) return 0;
    const redemptionRate = Math.max(1, Number(loyaltySettings.redemptionRate) || 1);
    return Math.round((redeemLoyaltyPoints / redemptionRate) * 100) / 100;
  }, [redeemLoyaltyPoints, loyaltySettings]);

  // Effective offer discount: use the offer engine's computed value once re-selection is complete,
  // otherwise fall back to the saved order's offer discount while offers are still loading/re-selecting.
  // This prevents the billing total from showing a partial discount (e.g., auto-applied generic offer
  // of ₹23 when saved order had ₹58 from generic + customer-specific offers combined).
  const effectiveOfferDiscount = staffBlocksOffers ? 0 : offersPreFilled.current
    ? offerDiscount
    : (currentOrder?.offerDiscount > 0 ? currentOrder.offerDiscount : offerDiscount);

  // Loyalty points to earn on this order
  const getLoyaltyPointsToEarn = useCallback(() => {
    if (!loyaltySettings?.enabled) return 0;
    const earnPerAmount = loyaltySettings.earnPerAmount || 100;
    const pointsRate = loyaltySettings.pointsEarned || 4;
    const subtotal = getTotalAmount();
    const discTotal = effectiveOfferDiscount + getManualDiscountAmount();
    const loyaltyDisc = getLoyaltyDiscountAmount();
    // If redeeming and not allowed to earn, return 0
    if (redeemLoyaltyPoints > 0 && !loyaltySettings.earnPointsOnRedemption) return 0;
    const eligibleAmount = loyaltySettings.earnOnFullAmount
      ? Math.max(0, subtotal - discTotal)
      : Math.max(0, subtotal - discTotal - loyaltyDisc);
    return Math.floor(eligibleAmount / earnPerAmount) * pointsRate;
  }, [loyaltySettings, getTotalAmount, effectiveOfferDiscount, getManualDiscountAmount, getLoyaltyDiscountAmount, redeemLoyaltyPoints]);

  // Coupon discount
  const getCouponDiscountAmount = () => appliedCoupon?.discountAmount || 0;

  // Total discount for display
  const totalDiscountAmount = effectiveOfferDiscount + getManualDiscountAmount() + getLoyaltyDiscountAmount() + getCouponDiscountAmount();

  // Discount settings from taxSettings
  const discountSettings = taxSettings?.discountSettings || {};
  const discountEnabled = discountSettings.enabled || false;
  const _normUserRole = String(userRole || '').toLowerCase().trim();
  const canEditManualDiscount = discountEnabled &&
    discountSettings.allowManualDiscount !== false &&
    (discountSettings.manualDiscountRoles || ['owner'])
      .map((r) => String(r).toLowerCase().trim())
      .includes(_normUserRole);

  // Check if current user role is allowed for a billing feature
  // Empty/missing roles array = all roles allowed (backward compatible)
  const isRoleAllowed = useCallback((rolesArray) => {
    // Owner/admin ALWAYS keep access — they configure these restrictions and must never lock
    // themselves out (consistent with canPerform). Default is unchanged: no roles set = all allowed.
    const role = userRole?.toLowerCase();
    if (role === 'owner' || role === 'admin') return true;
    if (!rolesArray || rolesArray.length === 0) return true;
    // Compare ignoring case / extra spaces — lists can hold custom roles as typed ('Dosai Master').
    const key = (r) => String(r || '').trim().replace(/\s+/g, ' ').toLowerCase();
    return rolesArray.some(r => key(r) === key(role));
  }, [userRole]);

  // Variant (size) lines are priced from the menu variant by the server — an edited price there
  // would be ignored and the bill would differ, so their price is not editable.
  const canEditLinePrice = (line) => !!(posSettings.allowPriceEdit && isRoleAllowed(billingSettings?.priceEditRoles) && line?.selectedVariant?.price == null);

  // Coupon helpers
  const couponsEnabled = offerSettings?.couponsEnabled === true;

  const handleApplyCoupon = async (code) => {
    if (!code?.trim()) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const res = await apiClient.validateCoupon(restaurantId, code.trim(), customerMobile || '', getTotalAmount());
      if (res.valid) {
        // Stacking check
        if (!offerSettings?.allowCouponsWithOffers && effectiveOfferDiscount > 0) {
          setCouponError('Remove offers to use a coupon');
          setCouponLoading(false);
          return;
        }
        setAppliedCoupon({ ...res.coupon, discountAmount: res.discountAmount });
        setCouponCode('');
        setCouponError('');
      } else {
        setCouponError(res.reason || 'Invalid coupon');
      }
    } catch (err) {
      setCouponError('Failed to validate coupon');
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponError('');
  };

  // Fetch customer coupons when customer phone is set
  useEffect(() => {
    if (!couponsEnabled || !customerMobile || lookupStatus !== 'found') {
      setCustomerCoupons([]);
      return;
    }
    apiClient.getCustomerCoupons(restaurantId, customerMobile)
      .then(res => setCustomerCoupons(res.coupons || []))
      .catch(() => setCustomerCoupons([]));
  }, [couponsEnabled, customerMobile, lookupStatus, restaurantId]);

  // Determine if an item's price includes tax (inclusive pricing) — shared engine (= backend).
  const isItemTaxInclusive = useCallback((item, settings) => engineIsItemTaxInclusive(withMenuTaxFields(item), settings), [withMenuTaxFields]);

  // Resolve which taxes apply to a given item (per-item > category > restaurant default) —
  // shared engine, identical to the backend resolveTaxesForItem.
  const resolveTaxesForItem = useCallback((item, settings, categories) => engineResolveTaxesForItem(withMenuTaxFields(item), settings, categories), [withMenuTaxFields]);

  // Per-item tax-inclusive split (base "MRP" + tax) — used on the cart line, the
  // bill and order history so all three show identical numbers. Returns null
  // unless the item is tax-INCLUSIVE with a positive rate. base + tax === lineTotal.
  const getItemTaxSplit = (cartItem) => {
    if (!taxSettings?.enabled) return null;
    if (!isItemTaxInclusive(cartItem, taxSettings)) return null;
    const taxes = resolveTaxesForItem(cartItem, taxSettings, restaurantCategories)
      .filter(tax => taxAppliesToOrderType(tax, orderType));
    const rate = totalRate(taxes);
    if (rate <= 0) return null;
    const lineTotal = getItemUnitPrice(cartItem) * lineQtyFactor(cartItem);
    const label = taxes.map(t => t.name).filter(Boolean).join(' + ') || 'Tax';
    return { ...inclusiveSplit(lineTotal, rate), lineTotal, label };
  };

  const calculateTax = useCallback(() => {
    // Tax calculation started
    if (cart.length === 0 || !restaurantId) {
      setTaxBreakdown([]);
      setTotalTax(0);
      setAdditionalChargesInfo(NO_ADDITIONAL_CHARGES);
      setGrandTotal(getTotalAmount());
      return;
    }

    const subtotal = getTotalAmount();
    // Apply discounts before tax (offers + manual + loyalty + coupon)
    const loyaltyDiscAmt = getLoyaltyDiscountAmount();
    const couponDiscAmt = getCouponDiscountAmount();
    const discTotal = effectiveOfferDiscount + getManualDiscountAmount() + loyaltyDiscAmt + couponDiscAmt;
    // Area surcharge is part of the server's subtotal (preTaxTotal = items + surcharge − discounts).
    const discountedAmt = Math.max(0, subtotal + areaCharge - discTotal);

    // Service charge (after discounts, before tax)
    const sc = calcServiceCharge(discountedAmt);
    setServiceChargeAmount(sc);

    // Additional charges (packaging, container, …) — same resolver + base (post-discount
    // pre-tax subtotal) as the server, which adds them to every POS order. Taxable charges with
    // no own rate are folded into the item tax base (like service charge); charges with their own
    // rate add their own tax lines on top. Inert unless taxSettings.additionalCharges is set.
    const addl = resolveAdditionalCharges(taxSettings, orderType, discountedAmt);
    setAdditionalChargesInfo(addl);

    // Use cached tax settings instead of calling API
    if (!taxSettings?.enabled) {
      // Tax not enabled — no item tax (charge taxes with their own rate still apply, as on the server)
      setTaxBreakdown(addl.taxLines);
      setTotalTax(addl.ownTaxTotal);
      const afterTax = discountedAmt + sc + addl.total + addl.ownTaxTotal;
      const withTip = afterTax + tipAmount;
      const ro = calcRoundOff(withTip);
      setRoundOffAmount(ro);
      setGrandTotal(withTip + ro);
      return;
    }

    // Item tax — ALWAYS the shared engine, an exact mirror of the backend calculatePerItemTax
    // (discount spread only over discountApplicable items, SC + folded charges spread by
    // post-discount amount, order-type gating, inclusive back-calculation, defaultTaxRate when
    // `taxes` is empty). The old whole-order "flat" shortcut differed from the server when the
    // discount exceeded the discountable items' subtotal, so it is gone. Weighed lines use their
    // weight (same as getTotalAmount), not the quantity.
    const lines = cart.map(ci => {
      const unit = getItemUnitPrice(ci);
      const factor = lineQtyFactor(ci);
      return { ...withMenuTaxFields(ci), price: unit, quantity: factor, total: unit * factor };
    });
    const r = engineCalculatePerItemTax(lines, taxSettings, restaurantCategories, discTotal, sc + addl.foldTaxableTotal + areaCharge, orderType);
    // The server names the defaultTaxRate line 'Tax'; show the restaurant's own label instead.
    const usesDefaultRate = !(Array.isArray(taxSettings.taxes) && taxSettings.taxes.length > 0);
    let calculatedTaxes = r.taxBreakdown.map(t => (usesDefaultRate && t.name === 'Tax' && defaultTaxName ? { ...t, name: defaultTaxName } : t));
    let totalTaxAmount = r.totalTaxAmount;

    // On-top charge taxes (their own rate) — added to the breakdown exactly like the server.
    if (addl.taxLines.length > 0) {
      calculatedTaxes = [...calculatedTaxes, ...addl.taxLines];
      totalTaxAmount = Math.round((totalTaxAmount + addl.ownTaxTotal) * 100) / 100;
    }

    // Tax calculation complete
    setTaxBreakdown(calculatedTaxes);
    setTotalTax(totalTaxAmount);

    // After tax, add tip and round-off — only add exclusive tax (inclusive is already in discountedAmt)
    // Exactly the server's figure: the engine's exclusive tax (rounded once, on the raw sum — not
    // the sum of the rounded lines, which could differ by a cent) + the charges' own tax.
    const exclusiveTax = r.exclusiveTaxAmount + addl.ownTaxTotal;
    const afterTax = discountedAmt + sc + addl.total + Math.round(exclusiveTax * 100) / 100;
    const withTip = afterTax + tipAmount;
    const ro = calcRoundOff(withTip);
    setRoundOffAmount(ro);
    setGrandTotal(withTip + ro);

  }, [cart, restaurantId, getTotalAmount, taxSettings, orderType, effectiveOfferDiscount, getManualDiscountAmount, getLoyaltyDiscountAmount, appliedCoupon, tipAmount, calcServiceCharge, calcRoundOff, resolveTaxesForItem, isItemTaxInclusive, restaurantCategories, getItemUnitPrice, withMenuTaxFields, areaCharge, defaultTaxName, setTaxBreakdown, setAdditionalChargesInfo]);
  
  // Flag that pre-fill is needed when entering edit mode (prevents amount flicker)
  // Must run BEFORE the tax calculation useLayoutEffect to prevent wrong totals
  // Uses ref for synchronous cross-hook visibility (useState batches and can cancel out)
  useLayoutEffect(() => {
    if (currentOrder && !editPreFilled.current) {
      editPreFillPendingRef.current = true;
      setEditPreFillPending(true);
    }
  }, [currentOrder]);

  // Calculate tax when cart changes — useLayoutEffect ensures billing totals
  // are recalculated synchronously before paint, preventing stale grandTotal
  // when offerDiscount changes (avoids showing discount but wrong total)
  // IMPORTANT: Check the REF (not state) because useState updates are batched
  // and not visible to other hooks in the same render cycle
  useLayoutEffect(() => {
    if (editPreFillPendingRef.current) return; // Wait for pre-fill to complete before calculating
    if (cart.length > 0 && restaurantId && taxSettings) {
      calculateTax();
    } else {
      setTaxBreakdown([]);
      setTotalTax(0);
      setGrandTotal(getTotalAmount());
    }
  }, [calculateTax, cart, restaurantId, getTotalAmount, taxSettings, effectiveOfferDiscount, manualDiscountValue, manualDiscountTypeState, redeemLoyaltyPoints, tipAmount, billingSettings, appliedCoupon, editPreFillPending]);

  // Pre-populate special instructions when editing an existing order
  useEffect(() => {
    if (currentOrder?.specialInstructions) {
      setSpecialInstructions(currentOrder.specialInstructions);
    }
  }, [currentOrder]);

  // Pre-populate loyalty redemption from saved order (e.g., billing modal from order history)
  useEffect(() => {
    if (loyaltyPreFilled.current) return;
    const savedRedeemed = currentOrder?.loyaltyPointsRedeemed || currentOrder?.redeemLoyaltyPoints || 0;
    if (savedRedeemed > 0 && customerData?.loyaltyPoints > 0) {
      // Only pre-fill if customer has enough points and order had redemption
      const pointsToSet = Math.min(savedRedeemed, customerData.loyaltyPoints);
      setRedeemLoyaltyPoints(pointsToSet);
      setSliderLocalValue(pointsToSet);
      loyaltyPreFilled.current = true;
    }
  }, [currentOrder, customerData]);

  // Pre-populate service charge and manual discount when editing an existing order
  // Uses useLayoutEffect so values are set synchronously BEFORE tax calculation re-triggers,
  // preventing the flash of wrong totals (e.g. showing ₹207 before settling to ₹184)
  useLayoutEffect(() => {
    if (editPreFilled.current) return;
    if (!currentOrder || cart?.length === 0) return;

    // Service charge toggle state
    if (currentOrder.serviceChargeEnabled === true) {
      setServiceChargeOverride(true);
    } else if (currentOrder.serviceChargeEnabled === false) {
      setServiceChargeOverride(false);
    } else if (billingSettings.serviceChargeEnabled && (!currentOrder.serviceChargeAmount || currentOrder.serviceChargeAmount <= 0)) {
      // Backward compat: SC is globally enabled but order had no SC amount → was explicitly off
      setServiceChargeOverride(false);
    }

    // Service charge rate override (only set if order rate differs from current global rate)
    if (currentOrder.serviceChargeRate != null && currentOrder.serviceChargeRate > 0 && billingSettings.serviceChargeRate != null && currentOrder.serviceChargeRate !== billingSettings.serviceChargeRate) {
      setServiceChargeRateOverride(currentOrder.serviceChargeRate);
    }

    // Manual discount
    if (currentOrder.manualDiscountValue != null && currentOrder.manualDiscountValue > 0) {
      setManualDiscountValue(String(currentOrder.manualDiscountValue));
      setManualDiscountTypeState(currentOrder.manualDiscountType || 'flat');
      // Already saved on this order → keep it applied (don't ask for a new OTP just to reopen it).
      setDiscountOtpApprovedKey(`${currentOrder.manualDiscountType || 'flat'}:${parseFloat(currentOrder.manualDiscountValue) || 0}`);
    } else if (currentOrder.manualDiscount > 0) {
      // Backward compat: old orders only have the computed amount, restore as flat
      setManualDiscountValue(String(currentOrder.manualDiscount));
      setManualDiscountTypeState(currentOrder.manualDiscountType || 'flat');
      setDiscountOtpApprovedKey(`${currentOrder.manualDiscountType || 'flat'}:${parseFloat(currentOrder.manualDiscount) || 0}`);
    }
    if (currentOrder.discountReason) {
      setDiscountReason(currentOrder.discountReason);
    }

    // Coupon code - restore if one was applied (re-validation happens on next apply)
    if (currentOrder.couponCode && !appliedCoupon) {
      setCouponCode(currentOrder.couponCode);
      // Restore as applied coupon so the discount shows immediately
      if (currentOrder.couponDiscount > 0) {
        setAppliedCoupon({
          id: currentOrder.couponId || null,
          code: currentOrder.couponCode,
          discountAmount: currentOrder.couponDiscount,
        });
      }
    }

    // Tip - restore for both edit mode and billing mode
    if (currentOrder.tipAmount > 0) {
      setTipAmount(currentOrder.tipAmount);
      if (currentOrder.tipPercentage) setTipPercentage(currentOrder.tipPercentage);
    }

    // Wallet redemption — restore so an edited bill keeps the wallet discount.
    // Without this the redemption is dropped, the total rises, and the save
    // erases the redemption (over-billing the customer). The reset effect is
    // guarded to not wipe this while the customer lookup resolves.
    if (Number(currentOrder.walletRedeemAmount) > 0) {
      setUseWallet(true);
      setWalletRedeemAmount(String(currentOrder.walletRedeemAmount));
      walletAutoAmountRef.current = Number(currentOrder.walletRedeemAmount) >= (Number(currentOrder.finalAmount) || 0) - 0.01;
    }

    // Split payments — restore if order was completed with split settlement
    if (currentOrder.splitPayments && Array.isArray(currentOrder.splitPayments) && currentOrder.splitPayments.length >= 2) {
      setSplitPayments(currentOrder.splitPayments.map(sp => ({
        method: sp.method || 'cash',
        amount: sp.amount != null ? String(sp.amount) : ''
      })));
      setActiveBillingPanel('split');
    }

    // Cash received — restore tendered amount
    if (currentOrder.cashReceived > 0) {
      setCashReceived(String(currentOrder.cashReceived));
    }

    // Partial payment / full due (credit/khata) — restore
    if (currentOrder.fullDue) {
      setFullDueMode(true);
    } else if (currentOrder.partialPayAmount > 0) {
      setPartialPayAmount(String(currentOrder.partialPayAmount));
    }

    // Comp/void items — restore from saved compItems + voidItems arrays
    const restoredCompVoid = [];
    if (Array.isArray(currentOrder.compItems)) {
      currentOrder.compItems.forEach(ci => restoredCompVoid.push({ ...ci, type: 'comp' }));
    }
    if (Array.isArray(currentOrder.voidItems)) {
      currentOrder.voidItems.forEach(vi => restoredCompVoid.push({ ...vi, type: 'void' }));
    }
    if (restoredCompVoid.length > 0) {
      setCompVoidItems(restoredCompVoid);
    }

    // Delivery info - restore person name, phone, cash handed over, and address
    if (currentOrder.deliveryInfo) {
      setDeliveryInfo({
        personName: currentOrder.deliveryInfo.personName || '',
        personPhone: currentOrder.deliveryInfo.personPhone || '',
        cashHandedOver: currentOrder.deliveryInfo.cashHandedOver || false,
      });
    }
    if (currentOrder.deliveryAddress) {
      setDeliveryAddress(currentOrder.deliveryAddress);
    }

    // Split bill — restore the saved per-guest split so edit mode renders the same split
    // the cashier created (names, per-guest payment method, amounts, and item assignments).
    if (currentOrder.splitBill && currentOrder.splitBill.method && Array.isArray(currentOrder.splitBill.splits) && currentOrder.splitBill.splits.length >= 2) {
      const sb = currentOrder.splitBill;
      const names = {}; const methods = {}; const amounts = {}; const assignments = {};
      const usedCartIdx = new Set();
      let maxIdx = 1;
      sb.splits.forEach((s, order) => {
        const gi = typeof s.guestIndex === 'number' ? s.guestIndex : order;
        if (gi > maxIdx) maxIdx = gi;
        if (s.guestName || s.guestLabel) names[gi] = s.guestName || s.guestLabel;
        methods[gi] = s.paymentMethod || 'cash';
        if (sb.method === 'by-amount') amounts[gi] = s.totalAmount != null ? String(s.totalAmount) : '';
        if (sb.method === 'by-item' && Array.isArray(s.items)) {
          s.items.forEach(si => {
            const idx = (cart || []).findIndex((c, ci) => !usedCartIdx.has(ci) && c.name === si.name);
            if (idx >= 0) { assignments[idx] = gi; usedCartIdx.add(idx); }
          });
        }
      });
      setSplitBillMode(sb.method);
      setSplitBillGuests(Math.max(2, maxIdx + 1));
      setSplitBillGuestNames(names);
      setSplitBillPaymentMethods(methods);
      if (sb.method === 'by-amount') setSplitBillAmounts(amounts);
      if (sb.method === 'by-item') setSplitBillItemAssignments(assignments);
      setActiveBillingPanel('splitBill');
    }

    editPreFilled.current = true;
    editPreFillPendingRef.current = false;
    // Do NOT call setEditPreFillPending(false) here — the setState(true) from hook 1 must
    // survive batching to trigger a re-render. A separate useEffect clears it after re-render.
  }, [currentOrder, cart?.length, billingSettings.serviceChargeRate, billingSettings.serviceChargeEnabled]);

  // Clear the editPreFillPending state after pre-fill completes and re-render settles.
  // This must be a separate useEffect (not useLayoutEffect) so it runs AFTER the tax
  // calculation layout effect has already re-run with the correct pre-filled values.
  useEffect(() => {
    if (editPreFillPending && editPreFilled.current) {
      setEditPreFillPending(false);
    }
  }, [editPreFillPending]);

  // Re-select previously applied offers in edit mode (runs after offer engine loads offers)
  // Must override any auto-applied offers — the saved order's offer selection takes priority.
  // Tracks which offer IDs have been re-selected so it can re-run when customer-specific
  // offers become available (customerGroupIds loads async → applicableOffers updates).
  useEffect(() => {
    if (!currentOrder || cart?.length === 0) return;
    if (!applicableOffers || applicableOffers.length === 0) return;

    // Get previously applied offer IDs from the order
    const prevOfferIds = currentOrder.offerIds || (currentOrder.appliedOffer ? [currentOrder.appliedOffer.id || currentOrder.appliedOffer._id] : []);
    if (prevOfferIds.length === 0) {
      offersPreFilled.current = true;
      return;
    }

    // Only re-select offers that are still applicable (validated by the offer engine)
    const stillApplicable = prevOfferIds.filter(oid =>
      applicableOffers.some(o => (o.id || o._id) === oid)
    );

    if (stillApplicable.length === 0) {
      // No saved offers found — might be waiting for customer groups to load.
      // Finalize if: no customer data, OR customer groups have already loaded
      // (meaning applicableOffers is complete and saved offers are truly gone)
      if (!customerData || customerOfferGroups?.length > 0 || !currentOrder.customerId) {
        offersPreFilled.current = true;
      }
      return;
    }

    // Check if we've already re-selected exactly these offers (avoid re-running)
    const prevReselected = offersReselectedIds.current;
    if (prevReselected && stillApplicable.length === prevReselected.length &&
        stillApplicable.every(id => prevReselected.includes(id))) {
      return; // Already re-selected these exact offers
    }

    if (offerSettings.allowMultipleOffers) {
      // Multi-offer mode: the selection becomes exactly the saved offers that are still applicable
      // (auto-applied extras removed). Set directly — toggling here read a stale selection and could
      // switch OFF a saved offer that auto-apply had just turned on, so the bill lost its discount.
      selectOffers(stillApplicable);
    } else {
      // Single-offer mode: always re-select the saved offer (override auto-apply)
      // Use the best-matching saved offer (not just the first)
      setSelectedOfferId(stillApplicable[0]);
    }

    offersReselectedIds.current = [...stillApplicable];

    // Only finalize when all saved offers are accounted for
    if (stillApplicable.length >= prevOfferIds.length) {
      offersPreFilled.current = true;
    }
  }, [currentOrder, cart?.length, applicableOffers, offerSettings.allowMultipleOffers, customerOfferGroups?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Safety: finalize offersPreFilled after 3s even if customer groups never load
  // (prevents stale saved offerDiscount from being used indefinitely)
  useEffect(() => {
    if (!currentOrder || offersPreFilled.current) return;
    const timer = setTimeout(() => {
      if (!offersPreFilled.current) {
        offersPreFilled.current = true;
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [currentOrder]);

  // Voice Assistant Functions
  const fuzzyMatchMenuItems = (transcript, menuItems) => {
    if (!transcript || menuItems.length === 0) return [];
    
    const lowerTranscript = transcript.toLowerCase();
    const results = [];
    
    menuItems.forEach(item => {
      const itemName = item.name.toLowerCase();
      
      // Exact match
      if (itemName.includes(lowerTranscript) || lowerTranscript.includes(itemName)) {
        results.push({ item, confidence: 1.0, matchType: 'exact' });
        return;
      }
      
      // Partial word match
      const itemWords = itemName.split(' ');
      const transcriptWords = lowerTranscript.split(' ');
      
      let matchCount = 0;
      itemWords.forEach(word => {
        if (transcriptWords.some(tword => word.includes(tword) || tword.includes(word))) {
          matchCount++;
        }
      });
      
      if (matchCount > 0) {
        const confidence = matchCount / itemWords.length;
        if (confidence >= 0.5) {
          results.push({ item, confidence, matchType: 'partial' });
        }
      }
      
      // Category match
      if (item.category && item.category.toLowerCase().includes(lowerTranscript)) {
        results.push({ item, confidence: 0.7, matchType: 'category' });
      }
    });
    
    // Sort by confidence
    results.sort((a, b) => b.confidence - a.confidence);
    
    // Return top 3 matches
    return results.slice(0, 3);
  };
  
  const parseQuantity = (transcript) => {
    const quantityMatch = transcript.match(/\d+/);
    return quantityMatch ? parseInt(quantityMatch[0]) : 1;
  };
  
  const startVoiceListening = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      setVoiceError('Speech recognition not supported in this browser. Please use Chrome or Edge.');
      return;
    }
    
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';
    
    recognition.onstart = () => {
      setIsListening(true);
      setVoiceError('');
      setVoiceTranscript('');
    };
    
    recognition.onresult = async (event) => {
      const transcript = event.results[0][0].transcript;
      setVoiceTranscript(transcript);
      
      // Process the transcript
      await processVoiceCommand(transcript);
      
      recognition.stop();
      setIsListening(false);
    };
    
    recognition.onerror = (event) => {
      console.error('Speech recognition error:', event.error);
      setVoiceError(`Error: ${event.error}`);
      setIsListening(false);
      recognition.stop();
    };
    
    recognition.onend = () => {
      setIsListening(false);
    };
    
    recognition.start();
  };
  
  const processVoiceCommand = async (transcript) => {
    setVoiceProcessing(true);
    setVoiceError('');
    
    try {
      // If full ChatGPT mode is disabled, use local fuzzy matching first
      if (!useFullChatGPT) {
        const localMatches = fuzzyMatchMenuItems(transcript, menuItems);
        
        if (localMatches.length > 0 && localMatches[0].confidence >= 0.7) {
          // High confidence local match - add immediately
          const matchedItem = localMatches[0].item;
          const quantity = parseQuantity(transcript);
          
          setRecognizedItems([{
            id: matchedItem.id,
            name: matchedItem.name,
            price: matchedItem.price,
            quantity: quantity
          }]);
          setShowVoiceConfirm(true);
          setVoiceProcessing(false);
          return;
        }
      }
      
      // Use ChatGPT for low confidence or full ChatGPT mode
      const response = await apiClient.processVoiceOrder(transcript, restaurantId);
      
      if (response.items && response.items.length > 0) {
        setRecognizedItems(response.items);
        setShowVoiceConfirm(true);
      } else {
        setVoiceError('No items found. Please try again or check the menu.');
      }
    } catch (error) {
      console.error('Voice processing error:', error);
      setVoiceError(error.message || 'Failed to process voice command. Please try again.');
    } finally {
      setVoiceProcessing(false);
    }
  };
  
  const confirmVoiceOrder = () => {
    recognizedItems.forEach(item => {
      const existingItem = cart.find(cartItem => cartItem.id === item.id);
      
      if (existingItem) {
        onUpdateCartItemQuantity(existingItem.id, existingItem.quantity + item.quantity);
      } else {
        onAddToCart({
          id: item.id,
          name: item.name,
          price: item.price,
          quantity: item.quantity
        });
      }
    });
    
    setShowVoiceConfirm(false);
    setRecognizedItems([]);
    setVoiceTranscript('');
  };

  // Force recalculation when cart items change (for edit mode)
  // Uses a ref to always call the LATEST calculateTax (avoids stale closure in setTimeout
  // overwriting correct values calculated by the useLayoutEffect during pre-fill)
  const calculateTaxRef = useRef(calculateTax);
  calculateTaxRef.current = calculateTax;
  const cartKey = cart.map(item => `${item.id}-${item.quantity}-${Math.round((item.price || 0) * 100)}`).join(',');
  useEffect(() => {
    if (cart.length > 0) {
      // Cart items changed — force tax recalculation
      // Small delay to ensure cart state is fully updated
      setTimeout(() => {
        if (!editPreFillPendingRef.current) {
          calculateTaxRef.current();
        }
      }, 100);
    }
  }, [cartKey]); // eslint-disable-line react-hooks/exhaustive-deps
  
  // Debug logging
  // Debug logging removed for performance (ran on every render)

  // Helper function to check if order summary should be shown based on print settings
  const shouldShowOrderSummary = () => {
    if (!orderSuccess?.show) return false;

    // Master toggle: if disabled, never show success notifications
    if (printSettings?.showSuccessNotifications === false) return false;

    // Determine if this is a kitchen order or billing order
    const isKitchenOrder = orderSuccess?.message?.includes('placed') ||
                           orderSuccess?.message?.includes('Updated') ||
                           orderSuccess?.message?.includes('Kitchen');

    if (isKitchenOrder) {
      // For kitchen orders, check showKOTSummaryAfterOrder setting (default: true)
      return printSettings?.showKOTSummaryAfterOrder !== false;
    } else {
      // For billing orders, check showBillSummaryAfterBilling setting (default: true)
      return printSettings?.showBillSummaryAfterBilling !== false;
    }
  };

  // Auto-clear orderSuccess when success notifications are disabled so cart resets
  useEffect(() => {
    if (orderSuccess?.show && printSettings?.showSuccessNotifications === false) {
      const timer = setTimeout(() => {
        setOrderSuccess(null);
        setInvoice(null);
        setShowInvoicePermanently(false);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [orderSuccess?.show, printSettings?.showSuccessNotifications]);

  // Helper function to check if manual print button should be shown
  const shouldShowManualPrint = () => {
    return printSettings?.manualPrintEnabled !== false;
  };

  // Apply local tax data overrides to an invoice object (shared by online + offline paths)
  // keepServerMoney: the server saved different money values than this cart computed (it
  // recomputes and rejects a client tax breakdown that disagrees) — keep the SERVER's subtotal,
  // discounts, tax, charges and total on the bill so the printed bill matches the saved order.
  const applyLocalTaxOverrides = (invoiceData, localTaxData, { keepServerMoney = false } = {}) => {
    if (!keepServerMoney) {
      // Printed subtotal = items only when the area charge prints as its own line.
      if (localTaxData.subtotal) {
        invoiceData.subtotal = (localTaxData.zoneSurcharge > 0 && localTaxData.itemsSubtotal != null)
          ? localTaxData.itemsSubtotal : localTaxData.subtotal;
      }
      if (localTaxData.offerDiscount != null) invoiceData.discountAmount = localTaxData.offerDiscount;
      if (localTaxData.manualDiscount != null) invoiceData.manualDiscount = localTaxData.manualDiscount;
      if (localTaxData.loyaltyDiscount != null) invoiceData.loyaltyDiscount = localTaxData.loyaltyDiscount;
      if (localTaxData.couponDiscount != null) invoiceData.couponDiscount = localTaxData.couponDiscount;
      if (localTaxData.couponCode) invoiceData.couponCode = localTaxData.couponCode;
      if (localTaxData.totalDiscountAmount != null) invoiceData.totalDiscount = localTaxData.totalDiscountAmount;
      if (localTaxData.taxBreakdown?.length) {
        invoiceData.taxBreakdown = localTaxData.taxBreakdown;
        // Keep the inclusive/exclusive marker in step with the tax lines it describes.
        if (localTaxData.taxInclusiveMode) invoiceData.taxInclusiveMode = localTaxData.taxInclusiveMode;
      }
      if (localTaxData.showInclusiveTaxOnBill != null) invoiceData.showInclusiveTaxOnBill = localTaxData.showInclusiveTaxOnBill;
      if (localTaxData.finalAmount != null) invoiceData.grandTotal = localTaxData.finalAmount;
      invoiceData.totalTax = localTaxData.taxBreakdown?.reduce((s, t) => s + (t.amount || 0), 0) || 0;
      invoiceData.taxAmount = invoiceData.totalTax;
      if (localTaxData.serviceChargeAmount != null) invoiceData.serviceChargeAmount = localTaxData.serviceChargeAmount;
      if (localTaxData.serviceChargeRate != null) invoiceData.serviceChargeRate = localTaxData.serviceChargeRate;
      if (localTaxData.additionalCharges) {
        invoiceData.additionalCharges = localTaxData.additionalCharges;
        invoiceData.additionalChargesTotal = localTaxData.additionalChargesTotal || 0;
      }
      if (localTaxData.zoneSurcharge > 0) {
        invoiceData.zoneSurcharge = localTaxData.zoneSurcharge;
        invoiceData.zoneSurchargeLabel = localTaxData.zoneSurchargeLabel || null;
      }
      if (localTaxData.tipAmount != null) invoiceData.tipAmount = localTaxData.tipAmount;
      if (localTaxData.tipPercentage != null) invoiceData.tipPercentage = localTaxData.tipPercentage;
      if (localTaxData.roundOffAmount != null) invoiceData.roundOffAmount = localTaxData.roundOffAmount;
    }
    if (localTaxData.splitPayments) invoiceData.splitPayments = localTaxData.splitPayments;
    if (localTaxData.splitBill) invoiceData.splitBill = localTaxData.splitBill;
    if (localTaxData.cashReceived != null) invoiceData.cashReceived = localTaxData.cashReceived;
    if (localTaxData.changeReturned != null) invoiceData.changeReturned = localTaxData.changeReturned;
    if (localTaxData.partialPayAmount != null) {
      // The advance used on this bill counts as paid (same as the server): due = bill − advance − paid now.
      const _adv = useWallet && parseFloat(walletRedeemAmount) > 0 ? parseFloat(walletRedeemAmount) : 0;
      const _bill = (keepServerMoney ? Number(invoiceData.grandTotal) : localTaxData.finalAmount) || 0;
      invoiceData.paidAmount = Math.min(_bill, Math.round((Number(localTaxData.partialPayAmount) + _adv) * 100) / 100);
      invoiceData.outstandingAmount = Math.max(0, Math.round((_bill - invoiceData.paidAmount) * 100) / 100);
    }
    if (useWallet && parseFloat(walletRedeemAmount) > 0) {
      invoiceData.walletRedeemAmount = parseFloat(walletRedeemAmount);
    }
    // Expected cashback (display/receipt only — the backend evaluates
    // independently at completion and credits the wallet). No cashback on
    // due/partial bills: the backend won't credit until fully paid.
    try {
      const cbBase = invoiceData.grandTotal ?? localTaxData.finalAmount ?? 0;
      const fullyPaid = !(invoiceData.outstandingAmount > 0);
      const cb = typeof getCashbackForAmount === 'function' ? getCashbackForAmount(cbBase) : { amount: 0 };
      if (cb.amount > 0 && fullyPaid) {
        invoiceData.cashbackEarned = cb.amount;
        invoiceData.cashbackOfferName = cb.offerName;
      }
    } catch (_) { /* display-only — never block billing */ }

    // MONEY SAFETY NET: the printed bill's subtotal/total must never fall BELOW the sum of the
    // printed line items. Each line's `total` (or price*qty) already includes its variant +
    // customization/add-on price exactly once. A stale/base-only aggregate (e.g. getTotalAmount()
    // that dropped a customization from the cart at print time) could carry a lower subtotal here
    // and under-print an add-on (line shows 15, subtotal used base 12). Reconcile UPWARD to the
    // line items only — never inflate a correct or legitimately-discounted bill (a discount reduces
    // the grand total, not this pre-discount subtotal, so lineSub == subtotal → no change). Uses
    // item.total, so it never re-adds selectedCustomizations (no double-count).
    try {
      const lineSub = Math.round((invoiceData.items || []).reduce(
        (s, it) => s + (Number(it.total) || (Number(it.price) || 0) * (Number(it.quantity) || 1)), 0) * 100) / 100;
      const curSub = Number(invoiceData.subtotal) || 0;
      if (lineSub > curSub + 0.01) {
        const delta = Math.round((lineSub - curSub) * 100) / 100;
        console.warn(`⚠️ Bill subtotal (${curSub}) < line items (${lineSub}) — dropped add-on; reconciled +${delta}`);
        invoiceData.subtotal = lineSub;
        if (invoiceData.grandTotal != null) invoiceData.grandTotal = Math.round(((Number(invoiceData.grandTotal) || 0) + delta) * 100) / 100;
      }
    } catch (_) { /* never block billing */ }
    return invoiceData;
  };

  // The bill for the CURRENT CART, built on this device (no server render): the offline / fallback
  // bill after billing (generateInvoice) and the POS Pre-bill print (billingSettings.preBillButton).
  const buildCartInvoice = (localTaxData, orderId, numbered) => {
    const cartInvoice = {
      orderId,
      orderNumber: orderId?.slice(-4)?.toUpperCase() || '',
      ...(numbered ? {
        dailyOrderId: numbered.dailyOrderId ?? undefined,
        orderNumberDisplay: numbered.orderNumberDisplay ?? undefined,
        idempotencyKey: numbered.idempotencyKey || undefined,
        syncSource: numbered.syncSource || undefined,
        offlineRef: numbered.offlineRef || undefined,
      } : {}),
      // Full header identity so the OFFLINE/fallback bill still shows the correct restaurant
      // name + legal name + address + phone + VAT — instead of a bare "RESTAURANT" — whenever
      // the bill-render API is unreachable (common on the local-server / offline POS). Sourced
      // from the restaurant prop + printSettings, mirroring the backend bill-render builder.
      restaurantName: restaurantName || restaurant?.name || 'Restaurant',
      restaurantLegalName: restaurant?.legalBusinessName || '',
      restaurantAddress: printSettings?.receiptAddress || restaurant?.address || '',
      restaurantPhone: printSettings?.receiptPhone || restaurant?.phone || '',
      gstin: restaurant?.gstin || '',
      fssai: restaurant?.fssai || '',
      vatNumber: restaurant?.vatNumber || '',
      taxId: restaurant?.taxId || '',
      businessRegistrationNumber: restaurant?.businessRegistrationNumber || '',
      showGstOnInvoice: restaurant?.showGstOnInvoice === true,
      showFssaiOnInvoice: restaurant?.showFssaiOnInvoice === true,
      showTaxIdOnInvoice: restaurant?.showTaxIdOnInvoice === true,
      taxLabel: restaurant?.currencySettings?.taxLabel || '',
      items: (cart || []).map(item => {
        // Effective unit price = base + selectedCustomizations, added exactly once by
        // getItemUnitPrice. item.price alone is the BASE menu price, so using it here would
        // drop the add-on from the OFFLINE bill line + subtotal (line 15 vs base 12).
        const unit = getItemUnitPrice(item);
        // Per-item inclusive flag + own total rate so attachInclusiveSplits splits only the
        // items that really are inclusive, each at its own rate.
        const incl = !!taxSettings?.enabled && isItemTaxInclusive(item, taxSettings);
        const itemRate = incl
          ? totalRate(resolveTaxesForItem(item, taxSettings, restaurantCategories).filter(tx => taxAppliesToOrderType(tx, orderType)))
          : 0;
        return {
          name: item.name,
          quantity: item.quantity || 1,
          price: unit,
          total: Math.round(unit * lineQtyFactor(item) * 100) / 100,
          taxInclusive: incl,
          ...(itemRate > 0 ? { taxRate: itemRate } : (incl ? { itemTaxAmount: 0 } : {})),
          variant: item.selectedVariant?.name,
          customizations: item.selectedCustomizations,
        };
      }),
      tableNumber: tableNumber || selectedTable?.name || selectedTable?.number || '',
      chairNumber: currentOrder?.chairNumber || selectedChair || null, // per-seat QR or POS per-chair — shown next to table on bill
      covers: covers,
      floorName: selectedTable?.floor || '',
      customerName: customerName || 'Walk-in',
      customerTin: customerTin || null,
      customerPhone: customerMobile || '',
      paymentMethod: paymentMethod || 'cash',
      paymentReference: (!fullDueMode && paymentReference) || null, // M-Pesa transaction code → printed on the bill
      paymentMethodLabel: (() => {
        // Standard-POS: an unpaid (credit / pay-later) bill must not show a tender.
        if (fullDueMode) return 'Credit';
        const id = paymentMethod || 'cash';
        const builtIn = { cash: 'Cash', card: 'Card', upi: 'UPI', 'card-terminal': 'Card', split: 'Split', due: 'Due' };
        const found = Array.isArray(posSettings?.paymentMethods) ? posSettings.paymentMethods.find(m => m?.id === id) : null;
        const base = builtIn[id] || found?.label || String(id).replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        return (parseFloat(partialPayAmount) > 0) ? `${base} (Partial)` : base;
      })(),
      orderType: orderType || 'dine_in',
      // Delivery fields for receipt printing
      deliveryAddress: orderType === 'delivery' ? (deliveryAddress || null) : null,
      deliveryInfo: orderType === 'delivery' ? {
        personName: deliveryInfo.personName || null,
        personPhone: deliveryInfo.personPhone || null,
        cashHandedOver: deliveryInfo.cashHandedOver || false,
      } : null,
      generatedAt: new Date().toISOString(),
      _offlineGenerated: true,
    };
    applyLocalTaxOverrides(cartInvoice, localTaxData);
    if (!cartInvoice.currencySymbol) cartInvoice.currencySymbol = getCurrencySymbol();
    if (!cartInvoice.countryCode) cartInvoice.countryCode = countryCode;
    attachInclusiveSplits(cartInvoice); // per-item MRP + tax on inclusive bills
    return cartInvoice;
  };

  // POS Pre-bill (billingSettings.preBillButton, off by default): print the current cart as a
  // PRE-BILL so the customer sees the amount before paying — same bill design and the same totals
  // Complete Billing sends. No KOT and nothing saved; Complete Billing afterwards is unchanged.
  // Shown for billingSettings.preBillOrderTypes (default takeaway + delivery) to preBillRoles.
  const normOrderType = (v) => {
    const k = String(v || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    return k === 'take-away' ? 'takeaway' : k;
  };
  const showPreBill = billingSettings?.preBillButton === true
    && (Array.isArray(billingSettings.preBillOrderTypes) ? billingSettings.preBillOrderTypes : ['takeaway', 'delivery']).includes(normOrderType(orderType))
    && isRoleAllowed(billingSettings.preBillRoles);
  const handlePrintPreBill = async () => {
    if (preBillBusy || cart.length === 0) return;
    setPreBillBusy(true);
    try {
      const numbered = currentOrder && (currentOrder.dailyOrderId != null || currentOrder.orderNumberDisplay != null) ? currentOrder : null;
      const preBill = buildCartInvoice(buildTaxData(), currentOrder?.id || null, numbered);
      delete preBill._offlineGenerated;
      preBill.isPreBill = true;
      if (!preBill.orderId) preBill.orderNumberDisplay = '-'; // not saved yet → no bill number
      // Nothing is paid yet: no tender, change or part-payment on a pre-bill.
      ['cashReceived', 'changeReturned', 'splitPayments', 'paidAmount', 'outstandingAmount', 'paymentReference'].forEach(k => { delete preBill[k]; });
      preBill.discountReason = (discountReason || '').trim();
      const html = generateBillHTML(preBill, printSettings || {}, billPrintLabels());
      if (supportsNativeAutoPrint()) {
        await printDocument({ html, type: 'bill', restaurantId, printSettings: printSettings || {} });
      } else {
        await printHtmlInHiddenFrame(html);
      }
    } catch (err) {
      console.error('Pre-bill print failed:', err);
    } finally {
      setPreBillBusy(false);
    }
  };

  // taxSnapshot (optional): a buildTaxData() result captured earlier while the cart was still
  // intact. The KOT+Bill flow prints the bill ~900ms after the order is placed — by then the cart
  // and discount state are cleared, so calling buildTaxData() fresh would return zeros and wipe the
  // discount/total off the bill. Passing the click-time snapshot keeps the bill accurate.
  // orderInfo (optional): what the caller knows about the order (dailyOrderId / orderNumberDisplay
  // from the place / process result) — used only if the bill has to be built locally.
  const generateInvoice = async (orderId, taxSnapshot = null, orderInfo = null) => {
    // Try API first (gets formatted invoice with restaurant details)
    // Electron: always try API — localRouter handles bill render from SQLite even when offline
    const _isElectronInvoice = typeof window !== 'undefined' && !!window.electronAPI?.apiRequest;
    try {
      if (navigator.onLine || _isElectronInvoice) {
        const response = await apiClient.getBillRender(restaurantId, orderId);
        if (response?.success) {
          const invoiceData = response.invoice || response.bill;
          const localTaxData = taxSnapshot || buildTaxData();
          // The server is the source of truth for money: if what it saved differs from this cart's
          // totals by more than ₹0.5 (total or tax), print the SERVER values and warn the cashier.
          let keepServerMoney = false;
          try {
            const sumTax = (tb) => (Array.isArray(tb) ? tb.reduce((a, t) => a + (Number(t?.amount) || 0), 0) : 0);
            const serverTotal = Number(invoiceData.grandTotal ?? invoiceData.finalAmount);
            const localTotal = Number(localTaxData?.finalAmount);
            if (Number.isFinite(serverTotal) && Number.isFinite(localTotal)) {
              const totalOff = Math.abs(serverTotal - localTotal) > 0.5;
              const taxOff = Array.isArray(invoiceData.taxBreakdown) && Array.isArray(localTaxData?.taxBreakdown)
                && Math.abs(sumTax(invoiceData.taxBreakdown) - sumTax(localTaxData.taxBreakdown)) > 0.5;
              keepServerMoney = totalOff || taxOff;
              if (keepServerMoney && Number(localTaxData?.subtotal) > 0) {
                console.warn(`⚠️ Saved bill differs from POS cart (server ${serverTotal}, POS ${localTotal}) — printing server values`);
                setBillMismatchNote(`Bill total saved by the server (${formatCurrency(serverTotal)}) differs from the POS screen (${formatCurrency(localTotal)}). The bill shows the saved amount.`);
              }
            }
          } catch (_) { /* never block billing */ }
          applyLocalTaxOverrides(invoiceData, localTaxData, { keepServerMoney });
          if (!invoiceData.orderId) invoiceData.orderId = orderId; // guarantee the DB id for eTIMS fiscalise
          if (!invoiceData.currencySymbol) invoiceData.currencySymbol = getCurrencySymbol();
          if (!invoiceData.countryCode) invoiceData.countryCode = countryCode;
          // Safety net: never let the printed header fall back to a bare "RESTAURANT". Fill ONLY
          // header fields the API left empty (never override what the backend returned).
          if (!invoiceData.restaurantName) invoiceData.restaurantName = restaurant?.name || restaurantName || 'Restaurant';
          if (!invoiceData.restaurantLegalName) invoiceData.restaurantLegalName = restaurant?.legalBusinessName || '';
          if (!invoiceData.restaurantAddress) invoiceData.restaurantAddress = printSettings?.receiptAddress || restaurant?.address || '';
          if (!invoiceData.restaurantPhone) invoiceData.restaurantPhone = printSettings?.receiptPhone || restaurant?.phone || '';
          attachInclusiveSplits(invoiceData); // per-item MRP + tax on inclusive bills
          setInvoice(invoiceData);
          setShowInvoicePermanently(true);
          apiClient.generateInvoice(orderId).catch((err) =>
            console.warn('Invoice persistence (non-blocking):', err),
          );
          return true;
        }
      }
    } catch (error) {
      console.warn('Bill render API unavailable, generating invoice locally:', error.message);
    }

    // Offline fallback: build invoice from local cart + tax data
    try {
      const localTaxData = taxSnapshot || buildTaxData();
      // An order the server already numbered keeps its real bill number on this fallback bill
      // (it was printing OFFLINE-xxxx just because bill-render didn't answer).
      const hasNo = (o) => o && (o.dailyOrderId != null || o.orderNumberDisplay != null);
      const numbered = (hasNo(orderInfo) ? orderInfo : null)
        || (currentOrder && (currentOrder.id === orderId || currentOrder.orderId === orderId) ? currentOrder : null);
      const localInvoice = buildCartInvoice(localTaxData, orderId, numbered);
      setInvoice(localInvoice);
      setShowInvoicePermanently(true);
      return true;
    } catch (err) {
      console.error('Local invoice generation failed:', err);
      return false;
    }
  };
  
  const upiConfigured = upiSettings?.upiEnabled && upiSettings?.upiId;

  // ECR payment terminal hook
  const {
    status: ecrStatus,
    lastResponse: ecrLastResponse,
    error: ecrError,
    doPurchase: ecrDoPurchase,
    reset: ecrReset,
    cancel: ecrCancel,
  } = useEcr(ecrSettings);
  const ecrEnabled = !!ecrSettings?.enabled;

  // Calculate split bill splits. Every guest bill is a slice of the FINAL order total and the
  // guest totals always add up to it:
  //   • equal / by-amount — the guest's share p of the final total; subtotal, discount, tax lines,
  //     service charge, charges and tip are the same share p of the order's (no tax on tax).
  //   • by-item — each guest gets their own lines at the real line price (getItemUnitPrice:
  //     variant / tier / toppings / weight), their share of the discount (discountApplicable
  //     items only), service charge / charges / tip by post-discount amount, and ONLY the
  //     exclusive tax of their items (an inclusive item's tax is already inside its price).
  const calculateSplitBillData = useCallback(() => {
    if (!splitBillMode) return null;
    const total = grandTotal ?? getTotalAmount();
    if (!total || total <= 0) return null;
    const method = splitBillMode;
    const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    // For by-item, guest count is derived from max assignment index
    const guestCount = method === 'by-item'
      ? Math.max(2, ...Object.values(splitBillItemAssignments).map(g => g + 1), splitBillGuests)
      : splitBillGuests;

    const discTotal = (effectiveOfferDiscount || 0) + getManualDiscountAmount() + getLoyaltyDiscountAmount() + getCouponDiscountAmount();
    const sc = serviceChargeAmount || 0;
    const tip = tipAmount || 0;
    const ro = roundOffAmount || 0;
    const addlTotal = additionalChargesInfo?.total || 0;
    const zone = areaCharge || 0;
    const orderSubtotal = getTotalAmount();
    const tb = taxBreakdown || [];
    const sumAmt = (list) => list.reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const itemInclTotal = sumAmt(tb.filter(t => t.inclusive && !t.isChargeTax));
    const itemExclTotal = sumAmt(tb.filter(t => !t.inclusive && !t.isChargeTax));
    const chargeTaxTotal = sumAmt(tb.filter(t => t.isChargeTax));

    // Per-guest raw figures before rounding: { sub, disc, sc, addl, chargeTax, exclTax, inclTax, tip, ro, items }
    const guests = [];
    for (let i = 0; i < guestCount; i++) guests.push(null);

    if (method === 'equal' || method === 'by-amount') {
      const amounts = [];
      if (method === 'equal') {
        const perGuest = Math.floor((total / guestCount) * 100) / 100;
        for (let i = 0; i < guestCount; i++) {
          amounts.push(i === guestCount - 1 ? r2(total - perGuest * (guestCount - 1)) : perGuest);
        }
      } else {
        for (let i = 0; i < guestCount; i++) amounts.push(parseFloat(splitBillAmounts[i]) || 0);
      }
      amounts.forEach((amt, i) => {
        if (!(amt > 0)) return;
        const p = amt / total;
        guests[i] = {
          p, amount: amt,
          sub: orderSubtotal * p, disc: discTotal * p, sc: sc * p, addl: addlTotal * p, zone: zone * p,
          chargeTax: chargeTaxTotal * p, exclTax: itemExclTotal * p, inclTax: itemInclTotal * p,
          tip: tip * p, ro: ro * p, items: null,
        };
      });
    } else if (method === 'by-item') {
      const cartItems = cart || [];
      const lines = cartItems.map(ci => {
        const unit = getItemUnitPrice(ci);
        const factor = lineQtyFactor(ci);
        return { ...withMenuTaxFields(ci), price: unit, quantity: factor, total: unit * factor };
      });
      const linesSub = lines.reduce((a, l) => a + l.total, 0);
      const discountableSub = lines.reduce((a, l) => a + (l.discountApplicable === false ? 0 : l.total), 0);
      const postDisc = Math.max(0, linesSub - discTotal);
      const taxRes = taxSettings?.enabled
        ? engineCalculatePerItemTax(lines, taxSettings, restaurantCategories, discTotal, sc + (additionalChargesInfo?.foldTaxableTotal || 0) + zone, orderType)
        : null;
      cartItems.forEach((ci, idx) => {
        const g = splitBillItemAssignments[idx];
        if (g === undefined || g < 0 || g >= guestCount) return;
        const l = lines[idx];
        const disc = (l.discountApplicable !== false && discountableSub > 0) ? (l.total / discountableSub) * discTotal : 0;
        const net = Math.max(0, l.total - disc);
        const share = postDisc > 0 ? net / postDisc : (linesSub > 0 ? l.total / linesSub : 0);
        const pi = taxRes?.perItem?.[idx];
        if (!guests[g]) guests[g] = { p: 0, sub: 0, disc: 0, sc: 0, addl: 0, zone: 0, chargeTax: 0, exclTax: 0, inclTax: 0, tip: 0, ro: 0, items: [] };
        const G = guests[g];
        G.p += share;
        G.sub += l.total;
        G.disc += disc;
        G.sc += share * sc;
        G.addl += share * addlTotal;
        G.zone += share * zone;
        G.chargeTax += share * chargeTaxTotal;
        if (pi) { if (pi.taxInclusive) G.inclTax += pi.itemTaxAmount; else G.exclTax += pi.itemTaxAmount; }
        G.tip += share * tip;
        G.ro += share * ro;
        G.items.push({
          name: ci.name,
          quantity: ci.quantity || 1,
          price: r2(l.price),
          total: r2(l.total),
          selectedVariant: ci.selectedVariant || null,
          selectedCustomizations: ci.selectedCustomizations || [],
          ...(pi ? { taxInclusive: pi.taxInclusive } : {}),
        });
      });
      guests.forEach(G => {
        if (!G) return;
        G.amount = G.sub + G.zone - G.disc + G.sc + G.addl + G.chargeTax + G.exclTax + G.tip + G.ro;
      });
    }

    // Filter out guests with 0 or negative amounts (unassigned in by-item, blank in by-amount)
    const valid = guests.map((G, i) => ({ G, i })).filter(({ G }) => G && G.amount > 0);
    if (valid.length < 2) return null; // Need at least 2 valid splits

    // Scale a tax line for a guest: item lines by the guest's share of that kind of item tax,
    // charge-tax lines by the guest's charge share.
    const scaleLine = (t, G) => {
      let f;
      if (t.isChargeTax) f = chargeTaxTotal > 0 ? G.chargeTax / chargeTaxTotal : 0;
      else if (t.inclusive) f = itemInclTotal > 0 ? G.inclTax / itemInclTotal : 0;
      else f = itemExclTotal > 0 ? G.exclTax / itemExclTotal : 0;
      return { name: t.name, rate: t.rate, amount: r2((t.amount || 0) * f), inclusive: t.inclusive, ...(t.isChargeTax ? { isChargeTax: true } : {}) };
    };
    const addlCharges = additionalChargesInfo?.charges || [];

    const splits = valid.map(({ G, i }) => {
      const pm = splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings);
      const gTaxBreakdown = tb.map(t => scaleLine(t, G)).filter(t => t.amount !== 0);
      const addlF = addlTotal > 0 ? G.addl / addlTotal : 0;
      return {
        guestIndex: i,
        guestLabel: splitBillGuestNames[i]?.trim() || `Guest ${i + 1}`,
        guestName: splitBillGuestNames[i]?.trim() || null,
        items: G.items,
        subtotal: r2(G.sub),
        proportion: Math.round(G.p * 10000) / 10000,
        taxAmount: r2(G.exclTax + G.inclTax + G.chargeTax),
        taxBreakdown: gTaxBreakdown,
        serviceChargeAmount: r2(G.sc),
        zoneSurcharge: r2(G.zone || 0),
        additionalCharges: addlCharges.length ? addlCharges.map(c => ({ ...c, amount: r2((c.amount || 0) * addlF) })) : null,
        additionalChargesTotal: r2(G.addl),
        tipAmount: r2(G.tip),
        roundOffAmount: r2(G.ro),
        discountAmount: r2(G.disc),
        totalAmount: method === 'by-item' ? r2(G.amount) : G.amount,
        paymentMethod: pm,
        paid: false,
      };
    });

    // Absorb the ROUNDING remainder in the last guest for equal/by-item so the guest bills add up
    // to the order total exactly (by-amount uses the typed amounts as they are). By-item: only once
    // EVERY item is assigned — otherwise the gap is unassigned items' value, never a guest's to pay —
    // and only a rounding-sized gap (±₹1).
    const allItemsAssigned = method !== 'by-item' || (cart || []).every((_, idx) => {
      const g = splitBillItemAssignments[idx];
      return g !== undefined && g >= 0 && g < guestCount;
    });
    if (method !== 'by-amount' && allItemsAssigned) {
      const splitsTotal = splits.reduce((sum, sp) => sum + sp.totalAmount, 0);
      const diff = r2(total - splitsTotal);
      if (Math.abs(diff) > 0 && Math.abs(diff) <= 1 && splits.length > 0) {
        const last = splits[splits.length - 1];
        last.totalAmount = r2(last.totalAmount + diff);
        last.roundOffAmount = r2((last.roundOffAmount || 0) + diff);
      }
    }

    return { method, guestCount: splits.length, splits };
  }, [splitBillMode, splitBillGuests, splitBillItemAssignments, splitBillAmounts, splitBillPaymentMethods, splitBillGuestNames, grandTotal, cart, totalTax, taxBreakdown, serviceChargeAmount, tipAmount, roundOffAmount, effectiveOfferDiscount, additionalChargesInfo, taxSettings, restaurantCategories, orderType, getItemUnitPrice, withMenuTaxFields, areaCharge]);

  // Terminal PIN lock: after an order is placed (+ its print fires), re-lock the POS
  // so the next staff must enter their PIN. No-op unless the lock is enabled with an
  // 'after-order' mode. Small delay so the KOT/bill print goes out first.
  useEffect(() => {
    if (!orderSuccess?.kotData?.orderId) return;
    const t = setTimeout(() => { try { lockAfterOrder(); } catch (_) {} }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderSuccess?.kotData?.orderId]);

  // One-click "KOT + Bill": once the placed order's KOT data (with orderId) arrives, also
  // render + print the bill — WITHOUT settling/paying (order stays open for later Complete
  // Billing). getBillRender works on an unpaid order. Only runs when the flag flow armed it.
  useEffect(() => {
    const oid = orderSuccess?.kotData?.orderId;
    if (!kotThenBillRef.current || !oid) return;
    kotThenBillRef.current = false;
    window.__autoPrintBill = true;
    // Small delay so the KOT print (its own effect + ~800ms) fires before the bill.
    // Use the click-time tax snapshot — by now the cart is cleared, so re-computing would zero out
    // the discount/total. Snapshot keeps the printed bill accurate (fixes "discount not on bill").
    const billTax = kotBillTaxRef.current;
    const tid = setTimeout(() => { generateInvoice(oid, billTax, orderSuccess?.kotData); }, 900);
    // After the bill prints, settle automatically using the payment method already selected on the
    // billing UI — no confirmation popup (the tender was chosen before clicking KOT + Bill).
    const settleTid = setTimeout(() => {
      handleKotBillSettle(kotBillMethodRef.current || 'cash', {}, oid, kotBillAmountRef.current || 0);
    }, 1200);
    return () => { clearTimeout(tid); clearTimeout(settleTid); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderSuccess?.kotData?.orderId]);

  // Settle a KOT+Bill order: mark it paid/completed with the tendered method.
  // oidArg/amountArg let the auto-settle flow pass the order directly (no popup); the manual
  // modal path (if ever shown) falls back to the kotBillSettle state.
  const handleKotBillSettle = async (method, extra = {}, oidArg = null, amountArg = null) => {
    const oid = oidArg || kotBillSettle?.orderId;
    const amount = amountArg != null ? amountArg : (kotBillSettle?.amount || 0);
    if (!oid || kotBillSettling) return;
    setKotBillSettling(true);
    try {
      await apiClient.updateOrder(oid, {
        status: 'completed',
        paymentStatus: 'paid',
        paymentMethod: method,
        finalAmount: amount,
        completedAt: new Date().toISOString(),
        ...extra,
      });
      try {
        await apiClient.verifyPayment({ orderId: oid, paymentMethod: method, amount, restaurantId, paymentStatus: 'completed' });
      } catch (_) { /* non-fatal */ }
    } catch (e) {
      console.warn('KOT+Bill settle failed:', e?.message);
    } finally {
      setKotBillSettling(false);
      setKotBillSettle(null);
    }
  };

  // The billable total, guarded against a STALE grandTotal state. calculateTax sets grandTotal in
  // a layout-effect; if a discount was applied moments before the order is placed/settled, grandTotal
  // can still hold the pre-discount value → the sent/displayed total would ignore the discount and
  // overcharge (this is the root of the "discount not reducing total" bug; the backend guard also
  // catches it). Here we recompute the discount-adjusted ceiling from FRESH getters and never let a
  // too-high grandTotal through — only corrects the overcharge direction, so a correct total passes
  // untouched. Mirrors the backend overcharge guard.
  const settleFinalAmount = () => {
    const gt = (grandTotal != null) ? grandTotal : getTotalAmount();
    try {
      const sub = getTotalAmount();
      const disc = (effectiveOfferDiscount || 0) + getManualDiscountAmount() + getLoyaltyDiscountAmount() + getCouponDiscountAmount();
      if (disc <= 0) return gt;
      const exclTax = Array.isArray(taxBreakdown) ? taxBreakdown.filter(t => !t.inclusive).reduce((s, t) => s + (t.amount || 0), 0) : 0;
      const ceiling = Math.max(0, Math.round((Math.max(0, sub + areaCharge - disc) + (serviceChargeAmount || 0) + (additionalChargesInfo?.total || 0) + exclTax + (tipAmount || 0) + (roundOffAmount || 0)) * 100) / 100);
      return (gt > ceiling + 0.5) ? ceiling : gt;
    } catch (_) { return gt; }
  };

  // Report the bill totals to the parent (customer-facing display) — the SAME figures the cart
  // shows, so the display never shows a different tax / discount / total. Emits ONLY when one of
  // the figures changed (a new object every render made the parent re-render, which re-ran this
  // effect — an endless loop).
  const lastTotalsKeyRef = useRef(null);
  useEffect(() => {
    if (typeof onTotalsChange !== 'function') return;
    try {
      const tb = Array.isArray(taxBreakdown) ? taxBreakdown : [];
      const totals = ({
        subtotal: Math.round(getTotalAmount() * 100) / 100,
        discount: Math.round(totalDiscountAmount * 100) / 100,
        serviceCharge: serviceChargeAmount || 0,
        areaCharge: areaCharge || 0,
        additionalCharges: additionalChargesInfo?.total || 0,
        tax: Math.round(tb.reduce((a, t) => a + (Number(t.amount) || 0), 0) * 100) / 100,
        exclusiveTax: Math.round(tb.filter(t => !t.inclusive).reduce((a, t) => a + (Number(t.amount) || 0), 0) * 100) / 100,
        tip: tipAmount || 0,
        roundOff: roundOffAmount || 0,
        total: Math.round(settleFinalAmount() * 100) / 100,
      });
      const key = JSON.stringify(totals);
      if (key === lastTotalsKeyRef.current) return;
      lastTotalsKeyRef.current = key;
      onTotalsChange(totals);
    } catch (_) { /* display only */ }
  }, [grandTotal, taxBreakdown, serviceChargeAmount, additionalChargesInfo, tipAmount, roundOffAmount, totalDiscountAmount, cart, areaCharge]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wallet "Use" = cover the bill: when items/discounts change the bill after "Use" (e.g. more
  // items added to a KOT in edit mode), move the wallet amount with it — min(balance, bill).
  // A hand-typed amount is left alone (buildTaxData still clamps it to the bill). The server
  // charges the wallet once, at billing, from the amount sent here.
  useEffect(() => {
    // Re-billing an already-billed order: its wallet payment is already out of the balance,
    // so it is still available to this same order.
    const alreadyTaken = (currentOrder && ['completed', 'paid', 'settled'].includes(currentOrder.status))
      ? (Number(currentOrder.walletRedeemAmount) || 0) : 0;
    const available = (walletBalance || 0) + alreadyTaken;
    if (!useWallet || !walletAutoAmountRef.current || !(available > 0)) return;
    const bill = settleFinalAmount();
    const next = Math.round(Math.min(available, Math.max(0, bill)) * 100) / 100;
    if (Math.abs(next - (parseFloat(walletRedeemAmount) || 0)) > 0.009) setWalletRedeemAmount(String(next));
  }, [useWallet, walletBalance, grandTotal, cart]); // eslint-disable-line react-hooks/exhaustive-deps

  // Build tax data helper (shared by Place Order, Complete Billing, and UPI confirm)
  const buildTaxData = () => {
    const cashReceivedNum = parseFloat(cashReceived) || 0;
    const changeReturned = cashReceivedNum > 0 ? Math.max(0, cashReceivedNum - (grandTotal ?? 0)) : 0;
    // Resolve each split's DISPLAY label from the restaurant's configured methods so the
    // printed split-payment block shows the real name (e.g. "M-Paisa") instead of the raw
    // id ("UPI"). Settlement methods drive the split picker; posSettings is the fallback.
    // No configured label → no label attached → template falls back to the raw method
    // exactly as before (zero change for restaurants that didn't rename a method).
    const resolveSplitLabel = (method) => {
      const sm = Array.isArray(billingSettings?.settlementMethods) ? billingSettings.settlementMethods : null;
      const fromSettle = sm?.find(m => m?.id === method)?.label;
      if (fromSettle) return fromSettle;
      const fromPos = Array.isArray(posSettings?.paymentMethods)
        ? posSettings.paymentMethods.find(m => m?.id === method)?.label : null;
      return fromPos || null;
    };
    const splitAmounts = splitPayments.map(sp => {
      const label = resolveSplitLabel(sp.method);
      return label
        ? { method: sp.method, amount: Number(sp.amount), label }
        : { method: sp.method, amount: Number(sp.amount) };
    });
    const splitSum = splitAmounts.reduce((s, sp) => s + sp.amount, 0);
    const splitBalanced = Math.abs(splitSum - (grandTotal ?? 0)) < 0.01;
    const validSplitPayments = billingSettings.splitPaymentEnabled && splitPayments.length >= 2 && splitPayments.every(sp => sp.amount > 0) && splitBalanced
      ? splitAmounts
      : null;
    const allOfferIds = offerSettings?.allowMultipleOffers && selectedOfferIds.length > 0
      ? selectedOfferIds
      : (selectedOfferId ? [selectedOfferId] : []);
    // Determine tax inclusive mode from taxBreakdown
    const hasInclusive = taxBreakdown.some(t => t.inclusive);
    const hasExclusive = taxBreakdown.some(t => !t.inclusive);
    const taxInclusiveMode = (hasInclusive && hasExclusive) ? 'mixed' : hasInclusive ? 'inclusive' : 'exclusive';
    return {
      taxBreakdown,
      totalTax,
      taxInclusiveMode,
      showInclusiveTaxOnBill: taxSettings?.showInclusiveTaxOnBill !== false,
      finalAmount: settleFinalAmount(),
      // Server meaning: items + area surcharge (it checks the client subtotal against that, and a
      // later edit keeps the surcharge only when order.subtotal carries it). The printed bill uses
      // itemsSubtotal + a separate area-charge line (applyLocalTaxOverrides).
      subtotal: Math.round((getTotalAmount() + areaCharge) * 100) / 100,
      itemsSubtotal: getTotalAmount(),
      specialInstructions: specialInstructions.trim() || null,
      offerIds: allOfferIds,
      manualDiscount: getManualDiscountAmount(),
      offerDiscount: effectiveOfferDiscount,
      selectedOfferName: selectedOfferName || currentOrder?.selectedOfferName || null,
      totalDiscountAmount: effectiveOfferDiscount + getManualDiscountAmount() + getLoyaltyDiscountAmount() + getCouponDiscountAmount(),
      redeemLoyaltyPoints: redeemLoyaltyPoints > 0 ? redeemLoyaltyPoints : 0,
      loyaltyDiscount: getLoyaltyDiscountAmount(),
      couponDiscount: getCouponDiscountAmount() > 0 ? getCouponDiscountAmount() : null,
      couponCode: appliedCoupon?.code || null,
      couponId: appliedCoupon?.id || null,
      serviceChargeRate: serviceChargeAmount > 0 ? (serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate) : null,
      serviceChargeAmount: serviceChargeAmount > 0 ? serviceChargeAmount : null,
      // Additional charges as computed for this cart (display/print snapshot — the server
      // recomputes and stores its own).
      additionalCharges: additionalChargesInfo?.charges?.length ? additionalChargesInfo.charges : null,
      additionalChargesTotal: additionalChargesInfo?.total > 0 ? additionalChargesInfo.total : null,
      // Area / zone surcharge (display/print — the server computes its own from the table floor).
      zoneSurcharge: areaCharge > 0 ? areaCharge : null,
      zoneSurchargeLabel: areaCharge > 0 ? areaChargeLabel() : null,
      serviceChargeEnabled: serviceChargeOverride,
      manualDiscountType: staffPerk ? 'staff_perk' : manualDiscountTypeState,
      manualDiscountValue: !staffPerk && manualDiscountValue !== '' && !manualDiscountPendingOtp ? parseFloat(manualDiscountValue) : null,
      discountReason: staffPerk ? `Staff perk – ${staffPerk.staffName}` : (discountReason.trim() || null),
      // { staffId } applies the staff perk; null removes one the order had; left out otherwise.
      staffPerk: staffPerk ? { staffId: staffPerk.staffId } : (currentOrder?.staffPerk ? null : undefined),
      tipAmount: tipAmount > 0 ? tipAmount : null,
      tipPercentage: tipPercentage || null,
      cashReceived: cashReceivedNum > 0 ? cashReceivedNum : null,
      changeReturned: changeReturned > 0 ? changeReturned : null,
      splitPayments: validSplitPayments,
      roundOffAmount: roundOffAmount !== 0 ? roundOffAmount : null,
      compItems: compVoidItems.filter(cv => cv.type === 'comp').length > 0 ? compVoidItems.filter(cv => cv.type === 'comp') : null,
      voidItems: buildVoidItemsPayload(),
      partialPayAmount: fullDueMode ? 0 : (parseFloat(partialPayAmount) > 0 ? parseFloat(partialPayAmount) : null),
      fullDue: fullDueMode || undefined,
      managerPin: managerPin || null,
      deliveryInfo: orderType === 'delivery' ? {
        personName: deliveryInfo.personName || null,
        personPhone: deliveryInfo.personPhone || null,
        cashHandedOver: deliveryInfo.cashHandedOver || false,
      } : null,
      deliveryAddress: orderType === 'delivery' ? (deliveryAddress || null) : null,
      walletRedeemAmount: useWallet && parseFloat(walletRedeemAmount) > 0 ? Math.min(parseFloat(walletRedeemAmount), grandTotal ?? getTotalAmount()) : null,
      walletCustomerId: useWallet && parseFloat(walletRedeemAmount) > 0 ? customerData?.id : null,
      splitBill: splitBillMode ? calculateSplitBillData() : null,
      covers: covers,
      // Terminal-lock operator attribution (null when the lock feature is off)
      ...(terminalOperator ? { operatorId: terminalOperator.id, operatorName: terminalOperator.name } : {}),
    };
  };

  const handleUpiConfirm = async () => {
    setShowUpiQr(false);
    if (pendingUpiAction === 'place') {
      if (typeof onPlaceOrder === 'function') {
        onPlaceOrder(buildTaxData());
      }
      if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) {
        setTimeout(() => onClose(), 500);
      }
    } else if (pendingUpiAction === 'complete') {
      if (typeof onProcessOrder === 'function') {
        try {
          const result = await onProcessOrder(buildTaxData());
          if (result && result.orderId) {
            await generateInvoice(result.orderId, null, result);
            // Redeem coupon after successful order
            if (appliedCoupon?.id) {
              apiClient.redeemCoupon(restaurantId, appliedCoupon.id, result.orderId).catch(err => console.warn('Coupon redeem (non-blocking):', err));
              setAppliedCoupon(null);
            }
          }
        } catch (error) {
          console.error('Error in UPI confirm order:', error);
        }
      }
    }
    setPendingUpiAction(null);
  };

  // Discount approval gating
  const needsDiscountApproval = useCallback(() => {
    if (discountOtpRequired) return false; // Tax-tab WhatsApp-OTP approval already gates the discount
    if (!discountApprovalSettings?.enabled) return false;
    if (getManualDiscountAmount() <= 0) return false;
    if (discountApproved) return false;
    const roleKey = userRole?.toLowerCase();
    if (roleKey === 'owner') return false;
    const config = discountApprovalSettings.roleConfig?.[roleKey];
    if (!config?.requireApproval) return false;
    if (config.maxDiscountWithoutApproval > 0 && getManualDiscountAmount() <= config.maxDiscountWithoutApproval) return false;
    return true;
  }, [discountApprovalSettings, discountApproved, userRole, discountOtpRequired]);

  const handleDiscountApproved = () => {
    setShowDiscountApproval(false);
    setDiscountApproved(true);
    if (pendingDiscountAction === 'place') {
      if (typeof onPlaceOrder === 'function') { onPlaceOrder(buildTaxData()); armLockAfterAction(); }
      if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) setTimeout(() => onClose(), 500);
    } else if (pendingDiscountAction === 'complete') {
      handleProcessOrder();
    } else if (pendingDiscountAction === 'placeAndPrint') {
      window.__autoPrintKOT = true;
      if (typeof onPlaceOrderAndPrint === 'function') { onPlaceOrderAndPrint(buildTaxData()); armLockAfterAction(); }
    }
    setPendingDiscountAction(null);
  };

  // Full Due (udhar) needs a customer to attribute the receivable to. That can be an EXISTING (found)
  // customer OR a NEW customer as long as a valid phone is entered — the backend (/api/orders) creates
  // the customer from customerInfo.phone and records the outstanding against them (verified both
  // branches). Previously the gate required lookupStatus === 'found', which wrongly blocked a brand-new
  // customer even with a valid phone typed ("will be saved on billing"). Shared by the gate + the
  // "phone required" warning so they stay in sync.
  const dueCustomerReady = lookupStatus === 'found'
    || (customerMobile || '').replace(/\D/g, '').length >= getPhoneMinLength(countryCode);

  // Customer details before billing (Admin → POS Settings → "Ask for customer details before
  // billing": off by default). remind = a one-time reminder when nothing was entered (continue is
  // allowed, not asked again for this cart); required = phone (or a found customer; the name when the
  // mobile field is hidden) before the bill can be completed. Every completion path runs through
  // handleProcessOrder, so this one check covers Complete Billing, Bill & Print and retries.
  const customerDetailsMode = ['remind', 'required'].includes(posSettings?.customerDetailsPrompt) ? posSettings.customerDetailsPrompt : 'off';
  const customerPromptContinuedRef = useRef(false);
  useEffect(() => { if (cart.length === 0) customerPromptContinuedRef.current = false; }, [cart.length]);
  const customerDetailsOk = () => {
    if (customerDetailsMode === 'off' || staffPerk) return true; // staff order: no customer to ask for
    const phoneOk = (customerMobile || '').replace(/\D/g, '').length >= getPhoneMinLength(countryCode);
    const found = lookupStatus === 'found';
    const nameOk = !!String(customerName || '').trim();
    if (customerDetailsMode === 'required') {
      if (found || phoneOk || (posSettings?.hideMobile && nameOk)) return true;
      alert(posSettings?.hideMobile
        ? "Please enter the customer's name before completing the bill."
        : "Please enter the customer's phone number before completing the bill.");
      return false;
    }
    if (found || phoneOk || nameOk || customerPromptContinuedRef.current) return true;
    if (window.confirm('No customer details entered for this bill.\n\nOK = continue without them\nCancel = go back and add the customer')) {
      customerPromptContinuedRef.current = true;
      return true;
    }
    return false;
  };

  const handleProcessOrder = async () => {
    if (orderBusy) return; // Prevent double-tap while order is processing
    if (!customerDetailsOk()) {
      if (typeof window !== 'undefined') window.__autoPrintBill = false; // Bill & Print was armed — don't print the next bill
      return;
    }
    if (fullDueMode && !dueCustomerReady) {
      alert('Customer phone number is required for due (udhar) orders. Please enter a valid customer phone first.');
      return;
    }
    // Intercept UPI — show QR modal before processing
    if (paymentMethod === 'upi' && upiConfigured) {
      setPendingUpiAction('complete');
      setShowUpiQr(true);
      return;
    }
    // Intercept Card Terminal (ECR) — initiate terminal payment before processing
    if (paymentMethod === 'card-terminal' && ecrEnabled) {
      const taxData = buildTaxData();
      const amount = taxData.finalAmount;
      const txnId = `TXN-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try {
        const resp = await ecrDoPurchase(amount, txnId);
        if (resp?.ResponseCode === ECR_RESPONSE_CODES.APPROVED) {
          // Attach ECR response to tax data and proceed with order
          taxData.ecrResponse = resp;
          if (typeof onProcessOrder === 'function') {
            const result = await onProcessOrder(taxData);
            if (result && result.orderId) {
              await generateInvoice(result.orderId, null, result);
              if (appliedCoupon?.id) {
                apiClient.redeemCoupon(restaurantId, appliedCoupon.id, result.orderId).catch(err => console.warn('Coupon redeem (non-blocking):', err));
                setAppliedCoupon(null);
              }
            }
          }
        }
        // If declined/error, the EcrStatusModal will show the status — user can retry or cancel
      } catch (err) {
        console.error('ECR terminal error:', err);
        // EcrStatusModal handles error display
      }
      return;
    }
    if (typeof onProcessOrder === 'function') {
      try {
        const taxData = buildTaxData();
        const result = await onProcessOrder(taxData);
        console.log('Process order result:', result);
        // If order was successful and we have an order ID, generate invoice
        if (result && result.orderId) {
          console.log('Generating invoice for order:', result.orderId);
          const invoiceGenerated = await generateInvoice(result.orderId, null, result);
          // "Scan to pay" screen with the restaurant's UPI QR (upiView.posAfterBill, off unless set). View only.
          const afterBillUpi = posUpiFor(upiSettings?.upiView, paymentMethod);
          // In the mobile app's billing page the app shows it natively (mobile/billing sends it along).
          if (afterBillUpi && !(typeof window !== 'undefined' && window.ReactNativeWebView)) showPosUpiAfterBill(afterBillUpi, Number(taxData?.finalAmount) > 0 ? formatCurrency(taxData.finalAmount) : '');
          // Redeem coupon after successful order
          if (appliedCoupon?.id) {
            apiClient.redeemCoupon(restaurantId, appliedCoupon.id, result.orderId).catch(err => console.warn('Coupon redeem (non-blocking):', err));
            setAppliedCoupon(null);
          }
          // Auto-open cash drawer for cash payments
          if (paymentMethod === 'cash' && posSettings.enableCashDrawer) {
            try {
              if (window.electronAPI?.cashDrawer) {
                window.electronAPI.cashDrawer.open().catch(() => {});
              } else if (typeof window !== 'undefined' && window.Capacitor) {
                import('capacitor-dine-printer').then(({ DinePrinter }) => {
                  DinePrinter.openCashDrawer().catch(() => {});
                }).catch(() => {});
              }
            } catch (e) { /* ignore drawer errors */ }
          }
          // Terminal PIN lock: re-lock after Complete Billing / Bill & Print too (this path
          // doesn't set orderSuccess.kotData, so the KOT-path lock effect never fires here).
          // Small delay so the bill print goes out first. No-op unless the lock is enabled.
          setTimeout(() => { try { lockAfterOrder(); } catch (_) {} }, 1500);
        }
      } catch (error) {
        console.error('Error in handleProcessOrder:', error);
      }
    }
  };

  // Wide 2-column order panel: item list on the left, checkout (total/customer/payment/buttons) on the right.
  const twoColumn = !!expanded && !billingMode && !isMobile;

  return (
    <div style={{
      width: isMobile ? '100vw' : '100%',
      height: billingMode ? 'auto' : (isMobile ? (isMobileEmbed ? 'calc(var(--app-height, 100vh) - env(safe-area-inset-bottom, 34px) - 50px)' : '100vh') : '100vh'),
      ...(billingMode ? { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' } : {}),
      position: isMobile && !billingMode ? 'fixed' : 'relative',
      top: isMobile && !billingMode ? 0 : 'auto',
      left: isMobile && !billingMode ? 0 : 'auto',
      right: isMobile && !billingMode ? 0 : 'auto',
      zIndex: isMobile && !billingMode ? 1000 : 'auto',
      backgroundColor: dm ? dm.white : 'white',
      borderLeft: isMobile || billingMode ? 'none' : (dm ? '1px solid ' + dm.border : '1px solid #e5e7eb'),
      display: 'flex',
      flexDirection: 'column',
      boxShadow: isMobile || billingMode ? 'none' : '-2px 0 8px rgba(0, 0, 0, 0.04)',
      ...(isMobile && !billingMode ? { paddingTop: 'env(safe-area-inset-top, 0px)' } : {}),
      ...(billingMode ? {} : { overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' })
    }}>
      {showStaffPicker && staffPerkCfg && createPortal(
        <div onClick={(e) => { if (e.target === e.currentTarget) setShowStaffPicker(false); }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 100000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div data-testid="staff-perk-picker" style={{ background: dm ? dm.card : '#fff', color: dm ? dm.text : '#111827', borderRadius: '14px', width: '100%', maxWidth: '380px', maxHeight: '80vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 12px 32px rgba(0,0,0,0.25)' }}>
            <div style={{ padding: '14px 16px', borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb' }}>
              <div style={{ fontSize: '15px', fontWeight: 700 }}>Staff order — who is it for?</div>
              <div style={{ fontSize: '12px', color: dm ? dm.textSec : '#6b7280', marginTop: '2px' }}>
                {[staffPerkCfg.settings.freePerDay > 0 && staffPerkCfg.settings.freeItems.length ? `${staffPerkCfg.settings.freePerDay} free a day${staffPerkCfg.settings.requireClockIn ? ' (after clock-in)' : ''}` : null,
                  staffPerkCfg.settings.discountPercent > 0 ? `${staffPerkCfg.settings.discountPercent}% off` : null].filter(Boolean).join(' · ')}
              </div>
              <input autoFocus value={staffSearch} onChange={(e) => setStaffSearch(e.target.value)} placeholder="Search staff…"
                style={{ width: '100%', marginTop: '10px', padding: '8px 10px', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', fontSize: '13px', boxSizing: 'border-box', background: dm ? dm.white : '#fff', color: dm ? dm.text : '#111827' }} />
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              {staffPerkCfg.staff.filter(st => !staffSearch.trim() || `${st.name} ${st.role}`.toLowerCase().includes(staffSearch.trim().toLowerCase())).map(st => (
                <button key={st.id} type="button" data-testid="staff-perk-option" onClick={() => pickStaffPerk(st)}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'center', padding: '11px 16px', border: 'none', borderBottom: dm ? '1px solid ' + dm.border : '1px solid #f3f4f6', background: staffPerk?.staffId === st.id ? '#eef2ff' : 'transparent', cursor: 'pointer', fontSize: '14px', color: 'inherit', textAlign: 'left' }}>
                  <span style={{ fontWeight: 600 }}>{st.name}</span>
                  <span style={{ fontSize: '11px', color: dm ? dm.textSec : '#9ca3af', textTransform: 'capitalize' }}>{st.role}</span>
                </button>
              ))}
              {staffPerkCfg.staff.length === 0 && <div style={{ padding: '16px', fontSize: '13px', color: '#9ca3af' }}>No staff added yet</div>}
            </div>
            <div style={{ display: 'flex', gap: '8px', padding: '12px 16px', borderTop: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb' }}>
              {staffPerk && <button type="button" data-testid="staff-perk-remove" onClick={() => pickStaffPerk(null)} style={{ flex: 1, padding: '9px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontWeight: 600, cursor: 'pointer' }}>Not a staff order</button>}
              <button type="button" onClick={() => setShowStaffPicker(false)} style={{ flex: 1, padding: '9px', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.white : '#f9fafb', color: 'inherit', fontWeight: 600, cursor: 'pointer' }}>Close</button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {billMismatchNote && createPortal(
        <div role="alert" onClick={() => setBillMismatchNote(null)} style={{ position: 'fixed', top: '16px', left: '50%', transform: 'translateX(-50%)', zIndex: 100000, maxWidth: '92vw', width: '440px', background: '#fffbeb', color: '#92400e', border: '1px solid #f59e0b', borderRadius: '10px', padding: '10px 14px', fontSize: '13px', fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', cursor: 'pointer' }}>
          ⚠️ {billMismatchNote}
        </div>,
        document.body
      )}
      {/* Header - More Compact, even smaller in billing mode */}
      <div style={{
        background: billingMode
          ? (dm ? 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)' : 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)')
          : 'linear-gradient(135deg, #ef4444 0%, #dc2626 50%, #b91c1c 100%)',
        padding: billingMode ? '10px 16px' : (isMobile ? '10px 12px' : '14px 16px'),
        color: billingMode ? (dm ? '#e2e8f0' : '#1e293b') : 'white',
        position: 'relative',
        overflow: 'hidden',
        flexShrink: 0,
        ...(billingMode && { borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0' }),
        ...(twoColumn ? { borderTopLeftRadius: '16px', borderTopRightRadius: '16px' } : {})
      }}>
        {/* Background Pattern - hidden in billing mode */}
        {!billingMode && (
          <div style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: '80px',
            height: '80px',
            background: 'radial-gradient(circle, rgba(255,255,255,0.1) 0%, transparent 70%)',
            borderRadius: '50%',
            transform: 'translate(25px, -25px)'
          }} />
        )}
        
        <div style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          alignItems: isMobile ? 'stretch' : 'center',
          justifyContent: 'space-between',
          gap: isMobile ? '6px' : '0',
          position: 'relative',
          zIndex: 2
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
            {/* Back Button for Mobile */}
            {isMobile && onClose && (
              <button
                onClick={onClose}
                style={{
                  background: billingMode ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.2)',
                  border: 'none',
                  borderRadius: '8px',
                  width: '32px',
                  height: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  color: billingMode ? '#374151' : 'white'
                }}
              >
                <FaArrowLeft size={14} />
              </button>
            )}
            <div style={{
              width: '24px',
              height: '24px',
              backgroundColor: billingMode ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.2)',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backdropFilter: 'blur(10px)'
            }}>
              <FaShoppingCart size={12} style={billingMode ? { color: '#64748b' } : undefined} />
            </div>
            <div style={{ flex: 1 }}>
              <h2 style={{ fontSize: isMobile ? '14px' : '13px', fontWeight: 'bold', margin: 0 }}>
                {t('dashboard.orderSummary')}
              </h2>
              <p style={{ fontSize: isMobile ? '10px' : '9px', margin: '1px 0 0 0', opacity: 0.8 }}>
                {cart.reduce((sum, item) => sum + item.quantity, 0)} {t('common.items')}
              </p>
            </div>
            {onToggleExpanded && !isMobile && !billingMode && (
              <button
                onClick={onToggleExpanded}
                title={expanded ? 'Back to normal width' : 'Expand to a wide 2-column view'}
                style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  background: '#ffffff', color: '#dc2626', border: 'none',
                  borderRadius: '8px', width: '30px', height: '30px', marginLeft: '8px',
                  cursor: 'pointer', flexShrink: 0, boxShadow: '0 1px 4px rgba(0,0,0,0.18)',
                }}
              >
                {expanded ? <FaCompress size={16} /> : <FaExpand size={16} />}
              </button>
            )}
            {/* Served by — counter logins pick whose sales this is (Admin → POS setting, off by default) */}
            <ServedByPicker restaurantId={restaurantId} enabled={servedByOn} billingMode={billingMode} isMobile={isMobile} />
          </div>
          
          {/* Edit Mode Indicator - hidden in billing mode */}
          {currentOrder && !billingMode && (
            <div style={{
              position: 'absolute',
              top: '-8px',
              left: '50%',
              transform: 'translateX(-50%)',
              background: currentOrder.status === 'completed'
                ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
                : 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
              color: 'white',
              padding: '4px 12px',
              borderRadius: '12px',
              fontSize: '10px',
              fontWeight: '700',
              boxShadow: currentOrder.status === 'completed'
                ? '0 2px 8px rgba(16, 185, 129, 0.4)'
                : '0 2px 8px rgba(245, 158, 11, 0.4)',
              zIndex: 10,
              display: 'flex',
              alignItems: 'center',
              gap: '4px'
            }}>
              {currentOrder.status === 'completed' ? '✅ COMPLETED ORDER' : '✏️ EDIT MODE'}
            </div>
          )}
          
          <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? '4px' : '6px' }}>
            {/* Order Type Selector - Dynamic */}
            {(() => {
              const hasTable = !!(tableNumber || selectedTable?.name);
              const enabledTypes = (Array.isArray(posSettings.orderTypes)
                ? posSettings.orderTypes
                : [
                    { id: 'dine-in', label: 'Dine-in', enabled: true, builtIn: true },
                    { id: 'takeaway', label: 'Takeaway', enabled: true, builtIn: true },
                    { id: 'delivery', label: 'Delivery', enabled: true, builtIn: true },
                  ]
              ).filter(ot => ot.enabled);
              const allowedTypes = filterAllowedOrderTypes(enabledTypes); // Staff Access: e.g. waiters dine-in only
              const i18nMap = { 'dine-in': t('dashboard.dineIn'), 'takeaway': t('dashboard.takeaway') };
              return (
            <div style={{ display: 'flex', gap: isMobile ? '3px' : '4px', flexWrap: 'wrap' }}>
              {allowedTypes.map((ot) => {
                const isDisabled = hasTable && ot.id !== 'dine-in';
                return (
                  <button
                    key={ot.id}
                    onClick={() => { if (!isDisabled) setOrderType(ot.id); }}
                    disabled={isDisabled}
                    style={{
                      backgroundColor: orderType === ot.id
                        ? (billingMode ? '#e2e8f0' : 'rgba(255,255,255,0.5)')
                        : (billingMode ? 'transparent' : 'rgba(255,255,255,0.1)'),
                      color: billingMode ? '#334155' : 'white',
                      border: orderType === ot.id
                        ? (billingMode ? '2px solid #94a3b8' : '2px solid white')
                        : (billingMode ? '1px solid #cbd5e1' : '1px solid rgba(255,255,255,0.2)'),
                      borderRadius: isMobile ? '4px' : '6px',
                      padding: isMobile ? '4px 6px' : '6px 12px',
                      fontSize: isMobile ? '9px' : '10px',
                      fontWeight: '700',
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                      opacity: isDisabled ? 0.4 : 1,
                      backdropFilter: 'blur(10px)',
                      boxShadow: orderType === ot.id ? '0 2px 8px rgba(0,0,0,0.2)' : 'none',
                      whiteSpace: 'nowrap'
                    }}
                    title={isDisabled ? 'Remove table to switch type' : ot.label}
                  >
                    {isMobile ? ot.label.toUpperCase() : (i18nMap[ot.id] || ot.label)}
                  </button>
                );
              })}
            </div>
              );
            })()}

            
            {/* QR Code Button - Temporarily hidden
            {!isMobile && (
              <button
                onClick={onShowQRCode}
                style={{
                  backgroundColor: 'rgba(255,255,255,0.15)',
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '4px',
                  padding: '4px',
                  color: 'white',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backdropFilter: 'blur(10px)',
                  transition: 'all 0.2s ease'
                }}
                title="Generate QR Code for Customer Orders"
              >
                <FaQrcode size={10} />
              </button>
            )}
            */}

            {/* Clear Button - Temporarily hidden
            {!isMobile && (
              <button
                onClick={onClearCart}
                style={{
                  backgroundColor: 'rgba(255,255,255,0.15)',
                  border: '1px solid rgba(255,255,255,0.2)',
                  borderRadius: '4px',
                  padding: '4px',
                  color: 'white',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backdropFilter: 'blur(10px)',
                  transition: 'all 0.2s ease'
                }}
                title="Clear Cart"
              >
                <FaTrash size={8} />
              </button>
            )}
            */}
          </div>
        </div>
      </div>

      {/* Scale Barcode Input — shown when scale barcode feature is enabled */}
      {onBarcodeScanned && posSettings.scaleBarcodeFlag && (
        <div style={{
          padding: isMobile ? '6px 10px' : '6px 16px',
          background: dm ? dm.card : '#f8fafc',
          borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
          flexShrink: 0,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FaQrcode size={12} style={{ color: '#94a3b8', flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Scan or paste barcode..."
              value={barcodeInput}
              onChange={(e) => {
                setBarcodeInput(e.target.value);
                if (barcodeResult) setBarcodeResult(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && barcodeInput.trim()) {
                  e.preventDefault();
                  const code = barcodeInput.trim();
                  const success = onBarcodeScanned(code);
                  if (success) {
                    // Parse for display
                    const pluDigits = parseInt(posSettings.scalePluDigits) || 4;
                    const pluLen = pluDigits === 5 ? 5 : 4;
                    const plu = code.length === 13 ? code.substring(2, 2 + pluLen) : '?';
                    const dataDigits = code.length === 13 ? code.substring(2 + pluLen, 12) : '0';
                    const weight = (parseInt(dataDigits, 10) / 1000).toFixed(3);
                    setBarcodeResult({ type: 'success', text: `PLU ${plu} | ${weight} kg` });
                  } else {
                    setBarcodeResult({ type: 'error', text: `Not a scale barcode` });
                  }
                  setBarcodeInput('');
                  setTimeout(() => setBarcodeResult(null), 4000);
                }
              }}
              onPaste={(e) => {
                const text = e.clipboardData?.getData('text')?.trim();
                if (text && /^\d{13}$/.test(text)) {
                  e.preventDefault();
                  const success = onBarcodeScanned(text);
                  const pluDigits = parseInt(posSettings.scalePluDigits) || 4;
                  const pluLen = pluDigits === 5 ? 5 : 4;
                  const plu = text.substring(2, 2 + pluLen);
                  const dataDigits = text.substring(2 + pluLen, 12);
                  const weight = (parseInt(dataDigits, 10) / 1000).toFixed(3);
                  if (success) {
                    setBarcodeResult({ type: 'success', text: `PLU ${plu} | ${weight} kg` });
                  } else {
                    setBarcodeResult({ type: 'error', text: `PLU ${plu} not found` });
                  }
                  setBarcodeInput('');
                  setTimeout(() => setBarcodeResult(null), 4000);
                }
              }}
              style={{
                flex: 1,
                border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                borderRadius: '6px',
                padding: isMobile ? '5px 8px' : '6px 10px',
                fontSize: isMobile ? '11px' : '12px',
                fontFamily: 'monospace',
                color: dm ? dm.text : '#374151',
                backgroundColor: dm ? dm.white : 'white',
                outline: 'none',
                minWidth: 0,
              }}
            />
          </div>
          {barcodeResult && (
            <div style={{
              marginTop: '4px',
              padding: '3px 8px',
              borderRadius: '4px',
              fontSize: '10px',
              fontWeight: '600',
              fontFamily: 'monospace',
              backgroundColor: barcodeResult.type === 'success' ? (dm ? dm.greenBg : '#dcfce7') : (dm ? dm.redBg : '#fee2e2'),
              color: barcodeResult.type === 'success' ? (dm ? dm.greenText : '#166534') : (dm ? dm.redText : '#991b1b'),
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
            }}>
              <span>{barcodeResult.type === 'success' ? '✓' : '✗'}</span>
              {barcodeResult.text}
            </div>
          )}
        </div>
      )}

      {/* Delivery Person Info — shown when delivery order type is selected */}
      {orderType === 'delivery' && (
        <div style={{
          padding: isMobile ? '8px 10px' : '10px 16px',
          background: dm ? dm.orangeBg : '#fff7ed',
          borderBottom: '1px solid #fed7aa',
          flexShrink: 0,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
            <FaTruck size={11} style={{ color: '#ea580c' }} />
            <span style={{ fontSize: '11px', fontWeight: '700', color: dm ? dm.orangeText : '#9a3412', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Delivery Details</span>
          </div>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Person name with staff search */}
            <div style={{ position: 'relative', flex: '1', minWidth: '100px' }}>
              <input
                type="text"
                placeholder="Delivery person name"
                value={deliveryInfo.personName}
                onChange={(e) => {
                  setDeliveryInfo(prev => ({ ...prev, personName: e.target.value }));
                  setShowDeliveryStaffDropdown(true);
                }}
                onFocus={() => setShowDeliveryStaffDropdown(true)}
                onBlur={() => setTimeout(() => setShowDeliveryStaffDropdown(false), 200)}
                style={{
                  width: '100%', padding: isMobile ? '5px 8px' : '7px 10px',
                  border: '1.5px solid #fdba74',
                  borderRadius: isMobile ? '6px' : '8px', fontSize: isMobile ? '11px' : '12px',
                  backgroundColor: dm ? dm.white : 'white',
                  color: dm ? dm.text : '#1f2937', outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
              {showDeliveryStaffDropdown && deliveryStaffList.length > 0 && (() => {
                const q = (deliveryInfo.personName || '').toLowerCase();
                const filtered = deliveryStaffList.filter(s =>
                  (s.name || '').toLowerCase().includes(q)
                );
                if (filtered.length === 0 || (filtered.length === 1 && filtered[0].name === deliveryInfo.personName)) return null;
                return (
                  <div style={{
                    position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                    background: dm ? dm.white : 'white', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '8px',
                    maxHeight: '120px', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                    marginTop: '2px',
                  }}>
                    {filtered.slice(0, 8).map(s => (
                      <div key={s.id || s.name} onMouseDown={() => {
                        setDeliveryInfo(prev => ({
                          ...prev, personName: s.name, personPhone: s.phone || prev.personPhone
                        }));
                        setShowDeliveryStaffDropdown(false);
                      }} style={{
                        padding: '7px 10px', fontSize: '12px', cursor: 'pointer',
                        color: dm ? dm.text : '#374151', borderBottom: dm ? '1px solid ' + dm.border : '1px solid #f3f4f6',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = dm ? dm.cardHover : '#fff7ed'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = dm ? dm.card : 'white'; }}
                      >
                        {s.name} {s.phone ? <span style={{ color: dm ? dm.textMuted : '#9ca3af' }}>({s.phone})</span> : ''}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Phone */}
            <input
              type="tel"
              placeholder="Phone"
              value={deliveryInfo.personPhone}
              onChange={(e) => setDeliveryInfo(prev => ({ ...prev, personPhone: e.target.value.replace(/\D/g, '') }))}
              style={{
                width: isMobile ? '80px' : '90px', padding: isMobile ? '5px 8px' : '7px 10px',
                border: '1.5px solid #fdba74',
                borderRadius: isMobile ? '6px' : '8px', fontSize: isMobile ? '11px' : '12px',
                backgroundColor: dm ? dm.white : 'white',
                color: dm ? dm.text : '#1f2937', outline: 'none',
                boxSizing: 'border-box',
              }}
            />

            {/* Cash handed over toggle */}
            <button
              type="button"
              onClick={() => setDeliveryInfo(prev => ({ ...prev, cashHandedOver: !prev.cashHandedOver }))}
              style={{
                display: 'flex', alignItems: 'center', gap: '5px',
                padding: '7px 12px', borderRadius: '8px', fontSize: '11px', fontWeight: 700,
                border: deliveryInfo.cashHandedOver
                  ? '1.5px solid #22c55e'
                  : '1.5px solid #fdba74',
                background: deliveryInfo.cashHandedOver
                  ? (dm ? dm.greenBg : '#dcfce7')
                  : (dm ? dm.white : 'white'),
                color: deliveryInfo.cashHandedOver
                  ? '#16a34a'
                  : '#9a3412',
                cursor: 'pointer', whiteSpace: 'nowrap',
                transition: 'all 0.15s ease',
              }}
              title="Cash handed over to delivery person"
            >
              <FaMoneyBillWave size={11} />
              {deliveryInfo.cashHandedOver ? 'Cash ✓' : 'Cash'}
            </button>
          </div>

          {/* Delivery Address Row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', position: 'relative' }}>
            <FaMapMarkerAlt size={10} style={{ color: '#ea580c', flexShrink: 0 }} />
            {deliveryAddress ? (
              <span
                onClick={() => setShowAddressModal(true)}
                style={{
                  flex: 1, fontSize: '11px', color: dm ? dm.text : '#374151', cursor: 'pointer',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  padding: '4px 0',
                }}
                title={deliveryAddress}
              >
                {deliveryAddress}
              </span>
            ) : (
              <span style={{ flex: 1, fontSize: '11px', color: dm ? dm.textMuted : '#9ca3af', fontStyle: 'italic' }}>
                No delivery address
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                // Parse existing address into form fields if available
                if (deliveryAddress && !addressForm.building) {
                  setAddressForm(prev => ({ ...prev, building: deliveryAddress }));
                }
                setShowAddressModal(true);
              }}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: '24px', height: '24px', borderRadius: '6px',
                border: '1.5px solid #fdba74', background: dm ? dm.white : 'white',
                cursor: 'pointer', flexShrink: 0, padding: 0,
              }}
              title={deliveryAddress ? 'Edit delivery address' : 'Add delivery address'}
            >
              {deliveryAddress ? <FaPencilAlt size={9} style={{ color: '#ea580c' }} /> : <FaPlus size={9} style={{ color: '#ea580c' }} />}
            </button>

            {/* Address Modal — small floating card, no overlay */}
            {showAddressModal && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100,
                background: dm ? dm.white : 'white', border: '1.5px solid #fdba74', borderRadius: '10px',
                boxShadow: '0 8px 24px rgba(0,0,0,0.15)', padding: '10px',
                marginTop: '4px',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: dm ? dm.orangeText : '#9a3412', textTransform: 'uppercase' }}>Delivery Address</span>
                  <button type="button" onClick={() => setShowAddressModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px' }}>
                    <FaTimes size={10} style={{ color: dm ? dm.textMuted : '#9ca3af' }} />
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <input
                    type="text" placeholder="Building / Street"
                    value={addressForm.building}
                    onChange={(e) => setAddressForm(prev => ({ ...prev, building: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
                  />
                  <input
                    type="text" placeholder="Landmark"
                    value={addressForm.landmark}
                    onChange={(e) => setAddressForm(prev => ({ ...prev, landmark: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
                  />
                  <div style={{ display: 'flex', gap: '5px' }}>
                    <input
                      type="text" placeholder="City"
                      value={addressForm.city}
                      onChange={(e) => setAddressForm(prev => ({ ...prev, city: e.target.value }))}
                      style={{ flex: 1, padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
                    />
                    <input
                      type="text" placeholder="State"
                      value={addressForm.state}
                      onChange={(e) => setAddressForm(prev => ({ ...prev, state: e.target.value }))}
                      style={{ flex: 1, padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '5px', alignItems: 'center' }}>
                    <input
                      type="text" placeholder="Pincode"
                      value={addressForm.pincode}
                      onChange={(e) => setAddressForm(prev => ({ ...prev, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                      style={{ width: '90px', padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const parts = [addressForm.building, addressForm.landmark, addressForm.city, addressForm.state, addressForm.pincode].filter(Boolean);
                        setDeliveryAddress(parts.join(', '));
                        setShowAddressModal(false);
                      }}
                      style={{
                        flex: 1, padding: '6px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 700,
                        border: 'none', background: '#ea580c', color: 'white', cursor: 'pointer',
                      }}
                    >
                      Save
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Multi-Pricing Area Selector — only for Dine-In when multi-pricing enabled, hidden when table auto-selects */}
      {multiPricingEnabled && orderType === 'dine-in' && !autoSelectedRule && (() => {
        // Show loading skeleton while pricing rules are loading
        if (pricingRulesLoading && pricingRules.length === 0) {
          return (
            <div style={{
              background: dm ? dm.card : '#f1f5f9',
              padding: isMobile ? '8px 10px' : '8px 16px',
              display: 'flex', alignItems: 'center', gap: '8px',
              borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              flexShrink: 0,
            }}>
              <span style={{
                fontSize: '10px', fontWeight: 700, color: '#94a3b8',
                textTransform: 'uppercase', letterSpacing: '0.05em',
              }}>Area</span>
              <div style={{ width: '1px', height: '20px', background: '#cbd5e1' }} />
              {[1, 2].map(i => (
                <div key={i} style={{
                  width: isMobile ? '60px' : '70px', height: '26px',
                  borderRadius: '20px', background: '#e2e8f0',
                  animation: 'shimmer 1.5s infinite',
                }} />
              ))}
            </div>
          );
        }

        if (pricingRules.length === 0) return null;

        // Filter out rules that duplicate order types (Dine-In, Takeaway, Delivery)
        const skipNames = ['dine-in', 'dinein', 'dine in', 'takeaway', 'take away', 'delivery'];
        const areaRules = pricingRules.filter(r =>
          !skipNames.includes((r.name || '').toLowerCase().trim())
        );
        if (areaRules.length === 0) return null;

        const hasSelection = areaRules.some(r => r.id === activePricingRuleId);
        const needsSelection = !autoSelectedRule && !hasSelection && !tableNumber;

        const showAsButtons = areaRules.slice(0, 4);
        const showInDropdown = areaRules.length > 4 ? areaRules.slice(4) : [];

        // Consistent slate background — no color shifts
        const barBg = '#f1f5f9';
        const barBorder = '#e2e8f0';

        return (
          <div style={{
            background: barBg,
            padding: isMobile ? '8px 10px' : '8px 16px',
            display: 'flex', alignItems: 'center', gap: isMobile ? '6px' : '8px',
            flexWrap: 'nowrap', overflow: 'auto',
            borderBottom: '1px solid ' + barBorder,
            flexShrink: 0, WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none',
          }}>
            {/* Label */}
            <span style={{
              fontSize: isMobile ? '9px' : '10px', fontWeight: 700,
              color: needsSelection ? '#d97706' : '#64748b',
              whiteSpace: 'nowrap', flexShrink: 0,
              textTransform: 'uppercase', letterSpacing: '0.05em',
            }}>
              {needsSelection ? 'Select Area' : 'Area'}
            </span>

            {/* Pulsing amber dot when needs selection */}
            {needsSelection && (
              <div style={{
                width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#f59e0b',
                flexShrink: 0, animation: 'pulse 1.5s infinite',
              }} />
            )}

            {/* Divider */}
            <div style={{
              width: '1px', height: '20px', flexShrink: 0,
              background: '#cbd5e1',
            }} />

            {/* Area buttons */}
            {showAsButtons.map(rule => {
              const isActive = activePricingRuleId === rule.id;
              const isAutoActive = autoSelectedRule && isActive;
              return (
                <button
                  key={rule.id}
                  onClick={() => {
                    if (!autoSelectedRule) {
                      setActivePricingRuleId(rule.id);
                    }
                  }}
                  style={{
                    backgroundColor: isActive
                      ? (isAutoActive ? '#059669' : '#1e293b')
                      : 'white',
                    color: isActive ? 'white' : '#475569',
                    border: isActive
                      ? 'none'
                      : '1px solid #cbd5e1',
                    borderRadius: '20px',
                    padding: isMobile ? '5px 10px' : '5px 14px',
                    fontSize: isMobile ? '10px' : '11px',
                    fontWeight: isActive ? '700' : '500',
                    cursor: autoSelectedRule ? 'default' : 'pointer',
                    opacity: autoSelectedRule && !isActive ? 0.5 : 1,
                    boxShadow: isActive ? '0 1px 4px rgba(0,0,0,0.12)' : 'none',
                    whiteSpace: 'nowrap', flexShrink: 0,
                    transition: 'all 0.15s',
                    display: 'flex', alignItems: 'center', gap: '4px',
                  }}
                >
                  {rule.name}
                  {isAutoActive && (
                    <span style={{
                      fontSize: '8px', opacity: 0.8,
                      background: 'rgba(255,255,255,0.2)',
                      padding: '1px 5px', borderRadius: '8px',
                    }}>auto</span>
                  )}
                </button>
              );
            })}

            {/* Overflow dropdown */}
            {showInDropdown.length > 0 && (
              <select
                value={showInDropdown.some(r => r.id === activePricingRuleId) ? activePricingRuleId : ''}
                onChange={(e) => {
                  if (!autoSelectedRule && e.target.value) {
                    setActivePricingRuleId(e.target.value);
                  }
                }}
                style={{
                  backgroundColor: dm ? dm.white : 'white',
                  color: dm ? dm.text : '#374151',
                  border: '1px solid #cbd5e1',
                  borderRadius: '20px', padding: '4px 8px',
                  fontSize: '11px', fontWeight: '600',
                  cursor: autoSelectedRule ? 'default' : 'pointer',
                  flexShrink: 0, outline: 'none',
                }}
                disabled={autoSelectedRule}
              >
                <option value="">More...</option>
                {showInDropdown.map(rule => (
                  <option key={rule.id} value={rule.id}>{rule.name}</option>
                ))}
              </select>
            )}
          </div>
        );
      })()}

      {/* Lock notification when table auto-selects pricing rule */}
      {autoSelectedRule && selectedTable?.floor && activePricingRuleId && (() => {
        const activeRule = pricingRules.find(r => r.id === activePricingRuleId);
        return activeRule ? (
          <div style={{
            padding: '6px 12px', backgroundColor: dm ? dm.blueBg : '#eff6ff', borderBottom: '1px solid #dbeafe',
            fontSize: '11px', color: '#1e40af', display: 'flex', alignItems: 'center', gap: '4px'
          }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M8 1a4 4 0 0 0-4 4v3H3a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-1V5a4 4 0 0 0-4-4zm2 7H6V5a2 2 0 1 1 4 0v3z" fill="currentColor"/></svg>
            <span>{activeRule.name} — {selectedTable.floor}</span>
          </div>
        ) : null;
      })()}

      {/* Active Table Indicator - Compact & Professional */}
      {tableNumber && (
        <div style={{
          padding: '8px 12px',
          background: dm ? dm.redBg : '#fef2f2',
          borderBottom: '1px solid #fecaca',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexShrink: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{
              width: '28px',
              height: '28px',
              borderRadius: '6px',
              background: '#ef4444',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'white',
              boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
            }}>
              <FaChair size={14} />
            </div>
            <div>
              <div style={{ fontSize: '9px', color: '#f87171', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>SERVING</div>
              <div style={{ fontSize: '14px', fontWeight: 800, color: '#dc2626', lineHeight: '1' }}>Table {tableNumber}</div>
            </div>
          </div>
          
          <button
            onClick={() => {
               if (typeof onChangeTable === 'function') {
                 onChangeTable();
               } else if (typeof onTableNumberChange === 'function') {
                 onTableNumberChange('');
               }
            }}
            style={{
              padding: '4px 8px',
              background: dm ? dm.white : 'white',
              border: '1px solid #fecaca',
              borderRadius: '6px',
              fontSize: '10px',
              fontWeight: 600,
              color: '#ef4444',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              transition: 'all 0.2s ease'
            }}
            onMouseEnter={(e) => {
              e.target.style.background = dm ? dm.redBg : '#fee2e2';
            }}
            onMouseLeave={(e) => {
              e.target.style.background = dm ? dm.card : 'white';
            }}
          >
            <FaExchangeAlt size={10} />
            Change
          </button>
        </div>
      )}

      {/* Order body — item list (left) + checkout (right) sit side-by-side only in wide/expanded mode.
          display:contents when collapsed keeps the wrapper invisible to layout (zero change vs. today). */}
      <div style={twoColumn ? { display: 'flex', flexDirection: 'row', flex: 1, minHeight: 0, overflow: 'hidden' } : { display: 'contents' }}>
      {/* Scrollable Content - Cart Items Only (in billing mode or embed, parent scrolls so this is static) */}
      <div style={{
        flex: billingMode ? 'none' : 1,
        overflowY: billingMode ? 'visible' : 'auto',
        overflowX: 'hidden',
        padding: '12px',
        paddingBottom: '8px',
        scrollbarWidth: 'thin',
        scrollbarColor: '#cbd5e1 transparent',
        minHeight: billingMode ? 'auto' : '160px'
      }}
      className={billingMode ? undefined : 'cart-items-scroll'}
      >
        {/* Saved Orders Chips - Always visible at top */}
        {savedOrders && savedOrders.length > 0 && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 0',
            marginBottom: '8px',
            overflowX: 'auto',
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            borderBottom: dm ? '1px solid ' + dm.border : '1px solid #f3f4f6'
          }} className="hide-scrollbar">
            <span style={{
              fontSize: '10px',
              fontWeight: '600',
              color: dm ? dm.textSec : '#6b7280',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}>
              <FaSave size={9} style={{ marginRight: '3px', display: 'inline' }} />
              Saved:
            </span>
            {savedOrders.map((order) => (
              <div
                key={order.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  backgroundColor: activeSavedOrderId === order.id ? '#ea580c' : (dm ? dm.orangeBg : '#fff7ed'),
                  border: activeSavedOrderId === order.id ? '1px solid #ea580c' : (dm ? '1px solid ' + dm.border : '1px solid #fdba74'),
                  borderRadius: '12px',
                  cursor: loadingSavedOrderId === order.id ? 'wait' : 'pointer',
                  transition: 'all 0.2s ease',
                  flexShrink: 0,
                  boxShadow: activeSavedOrderId === order.id ? '0 2px 6px rgba(234, 88, 12, 0.25)' : 'none'
                }}
                onClick={() => {
                  if (loadingSavedOrderId) return;
                  if (activeSavedOrderId === order.id) {
                    // Deselect: clear cart and reset to empty state
                    if (onClearCart) onClearCart();
                  } else {
                    // Select: load this saved order
                    if (onLoadSavedOrder) onLoadSavedOrder(order.id);
                  }
                }}
                title={`Load: ${order.name || order.id.slice(-4).toUpperCase()}${order.tableNumber ? ` - Table ${order.tableNumber}${order.chairNumber ? ` · Seat ${order.chairNumber}` : ''}` : ''}`}
              >
                {loadingSavedOrderId === order.id ? (
                  <FaSpinner size={8} style={{ animation: 'spin 1s linear infinite', color: '#ea580c' }} />
                ) : (
                  <span style={{
                    fontSize: '10px',
                    fontWeight: '600',
                    color: activeSavedOrderId === order.id ? '#ffffff' : (dm ? dm.orangeText : '#9a3412')
                  }}>
                    {order.name || `#${orderDisplayNumber(order)}`}
                  </span>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onDeleteSavedOrder && !deletingSavedOrderId) onDeleteSavedOrder(order.id);
                  }}
                  disabled={deletingSavedOrderId === order.id}
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '50%',
                    border: 'none',
                    backgroundColor: activeSavedOrderId === order.id ? 'rgba(255,255,255,0.25)' : (dm ? dm.redBg : '#fee2e2'),
                    color: activeSavedOrderId === order.id ? '#ffffff' : '#dc2626',
                    cursor: deletingSavedOrderId === order.id ? 'wait' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 0
                  }}
                  title="Delete saved order"
                >
                  {deletingSavedOrderId === order.id ? (
                    <FaSpinner size={6} style={{ animation: 'spin 1s linear infinite' }} />
                  ) : (
                    <FaTimes size={6} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Templates row */}
        {templates && templates.length > 0 && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            padding: '6px 0',
            marginBottom: '8px',
            overflowX: 'auto',
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            borderBottom: dm ? '1px solid ' + dm.border : '1px solid #f3f4f6'
          }} className="hide-scrollbar">
            <span style={{
              fontSize: '10px',
              fontWeight: '600',
              color: dm ? dm.textSec : '#6b7280',
              whiteSpace: 'nowrap',
              flexShrink: 0
            }}>
              <FaUtensils size={8} style={{ marginRight: '3px', display: 'inline' }} />
              Quick:
            </span>
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  backgroundColor: dm ? dm.greenBg : '#f0fdf4',
                  border: '1px solid #86efac',
                  borderRadius: '12px',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                  flexShrink: 0,
                }}
                onClick={() => {
                  if (onLoadSavedOrder) onLoadSavedOrder(tpl.id);
                }}
                title={`Load template: ${tpl.name}`}
              >
                <span style={{
                  fontSize: '10px',
                  fontWeight: '600',
                  color: dm ? dm.greenText : '#15803d'
                }}>
                  {tpl.name}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onDeleteSavedOrder) onDeleteSavedOrder(tpl.id);
                  }}
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '50%',
                    border: 'none',
                    backgroundColor: dm ? dm.redBg : '#fee2e2',
                    color: '#dc2626',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 0
                  }}
                  title="Delete template"
                >
                  <FaTimes size={6} />
                </button>
              </div>
            ))}
          </div>
        )}

        {shouldShowOrderSummary() ? (
          <div style={{ padding: '8px 0', paddingTop: '12px' }}>
            <div style={{
              padding: '16px',
              backgroundColor: dm ? dm.greenBg : '#dcfce7',
              border: '2px solid #22c55e',
              borderRadius: '12px',
              textAlign: 'center',
              boxShadow: '0 4px 12px rgba(34, 197, 94, 0.2)',
              position: 'relative'
            }}>
              <button
                onClick={() => {
                  if (kotPrintWindowRef.current && !kotPrintWindowRef.current.closed) kotPrintWindowRef.current.close();
                  if (invoicePrintWindowRef.current && !invoicePrintWindowRef.current.closed) invoicePrintWindowRef.current.close();
                  kotPrintWindowRef.current = null;
                  invoicePrintWindowRef.current = null;
                  setOrderSuccess(null);
                  setInvoice(null);
                  setShowInvoicePermanently(false);
                  setSpecialInstructions(''); // Clear special instructions for new order
                  setCovers(1);
                  // Reset offer/loyalty/discount before clearing cart
                  resetOffers();
                  setManualDiscountValue('');
                  setManualDiscountTypeState('flat');
                  setRedeemLoyaltyPoints(0);
                  setSliderLocalValue(0);
                  setUseWallet(false);
                  setWalletRedeemAmount('');
                  loyaltyPreFilled.current = false;
                  prevCustomerId.current = null;
                  initialLookupDone.current = false;
                  clearCustomer();
                  onClearCart();
                  if (isMobile && onClose) setTimeout(() => onClose(), 300);
                }}
                style={{
                  position: 'absolute',
                  top: '12px',
                  right: '12px',
                  width: '28px',
                  height: '28px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: 'rgba(22, 101, 52, 0.2)',
                  color: dm ? dm.greenText : '#166534',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0
                }}
                aria-label="Close"
              >
                <FaTimes size={14} />
              </button>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', marginBottom: '12px' }}>
                <div style={{ width: '32px', height: '32px', backgroundColor: '#22c55e', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FaCheckCircle size={16} style={{ color: 'white' }} />
                </div>
                <div style={{ fontWeight: '800', color: dm ? dm.greenText : '#166534', fontSize: '16px' }}>
                  {orderSuccess.message || 'Order Complete! ✅'}
                </div>
              </div>
              {/* Processing indicator - shows while API call is in flight */}
              {orderSuccess.processing && (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: '8px',
                  padding: '6px 14px', marginBottom: '12px',
                  backgroundColor: dm ? dm.orangeBg : '#fefce8', border: dm ? '1px solid ' + dm.border : '1px solid #fde68a',
                  borderRadius: '20px', fontSize: '12px', fontWeight: 600, color: '#92400e',
                }}>
                  <span style={{
                    width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#f59e0b',
                    animation: 'pulse-dot 1.2s ease-in-out infinite',
                    display: 'inline-block',
                  }} />
                  Sending to kitchen...
                  <style>{`@keyframes pulse-dot { 0%,100% { opacity:1; transform:scale(1); } 50% { opacity:0.4; transform:scale(0.75); } }`}</style>
                </div>
              )}
              {/* Queued state - API failed, saved for offline sync */}
              {!orderSuccess.processing && orderSuccess.queued && (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '5px 12px', marginBottom: '12px',
                  backgroundColor: dm ? dm.orangeBg : '#fffbeb', border: dm ? '1px solid ' + dm.border : '1px solid #fde68a',
                  borderRadius: '20px', fontSize: '12px', fontWeight: 600, color: '#92400e',
                }}>
                  <FaInfoCircle size={10} />
                  Queued — will sync when online
                </div>
              )}
              {/* Confirmed state */}
              {!orderSuccess.processing && !orderSuccess.queued && (
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '5px 12px', marginBottom: '12px',
                  backgroundColor: dm ? dm.greenBg : '#f0fdf4', border: '1px solid #bbf7d0',
                  borderRadius: '20px', fontSize: '12px', fontWeight: 600, color: dm ? dm.greenText : '#166534',
                }}>
                  <FaCheckCircle size={10} />
                  {t('invoice.confirmed')}
                </div>
              )}
              {(() => {
                const isKitchenOrder = orderSuccess?.message?.includes('placed') || orderSuccess?.message?.includes('Updated') || orderSuccess?.message?.includes('Kitchen');
                return (
                  <>
                    <div style={{ fontSize: '14px', color: dm ? dm.greenText : '#166534', marginBottom: '12px', fontWeight: '600' }}>
                      {bLabels.billLabel} #{orderDisplayNumber(orderSuccess)} {isKitchenOrder ? t('invoice.sentToKitchen') : t('invoice.completed')}
                    </div>
                    <div style={{ fontSize: '12px', color: dm ? dm.greenText : '#166534', marginBottom: '16px' }}>
                      {isKitchenOrder ? t('invoice.orderSentToKitchen') : t('invoice.paymentProcessed')}
                    </div>
                  </>
                );
              })()}
              {orderSuccess?.kotData && (orderSuccess?.message?.includes('placed') || orderSuccess?.message?.includes('Updated') || orderSuccess?.message?.includes('Kitchen')) && (
                <>
                  <div style={{ textAlign: 'center', marginBottom: '12px', padding: '12px', backgroundColor: dm ? dm.white : '#fff', borderRadius: '8px', border: '2px dashed #22c55e', fontFamily: 'monospace', fontSize: '14px', color: '#14532d' }}>
                    {(() => {
                      const kd = orderSuccess.kotData;
                      const kdRemoved = kd.removedItems || [];
                      const kdHasChanges = kd.isIncremental && ((kd.items || []).length > 0 || kdRemoved.length > 0);
                      const kdTitle = kdHasChanges ? (t('invoice.kotUpdate') || 'KOT UPDATE') : t('invoice.kitchenOrder');
                      return <div style={{ fontWeight: 'bold', fontSize: '15px', borderBottom: '2px dashed #22c55e', paddingBottom: '6px', marginBottom: '8px' }}>--- {kdTitle} ---</div>;
                    })()}
                    <div style={{ marginBottom: '6px', fontSize: '14px' }}>{orderSuccess.kotData.restaurantName || 'Restaurant'}</div>
                    <div style={{ textAlign: 'left', marginBottom: '8px', fontSize: '13px' }}>
                      <div><strong>{t('invoice.orderHash')}:</strong> {orderDisplayNumber(orderSuccess.kotData)}</div>
                      {orderSuccess.kotData.orderId && <div><strong>{t('invoice.id')}:</strong> {String(orderSuccess.kotData.orderId).slice(-8).toUpperCase()}</div>}
                      <div><strong>{t('invoice.date')}:</strong> {fmtDateTime(new Date())}</div>
                      {(orderSuccess.kotData.roomNumber || orderSuccess.kotData.tableNumber) && (
                        <div><strong>{orderSuccess.kotData.roomNumber ? t('invoice.room') : t('invoice.table')}:</strong> {orderSuccess.kotData.roomNumber || orderSuccess.kotData.tableNumber}{orderSuccess.kotData.floorName ? ` · ${orderSuccess.kotData.floorName}` : ''}</div>
                      )}
                      {orderSuccess.kotData.customerName && <div><strong>{t('invoice.customer')}:</strong> {orderSuccess.kotData.customerName}</div>}
                      {orderSuccess.kotData.orderType && <div><strong>{t('invoice.type')}:</strong> {orderSuccess.kotData.orderType}</div>}
                    </div>
                    {(() => {
                      const kd = orderSuccess.kotData;
                      const kdRemoved = kd.removedItems || [];
                      const kdHasChanges = kd.isIncremental && ((kd.items || []).length > 0 || kdRemoved.length > 0);
                      const kdReducedItems = kdHasChanges ? (kd.items || []).filter(i => i.isUpdated && i.quantityDelta < 0) : [];
                      const kdNewAndInc = kdHasChanges ? (kd.items || []).filter(i => i.isNew || (i.isUpdated && i.quantityDelta > 0)) : [];
                      const kdUnmarked = kdHasChanges ? (kd.items || []).filter(i => !i.isNew && !i.isUpdated) : (kd.items || []);

                      const renderRow = (item, idx, opts = {}) => (
                        <tr key={`${opts.prefix || ''}-${idx}`} style={{ borderBottom: '1px solid #dcfce7', textDecoration: opts.isRemoved ? 'line-through' : 'none', color: opts.isRemoved ? '#ef4444' : 'inherit' }}>
                          <td style={{ padding: '4px 6px' }}>
                            {item.name || '—'}
                            {opts.label && <span style={{ fontSize: '9px', fontWeight: 'bold', marginLeft: '4px', color: opts.labelColor || '#666' }}>{opts.label}</span>}
                          </td>
                          <td style={{ padding: '4px 6px', textAlign: 'center' }}>{opts.isRemoved && opts.showDelta ? Math.abs(item.quantityDelta) : (item.quantity || 1)}</td>
                          <td style={{ padding: '4px 6px', color: dm ? dm.textSec : '#6b7280' }}>{item.notes || '—'}</td>
                        </tr>
                      );

                      return (
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid #86efac' }}>
                              <th style={{ textAlign: 'left', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4' }}>{t('invoice.item')}</th>
                              <th style={{ textAlign: 'center', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4', width: '36px' }}>{t('invoice.qty')}</th>
                              <th style={{ textAlign: 'left', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4' }}>{t('invoice.note')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {kdHasChanges ? (
                              <>
                                {kdRemoved.length > 0 && (
                                  <>
                                    <tr><td colSpan={3} style={{ textAlign: 'center', fontWeight: 'bold', padding: '4px', backgroundColor: dm ? dm.redBg : '#fee2e2', color: '#dc2626', fontSize: '11px' }}>CANCELLED</td></tr>
                                    {kdRemoved.map((i, idx) => renderRow(i, idx, { prefix: 'rem', isRemoved: true }))}
                                  </>
                                )}
                                {kdReducedItems.length > 0 && (
                                  <>
                                    <tr><td colSpan={3} style={{ textAlign: 'center', fontWeight: 'bold', padding: '4px', backgroundColor: dm ? dm.orangeBg : '#fef3c7', color: '#d97706', fontSize: '11px' }}>REDUCED</td></tr>
                                    {kdReducedItems.map((i, idx) => renderRow(i, idx, { prefix: 'dec', isRemoved: true, showDelta: true }))}
                                  </>
                                )}
                                {kdNewAndInc.length > 0 && (
                                  <>
                                    <tr><td colSpan={3} style={{ textAlign: 'center', fontWeight: 'bold', padding: '4px', backgroundColor: dm ? dm.greenBg : '#dcfce7', color: '#16a34a', fontSize: '11px' }}>NEW ITEMS</td></tr>
                                    {kdNewAndInc.map((i, idx) => renderRow(i, idx, { prefix: 'new', label: i.isUpdated ? `+${i.quantityDelta}` : 'NEW', labelColor: '#16a34a' }))}
                                  </>
                                )}
                                {kdUnmarked.map((i, idx) => renderRow(i, idx, { prefix: 'unk' }))}
                              </>
                            ) : (
                              (kd.items || []).map((i, idx) => renderRow(i, idx))
                            )}
                          </tbody>
                        </table>
                      );
                    })()}
                    {orderSuccess.kotData.specialInstructions && (
                      <div style={{ marginTop: '8px', padding: '8px', backgroundColor: dm ? dm.orangeBg : '#fef3c7', border: dm ? '1px dashed ' + dm.border : '1px dashed #f59e0b', borderRadius: '4px', textAlign: 'left' }}>
                        <div style={{ fontWeight: 'bold', fontSize: '11px', color: '#92400e', marginBottom: '4px' }}>*** {t('invoice.specialInstructions')} ***</div>
                        <div style={{ fontSize: '12px', color: '#78350f' }}>{orderSuccess.kotData.specialInstructions}</div>
                      </div>
                    )}
                    <div style={{ marginTop: '8px', fontSize: '12px', borderTop: '2px dashed #22c55e', paddingTop: '6px' }}>{t('invoice.kotFooter')}</div>
                  </div>
                  {shouldShowManualPrint() && (
                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginBottom: '16px' }}>
                  <button
                    onClick={() => {
                      const pw = kotPrintWindowRef.current;
                      if (pw && !pw.closed) {
                        pw.focus();
                        pw.print();
                        return;
                      }
                      const k = orderSuccess.kotData;
                      const kotLabels = {
                        kitchenOrder: t('invoice.kitchenOrder'), kotUpdate: t('invoice.kotUpdate') || 'KOT UPDATE',
                        orderHash: t('invoice.orderHash'), table: t('invoice.table'), room: t('invoice.room'),
                        time: t('invoice.time'), date: t('invoice.date'), customer: t('invoice.customer'),
                        type: t('invoice.type'), waiter: t('invoice.waiter'), qty: t('invoice.qty'),
                        item: t('invoice.item'), totalItems: t('invoice.totalItems'),
                        specialInstructions: t('invoice.specialInstructions'), note: t('invoice.note'),
                      };
                      const kotPrintSettings = { ...(printSettings || {}), showPriceOnKot: !!posSettings?.showPriceOnKot, currencySymbol: getCurrencySymbol() };
      const kotContent = generateKOTHTML(k, kotPrintSettings, kotLabels);
                      const newPw = window.open('', '_blank', 'width=400,height=600');
                      if (newPw) {
                        kotPrintWindowRef.current = newPw;
                        newPw.document.write(kotContent);
                        newPw.document.close();
                        newPw.focus();
                        setTimeout(() => newPw.print(), 400);
                      }
                    }}
                    style={{ backgroundColor: '#f97316', color: 'white', border: 'none', borderRadius: '8px', padding: '10px 16px', fontSize: '14px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', boxShadow: '0 2px 4px rgba(249,115,22,0.3)' }}
                  >
                    <FaPrint size={14} />
                    {t('invoice.printKOT')}
                  </button>
                </div>
                  )}
                </>
              )}
              {/* Billing complete: Invoice summary (same style as KOT) + Print Invoice */}
              {((orderSuccess?.message?.includes('Billing Complete') && invoice) || showInvoicePermanently) && invoice && (
                <>
                  <div style={{ textAlign: 'center', marginBottom: '12px', padding: '12px', backgroundColor: dm ? dm.white : '#fff', borderRadius: '8px', border: '2px dashed #22c55e', fontFamily: 'monospace', fontSize: '14px', color: '#14532d' }}>
                    <div style={{ fontWeight: 'bold', fontSize: '15px', borderBottom: '2px dashed #22c55e', paddingBottom: '6px', marginBottom: '8px' }}>--- {bLabels.billTitle} ---</div>
                    <div style={{ marginBottom: '2px', fontSize: '14px', fontWeight: 'bold', textTransform: 'uppercase' }}>{invoice?.restaurantName || 'Restaurant'}</div>
                    {invoice?.restaurantLegalName && invoice.restaurantLegalName !== invoice.restaurantName && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '2px' }}>{invoice.restaurantLegalName}</div>
                    )}
                    {invoice?.restaurantAddress && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '2px', whiteSpace: 'pre-line' }}>{invoice.restaurantAddress}</div>
                    )}
                    {invoice?.restaurantPhone && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '2px' }}>{t('invoice.tel')}: {invoice.restaurantPhone}</div>
                    )}
                    {/* India: GSTIN & FSSAI */}
                    {invoice?.showGstOnInvoice && invoice?.gstin && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '1px' }}><strong>GSTIN:</strong> {invoice.gstin}</div>
                    )}
                    {invoice?.showFssaiOnInvoice && invoice?.fssai && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '1px' }}><strong>FSSAI:</strong> {invoice.fssai}</div>
                    )}
                    {/* International: VAT/Tax ID */}
                    {invoice?.showTaxIdOnInvoice && invoice?.vatNumber && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '1px' }}><strong>{invoice?.taxLabel || 'Tax ID'}:</strong> {invoice.vatNumber}</div>
                    )}
                    {invoice?.showTaxIdOnInvoice && invoice?.taxId && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '1px' }}><strong>{invoice?.countryCode === 'AU' ? 'ABN' : invoice?.taxLabel || 'Tax ID'}:</strong> {invoice.taxId}</div>
                    )}
                    {invoice?.showTaxIdOnInvoice && invoice?.businessRegistrationNumber && (
                      <div style={{ fontSize: '11px', color: dm ? dm.greenText : '#166534', marginBottom: '1px' }}><strong>Reg#:</strong> {invoice.businessRegistrationNumber}</div>
                    )}
                    <div style={{ textAlign: 'left', marginBottom: '8px', fontSize: '13px', marginTop: '6px' }}>
                      {(invoice?.dailyOrderId != null || invoice?._offlineGenerated) && <div><strong>{bLabels.billLabel} #:</strong> {billNumberLabel(invoice)}</div>}
                      {invoice?.orderId && <div><strong>{t('invoice.id')}:</strong> {String(invoice.orderId).slice(-8).toUpperCase()}</div>}
                      <div><strong>{t('invoice.date')}:</strong> {invoice?.generatedAt ? fmtDateTime(invoice.generatedAt) : (invoice?.invoiceDate ? new Date(invoice.invoiceDate).toLocaleString() : 'N/A')}</div>
                      {invoice?.tableNumber && <div><strong>{t('invoice.table')}:</strong> {invoice.tableNumber}{invoice?.floorName ? ` · ${invoice.floorName}` : ''}</div>}
                      {invoice?.customerName && <div><strong>{bLabels.customerLabel}:</strong> {invoice.customerName}</div>}
                      {printSettings?.billLayout?.showCustomerPhone && invoice?.customerPhone && <div><strong>{t('invoice.phone') || 'Phone'}:</strong> {invoice.customerPhone}</div>}
                      <div><strong>{t('invoice.payment')}:</strong> {(invoice?.paymentMethodLabel || invoice?.paymentMethod || 'CASH').toUpperCase()}</div>
                      {invoice?.ecrResponse && (
                        <div style={{ marginTop: '4px', padding: '4px 0', borderTop: '1px dashed #d1d5db', fontSize: '11px' }}>
                          {invoice.ecrResponse.CardType && <div><strong>Card:</strong> {invoice.ecrResponse.CardType} {invoice.ecrResponse.CardNumber || ''}</div>}
                          {invoice.ecrResponse.ApprovalCode && <div><strong>Approval:</strong> {invoice.ecrResponse.ApprovalCode}</div>}
                          {invoice.ecrResponse.RRN && <div><strong>RRN:</strong> {invoice.ecrResponse.RRN}</div>}
                        </div>
                      )}
                    </div>
                    {/* Items table */}
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', marginBottom: '8px' }}>
                      <thead>
                        <tr style={{ borderBottom: '1px dashed #22c55e' }}>
                          <th style={{ textAlign: 'left', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4' }}>{bLabels.itemCol}</th>
                          <th style={{ textAlign: 'center', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4', width: '40px' }}>{bLabels.qtyCol}</th>
                          <th style={{ textAlign: 'right', padding: '4px 6px', backgroundColor: dm ? dm.greenBg : '#f0fdf4', width: '70px' }}>{t('invoice.amt')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(invoice?.items || orderSuccess?.kotData?.items || []).map((item, idx) => (
                          <tr key={idx} style={{ borderBottom: '1px solid #dcfce7' }}>
                            <td style={{ padding: '3px 6px', textAlign: 'left' }}>
                              {item.name}
                              {(() => {
                                const subParts = getItemSubline(item);
                                return subParts.length > 0 ? (
                                  <div style={{ fontSize: '9px', color: dm ? dm.textSec : '#6b7280' }}>{subParts.join(' · ')}</div>
                                ) : null;
                              })()}
                            </td>
                            <td style={{ padding: '3px 6px', textAlign: 'center' }}>{item.quantity || 1}</td>
                            <td style={{ padding: '3px 6px', textAlign: 'right' }}>{formatCurrency(Math.round(((item.price || Math.round((item.total || 0) / (item.quantity || 1) * 100) / 100) || 0) * (item.quantity || 1) * 100) / 100)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {/* Totals */}
                    <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '6px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                        <span>{t('invoice.subtotal')}:</span>
                        <span>{formatCurrency(invoice?.subtotal || 0)}</span>
                      </div>
                      {invoice?.zoneSurchargeLabel && Number(invoice?.zoneSurcharge) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{invoice.zoneSurchargeLabel}:</span>
                          <span>{formatCurrency(Number(invoice.zoneSurcharge))}</span>
                        </div>
                      )}
                      {(invoice?.discountAmount || 0) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#16a34a' }}>
                          <span>{t('invoice.offer')}{(() => { const n = typeof invoice?.appliedOffer === 'string' ? invoice.appliedOffer : (invoice?.appliedOffer?.name || invoice?.selectedOfferName); return n ? ` (${n})` : ''; })()}:</span>
                          <span>-{formatCurrency(invoice.discountAmount)}</span>
                        </div>
                      )}
                      {(invoice?.manualDiscount || 0) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#16a34a' }}>
                          <span>{t('invoice.manualDiscount')}:</span>
                          <span>-{formatCurrency(invoice.manualDiscount)}</span>
                        </div>
                      )}
                      {(invoice?.loyaltyDiscount || 0) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#b45309' }}>
                          <span>{t('invoice.loyaltyRedeem')}:</span>
                          <span>-{formatCurrency(invoice.loyaltyDiscount)}</span>
                        </div>
                      )}
                      {(invoice?.couponDiscount || 0) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#e11d48' }}>
                          <span>Coupon ({invoice.couponCode}):</span>
                          <span>-{formatCurrency(invoice.couponDiscount)}</span>
                        </div>
                      )}
                      {/* Only tax added on top is part of the sum; tax inside the prices is shown under the total. */}
                      {splitGstForDisplay(invoice?.taxBreakdown, countryCode).filter(tax => tax && !tax.inclusive).map((tax, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{tax.name} ({tax.rate}%)</span>
                          <span>{formatCurrency(tax.amount || 0)}</span>
                        </div>
                      ))}
                      {(invoice?.serviceChargeAmount > 0) && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{t('invoice.serviceCharge')}{invoice?.serviceChargeRate ? ` (${invoice.serviceChargeRate}%)` : ''}:</span>
                          <span>{formatCurrency(invoice.serviceChargeAmount)}</span>
                        </div>
                      )}
                      {(Array.isArray(invoice?.additionalCharges) ? invoice.additionalCharges : []).filter(c => (Number(c?.amount) || 0) > 0).map((c, idx) => (
                        <div key={`addl-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{c.name || 'Charge'}{c.type === 'percent' && c.value ? ` (${c.value}%)` : ''}:</span>
                          <span>{formatCurrency(c.amount)}</span>
                        </div>
                      ))}
                      {(invoice?.tipAmount > 0) && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{t('invoice.tip')}{invoice?.tipPercentage ? ` (${invoice.tipPercentage}%)` : ''}:</span>
                          <span>{formatCurrency(invoice.tipAmount)}</span>
                        </div>
                      )}
                      {(invoice?.roundOffAmount != null && invoice?.roundOffAmount !== 0) && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                          <span>{t('invoice.roundOff')}:</span>
                          <span>{invoice.roundOffAmount > 0 ? '+' : ''}{formatCurrency(invoice.roundOffAmount)}</span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', fontWeight: 'bold', borderTop: '2px solid #22c55e', paddingTop: '4px', marginTop: '4px' }}>
                        <span>{t('invoice.total')}:</span>
                        <span>{formatCurrency(invoice?.grandTotal || ((invoice?.subtotal || 0) - (invoice?.totalDiscount || 0) + (invoice?.taxBreakdown?.filter(t => !t.inclusive).reduce((sum, t) => sum + (t.amount || 0), 0) || 0) + (invoice?.serviceChargeAmount || 0) + (invoice?.tipAmount || 0) + (invoice?.roundOffAmount || 0)))}</span>
                      </div>
                      {(() => {
                        // Same "Prices are inclusive of GST" block as the printed bill (utils/inclusiveTax).
                        const incl = inclusiveTaxSummary({ ...invoice, taxBreakdown: splitGstForDisplay(invoice?.taxBreakdown, countryCode) });
                        if (!incl) return null;
                        const showLines = invoice?.showInclusiveTaxOnBill !== false && incl.lines.length > 0;
                        return (
                          <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '4px', marginTop: '4px', fontSize: '11px' }}>
                            <div style={{ textAlign: 'center', fontWeight: 600, marginBottom: '2px' }}>{incl.heading}</div>
                            {showLines && incl.taxableValue != null && (
                              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Taxable value</span><span>{formatCurrency(incl.taxableValue)}</span></div>
                            )}
                            {showLines && incl.lines.map((tax, idx) => (
                              <div key={idx} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{tax.name} ({tax.rate}%)</span><span>{formatCurrency(tax.amount)}</span></div>
                            ))}
                          </div>
                        );
                      })()}
                      {(invoice?.walletRedeemAmount || 0) > 0 && (
                        <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '4px', marginTop: '4px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#2563eb' }}>
                            <span>{t('dashboard.walletApplied')}:</span>
                            <span>-{formatCurrency(invoice.walletRedeemAmount)}</span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 'bold', marginBottom: '2px' }}>
                            <span>{t('dashboard.amountToPay')}:</span>
                            <span>{formatCurrency(Math.max(0, (invoice?.grandTotal || 0) - invoice.walletRedeemAmount))}</span>
                          </div>
                        </div>
                      )}
                      {(invoice?.splitPayments?.length >= 2) && (
                        <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '4px', marginTop: '4px' }}>
                          <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '2px' }}>{t('invoice.splitPayment')}:</div>
                          {invoice.splitPayments.map((sp, idx) => (
                            <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                              <span>{(sp.label || sp.method || 'Cash').toUpperCase()}:</span>
                              <span>{formatCurrency(sp.amount)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      {(invoice?.cashReceived > 0) && (
                        <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '4px', marginTop: '4px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                            <span>{t('invoice.cashReceived')}:</span>
                            <span>{formatCurrency(invoice.cashReceived)}</span>
                          </div>
                          {(invoice?.changeReturned > 0) && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                              <span>{t('invoice.change')}:</span>
                              <span>{formatCurrency(invoice.changeReturned)}</span>
                            </div>
                          )}
                        </div>
                      )}
                      {(invoice?.outstandingAmount > 0) && (
                        <div style={{ borderTop: '1px dashed #22c55e', paddingTop: '4px', marginTop: '4px' }}>
                          <div style={{ fontSize: '12px', fontWeight: 'bold', marginBottom: '2px', color: invoice?.paidAmount === 0 ? '#dc2626' : undefined }}>
                            {invoice?.paidAmount === 0 ? 'Due (Udhar):' : `${t('invoice.partialPayment')}:`}
                          </div>
                          {invoice?.paidAmount > 0 && (
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px' }}>
                              <span>{t('invoice.paid')}:</span>
                              <span>{formatCurrency(invoice.paidAmount)}</span>
                            </div>
                          )}
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '2px', color: '#dc2626', fontWeight: 700 }}>
                            <span>{t('invoice.outstanding')}:</span>
                            <span>{formatCurrency(invoice.outstandingAmount)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                    <div style={{ marginTop: '8px', fontSize: '11px', borderTop: '2px dashed #22c55e', paddingTop: '6px' }}>{bLabels.footer}</div>
                  </div>
                  {shouldShowManualPrint() && (
                  <>
                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginBottom: '16px' }}>
                  <button
                    onClick={() => {
                      const printWindow = invoicePrintWindowRef.current;
                      if (printWindow && !printWindow.closed) {
                        printWindow.focus();
                        printWindow.print();
                        printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: 900 });
                        return;
                      }
                      const win = window.open('', '_blank', 'width=800,height=600');
                      if (!win) return;
                      invoicePrintWindowRef.current = win;
                      const currencySymbol = getCurrencySymbol();
                      const manualBillLabels = billPrintLabels();
                      const invoiceData = {
                        ...invoice,
                        items: invoice?.items || orderSuccess?.kotData?.items || [],
                        currencySymbol,
                      };
                      // Split Bill: combine per-guest receipts with page breaks
                      let invoiceContent;
                      if (invoiceData.splitBill?.splits?.length >= 2) {
                        const parts = [];
                        for (let si = 0; si < invoiceData.splitBill.splits.length; si++) {
                          const gi = buildSplitInvoice(invoiceData, si);
                          if (gi) parts.push(generateBillHTML(gi, printSettings || {}, manualBillLabels));
                        }
                        invoiceContent = parts.join('<div style="page-break-before:always;"></div>');
                      } else {
                        invoiceContent = generateBillHTML(invoiceData, printSettings || {}, manualBillLabels);
                      }
                      win.document.write(invoiceContent);
                      win.document.close();
                      win.focus();
                      setTimeout(() => {
                        win.print();
                        // Food court token printing: preview/print category-wise token slips after bill.
                        printFoodCourtTokens(invoice?.restaurantId, invoice?.orderId || invoice?.id, { delay: 900 });
                      }, 500);
                    }}
                    style={{ backgroundColor: '#3b82f6', color: 'white', border: 'none', borderRadius: '8px', padding: '10px 16px', fontSize: '14px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', boxShadow: '0 2px 4px rgba(59,130,246,0.3)' }}
                  >
                    <FaPrint size={14} />
                    {t('invoice.printBill', { label: bLabels.billLabel })}
                  </button>
                  {whatsappConnected && (
                    <button
                      onClick={handleSendBillWhatsApp}
                      disabled={waSending || waSent}
                      style={{
                        backgroundColor: waSent ? '#22c55e' : '#25D366', color: 'white', border: 'none',
                        borderRadius: '8px', padding: '10px 16px', fontSize: '14px', fontWeight: '600',
                        cursor: (waSending || waSent) ? 'default' : 'pointer',
                        display: 'flex', alignItems: 'center', gap: '6px',
                        boxShadow: '0 2px 4px rgba(37,211,102,0.3)',
                        opacity: waSending ? 0.7 : 1
                      }}
                    >
                      <FaWhatsapp size={14} />
                      {waSent ? t('invoice.sentOnWhatsApp') : waSending ? t('invoice.sending') : (autoWhatsAppBill ? t('invoice.sendAgainOnWhatsApp') : t('invoice.sendOnWhatsApp'))}
                    </button>
                  )}
                </div>
                  {whatsappConnected && autoWhatsAppBill && !waSent && (
                    <div style={{ fontSize: '12px', color: '#166534', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '6px 10px', margin: '-8px auto 16px', textAlign: 'center', maxWidth: '420px' }}>
                      ✓ {t('invoice.autoWhatsAppNote')}
                    </div>
                  )}
                  </>
                  )}
                </>
              )}
              <button
                onClick={() => {
                  if (kotPrintWindowRef.current && !kotPrintWindowRef.current.closed) kotPrintWindowRef.current.close();
                  if (invoicePrintWindowRef.current && !invoicePrintWindowRef.current.closed) invoicePrintWindowRef.current.close();
                  kotPrintWindowRef.current = null;
                  invoicePrintWindowRef.current = null;
                  setOrderSuccess(null);
                  setInvoice(null);
                  setShowInvoicePermanently(false);
                  setSpecialInstructions(''); // Clear special instructions for new order
                  setCovers(1);
                  // Reset offer/loyalty/discount before clearing cart
                  resetOffers();
                  setManualDiscountValue('');
                  setManualDiscountTypeState('flat');
                  setRedeemLoyaltyPoints(0);
                  setSliderLocalValue(0);
                  setUseWallet(false);
                  setWalletRedeemAmount('');
                  loyaltyPreFilled.current = false;
                  prevCustomerId.current = null;
                  initialLookupDone.current = false;
                  clearCustomer();
                  onClearCart();
                  if (isMobile && onClose) setTimeout(() => onClose(), 300);
                }}
                style={{ background: 'linear-gradient(135deg, #22c55e, #16a34a)', color: 'white', padding: '10px 20px', borderRadius: '8px', fontWeight: '700', border: 'none', cursor: 'pointer', fontSize: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', margin: '0 auto', boxShadow: '0 4px 12px rgba(34,197,94,0.4)' }}
              >
                <FaPlus size={10} />
                {t('invoice.startNewOrder')}
              </button>
            </div>
          </div>
        ) : cart.length === 0 ? (
          <div style={{ 
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 30px',
            height: '100%',
            minHeight: '400px'
          }}>
            <style>{`
              @keyframes floatCart {
                0%, 100% { transform: translateY(0px); }
                50% { transform: translateY(-8px); }
              }
              @keyframes pulse {
                0%, 100% { opacity: 0.4; }
                50% { opacity: 0.8; }
              }
              @keyframes slideIn {
                0% { opacity: 0; transform: translateX(-10px); }
                100% { opacity: 1; transform: translateX(0); }
              }
              @keyframes shimmer {
                0% { opacity: 0.5; }
                50% { opacity: 0.8; }
                100% { opacity: 0.5; }
              }
            `}</style>

            {/* Animated Cart Icon */}
            <div style={{
              position: 'relative',
              marginBottom: '32px',
              animation: 'floatCart 3s ease-in-out infinite'
            }}>
              {/* Background circle */}
              <div style={{
                width: '100px',
                height: '100px',
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #fef2f2 0%, #fff 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px dashed #fecaca'
              }}>
                {/* Cart SVG */}
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="9" cy="21" r="1"/>
                  <circle cx="20" cy="21" r="1"/>
                  <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>
                </svg>
              </div>

              {/* Decorative dots */}
              <div style={{
                position: 'absolute',
                top: '-5px',
                right: '-5px',
                width: '12px',
                height: '12px',
                borderRadius: '50%',
                backgroundColor: dm ? '#7f1d1d' : '#fecaca',
                animation: 'pulse 2s ease-in-out infinite'
              }} />
              <div style={{
                position: 'absolute',
                bottom: '5px',
                left: '-8px',
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: dm ? dm.redBg : '#fee2e2',
                animation: 'pulse 2s ease-in-out infinite 0.5s'
              }} />
            </div>

            {/* Title */}
            <h2 style={{
              fontSize: '18px',
              fontWeight: '600',
              color: dm ? dm.text : '#374151',
              margin: '0 0 8px 0',
              letterSpacing: '-0.3px'
            }}>
              Your cart is empty
            </h2>

            {/* Description */}
            <p style={{
              color: dm ? dm.textMuted : '#9ca3af',
              fontSize: '13px',
              margin: '0 0 24px 0',
              fontWeight: '400',
              lineHeight: '1.5',
              textAlign: 'center',
              maxWidth: '220px'
            }}>
              Add items from the menu to start building your order
            </p>

            {/* Steps indicator */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              width: '100%',
              maxWidth: '240px'
            }}>
              {[
                { num: '1', text: 'Browse menu items' },
                { num: '2', text: 'Click + ADD to add items' },
                { num: '3', text: 'Review & place order' }
              ].map((step, index) => (
                <div
                  key={step.num}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '10px 14px',
                    backgroundColor: dm ? dm.inputBg : '#f9fafb',
                    borderRadius: '8px',
                    border: '1px solid #f3f4f6',
                    animation: `slideIn 0.4s ease-out ${index * 0.1}s both`
                  }}
                >
                  <div style={{
                    width: '24px',
                    height: '24px',
                    borderRadius: '50%',
                    backgroundColor: index === 0 ? '#ef4444' : '#e5e7eb',
                    color: index === 0 ? 'white' : '#6b7280',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '11px',
                    fontWeight: '600',
                    flexShrink: 0
                  }}>
                    {step.num}
                  </div>
                  <span style={{
                    fontSize: '12px',
                    color: dm ? dm.textSec : '#6b7280',
                    fontWeight: '500'
                  }}>
                    {step.text}
                  </span>
                </div>
              ))}
            </div>

            {/* Voice Order Button */}
            {onStartVoiceOrder && (
              <button
                onClick={onStartVoiceOrder}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  width: '100%',
                  maxWidth: '240px',
                  padding: '14px 20px',
                  marginTop: '24px',
                  background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '12px',
                  fontSize: '14px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
                  transition: 'all 0.2s ease'
                }}
                onMouseEnter={(e) => {
                  e.target.style.transform = 'translateY(-2px)';
                  e.target.style.boxShadow = '0 6px 16px rgba(16, 185, 129, 0.4)';
                }}
                onMouseLeave={(e) => {
                  e.target.style.transform = 'translateY(0)';
                  e.target.style.boxShadow = '0 4px 12px rgba(16, 185, 129, 0.3)';
                }}
              >
                <FaMicrophone size={16} />
                Start Voice Order
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {/* Seat chips row — seat-level ordering (feature-flagged) */}
            {seatOrderingEnabled && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', paddingBottom: '2px' }}>
                {[null, ...Array.from({ length: seatChipCount }, (_, i) => i + 1)].map((seatNum) => {
                  const isActive = sanitizeSeat(activeSeat) === seatNum;
                  return (
                    <button
                      key={seatNum === null ? 'table' : seatNum}
                      onClick={() => setActiveSeat && setActiveSeat(seatNum)}
                      style={{
                        flexShrink: 0,
                        padding: seatNum === null ? '3px 10px' : '3px 8px',
                        fontSize: '11px',
                        fontWeight: '700',
                        borderRadius: '999px',
                        cursor: 'pointer',
                        lineHeight: 1.2,
                        backgroundColor: isActive ? '#ef4444' : (dm ? dm.card : '#ffffff'),
                        color: isActive ? 'white' : (dm ? dm.textSec : '#6b7280'),
                        border: isActive ? '1px solid #ef4444' : (dm ? '1px solid ' + dm.border : '1px solid #e2e8f0'),
                        transition: 'all 0.15s',
                      }}
                      title={seatNum === null ? 'Shared items for the table' : `Add next items to seat ${seatLabel(seatNum)}`}
                    >
                      {seatNum === null ? 'Table' : seatLabel(seatNum)}
                    </button>
                  );
                })}
                {seatChipCount < 26 && (
                  <button
                    onClick={() => setExtraSeatCount((c) => c + 1)}
                    style={{
                      flexShrink: 0,
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontWeight: '700',
                      borderRadius: '999px',
                      cursor: 'pointer',
                      lineHeight: 1.2,
                      backgroundColor: 'transparent',
                      color: dm ? dm.textMuted : '#9ca3af',
                      border: dm ? '1px dashed ' + dm.border : '1px dashed #cbd5e1',
                    }}
                    title="Add another seat"
                  >
                    +
                  </button>
                )}
              </div>
            )}
            {/* Chair chips row — per-chair ordering (order-level; separate order per chair).
                Only shown once a TABLE is selected (a chair has no meaning without a table). */}
            {chairModeEnabled && (selectedTable || (tableNumber && String(tableNumber).trim())) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', paddingBottom: '2px' }}>
                <span style={{ flexShrink: 0, fontSize: '11px', fontWeight: '700', color: dm ? dm.textMuted : '#9ca3af', marginRight: '2px' }}>Chair:</span>
                {[null, ...Array.from({ length: tableSeatCount }, (_, i) => i + 1)].map((seatNum) => {
                  const label = seatNum === null ? null : seatLabel(seatNum);
                  const isActive = (selectedChair == null ? null : String(selectedChair)) === (label == null ? null : String(label));
                  return (
                    <button
                      key={seatNum === null ? 'whole-table' : seatNum}
                      onClick={() => setSelectedChair && setSelectedChair(label)}
                      style={{
                        flexShrink: 0,
                        padding: seatNum === null ? '3px 10px' : '3px 8px',
                        fontSize: '11px',
                        fontWeight: '700',
                        borderRadius: '999px',
                        cursor: 'pointer',
                        lineHeight: 1.2,
                        backgroundColor: isActive ? '#ef4444' : (dm ? dm.card : '#ffffff'),
                        color: isActive ? 'white' : (dm ? dm.textSec : '#6b7280'),
                        border: isActive ? '1px solid #ef4444' : (dm ? '1px solid ' + dm.border : '1px solid #e2e8f0'),
                        transition: 'all 0.15s',
                      }}
                      title={seatNum === null ? 'Order for the full table (no specific chair)' : `Place this order for chair ${label} (its own order/bill)`}
                    >
                      {seatNum === null ? 'Full Table' : label}
                    </button>
                  );
                })}
              </div>
            )}
            {cart.map((item) => (
              <div
                key={cartLineId(item)}
                style={{
                  backgroundColor: dm ? dm.card : '#f8fafc',
                  borderRadius: '8px',
                  padding: '8px',
                  // Already-sent lines get a subtle amber left rail (matches the ORIGINAL
                  // badge) so it's obvious which items are locked-in / need a void to remove.
                  border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                  borderLeft: sentQtyFor(item) > 0 ? '3px solid #f59e0b' : (dm ? '1px solid ' + dm.border : '1px solid #e2e8f0'),
                  boxShadow: dm ? '0 1px 3px rgba(0, 0, 0, 0.2)' : '0 1px 3px rgba(0, 0, 0, 0.04)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <div style={{ flex: 1 }}>
                    <h4 style={{
                      fontWeight: 'bold',
                      color: dm ? dm.text : '#1f2937',
                      margin: '0 0 2px 0',
                      fontSize: isMobile ? '11px' : '12px',
                      lineHeight: '1.3',
                      display: 'flex',
                      alignItems: 'center',
                      gap: isMobile ? '3px' : '6px',
                      flexWrap: 'wrap',
                    }}>
                      {item.name}
                      {/* Show indicator for items from original order.
                          Match on the canonical composite key (id/variant/customizations/seat)
                          — the SAME key the KOT/update diff uses — so an already-sent line is
                          reliably recognised (a plain menuItemId===id match missed variants,
                          seats, and orders whose saved items lack menuItemId). Display only. */}
                      {currentOrder && currentOrder.items && (() => {
                        const itemKey = getOrderItemKey(item);
                        const origItem = currentOrder.items.find(o => getOrderItemKey(o) === itemKey);
                        if (!origItem) return null;
                        const qtyDelta = item.quantity - (origItem.quantity || 0);
                        return (
                          <>
                            <span style={{
                              fontSize: isMobile ? '7px' : '8px',
                              fontWeight: 'bold',
                              color: dm ? '#fbbf24' : '#f59e0b',
                              backgroundColor: dm ? 'rgba(245,158,11,0.15)' : '#fef3c7',
                              padding: '1px 3px',
                              borderRadius: '3px',
                              border: isMobile ? 'none' : '1px solid #f59e0b',
                              lineHeight: 1,
                              whiteSpace: 'nowrap',
                            }}>
                              ORIGINAL
                            </span>
                            {qtyDelta > 0 && (
                              <span style={{
                                fontSize: isMobile ? '7px' : '8px',
                                fontWeight: 'bold',
                                color: dm ? '#4ade80' : '#10b981',
                                backgroundColor: dm ? dm.greenBg : '#d1fae5',
                                padding: '1px 3px',
                                borderRadius: '3px',
                                border: isMobile ? 'none' : '1px solid #10b981',
                                lineHeight: 1,
                                whiteSpace: 'nowrap',
                              }}>
                                +{qtyDelta} NEW
                              </span>
                            )}
                            {qtyDelta < 0 && (
                              <span style={{
                                fontSize: isMobile ? '7px' : '8px',
                                fontWeight: 'bold',
                                color: '#ef4444',
                                backgroundColor: dm ? dm.redBg : '#fee2e2',
                                padding: '1px 3px',
                                borderRadius: '3px',
                                border: isMobile ? 'none' : '1px solid #ef4444',
                                lineHeight: 1,
                                whiteSpace: 'nowrap',
                              }}>
                                {qtyDelta}
                              </span>
                            )}
                          </>
                        );
                      })()}
                      {/* Show indicator for newly added items — same canonical-key match as above */}
                      {currentOrder && (!currentOrder.items || !currentOrder.items.some(origItem => getOrderItemKey(origItem) === getOrderItemKey(item))) && (
                        <span style={{
                          fontSize: isMobile ? '7px' : '8px',
                          fontWeight: 'bold',
                          color: dm ? '#4ade80' : '#10b981',
                          backgroundColor: dm ? dm.greenBg : '#d1fae5',
                          padding: '1px 3px',
                          borderRadius: '3px',
                          border: isMobile ? 'none' : '1px solid #10b981',
                          lineHeight: 1,
                          whiteSpace: 'nowrap',
                        }}>
                          NEW
                        </span>
                      )}
                      {/* Seat badge — seat-level ordering (click to reassign) */}
                      {seatOrderingEnabled && item.seat != null && (
                        <span
                          onClick={() => setSeatPickerItemId(
                            seatPickerItemId === cartLineId(item) ? null : cartLineId(item)
                          )}
                          style={{
                            fontSize: isMobile ? '7px' : '8px',
                            fontWeight: 'bold',
                            color: dm ? '#60a5fa' : '#1d4ed8',
                            backgroundColor: dm ? dm.blueBg : '#dbeafe',
                            padding: '1px 4px',
                            borderRadius: '3px',
                            border: isMobile ? 'none' : '1px solid #93c5fd',
                            lineHeight: 1,
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                          }}
                          title="Change seat"
                        >
                          {seatLabel(item.seat)}
                        </span>
                      )}
                    </h4>
                    {/* Business-type details */}
                    {(() => {
                      const subParts = getItemSubline(item);
                      return subParts.length > 0 ? (
                        <div style={{ fontSize: '10px', color: dm ? dm.textMuted : '#9ca3af', marginTop: '1px' }}>
                          {subParts.join(' · ')}
                        </div>
                      ) : null;
                    })()}
                    {item.isStockManaged && typeof item.stockQuantity === 'number' && item.stockQuantity > 0 && item.stockQuantity <= (item.lowStockThreshold || 5) && (
                      <span style={{ fontSize: '9px', fontWeight: '600', color: dm ? '#fbbf24' : '#92400e', backgroundColor: dm ? 'rgba(245,158,11,0.15)' : '#fef3c7', padding: '1px 4px', borderRadius: '3px', border: dm ? '1px solid rgba(245,158,11,0.3)' : '1px solid #fde68a', marginLeft: '4px', display: 'inline-block', marginTop: '2px' }}>
                        ⚠️ {item.stockQuantity} left
                      </span>
                    )}
                    {/* Variant and toppings sub-content */}
                    {(item?.selectedVariant || (Array.isArray(item?.selectedCustomizations) && item.selectedCustomizations.length > 0)) && (
                      <div style={{ margin: '2px 0 4px 0', color: dm ? dm.textSec : '#6b7280' }}>
                        {item?.selectedVariant && (
                          <div style={{ fontSize: '10px' }}>
                            Variant: <span style={{ fontWeight: 600, color: dm ? dm.text : '#374151' }}>{item.selectedVariant.name}</span>
                            {typeof item.selectedVariant.price === 'number' && (
                              <span> ({formatCurrency(item.selectedVariant.price)})</span>
                            )}
                          </div>
                        )}
                        {Array.isArray(item?.selectedCustomizations) && item.selectedCustomizations.length > 0 && (
                          <div style={{ fontSize: '10px' }}>
                            Toppings: {item.selectedCustomizations.map((c, idx) => (
                              <span key={idx}>
                                {idx > 0 ? ', ' : ''}
                                {c.name}{typeof c.price === 'number' && c.price > 0 ? ` (+${formatCurrency(c.price)})` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Per-item note display (when collapsed but has note) */}
                    {item.notes && expandedNoteId !== cartLineId(item) && (
                      <div
                        onClick={() => setExpandedNoteId(cartLineId(item))}
                        style={{ fontSize: '10px', color: '#d97706', background: dm ? dm.orangeBg : '#fffbeb', padding: '2px 6px', borderRadius: '4px', marginTop: '2px', cursor: 'pointer', border: '1px solid #fef3c7' }}
                      >
                        <FaStickyNote size={8} style={{ marginRight: '4px', verticalAlign: 'middle' }} />
                        {item.notes}
                      </div>
                    )}

                    {/* Per-item note input (expanded) */}
                    {expandedNoteId === cartLineId(item) && (
                      <div style={{ marginTop: '4px' }}>
                        <input
                          type="text"
                          autoFocus
                          value={item.notes || ''}
                          onChange={(e) => {
                            const newNotes = e.target.value;
                            setCart(prev => prev.map(c =>
                              cartLineId(c) === cartLineId(item)
                                ? { ...c, notes: newNotes }
                                : c
                            ));
                          }}
                          onBlur={() => setExpandedNoteId(null)}
                          onKeyDown={(e) => { if (e.key === 'Enter') setExpandedNoteId(null); }}
                          placeholder="e.g. No onion, extra spicy..."
                          style={{
                            width: '100%',
                            padding: '4px 8px',
                            fontSize: '11px',
                            border: '1px solid #fde68a',
                            borderRadius: '6px',
                            background: dm ? dm.orangeBg : '#fffbeb',
                            outline: 'none',
                            color: '#92400e',
                          }}
                        />
                      </div>
                    )}

                    {/* Inline seat picker — reassign this line's seat (seat-level ordering) */}
                    {seatOrderingEnabled && seatPickerItemId === cartLineId(item) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px', marginTop: '4px' }}>
                        {[null, ...Array.from({ length: seatChipCount }, (_, i) => i + 1)].map((seatNum) => {
                          const isCurrent = sanitizeSeat(item.seat) === seatNum;
                          return (
                            <button
                              key={seatNum === null ? 'table' : seatNum}
                              onClick={() => {
                                setCart(prev => {
                                  const movedId = cartLineId(item);
                                  const moved = prev.map(c =>
                                    cartLineId(c) === movedId ? { ...c, seat: seatNum } : c
                                  );
                                  // Merge ONLY the moved line into an existing line with the
                                  // same composite key (moved 7B Pepsi onto a seat that already
                                  // has Pepsi). Never touch other lines; never merge weighed
                                  // lines or lines whose kitchen notes differ.
                                  const movedLine = moved.find(c => cartLineId(c) === movedId);
                                  if (!movedLine || movedLine.soldByWeight) return moved;
                                  const movedKey = getOrderItemKey(movedLine);
                                  const target = moved.find(c =>
                                    cartLineId(c) !== movedId &&
                                    getOrderItemKey(c) === movedKey &&
                                    !c.soldByWeight &&
                                    (c.notes || '') === (movedLine.notes || '')
                                  );
                                  if (!target) return moved;
                                  return moved
                                    .filter(c => cartLineId(c) !== movedId)
                                    .map(c => {
                                      if (cartLineId(c) !== cartLineId(target)) return c;
                                      const qty = (c.quantity || 1) + (movedLine.quantity || 1);
                                      return { ...c, quantity: qty, total: (c.price || 0) * qty };
                                    });
                                });
                                setSeatPickerItemId(null);
                              }}
                              style={{
                                padding: '2px 7px',
                                fontSize: '10px',
                                fontWeight: '700',
                                borderRadius: '999px',
                                cursor: 'pointer',
                                lineHeight: 1.2,
                                backgroundColor: isCurrent ? '#3b82f6' : (dm ? dm.inputBg : '#ffffff'),
                                color: isCurrent ? 'white' : (dm ? dm.textSec : '#6b7280'),
                                border: isCurrent ? '1px solid #3b82f6' : (dm ? '1px solid ' + dm.border : '1px solid #e2e8f0'),
                              }}
                            >
                              {seatNum === null ? 'Table' : seatLabel(seatNum)}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{
                          fontSize: '11px',
                          fontWeight: '600',
                          color: dm ? dm.textSec : '#6b7280'
                        }}>
                          Subtotal: {formatCurrency(getItemUnitPrice(item) * item.quantity)}
                          {(() => {
                            const s = getItemTaxSplit(item);
                            if (!s) return null;
                            return (
                              <span style={{ display: 'block', fontSize: '10px', fontWeight: 500, color: dm ? dm.textSec : '#9ca3af', marginTop: '1px' }}>
                                {(t('billing.mrp') || 'MRP')} {formatCurrency(s.base)} + {s.label} {s.rate}% {formatCurrency(s.tax)}
                              </span>
                            );
                          })()}
                        </span>
                        {canEditLinePrice(item) && editingPriceId === cartLineId(item) ? (
                          <input
                            type="text"
                            inputMode="decimal"
                            autoFocus
                            defaultValue={getItemUnitPrice(item)}
                            onBlur={(e) => {
                              const typedPrice = parseFloat(e.target.value);
                              if (!isNaN(typedPrice) && typedPrice >= 0) {
                                setCart(prev => prev.map(c => {
                                  if (cartLineId(c) !== cartLineId(item)) return c;
                                  // The field shows the unit price WITH toppings; the line stores
                                  // its base (toppings are added on top by getItemUnitPrice and the
                                  // server), so take the topping total off the typed price.
                                  const toppingExtras = Math.max(0, getItemUnitPrice(c) - getItemUnitPrice({ ...c, selectedCustomizations: [], customizationPrice: undefined }));
                                  const newPrice = Math.max(0, Math.round((typedPrice - toppingExtras) * 100) / 100);
                                  // Preserve original menu price on first edit; keep it on subsequent edits
                                  const originalMenuPrice = c.menuPrice != null
                                    ? c.menuPrice
                                    : (typeof c.basePrice === 'number' ? c.basePrice : c.price);
                                  return {
                                    ...c,
                                    price: newPrice,
                                    basePrice: newPrice,
                                    menuPrice: originalMenuPrice,
                                    priceEdited: newPrice !== originalMenuPrice,
                                  };
                                }));
                              }
                              setEditingPriceId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.target.blur();
                              if (e.key === 'Escape') setEditingPriceId(null);
                            }}
                            style={{
                              width: '60px', padding: '2px 6px', border: '1.5px solid #3b82f6', borderRadius: '4px',
                              fontSize: '11px', fontWeight: 'bold', textAlign: 'right', outline: 'none',
                              background: dm ? dm.blueBg : '#eff6ff', color: dm ? '#60a5fa' : '#1e40af',
                            }}
                          />
                        ) : (
                          <span
                            style={{
                              fontSize: '12px', fontWeight: 'bold', color: '#ef4444',
                              cursor: canEditLinePrice(item) ? 'pointer' : 'default',
                              display: 'inline-flex', alignItems: 'center', gap: '3px',
                            }}
                            title={posSettings.allowPriceEdit && isRoleAllowed(billingSettings?.priceEditRoles) && !canEditLinePrice(item) ? 'Size (variant) prices come from the menu and cannot be edited here' : undefined}
                            onClick={() => {
                              if (canEditLinePrice(item)) setEditingPriceId(cartLineId(item));
                            }}
                          >
                            {formatCurrency(getItemUnitPrice(item))}
                            {canEditLinePrice(item) && (
                              <FaPencilAlt size={7} style={{ color: '#94a3b8', flexShrink: 0 }} />
                            )}
                          </span>
                        )}
                        <div style={{
                          padding: '1px 4px',
                          borderRadius: '4px',
                          fontSize: '6px',
                          fontWeight: 'bold',
                          backgroundColor: (item.isVeg === true || item.category === 'veg') ? (dm ? dm.greenBg : '#dcfce7') : (dm ? dm.redBg : '#fee2e2'),
                          color: (item.isVeg === true || item.category === 'veg') ? (dm ? dm.greenText : '#166534') : (dm ? dm.redText : '#dc2626')
                        }}>
                          {(item.isVeg === true || item.category === 'veg') ? 'V' : 'N'}
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: '4px'
                  }}>
                    {/* Seat Assign Toggle — seat-level ordering */}
                    {seatOrderingEnabled && (
                      <button
                        onClick={() => setSeatPickerItemId(
                          seatPickerItemId === cartLineId(item) ? null : cartLineId(item)
                        )}
                        style={{
                          width: '20px',
                          height: '20px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: item.seat != null ? (dm ? '#60a5fa' : '#1d4ed8') : '#94a3b8',
                          backgroundColor: item.seat != null ? (dm ? dm.blueBg : '#eff6ff') : 'transparent',
                          border: `1px solid ${item.seat != null ? '#93c5fd' : (dm ? dm.border : '#e2e8f0')}`,
                          borderRadius: '4px',
                          cursor: 'pointer',
                          transition: 'all 0.2s',
                          fontSize: '8px',
                          fontWeight: '700',
                          padding: 0,
                        }}
                        title="Assign seat"
                      >
                        {item.seat != null ? seatLabel(item.seat) : <FaChair size={8} />}
                      </button>
                    )}
                    {/* Kitchen Note Toggle */}
                    <button
                      onClick={() => setExpandedNoteId(
                        expandedNoteId === cartLineId(item) ? null : cartLineId(item)
                      )}
                      style={{
                        width: '20px',
                        height: '20px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: item.notes ? '#d97706' : '#94a3b8',
                        backgroundColor: item.notes ? (dm ? 'rgba(245,158,11,0.15)' : '#fffbeb') : 'transparent',
                        border: `1px solid ${item.notes ? '#fde68a' : (dm ? dm.border : '#e2e8f0')}`,
                        borderRadius: '4px',
                        cursor: 'pointer',
                        transition: 'all 0.2s'
                      }}
                      title="Kitchen note"
                    >
                      <FaStickyNote size={8} />
                    </button>
                    {/* Individual Delete Button */}
                    <button
                      onClick={() => {
                        // Remove all instances of this item
                        const newCart = cart.filter(cartItem => cartItem.id !== item.id);
                        setCart(newCart);
                      }}
                      style={{
                        width: '20px',
                        height: '20px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#ef4444',
                        backgroundColor: 'transparent',
                        border: dm ? '1px solid rgba(239,68,68,0.3)' : '1px solid #fecaca',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        transition: 'all 0.2s'
                      }}
                      onMouseEnter={(e) => {
                        e.target.style.backgroundColor = dm ? dm.redBg : '#fef2f2';
                        e.target.style.borderColor = '#ef4444';
                      }}
                      onMouseLeave={(e) => {
                        e.target.style.backgroundColor = 'transparent';
                        e.target.style.borderColor = dm ? 'rgba(239,68,68,0.3)' : '#fecaca';
                      }}
                      title="Remove item"
                    >
                      <FaTimes size={8} />
                    </button>
                    
                    {/* Quantity Controls (or weight display for sold-by-weight items) */}
                    {item.soldByWeight ? (
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: '4px',
                        backgroundColor: dm ? 'rgba(234,179,8,0.15)' : '#fefce8', borderRadius: '6px', border: dm ? '1px solid rgba(234,179,8,0.3)' : '1px solid #fde047',
                        padding: '2px 8px', fontSize: '11px', fontWeight: '600', color: dm ? '#fbbf24' : '#854d0e',
                      }}>
                        ⚖️ {item.itemWeight || 0} {item.weightUnit || 'kg'}
                      </div>
                    ) : (
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      backgroundColor: dm ? dm.white : 'white',
                      borderRadius: '6px',
                      border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
                      boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
                      gap: '2px'
                    }}>
                      <button
                        onClick={() => handleQtyMinus(item)}
                        style={{
                          width: '22px',
                          height: '22px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#ef4444',
                          backgroundColor: 'transparent',
                          border: 'none',
                          borderRadius: '4px 0 0 4px',
                          cursor: 'pointer',
                          transition: 'background-color 0.2s'
                        }}
                        onMouseEnter={(e) => {
                          e.target.style.backgroundColor = dm ? dm.redBg : '#fef2f2';
                        }}
                        onMouseLeave={(e) => {
                          e.target.style.backgroundColor = 'transparent';
                        }}
                      >
                        <FaMinus size={8} />
                      </button>
                      <input
                        type="text"
                        value={item.quantity}
                        onChange={(e) => {
                          let newQuantity = parseInt(e.target.value) || 1;
                          // Can't type below the already-sent quantity — those units must
                          // be voided one at a time via "−" (reason + PIN). New units are free.
                          const sq = sentQtyFor(item);
                          if (sq > 0 && newQuantity < sq) newQuantity = sq;
                          if (newQuantity > 0 && onUpdateCartItemQuantity) {
                            onUpdateCartItemQuantity(item.cartId || item.id, newQuantity);
                          }
                        }}
                        onBlur={(e) => {
                          // Ensure minimum quantity of 1
                          const quantity = parseInt(e.target.value) || 1;
                          if (quantity < 1) {
                            e.target.value = 1;
                            if (onUpdateCartItemQuantity) {
                              onUpdateCartItemQuantity(item.cartId || item.id, 1);
                            }
                          }
                        }}
                        style={{
                          width: '36px',
                          height: '22px',
                          textAlign: 'center',
                          fontWeight: 'bold',
                          color: dm ? dm.text : '#1f2937',
                          border: 'none',
                          fontSize: '11px',
                          backgroundColor: dm ? dm.inputBg : '#f9fafb',
                          outline: 'none',
                          borderRadius: '0'
                        }}
                      />
                      <button
                        onClick={() => onUpdateCartItemQuantity && onUpdateCartItemQuantity(item.cartId || item.id, (item.quantity || 1) + 1)}
                        style={{
                          width: '22px',
                          height: '22px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: '#10b981',
                          backgroundColor: 'transparent',
                          border: 'none',
                          borderRadius: '0 4px 4px 0',
                          cursor: 'pointer',
                          transition: 'background-color 0.2s'
                        }}
                        onMouseEnter={(e) => {
                          e.target.style.backgroundColor = dm ? dm.greenBg : '#f0fdf4';
                        }}
                        onMouseLeave={(e) => {
                          e.target.style.backgroundColor = 'transparent';
                        }}
                      >
                        <FaPlus size={8} />
                      </button>
                    </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {/* Custom Item Entry */}
            {posSettings.allowCustomItems && isRoleAllowed(billingSettings?.customItemRoles) && (
              showCustomItemForm ? (
                <div style={{
                  backgroundColor: dm ? dm.greenBg : '#f0fdf4', borderRadius: '8px', padding: '8px',
                  border: '1.5px dashed #86efac',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                    <span style={{ fontSize: '10px', fontWeight: 700, color: '#16a34a', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{t('dashboard.customItem')}</span>
                    <button
                      onClick={() => { setShowCustomItemForm(false); setCustomItemName(''); setCustomItemPrice(''); setCustomItemQty('1'); }}
                      style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: dm ? dm.textMuted : '#9ca3af', fontSize: '14px', lineHeight: 1, padding: '2px' }}
                    >&times;</button>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    <input
                      type="text"
                      placeholder={t('dashboard.itemName')}
                      value={customItemName}
                      onChange={(e) => setCustomItemName(e.target.value)}
                      autoFocus
                      style={{
                        flex: 2, padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db', borderRadius: '6px',
                        fontSize: '11px', outline: 'none', background: dm ? dm.white : '#fff', minWidth: 0,
                      }}
                      onFocus={(e) => e.target.style.borderColor = '#22c55e'}
                      onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={t('dashboard.price')}
                      value={customItemPrice}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === '' || /^\d*\.?\d{0,2}$/.test(v)) setCustomItemPrice(v);
                      }}
                      style={{
                        width: '60px', padding: '6px 8px', border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db', borderRadius: '6px',
                        fontSize: '11px', outline: 'none', background: dm ? dm.white : '#fff', textAlign: 'right',
                      }}
                      onFocus={(e) => e.target.style.borderColor = '#22c55e'}
                      onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={customItemQty}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, '');
                        setCustomItemQty(v);
                      }}
                      style={{
                        width: '32px', padding: '6px 4px', border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db', borderRadius: '6px',
                        fontSize: '11px', outline: 'none', background: dm ? dm.white : '#fff', textAlign: 'center',
                      }}
                    />
                    <button
                      onClick={() => {
                        if (!customItemName.trim() || !customItemPrice || parseFloat(customItemPrice) <= 0) return;
                        const ts = Date.now();
                        const newItem = {
                          id: `custom-${ts}`,
                          cartId: `custom-${ts}`,
                          name: customItemName.trim(),
                          price: parseFloat(customItemPrice),
                          basePrice: parseFloat(customItemPrice),
                          quantity: parseInt(customItemQty) || 1,
                          isCustomItem: true,
                          category: 'custom',
                        };
                        setCart(prev => [newItem, ...prev]);
                        setCustomItemName('');
                        setCustomItemPrice('');
                        setCustomItemQty('1');
                        setShowCustomItemForm(false);
                      }}
                      disabled={!customItemName.trim() || !customItemPrice || parseFloat(customItemPrice) <= 0}
                      style={{
                        width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: (!customItemName.trim() || !customItemPrice || parseFloat(customItemPrice) <= 0) ? '#d1d5db' : '#22c55e',
                        color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer',
                        fontSize: '14px', fontWeight: 'bold', flexShrink: 0,
                      }}
                    >
                      ✓
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setShowCustomItemForm(true)}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px',
                    padding: '6px', borderRadius: '8px', border: dm ? '1.5px dashed #475569' : '1.5px dashed #d1d5db',
                    background: 'transparent', color: dm ? dm.textMuted : '#9ca3af', fontSize: '11px', fontWeight: 600,
                    cursor: 'pointer', transition: 'all 0.2s',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#22c55e'; e.currentTarget.style.color = '#22c55e'; e.currentTarget.style.background = dm ? dm.greenBg : '#f0fdf4'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = dm ? '#475569' : '#d1d5db'; e.currentTarget.style.color = dm ? dm.textMuted : '#9ca3af'; e.currentTarget.style.background = 'transparent'; }}
                >
                  <FaPlus size={9} /> {t('dashboard.addCustomItem')}
                </button>
              )
            )}
          </div>
        )}

      </div>

      {/* Bottom Section - Total, Customer Info, Payment, Buttons */}
      {/* In billing mode: no flex/overflow — parent div scrolls everything as one column */}
      {cart.length > 0 && !shouldShowOrderSummary() && (
        <div style={{
          borderTop: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
          backgroundColor: dm ? dm.white : 'white',
          flexShrink: 0,
          ...(isMobileEmbed ? { display: 'flex', flexDirection: 'column', flex: 1 } : {}),
          boxShadow: billingMode ? 'none' : '0 -4px 12px rgba(0,0,0,0.08)',
          ...(twoColumn ? { width: '380px', flexShrink: 0, overflowY: 'auto', overflowX: 'hidden', borderTop: 'none', borderLeft: dm ? '1px solid ' + dm.border : '1px solid #eef1f4', boxShadow: 'none', display: 'flex', flexDirection: 'column' } : {}),
        }}>
          {/* Wide view: flexible spacer pushes total+checkout+buttons to the bottom of the column.
              Collapses to 0 (and the column scrolls) when content is taller than the space. */}
          {twoColumn && <div style={{ flex: '1 1 auto', minHeight: 0 }} />}
          {/* (Discount controls moved inline with special instructions below) */}

          {/* Total - Red bar */}
          <div style={{ padding: isMobile ? '2px 8px 4px 8px' : '4px 12px 6px 12px' }}>
            <div style={{
              background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 50%, #b91c1c 100%)',
              color: 'white',
              padding: isMobile ? '8px 10px' : '9px 12px',
              borderRadius: '8px',
              boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)',
              opacity: editPreFillPending ? 0.5 : 1,
              transition: 'opacity 0.2s ease',
            }}>
              {/* Total with Subtotal & Tax on left, Amount on right */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: isMobile ? '12px' : '14px', fontWeight: 'bold', marginBottom: isMobile ? '2px' : '4px' }}>{t('common.total')}</div>
                  <div style={{ fontSize: isMobile ? '9px' : '11px', opacity: 0.9, display: 'flex', gap: isMobile ? '6px' : '12px', flexWrap: 'wrap' }}>
                    <span>Subtotal: {formatCurrency(getTotalAmount())}</span>
                    {totalDiscountAmount > 0 && (
                      <span style={{ color: '#bbf7d0' }}>Discount: -{formatCurrency(totalDiscountAmount)}</span>
                    )}
                    {serviceChargeAmount > 0 && (
                      <span>{billingSettings.serviceChargeLabel || 'Service Charge'} ({serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate}%): {formatCurrency(serviceChargeAmount)}</span>
                    )}
                    {areaCharge > 0 && (
                      <span>{areaChargeLabel()}: {formatCurrency(areaCharge)}</span>
                    )}
                    {(additionalChargesInfo?.charges || []).map((c, index) => (
                      <span key={`addl-${c.id || index}`}>{c.name}{c.type === 'percent' ? ` (${c.value}%)` : ''}: {formatCurrency(c.amount || 0)}</span>
                    ))}
                    {splitGstForDisplay(taxBreakdown, countryCode).map((tax, index) => (
                      <span key={index}>{tax.name} ({tax.rate}%){tax.inclusive ? ' (incl.)' : ''}: {formatCurrency(tax.amount || 0)}</span>
                    ))}
                    {tipAmount > 0 && (
                      <span style={{ color: '#fef08a' }}>Tip: {formatCurrency(tipAmount)}</span>
                    )}
                    {roundOffAmount !== 0 && isRoleAllowed(billingSettings?.roundOffRoles) && (
                      <span>Round-off: {roundOffAmount > 0 ? '+' : ''}{formatCurrency(roundOffAmount)}</span>
                    )}
                  </div>
                </div>
                <span style={{ fontSize: isMobile ? '18px' : '19px', fontWeight: 'bold' }}>{formatCurrency(editPreFillPending && currentOrder?.finalAmount != null ? currentOrder.finalAmount : (settleFinalAmount()))}</span>
              </div>
              {useWallet && parseFloat(walletRedeemAmount) > 0 && (
                <div style={{ marginTop: '6px', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.25)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                    <span style={{ fontSize: '11px', opacity: 0.9, display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <FaWallet size={9} /> {t('dashboard.walletApplied')}
                    </span>
                    <span style={{ fontSize: '13px', fontWeight: 700, color: '#bbf7d0' }}>-{formatCurrency(parseFloat(walletRedeemAmount))}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700 }}>{t('dashboard.amountToPay')}</span>
                    <span style={{ fontSize: '18px', fontWeight: 'bold' }}>
                      {formatCurrency(Math.max(0, Math.round(((grandTotal !== null ? grandTotal : getTotalAmount()) - parseFloat(walletRedeemAmount)) * 100) / 100))}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Actions Section */}
          {!shouldShowOrderSummary() && (
            <div style={{ padding: isMobile ? '4px 8px 8px 8px' : '6px 12px 12px 12px' }}>
              {/* Covers (Pax) Stepper — only for Dine-In. Moved up here as order-meta so it sits
                  near the top of the checkout instead of far below the customer block. */}
              {(orderType === 'dine_in' || orderType === 'dine-in') && posSettings?.showCovers !== false && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '5px 12px', background: dm ? dm.card : '#f8fafc', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '999px', marginBottom: isMobile ? '4px' : '6px' }}>
                  <span style={{ fontSize: '11px', color: dm ? dm.textSec : '#64748b', fontWeight: 600 }}>👥 Covers</span>
                  <button type="button" onClick={() => setCovers(c => Math.max(1, c - 1))} style={{ width: '22px', height: '22px', borderRadius: '50%', border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db', background: dm ? dm.white : '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700, color: '#dc2626' }}>−</button>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: dm ? dm.text : '#1f2937', minWidth: '18px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{covers}</span>
                  <button type="button" onClick={() => setCovers(c => c + 1)} style={{ width: '22px', height: '22px', borderRadius: '50%', border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db', background: dm ? dm.white : '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700, color: '#16a34a' }}>+</button>
                </div>
              )}
              {/* Offers, Discount, SC, Staff — horizontal scroll row */}
              {(() => {
                const hasOffers = genericOffers.length > 0 || personalizedOffers.length > 0;
                const hasLoyalty = loyaltySettings?.enabled && customerData && lookupStatus === 'found';
                const hasAnything = hasOffers || hasLoyalty || totalDiscountAmount > 0 || specialInstructions;
                const showOffers = hasAnything && cart.length > 0 && !staffBlocksOffers;
                const showDiscount = canEditManualDiscount && cart.length > 0;
                const showSC = billingSettings.serviceChargeEnabled && billingSettings.serviceChargeShowOnDashboard && isRoleAllowed(billingSettings.serviceChargeRoles) && cart.length > 0;
                const showStaffAssign = posSettings.showAssignStaff && onAssignedStaffChange && cart.length > 0 && !isTablet;
                const showStaffPerk = !!staffPerkCfg && cart.length > 0;
                if (!showOffers && !showDiscount && !showSC && !showStaffAssign && !showStaffPerk) return null;

                const activeOfferCount = (offerSettings?.allowMultipleOffers ? selectedOfferIds : (selectedOfferId ? [selectedOfferId] : [])).length;
                const loyaltyDisc = getLoyaltyDiscountAmount();
                const earnPts = getLoyaltyPointsToEarn();
                const couponDisc = getCouponDiscountAmount();
                const hasApplied = activeOfferCount > 0 || loyaltyDisc > 0 || couponDisc > 0;

                return (
                  <div style={{ overflowX: 'auto', marginBottom: isMobile ? '4px' : '6px', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                    <style>{`.billing-scroll-row::-webkit-scrollbar { display: none; }`}</style>
                    <div className="billing-scroll-row" style={{ display: 'flex', gap: '6px', alignItems: 'stretch', whiteSpace: 'nowrap', minWidth: 'min-content' }}>
                    {showOffers && (
                      <button
                        onClick={() => setShowOffersModal(true)}
                        style={{
                          flexShrink: 0, padding: '4px 6px', borderRadius: '8px',
                          border: hasApplied ? '1.5px solid #86efac' : '1.5px dashed #d1d5db',
                          background: hasApplied
                            ? 'linear-gradient(135deg, #f0fdf4, #ecfdf5)'
                            : 'linear-gradient(135deg, #f8fafc, #f1f5f9)',
                          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px',
                          transition: 'all 0.2s',
                          boxShadow: hasApplied ? '0 1px 4px rgba(22,163,74,0.08)' : '0 1px 2px rgba(0,0,0,0.04)',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; }}
                      >
                        <FaTag size={9} style={{ color: hasApplied ? '#16a34a' : '#9ca3af', flexShrink: 0 }} />
                        <div style={{ textAlign: 'left' }}>
                          {hasApplied ? (
                            <span style={{ fontSize: '10px', fontWeight: 700, color: dm ? dm.greenText : '#15803d', whiteSpace: 'nowrap' }}>
                              -{formatCurrency(totalDiscountAmount)}
                              {activeOfferCount > 0 && <span style={{ fontWeight: 500 }}> · {activeOfferCount} offer{activeOfferCount > 1 ? 's' : ''}</span>}
                            </span>
                          ) : (
                            <span style={{ fontSize: '10px', fontWeight: 600, color: dm ? dm.text : '#374151', whiteSpace: 'nowrap' }}>
                              Offers{hasOffers ? ` (${applicableOffers.length})` : ''}
                            </span>
                          )}
                        </div>
                        <FaChevronDown size={7} style={{ color: hasApplied ? '#15803d' : '#9ca3af', flexShrink: 0 }} />
                      </button>
                    )}
                    {showStaffPerk && (
                      <button type="button" data-testid="staff-perk-btn" onClick={() => setShowStaffPicker(true)}
                        title="Staff member's own order — free items + staff discount"
                        style={{
                          padding: '5px 10px', borderRadius: '10px', flexShrink: 0, cursor: 'pointer', whiteSpace: 'nowrap',
                          border: staffPerk ? '1.5px solid #a5b4fc' : (dm ? '1px solid ' + dm.border : '1px solid #e5e7eb'),
                          background: staffPerk ? '#eef2ff' : (dm ? dm.card : '#fafafa'),
                          color: staffPerk ? '#3730a3' : (dm ? dm.text : '#374151'), fontSize: '10px', fontWeight: 700,
                        }}>
                        👤 {staffPerk ? `${staffPerk.staffName}${getManualDiscountAmount() > 0 ? ` · -${formatCurrency(getManualDiscountAmount())}` : ''}` : 'Staff'}
                      </button>
                    )}
                    {showDiscount && !staffPerk && (
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0,
                        padding: '4px 8px', borderRadius: '10px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.card : '#fafafa',
                      }}>
                        <span style={{ fontSize: '10px', fontWeight: 600, color: dm ? dm.textSec : '#6b7280', whiteSpace: 'nowrap' }}>Discount</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="0"
                          value={manualDiscountValue}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === '' || /^\d*\.?\d{0,2}$/.test(v)) {
                              const num = parseFloat(v) || 0;
                              if (manualDiscountTypeState === 'percentage' && discountSettings.maxDiscountPercent && num > discountSettings.maxDiscountPercent) return;
                              if (manualDiscountTypeState === 'flat' && discountSettings.maxDiscountAmount && num > discountSettings.maxDiscountAmount) return;
                              setManualDiscountValue(v);
                            }
                          }}
                          style={{
                            width: '48px', padding: '4px 6px',
                            border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px',
                            fontSize: '11px', textAlign: 'right', outline: 'none',
                            backgroundColor: dm ? dm.white : 'white',
                          }}
                        />
                        <select
                          value={manualDiscountTypeState}
                          onChange={(e) => { setManualDiscountTypeState(e.target.value); setManualDiscountValue(''); }}
                          style={{
                            padding: '4px 4px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', borderRadius: '6px',
                            fontSize: '11px', backgroundColor: dm ? dm.white : 'white', cursor: 'pointer', outline: 'none',
                          }}
                        >
                          <option value="flat">{getCurrencySymbol()}</option>
                          <option value="percentage">%</option>
                        </select>
                        {manualDiscountPendingOtp ? (
                          <>
                            <span title="Not applied yet — needs an approval code" style={{ fontSize: '10px', fontWeight: 600, color: '#b45309', whiteSpace: 'nowrap' }}>
                              -{formatCurrency(getRawManualDiscountAmount())} · needs OTP
                            </span>
                            <button
                              type="button"
                              onClick={() => { setDiscountOtpRequestKey(manualDiscountKey); setShowDiscountOtp(true); }}
                              style={{
                                flexShrink: 0, padding: '3px 9px', borderRadius: '999px', border: 'none',
                                background: '#dc2626', color: '#fff', fontSize: '10px', fontWeight: 700,
                                cursor: 'pointer', whiteSpace: 'nowrap',
                              }}
                            >
                              Verify OTP
                            </button>
                          </>
                        ) : getManualDiscountAmount() > 0 && (
                          <span style={{ fontSize: '10px', fontWeight: 600, color: '#16a34a', whiteSpace: 'nowrap' }}>
                            -{formatCurrency(getManualDiscountAmount())}{discountOtpRequired ? ' ✓' : ''}
                          </span>
                        )}
                      </div>
                    )}
                    {getRawManualDiscountAmount() > 0 && !staffPerk && (
                      <div style={{ marginTop: '4px', flexBasis: '100%' }}>
                        <input
                          type="text"
                          placeholder="Discount reason (optional)"
                          value={discountReason}
                          onChange={(e) => setDiscountReason(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '6px 10px',
                            border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
                            borderRadius: '6px',
                            fontSize: '11px',
                            outline: 'none',
                            backgroundColor: dm ? dm.white : 'white',
                            color: dm ? dm.text : '#374151',
                          }}
                        />
                      </div>
                    )}
                    {showSC && (
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: '0',
                        borderRadius: '10px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', overflow: 'hidden',
                        background: dm ? dm.card : '#fafafa', flexShrink: 0,
                      }}>
                        <button
                          onClick={() => setServiceChargeOverridePersistent(serviceChargeOverride === false ? true : false)}
                          style={{
                            padding: '4px 8px', border: 'none', cursor: 'pointer',
                            fontSize: '9px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '3px',
                            background: serviceChargeOverride !== false ? (dm ? dm.greenBg : '#dcfce7') : (dm ? dm.redBg : '#fee2e2'),
                            color: serviceChargeOverride !== false ? '#16a34a' : '#dc2626',
                            transition: 'all 0.2s',
                          }}
                        >
                          <FaConciergeBell size={8} />
                          SC
                        </button>
                        {serviceChargeOverride !== false && billingSettings.serviceChargeAllowRateEdit ? (
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate}
                            onChange={(e) => setServiceChargeRateOverride(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                            style={{
                              width: '36px', padding: '4px 2px', border: 'none', borderLeft: '1px solid #e5e7eb',
                              fontSize: '10px', fontWeight: 700, outline: 'none', background: dm ? dm.white : 'white', textAlign: 'center',
                            }}
                          />
                        ) : serviceChargeOverride !== false ? (
                          <span style={{ padding: '4px 6px', fontSize: '10px', fontWeight: 700, color: dm ? dm.text : '#374151', borderLeft: '1px solid #e5e7eb' }}>
                            {serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate}
                          </span>
                        ) : null}
                        {serviceChargeOverride !== false && (
                          <span style={{ fontSize: '9px', color: dm ? dm.textSec : '#6b7280', paddingRight: '6px' }}>%</span>
                        )}
                        {serviceChargeOverride === false && (
                          <span style={{ padding: '4px 8px', fontSize: '9px', fontWeight: 700, color: '#dc2626', borderLeft: '1px solid #fecaca' }}>OFF</span>
                        )}
                      </div>
                    )}
                    {showStaffAssign && (
                      <div style={{ position: 'relative', flexShrink: 0, minWidth: '100px' }}>
                        <input
                          type="text"
                          placeholder="Assign Staff"
                          value={staffQuery !== '' ? staffQuery : (assignedStaff?.name || '')}
                          onFocus={() => { fetchStaffList(); setStaffDropdownOpen(true); }}
                          onBlur={() => setTimeout(() => setStaffDropdownOpen(false), 200)}
                          onChange={(e) => {
                            setStaffQuery(e.target.value);
                            onAssignedStaffChange(e.target.value ? { name: e.target.value, id: null } : null);
                          }}
                          style={{
                            width: '100%',
                            padding: '4px 6px',
                            border: `1.5px solid ${assignedStaff?.name ? '#86efac' : '#d1d5db'}`,
                            borderRadius: '10px',
                            fontSize: '10px',
                            fontWeight: 500,
                            color: dm ? dm.text : '#1f2937',
                            outline: 'none',
                            boxSizing: 'border-box',
                            background: assignedStaff?.name ? (dm ? dm.greenBg : '#f0fdf4') : (dm ? dm.inputBg : '#fafafa'),
                            transition: 'border-color 0.2s',
                            height: '100%',
                          }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.target.blur(); } }}
                        />
                        {staffDropdownOpen && filteredStaff.length > 0 && (
                          <div style={{
                            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                            background: dm ? dm.white : 'white', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.12)', maxHeight: '150px', overflow: 'auto', marginTop: '4px',
                          }}>
                            {filteredStaff.map(s => (
                              <div key={s.id} onMouseDown={(e) => {
                                e.preventDefault();
                                onAssignedStaffChange({ name: s.name, id: s.id });
                                setStaffQuery('');
                                setStaffDropdownOpen(false);
                              }} style={{
                                padding: '6px 10px', cursor: 'pointer', fontSize: '11px',
                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                borderBottom: '1px solid #f8fafc',
                              }}
                                onMouseEnter={(e) => e.currentTarget.style.background = dm ? dm.cardHover : '#f8fafc'}
                                onMouseLeave={(e) => e.currentTarget.style.background = dm ? dm.white : 'white'}
                              >
                                <span style={{ fontWeight: 500, color: dm ? dm.text : '#1f2937' }}>{s.name}</span>
                                <span style={{ fontSize: '9px', color: dm ? dm.textMuted : '#9ca3af' }}>{s.role}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    </div>
                  </div>
                );
              })()}

                {/* Validation states */}
                {(() => {
                  const mobileDigits = String(customerMobile || '').replace(/\D/g, '');
                  const isValidMobile = mobileDigits.length >= getPhoneMinLength(countryCode);
                  const isValidName = String(customerName || '').trim().length > 3;
                  const isValidTable = String(tableNumber || '').trim().length > 0 && /\d/.test(String(tableNumber));
                  const isValidRoom = String(manualRoomNumber || '').trim().length > 0 && /\d/.test(String(manualRoomNumber));
                  const isValidLocation = locationType === 'room' ? isValidRoom : isValidTable;
                  
                  return (
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(auto-fit, minmax(120px, 1fr))',
                  gap: isMobile ? '4px' : '6px',
                  alignItems: 'start',
                  }}>
                    {/* Staff order: the customer boxes are replaced by one line (who it is for + Change). */}
                    {staffPerk && (
                      <div data-testid="staff-perk-customer-note" style={{
                        gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px',
                        padding: isMobile ? '6px 10px' : '8px 12px', borderRadius: isMobile ? '6px' : '8px',
                        border: '1.5px solid #a5b4fc', background: dm ? 'rgba(99,102,241,0.12)' : '#eef2ff',
                        color: dm ? dm.text : '#3730a3', fontSize: isMobile ? '11px' : '12px',
                      }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            👤 Staff order for <b>{staffPerk.staffName}</b> · no customer details needed
                          </div>
                          <div data-testid="staff-perk-summary" style={{ marginTop: '2px', fontSize: isMobile ? '10px' : '11px', color: staffPerkMsg ? '#dc2626' : (dm ? dm.textSec : '#4b5563') }}>
                            {staffPerkSummaryText()}
                            {staffBlocksOffers && !staffPerkMsg && <span data-testid="staff-perk-no-offers" style={{ color: dm ? dm.textMuted : '#9ca3af' }}>{' · Offers don\'t apply to staff orders'}</span>}
                          </div>
                        </div>
                        <button type="button" onClick={() => setShowStaffPicker(true)} style={{
                          flexShrink: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                          color: '#4f46e5', fontWeight: 700, fontSize: 'inherit',
                        }}>Change</button>
                      </div>
                    )}
                    {/* Customer Mobile + Lookup (Phone First) */}
                    {!posSettings.hideMobile && !staffPerk && (
                    <div style={{ position: 'relative' }}>
                    <input
                      type="tel"
                      placeholder={posSettings.mobileLabel || 'Mobile Number'}
                      value={customerMobile || ''}
                        maxLength={getPhoneMinLength(countryCode) + 3}
                      style={{
                          width: '100%',
                        padding: isMobile ? '6px 8px' : '8px 10px',
                        paddingRight: '36px',
                          border: `1.5px solid ${
                            lookupStatus === 'error' ? '#ef4444' :
                            lookupStatus === 'found' ? '#22c55e' :
                            lookupStatus === 'not_found' && isValidMobile ? '#f59e0b' :
                            isValidMobile ? '#22c55e' : '#e5e7eb'
                          }`,
                        borderRadius: isMobile ? '6px' : '8px',
                        fontSize: isMobile ? '11px' : '12px',
                        outline: 'none',
                        backgroundColor: lookupStatus === 'found' ? (dm ? dm.greenBg : '#f0fdf4') : lookupStatus === 'error' ? (dm ? dm.redBg : '#fef2f2') : (dm ? dm.inputBg : '#ffffff'),
                        transition: 'border-color 0.2s, box-shadow 0.2s, background-color 0.2s',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                        boxSizing: 'border-box',
                      }}
                      onChange={(e) => {
                          const digits = (e.target.value || '').replace(/\D/g, '');
                        if (typeof onCustomerMobileChange === 'function') {
                            onCustomerMobileChange(digits);
                          }
                          triggerLookup(digits);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const digits = (e.target.value || '').replace(/\D/g, '');
                            const minLen = getPhoneMinLength(countryCode);
                            if (digits.length >= minLen) {
                              triggerLookup(digits, { force: true });
                            }
                          }
                        }}
                        onFocus={(e) => {
                          e.target.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.1)';
                          const digits = (e.target.value || '').replace(/\D/g, '');
                          const minLen = getPhoneMinLength(countryCode);
                          e.target.style.borderColor = digits.length >= minLen ? '#22c55e' : '#6366f1';
                        }}
                        onBlur={(e) => {
                          e.target.style.boxShadow = '0 1px 2px rgba(0,0,0,0.04)';
                          const digits = (e.target.value || '').replace(/\D/g, '');
                          const minLen = getPhoneMinLength(countryCode);
                          e.target.style.borderColor = lookupStatus === 'error' ? '#ef4444' :
                            lookupStatus === 'found' ? '#22c55e' :
                            digits.length >= minLen ? '#22c55e' : '#e5e7eb';
                        }}
                      />
                      {/* Status icon inside input — right side */}
                      <span style={{
                        position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)',
                        display: 'flex', alignItems: 'center', gap: '2px',
                      }}>
                        {lookupStatus === 'loading' ? (
                          <span style={{
                            width: '14px', height: '14px', border: '2px solid #e0e7ff', borderTopColor: '#6366f1',
                            borderRadius: '50%', animation: 'custSpin .6s linear infinite', display: 'inline-block',
                          }} />
                        ) : lookupStatus === 'found' ? (
                          <FaCheckCircle size={14} color="#22c55e" title="Customer found" />
                        ) : lookupStatus === 'not_found' && isValidMobile ? (
                          <FaUserPlus size={13} color="#f59e0b" title="New customer" />
                        ) : lookupStatus === 'error' ? (
                          <button
                            type="button"
                            onClick={() => {
                              const digits = (customerMobile || '').replace(/\D/g, '');
                              triggerLookup(digits, { force: true });
                            }}
                            title="Retry lookup"
                            style={{
                              background: 'none', border: 'none', cursor: 'pointer', padding: '2px',
                              display: 'flex', alignItems: 'center', color: '#ef4444',
                            }}
                          >
                            <FaRedo size={12} />
                          </button>
                        ) : isValidMobile ? (
                          <button
                            type="button"
                            onClick={() => {
                              const digits = (customerMobile || '').replace(/\D/g, '');
                              triggerLookup(digits, { force: true });
                            }}
                            title="Fetch customer details"
                            style={{
                              background: 'none', border: 'none', cursor: 'pointer', padding: '2px',
                              display: 'flex', alignItems: 'center', color: dm ? dm.textMuted : '#9ca3af',
                              transition: 'color 0.15s',
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.color = '#6366f1'}
                            onMouseLeave={(e) => e.currentTarget.style.color = '#9ca3af'}
                          >
                            <FaRedo size={11} />
                          </button>
                        ) : null}
                      </span>
                      <style>{`@keyframes custSpin{to{transform:translateY(-50%) rotate(360deg)}}`}</style>
                    </div>
                    )}

                    {/* #20 Walk-in KRA PIN (Kenya eTIMS) — tags the order (customerTin) for the
                        fiscal receipt WITHOUT creating a CRM customer. Only shown when eTIMS is on. */}
                    {etimsEnabled && (
                    <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      placeholder="KRA PIN (optional)"
                      value={customerTin || ''}
                      onChange={(e) => onCustomerTinChange?.(String(e.target.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15))}
                      style={{
                        width: '100%',
                        padding: isMobile ? '6px 8px' : '8px 10px',
                        border: '1.5px solid #e5e7eb',
                        borderRadius: isMobile ? '6px' : '8px',
                        fontSize: isMobile ? '11px' : '12px',
                        outline: 'none',
                        backgroundColor: dm ? dm.inputBg : '#ffffff',
                        boxSizing: 'border-box',
                        letterSpacing: '0.03em',
                      }}
                    />
                    {/* hint only — never blocks billing */}
                    {customerTin && !/^[A-Z]\d{9}[A-Z]$/.test(customerTin) && (
                      <div style={{ fontSize: '10px', color: '#dc2626', marginTop: '3px' }}>KRA PIN: letter + 9 digits + letter (e.g. P051813230X)</div>
                    )}
                    </div>
                    )}

                    {/* Customer Name — always visible, pre-filled when customer found */}
                    {!posSettings.hideCustomerName && !staffPerk && (
                    <div style={{ position: 'relative' }}>
                    <input
                      type="text"
                      placeholder={posSettings.customerNameLabel || t('dashboard.customerName')}
                      value={customerName || ''}
                      style={{
                          width: '100%',
                        padding: isMobile ? '6px 8px' : '8px 10px',
                        paddingRight: (lookupStatus === 'found' && customerData) ? '36px' : (isMobile ? '8px' : '10px'),
                          border: `1.5px solid ${(lookupStatus === 'found' && customerData) ? '#0891b2' : isValidName ? '#22c55e' : '#e5e7eb'}`,
                        borderRadius: isMobile ? '6px' : '8px',
                        fontSize: isMobile ? '11px' : '12px',
                        outline: 'none',
                        backgroundColor: (lookupStatus === 'found' && customerData) ? (dm ? dm.blueBg : '#ecfeff') : (dm ? dm.inputBg : '#ffffff'),
                        transition: 'border-color 0.2s, box-shadow 0.2s',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                        boxSizing: 'border-box',
                      }}
                      onChange={(e) => {
                        if (typeof onCustomerNameChange === 'function') {
                          onCustomerNameChange(e.target.value);
                        }
                        searchCustomersByName(e.target.value);
                      }}
                        onFocus={(e) => {
                          e.target.style.boxShadow = '0 0 0 3px rgba(99,102,241,0.1)';
                          const val = e.target.value.trim();
                          e.target.style.borderColor = val.length > 3 ? '#22c55e' : '#6366f1';
                          if (nameSuggestions.length > 0) setShowNameSuggest(true);
                        }}
                        onBlur={(e) => {
                          e.target.style.boxShadow = '0 1px 2px rgba(0,0,0,0.04)';
                          const val = e.target.value.trim();
                          e.target.style.borderColor = (lookupStatus === 'found' && customerData) ? '#0891b2' : val.length > 3 ? '#22c55e' : '#e5e7eb';
                          setTimeout(() => setShowNameSuggest(false), 150);
                        }}
                    />
                    {/* Customer name suggestions (existing customers matching the typed name) */}
                    {showNameSuggest && nameSuggestions.length > 0 && (
                      <div style={{
                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 60,
                        marginTop: '4px', background: dm ? dm.white : '#ffffff',
                        border: `1px solid ${dm ? dm.border : '#e5e7eb'}`, borderRadius: '10px',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.14)', maxHeight: '240px', overflowY: 'auto',
                      }}>
                        {nameSuggestions.map((c) => (
                          <button
                            key={c.id || c.phone}
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); pickCustomerSuggestion(c); }}
                            style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
                              width: '100%', padding: '8px 10px', border: 'none', background: 'transparent',
                              cursor: 'pointer', textAlign: 'left', borderBottom: `1px solid ${dm ? dm.border : '#f3f4f6'}`,
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.background = dm ? '#1e293b' : '#f9fafb'}
                            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                          >
                            <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                              <span style={{ fontSize: '12px', fontWeight: 600, color: dm ? dm.textSec : '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name || 'Unnamed'}</span>
                              <span style={{ fontSize: '11px', color: dm ? dm.textMuted : '#6b7280' }}>{c.phone || ''}{c.totalOrders ? ` · ${c.totalOrders} orders` : ''}</span>
                            </span>
                            {c.outstandingBalance > 0 && (
                              <span style={{ fontSize: '10px', fontWeight: 700, color: '#dc2626', flexShrink: 0 }}>Due {formatCurrency(c.outstandingBalance)}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {/* Verified badge inside name field */}
                    {lookupStatus === 'found' && customerData && (
                      <span style={{
                        position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)',
                        color: '#0891b2', display: 'flex', alignItems: 'center',
                      }}>
                        <FaCheckCircle size={14} />
                      </span>
                    )}
                    </div>
                    )}

                    {/* Small link to open this customer's full profile — only when they exist in
                        our DB. Web opens a new tab; the installed app redirects in-app. */}
                    {lookupStatus === 'found' && customerData?.id && (
                      <button
                        type="button"
                        onClick={openCustomerProfile}
                        title="Open this customer's profile"
                        style={{
                          gridColumn: '1 / -1', justifySelf: 'start',
                          background: dm ? 'rgba(8,145,178,0.14)' : '#ecfeff', border: dm ? '1px solid rgba(8,145,178,0.3)' : '1px solid #cffafe',
                          padding: isMobile ? '3px 10px' : '4px 11px', borderRadius: '999px',
                          margin: isMobile ? '1px 0 0' : '2px 0 0',
                          color: '#0891b2', fontSize: isMobile ? '10.5px' : '11px', fontWeight: 700,
                          cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px',
                        }}
                      >
                        View profile <span aria-hidden="true">↗</span>
                      </button>
                    )}

                    {/* Customer Info Card — orders/points chip. When the customer has a wallet
                        balance it shares this row with a live wallet chip (below), so the cashier
                        sees remaining balance and can apply it in one tap without opening the modal. */}
                    {lookupStatus === 'found' && customerData && (
                      <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <button
                        onClick={() => setShowOffersModal(true)}
                        style={{
                          flex: '0 1 auto', minWidth: 0,
                          padding: isMobile ? '6px 12px' : '6px 12px',
                          borderRadius: '999px',
                          border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
                          background: dm ? dm.card : '#f4f6f9',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: isMobile ? '10px' : '8px',
                          fontSize: isMobile ? '12px' : '11px',
                          fontWeight: 600,
                          color: dm ? dm.text : '#334155',
                          transition: 'all 0.2s',
                          whiteSpace: 'nowrap',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
                        title="View customer details & offers"
                      >
                        <div style={{
                          width: isMobile ? '24px' : '20px', height: isMobile ? '24px' : '20px',
                          borderRadius: '50%', background: 'linear-gradient(135deg, #f2704a, #e5342b)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                        }}>
                          <FaUser size={isMobile ? 9 : 8} style={{ color: '#fff' }} />
                        </div>
                        {customerData.loyaltyPoints > 0 && (
                          <span style={{ color: '#2563eb', fontWeight: 700, fontSize: isMobile ? '11px' : '10px', display: 'flex', alignItems: 'center', gap: '3px', background: dm ? '#1a2540' : '#e8f0fe', padding: '2px 8px', borderRadius: '999px' }}>
                            <FaStar size={8} style={{ color: '#2563eb' }} />{customerData.loyaltyPoints}
                          </span>
                        )}
                        <span style={{ color: dm ? dm.textSec : '#64748b', fontSize: isMobile ? '11px' : '10px', fontWeight: 600 }}>
                          {customerData.totalOrders} orders
                        </span>
                        <FaChevronDown size={8} style={{ color: dm ? dm.textMuted : '#94a3b8', marginLeft: isMobile ? 'auto' : '0', flexShrink: 0 }} />
                      </button>

                      {/* Live wallet-balance chip — only when this customer has a positive balance.
                          One-tap "Use" mirrors the Order Details modal (sets useWallet + prefills the
                          redeem amount = min(balance, bill)); everything downstream already keys off
                          useWallet + walletRedeemAmount, so no extra wiring is needed. */}
                      {walletBalance > 0 && (
                        <div style={{
                          flex: '1 1 auto', minWidth: 0,
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px',
                          padding: isMobile ? '6px 10px' : '6px 10px',
                          borderRadius: '999px',
                          border: `1px solid ${useWallet ? '#6ee7b7' : '#a7f3d0'}`,
                          background: dm ? '#12301f' : '#e7f6ee',
                          whiteSpace: 'nowrap',
                        }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0, overflow: 'hidden' }}>
                            <FaWallet size={isMobile ? 11 : 10} style={{ color: '#0f9d58', flexShrink: 0 }} />
                            <span style={{ fontSize: isMobile ? '11px' : '10.5px', fontWeight: 800, color: dm ? '#6ee7b7' : '#0b7a44', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {(() => {
                                // While applied, show the balance that WILL remain after this order.
                                // walletRedeemAmount is already capped at the bill (min(balance, bill)),
                                // so remaining is clamped at 0 and never shows negative.
                                const remaining = Math.max(0, Math.round((walletBalance - (parseFloat(walletRedeemAmount) || 0)) * 100) / 100);
                                return useWallet
                                  ? (<>{formatCurrency(remaining)} <span style={{ fontSize: isMobile ? '9px' : '8.5px', fontWeight: 600, color: dm ? '#93c5fd' : '#3b82f6' }}>after bill</span></>)
                                  : formatCurrency(walletBalance);
                              })()}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const next = !useWallet;
                              setUseWallet(next);
                              walletAutoAmountRef.current = true;
                              if (next) {
                                const billAmount = settleFinalAmount();
                                setWalletRedeemAmount(String(Math.round(Math.min(walletBalance, Math.max(0, billAmount)) * 100) / 100));
                              } else {
                                setWalletRedeemAmount('');
                              }
                            }}
                            title={useWallet ? t('common.cancel') : t('dashboard.use')}
                            style={{
                              flexShrink: 0,
                              padding: '3px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: 700,
                              background: useWallet ? '#dc2626' : '#0f9d58', color: '#fff', border: 'none',
                              cursor: 'pointer', transition: 'all 0.15s',
                            }}
                          >
                            {useWallet ? t('common.cancel') : t('dashboard.use')}
                          </button>
                        </div>
                      )}
                      {/* Due chip — read-only display of the customer's existing outstanding balance
                          (from the same lookup data), styled amber to sit alongside the other chips. */}
                      {customerData.outstandingBalance > 0 && (
                        <div style={{
                          flex: '0 1 auto', minWidth: 0,
                          display: 'inline-flex', alignItems: 'center', gap: '5px',
                          padding: isMobile ? '6px 11px' : '6px 12px',
                          borderRadius: '999px',
                          border: dm ? '1px solid #4d3a12' : '1px solid #fde3bf',
                          background: dm ? '#2e2413' : '#fdf1df',
                          color: dm ? '#f6bd6d' : '#9c5c05', fontWeight: 800,
                          fontSize: isMobile ? '11px' : '10.5px', whiteSpace: 'nowrap',
                        }}>
                          ⚠ Due {formatCurrency(customerData.outstandingBalance)}
                        </div>
                      )}
                      </div>
                    )}

                    {/* New Customer indicator — when phone entered but no profile found */}
                    {lookupStatus === 'not_found' && customerMobile && (
                      <div style={{
                        gridColumn: '1 / -1',
                        padding: isMobile ? '5px 10px' : '5px 10px',
                        borderRadius: '8px',
                        border: '1px solid #bbf7d0',
                        backgroundColor: dm ? dm.greenBg : '#f0fdf4',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: isMobile ? '11px' : '10px',
                        color: '#16a34a',
                        fontWeight: 500,
                      }}>
                        <FaUser size={8} />
                        <span>New customer — will be saved on billing</span>
                      </div>
                    )}
                      
                      {/* Table/Room Number - Inline when not in-room dining, or when in-room dining is enabled */}
                      {!posSettings.hideTableField && (!inRoomDiningEnabled ? (
                        /* Simple Table Input - All on one line */
                        <input
                          type="text"
                          placeholder={posSettings.tableLabel || 'Table No'}
                          value={tableNumber || ''}
                          style={{
                            width: '100%',
                            padding: isMobile ? '6px 8px' : '8px 10px',
                            border: `2px solid ${isValidTable ? '#22c55e' : '#d1d5db'}`,
                            borderRadius: '6px',
                            fontSize: isMobile ? '11px' : '12px',
                            outline: 'none',
                            backgroundColor: dm ? dm.inputBg : '#f9fafb',
                            transition: 'border-color 0.2s'
                          }}
                          onChange={(e) => {
                            if (typeof onTableNumberChange === 'function') {
                              onTableNumberChange(e.target.value);
                            }
                          }}
                          onFocus={(e) => {
                            const val = e.target.value.trim();
                            e.target.style.borderColor = (val.length > 0 && /\d/.test(val)) ? '#22c55e' : '#d1d5db';
                          }}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            e.target.style.borderColor = (val.length > 0 && /\d/.test(val)) ? '#22c55e' : '#d1d5db';
                          }}
                        />
                      ) : (
                        /* Combined Table/Room Selector with Input Box */
                        <div style={{
                          display: 'flex',
                          gap: '4px',
                          alignItems: 'stretch',
                          width: '100%',
                        }}>
                          <div style={{ display: 'flex', gap: '0', flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => {
                                if (typeof setLocationType === 'function') {
                                  setLocationType('table');
                                  if (typeof setManualRoomNumber === 'function') {
                                    setManualRoomNumber('');
                                  }
                                }
                              }}
                              style={{
                                padding: isMobile ? '10px 12px' : '7px 10px',
                                borderRadius: '6px 0 0 6px',
                                border: '2px solid',
                                borderRight: 'none',
                                backgroundColor: locationType === 'table' ? '#ef4444' : 'white',
                                color: locationType === 'table' ? 'white' : '#374151',
                                borderColor: locationType === 'table' ? '#ef4444' : '#e5e7eb',
                                fontWeight: '600',
                                fontSize: isMobile ? '12px' : '11px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '3px',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              <FaTable size={11} />
                              Table
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (typeof setLocationType === 'function') {
                                  setLocationType('room');
                                  if (typeof onTableNumberChange === 'function') {
                                    onTableNumberChange('');
                                  }
                                }
                              }}
                              style={{
                                padding: isMobile ? '10px 12px' : '7px 10px',
                                borderRadius: '0 6px 6px 0',
                                border: '2px solid',
                                backgroundColor: locationType === 'room' ? '#ef4444' : 'white',
                                color: locationType === 'room' ? 'white' : '#374151',
                                borderColor: locationType === 'room' ? '#ef4444' : '#e5e7eb',
                                fontWeight: '600',
                                fontSize: isMobile ? '12px' : '11px',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '3px',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              <FaBed size={11} />
                              Room
                            </button>
                          </div>
                          {/* Input Box - Shows Table or Room based on selection.
                              For rooms, offer an autocomplete of currently CHECKED-IN rooms (with the
                              guest name) so staff pick a valid, occupied room instead of typing blind
                              — a wrong room silently orphans the food off the guest's folio. */}
                          {locationType === 'room' && occupiedRooms && occupiedRooms.length > 0 && (
                            <datalist id="dineopen-occupied-rooms">
                              {occupiedRooms.map((r) => (
                                <option key={r.checkInId || r.roomNumber} value={r.roomNumber}>
                                  {`Room ${r.roomNumber}${r.guestName ? ' — ' + r.guestName : ''}`}
                                </option>
                              ))}
                            </datalist>
                          )}
                          <input
                            type="text"
                            placeholder={locationType === 'room' ? 'Room No' : 'Table No'}
                            list={locationType === 'room' ? 'dineopen-occupied-rooms' : undefined}
                            value={locationType === 'room' ? (manualRoomNumber || '') : (tableNumber || '')}
                            style={{
                              flex: 1,
                              minWidth: '60px',
                              maxWidth: '80px',
                              padding: isMobile ? '10px 12px' : '7px 10px',
                              border: `2px solid ${isValidLocation ? '#22c55e' : '#d1d5db'}`,
                              borderRadius: '6px',
                              fontSize: isMobile ? '14px' : '12px',
                              outline: 'none',
                              backgroundColor: dm ? dm.inputBg : '#f9fafb',
                              transition: 'border-color 0.2s'
                            }}
                            onChange={(e) => {
                              if (locationType === 'room') {
                                if (typeof setManualRoomNumber === 'function') {
                                  setManualRoomNumber(e.target.value);
                                }
                              } else {
                                if (typeof onTableNumberChange === 'function') {
                                  onTableNumberChange(e.target.value);
                                }
                              }
                            }}
                            onFocus={(e) => {
                              const val = e.target.value.trim();
                              const hasDigits = /\d/.test(val);
                              e.target.style.borderColor = (val.length > 0 && hasDigits) ? '#22c55e' : '#3b82f6';
                            }}
                            onBlur={(e) => {
                              const val = e.target.value.trim();
                              const hasDigits = /\d/.test(val);
                              e.target.style.borderColor = (val.length > 0 && hasDigits) ? '#22c55e' : '#d1d5db';
                            }}
                          />
                        </div>
                      ))}

                      {/* Room→guest confirmation: reassure the cashier the food will land on the right
                          folio, or warn that the typed room has no active check-in (would orphan it). */}
                      {inRoomDiningEnabled && locationType === 'room' && String(manualRoomNumber || '').trim() && (() => {
                        const match = (occupiedRooms || []).find((r) => String(r.roomNumber) === String(manualRoomNumber).trim());
                        if (match) {
                          return (
                            <div style={{ marginTop: '5px', fontSize: '11px', color: '#16a34a', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                              <FaBed size={10} />
                              <span>{match.guestName || 'Guest'}{typeof match.balanceAmount === 'number' ? ` · Balance ${formatCurrency ? formatCurrency(match.balanceAmount) : match.balanceAmount}` : ''}</span>
                            </div>
                          );
                        }
                        return (
                          <div style={{ marginTop: '5px', fontSize: '11px', color: '#b45309' }}>
                            ⚠ No active check-in for Room {String(manualRoomNumber).trim()} — food won’t attach to a folio.
                          </div>
                        );
                      })()}

                    </div>
                  );
                })()}

              {/* (Covers stepper moved to the top of this checkout section — see above) */}

              {/* Payment Method Selection */}
              {isRoleAllowed(billingSettings.paymentMethodRoles) && <div style={{ marginBottom: isMobile ? '6px' : '16px' }}>
                <div style={{
                  fontSize: isMobile ? '10px' : '12px',
                  fontWeight: '700',
                  color: dm ? dm.text : '#1f2937',
                  marginBottom: isMobile ? '4px' : '8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <FaCreditCard size={12} />
                  {t('dashboard.paymentMethod')}
                </div>
                <div style={{ display: 'flex', gap: '4px' }}>
                  {[
                    ...(Array.isArray(posSettings.paymentMethods)
                      ? posSettings.paymentMethods.filter(pm => pm.enabled)
                      : [
                          { id: 'cash', label: t('dashboard.cash') },
                          ...(!posSettings.hideUPI ? [{ id: 'upi', label: t('dashboard.upi') }] : []),
                          ...(!posSettings.hideCard ? [{ id: 'card', label: t('dashboard.card') }] : [])
                        ]
                    ),
                    ...(ecrEnabled ? [{ id: 'card-terminal', label: 'Card (Terminal)' }] : []),
                  ].map((method) => {
                    const isSelected = paymentMethod === method.id;
                    const showDrawerDot = method.id === 'cash' && posSettings.enableCashDrawer && typeof window !== 'undefined' && window.electronAPI?.cashDrawer;
                    return (
                      <button
                        key={method.id}
                        onClick={() => setPaymentMethod(method.id)}
                        style={{
                          flex: 1,
                          padding: '6px 4px',
                          backgroundColor: isSelected ? '#ef4444' : (dm ? dm.white : 'white'),
                          color: isSelected ? 'white' : (dm ? dm.textSec : '#6b7280'),
                          border: isSelected ? '1px solid #ef4444' : (dm ? '1px solid ' + dm.border : '1px solid #e5e7eb'),
                          borderRadius: '6px',
                          fontWeight: '600',
                          fontSize: '9px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          transition: 'all 0.2s',
                          boxShadow: isSelected ? '0 2px 6px rgba(239, 68, 68, 0.3)' : '0 1px 2px rgba(0, 0, 0, 0.05)',
                          position: 'relative',
                        }}
                        title={showDrawerDot ? 'Cash drawer will auto-open' : undefined}
                      >
                        {method.label}
                        {showDrawerDot && (
                          <span style={{
                            position: 'absolute', top: '-2px', right: '-2px',
                            width: '6px', height: '6px', borderRadius: '50%',
                            backgroundColor: isSelected ? '#4ade80' : '#10b981',
                            border: '1px solid white',
                          }} />
                        )}
                      </button>
                    );
                  })}
                </div>
                {/* M-Pesa transaction code — shown when an M-Pesa method is chosen; optional, never blocks billing */}
                {onPaymentReferenceChange && isMpesaMethod(paymentMethod, (Array.isArray(posSettings.paymentMethods) ? posSettings.paymentMethods : []).find(m => m?.id === paymentMethod)?.label) && (
                  <input
                    type="text"
                    data-testid="mpesa-ref"
                    placeholder="M-Pesa Transaction ID (e.g. SL45HX2K9P)"
                    value={paymentReference || ''}
                    onChange={(e) => onPaymentReferenceChange(cleanPaymentReference(e.target.value))}
                    style={{
                      width: '100%',
                      marginTop: isMobile ? '4px' : '6px',
                      padding: isMobile ? '6px 8px' : '8px 10px',
                      border: '1.5px solid #86efac',
                      borderRadius: isMobile ? '6px' : '8px',
                      fontSize: isMobile ? '11px' : '12px',
                      outline: 'none',
                      backgroundColor: dm ? dm.inputBg : '#ffffff',
                      color: dm ? dm.text : '#111827',
                      boxSizing: 'border-box',
                      letterSpacing: '0.04em',
                    }}
                  />
                )}
              </div>}

            </div>
          )}

          {/* Billing Features Toolbar */}
          {(() => {
            const billingTools = [
              billingSettings.cashTenderingEnabled && isRoleAllowed(billingSettings.cashTenderingRoles) && paymentMethod === 'cash' && { id: 'cash', icon: FaMoneyBillWave, label: 'Cash', color: '#10b981' },
              billingSettings.splitBillEnabled && isRoleAllowed(billingSettings.splitBillRoles) && { id: 'splitBill', icon: FaUsers, label: 'Split Bill', color: '#0ea5e9' },
              billingSettings.splitPaymentEnabled && isRoleAllowed(billingSettings.splitPaymentRoles) && (() => {
                // Placement gating:
                // - billingMode=true  → orderhistory Complete flow → show only if settlementShowOnOrderHistory
                // - billingMode=false → dashboard summary → show if settlementShowOnDashboard
                // - If both flags are off (legacy / misconfigured) → fall back to dashboard so the toggle still works.
                const showDash = billingSettings.settlementShowOnDashboard !== false;
                const showHist = billingSettings.settlementShowOnOrderHistory !== false;
                const bothOff = !showDash && !showHist;
                const visible = billingMode ? showHist : (showDash || bothOff);
                return visible;
              })() && { id: 'split', icon: FaCreditCard, label: 'Settlement', color: '#3b82f6' },
              billingSettings.tipsEnabled && isRoleAllowed(billingSettings.tipsRoles) && { id: 'tip', icon: FaHandHoldingUsd, label: 'Tip', color: '#f59e0b' },
              billingSettings.partialPaymentEnabled && isRoleAllowed(billingSettings.partialPaymentRoles) && { id: 'partial', icon: FaWallet, label: 'Credit', color: '#8b5cf6' },
              billingSettings.compVoidEnabled && isRoleAllowed(billingSettings.compVoidRoles) && { id: 'comp', icon: FaGift, label: 'Comp', color: '#ec4899' },
              billingSettings.compVoidEnabled && isRoleAllowed(billingSettings.compVoidRoles) && { id: 'void', icon: FaBan, label: 'Void', color: dm ? dm.textSec : '#6b7280' },
            ].filter(Boolean);

            if (billingTools.length === 0) return null;

            return (
              <div style={{ padding: '0 12px 8px 12px' }}>
                {/* Toolbar icons */}
                <div style={{ display: 'flex', gap: '6px', marginBottom: activeBillingPanel ? '8px' : 0 }}>
                  {billingTools.map(tool => {
                    const isActive = activeBillingPanel === tool.id;
                    const ToolIcon = tool.icon;
                    const hasValue = (tool.id === 'cash' && cashReceived) ||
                      (tool.id === 'tip' && tipAmount > 0) ||
                      (tool.id === 'split' && splitPayments.some(sp => sp.amount > 0)) ||
                      (tool.id === 'splitBill' && splitBillMode) ||
                      (tool.id === 'partial' && (parseFloat(partialPayAmount) > 0 || fullDueMode)) ||
                      ((tool.id === 'comp' || tool.id === 'void') && compVoidItems.length > 0);
                    return (
                      <button
                        key={tool.id}
                        onClick={() => {
                          // Split Bill always (re)opens in the right-side drawer — even when
                          // already active (e.g. restored in edit mode) — since the sidebar is
                          // too narrow for the full experience.
                          if (tool.id === 'splitBill') {
                            if (!splitBillMode) {
                              setSplitBillMode(billingSettings.splitBillDefaultMethod || 'equal');
                              const defaults = {};
                              for (let i = 0; i < splitBillGuests; i++) defaults[i] = defaultSplitMethod(billingSettings, posSettings);
                              setSplitBillPaymentMethods(defaults);
                            }
                            setActiveBillingPanel('splitBill');
                            setShowSplitBillPopup(true);
                            return;
                          }
                          if (isActive) {
                            setActiveBillingPanel(null);
                          } else {
                            setActiveBillingPanel(tool.id);
                          }
                        }}
                        style={{
                          flex: 1,
                          padding: '6px 4px',
                          borderRadius: '8px',
                          border: isActive ? `1.5px solid ${tool.color}` : hasValue ? `1.5px solid ${tool.color}66` : '1px solid #e5e7eb',
                          background: isActive ? `${tool.color}10` : hasValue ? `${tool.color}08` : 'white',
                          color: isActive || hasValue ? tool.color : '#9ca3af',
                          fontSize: '9px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '4px',
                          transition: 'all 0.2s'
                        }}
                      >
                        <ToolIcon size={10} />
                        {tool.label}
                        {hasValue && <FaCheckCircle size={8} />}
                      </button>
                    );
                  })}
                </div>

                {/* Billing panels wrapper — scrollable on mobile embed to keep action buttons visible */}
                <div style={isMobileEmbed && activeBillingPanel ? { maxHeight: '35vh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' } : {}}>

                {/* Cash Tendering Panel */}
                {activeBillingPanel === 'cash' && (
                  <div style={{
                    background: dm ? dm.greenBg : '#f0fdf4',
                    border: '1px solid #bbf7d0',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: dm ? dm.greenText : '#166534', marginBottom: '8px' }}>Cash Tendering</div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '8px' }}>
                      <input
                        type="number"
                        placeholder="Cash received"
                        value={cashReceived}
                        onChange={(e) => setCashReceived(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '8px 10px',
                          border: '1.5px solid #86efac',
                          borderRadius: '8px',
                          fontSize: '14px',
                          fontWeight: 700,
                          outline: 'none',
                          background: dm ? dm.white : 'white'
                        }}
                        autoFocus
                      />
                      <button
                        onClick={() => setCashReceived(String(Math.ceil(grandTotal)))}
                        style={{
                          padding: '8px 12px',
                          background: '#16a34a',
                          color: 'white',
                          border: 'none',
                          borderRadius: '8px',
                          fontSize: '10px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        Exact
                      </button>
                    </div>
                    {/* Denomination buttons */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '8px' }}>
                      {(billingSettings.denominations || [100, 200, 500, 1000, 2000]).map(d => (
                        <button
                          key={d}
                          onClick={() => setCashReceived(String(d))}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '6px',
                            border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db',
                            background: cashReceived === String(d) ? (dm ? dm.greenBg : '#dcfce7') : (dm ? dm.white : 'white'),
                            fontSize: '10px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            color: dm ? dm.text : '#374151'
                          }}
                        >
                          {formatCurrency(d)}
                        </button>
                      ))}
                    </div>
                    {/* Change */}
                    {parseFloat(cashReceived) > 0 && (
                      <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '8px 12px',
                        background: parseFloat(cashReceived) >= grandTotal ? (dm ? dm.greenBg : '#dcfce7') : (dm ? dm.redBg : '#fef2f2'),
                        borderRadius: '8px',
                        fontWeight: 700
                      }}>
                        <span style={{ fontSize: '12px', color: dm ? dm.text : '#374151' }}>
                          {parseFloat(cashReceived) >= grandTotal ? 'Return Change' : 'Insufficient'}
                        </span>
                        <span style={{
                          fontSize: '16px',
                          color: parseFloat(cashReceived) >= grandTotal ? '#16a34a' : '#dc2626'
                        }}>
                          {formatCurrency(Math.max(0, parseFloat(cashReceived) - grandTotal))}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Split Bill — compact launcher in the sidebar; the full editor lives in the
                    right-side drawer (setShowSplitBillPopup) to keep the narrow sidebar clean. */}
                {activeBillingPanel === 'splitBill' && (
                  <div style={{ background: dm ? dm.blueBg : '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '10px', padding: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#0369a1' }}>
                        Split Bill{splitBillMode ? ` — ${splitBillMode === 'by-item' ? 'By Item' : splitBillMode === 'by-amount' ? 'By Amount' : 'Equal'}` : ''}
                      </div>
                      <div style={{ fontSize: '10px', color: '#0284c7', marginTop: '2px' }}>Total {formatCurrency(grandTotal)} &middot; tap Open to edit</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                      <button onClick={() => setShowSplitBillPopup(true)}
                        style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', background: '#0ea5e9', color: '#fff', fontSize: '11px', fontWeight: 700, cursor: 'pointer' }}>
                        Open
                      </button>
                      {splitBillMode && (
                        <button onClick={() => {
                          setSplitBillMode(null); setSplitBillSplits([]); setSplitBillItemAssignments({});
                          setSplitBillAmounts({}); setSplitBillPaymentMethods({}); setSplitBillGuestNames({});
                          setSplitBillGuests(2); setActiveAssignGuest(0);
                        }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: '10px', fontWeight: 600 }}>
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Full inline split editor — superseded by the right-side drawer above. */}
                {false && activeBillingPanel === 'splitBill' && (
                  <div style={{
                    background: dm ? dm.blueBg : '#f0f9ff',
                    border: '1px solid #bae6fd',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#0369a1' }}>
                          Split Bill — Total: {formatCurrency(grandTotal)}
                        </div>
                        <button onClick={() => setShowSplitBillPopup(true)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0369a1', padding: '2px', lineHeight: 1 }}
                          title="Open in popup"
                        >
                          <FaExpand size={10} />
                        </button>
                      </div>
                      {splitBillMode && (
                        <button onClick={() => {
                          setSplitBillMode(null);
                          setSplitBillSplits([]);
                          setSplitBillItemAssignments({});
                          setSplitBillAmounts({});
                          setSplitBillPaymentMethods({});
                          setSplitBillGuestNames({});
                          setSplitBillGuests(2);
                          setActiveAssignGuest(0);
                        }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: '10px', fontWeight: 600 }}>
                          Clear
                        </button>
                      )}
                    </div>

                    {/* Method selector tabs */}
                    <div style={{ display: 'flex', gap: '4px', marginBottom: '10px' }}>
                      {[{ id: 'equal', label: 'Equal' }, { id: 'by-item', label: 'By Item' }, { id: 'by-amount', label: 'By Amount' }].map(m => (
                        <button key={m.id}
                          onClick={() => {
                            setSplitBillMode(m.id);
                            if (!splitBillPaymentMethods[0]) {
                              const defaults = {};
                              for (let i = 0; i < splitBillGuests; i++) defaults[i] = defaultSplitMethod(billingSettings, posSettings);
                              setSplitBillPaymentMethods(defaults);
                            }
                          }}
                          style={{
                            flex: 1, padding: '5px 6px', fontSize: '10px', fontWeight: 600, borderRadius: '6px',
                            cursor: 'pointer', border: 'none', transition: 'all 0.15s',
                            background: splitBillMode === m.id ? '#0ea5e9' : '#e0f2fe',
                            color: splitBillMode === m.id ? '#fff' : '#0369a1',
                          }}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {/* One-tap split by seat (seat-level ordering) */}
                    {distinctCartSeats.length >= 2 && (
                      <button onClick={applySplitBySeat}
                        style={{ width: '100%', marginBottom: '10px', padding: '8px', borderRadius: '8px', border: '1px solid #99f6e4', background: '#f0fdfa', color: '#0d9488', fontSize: '11px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                        <FaChair size={11} /> Split by Seat ({distinctCartSeats.length} seats)
                      </button>
                    )}

                    {/* Guest count stepper (for equal & by-amount) */}
                    {splitBillMode && splitBillMode !== 'by-item' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                        <span style={{ fontSize: '11px', fontWeight: 600, color: '#0369a1' }}>Guests:</span>
                        <button onClick={() => setSplitBillGuests(Math.max(2, splitBillGuests - 1))}
                          style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #bae6fd', background: '#e0f2fe', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700, color: '#0369a1' }}>
                          −
                        </button>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: '#0c4a6e', minWidth: '20px', textAlign: 'center' }}>{splitBillGuests}</span>
                        <button onClick={() => setSplitBillGuests(Math.min(billingSettings.splitBillMaxGuests || 10, splitBillGuests + 1))}
                          style={{ width: '26px', height: '26px', borderRadius: '6px', border: '1px solid #bae6fd', background: '#e0f2fe', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700, color: '#0369a1' }}>
                          +
                        </button>
                      </div>
                    )}

                    {/* EQUAL SPLIT */}
                    {splitBillMode === 'equal' && (() => {
                      const total = grandTotal ?? 0;
                      const perGuest = Math.floor((total / splitBillGuests) * 100) / 100;
                      const lastGuest = Math.round((total - perGuest * (splitBillGuests - 1)) * 100) / 100;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {Array.from({ length: splitBillGuests }).map((_, i) => {
                            const amt = i === splitBillGuests - 1 ? lastGuest : perGuest;
                            return (
                              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px', background: dm ? dm.white : 'white', borderRadius: '6px', border: '1px solid #e0f2fe' }}>
                                <input type="text" placeholder={`Guest ${i + 1}`}
                                  value={splitBillGuestNames[i] || ''}
                                  onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [i]: e.target.value }))}
                                  style={{ border: 'none', borderBottom: '1px dashed #bae6fd', background: 'transparent', fontSize: '11px', fontWeight: 600, color: '#0369a1', width: '80px', outline: 'none', padding: '2px 4px' }}
                                />
                                <span style={{ flex: 1, fontSize: '12px', fontWeight: 700, color: '#0c4a6e' }}>{formatCurrency(amt)}</span>
                                <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                                  onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                                  style={{ padding: '3px 6px', border: '1px solid #bae6fd', borderRadius: '5px', fontSize: '10px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}
                                >
                                  {(settlementMethodOptions(billingSettings, posSettings))
                                    .filter(m => m.enabled).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                                </select>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* BY ITEM SPLIT — Select guest, then tap items to assign */}
                    {splitBillMode === 'by-item' && (() => {
                      const maxGuests = billingSettings.splitBillMaxGuests || 10;
                      const guestCount = Math.max(2, ...Object.values(splitBillItemAssignments).map(g => g + 1), splitBillGuests);
                      const cartItems = cart || [];
                      const guestColors = ['#4f46e5', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#6366f1', '#f97316', '#14b8a6', '#e11d68', '#84cc16'];
                      const guestTotals = {};
                      cartItems.forEach((item, idx) => {
                        const g = splitBillItemAssignments[idx];
                        if (g !== undefined) {
                          guestTotals[g] = (guestTotals[g] || 0) + getItemUnitPrice(item) * lineQtyFactor(item);
                        }
                      });
                      // Show what each guest will actually pay (tax / charges / discount share included) —
                      // the same figure the guest's printed bill carries.
                      (calculateSplitBillData()?.splits || []).forEach(sp => { guestTotals[sp.guestIndex] = sp.totalAmount; });
                      const allAssigned = cartItems.length > 0 && cartItems.every((_, idx) => splitBillItemAssignments[idx] !== undefined);
                      const unassignedCount = cartItems.filter((_, idx) => splitBillItemAssignments[idx] === undefined).length;
                      const safeActive = Math.min(activeAssignGuest, guestCount - 1);
                      return (
                        <div>
                          {/* Guest selector — tap to select active guest */}
                          <div style={{ display: 'flex', gap: '4px', marginBottom: '8px', flexWrap: 'wrap' }}>
                            {Array.from({ length: guestCount }).map((_, i) => {
                              const isActive = safeActive === i;
                              const gc = guestColors[i % guestColors.length];
                              return (
                                <button key={i}
                                  onClick={() => setActiveAssignGuest(i)}
                                  style={{
                                    padding: '4px 8px', borderRadius: '12px', fontSize: '9px', fontWeight: 700,
                                    background: isActive ? gc : `${gc}15`,
                                    color: isActive ? '#fff' : gc,
                                    border: `2px solid ${isActive ? gc : `${gc}40`}`,
                                    cursor: 'pointer', transition: 'all 0.15s',
                                    transform: isActive ? 'scale(1.05)' : 'scale(1)',
                                  }}>
                                  {splitBillGuestNames[i]?.trim() || `G${i + 1}`}: {formatCurrency(guestTotals[i] || 0)}
                                </button>
                              );
                            })}
                            {guestCount < maxGuests && (
                              <button onClick={() => {
                                const newIdx = guestCount;
                                setSplitBillGuests(newIdx + 1);
                                setActiveAssignGuest(newIdx);
                              }}
                                style={{ padding: '4px 8px', borderRadius: '12px', fontSize: '9px', fontWeight: 600, background: dm ? dm.card : '#f1f5f9', color: '#64748b', border: '1px dashed #cbd5e1', cursor: 'pointer' }}>
                                + Guest
                              </button>
                            )}
                          </div>
                          {/* Active guest name input */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', padding: '4px 8px', background: `${guestColors[safeActive % guestColors.length]}10`, borderRadius: '6px', border: `1px solid ${guestColors[safeActive % guestColors.length]}30` }}>
                            <div style={{ width: '18px', height: '18px', borderRadius: '9px', background: guestColors[safeActive % guestColors.length], display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '8px', fontWeight: 700, color: '#fff' }}>
                              G{safeActive + 1}
                            </div>
                            <input type="text" placeholder={`Guest ${safeActive + 1} name`}
                              value={splitBillGuestNames[safeActive] || ''}
                              onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [safeActive]: e.target.value }))}
                              style={{ flex: 1, border: 'none', background: 'transparent', fontSize: '11px', fontWeight: 600, color: dm ? dm.text : '#374151', outline: 'none', padding: '2px 4px' }}
                            />
                            <span style={{ fontSize: '10px', color: dm ? dm.textSec : '#6b7280' }}>Tap items below to assign</span>
                          </div>
                          {/* Item list — tap to assign to active guest */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '200px', overflowY: 'auto' }}>
                            {cartItems.map((item, idx) => {
                              const assignedGuest = splitBillItemAssignments[idx];
                              const isAssigned = assignedGuest !== undefined;
                              const gColor = isAssigned ? guestColors[assignedGuest % guestColors.length] : '#94a3b8';
                              return (
                                <div key={idx}
                                  onClick={() => {
                                    setSplitBillItemAssignments(prev => ({ ...prev, [idx]: safeActive }));
                                  }}
                                  style={{
                                    display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 8px', background: dm ? dm.white : 'white',
                                    borderRadius: '6px', borderLeft: `3px solid ${gColor}`, border: `1px solid ${gColor}30`,
                                    borderLeftWidth: '3px', cursor: 'pointer', transition: 'all 0.15s',
                                    opacity: isAssigned ? 1 : 0.75,
                                  }}>
                                  <div style={{
                                    width: '20px', height: '20px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    fontSize: '9px', fontWeight: 700, color: 'white', background: gColor, flexShrink: 0,
                                  }}>
                                    {isAssigned ? `G${assignedGuest + 1}` : '?'}
                                  </div>
                                  <span style={{ flex: 1, fontSize: '11px', fontWeight: 500, color: dm ? dm.text : '#374151', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {item.name} {item.quantity > 1 ? `x${item.quantity}` : ''}
                                  </span>
                                  <span style={{ fontSize: '11px', fontWeight: 600, color: '#0c4a6e', flexShrink: 0 }}>
                                    {formatCurrency(getItemUnitPrice(item) * lineQtyFactor(item))}
                                  </span>
                                  {isAssigned && (
                                    <button onClick={(e) => {
                                      e.stopPropagation();
                                      setSplitBillItemAssignments(prev => { const n = { ...prev }; delete n[idx]; return n; });
                                    }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: '10px', padding: '2px', lineHeight: 1 }}>
                                      x
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          {/* Assign all remaining shortcut */}
                          {unassignedCount > 0 && (
                            <button onClick={() => {
                              const updates = {};
                              cartItems.forEach((_, idx) => { if (splitBillItemAssignments[idx] === undefined) updates[idx] = safeActive; });
                              setSplitBillItemAssignments(prev => ({ ...prev, ...updates }));
                            }}
                              style={{ marginTop: '6px', width: '100%', padding: '5px', borderRadius: '6px', border: '1px dashed #0ea5e9', background: dm ? dm.blueBg : '#f0f9ff', color: '#0369a1', fontSize: '10px', fontWeight: 600, cursor: 'pointer' }}>
                              Assign all {unassignedCount} remaining to {splitBillGuestNames[safeActive]?.trim() || `Guest ${safeActive + 1}`}
                            </button>
                          )}
                          {/* Payment methods per guest */}
                          {allAssigned && (
                            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              {Array.from({ length: guestCount }).map((_, i) => (
                                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ fontSize: '10px', fontWeight: 600, color: guestColors[i % guestColors.length], minWidth: '50px' }}>
                                    {splitBillGuestNames[i]?.trim() || `Guest ${i + 1}`}
                                  </span>
                                  <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                                    onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                                    style={{ flex: 1, padding: '3px 6px', border: '1px solid #bae6fd', borderRadius: '5px', fontSize: '10px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}
                                  >
                                    {(settlementMethodOptions(billingSettings, posSettings))
                                      .filter(m => m.enabled).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                                  </select>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* BY AMOUNT SPLIT */}
                    {splitBillMode === 'by-amount' && (() => {
                      const total = grandTotal ?? 0;
                      const amountSum = Object.values(splitBillAmounts).reduce((s, v) => s + (parseFloat(v) || 0), 0);
                      const remaining = Math.round((total - amountSum) * 100) / 100;
                      const isBalanced = Math.abs(remaining) < 0.01;
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {Array.from({ length: splitBillGuests }).map((_, i) => (
                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px', background: dm ? dm.white : 'white', borderRadius: '6px', border: '1px solid #e0f2fe' }}>
                              <input type="text" placeholder={`Guest ${i + 1}`}
                                value={splitBillGuestNames[i] || ''}
                                onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [i]: e.target.value }))}
                                style={{ border: 'none', borderBottom: '1px dashed #bae6fd', background: 'transparent', fontSize: '11px', fontWeight: 600, color: '#0369a1', width: '80px', outline: 'none', padding: '2px 4px' }}
                              />
                              <input type="number" placeholder="Amount" min="0.01" step="0.01"
                                value={splitBillAmounts[i] || ''}
                                onChange={(e) => setSplitBillAmounts(prev => ({ ...prev, [i]: e.target.value }))}
                                style={{ flex: 1, padding: '5px 8px', border: '1px solid #bae6fd', borderRadius: '6px', fontSize: '12px', fontWeight: 600, outline: 'none', background: dm ? dm.white : 'white' }}
                              />
                              <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                                onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                                style={{ padding: '3px 6px', border: '1px solid #bae6fd', borderRadius: '5px', fontSize: '10px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}
                              >
                                {(settlementMethodOptions(billingSettings, posSettings))
                                  .filter(m => m.enabled).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                              </select>
                            </div>
                          ))}
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                            <button onClick={() => {
                              // Auto-fill last guest with remaining
                              const lastIdx = splitBillGuests - 1;
                              const othersSum = Object.entries(splitBillAmounts).filter(([k]) => Number(k) !== lastIdx).reduce((s, [, v]) => s + (parseFloat(v) || 0), 0);
                              const lastAmt = Math.max(0, Math.round((total - othersSum) * 100) / 100);
                              setSplitBillAmounts(prev => ({ ...prev, [lastIdx]: String(lastAmt) }));
                            }}
                              style={{ fontSize: '10px', color: '#0369a1', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>
                              Auto-fill last guest
                            </button>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: isBalanced ? '#16a34a' : '#dc2626' }}>
                              {isBalanced ? 'Balanced' : remaining > 0 ? `Remaining: ${formatCurrency(remaining)}` : `Exceeded: ${formatCurrency(Math.abs(remaining))}`}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Settlement Options Panel */}
                {activeBillingPanel === 'split' && (
                  <div style={{
                    background: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#1e40af', marginBottom: '8px' }}>
                      Settlement Options — Total: {formatCurrency(grandTotal)}
                    </div>
                    {splitPayments.map((sp, idx) => {
                      const usedMethods = splitPayments.filter((_, i) => i !== idx).map(s => s.method);
                      const otherTotal = splitPayments.filter((_, i) => i !== idx).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
                      const maxForThis = Math.max(0, Math.round((grandTotal - otherTotal) * 100) / 100);
                      const currentAmt = parseFloat(sp.amount) || 0;
                      const isOverMax = currentAmt > maxForThis + 0.01;
                      return (
                      <div key={idx} style={{ marginBottom: '6px' }}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <select
                          value={sp.method}
                          onChange={(e) => {
                            const updated = [...splitPayments];
                            updated[idx].method = e.target.value;
                            setSplitPayments(updated);
                          }}
                          style={{
                            padding: '6px 8px',
                            border: '1px solid #93c5fd',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: 600,
                            outline: 'none',
                            background: dm ? dm.white : 'white',
                            width: '80px'
                          }}
                        >
                          {(settlementMethodOptions(billingSettings, posSettings)).filter(m => m.enabled).map(m => (
                            <option key={m.id} value={m.id} disabled={usedMethods.includes(m.id)}>{m.label}{usedMethods.includes(m.id) ? ' (used)' : ''}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          placeholder="Amount"
                          value={sp.amount}
                          max={maxForThis}
                          onChange={(e) => {
                            const updated = [...splitPayments];
                            const val = e.target.value;
                            updated[idx].amount = val;
                            setSplitPayments(updated);
                          }}
                          style={{
                            flex: 1,
                            padding: '6px 10px',
                            border: isOverMax ? '1.5px solid #dc2626' : '1px solid #93c5fd',
                            borderRadius: '6px',
                            fontSize: '12px',
                            fontWeight: 600,
                            outline: 'none',
                            background: isOverMax ? '#fef2f2' : 'white'
                          }}
                        />
                        {splitPayments.length > 2 && (
                          <button
                            onClick={() => setSplitPayments(splitPayments.filter((_, i) => i !== idx))}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: '4px' }}
                          >
                            <FaTimes size={10} />
                          </button>
                        )}
                        </div>
                        {isOverMax && (
                          <div style={{ fontSize: '9px', color: '#dc2626', fontWeight: 600, marginTop: '2px', paddingLeft: '86px' }}>
                            Amount exceeded (max {formatCurrency(maxForThis)})
                          </div>
                        )}
                      </div>
                    );})}
                    {(() => {
                      const enabledMethods = (settlementMethodOptions(billingSettings, posSettings)).filter(m => m.enabled);
                      const allMethodsUsed = splitPayments.length >= enabledMethods.length;
                      return (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                      <button
                        disabled={allMethodsUsed}
                        onClick={() => {
                          const usedIds = splitPayments.map(sp => sp.method);
                          const firstUnused = enabledMethods.find(m => !usedIds.includes(m.id));
                          const defaultMethod = firstUnused ? firstUnused.id : enabledMethods[0]?.id || 'cash';
                          setSplitPayments([...splitPayments, { method: defaultMethod, amount: '' }]);
                        }}
                        style={{
                          fontSize: '10px',
                          color: allMethodsUsed ? '#9ca3af' : '#2563eb',
                          background: 'none',
                          border: 'none',
                          cursor: allMethodsUsed ? 'not-allowed' : 'pointer',
                          fontWeight: 600
                        }}
                      >
                        + Add Method
                      </button>
                      {(() => {
                        const splitTotal = splitPayments.reduce((sum, sp) => sum + (parseFloat(sp.amount) || 0), 0);
                        const remaining = Math.round((grandTotal - splitTotal) * 100) / 100;
                        const isBalanced = Math.abs(remaining) < 0.01;
                        const isExceeded = remaining < -0.01;
                        return (
                          <span style={{
                            fontSize: '11px',
                            fontWeight: 700,
                            color: isBalanced ? '#16a34a' : '#dc2626'
                          }}>
                            {isBalanced ? 'Balanced' : isExceeded ? `Exceeded: ${formatCurrency(Math.abs(remaining))}` : `Remaining: ${formatCurrency(remaining)}`}
                          </span>
                        );
                      })()}
                    </div>
                      );
                    })()}
                  </div>
                )}

                {/* Tip Panel */}
                {activeBillingPanel === 'tip' && (
                  <div style={{
                    background: dm ? dm.orangeBg : '#fffbeb',
                    border: '1px solid #fde68a',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#92400e', marginBottom: '8px' }}>Add Tip</div>
                    <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
                      {(billingSettings.tipPresets || [5, 10, 15, 20]).map(pct => {
                        const isSelected = tipPercentage === pct;
                        const afterTaxBeforeTip = grandTotal - tipAmount - roundOffAmount;
                        const tipVal = Math.round(afterTaxBeforeTip * pct / 100 * 100) / 100;
                        return (
                          <button
                            key={pct}
                            onClick={() => {
                              if (isSelected) {
                                setTipAmount(0);
                                setTipPercentage(null);
                              } else {
                                setTipAmount(tipVal);
                                setTipPercentage(pct);
                              }
                            }}
                            style={{
                              padding: '6px 14px',
                              borderRadius: '8px',
                              border: isSelected ? '2px solid #f59e0b' : '1px solid #fcd34d',
                              background: isSelected ? '#fef3c7' : 'white',
                              fontWeight: isSelected ? 700 : 500,
                              fontSize: '12px',
                              cursor: 'pointer',
                              color: '#92400e'
                            }}
                          >
                            {pct}%
                            <div style={{ fontSize: '9px', color: '#b45309' }}>{formatCurrency(tipVal)}</div>
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <span style={{ fontSize: '11px', color: '#92400e', fontWeight: 600 }}>Custom:</span>
                      <input
                        type="number"
                        placeholder="0"
                        value={tipAmount > 0 && !tipPercentage ? tipAmount : ''}
                        onChange={(e) => {
                          setTipAmount(parseFloat(e.target.value) || 0);
                          setTipPercentage(null);
                        }}
                        style={{
                          width: '100px',
                          padding: '6px 10px',
                          border: '1px solid #fcd34d',
                          borderRadius: '6px',
                          fontSize: '12px',
                          fontWeight: 600,
                          outline: 'none',
                          background: dm ? dm.white : 'white'
                        }}
                      />
                      {tipAmount > 0 && (
                        <button
                          onClick={() => { setTipAmount(0); setTipPercentage(null); }}
                          style={{
                            padding: '4px 10px',
                            background: dm ? dm.redBg : '#fef2f2',
                            border: '1px solid #fecaca',
                            borderRadius: '6px',
                            fontSize: '10px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            color: '#dc2626'
                          }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Credit / Due Payment Panel */}
                {activeBillingPanel === 'partial' && (
                  <div style={{
                    background: fullDueMode ? '#fef2f2' : '#f5f3ff',
                    border: `1px solid ${fullDueMode ? '#fecaca' : '#ddd6fe'}`,
                    borderRadius: '10px',
                    padding: '12px',
                    transition: 'all 0.2s',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: fullDueMode ? '#991b1b' : '#5b21b6', marginBottom: '8px' }}>
                      Credit / Udhar — Total: {formatCurrency(grandTotal)}
                    </div>
                    {/* Mode Toggle: Partial vs Full Due */}
                    <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
                      <button
                        onClick={() => { setFullDueMode(false); }}
                        style={{
                          flex: 1, padding: '6px 0', borderRadius: '8px', fontSize: '11px', fontWeight: 700,
                          cursor: 'pointer', border: 'none', transition: 'all 0.2s',
                          background: !fullDueMode ? '#ede9fe' : '#f3f4f6',
                          color: !fullDueMode ? '#7c3aed' : '#6b7280',
                          outline: !fullDueMode ? '2px solid #8b5cf6' : 'none',
                        }}
                      >
                        Partial Pay
                      </button>
                      <button
                        onClick={() => { setFullDueMode(true); setPartialPayAmount(''); }}
                        style={{
                          flex: 1, padding: '6px 0', borderRadius: '8px', fontSize: '11px', fontWeight: 700,
                          cursor: 'pointer', border: 'none', transition: 'all 0.2s',
                          background: fullDueMode ? '#fee2e2' : '#f3f4f6',
                          color: fullDueMode ? '#dc2626' : '#6b7280',
                          outline: fullDueMode ? '2px solid #dc2626' : 'none',
                        }}
                      >
                        Full Due (Udhar)
                      </button>
                    </div>
                    {/* Partial mode: amount input */}
                    {!fullDueMode && (
                      <>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '8px' }}>
                          <input
                            type="number"
                            placeholder="Amount to pay now"
                            value={partialPayAmount}
                            onChange={(e) => setPartialPayAmount(e.target.value)}
                            style={{
                              flex: 1, padding: '8px 10px', border: '1.5px solid #c4b5fd', borderRadius: '8px',
                              fontSize: '14px', fontWeight: 700, outline: 'none', background: dm ? dm.white : 'white'
                            }}
                            autoFocus
                          />
                        </div>
                        {parseFloat(partialPayAmount) > 0 && (
                          <div style={{
                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                            padding: '8px 12px', background: '#ede9fe', borderRadius: '8px', fontWeight: 700
                          }}>
                            <span style={{ fontSize: '12px', color: dm ? dm.text : '#374151' }}>Outstanding (Khata)</span>
                            <span style={{ fontSize: '16px', color: '#7c3aed' }}>
                              {formatCurrency(Math.max(0, grandTotal - parseFloat(partialPayAmount) - (useWallet ? (parseFloat(walletRedeemAmount) || 0) : 0)))}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                    {/* Full Due mode: show outstanding = total */}
                    {fullDueMode && (
                      <div style={{
                        padding: '10px 12px', background: dm ? dm.redBg : '#fee2e2', borderRadius: '8px',
                      }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700 }}>
                          <span style={{ fontSize: '12px', color: dm ? dm.text : '#374151' }}>Outstanding (Udhar)</span>
                          <span style={{ fontSize: '18px', color: '#dc2626' }}>
                            {/* advance used on this bill is paid — only the rest goes on udhaar */}
                            {formatCurrency(Math.max(0, grandTotal - (useWallet ? (parseFloat(walletRedeemAmount) || 0) : 0)))}
                          </span>
                        </div>
                        {!dueCustomerReady && (
                          <div style={{ marginTop: '6px', fontSize: '10px', color: '#dc2626', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <FaExclamationTriangle size={9} /> Customer phone required for due orders
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Comp Panel */}
                {activeBillingPanel === 'comp' && (
                  <div style={{
                    background: dm ? dm.redBg : '#fdf2f8',
                    border: '1px solid #fbcfe8',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#9d174d', marginBottom: '8px' }}>Comp Items (Free)</div>
                    <div style={{ maxHeight: '120px', overflowY: 'auto', marginBottom: '8px' }}>
                      {cart.map((item, idx) => {
                        const isSelected = compVoidItems.some(cv => cv.index === idx && cv.type === 'comp');
                        return (
                          <label key={idx} style={{
                            display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0',
                            fontSize: '12px', cursor: 'pointer', color: dm ? dm.text : '#374151'
                          }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {
                                if (isSelected) {
                                  setCompVoidItems(compVoidItems.filter(cv => !(cv.index === idx && cv.type === 'comp')));
                                } else {
                                  setCompVoidItems([...compVoidItems, { index: idx, type: 'comp', name: item.name, quantity: item.quantity, amount: (item.price || 0) * (item.quantity || 1) }]);
                                }
                              }}
                              style={{ accentColor: '#ec4899' }}
                            />
                            <span style={{ flex: 1, fontWeight: isSelected ? 700 : 400 }}>{item.name} x{item.quantity}</span>
                            <span style={{ fontWeight: 600 }}>{formatCurrency((item.price || 0) * (item.quantity || 1))}</span>
                          </label>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      placeholder="Reason for comp"
                      value={compVoidReason}
                      onChange={(e) => setCompVoidReason(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        border: '1px solid #f9a8d4',
                        borderRadius: '6px',
                        fontSize: '11px',
                        outline: 'none',
                        background: dm ? dm.white : 'white',
                        marginBottom: billingSettings.compVoidRequiresPin ? '6px' : 0,
                        boxSizing: 'border-box'
                      }}
                    />
                    {billingSettings.compVoidRequiresPin && (
                      <input
                        type="password"
                        placeholder="Manager PIN"
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          border: '1px solid #f9a8d4',
                          borderRadius: '6px',
                          fontSize: '11px',
                          outline: 'none',
                          background: dm ? dm.white : 'white',
                          boxSizing: 'border-box'
                        }}
                      />
                    )}
                  </div>
                )}

                {/* Void Panel */}
                {activeBillingPanel === 'void' && (
                  <div style={{
                    background: dm ? dm.inputBg : '#f9fafb',
                    border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
                    borderRadius: '10px',
                    padding: '12px',
                  }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: dm ? dm.text : '#374151', marginBottom: '8px' }}>Void Items (Remove)</div>
                    <div style={{ maxHeight: '120px', overflowY: 'auto', marginBottom: '8px' }}>
                      {cart.map((item, idx) => {
                        const isSelected = compVoidItems.some(cv => cv.index === idx && cv.type === 'void');
                        return (
                          <label key={idx} style={{
                            display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0',
                            fontSize: '12px', cursor: 'pointer', color: dm ? dm.text : '#374151'
                          }}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => {
                                if (isSelected) {
                                  setCompVoidItems(compVoidItems.filter(cv => !(cv.index === idx && cv.type === 'void')));
                                } else {
                                  setCompVoidItems([...compVoidItems, { index: idx, type: 'void', name: item.name, quantity: item.quantity, amount: (item.price || 0) * (item.quantity || 1) }]);
                                }
                              }}
                              style={{ accentColor: '#6b7280' }}
                            />
                            <span style={{ flex: 1, fontWeight: isSelected ? 700 : 400, textDecoration: isSelected ? 'line-through' : 'none' }}>{item.name} x{item.quantity}</span>
                            <span style={{ fontWeight: 600 }}>{formatCurrency((item.price || 0) * (item.quantity || 1))}</span>
                          </label>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      placeholder="Reason for void"
                      value={compVoidReason}
                      onChange={(e) => setCompVoidReason(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db',
                        borderRadius: '6px',
                        fontSize: '11px',
                        outline: 'none',
                        background: dm ? dm.white : 'white',
                        marginBottom: billingSettings.compVoidRequiresPin ? '6px' : 0,
                        boxSizing: 'border-box'
                      }}
                    />
                    {billingSettings.compVoidRequiresPin && (
                      <input
                        type="password"
                        placeholder="Manager PIN"
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '6px 10px',
                          border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db',
                          borderRadius: '6px',
                          fontSize: '11px',
                          outline: 'none',
                          background: dm ? dm.white : 'white',
                          boxSizing: 'border-box'
                        }}
                      />
                    )}
                  </div>
                )}
                </div>{/* end billing panels scrollable wrapper */}
              </div>
            );
          })()}



          {/* Action Buttons — sits at bottom of scroll in billing mode */}
          <div style={{
            padding: billingMode
              ? (isMobile ? (isMobileEmbed ? '6px 10px 66px 10px' : '12px 16px 16px 16px') : '12px 16px 16px 16px')
              : (isMobile ? `4px 8px ${isMobileEmbed ? '66px' : 'env(safe-area-inset-bottom, 0px)'} 8px` : '6px 12px 12px 12px'),
            ...(isMobile ? {
              position: 'sticky',
              bottom: 0,
              backgroundColor: '#ffffff',
              borderTop: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb',
              boxShadow: '0 -4px 12px rgba(0,0,0,0.08)',
              zIndex: 10,
              ...(isMobileEmbed ? { marginTop: 'auto' } : {}),
            } : {}),
            ...(billingMode ? {
              backgroundColor: '#f8fafc',
              borderTop: '2px solid #e2e8f0',
              marginTop: billingMode && isMobileEmbed ? 'auto' : '4px',
            } : {})
          }}>
          {/* Error Message */}
          {error && (
            <div style={{
              backgroundColor: dm ? dm.redBg : '#fee2e2',
              border: '1px solid #fecaca',
              borderRadius: '8px',
              padding: '10px',
              fontSize: '11px',
              color: '#dc2626',
              fontWeight: '600',
              marginBottom: '10px',
              textAlign: 'center'
            }}>
              {error}
            </div>
          )}

          {/* Schedule for Later — collapsible date/time row */}
          {!billingMode && posSettings.enableScheduleOrder && setIsScheduledOrder && isScheduledOrder && (
            <div style={{
              display: 'flex', gap: '6px', marginBottom: '6px',
              padding: '8px 10px', borderRadius: '8px',
              background: '#eff6ff', border: '1px solid #bfdbfe',
              alignItems: 'center',
            }}>
              <FaCalendarAlt size={11} style={{ color: '#3b82f6', flexShrink: 0 }} />
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} min={new Date().toISOString().split('T')[0]} style={{ flex: 1, padding: '5px 8px', borderRadius: '6px', border: '1px solid #93c5fd', fontSize: '11px', outline: 'none', background: dm ? dm.white : '#fff', minWidth: 0 }} />
              <input type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} style={{ flex: 1, padding: '5px 8px', borderRadius: '6px', border: '1px solid #93c5fd', fontSize: '11px', outline: 'none', background: dm ? dm.white : '#fff', minWidth: 0 }} />
              <button onClick={() => { setIsScheduledOrder(false); setScheduledDate(''); setScheduledTime(''); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: '13px', fontWeight: 700, padding: '2px 4px', lineHeight: 1 }}>&times;</button>
            </div>
          )}

          {/* First Row - Save and Place Order (hidden in billing mode) */}
          {!billingMode && (
            <div style={{ display: 'flex', gap: isMobile ? '4px' : '8px', marginBottom: isMobile ? '4px' : '8px', flexWrap: 'wrap' }}>
              {/* Schedule toggle button — hidden unless enabled in POS settings */}
              {posSettings.enableScheduleOrder && setIsScheduledOrder && cart.length > 0 && (
                <button
                  onClick={() => {
                    const next = !isScheduledOrder;
                    setIsScheduledOrder(next);
                    if (!next) { setScheduledDate(''); setScheduledTime(''); }
                  }}
                  style={{
                    width: '40px', flexShrink: 0,
                    background: isScheduledOrder ? 'linear-gradient(135deg, #3b82f6, #2563eb)' : '#f1f5f9',
                    color: isScheduledOrder ? 'white' : '#64748b',
                    padding: '8px 0',
                    borderRadius: '8px',
                    fontWeight: '600',
                    border: isScheduledOrder ? 'none' : '1px solid #e2e8f0',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.2s',
                    boxShadow: isScheduledOrder ? '0 2px 8px rgba(59,130,246,0.3)' : 'none',
                  }}
                  title={isScheduledOrder ? 'Cancel scheduling' : 'Schedule for later'}
                >
                  <FaCalendarAlt size={13} />
                </button>
              )}

              {/* Update Order (No KOT) - shown when editing existing running order */}
              {currentOrder && currentOrder.status !== 'saved' && printSettings?.enableUpdateWithoutKOT && (
                <button
                  onClick={() => {
                    if (typeof onUpdateWithoutKOT === 'function' && !orderBusy) {
                      onUpdateWithoutKOT(buildTaxData());
                      armLockAfterAction();
                    }
                    if (isMobile && onClose && !orderBusy) {
                      setTimeout(() => onClose(), 500);
                    }
                  }}
                  disabled={orderBusy || cart.length === 0}
                  style={{
                    flex: 1,
                    background: orderBusy || cart.length === 0
                      ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                      : 'linear-gradient(135deg, #3b82f6, #2563eb)',
                    color: 'white',
                    padding: isMobile ? '8px 6px' : '10px 8px',
                    borderRadius: '8px',
                    fontWeight: '600',
                    border: 'none',
                    cursor: orderBusy || cart.length === 0 ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    fontSize: '11px',
                    transition: 'all 0.2s',
                    boxShadow: orderBusy || cart.length === 0 ? 'none' : '0 2px 8px rgba(59,130,246,0.3)',
                    minWidth: 0,
                  }}
                >
                  {placingOrder ? (
                    <><FaSpinner size={11} style={{ animation: 'spin 1s linear infinite' }} /> Updating...</>
                  ) : (
                    <><FaEdit size={11} /> Update Order</>
                  )}
                </button>
              )}

              {/* Save Order (Hold) - shown for new orders only (not editing existing) */}
              {!currentOrder && !posSettings.hideSaveOrder && <button
                onClick={() => {
                  if (typeof onSaveOrder === 'function' && !orderBusy) {
                    const saveOfferIds = offerSettings?.allowMultipleOffers && selectedOfferIds.length > 0
                      ? selectedOfferIds : (selectedOfferId ? [selectedOfferId] : []);
                    const taxData = {
                      taxBreakdown, totalTax, finalAmount: settleFinalAmount(),
                      subtotal: Math.round((getTotalAmount() + areaCharge) * 100) / 100, itemsSubtotal: getTotalAmount(), // items + area charge (server meaning)
                      specialInstructions: specialInstructions.trim() || null,
                      offerIds: saveOfferIds,
                      manualDiscount: getManualDiscountAmount(),
                      discountReason: discountReason.trim() || null,
                      offerDiscount: effectiveOfferDiscount,
                      selectedOfferName: selectedOfferName || currentOrder?.selectedOfferName || null,
                      totalDiscountAmount: effectiveOfferDiscount + getManualDiscountAmount() + getLoyaltyDiscountAmount(),
                      redeemLoyaltyPoints: redeemLoyaltyPoints > 0 ? redeemLoyaltyPoints : 0,
                      loyaltyDiscount: getLoyaltyDiscountAmount(),
                      serviceChargeRate: serviceChargeAmount > 0 ? (serviceChargeRateOverride !== null ? serviceChargeRateOverride : billingSettings.serviceChargeRate) : null,
                      serviceChargeAmount: serviceChargeAmount > 0 ? serviceChargeAmount : null,
                      tipAmount: tipAmount > 0 ? tipAmount : null,
                      tipPercentage: tipPercentage || null,
                      roundOffAmount: roundOffAmount !== 0 ? roundOffAmount : null,
                      compItems: compVoidItems.filter(cv => cv.type === 'comp').length > 0 ? compVoidItems.filter(cv => cv.type === 'comp') : null,
                      voidItems: buildVoidItemsPayload(),
                      partialPayAmount: fullDueMode ? 0 : (parseFloat(partialPayAmount) > 0 ? parseFloat(partialPayAmount) : null),
      fullDue: fullDueMode || undefined,
                      managerPin: managerPin || null,
                    };
                    onSaveOrder(taxData);
                    armLockAfterAction();
                  }
                  if (isMobile && onClose && !orderBusy) {
                    setTimeout(() => onClose(), 500);
                  }
                }}
                disabled={orderBusy || cart.length === 0 || isEditingSavedOrder}
                style={{
                  flex: 1,
                  background: orderBusy || cart.length === 0 || isEditingSavedOrder
                    ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                    : 'linear-gradient(135deg, #f97316, #ea580c)',
                  color: 'white',
                  padding: isMobile ? '8px 6px' : '10px 8px',
                  borderRadius: '8px',
                  fontWeight: '600',
                  border: 'none',
                  cursor: orderBusy || cart.length === 0 || isEditingSavedOrder ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  transition: 'all 0.2s',
                  boxShadow: orderBusy || cart.length === 0 || isEditingSavedOrder ? 'none' : '0 2px 8px rgba(249, 115, 22, 0.3)',
                  minWidth: 0,
                }}
              >
                {savingOrder ? (
                  <><FaSpinner size={11} style={{ animation: 'spin 1s linear infinite' }} /> Saving...</>
                ) : (
                  <><FaSave size={11} /> {posSettings.saveOrderLabel || t('dashboard.saveOrder')}</>
                )}
              </button>}

              {/* Place Order (KOT) / Update & KOT */}
              <button
                onClick={() => {
                  if (orderBusy) return;
                  if (needsDiscountApproval()) {
                    setPendingDiscountAction('place');
                    setShowDiscountApproval(true);
                    return;
                  }
                  if (paymentMethod === 'upi' && upiConfigured) {
                    setPendingUpiAction('place');
                    setShowUpiQr(true);
                    return;
                  }
                  if (typeof onPlaceOrder === 'function') {
                    onPlaceOrder(buildTaxData());
                    armLockAfterAction();
                  }
                  // Close cart modal on mobile — but NOT in WebView (dine-app) so KOT summary stays visible
                  if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) {
                    setTimeout(() => onClose(), 500);
                  }
                }}
                disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
                style={{
                  flex: 1,
                  background: orderBusy || cart.length === 0 || completedBillingBlocked
                    ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                    : 'linear-gradient(135deg, #ef4444, #dc2626)',
                  color: 'white',
                  padding: isMobile ? '8px 6px' : '10px 8px',
                  borderRadius: '8px',
                  fontWeight: '600',
                  border: 'none',
                  cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                  // #14 — hide the "Save KOT / Place Order" button for roles not in
                  // billingSettings.saveKotRoles (empty array = everyone, so default is unchanged).
                  display: isRoleAllowed(billingSettings?.saveKotRoles) ? 'flex' : 'none',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  transition: 'all 0.2s',
                  boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 2px 8px rgba(239, 68, 68, 0.3)',
                  minWidth: 0,
                }}
              >
                {placingOrder ? (
                  <><FaSpinner size={11} style={{ animation: 'spin 1s linear infinite' }} /> {t('dashboard.orderProcessing')}</>
                ) : (
                  <><FaUtensils size={11} /> {currentOrder && currentOrder.status !== 'saved' ? `Update & KOT${newKotCount > 0 ? ` (${newKotCount} new)` : ''}` : (posSettings.placeOrderLabel || 'Place Order (KOT)')}</>
                )}
              </button>

              {/* Charge to Room (postpaid) — only for hotels (inRoomDiningEnabled) when the order is
                  addressed to a room that has an ACTIVE check-in. Fires the KOT but defers payment
                  to the room folio; the food is billed on the combined bill at hotel checkout.
                  Non-hotel restaurants (or rooms with no check-in) never see this button. */}
              {(() => {
                if (!inRoomDiningEnabled || locationType !== 'room') return null;
                const rn = String(manualRoomNumber || '').trim();
                if (!rn) return null;
                const match = (occupiedRooms || []).find((r) => String(r.roomNumber) === rn);
                if (!match) return null;
                return (
                  <button
                    onClick={() => {
                      if (orderBusy || cart.length === 0) return;
                      if (typeof onPlaceOrder === 'function') {
                        onPlaceOrder({ ...buildTaxData(), chargeToRoom: true });
                        armLockAfterAction();
                      }
                      if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) {
                        setTimeout(() => onClose(), 500);
                      }
                    }}
                    disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
                    title={`Charge to Room ${rn}${match.guestName ? ' — ' + match.guestName : ''}. Billed at checkout.`}
                    style={{
                      flex: 1,
                      background: orderBusy || cart.length === 0 || completedBillingBlocked
                        ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                        : 'linear-gradient(135deg, #7c3aed, #6d28d9)',
                      color: 'white',
                      padding: isMobile ? '8px 6px' : '10px 8px',
                      borderRadius: '8px',
                      fontWeight: '600',
                      border: 'none',
                      cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      fontSize: '11px',
                      transition: 'all 0.2s',
                      boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 2px 8px rgba(124,58,237,0.3)',
                      minWidth: 0,
                    }}
                  >
                    🏨 Charge to Room {rn}
                  </button>
                );
              })()}

              {/* KOT & Print - combined button */}
              {printSettings?.enableKOTAndPrint && (
                <button
                  onClick={() => {
                    window.__autoPrintKOT = true;
                    if (typeof onPlaceOrderAndPrint === 'function' && !orderBusy) {
                      onPlaceOrderAndPrint(buildTaxData());
                      armLockAfterAction();
                    } else if (typeof onPlaceOrder === 'function' && !orderBusy) {
                      // Fallback: use regular place order if onPlaceOrderAndPrint not provided
                      onPlaceOrder(buildTaxData());
                      armLockAfterAction();
                    }
                    // Close cart modal on mobile — but NOT in WebView (dine-app) so KOT summary stays visible
                    if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) {
                      setTimeout(() => onClose(), 500);
                    }
                  }}
                  disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
                  style={{
                    flex: 1,
                    background: orderBusy || cart.length === 0 || completedBillingBlocked
                      ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                      : 'linear-gradient(135deg, #991b1b, #7f1d1d)',
                    color: 'white',
                    padding: isMobile ? '8px 6px' : '10px 8px',
                    borderRadius: '8px',
                    fontWeight: '600',
                    border: 'none',
                    cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                    fontSize: '11px',
                    transition: 'all 0.2s',
                    boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 2px 8px rgba(153,27,27,0.3)',
                    minWidth: 0,
                  }}
                >
                  <FaPrint size={11} /> KOT & Print
                </button>
              )}
            </div>
          )}

          {/* One-click KOT + Bill (unpaid) — gated by printSettings.kotThenBill (default off).
              Places the order, prints the KOT, then prints the Bill; leaves it unpaid so the
              cashier settles after. Additive — does not affect the other buttons. */}
          {printSettings?.kotThenBill && (
            <button
              onClick={() => {
                if (orderBusy || cart.length === 0) return;
                window.__autoPrintKOT = true;
                kotThenBillRef.current = true; // arm the bill-after-KOT effect
                kotBillAmountRef.current = settleFinalAmount(); // capture total for the settle step (discount-guarded)
                kotBillMethodRef.current = paymentMethod || 'cash'; // use the tender already selected on the billing UI
                kotBillTaxRef.current = buildTaxData(); // snapshot discount/tax/totals NOW (cart intact) for the bill
                if (typeof onPlaceOrderAndPrint === 'function') {
                  onPlaceOrderAndPrint(buildTaxData());
                } else if (typeof onPlaceOrder === 'function') {
                  onPlaceOrder(buildTaxData());
                }
                if (isMobile && onClose && !(typeof window !== 'undefined' && window.ReactNativeWebView)) {
                  setTimeout(() => onClose(), 500);
                }
              }}
              disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
              style={{
                width: '100%',
                marginBottom: isMobile ? '4px' : '8px',
                background: orderBusy || cart.length === 0 || completedBillingBlocked
                  ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                  : 'linear-gradient(135deg, #0891b2, #0e7490)',
                color: 'white',
                padding: isMobile ? '10px 12px' : '10px 14px',
                borderRadius: '8px',
                fontWeight: '700',
                border: 'none',
                cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                fontSize: isMobile ? '13px' : '13px',
                transition: 'all 0.2s',
                boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 4px 12px rgba(8,145,178,0.35)',
              }}
            >
              <FaPrint size={13} /> KOT + Bill
            </button>
          )}

          {/* Pre-bill (billingSettings.preBillButton) — print the amount before payment, no KOT */}
          {showPreBill && (
            <button
              type="button"
              data-testid="pos-prebill"
              onClick={handlePrintPreBill}
              disabled={preBillBusy || cart.length === 0}
              title="Print a pre-bill so the customer sees the amount before paying (no KOT, nothing saved)"
              style={{
                width: '100%',
                marginBottom: isMobile ? '4px' : '8px',
                background: preBillBusy || cart.length === 0 ? '#e5e7eb' : '#ffffff',
                color: preBillBusy || cart.length === 0 ? '#9ca3af' : '#0f766e',
                padding: isMobile ? '8px 12px' : '10px 14px',
                borderRadius: '8px',
                fontWeight: '700',
                border: `1.5px solid ${preBillBusy || cart.length === 0 ? '#e5e7eb' : '#0f766e'}`,
                cursor: preBillBusy || cart.length === 0 ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                fontSize: '13px',
              }}
            >
              {preBillBusy ? <FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <FaPrint size={12} />} Pre-bill
            </button>
          )}

          {/* Billing Row */}
          <div style={{ display: 'flex', gap: billingMode ? (isMobile ? '6px' : '10px') : (isMobile ? '4px' : '8px') }}>
            {/* Complete Billing Button */}
            {canCompleteBill && isRoleAllowed(billingSettings.completeBillingRoles) && <button
              onClick={() => {
                if (orderBusy) return;
                if (needsDiscountApproval()) {
                  setPendingDiscountAction('complete');
                  setShowDiscountApproval(true);
                  return;
                }
                handleProcessOrder();
              }}
              disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
              style={{
                width: printSettings?.enableSaveAndPrint ? '50%' : '100%',
                background: orderBusy || cart.length === 0 || completedBillingBlocked
                  ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                  : 'linear-gradient(135deg, #10b981, #059669)',
                color: 'white',
                padding: billingMode ? (isMobile ? '10px 12px' : '16px 16px') : (isMobile ? '8px 10px' : '12px 14px'),
                borderRadius: billingMode ? (isMobile ? '8px' : '10px') : '8px',
                fontWeight: '700',
                border: 'none',
                cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: isMobile ? '6px' : '8px',
                fontSize: billingMode ? (isMobile ? '13px' : '15px') : (isMobile ? '11px' : '12px'),
                transition: 'all 0.2s',
                boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 4px 12px rgba(34, 197, 94, 0.35)'
              }}
            >
              {processing ? (
                <>
                  <FaSpinner size={billingMode ? (isMobile ? 13 : 16) : 12} style={{ animation: 'spin 1s linear infinite' }} />
                  {t('dashboard.paymentProcessing')}
                </>
              ) : (
                <>
                  <FaCheckCircle size={billingMode ? (isMobile ? 13 : 16) : 12} />
                  {posSettings.completeBillingLabel || t('dashboard.completeBilling')}
                </>
              )}
            </button>}

              {/* Bill & Print - combined button */}
              {canCompleteBill && isRoleAllowed(billingSettings.billAndPrintRoles) && printSettings?.enableSaveAndPrint && (
                <button
                  onClick={() => {
                    if (orderBusy) return;
                    window.__autoPrintBill = true;
                    handleProcessOrder();
                  }}
                  disabled={orderBusy || cart.length === 0 || completedBillingBlocked}
                  style={{
                    width: '50%',
                    background: orderBusy || cart.length === 0 || completedBillingBlocked
                      ? 'linear-gradient(135deg, #d1d5db, #9ca3af)'
                      : 'linear-gradient(135deg, #065f46, #064e3b)',
                    color: 'white',
                    padding: billingMode ? (isMobile ? '10px 12px' : '16px 16px') : (isMobile ? '8px 10px' : '12px 14px'),
                    borderRadius: billingMode ? (isMobile ? '8px' : '10px') : '8px',
                    fontWeight: '700',
                    border: 'none',
                    cursor: orderBusy || cart.length === 0 || completedBillingBlocked ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: isMobile ? '6px' : '8px',
                    fontSize: billingMode ? (isMobile ? '13px' : '15px') : (isMobile ? '11px' : '12px'),
                    transition: 'all 0.2s',
                    boxShadow: orderBusy || cart.length === 0 || completedBillingBlocked ? 'none' : '0 4px 12px rgba(6, 95, 70, 0.35)'
                  }}
                >
                  {processing ? (
                    <><FaSpinner size={billingMode ? (isMobile ? 12 : 14) : 12} style={{ animation: 'spin 1s linear infinite' }} /> Processing...</>
                  ) : (
                    <><FaPrint size={billingMode ? (isMobile ? 12 : 14) : 12} /> Bill & Print</>
                  )}
                </button>
              )}
          </div>
          </div>
        </div>
      )}
      </div>

      {/* Voice Confirmation Modal */}
      {showVoiceConfirm && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000
        }}>
          <div style={{
            backgroundColor: dm ? dm.white : 'white',
            borderRadius: '12px',
            padding: '24px',
            maxWidth: '400px',
            width: '90%',
            maxHeight: '80vh',
            overflow: 'auto'
          }}>
            <h3 style={{
              margin: '0 0 16px 0',
              fontSize: '18px',
              fontWeight: '700',
              color: dm ? dm.text : '#1f2937'
            }}>
              Confirm Voice Order
            </h3>
            
            {voiceTranscript && (
              <p style={{
                margin: '0 0 16px 0',
                fontSize: '14px',
                color: dm ? dm.textSec : '#6b7280',
                fontStyle: 'italic'
              }}>
                You said: &quot;{voiceTranscript}&quot;
              </p>
            )}
            
            <div style={{ marginBottom: '16px' }}>
              <p style={{
                margin: '0 0 8px 0',
                fontSize: '14px',
                fontWeight: '600',
                color: dm ? dm.text : '#374151'
              }}>
                Adding to cart:
              </p>
              {recognizedItems.map((item, index) => (
                <div key={index} style={{
                  padding: '8px',
                  backgroundColor: dm ? dm.card : '#f3f4f6',
                  borderRadius: '6px',
                  marginBottom: '8px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <div>
                    <div style={{ fontWeight: '600', fontSize: '14px', color: dm ? dm.text : '#1f2937' }}>
                      {item.quantity}x {item.name}
                    </div>
                  </div>
                  <div style={{ fontWeight: '600', fontSize: '14px', color: '#059669' }}>
                    {formatCurrency(item.price * item.quantity)}
                  </div>
                </div>
              ))}
            </div>
            
            {voiceError && (
              <div style={{
                padding: '8px',
                backgroundColor: dm ? dm.redBg : '#fee2e2',
                borderRadius: '6px',
                marginBottom: '16px',
                fontSize: '12px',
                color: '#dc2626'
              }}>
                {voiceError}
              </div>
            )}
            
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => {
                  setShowVoiceConfirm(false);
                  setRecognizedItems([]);
                  setVoiceTranscript('');
                }}
                style={{
                  flex: 1,
                  padding: '10px',
                  border: dm ? '1px solid ' + dm.border : '1px solid #d1d5db',
                  borderRadius: '6px',
                  backgroundColor: dm ? dm.white : 'white',
                  color: dm ? dm.text : '#374151',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmVoiceOrder}
                style={{
                  flex: 1,
                  padding: '10px',
                  border: 'none',
                  borderRadius: '6px',
                  background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                  color: 'white',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Add to Cart
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Unified Order Details Modal — Offers, Loyalty, Customer, Notes */}
      {showOffersModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setShowOffersModal(false); }}
          style={{
            position: 'fixed', inset: 0, zIndex: 1000,
            background: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
            display: 'flex', alignItems: isMobileEmbed ? 'center' : (isMobile ? 'flex-end' : 'center'), justifyContent: 'center',
            padding: isMobileEmbed ? '8px 4px' : (isMobile ? '0' : '16px'),
          }}
        >
          <div style={{
            background: dm ? dm.card : '#f8fafc', borderRadius: isMobileEmbed ? '16px' : (isMobile ? '20px 20px 0 0' : '20px'),
            width: '100%', maxWidth: isMobileEmbed ? '96%' : (isMobile ? '100%' : '480px'),
            maxHeight: isMobileEmbed ? 'calc(var(--app-height, 75vh) - 16px)' : (isMobile ? '92vh' : '82vh'), display: 'flex', flexDirection: 'column',
            boxShadow: '0 25px 60px rgba(0,0,0,0.3)', overflow: 'hidden',
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px 18px', borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              background: dm ? dm.white : '#fff',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '34px', height: '34px', borderRadius: '10px',
                  background: 'linear-gradient(135deg, #0ea5e9, #0284c7)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <FaTag size={13} style={{ color: '#fff' }} />
                </div>
                <div>
                  <span style={{ fontSize: '16px', fontWeight: 700, color: dm ? dm.text : '#0f172a', display: 'block' }}>Order Details</span>
                  <span style={{ fontSize: '11px', color: '#94a3b8' }}>{cart.reduce((s, i) => s + i.quantity, 0)} items · {formatCurrency(getTotalAmount())}</span>
                </div>
              </div>
              <button
                onClick={() => setShowOffersModal(false)}
                style={{
                  width: '30px', height: '30px', borderRadius: '50%',
                  border: 'none', background: dm ? dm.card : '#f1f5f9', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'background 0.15s',
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = dm ? dm.cardHover : '#e2e8f0'}
                onMouseLeave={(e) => e.currentTarget.style.background = dm ? dm.card : '#f1f5f9'}
              >
                <FaTimes size={12} style={{ color: dm ? dm.textSec : '#64748b' }} />
              </button>
            </div>

            {/* Modal Body — scrollable */}
            <style>{`
              .loyalty-slider { -webkit-transition: none; transition: none; }
              .loyalty-slider::-webkit-slider-runnable-track { height: 8px; border-radius: 4px; }
              .loyalty-slider::-webkit-slider-thumb { -webkit-appearance:none; width:24px; height:24px; border-radius:50%; background:linear-gradient(135deg, #f59e0b, #d97706); cursor:grab; border:3px solid #fff; box-shadow:0 2px 8px rgba(217,119,6,0.4); margin-top: -8px; transition: box-shadow 0.15s, transform 0.1s; }
              .loyalty-slider::-webkit-slider-thumb:hover { box-shadow:0 3px 12px rgba(217,119,6,0.5); }
              .loyalty-slider::-webkit-slider-thumb:active { cursor:grabbing; transform: scale(1.1); box-shadow:0 4px 16px rgba(217,119,6,0.6); }
              .loyalty-slider::-moz-range-thumb { width:24px; height:24px; border-radius:50%; background:linear-gradient(135deg, #f59e0b, #d97706); cursor:grab; border:3px solid #fff; box-shadow:0 2px 8px rgba(217,119,6,0.4); }
              .loyalty-slider::-moz-range-track { height: 8px; border-radius: 4px; border: none; }
            `}</style>
            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 18px' }}>

              {/* CUSTOMER INFO Section — when customer found */}
              {lookupStatus === 'found' && customerData && (
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: '8px' }}>
                    Customer
                  </div>
                  <div style={{
                    padding: '14px', borderRadius: '14px',
                    background: dm ? dm.greenBg : 'linear-gradient(135deg, #f0fdfa 0%, #ccfbf1 50%, #f0fdfa 100%)',
                    border: dm ? '1px solid ' + dm.border : '1px solid #5eead4',
                    boxShadow: '0 2px 8px rgba(13,148,136,0.08)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                      <div style={{
                        width: '38px', height: '38px', borderRadius: '12px',
                        background: 'linear-gradient(135deg, #0d9488, #0891b2)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        flexShrink: 0, boxShadow: '0 2px 8px rgba(13,148,136,0.3)',
                      }}>
                        <FaUser size={14} style={{ color: '#fff' }} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: dm ? dm.text : '#134e4a' }}>
                          {customerData.name}
                        </div>
                        <div style={{ fontSize: '11px', color: '#5eaaa0' }}>
                          {customerData.phone || customerMobile}
                        </div>
                      </div>
                      <button
                        onClick={() => setShowCustomerModal(true)}
                        style={{
                          padding: '5px 10px', borderRadius: '8px', fontSize: '11px', fontWeight: 600,
                          background: 'rgba(13,148,136,0.1)', color: '#0d9488', border: '1px solid rgba(13,148,136,0.2)',
                          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px',
                          transition: 'all 0.15s',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(13,148,136,0.18)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(13,148,136,0.1)'; }}
                      >
                        Profile <FaChevronDown size={7} />
                      </button>
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <div style={{
                        flex: 1, padding: '10px 6px', borderRadius: '10px',
                        background: dm ? dm.greenBg : 'linear-gradient(135deg, #f0fdfa, #ccfbf1)',
                        textAlign: 'center', border: dm ? '1px solid ' + dm.border : '1px solid #2dd4bf',
                      }}>
                        <div style={{ fontSize: '17px', fontWeight: 700, color: '#0d9488' }}>{customerData.totalOrders || 0}</div>
                        <div style={{ fontSize: '9px', color: dm ? dm.textSec : '#0891b2', fontWeight: 600 }}>Orders</div>
                      </div>
                      <div style={{
                        flex: 1, padding: '10px 6px', borderRadius: '10px',
                        background: dm ? dm.orangeBg : 'linear-gradient(135deg, #fef3c7, #fde68a)',
                        textAlign: 'center', border: dm ? '1px solid ' + dm.border : '1px solid #fbbf24',
                      }}>
                        <div style={{ fontSize: '17px', fontWeight: 700, color: '#b45309' }}>
                          {customerData.loyaltyPoints || 0}
                        </div>
                        <div style={{ fontSize: '9px', color: dm ? dm.textSec : '#b45309', fontWeight: 600 }}>Points</div>
                      </div>
                      <div style={{
                        flex: 1, padding: '10px 6px', borderRadius: '10px',
                        background: dm ? dm.greenBg : 'linear-gradient(135deg, #ecfdf5, #a7f3d0)',
                        textAlign: 'center', border: dm ? '1px solid ' + dm.border : '1px solid #6ee7b7',
                      }}>
                        <div style={{ fontSize: '17px', fontWeight: 700, color: '#047857' }}>
                          {formatCurrency(customerData.totalSpent || 0)}
                        </div>
                        <div style={{ fontSize: '9px', color: dm ? dm.textSec : '#059669', fontWeight: 600 }}>Spent</div>
                      </div>
                    </div>
                    {customerOfferGroups && customerOfferGroups.length > 0 && (
                      <div style={{ display: 'flex', gap: '4px', marginTop: '10px', flexWrap: 'wrap' }}>
                        {customerOfferGroups.map(g => (
                          <span key={g.id} style={{
                            fontSize: '9px', padding: '3px 8px', borderRadius: '10px',
                            background: g.color || '#0ea5e9', color: '#fff', fontWeight: 700,
                          }}>{g.name}</span>
                        ))}
                      </div>
                    )}
                    {/* Wallet Card Number */}
                    {customerData.walletCardNumber && (
                      <div style={{ marginTop: '6px', fontSize: '10px', color: '#6b7280' }}>
                        Card: {customerData.walletCardNumber}
                      </div>
                    )}
                    {/* Wallet Balance */}
                    {walletBalance > 0 && (
                      <div style={{ marginTop: '10px', padding: '10px', borderRadius: '10px', background: dm ? dm.blueBg : 'linear-gradient(135deg, #eff6ff, #dbeafe)', border: dm ? '1px solid ' + dm.border : '1px solid #93c5fd' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: useWallet ? '8px' : 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <FaWallet size={12} style={{ color: '#2563eb' }} />
                            <span style={{ fontSize: '11px', fontWeight: 700, color: '#1e40af' }}>{t('dashboard.walletBalance')}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '14px', fontWeight: 700, color: '#1d4ed8' }}>{formatCurrency(walletBalance)}</span>
                            <button
                              onClick={() => {
                                const next = !useWallet;
                                setUseWallet(next);
                                walletAutoAmountRef.current = true;
                                if (next) {
                                  const billAmount = settleFinalAmount();
                                  setWalletRedeemAmount(String(Math.round(Math.min(walletBalance, Math.max(0, billAmount)) * 100) / 100));
                                } else {
                                  setWalletRedeemAmount('');
                                }
                              }}
                              style={{
                                padding: '3px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: 700,
                                background: useWallet ? '#dc2626' : '#2563eb', color: '#fff', border: 'none',
                                cursor: 'pointer', transition: 'all 0.15s',
                              }}
                            >
                              {useWallet ? t('common.cancel') : t('dashboard.use')}
                            </button>
                          </div>
                        </div>
                        {useWallet && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '10px', color: '#1e40af', fontWeight: 600, whiteSpace: 'nowrap' }}>{t('dashboard.redeem')}:</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={walletRedeemAmount}
                              onChange={(e) => {
                                const v = e.target.value;
                                if (v === '' || /^\d*\.?\d{0,2}$/.test(v)) {
                                  const num = parseFloat(v) || 0;
                                  if (num <= walletBalance) { walletAutoAmountRef.current = false; setWalletRedeemAmount(v); }
                                }
                              }}
                              style={{
                                flex: 1, padding: '5px 8px', borderRadius: '6px', border: '1.5px solid #60a5fa',
                                fontSize: '12px', fontWeight: 700, outline: 'none', background: dm ? dm.white : '#fff',
                                textAlign: 'right', color: '#1e40af',
                              }}
                              onFocus={(e) => e.target.style.borderColor = '#2563eb'}
                              onBlur={(e) => e.target.style.borderColor = '#60a5fa'}
                            />
                            <button
                              onClick={() => {
                                const billAmount = settleFinalAmount();
                                setWalletRedeemAmount(String(Math.round(Math.min(walletBalance, Math.max(0, billAmount)) * 100) / 100));
                              }}
                              style={{
                                padding: '4px 8px', borderRadius: '6px', fontSize: '9px', fontWeight: 700,
                                background: dm ? dm.blueBg : '#dbeafe', color: '#1e40af', border: dm ? '1px solid #1e3a5f' : '1px solid #93c5fd',
                                cursor: 'pointer', whiteSpace: 'nowrap',
                              }}
                            >
                              {t('dashboard.max')}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* OFFERS Section */}
              {(genericOffers.length > 0 || personalizedOffers.length > 0) && (
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: '8px' }}>
                    Offers
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {genericOffers.map(offer => {
                      const oid = offer.id || offer._id;
                      const isMulti = offerSettings?.allowMultipleOffers;
                      const isSelected = isMulti ? selectedOfferIds.includes(oid) : selectedOfferId === oid;
                      const saves = calculateDiscountForOffer(offer, getTotalAmount() + areaCharge, offerCart);
                      return (
                        <button
                          key={oid}
                          onClick={() => {
                            if (isMulti) { toggleOffer(oid); } else { setSelectedOfferId(isSelected ? null : oid); }
                          }}
                          style={{
                            width: '100%', padding: '12px 14px', borderRadius: '12px',
                            border: isSelected ? '1.5px solid #0ea5e9' : (dm ? '1.5px solid ' + dm.border : '1.5px solid #e2e8f0'),
                            background: isSelected ? (dm ? dm.blueBg : '#f0f9ff') : (dm ? dm.card : '#fff'),
                            cursor: 'pointer', textAlign: 'left',
                            display: 'flex', alignItems: 'center', gap: '10px',
                            transition: 'all 0.15s',
                            boxShadow: isSelected ? '0 2px 8px rgba(14,165,233,0.1)' : '0 1px 2px rgba(0,0,0,0.03)',
                          }}
                        >
                          <div style={{
                            width: '20px', height: '20px', borderRadius: '6px', flexShrink: 0,
                            border: isSelected ? 'none' : (dm ? '2px solid #475569' : '2px solid #cbd5e1'),
                            background: isSelected ? 'linear-gradient(135deg, #0ea5e9, #0284c7)' : (dm ? dm.inputBg : '#fff'),
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            {isSelected && <FaCheckCircle size={10} style={{ color: '#fff' }} />}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '13px', fontWeight: 600, color: isSelected ? (dm ? '#7dd3fc' : '#0c4a6e') : (dm ? dm.text : '#334155') }}>
                              {offer.name}
                            </div>
                            {offer.description && (
                              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {offer.description}
                              </div>
                            )}
                          </div>
                          {saves > 0 && (
                            <span style={{
                              fontSize: '12px', fontWeight: 700, flexShrink: 0,
                              color: '#16a34a',
                              background: isSelected ? (dm ? dm.greenBg : '#f0fdf4') : 'transparent',
                              padding: isSelected ? '2px 8px' : '0',
                              borderRadius: '6px',
                            }}>
                              -{formatCurrency(saves)}
                            </span>
                          )}
                        </button>
                      );
                    })}

                    {/* Personalized offers */}
                    {lookupStatus === 'found' && personalizedOffers.length > 0 && (
                      <>
                        <div style={{ fontSize: '10px', fontWeight: 700, color: '#b45309', textTransform: 'uppercase', letterSpacing: '0.8px', marginTop: '8px', marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <FaGift size={9} /> For You
                        </div>
                        {personalizedOffers.map(offer => {
                          const oid = offer.id || offer._id;
                          const isMulti = offerSettings?.allowMultipleOffers;
                          const isSelected = isMulti ? selectedOfferIds.includes(oid) : selectedOfferId === oid;
                          const saves = calculateDiscountForOffer(offer, getTotalAmount() + areaCharge, offerCart);
                          const offerGroupIds = offer.audience?.groupIds || [];
                          const matchedGroup = customerOfferGroups?.find(g => offerGroupIds.includes(g.id));
                          return (
                            <button
                              key={oid}
                              onClick={() => {
                                if (isMulti) { toggleOffer(oid); } else { setSelectedOfferId(isSelected ? null : oid); }
                              }}
                              style={{
                                width: '100%', padding: '12px 14px', borderRadius: '12px',
                                border: isSelected ? '1.5px solid #d97706' : (dm ? '1.5px solid ' + dm.border : '1.5px solid #fde68a'),
                                background: isSelected ? (dm ? dm.orangeBg : '#fffbeb') : (dm ? dm.card : '#fff'),
                                cursor: 'pointer', textAlign: 'left',
                                display: 'flex', alignItems: 'center', gap: '10px',
                                transition: 'all 0.15s',
                                boxShadow: isSelected ? '0 2px 8px rgba(217,119,6,0.1)' : '0 1px 2px rgba(0,0,0,0.03)',
                              }}
                            >
                              <div style={{
                                width: '20px', height: '20px', borderRadius: '6px', flexShrink: 0,
                                border: isSelected ? 'none' : (dm ? '2px solid #78350f' : '2px solid #fbbf24'),
                                background: isSelected ? 'linear-gradient(135deg, #f59e0b, #d97706)' : (dm ? dm.inputBg : '#fff'),
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                              }}>
                                {isSelected && <FaCheckCircle size={10} style={{ color: '#fff' }} />}
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: '13px', fontWeight: 600, color: isSelected ? (dm ? '#fbbf24' : '#78350f') : (dm ? dm.orangeText : '#92400e') }}>
                                  {offer.name}
                                </div>
                                {(offer.description || matchedGroup) && (
                                  <div style={{ fontSize: '11px', color: '#b45309', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    {offer.description && <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{offer.description}</span>}
                                    {matchedGroup && (
                                      <span style={{
                                        fontSize: '9px', padding: '2px 6px', borderRadius: '6px',
                                        background: matchedGroup.color || '#0ea5e9', color: '#fff', fontWeight: 700, flexShrink: 0,
                                      }}>{matchedGroup.name}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                              {saves > 0 && (
                                <span style={{
                                  fontSize: '12px', fontWeight: 700, flexShrink: 0,
                                  color: '#16a34a',
                                  background: isSelected ? (dm ? dm.greenBg : '#f0fdf4') : 'transparent',
                                  padding: isSelected ? '2px 8px' : '0',
                                  borderRadius: '6px',
                                }}>
                                  -{formatCurrency(saves)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                  {freeItems && freeItems.length > 0 && (
                    <div style={{
                      marginTop: '8px', padding: '6px 10px', borderRadius: '8px',
                      background: '#fef3c7', border: '1px dashed #f59e0b',
                      fontSize: '11px', fontWeight: 600, color: '#78350f',
                      display: 'flex', alignItems: 'center', gap: '4px',
                    }}>
                      <FaGift size={10} /> Free: {freeItems.map(f => {
                        const match = cart.find(c => (c.menuItemId || c.id) === f.itemId);
                        return `${f.qty}× ${match?.name || f.itemId}`;
                      }).join(', ')}
                    </div>
                  )}
                </div>
              )}

              {/* COUPON CODE Section */}
              {couponsEnabled && (
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: '8px' }}>
                    Coupon Code
                  </div>
                  {appliedCoupon ? (
                    <div style={{
                      padding: '12px 14px', borderRadius: '12px',
                      border: dm ? '1.5px solid ' + dm.border : '1.5px solid #86efac', background: dm ? dm.greenBg : '#f0fdf4',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    }}>
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: dm ? dm.greenText : '#15803d', fontFamily: 'monospace' }}>{appliedCoupon.code}</div>
                        <div style={{ fontSize: '11px', color: '#16a34a', marginTop: '2px' }}>
                          Saving {formatCurrency(appliedCoupon.discountAmount)}
                        </div>
                      </div>
                      <button onClick={handleRemoveCoupon} style={{
                        padding: '4px 10px', borderRadius: '6px', border: '1px solid #fca5a5',
                        background: dm ? dm.redBg : '#fef2f2', color: '#dc2626', fontSize: '11px', fontWeight: 600, cursor: 'pointer'
                      }}>
                        Remove
                      </button>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', gap: '6px', marginBottom: couponError ? '6px' : (customerCoupons.length > 0 ? '8px' : '0') }}>
                        <input
                          value={couponCode}
                          onChange={(e) => { setCouponCode(e.target.value.toUpperCase()); setCouponError(''); }}
                          placeholder="Enter coupon code"
                          onKeyDown={(e) => { if (e.key === 'Enter') handleApplyCoupon(couponCode); }}
                          style={{
                            flex: 1, padding: '10px 12px', borderRadius: '10px',
                            border: couponError ? '1.5px solid #fca5a5' : (dm ? '1.5px solid ' + dm.border : '1.5px solid #e2e8f0'),
                            fontSize: '13px', fontFamily: 'monospace', fontWeight: 600,
                            letterSpacing: '1px', outline: 'none',
                            background: dm ? dm.inputBg : '#fff', color: dm ? dm.text : 'inherit',
                          }}
                        />
                        <button
                          onClick={() => handleApplyCoupon(couponCode)}
                          disabled={couponLoading || !couponCode.trim()}
                          style={{
                            padding: '10px 16px', borderRadius: '10px', border: 'none',
                            background: couponLoading || !couponCode.trim() ? (dm ? dm.card : '#e5e7eb') : '#ef4444',
                            color: couponLoading || !couponCode.trim() ? '#9ca3af' : 'white',
                            fontWeight: 600, fontSize: '12px', cursor: couponLoading ? 'not-allowed' : 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {couponLoading ? '...' : 'Apply'}
                        </button>
                      </div>
                      {couponError && (
                        <div style={{ fontSize: '11px', color: '#dc2626', marginBottom: customerCoupons.length > 0 ? '8px' : '0' }}>{couponError}</div>
                      )}
                      {/* Customer's available coupons */}
                      {customerCoupons.length > 0 && (
                        <div style={{ maxHeight: '120px', overflowY: 'auto' }}>
                          <div style={{ fontSize: '10px', fontWeight: 600, color: dm ? dm.textSec : '#6b7280', marginBottom: '4px' }}>Available coupons:</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {customerCoupons.map(c => (
                              <button
                                key={c.id}
                                onClick={() => handleApplyCoupon(c.code)}
                                style={{
                                  width: '100%', padding: '8px 12px', borderRadius: '10px',
                                  border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0', background: dm ? dm.white : '#fff', cursor: 'pointer',
                                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                  textAlign: 'left', transition: 'all 0.15s',
                                }}
                              >
                                <div>
                                  <span style={{ fontSize: '12px', fontWeight: 700, fontFamily: 'monospace', color: dm ? dm.text : '#1f2937' }}>{c.code}</span>
                                  {c.type === 'private' && <span style={{ fontSize: '9px', marginLeft: '6px', padding: '1px 5px', borderRadius: '4px', background: dm ? dm.redBg : '#fef2f2', color: '#e11d48', fontWeight: 600 }}>YOURS</span>}
                                </div>
                                <span style={{ fontSize: '12px', fontWeight: 700, color: '#16a34a' }}>
                                  {c.discountType === 'percentage' ? `${c.value}% off` : formatCurrency(c.value)}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* LOYALTY POINTS Section */}
              {loyaltySettings?.enabled && customerData && lookupStatus === 'found' && (
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: '8px' }}>
                    Loyalty Points
                  </div>
                  <div style={{
                    padding: '14px', borderRadius: '14px',
                    background: dm ? dm.white : '#fff',
                    border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#b45309' }}>
                        {customerData.loyaltyPoints || 0} points available
                      </span>
                      {getLoyaltyPointsToEarn() > 0 && (
                        <span style={{
                          fontSize: '11px', fontWeight: 600, color: '#16a34a',
                          background: dm ? dm.greenBg : '#f0fdf4', padding: '3px 8px', borderRadius: '8px',
                          border: dm ? '1px solid ' + dm.border : '1px solid #bbf7d0',
                        }}>
                          Will earn +{getLoyaltyPointsToEarn()} pts
                        </span>
                      )}
                    </div>
                    {(customerData.loyaltyPoints || 0) > 0 && (() => {
                      const redemptionRate = loyaltySettings.redemptionRate || 1;
                      const maxPct = loyaltySettings.maxRedemptionPercent || 20;
                      const afterOtherDisc = Math.max(0, getTotalAmount() - effectiveOfferDiscount - getManualDiscountAmount());
                      const maxDiscByPct = (afterOtherDisc * maxPct) / 100;
                      const maxPointsByPct = Math.floor(maxDiscByPct * redemptionRate);
                      const maxRedeemable = Math.min(customerData.loyaltyPoints, maxPointsByPct);
                      if (maxRedeemable <= 0) return (
                        <div style={{ fontSize: '11px', color: '#92400e' }}>
                          Cannot redeem points on current order (max {maxPct}% of total)
                        </div>
                      );
                      const displayValue = sliderDragging ? sliderLocalValue : redeemLoyaltyPoints;
                      const displayPct = maxRedeemable > 0 ? (displayValue / maxRedeemable) * 100 : 0;
                      return (
                        <div>
                          <input
                            type="range"
                            className="loyalty-slider"
                            min={0}
                            max={maxRedeemable}
                            step={1}
                            value={displayValue}
                            onInput={(e) => {
                              setSliderLocalValue(Number(e.target.value));
                            }}
                            onMouseDown={() => { setSliderLocalValue(redeemLoyaltyPoints); setSliderDragging(true); }}
                            onTouchStart={() => { setSliderLocalValue(redeemLoyaltyPoints); setSliderDragging(true); }}
                            onMouseUp={(e) => { setRedeemLoyaltyPoints(Number(e.target.value)); setSliderDragging(false); }}
                            onTouchEnd={() => { setRedeemLoyaltyPoints(sliderLocalValue); setSliderDragging(false); }}
                            onChange={() => {}}
                            style={{
                              width: '100%', height: '8px', borderRadius: '4px',
                              appearance: 'none', WebkitAppearance: 'none',
                              background: `linear-gradient(to right, #f59e0b 0%, #f59e0b ${displayPct}%, ${dm ? '#334155' : '#e5e7eb'} ${displayPct}%, ${dm ? '#334155' : '#e5e7eb'} 100%)`,
                              outline: 'none', cursor: 'pointer', marginBottom: '8px',
                            }}
                          />
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: '12px', fontWeight: 700, color: '#b45309' }}>
                              {displayValue > 0 ? `${displayValue} pts = -${formatCurrency(Math.round((displayValue / (loyaltySettings.redemptionRate || 1)) * 100) / 100)}` : 'Slide to redeem'}
                            </span>
                            <span style={{ fontSize: '10px', color: '#92400e' }}>
                              Max: {maxRedeemable} pts ({maxPct}%)
                            </span>
                          </div>
                          {redeemLoyaltyPoints > 0 && (
                            <button
                              onClick={() => { setRedeemLoyaltyPoints(0); setSliderLocalValue(0); setSliderDragging(false); }}
                              style={{
                                marginTop: '6px', fontSize: '10px', fontWeight: 600, color: '#dc2626',
                                background: dm ? dm.redBg : '#fee2e2', padding: '4px 10px', borderRadius: '6px',
                                border: dm ? '1px solid ' + dm.border : '1px solid #fecaca', cursor: 'pointer',
                              }}
                            >
                              Clear Redemption
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* KITCHEN NOTES Section — hideable per #13 (posSettings.hideSpecialInstructions) */}
              <div style={{ marginBottom: '8px', display: posSettings?.hideSpecialInstructions === true ? 'none' : 'block' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <FaStickyNote size={9} /> Kitchen Notes
                </div>
                <textarea
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  placeholder="E.g., No onions, extra spicy, birthday celebration..."
                  rows={2}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '10px',
                    border: dm ? '1.5px solid ' + dm.border : '1.5px solid #e2e8f0', fontSize: '12px', resize: 'none',
                    outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box',
                    transition: 'border-color 0.15s', background: dm ? dm.inputBg : '#fff', color: dm ? dm.text : 'inherit',
                  }}
                  onFocus={(e) => e.target.style.borderColor = '#0ea5e9'}
                  onBlur={(e) => e.target.style.borderColor = dm ? dm.border : '#e2e8f0'}
                />
              </div>

            </div>

            {/* Modal Footer — sticky with full breakdown */}
            <div style={{
              padding: '14px 18px', borderTop: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              background: dm ? dm.white : '#fff',
            }}>
              {/* Full price breakdown */}
              <div style={{ marginBottom: '12px', fontSize: '12px', color: dm ? dm.textSec : '#64748b' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span>Subtotal</span>
                  <span style={{ fontWeight: 600, color: dm ? dm.text : '#334155' }}>{formatCurrency(getTotalAmount())}</span>
                </div>
                {effectiveOfferDiscount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: '#16a34a' }}>{selectedOfferName || currentOrder?.selectedOfferName || 'Offers'}</span>
                    <span style={{ fontWeight: 600, color: '#16a34a' }}>-{formatCurrency(effectiveOfferDiscount)}</span>
                  </div>
                )}
                {getLoyaltyDiscountAmount() > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: '#b45309' }}>Loyalty ({redeemLoyaltyPoints} pts)</span>
                    <span style={{ fontWeight: 600, color: '#b45309' }}>-{formatCurrency(getLoyaltyDiscountAmount())}</span>
                  </div>
                )}
                {getCouponDiscountAmount() > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span style={{ color: '#7c3aed' }}>Coupon{appliedCoupon?.code ? ` (${appliedCoupon.code})` : ''}</span>
                    <span style={{ fontWeight: 600, color: '#7c3aed' }}>-{formatCurrency(getCouponDiscountAmount())}</span>
                  </div>
                )}
                {splitGstForDisplay(taxBreakdown, countryCode).map((tax, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <span>{tax.name} ({tax.rate}%){tax.inclusive ? ' (incl.)' : ''}</span>
                    <span style={{ fontWeight: 500 }}>{formatCurrency(tax.amount || 0)}</span>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0', marginTop: '6px' }}>
                  <span style={{ fontWeight: 700, color: dm ? dm.text : '#0f172a', fontSize: '15px' }}>Total</span>
                  <span style={{ fontWeight: 700, color: dm ? dm.text : '#0f172a', fontSize: '15px' }}>{formatCurrency(grandTotal !== null ? grandTotal : getTotalAmount())}</span>
                </div>
              </div>
              <button
                onClick={() => setShowOffersModal(false)}
                style={{
                  width: '100%', padding: '13px', borderRadius: '12px',
                  border: 'none', cursor: 'pointer',
                  background: totalDiscountAmount > 0 ? 'linear-gradient(135deg, #10b981, #059669)' : 'linear-gradient(135deg, #0ea5e9, #0284c7)',
                  color: '#fff', fontSize: '14px', fontWeight: 700,
                  boxShadow: totalDiscountAmount > 0 ? '0 4px 14px rgba(16,185,129,0.25)' : '0 4px 14px rgba(14,165,233,0.25)',
                  transition: 'all 0.15s',
                }}
                onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-1px)'}
                onMouseLeave={(e) => e.currentTarget.style.transform = 'none'}
              >
                {totalDiscountAmount > 0 ? `Apply & Save ${formatCurrency(totalDiscountAmount)}` : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {foodCourtTokenPreview?.tokens?.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setFoodCourtTokenPreview(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(1120px, 100%)',
              maxHeight: '92vh',
              background: dm ? dm.white : '#fff',
              borderRadius: '18px',
              overflow: 'hidden',
              boxShadow: '0 24px 80px rgba(15, 23, 42, 0.28)',
              border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              display: 'grid',
              gridTemplateRows: 'auto 1fr auto'
            }}
          >
            <div style={{
              padding: '16px 20px',
              borderBottom: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '16px'
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#0f172a', fontWeight: 800, fontSize: '16px' }}>
                  <FaPrint size={15} color="#16a34a" />
                  Food Court Tokens
                </div>
                <div style={{ marginTop: '4px', fontSize: '12px', color: '#64748b' }}>
                  Each category prints as its own thermal slip. The preview below matches the printed order.
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  onClick={printPreviewedFoodCourtTokens}
                  style={{
                    border: 'none',
                    cursor: 'pointer',
                    padding: '10px 14px',
                    borderRadius: '10px',
                    background: '#16a34a',
                    color: '#fff',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}
                >
                  <FaPrint size={13} />
                  Print Tokens
                </button>
                <button
                  onClick={() => setFoodCourtTokenPreview(null)}
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '10px',
                    border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                    background: dm ? dm.white : '#fff',
                    color: '#334155',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <FaTimes size={14} />
                </button>
              </div>
            </div>

            <div style={{
              padding: '18px',
              overflow: 'auto',
              background: dm ? dm.card : '#f8fafc'
            }}>
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))',
                gap: '16px',
                alignItems: 'start'
              }}>
                {foodCourtTokenPreview.tokens.map((token, index) => {
                  const theme = getTokenSlipTheme(index);
                  const SlipIcon = theme.icon;
                  return (
                    <div
                      key={`${token.tokenLabel}-${index}`}
                      style={{
                        background: dm ? dm.white : '#fff',
                        borderRadius: '14px',
                        border: `1px solid ${theme.border}`,
                        boxShadow: '0 10px 24px rgba(15, 23, 42, 0.06)',
                        overflow: 'hidden'
                      }}
                    >
                      <div style={{
                        padding: '14px 14px 12px',
                        borderBottom: `1px dashed ${theme.border}`,
                        background: theme.bg
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{
                              width: '34px',
                              height: '34px',
                              borderRadius: '10px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: dm ? dm.white : '#fff',
                              border: `1px solid ${theme.border}`,
                              color: theme.fg
                            }}>
                              <SlipIcon size={16} />
                            </div>
                            <div>
                              <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                                {token.categoryName || 'General'}
                              </div>
                              <div style={{ fontSize: '11px', color: '#64748b' }}>
                                Order #{token.orderNumber}
                              </div>
                            </div>
                          </div>
                          <div style={{
                            fontSize: '11px',
                            fontWeight: 800,
                            color: theme.fg,
                            background: dm ? dm.white : '#fff',
                            border: `1px solid ${theme.border}`,
                            borderRadius: '999px',
                            padding: '5px 10px'
                          }}>
                            {token.tokenLabel}
                          </div>
                        </div>
                      </div>

                      <div style={{ padding: '12px 14px 14px' }}>
                        <div style={{ fontSize: '11px', color: '#64748b', marginBottom: '10px' }}>
                          Counter {token.printStationName || token.categoryName || 'General'}
                        </div>
                        <div style={{ display: 'grid', gap: '8px' }}>
                          {(token.items || []).map((item, itemIndex) => (
                            <div
                              key={`${token.tokenLabel}-${itemIndex}`}
                              style={{
                                padding: '10px 12px',
                                borderRadius: '10px',
                                background: dm ? dm.card : '#f8fafc',
                                border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0'
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                                <div style={{ fontWeight: 700, color: '#0f172a', lineHeight: 1.3 }}>
                                  {item.quantity || 1}x {item.name || 'Item'}
                                </div>
                                <div style={{ fontSize: '11px', color: '#64748b', whiteSpace: 'nowrap' }}>
                                  slip
                                </div>
                              </div>
                              {(item.variant || (Array.isArray(item.customizations) && item.customizations.length > 0)) && (
                                <div style={{ marginTop: '6px', fontSize: '11px', color: '#475569', lineHeight: 1.45 }}>
                                  {item.variant && <div>Variant: {item.variant}</div>}
                                  {Array.isArray(item.customizations) && item.customizations.length > 0 && (
                                    <div>Notes: {item.customizations.map(c => c.name || c).join(', ')}</div>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        <div style={{
                          marginTop: '12px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: '11px',
                          color: '#64748b'
                        }}>
                          <span>{token.time}</span>
                          <span>{token.itemCount} items</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{
              padding: '12px 20px',
              borderTop: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
              background: dm ? dm.white : '#fff',
              display: 'flex',
              justifyContent: 'space-between',
              gap: '12px',
              alignItems: 'center',
              fontSize: '12px',
              color: '#64748b'
            }}>
              <span>{foodCourtTokenPreview.tokens.length} category slips ready to print.</span>
              <button
                onClick={() => setFoodCourtTokenPreview(null)}
                style={{
                  border: dm ? '1px solid ' + dm.border : '1px solid #e2e8f0',
                  background: dm ? dm.white : '#fff',
                  color: '#334155',
                  borderRadius: '10px',
                  padding: '9px 14px',
                  cursor: 'pointer',
                  fontWeight: 700
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Detail Modal (lazy loaded) */}
      {showCustomerModal && customerData?.id && (
        <CustomerDetailModal
          customerId={customerData.id}
          restaurantId={restaurantId}
          onClose={() => setShowCustomerModal(false)}
        />
      )}
      <UpiPaymentModal
        isOpen={showUpiQr}
        onClose={() => { setShowUpiQr(false); setPendingUpiAction(null); }}
        onConfirmPayment={handleUpiConfirm}
        amount={grandTotal ?? 0}
        restaurantName={restaurantName}
        upiId={upiSettings?.upiId}
        upiQrCodeUrl={upiSettings?.upiQrCodeUrl}
        upiDisplayName={upiSettings?.upiDisplayName}
        formatCurrency={formatCurrency}
      />
      {/* ECR Payment Terminal Status Modal */}
      <EcrStatusModal
        status={ecrStatus}
        error={ecrError}
        lastResponse={ecrLastResponse}
        onCancel={ecrCancel}
        onRetry={() => {
          ecrReset();
          handleProcessOrder();
        }}
        onDismiss={ecrReset}
      />
      {/* Discount Approval Modal */}
      {showDiscountApproval && (
        <DiscountApprovalModal
          isOpen={showDiscountApproval}
          onClose={() => { setShowDiscountApproval(false); setPendingDiscountAction(null); }}
          onApproved={handleDiscountApproved}
          restaurantId={restaurantId}
          discountData={{
            discountType: manualDiscountTypeState,
            discountValue: parseFloat(manualDiscountValue) || 0,
            discountAmount: getManualDiscountAmount(),
            subtotal: getTotalAmount(),
          }}
          userRole={userRole}
          userName=""
        />
      )}
      {/* WhatsApp-OTP approval for a manual discount (Admin → Tax → Discount Settings) */}
      {showDiscountOtp && (
        <DiscountApprovalModal
          isOpen={showDiscountOtp}
          onClose={() => setShowDiscountOtp(false)}
          onApproved={() => { setDiscountOtpApprovedKey(discountOtpRequestKey); setShowDiscountOtp(false); }}
          restaurantId={restaurantId}
          discountData={{
            discountType: manualDiscountTypeState,
            discountValue: parseFloat(manualDiscountValue) || 0,
            discountAmount: getRawManualDiscountAmount(),
            subtotal: getTotalAmount(),
            orderId: currentOrder?.id || null,
          }}
          userRole={userRole}
          userName=""
        />
      )}
      {/* Split Bill Popup Modal */}
      {showSplitBillPopup && splitBillMode && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setShowSplitBillPopup(false); }}
          style={{
            position: 'fixed', inset: 0, zIndex: 1000,
            // Desktop: a clean right-side drawer that does NOT dim or blur the menu — the menu
            // stays fully visible and clickable (overlay is click-through). Mobile: light bottom sheet.
            background: (isMobile || isMobileEmbed) ? 'rgba(15,23,42,0.3)' : 'transparent',
            pointerEvents: (isMobile || isMobileEmbed) ? 'auto' : 'none',
            display: 'flex',
            alignItems: isMobileEmbed ? 'center' : (isMobile ? 'flex-end' : 'stretch'),
            justifyContent: isMobileEmbed ? 'center' : (isMobile ? 'center' : 'flex-end'),
            padding: isMobileEmbed ? '8px 4px' : '0',
          }}
        >
          <div style={{
            pointerEvents: 'auto',
            background: dm ? dm.card : '#ffffff',
            borderRadius: isMobileEmbed ? '16px' : (isMobile ? '20px 20px 0 0' : '14px 0 0 14px'),
            borderLeft: (!isMobile && !isMobileEmbed) ? (dm ? '1px solid ' + dm.border : '1px solid #e5e7eb') : 'none',
            width: '100%', maxWidth: isMobileEmbed ? '96%' : (isMobile ? '100%' : '440px'),
            height: (!isMobile && !isMobileEmbed) ? '100%' : undefined,
            maxHeight: isMobileEmbed ? 'calc(var(--app-height, 75vh) - 16px)' : (isMobile ? '92vh' : '100vh'),
            display: 'flex', flexDirection: 'column',
            boxShadow: (!isMobile && !isMobileEmbed) ? '-8px 0 24px rgba(15,23,42,0.12)' : '0 25px 60px rgba(0,0,0,0.3)',
            overflow: 'hidden',
          }}>
            {/* Header */}
            <div style={{
              padding: '14px 18px', borderBottom: dm ? '1px solid ' + dm.border : '1px solid #eef2f6',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: dm ? dm.white : '#fff',
            }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: 700, color: dm ? dm.text : '#111827' }}>Split Bill</div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: dm ? dm.textSec : '#6b7280', marginTop: '1px' }}>{formatCurrency(grandTotal)} total</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button onClick={() => {
                  setSplitBillMode(null); setSplitBillSplits([]); setSplitBillItemAssignments({});
                  setSplitBillAmounts({}); setSplitBillPaymentMethods({}); setSplitBillGuestNames({});
                  setSplitBillGuests(2); setActiveAssignGuest(0);
                }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: dm ? dm.textSec : '#94a3b8', fontSize: '12px', fontWeight: 600 }}>
                  Clear
                </button>
                <button onClick={() => setShowSplitBillPopup(false)} aria-label="Close"
                  style={{ width: '32px', height: '32px', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.inputBg : '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: dm ? dm.textSec : '#64748b' }}>
                  <FaTimes size={13} />
                </button>
              </div>
            </div>
            {/* Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 18px' }}>
              {/* Mode tabs */}
              <div style={{ display: 'flex', gap: '6px', marginBottom: '14px' }}>
                {[{ id: 'equal', label: 'Equal' }, { id: 'by-item', label: 'By Item' }, { id: 'by-amount', label: 'By Amount' }].map(m => (
                  <button key={m.id}
                    onClick={() => {
                      setSplitBillMode(m.id);
                      if (!splitBillPaymentMethods[0]) {
                        const defaults = {};
                        for (let gi = 0; gi < splitBillGuests; gi++) defaults[gi] = defaultSplitMethod(billingSettings, posSettings);
                        setSplitBillPaymentMethods(defaults);
                      }
                    }}
                    style={{
                      flex: 1, padding: '9px 10px', fontSize: '12px', fontWeight: 600, borderRadius: '8px',
                      cursor: 'pointer', transition: 'all 0.15s',
                      background: splitBillMode === m.id ? '#dc2626' : (dm ? dm.inputBg : '#f3f4f6'),
                      color: splitBillMode === m.id ? '#fff' : (dm ? dm.textSec : '#6b7280'),
                      border: splitBillMode === m.id ? '1px solid #dc2626' : (dm ? '1px solid ' + dm.border : '1px solid #e5e7eb'),
                    }}>
                    {m.label}
                  </button>
                ))}
              </div>

              {/* One-tap split by seat (seat-level ordering) */}
              {distinctCartSeats.length >= 2 && (
                <button onClick={applySplitBySeat}
                  style={{ width: '100%', marginBottom: '14px', padding: '10px', borderRadius: '10px', border: '1px solid #99f6e4', background: '#f0fdfa', color: '#0d9488', fontSize: '13px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <FaChair size={13} /> Split by Seat ({distinctCartSeats.length} seats)
                </button>
              )}

              {/* Guest count stepper (equal & by-amount) */}
              {splitBillMode !== 'by-item' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: dm ? dm.textSec : '#6b7280' }}>Guests:</span>
                  <button onClick={() => setSplitBillGuests(Math.max(2, splitBillGuests - 1))}
                    style={{ width: '30px', height: '30px', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.inputBg : '#f8fafc', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', fontWeight: 700, color: dm ? dm.text : '#374151' }}>
                    -
                  </button>
                  <span style={{ fontSize: '16px', fontWeight: 700, color: dm ? dm.text : '#111827', minWidth: '24px', textAlign: 'center' }}>{splitBillGuests}</span>
                  <button onClick={() => setSplitBillGuests(Math.min(billingSettings.splitBillMaxGuests || 10, splitBillGuests + 1))}
                    style={{ width: '30px', height: '30px', borderRadius: '8px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.inputBg : '#f8fafc', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px', fontWeight: 700, color: dm ? dm.text : '#374151' }}>
                    +
                  </button>
                </div>
              )}

              {/* EQUAL mode in popup */}
              {splitBillMode === 'equal' && (() => {
                const total = grandTotal ?? 0;
                const perGuest = Math.floor((total / splitBillGuests) * 100) / 100;
                const lastGuest = Math.round((total - perGuest * (splitBillGuests - 1)) * 100) / 100;
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {Array.from({ length: splitBillGuests }).map((_, i) => {
                      const amt = i === splitBillGuests - 1 ? lastGuest : perGuest;
                      return (
                        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: dm ? dm.white : 'white', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
                          <input type="text" placeholder={`Guest ${i + 1}`}
                            value={splitBillGuestNames[i] || ''}
                            onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [i]: e.target.value }))}
                            style={{ border: 'none', borderBottom: '1px dashed #d1d5db', background: 'transparent', fontSize: '13px', fontWeight: 600, color: '#374151', width: '120px', outline: 'none', padding: '2px 4px' }}
                          />
                          <span style={{ flex: 1, fontSize: '14px', fontWeight: 700, color: '#111827' }}>{formatCurrency(amt)}</span>
                          <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                            onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                            style={{ padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}>
                            {(settlementMethodOptions(billingSettings, posSettings))
                              .filter(sm => sm.enabled).map(sm => <option key={sm.id} value={sm.id}>{sm.label}</option>)}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* BY ITEM mode in popup */}
              {splitBillMode === 'by-item' && (() => {
                const maxGuests = billingSettings.splitBillMaxGuests || 10;
                const guestCount = Math.max(2, ...Object.values(splitBillItemAssignments).map(g => g + 1), splitBillGuests);
                const cartItems = cart || [];
                const guestColors = ['#4f46e5', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#6366f1', '#f97316', '#14b8a6', '#e11d68', '#84cc16'];
                const guestTotals = {};
                cartItems.forEach((item, idx) => {
                  const g = splitBillItemAssignments[idx];
                  if (g !== undefined) {
                    guestTotals[g] = (guestTotals[g] || 0) + getItemUnitPrice(item) * lineQtyFactor(item);
                  }
                });
                // Show what each guest will actually pay (tax / charges / discount share included) —
                // the same figure the guest's printed bill carries.
                (calculateSplitBillData()?.splits || []).forEach(sp => { guestTotals[sp.guestIndex] = sp.totalAmount; });
                const allAssigned = cartItems.length > 0 && cartItems.every((_, idx) => splitBillItemAssignments[idx] !== undefined);
                const unassignedCount = cartItems.filter((_, idx) => splitBillItemAssignments[idx] === undefined).length;
                const safeActive = Math.min(activeAssignGuest, guestCount - 1);
                return (
                  <div>
                    {/* Guest selector tabs */}
                    <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
                      {Array.from({ length: guestCount }).map((_, i) => {
                        const isActive = safeActive === i;
                        const gc = guestColors[i % guestColors.length];
                        return (
                          <button key={i} onClick={() => setActiveAssignGuest(i)}
                            style={{
                              padding: '6px 12px', borderRadius: '14px', fontSize: '11px', fontWeight: 700,
                              background: isActive ? gc : `${gc}15`, color: isActive ? '#fff' : gc,
                              border: `2px solid ${isActive ? gc : `${gc}40`}`,
                              cursor: 'pointer', transition: 'all 0.15s',
                              transform: isActive ? 'scale(1.05)' : 'scale(1)',
                            }}>
                            {splitBillGuestNames[i]?.trim() || `Guest ${i + 1}`}: {formatCurrency(guestTotals[i] || 0)}
                          </button>
                        );
                      })}
                      {guestCount < maxGuests && (
                        <button onClick={() => { setSplitBillGuests(guestCount + 1); setActiveAssignGuest(guestCount); }}
                          style={{ padding: '6px 12px', borderRadius: '14px', fontSize: '11px', fontWeight: 600, background: dm ? dm.card : '#f1f5f9', color: '#64748b', border: '1px dashed #cbd5e1', cursor: 'pointer' }}>
                          + Guest
                        </button>
                      )}
                    </div>
                    {/* Active guest name input */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', padding: '8px 12px', background: `${guestColors[safeActive % guestColors.length]}10`, borderRadius: '8px', border: `1px solid ${guestColors[safeActive % guestColors.length]}30` }}>
                      <div style={{ width: '24px', height: '24px', borderRadius: '12px', background: guestColors[safeActive % guestColors.length], display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: 700, color: '#fff', flexShrink: 0 }}>
                        G{safeActive + 1}
                      </div>
                      <input type="text" placeholder={`Enter name for Guest ${safeActive + 1}`}
                        value={splitBillGuestNames[safeActive] || ''}
                        onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [safeActive]: e.target.value }))}
                        style={{ flex: 1, border: 'none', background: 'transparent', fontSize: '13px', fontWeight: 600, color: dm ? dm.text : '#374151', outline: 'none', padding: '2px 4px' }}
                      />
                      <span style={{ fontSize: '11px', color: dm ? dm.textSec : '#6b7280', flexShrink: 0 }}>Tap items to assign</span>
                    </div>
                    {/* Item list */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '40vh', overflowY: 'auto', marginBottom: '12px' }}>
                      {cartItems.map((item, idx) => {
                        const assignedGuest = splitBillItemAssignments[idx];
                        const isAssigned = assignedGuest !== undefined;
                        const gColor = isAssigned ? guestColors[assignedGuest % guestColors.length] : '#94a3b8';
                        return (
                          <div key={idx}
                            onClick={() => setSplitBillItemAssignments(prev => ({ ...prev, [idx]: safeActive }))}
                            style={{
                              display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px', background: dm ? dm.white : 'white',
                              borderRadius: '8px', borderLeft: `4px solid ${gColor}`, border: `1px solid ${gColor}30`,
                              borderLeftWidth: '4px', cursor: 'pointer', transition: 'all 0.15s',
                              opacity: isAssigned ? 1 : 0.7,
                            }}>
                            <div style={{
                              width: '24px', height: '24px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontSize: '10px', fontWeight: 700, color: 'white', background: gColor, flexShrink: 0,
                            }}>
                              {isAssigned ? `G${assignedGuest + 1}` : '?'}
                            </div>
                            <div style={{ flex: 1 }}>
                              <div style={{ fontSize: '13px', fontWeight: 500, color: dm ? dm.text : '#374151' }}>
                                {item.name} {item.quantity > 1 ? `x${item.quantity}` : ''}
                              </div>
                              {isAssigned && (
                                <div style={{ fontSize: '10px', color: gColor, fontWeight: 600 }}>
                                  {splitBillGuestNames[assignedGuest]?.trim() || `Guest ${assignedGuest + 1}`}
                                </div>
                              )}
                            </div>
                            <span style={{ fontSize: '13px', fontWeight: 600, color: '#111827', flexShrink: 0 }}>
                              {formatCurrency(getItemUnitPrice(item) * lineQtyFactor(item))}
                            </span>
                            {isAssigned && (
                              <button onClick={(e) => {
                                e.stopPropagation();
                                setSplitBillItemAssignments(prev => { const n = { ...prev }; delete n[idx]; return n; });
                              }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', fontSize: '12px', padding: '4px', lineHeight: 1 }}>
                                x
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {/* Assign all remaining */}
                    {unassignedCount > 0 && (
                      <button onClick={() => {
                        const updates = {};
                        cartItems.forEach((_, idx) => { if (splitBillItemAssignments[idx] === undefined) updates[idx] = safeActive; });
                        setSplitBillItemAssignments(prev => ({ ...prev, ...updates }));
                      }}
                        style={{ width: '100%', padding: '9px', borderRadius: '8px', border: dm ? '1px dashed ' + dm.border : '1px dashed #cbd5e1', background: dm ? dm.inputBg : '#f8fafc', color: dm ? dm.textSec : '#475569', fontSize: '12px', fontWeight: 600, cursor: 'pointer', marginBottom: '12px' }}>
                        Assign all {unassignedCount} remaining to {splitBillGuestNames[safeActive]?.trim() || `Guest ${safeActive + 1}`}
                      </button>
                    )}
                    {/* Payment per guest */}
                    {allAssigned && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {Array.from({ length: guestCount }).map((_, i) => (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px', background: dm ? dm.white : 'white', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: guestColors[i % guestColors.length], minWidth: '80px' }}>
                              {splitBillGuestNames[i]?.trim() || `Guest ${i + 1}`}
                            </span>
                            <span style={{ flex: 1, fontSize: '13px', fontWeight: 700, color: '#111827' }}>{formatCurrency(guestTotals[i] || 0)}</span>
                            <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                              onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                              style={{ padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}>
                              {(settlementMethodOptions(billingSettings, posSettings))
                                .filter(sm => sm.enabled).map(sm => <option key={sm.id} value={sm.id}>{sm.label}</option>)}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* BY AMOUNT mode in popup */}
              {splitBillMode === 'by-amount' && (() => {
                const total = grandTotal ?? 0;
                const amountSum = Object.values(splitBillAmounts).reduce((s, v) => s + (parseFloat(v) || 0), 0);
                const remaining = Math.round((total - amountSum) * 100) / 100;
                const isBalanced = Math.abs(remaining) < 0.01;
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {Array.from({ length: splitBillGuests }).map((_, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', background: dm ? dm.white : 'white', borderRadius: '10px', border: '1px solid #e5e7eb' }}>
                        <input type="text" placeholder={`Guest ${i + 1}`}
                          value={splitBillGuestNames[i] || ''}
                          onChange={(e) => setSplitBillGuestNames(prev => ({ ...prev, [i]: e.target.value }))}
                          style={{ border: 'none', borderBottom: '1px dashed #d1d5db', background: 'transparent', fontSize: '13px', fontWeight: 600, color: '#374151', width: '120px', outline: 'none', padding: '2px 4px' }}
                        />
                        <input type="number" placeholder="Amount" min="0.01" step="0.01"
                          value={splitBillAmounts[i] || ''}
                          onChange={(e) => setSplitBillAmounts(prev => ({ ...prev, [i]: e.target.value }))}
                          style={{ flex: 1, padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '14px', fontWeight: 600, outline: 'none', background: dm ? dm.white : 'white' }}
                        />
                        <select value={splitBillPaymentMethods[i] || defaultSplitMethod(billingSettings, posSettings)}
                          onChange={(e) => setSplitBillPaymentMethods(prev => ({ ...prev, [i]: e.target.value }))}
                          style={{ padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', fontWeight: 600, background: dm ? dm.white : 'white', outline: 'none' }}>
                          {(settlementMethodOptions(billingSettings, posSettings))
                            .filter(sm => sm.enabled).map(sm => <option key={sm.id} value={sm.id}>{sm.label}</option>)}
                        </select>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                      <button onClick={() => {
                        const lastIdx = splitBillGuests - 1;
                        const othersSum = Object.entries(splitBillAmounts).filter(([k]) => Number(k) !== lastIdx).reduce((s, [, v]) => s + (parseFloat(v) || 0), 0);
                        const lastAmt = Math.max(0, Math.round((total - othersSum) * 100) / 100);
                        setSplitBillAmounts(prev => ({ ...prev, [lastIdx]: String(lastAmt) }));
                      }}
                        style={{ fontSize: '12px', color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>
                        Auto-fill last guest
                      </button>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: isBalanced ? '#16a34a' : '#dc2626' }}>
                        {isBalanced ? 'Balanced' : remaining > 0 ? `Remaining: ${formatCurrency(remaining)}` : `Exceeded: ${formatCurrency(Math.abs(remaining))}`}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>
            {/* Footer */}
            <div style={{ padding: '12px 18px', borderTop: dm ? '1px solid ' + dm.border : '1px solid #eef2f6', background: dm ? dm.white : '#fff', display: 'flex', gap: '10px', alignItems: 'center' }}>
              <button onClick={() => setShowSplitBillPopup(false)}
                style={{ flex: '0 0 auto', padding: '10px 20px', borderRadius: '10px', border: dm ? '1px solid ' + dm.border : '1px solid #e5e7eb', background: dm ? dm.inputBg : '#fff', color: dm ? dm.textSec : '#475569', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
                Cancel
              </button>
              <button onClick={() => setShowSplitBillPopup(false)}
                style={{ flex: 1, padding: '11px 24px', borderRadius: '10px', border: 'none', background: '#dc2626', color: '#fff', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>
                Apply Split
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Void-on-remove prompt — removing an already-sent item needs a reason (+ manager
          PIN when enabled). Confirm records it (voidItems → Order History) and removes the
          unit, which fires the cancellation KOT via the existing delta. */}
      {voidPrompt && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget && !voidPromptBusy) setVoidPrompt(null); }}
          style={{ position: 'fixed', inset: 0, zIndex: 12000, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}
        >
          <div style={{ background: '#fff', borderRadius: '16px', width: '100%', maxWidth: '380px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.3)' }}>
            <div style={{ padding: '16px 18px', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#b91c1c' }}>Remove sent item?</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                <strong style={{ color: '#0f172a' }}>{voidPrompt.item?.name}</strong> was already sent to the kitchen. Removing it fires a cancellation ticket and is recorded.
              </div>
            </div>
            <div style={{ padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>Reason</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                {VOID_REASONS.map((r) => {
                  const active = voidPromptReason === r;
                  return (
                    <button key={r} type="button"
                      onClick={() => { setVoidPromptReason(r === 'Other' ? '' : r); setVoidPromptError(''); }}
                      style={{ fontSize: '11px', fontWeight: 600, padding: '6px 10px', borderRadius: '8px', cursor: 'pointer',
                        border: active ? '1.5px solid #dc2626' : '1px solid #e2e8f0',
                        background: active ? '#fef2f2' : '#fff', color: active ? '#b91c1c' : '#334155' }}>
                      {r}
                    </button>
                  );
                })}
              </div>
              <input type="text" placeholder="Reason (or type your own)"
                value={voidPromptReason}
                onChange={(e) => { setVoidPromptReason(e.target.value); setVoidPromptError(''); }}
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '12px', outline: 'none', boxSizing: 'border-box', marginBottom: billingSettings?.voidRemoveRequiresPin ? '8px' : '0' }}
              />
              {billingSettings?.voidRemoveRequiresPin && (
                <input type="password" placeholder="Manager PIN" inputMode="numeric"
                  value={voidPromptPin}
                  onChange={(e) => { setVoidPromptPin(e.target.value); setVoidPromptError(''); }}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '12px', outline: 'none', boxSizing: 'border-box' }}
                />
              )}
              {voidPromptError && (
                <div style={{ fontSize: '11px', color: '#dc2626', fontWeight: 600, marginTop: '8px' }}>{voidPromptError}</div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '10px', padding: '0 18px 18px' }}>
              <button type="button" disabled={voidPromptBusy}
                onClick={() => setVoidPrompt(null)}
                style={{ flex: 1, padding: '11px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#fff', color: '#334155', fontSize: '13px', fontWeight: 700, cursor: voidPromptBusy ? 'default' : 'pointer' }}>
                Cancel
              </button>
              <button type="button" disabled={voidPromptBusy}
                onClick={confirmVoidRemove}
                style={{ flex: 1, padding: '11px', borderRadius: '10px', border: 'none', background: '#dc2626', color: '#fff', fontSize: '13px', fontWeight: 700, cursor: voidPromptBusy ? 'default' : 'pointer', opacity: voidPromptBusy ? 0.7 : 1 }}>
                {voidPromptBusy ? 'Voiding…' : 'Void & Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Kenya KRA "Send to KRA?" prompt — portaled to <body> so it always renders ABOVE the
          terminal-lock overlay and any modal, and stays clickable. Only shows when the store opted
          into the per-bill prompt on an eTIMS-active desktop; otherwise bills auto-send. */}
      {kraPrompt && typeof document !== 'undefined' && createPortal(
        <div role="dialog" aria-modal="true"
          style={{ position: 'fixed', inset: 0, zIndex: 2147483000, background: 'rgba(15,23,42,0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ width: '100%', maxWidth: 380, background: '#fff', borderRadius: 18, padding: '26px 24px', boxShadow: '0 24px 70px rgba(0,0,0,0.4)', textAlign: 'center' }}>
            <div style={{ fontSize: 32, marginBottom: 6 }}>🇰🇪</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#0f172a' }}>Send this bill to KRA?</div>
            <div style={{ fontSize: 13, color: '#64748b', margin: '8px 0 20px', lineHeight: 1.55 }}>
              <b>Yes</b> — report to KRA eTIMS and print the fiscal receipt (SDC ID, signature &amp; QR).<br />
              <b>No</b> — print a normal bill only; nothing is sent to KRA.
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" onClick={() => chooseKra(false)}
                style={{ flex: 1, padding: '14px', fontSize: 15, fontWeight: 800, borderRadius: 12, border: '1px solid #e2e8f0', background: '#f8fafc', color: '#334155', cursor: 'pointer' }}>
                No
              </button>
              <button type="button" onClick={() => chooseKra(true)} autoFocus
                style={{ flex: 1, padding: '14px', fontSize: 15, fontWeight: 800, borderRadius: 12, border: 'none', background: 'linear-gradient(135deg,#16a34a,#15803d)', color: '#fff', cursor: 'pointer' }}>
                Yes
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default OrderSummary;
