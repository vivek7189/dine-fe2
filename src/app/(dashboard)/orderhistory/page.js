'use client';

import { posPaymentMethodOptions, paymentMethodLabel } from '../../../utils/paymentMethodOptions';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
// import Pusher from 'pusher-js'; // COMMENTED OUT — replaced by Firebase RTDB
import { ref, onChildAdded, off, query, orderByChild, startAt } from 'firebase/database';
import { database } from '../../../../firebase';
import { subscribeRestaurantEvents } from '../../../lib/realtimeSubscribe';
import { isLocalServerMode } from '../../../lib/localServer';
import apiClient from '../../../lib/api';
import useTableLabels from '../../../hooks/useTableLabels';
import DeliveryRiderChip from '../../../components/delivery/DeliveryRiderChip';
import PaidOnlineNote from '../../../components/PaidOnlineNote';
import ScheduledOrderActions from '../../../components/ScheduledOrderActions';
import StatementModal from '../../../components/customers/StatementModal';
import { fmtTime, fmtDate, fmtDateTime, restaurantDateKey } from '../../../lib/restaurantTime';
import { t, getCurrentLanguage } from '../../../lib/i18n';
import { getCachedOrderHistoryData, setCachedOrderHistoryData } from '../../../utils/dashboardCache';
import { setCachedData, getCachedData } from '../../../lib/offlineDb';
import { getAllOfflineOrders, updateOrderSyncStatus, deleteOfflineOrder } from '../../../lib/offlineDb';
import { syncPendingOrders, queueOfflineOrder, generateIdempotencyKey } from '../../../lib/syncEngine';
import { getOfflineEngineEnabled } from '../../../hooks/useSyncEngine';
import OfflineBanner from '../../../components/OfflineBanner';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import { useCurrency } from '../../../contexts/CurrencyContext';
import { getBillPrintCSS, getKOTPrintCSS, getBillHeaderHTML, buildTokenSlipsDocumentHTML } from '../../../utils/printFontSizes';
import { printDocument, printHtmlInHiddenFrame, supportsNativeAutoPrint } from '../../../utils/printBridge';
import { printKOTByStations } from '../../../utils/printKotStations';
import { generateBillHTML } from '../../../utils/printHtmlGenerator';
import { toPrintDate, buildBillIdentity } from '../../../utils/printTemplates/helpers';
import { orderDisplayNumber, billNumberLabel } from '../../../utils/orderNumber';
import { useEtimsBillPrint } from '../../../hooks/useEtimsBillPrint';
import { cleanKraPin, isKraPin, kraPinLocked, kraPinLockReason, KRA_PIN_HINT } from '../../../utils/kraPin';
import { cleanPaymentReference, isMpesaMethod, mpesaRefOf } from '../../../utils/paymentReference';
import { getCartSubtotal } from '../../../utils/billingPrice';
import { lineTaxFlags, savedLineBasePrice } from '../../../utils/taxEngine';
import { etimsActiveFor } from '../../../lib/etimsDecision';
import { fiscaliseCreditNote, fiscaliseOrder, isEtimsCapable } from '../../../lib/etims';
// KRA §4.16 Credit Note Reason Codes (rfdRsnCd) — shown in the refund dialog for Kenya eTIMS.
const KRA_REFUND_REASONS = [
  { code: '06', label: 'Refund' },
  { code: '01', label: 'Missing Quantity' },
  { code: '02', label: 'Missing Item' },
  { code: '03', label: 'Damaged' },
  { code: '04', label: 'Wasted' },
  { code: '05', label: 'Raw Material Shortage' },
  { code: '07', label: 'Wrong Customer PIN' },
  { code: '08', label: 'Wrong Customer name' },
  { code: '09', label: 'Wrong Amount/price' },
  { code: '10', label: 'Wrong Quantity' },
  { code: '11', label: 'Wrong Item(s)' },
  { code: '12', label: 'Wrong tax type' },
];
import dynamic from 'next/dynamic';
const OrderSummary = dynamic(() => import('../../../components/OrderSummary'), { ssr: false });
const OrderEditModal = dynamic(() => import('../../../components/OrderEditModal'), { ssr: false });
import {
  FaSearch,
  FaChevronLeft,
  FaChevronRight,
  FaClock,
  FaUser,
  FaTable,
  FaPhone,
  FaCheckCircle,
  FaUtensils,
  FaBed,
  FaReceipt,
  FaSpinner,
  FaEye,
  FaEdit,
  FaChevronDown,
  FaFilter,
  FaChevronUp,
  FaChevronDown as FaChevronDownIcon,
  FaCopy,
  FaTimesCircle,
  FaList,
  FaTh,
  FaTimes,
  FaChartLine,
  FaShoppingBag,
  FaArrowUp,
  FaArrowDown,
  FaFileInvoice,
  FaDownload,
  FaPrint,
  FaTrash,
  FaCloudUploadAlt,
  FaMoneyBillWave,
  FaWallet,
  FaListAlt,
  FaCreditCard,
  FaMobileAlt,
  FaGlobe,
  FaCalendarAlt,
  FaRedo,
  FaSync,
  FaChartPie,
  FaClipboardList,
  FaSortAmountDown,
  FaSortAmountUp,
  FaUsers,
  FaCalendarCheck,
  FaConciergeBell,
  FaUndoAlt,
  FaStore,
  FaTruck,
  FaFileCsv,
  FaFileExcel,
} from 'react-icons/fa';
import useTimedMenu from '../../../hooks/useTimedMenu';
import { isComplimentaryOrder, complimentaryReason } from '../../../utils/complimentaryBill';
import { useSummaryGroups, GroupsByDayTable, downloadGroupsByDayExcel, groupsByDayCsv, GROUP_PREFIX } from '../../../components/GroupsByDayReport';
import { GroupSetup } from '../../../components/CategoryGroupsReport';

// Customer orders that are not placed yet: waiting for approval (QR order approval) or for the
// guest's Paytm payment. Nothing prints / edits / bills / advances until they are.
const isHeldStatus = (status) => status === 'awaiting_approval' || status === 'pending_payment';

const BookingList = dynamic(() => import('../../../components/bookings/BookingList'), { ssr: false });
const BookingDetail = dynamic(() => import('../../../components/bookings/BookingDetail'), { ssr: false });
const BookingForm = dynamic(() => import('../../../components/bookings/BookingForm'), { ssr: false });

// Merge pending offline orders into the order list so they show immediately
async function mergeOfflineOrderHistory(existingOrders, restaurantId) {
  try {
    // In local-server mode the client offline engine is OFF (the local Postgres backend
    // is the source of truth). Don't merge browser-IndexedDB orders — they'd be phantom
    // rows the backend can't bill ("Order not found").
    if (!getOfflineEngineEnabled()) return existingOrders;
    // Timeout after 3s so a blocked IndexedDB can't hang the page forever
    const offlineOrders = await Promise.race([
      getAllOfflineOrders(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('IndexedDB timeout')), 3000))
    ]);
    if (offlineOrders.length === 0) return existingOrders;

    const existingIds = new Set(existingOrders.map(o => o.id));
    const offlineDisplay = offlineOrders
      .filter(o => {
        const rid = o.orderData?.restaurantId;
        return rid === restaurantId && !existingIds.has(o.idempotencyKey);
      })
      .map(o => ({
        id: o.idempotencyKey,
        idempotencyKey: o.idempotencyKey,
        ...o.orderData,
        createdAt: new Date(o.createdAt).toISOString(),
        syncStatus: o.syncStatus,
        _isOffline: true,
      }));

    if (offlineDisplay.length === 0) return existingOrders;
    // Merge offline orders into existing orders sorted by createdAt (newest first)
    const merged = [...offlineDisplay, ...existingOrders];
    merged.sort((a, b) => {
      const dateA = a.createdAt?.toDate ? a.createdAt.toDate() : (a.createdAt?._seconds ? new Date(a.createdAt._seconds * 1000) : new Date(a.createdAt));
      const dateB = b.createdAt?.toDate ? b.createdAt.toDate() : (b.createdAt?._seconds ? new Date(b.createdAt._seconds * 1000) : new Date(b.createdAt));
      return dateB - dateA;
    });
    return merged;
  } catch (e) {
    return existingOrders;
  }
}

// Payment-method LABEL for DISPLAY ONLY — never mutates order.paymentMethod, so every filter,
// report, and billing calc that reads the raw field is unaffected. A bill settled as Full Due
// (udhar) keeps paymentMethod:'cash' (the default) while paymentStatus:'due', so the raw method
// reads as "Cash" for a credit bill. Derive the shown label from status: due→"Due (Udhar)",
// partial→"Partial", else the real method. `fallback` is the caller's own empty-state text.
const paymentDisplayLabel = (order, fallback) => {
  const st = order && order.paymentStatus;
  if (st === 'due') return 'Due (Udhar)';
  if (st === 'partial') return 'Partial';
  return (order && order.paymentMethod) || fallback || '';
};

// ── Sales sheets for the downloads (category-wise + item-wise) ─────────────────────────────────
// items: [{ name, category, quantity, revenue }] → rows for "Item-wise Sales" (with Category) and
// "Category-wise Sales" (one row per category), both biggest revenue first, with a Total row.
function salesSheetRows(items) {
  const list = (items || []).filter(i => i && i.name);
  const totalRev = list.reduce((s, i) => s + (Number(i.revenue) || 0), 0);
  const totalQty = list.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
  const pct = (v) => (totalRev > 0 ? ((v / totalRev) * 100).toFixed(1) : '0.0') + '%';
  const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
  const cats = {};
  list.forEach(i => {
    const c = i.category || 'Uncategorized';
    if (!cats[c]) cats[c] = { name: c, items: 0, quantity: 0, revenue: 0 };
    cats[c].items += 1;
    cats[c].quantity += Number(i.quantity) || 0;
    cats[c].revenue += Number(i.revenue) || 0;
  });
  const catRows = [['#', 'Category', 'Items', 'Qty', 'Revenue', '% of Total']];
  Object.values(cats).sort((a, b) => b.revenue - a.revenue)
    .forEach((c, idx) => catRows.push([idx + 1, c.name, c.items, c.quantity, r2(c.revenue), pct(c.revenue)]));
  catRows.push(['', 'Total', list.length, totalQty, r2(totalRev), '100%']);
  const itemRows = [['#', 'Item', 'Category', 'Qty', 'Revenue', '% of Total']];
  [...list].sort((a, b) => (b.revenue || 0) - (a.revenue || 0))
    .forEach((i, idx) => itemRows.push([idx + 1, i.name, i.category || 'Uncategorized', Number(i.quantity) || 0, r2(i.revenue), pct(Number(i.revenue) || 0)]));
  itemRows.push(['', 'Total', '', totalQty, r2(totalRev), '100%']);
  return { itemRows, catRows };
}

// Item/category sales of a list of orders (billed orders only, like the Sales Summary). Order items
// store the category key (usually the id); `categories` (the restaurant's list) gives the name.
function itemSalesFromOrders(orders, categories) {
  const byKey = {};
  (categories || []).forEach(c => {
    if (!c) return;
    if (c.id != null) byKey[String(c.id).trim().toLowerCase()] = c.name || String(c.id);
    if (c.name) { const k = String(c.name).trim().toLowerCase(); if (!byKey[k]) byKey[k] = c.name; }
  });
  const catName = (key) => {
    if (!key) return 'Uncategorized';
    const hit = byKey[String(key).trim().toLowerCase()];
    if (hit) return hit;
    return String(key).toLowerCase() === 'custom' ? 'Custom Items' : String(key);
  };
  const m = {};
  (orders || []).forEach(o => {
    if (!['completed', 'paid', 'settled'].includes(o?.status)) return;
    (o.items || []).forEach(it => {
      const name = it?.name || it?.itemName;
      if (!name) return;
      const qty = Number(it.quantity) || 1;
      const cat = catName(it.subCategory || it.category);
      const key = `${name}\u0000${cat}`;
      if (!m[key]) m[key] = { name, category: cat, quantity: 0, revenue: 0 };
      m[key].quantity += qty;
      m[key].revenue += (Number(it.price) || 0) * qty;
    });
  });
  return Object.values(m);
}

// Role lists from Billing Settings are kept as the owner typed them ('Dosai Master') — compare
// case- and space-insensitively (same as the backend's roleInList).
const roleKey = (r) => String(r == null ? '' : r).trim().replace(/\s+/g, ' ').toLowerCase();
const roleInList = (list, role) => Array.isArray(list) && list.some(r => roleKey(r) === roleKey(role));

// A delivery order's address as one line (QR orders send text; other sources may send {street, city…})
const deliveryAddressText = (order) => {
  const a = order && order.deliveryAddress;
  if (!a) return '';
  if (typeof a === 'string') return a.trim();
  return [a.street || a.line1 || a.address, a.area, a.city, a.landmark].filter(Boolean).join(', ');
};
const isDeliveryOrder = (order) => String((order && order.orderType) || '').toLowerCase() === 'delivery';

const OrderHistory = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { formatCurrency, getCurrencySymbol, currencySettings } = useCurrency();
  const { isOnline } = useNetworkStatus();

  // View mode: 'orders' or 'summary' — persisted in URL
  const urlView = searchParams.get('view');
  const [activeView, setActiveView] = useState(urlView === 'summary' ? 'summary' : urlView === 'scheduled' ? 'scheduled' : urlView === 'bookings' ? 'bookings' : 'orders');

  // Sales Summary state
  const [summaryData, setSummaryData] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryPeriod, setSummaryPeriod] = useState('today');
  const [summaryCustomStart, setSummaryCustomStart] = useState('');
  const [summaryCustomEnd, setSummaryCustomEnd] = useState('');
  const [summarySortBy, setSummarySortBy] = useState('quantity');
  const [summarySortDir, setSummarySortDir] = useState('desc');
  const [summarySearch, setSummarySearch] = useState('');
  const [displaySummarySearch, setDisplaySummarySearch] = useState('');
  // Item-wise Sales: filter by menu category ('' = all) and show items or category totals
  const [summaryCategory, setSummaryCategory] = useState('');
  const [summaryGroupBy, setSummaryGroupBy] = useState('item');
  const summarySearchDebounceRef = useRef(null);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [displaySearchTerm, setDisplaySearchTerm] = useState('');
  const searchDebounceRef = useRef(null);
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [selectedOrderType, setSelectedOrderType] = useState('all');
  const [myOrdersOnly, setMyOrdersOnly] = useState(false);
  // Source filter: all | customer (QR / app / WhatsApp / delivery) | staff — + running customer-order count (MFC)
  const [originFilter, setOriginFilter] = useState('all');
  const [customerRunning, setCustomerRunning] = useState(0);
  // Staff who can't see all sales (server answers salesScope 'own'): "Mine" starts ON once; if they
  // untick it they see everyone's RUNNING orders (closed orders stay their own — enforced server-side).
  const [salesScopeOwn, setSalesScopeOwn] = useState(false);
  const mineAutoAppliedRef = useRef(false);
  useEffect(() => {
    if (!salesScopeOwn) return;
    setDateFilterMode(m => (m === 'today' ? m : 'today')); // server shows their shift whatever is picked
    setSummaryPeriod(p => (p === 'today' ? p : 'today'));
  }, [salesScopeOwn]);
  const [kraUnfiledOnly, setKraUnfiledOnly] = useState(false); // Kenya: show only orders not yet on KRA
  const [dateFilterMode, setDateFilterMode] = useState('today');
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [restaurantId, setRestaurantId] = useState(null);
  const tableLabel = useTableLabels(restaurantId); // "BAR" → "1 · BAR" (only tables with a number)
  const [restaurant, setRestaurant] = useState(null);
  // Admin → Billing Settings → reprintAfterBillRoles, read on its own: for some staff roles the
  // `restaurant` above is only { id, name } (no billingSettings), so a rule read from it never applies.
  const [reprintAfterBillRoles, setReprintAfterBillRoles] = useState(null);
  const [allowOrderDelete, setAllowOrderDelete] = useState(false);
  // KRA-aware bill printing (shared hook) — reprinting a completed bill on a Kenya eTIMS store
  // fiscalises + prints the fiscal receipt, same as the dashboard; elsewhere it prints plainly.
  const { printBill: printBillKra, KraPrompt } = useEtimsBillPrint();
  const [user, setUser] = useState(null);
  const [isMobile, setIsMobile] = useState(false);
  const [isMobileEmbed] = useState(() => typeof window !== 'undefined' && !!window.__DINEOPEN_MOBILE_EMBED__);
  const [isCompactView, setIsCompactView] = useState(false);
  const [currentLanguage, setCurrentLanguage] = useState('en');

  const [selectedPaymentStatus, setSelectedPaymentStatus] = useState('all');
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const [typeDropdownOpen, setTypeDropdownOpen] = useState(false);
  const [paymentStatusDropdownOpen, setPaymentStatusDropdownOpen] = useState(false);
  const [subRestaurants, setSubRestaurants] = useState([]);
  const [filterSubRestaurant, setFilterSubRestaurant] = useState('all');
  const [subRestaurantDropdownOpen, setSubRestaurantDropdownOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState(new Set());
  const [selectedOrderForModal, setSelectedOrderForModal] = useState(null);
  const [selectedOrderForInvoice, setSelectedOrderForInvoice] = useState(null);
  const [billingModalOrder, setBillingModalOrder] = useState(null);
  const [billingModalCart, setBillingModalCart] = useState([]);
  const [billingModalPaymentMethod, setBillingModalPaymentMethod] = useState('cash');
  const [billingModalPaymentReference, setBillingModalPaymentReference] = useState(''); // M-Pesa transaction code
  const [billingModalProcessing, setBillingModalProcessing] = useState(false);
  const [billingOrderSuccess, setBillingOrderSuccess] = useState(null);
  const [billingCustomerName, setBillingCustomerName] = useState('');
  const [billingCustomerMobile, setBillingCustomerMobile] = useState('');
  const [billingTableNumber, setBillingTableNumber] = useState('');
  const [markPaidOrderId, setMarkPaidOrderId] = useState(null);
  const [statementFor, setStatementFor] = useState(null); // { id, name, phone } — customer statement from a due order
  const [markPaidSubmitting, setMarkPaidSubmitting] = useState(false);

  // Bookings tab state
  const [bookingsData, setBookingsData] = useState([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsFilters, setBookingsFilters] = useState({ type: '', status: '', startDate: '', endDate: '', search: '' });
  const [bookingsDetailOpen, setBookingsDetailOpen] = useState(false);
  const [bookingsSelectedBooking, setBookingsSelectedBooking] = useState(null);
  const [bookingsFormOpen, setBookingsFormOpen] = useState(false);
  const [bookingsEditingBooking, setBookingsEditingBooking] = useState(null);
  const [bookingSettings, setBookingSettings] = useState({ enableCatering: true, enableAdvanceOrder: true, enableVenueBooking: true });
  const [bookingVenues, setBookingVenues] = useState([]);
  const [deleteConfirmOrderId, setDeleteConfirmOrderId] = useState(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteSuccess, setDeleteSuccess] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  // Cancel order modal state
  const [cancelModalOrderId, setCancelModalOrderId] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState(null);
  // Refund modal state
  const [refundModalOrder, setRefundModalOrder] = useState(null);
  // Partial refund: how many of each order line the customer handed back (goes back to stock).
  const [refundReturnQty, setRefundReturnQty] = useState({});
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundRfdRsnCd, setRefundRfdRsnCd] = useState('06'); // KRA §4.16 credit-note reason (Kenya eTIMS)
  const [refundType, setRefundType] = useState('full'); // 'full' or 'partial'
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState(null);
  // KRA eTIMS resend (per-order "send/resend to KRA") — tracks which order is currently sending.
  const [resendingKraId, setResendingKraId] = useState(null);
  // Scroll-aware collapsing header
  const [isScrolled, setIsScrolled] = useState(false);
  // Edit Completed Order state
  const [editCompletedOrder, setEditCompletedOrder] = useState(null);
  const [editCompletedForm, setEditCompletedForm] = useState({});
  const [editCompletedSaving, setEditCompletedSaving] = useState(false);
  const [editCompletedHistory, setEditCompletedHistory] = useState([]);
  const [canEditCompletedOrders, setCanEditCompletedOrders] = useState(false);
  // Edit Completed Order Items state (full item editing)
  const [editItemsOrder, setEditItemsOrder] = useState(null);
  const [editReasonModal, setEditReasonModal] = useState(null); // order object when showing reason prompt
  const [editReason, setEditReason] = useState('');
  const [pinModal, setPinModal] = useState(null); // order object when showing PIN prompt
  const [pinCode, setPinCode] = useState('');
  const [pinError, setPinError] = useState('');
  const [requirePin, setRequirePin] = useState(false);
  // Completed-order-edit approval method: 'pin' (shared PIN) or 'otp' (WhatsApp/email code to a manager)
  const [editApprovalMethod, setEditApprovalMethod] = useState('pin');
  const [otpModal, setOtpModal] = useState(null); // order object when showing the OTP prompt
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [otpSentInfo, setOtpSentInfo] = useState('');
  const [printSettings, setPrintSettings] = useState(null);
  const [upiSettings, setUpiSettings] = useState({});
  const [whatsappConnected, setWhatsappConnected] = useState(false);
  const [printingOrderId, setPrintingOrderId] = useState(null);
  const [printDropdownOrderId, setPrintDropdownOrderId] = useState(null);
  const [printSuccess, setPrintSuccess] = useState(null);
  const [analyticsStats, setAnalyticsStats] = useState(null);
  const [taxSettings, setTaxSettings] = useState(null);
  // Menu items & multi-tier pricing for billing modal
  const [menuItemsRaw, setMenuItems] = useState([]);
  // Menu timings: items outside their hours show as unavailable (display copy — never saved back)
  const menuItems = useTimedMenu(menuItemsRaw, restaurant);

  const [multiPricingEnabled, setMultiPricingEnabled] = useState(false);
  const [pricingRules, setPricingRules] = useState([]);
  const [activePricingRuleId, setActivePricingRuleId] = useState(null);

  // Scheduled orders state
  const [scheduledOrders, setScheduledOrders] = useState([]);
  const [scheduledLoading, setScheduledLoading] = useState(false);
  const [scheduledViewMode, setScheduledViewMode] = useState('list'); // 'list' or 'calendar'
  const [scheduledDateFilter, setScheduledDateFilter] = useState('upcoming'); // 'upcoming', 'today', 'thisWeek', 'thisMonth', 'all', 'past'

  // Staff reassignment state
  const [historyStaffList, setHistoryStaffList] = useState([]);
  const [historyStaffQuery, setHistoryStaffQuery] = useState('');
  const [displayStaffQuery, setDisplayStaffQuery] = useState('');
  const staffQueryDebounceRef = useRef(null);
  const [historyStaffDropdownOpen, setHistoryStaffDropdownOpen] = useState(false);
  const [historyStaffFetched, setHistoryStaffFetched] = useState(false);
  const [editingStaffOrderId, setEditingStaffOrderId] = useState(null);
  const [reassigningStaff, setReassigningStaff] = useState(false);

  const fetchHistoryStaffList = async () => {
    if (historyStaffFetched || !restaurantId) return;
    setHistoryStaffFetched(true);
    try {
      const res = await apiClient.getWaiters(restaurantId);
      setHistoryStaffList(res.waiters || []);
    } catch { setHistoryStaffFetched(false); }
  };

  const filteredHistoryStaff = useMemo(() => historyStaffList.filter(s =>
    !historyStaffQuery || s.name?.toLowerCase().includes(historyStaffQuery.toLowerCase())
  ), [historyStaffList, historyStaffQuery]);

  const handleReassignStaff = async (order, staffData) => {
    setReassigningStaff(true);
    try {
      await apiClient.updateOrder(order.id, { assignedStaff: staffData, restaurantId });
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, assignedStaff: staffData } : o));
      if (selectedOrderForModal?.id === order.id) {
        setSelectedOrderForModal(prev => ({ ...prev, assignedStaff: staffData }));
      }
    } catch (e) {
      console.error('Failed to reassign staff:', e);
    } finally {
      setReassigningStaff(false);
      setEditingStaffOrderId(null);
      setHistoryStaffQuery('');
      setDisplayStaffQuery('');
      setHistoryStaffDropdownOpen(false);
    }
  };

  useEffect(() => {
    if (!printDropdownOrderId) return;
    const handler = () => setPrintDropdownOrderId(null);
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [printDropdownOrderId]);

  useEffect(() => {
    // Initialize language
    setCurrentLanguage(getCurrentLanguage());

    const handleLanguageChange = (e) => {
      setCurrentLanguage(e.detail.language);
    };

    window.addEventListener('languageChanged', handleLanguageChange);
    return () => window.removeEventListener('languageChanged', handleLanguageChange);
  }, []);

  useEffect(() => {
    // Electron is always a desktop POS terminal — never use mobile layout
    if (typeof window !== 'undefined' && window.electronAPI) {
      setIsMobile(false);
      return;
    }
    const checkMobile = () => setIsMobile(window.innerWidth <= 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (!event.target.closest('.custom-dropdown')) {
        setStatusDropdownOpen(false);
        setTypeDropdownOpen(false);
        setSubRestaurantDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);
  const [limit] = useState(isCompactView ? 20 : 10);
  const [exporting, setExporting] = useState(false);

  const toggleOrderExpansion = (orderId) => {
    const newExpanded = new Set(expandedOrders);
    if (newExpanded.has(orderId)) newExpanded.delete(orderId);
    else newExpanded.add(orderId);
    setExpandedOrders(newExpanded);
  };

  const copyToClipboard = async (text) => {
    try { await navigator.clipboard.writeText(text); } catch (err) { console.error('Failed to copy text: ', err); }
  };

  // Timestamps arrive as a Firestore/PG object ({_seconds,_nanoseconds} or .toDate()), an ISO
  // string, a number, or a Date. new Date({_seconds}) yields "Invalid Date" — this parses every
  // shape to a valid Date (or null). Used for scheduledFor so scheduled dates never break.
  const parseTs = (v) => {
    if (!v) return null;
    if (typeof v.toDate === 'function') { const d = v.toDate(); return isNaN(d?.getTime?.()) ? null : d; }
    if (v._seconds != null) return new Date(v._seconds * 1000);
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  };

  const formatDate = (date, compact = false) => {
    if (!date) return 'N/A';
    try {
      let d;
      if (date.toDate && typeof date.toDate === 'function') d = date.toDate();
      else if (date._seconds) d = new Date(date._seconds * 1000);
      else if (date instanceof Date) d = date;
      else if (typeof date === 'string' || typeof date === 'number') d = new Date(date);
      else return 'N/A';
      
      if (isNaN(d.getTime())) return 'N/A';
      
      const locale = currentLanguage === 'hi' ? 'hi-IN' : 'en-IN';
      // Render in the RESTAURANT's timezone when configured, so order times read the same
      // no matter where the viewer signs in from (e.g. an owner abroad sees the restaurant's
      // local time, not their device time). Falls back to the device timezone when unset.
      const tz = restaurant?.posSettings?.timezone || undefined;
      const tzOpt = tz ? { timeZone: tz } : {};

      if (compact) {
        const now = new Date();
        const dayOf = (x) => tz ? x.toLocaleDateString('en-CA', { timeZone: tz }) : x.toDateString();
        const isToday = dayOf(d) === dayOf(now);
        return isToday
          ? d.toLocaleString(locale, { hour: '2-digit', minute: '2-digit', hour12: true, ...tzOpt })
          : d.toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, ...tzOpt });
      }
      return d.toLocaleString(locale, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, ...tzOpt });
    } catch (error) {
      console.error('Date formatting error:', error);
      return 'N/A';
    }
  };

  /** Maps status string to display label (for "Deleted (was: X)" and similar). */
  const getStatusDisplayLabel = (s) => {
    if (!s) return t('orderHistory.unknown') || 'Unknown';
    const map = { completed: t('orderHistory.status.completed'), confirmed: t('orderHistory.status.confirmed'), pending: t('orderHistory.status.pending'), cancelled: t('orderHistory.status.cancelled'), deleted: t('orderHistory.status.deleted'), refunded: 'Refunded', awaiting_approval: 'Awaiting approval', pending_payment: 'Pending payment' };
    return map[s] || (s.charAt(0).toUpperCase() + s.slice(1));
  };

  const getStatusStyle = (status, orderFlow, lastStatus, order) => {
    if (order?._isOffline) return { bg: '#fef3c7', text: '#92400e', border: '#fde68a', label: `${t('orderHistory.pendingSync')} (${order.syncStatus || 'queued'})` };
    // syncSource === 'offline' orders now show their real status — separate "Offline" chip is added in the UI
    if (orderFlow?.isDirectBilling && order?.paymentStatus === 'due') {
      return { bg: '#fee2e2', text: '#dc2626', border: '#fca5a5', label: 'Due (Udhar)' };
    }
    if (orderFlow?.isDirectBilling && (order?.paymentStatus === 'partial' || order?.outstandingAmount > 0)) {
      return { bg: '#fef3c7', text: '#92400e', border: '#fde68a', label: t('orderHistory.partialPayment') };
    }
    if (orderFlow?.isDirectBilling) return { bg: '#dcfce7', text: '#166534', border: '#86efac', label: t('orderHistory.billingCompleted') };
    if (orderFlow?.isKitchenOrder) return { bg: '#dbeafe', text: '#1e40af', border: '#93c5fd', label: t('orderHistory.kitchen') };
    if (status === 'completed') {
      const label = order?.editCount > 0 ? `${t('orderHistory.status.completed')} (Revised #${order.editCount})` : t('orderHistory.status.completed');
      return { bg: '#dcfce7', text: '#166534', border: '#86efac', label };
    }
    if (status === 'confirmed') return { bg: '#dbeafe', text: '#1e40af', border: '#93c5fd', label: t('orderHistory.status.confirmed') };
    if (status === 'pending') return { bg: '#fef3c7', text: '#92400e', border: '#fde68a', label: t('orderHistory.status.pending') };
    if (status === 'awaiting_approval') return { bg: '#fff7ed', text: '#c2410c', border: '#fdba74', label: 'Awaiting approval' };
    if (status === 'pending_payment') return { bg: '#eff6ff', text: '#1d4ed8', border: '#93c5fd', label: 'Pending payment' };
    if (status === 'cancelled' && order?.approval?.state === 'rejected') {
      return { bg: '#fee2e2', text: '#991b1b', border: '#fecaca', label: order.approval.autoRejected ? 'Rejected (timed out)' : 'Rejected' };
    }
    if (status === 'cancelled') return { bg: '#fee2e2', text: '#991b1b', border: '#fecaca', label: t('orderHistory.status.cancelled') };
    if (status === 'refunded') return { bg: '#fef3c7', text: '#92400e', border: '#fde68a', label: 'Refunded' };
    if (status === 'deleted') {
      const wasLabel = lastStatus ? getStatusDisplayLabel(lastStatus) : null;
      const label = wasLabel ? `${t('orderHistory.status.deleted')} (was: ${wasLabel})` : t('orderHistory.status.deleted');
      return { bg: '#f3f4f6', text: '#6b7280', border: '#d1d5db', label };
    }
    const capitalizeStatus = status ? status.charAt(0).toUpperCase() + status.slice(1) : (t('orderHistory.unknown') || 'Unknown');
    return { bg: '#f3f4f6', text: '#374151', border: '#d1d5db', label: capitalizeStatus };
  };

  /** Returns a small chip config for order source: Staff, Online order (public page), or Dine App. Place near status chip. */
  const getOrderSourceChip = (order) => {
    const src = order.orderSource;
    // Server's origin (utils/orderOrigin) — one rule for chip, filter and "Mine"
    if (order.origin === 'qr' && src !== 'online_order') return { label: 'Online order', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    if (order.origin === 'whatsapp') return { label: 'WhatsApp', className: 'bg-green-50 text-green-700 border-green-200' };
    if (order.origin === 'kiosk' || src === 'kiosk') return { label: order.staffInfo?.waiterName || 'Kiosk', className: 'bg-violet-50 text-violet-700 border-violet-200' };
    const staff = order.staffInfo;
    const notes = [order.notes, staff?.kitchenNotes].filter(Boolean).join(' ').toLowerCase();
    const looksLikePublicOnline = staff?.waiterName === 'Customer Self-Order' && (notes.includes('public online') || notes.includes('online order'));
    const isStaff = staff && (
      staff.waiterId ||
      staff.id ||
      (staff.waiterName && staff.waiterName !== 'Customer Self-Order') ||
      (staff.name && staff.name !== 'Customer Self-Order')
    );
    if (isStaff) {
      const rawName = staff.waiterName || staff.name || null;
      const genericNames = ['Customer Self-Order', 'Staff Member', 'Staff', 'staff', 'Restaurant Owner'];
      const hasRealName = rawName && !genericNames.includes(rawName);
      const phone = staff.phone || null;
      const loginId = staff.loginId || null;
      const staffId = staff.waiterId || staff.id || staff.userId || null;
      const display = hasRealName ? rawName : (phone || loginId || (staffId ? staffId.slice(-6) : null));
      return { label: display, className: 'bg-slate-100 text-slate-700 border-slate-300' };
    }
    // Explicit source or inferred from notes (legacy orders from public online page)
    if (src === 'online_order' || looksLikePublicOnline) return { label: 'Online order', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
    if (src === 'crave_app' || src === 'customer_app') return { label: 'Dine App', className: 'bg-pink-50 text-pink-700 border-pink-200' };
    if (src === 'talabat') return { label: 'Talabat', className: 'bg-orange-50 text-orange-700 border-orange-200' };
    if (src === 'deliveroo') return { label: 'Deliveroo', className: 'bg-teal-50 text-teal-700 border-teal-200' };
    if (src === 'noon_food') return { label: 'Noon Food', className: 'bg-yellow-50 text-yellow-700 border-yellow-200' };
    if (src === 'careem') return { label: 'Careem', className: 'bg-green-50 text-green-700 border-green-200' };
    return null;
  };

  // Date filter options
  const dateFilterOptions = [
    { value: 'today', label: 'Today' },
    { value: 'yesterday', label: 'Yesterday' },
    { value: 'last7days', label: 'Last 7 Days' },
    { value: 'last30days', label: 'Last 30 Days' },
    { value: 'custom', label: 'Custom' },
  ];

  // Payment method options
  const paymentMethodOptions = [
    { value: 'all', label: 'All Payments' },
    { value: 'cash', label: 'Cash', icon: '💵' },
    { value: 'upi', label: 'UPI', icon: '📱' },
    { value: 'card', label: 'Card', icon: '💳' },
    { value: 'online', label: 'Online', icon: '🌐' },
    { value: 'other', label: 'Other', icon: '📋' },
  ];

  // Convert dateFilterMode to API params
  const getDateRange = useCallback(() => {
    const now = new Date();
    // Business-day-aware boundaries: the "day" starts at businessDayStartHour (e.g. 3 AM) so
    // late-night orders count to the correct business day — consistent with the Today filter
    // (which the backend already computes from the same dayStart). Hour 0 = calendar day (unchanged).
    const bdh = (apiClient.getBusinessDayStartHour ? apiClient.getBusinessDayStartHour() : 0) || 0;
    // Compute the business-day boundary in the RESTAURANT's timezone when configured, so a
    // viewer in a different timezone (e.g. owner abroad) still gets the restaurant's local
    // day for Yesterday/7D/30D/custom. Falls back to the device timezone when unset (unchanged).
    const rtz = restaurant?.posSettings?.timezone || null;
    const rOff = rtz ? apiClient._computeIanaOffset(rtz) : null;   // getTimezoneOffset() convention (e.g. -330 for IST)
    let todayStart;
    if (rtz) {
      const wall = new Date(now.getTime() - rOff * 60000);         // restaurant local wall-clock held in UTC fields
      const wallHour = wall.getUTCHours();
      wall.setUTCHours(bdh, 0, 0, 0);
      if (wallHour < bdh) wall.setUTCDate(wall.getUTCDate() - 1);
      todayStart = new Date(wall.getTime() + rOff * 60000);        // back to the real UTC instant
    } else {
      todayStart = new Date(now); todayStart.setHours(bdh, 0, 0, 0);
      if (now.getHours() < bdh) todayStart.setDate(todayStart.getDate() - 1);
    }
    const todayEnd = new Date(todayStart); todayEnd.setDate(todayEnd.getDate() + 1); todayEnd.setTime(todayEnd.getTime() - 1);

    switch (dateFilterMode) {
      case 'today':
        return { todayOnly: true };
      case 'yesterday': {
        const ys = new Date(todayStart); ys.setDate(ys.getDate() - 1);
        const ye = new Date(todayStart.getTime() - 1);   // end of business-yesterday = business-today start - 1ms
        return { startDate: ys.toISOString(), endDate: ye.toISOString() };
      }
      case 'last7days': {
        const s = new Date(todayStart); s.setDate(s.getDate() - 6);
        return { startDate: s.toISOString(), endDate: todayEnd.toISOString() };
      }
      case 'last30days': {
        const s = new Date(todayStart); s.setDate(s.getDate() - 29);
        return { startDate: s.toISOString(), endDate: todayEnd.toISOString() };
      }
      case 'custom':
        if (customStartDate && customEndDate) {
          // Interpret the picked calendar dates as boundaries in the RESTAURANT's timezone
          // (when set) so a remote viewer's custom range still matches the restaurant's day.
          // `new Date('2026-07-25')` alone parses as UTC midnight — shifting the range by the
          // tz offset — so we build the instants explicitly.
          if (rtz) {
            const s = new Date(Date.parse(customStartDate + 'T00:00:00.000Z') + rOff * 60000);
            const e = new Date(Date.parse(customEndDate + 'T23:59:59.999Z') + rOff * 60000);
            return { startDate: s.toISOString(), endDate: e.toISOString() };
          }
          return { startDate: new Date(customStartDate + 'T00:00:00.000').toISOString(), endDate: new Date(customEndDate + 'T23:59:59.999').toISOString() };
        }
        return { todayOnly: true };
      default:
        return { todayOnly: true };
    }
  }, [dateFilterMode, customStartDate, customEndDate, restaurant]);

  // Check if any non-default filters are active
  const hasActiveFilters = selectedStatus !== 'all' || selectedOrderType !== 'all' || selectedPaymentMethod !== 'all' || selectedPaymentStatus !== 'all' || filterSubRestaurant !== 'all' || dateFilterMode !== 'today' || myOrdersOnly || originFilter !== 'all' || searchTerm.trim();

  const activeFilterCount = [
    selectedStatus !== 'all',
    selectedOrderType !== 'all',
    selectedPaymentMethod !== 'all',
    selectedPaymentStatus !== 'all',
    filterSubRestaurant !== 'all',
    dateFilterMode !== 'today',
    myOrdersOnly,
    originFilter !== 'all',
  ].filter(Boolean).length;

  // Reset all filters to defaults
  const resetAllFilters = useCallback(() => {
    setSelectedStatus('all');
    setSelectedOrderType('all');
    setSelectedPaymentMethod('all');
    setSelectedPaymentStatus('all');
    setFilterSubRestaurant('all');
    setDateFilterMode('today');
    setMyOrdersOnly(false);
    setOriginFilter('all');
    setSearchTerm('');
    setDisplaySearchTerm('');
    setCustomStartDate('');
    setCustomEndDate('');
  }, []);

  const fetchOrders = useCallback(async (useCache = true) => {
    if (!restaurantId) return;

    // Create cache key based on filters
    const cacheKey = `${currentPage}_${selectedStatus}_${selectedOrderType}_${myOrdersOnly}_${originFilter}_${dateFilterMode}_${selectedPaymentMethod}_${selectedPaymentStatus}_${searchTerm.trim()}_${customStartDate}_${customEndDate}`;
    
    // Check for cached data first
    if (useCache) {
      const cachedData = getCachedOrderHistoryData(restaurantId, cacheKey);
      if (cachedData) {
        console.log('⚡ Loading cached order history instantly...');
        setOrders(cachedData.orders || []);
        setTotalPages(cachedData.totalPages || 1);
        setTotalOrders(cachedData.totalOrders || 0);
        setLoading(false);
        
        // Show background loading
        setBackgroundLoading(true);
        window.dispatchEvent(new CustomEvent('orderhistoryBackgroundLoading', { detail: { loading: true } }));
      } else {
        setLoading(true);
      }
    } else {
      setLoading(true);
    }
    
    try {
      setError(null);
      const dateRange = getDateRange();
      const filters = {
        page: currentPage,
        limit: limit,
        status: selectedStatus !== 'all' ? selectedStatus : undefined,
        orderType: selectedOrderType !== 'all' && selectedOrderType !== 'scheduled' ? selectedOrderType : undefined,
        ...(selectedOrderType === 'scheduled' ? { isScheduled: 'true' } : {}),
        paymentMethod: selectedPaymentMethod !== 'all' ? selectedPaymentMethod : undefined,
        paymentStatus: selectedPaymentStatus !== 'all' ? selectedPaymentStatus : undefined,
        myOrdersOnly: myOrdersOnly ? user?.id : undefined,
        origin: originFilter !== 'all' ? originFilter : undefined,
        search: searchTerm.trim() || undefined,
        ...dateRange
      };
      const response = await apiClient.getOrders(restaurantId, filters);
      // Running customer orders (badge on "Customer orders"): the server sends the count with filtered
      // lists; otherwise ask for it (1 row) — never blocks the page.
      if (typeof response.customerRunning === 'number') setCustomerRunning(response.customerRunning);
      else apiClient.getOrders(restaurantId, { page: 1, limit: 1, origin: 'customer', ...dateRange })
        .then(r => { if (typeof r?.customerRunning === 'number') setCustomerRunning(r.customerRunning); }).catch(() => {});
      let filteredOrders = response.orders || [];
      // Own-sales users (e.g. cashiers): the server already limits billed orders to their own and shows
      // every running order — "Mine" is NOT ticked for them any more (it hid customers' QR orders, MFC).
      if (response.salesScope === 'own') setSalesScopeOwn(true);

      filteredOrders.sort((a, b) => {
        let dateA = a.createdAt?.toDate ? a.createdAt.toDate() : (a.createdAt?._seconds ? new Date(a.createdAt._seconds * 1000) : new Date(a.createdAt));
        let dateB = b.createdAt?.toDate ? b.createdAt.toDate() : (b.createdAt?._seconds ? new Date(b.createdAt._seconds * 1000) : new Date(b.createdAt));
        return dateB - dateA;
      });

      // Merge any pending offline orders from IndexedDB so they show immediately
      const mergedOrders = await mergeOfflineOrderHistory(filteredOrders, restaurantId);
      setOrders(mergedOrders);
      setTotalPages(response.pagination?.totalPages || 1);
      setTotalOrders((response.pagination?.totalOrders || filteredOrders.length) + (mergedOrders.length - filteredOrders.length));

      // Fetch analytics stats for stat cards (server-side, consistent with HQ page)
      try {
        const analyticsOptions = {};
        if (dateRange.startDate) analyticsOptions.startDate = dateRange.startDate;
        if (dateRange.endDate) analyticsOptions.endDate = dateRange.endDate;
        const analyticsPeriod = dateRange.todayOnly ? 'today' : 'custom';
        const analyticsResponse = await apiClient.getAnalytics(restaurantId, analyticsPeriod, analyticsOptions);
        if (analyticsResponse?.success && analyticsResponse?.analytics) {
          setAnalyticsStats(analyticsResponse.analytics);
          if (analyticsResponse.scope === 'own') setSalesScopeOwn(true);
        }
      } catch (analyticsErr) {
        console.error('Analytics stats fetch error (non-blocking):', analyticsErr);
      }

      // Cache the data
      const dataToCache = {
        orders: filteredOrders,
        totalPages: response.pagination?.totalPages || 1,
        totalOrders: response.pagination?.totalOrders || filteredOrders.length
      };
      setCachedOrderHistoryData(restaurantId, dataToCache, cacheKey);
      // Also persist to IndexedDB for offline access
      setCachedData(`orders_${restaurantId}_${cacheKey}`, dataToCache).catch(() => {});
      console.log('✅ Order history data cached');

    } catch (error) {
      console.error('Error fetching orders:', error);
      // Try IndexedDB fallback when offline, always merge offline orders
      try {
        const idbCached = await Promise.race([
          getCachedData(`orders_${restaurantId}_${cacheKey}`),
          new Promise((_, reject) => setTimeout(() => reject(new Error('IDB timeout')), 3000))
        ]);
        const cachedOrders = idbCached?.orders || [];
        const mergedOrders = await mergeOfflineOrderHistory(cachedOrders, restaurantId);
        if (mergedOrders.length > 0) {
          setOrders(mergedOrders);
          setTotalPages(idbCached?.totalPages || 1);
          setTotalOrders(mergedOrders.length);
          console.log('📦 Loaded order history from cache + offline orders');
        } else {
          setError(t('common.error'));
          setOrders([]);
        }
      } catch (idbErr) {
        setError(t('common.error'));
        setOrders([]);
      }
    } finally {
      setLoading(false);
      setBackgroundLoading(false);
      window.dispatchEvent(new CustomEvent('orderhistoryBackgroundLoading', { detail: { loading: false } }));
    }
  }, [restaurantId, currentPage, limit, selectedStatus, selectedOrderType, myOrdersOnly, originFilter, searchTerm, dateFilterMode, selectedPaymentMethod, selectedPaymentStatus, customStartDate, customEndDate, user?.id, getDateRange]);

  useEffect(() => {
    const loadUserAndRestaurant = async () => {
      try {
        const token = localStorage.getItem('authToken');
        const userData = JSON.parse(localStorage.getItem('user') || '{}');

        if (!token || !userData.id) {
          // Skip login redirect in mobile embed — auth is injected via WebView
          if (window.__DINEOPEN_MOBILE_EMBED__) return;
          console.log('❌ OrderHistory: No auth token or user, redirecting to login');
          router.push('/login');
          return;
        }

        console.log('👤 OrderHistory: User loaded:', userData.role);
        setUser(userData);

        // Try multiple sources for restaurant ID (in order of priority)
        let finalRestaurantId = null;
        let finalRestaurant = null;

        // 1. For staff members (not owners) - use assigned restaurant from user data
        if (userData.restaurantId && ['waiter', 'manager', 'employee', 'cashier'].includes(userData.role)) {
          finalRestaurantId = userData.restaurantId;
          // The FULL restaurant: billing here reads its billingSettings (round-off, service charge…) and
          // bills print its GSTIN / address. Only { id, name } was kept → staff bills from Order History
          // had no round-off and no GSTIN (Anna's Coconut Chutney 29 Oct: ₹199.50 bill, pre-bill without
          // GSTIN). Same sources as the POS: restaurant list → this restaurant → the copy on this device.
          const rid = userData.restaurantId;
          try { const res = await apiClient.getRestaurants(); finalRestaurant = (res?.restaurants || []).find(r => r.id === rid) || null; } catch (_) { /* offline → below */ }
          if (!finalRestaurant) {
            try { const one = await apiClient.getRestaurant(rid); const r = one?.restaurant || one; if (r && (r.id || r.name)) finalRestaurant = { ...r, id: r.id || rid }; } catch (_) { /* below */ }
          }
          if (!finalRestaurant) {
            try { const saved = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null'); if (saved && saved.id === rid) finalRestaurant = saved; } catch (_) { /* below */ }
          }
          if (!finalRestaurant) finalRestaurant = { id: rid, name: userData.restaurant?.name || 'Restaurant' };
          console.log('👨‍💼 OrderHistory: Using staff assigned restaurant:', finalRestaurantId);
        }
        // 2. For owners - fetch restaurants from API (includes defaultRestaurantId from BE)
        else {
          try {
            const restaurantsResponse = await apiClient.getRestaurants();
            if (restaurantsResponse.restaurants && restaurantsResponse.restaurants.length > 0) {
              const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
              const defaultId = restaurantsResponse.defaultRestaurantId;

              // Priority: localStorage > BE default > first restaurant
              const resolved = restaurantsResponse.restaurants.find(r => r.id === savedRestaurantId) ||
                              (defaultId ? restaurantsResponse.restaurants.find(r => r.id === defaultId) : null) ||
                              restaurantsResponse.restaurants[0];

              finalRestaurantId = resolved.id;
              finalRestaurant = resolved;
              console.log('✅ OrderHistory: Using restaurant:', finalRestaurantId, resolved.name);

              // Sync localStorage
              localStorage.setItem('selectedRestaurantId', finalRestaurantId);
              localStorage.setItem('selectedRestaurant', JSON.stringify(finalRestaurant));
            } else {
              console.warn('⚠️ OrderHistory: No restaurants found in API response');
            }
          } catch (error) {
            // Fallback to localStorage if API fails
            const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
            const savedRestaurant = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
            if (savedRestaurantId && savedRestaurant) {
              finalRestaurantId = savedRestaurantId;
              finalRestaurant = savedRestaurant;
              console.log('💾 OrderHistory: API failed, using localStorage:', finalRestaurantId);
            }
            console.error('❌ OrderHistory: Error fetching restaurants:', error);
          }
        }

        if (finalRestaurantId) {
          console.log('✅ OrderHistory: Restaurant set successfully:', finalRestaurantId);
          setRestaurantId(finalRestaurantId);
          setRestaurant(finalRestaurant);
          setAllowOrderDelete(finalRestaurant?.orderSettings?.allowOrderDelete === true);
        } else {
          console.error('❌ OrderHistory: No restaurant ID available');
          setError('No restaurant found. Please contact support.');
          setLoading(false);
        }
      } catch (error) {
        console.error('❌ OrderHistory: Error in loadUserAndRestaurant:', error);
        setError('Failed to load user data');
        setLoading(false);
      }
    };

    loadUserAndRestaurant();
  }, [router]);

  useEffect(() => { if (restaurantId) fetchOrders(true); }, [fetchOrders, restaurantId]);

  useEffect(() => {
    if (!restaurantId) return;
    let alive = true;
    const pick = (bs) => { if (alive) setReprintAfterBillRoles(Array.isArray(bs?.reprintAfterBillRoles) ? bs.reprintAfterBillRoles : []); };
    // Another outlet's rule must never carry over: start from this outlet's own data (or none).
    const saved = (() => { try { const x = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null'); return x?.id === restaurantId ? x.billingSettings : null; } catch { return null; } })();
    pick((restaurant?.id === restaurantId && restaurant?.billingSettings) || saved);
    apiClient.getRestaurants()
      .then((res) => { const r = (res?.restaurants || []).find(x => x.id === restaurantId); if (r) pick(r.billingSettings || {}); })
      .catch(() => {});
    return () => { alive = false; };
  }, [restaurantId, restaurant]);

  // Fetch print settings when restaurantId is available
  useEffect(() => {
    if (!restaurantId) return;
    const fetchPrintSettings = async () => {
      try {
        const response = await apiClient.getPrintSettings(restaurantId);
        if (response?.printSettings) {
          setPrintSettings(response.printSettings);
          console.log('📨 Print settings loaded:', response.printSettings);
        }
      } catch (error) {
        console.log('Print settings not available, will use browser print:', error.message);
        setPrintSettings(null);
      }
    };
    fetchPrintSettings();
  }, [restaurantId]);

  // Check if user has edit-completed-orders permission + PIN requirement
  useEffect(() => {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      const role = (user.role || '').toLowerCase();
      if (role === 'owner' || role === 'admin') {
        setCanEditCompletedOrders(true);
      } else if (user.allowEditCompletedOrders) {
        setCanEditCompletedOrders(true);
      } else {
        // Fetch fresh user data to check permission
        apiClient.getUserProfile?.().then(res => {
          if (res?.user?.allowEditCompletedOrders) {
            setCanEditCompletedOrders(true);
          }
        }).catch(() => {});
      }
    } catch {}
    // Check PIN requirement + approval method from restaurant posSettings. Re-read on
    // 'restaurantChanged' so saving the method in Admin (or switching outlets) reflects
    // here without a hard reload — keeps the edit modal's prompt (PIN vs OTP) in sync.
    const readEditApproval = () => {
      try {
        const savedRestaurant = JSON.parse(localStorage.getItem('selectedRestaurant') || '{}');
        const ps = savedRestaurant?.posSettings || {};
        setRequirePin(!!ps.requirePinForCompletedOrderEdit);
        setEditApprovalMethod(ps.completedOrderEditApprovalMethod || 'pin');
      } catch {}
    };
    readEditApproval();
    window.addEventListener('restaurantChanged', readEditApproval);
    return () => window.removeEventListener('restaurantChanged', readEditApproval);
  }, []);

  // Fetch tax settings for billing modal
  useEffect(() => {
    if (!restaurantId) return;
    const loadTaxSettings = async () => {
      // Same localStorage cache the dashboard writes (dine_tax_<rid>) — instant, and a fallback
      // if the API call fails, so the billing modal never computes a bill without tax.
      const cacheKey = `dine_tax_${restaurantId}`;
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const { data } = JSON.parse(cached);
          if (data) setTaxSettings(data);
        }
      } catch (_) {}
      try {
        const response = await apiClient.getTaxSettings(restaurantId);
        if (response?.success && response.taxSettings) {
          setTaxSettings(response.taxSettings);
          try { localStorage.setItem(cacheKey, JSON.stringify({ data: response.taxSettings, timestamp: Date.now() })); } catch (_) {}
        }
      } catch (e) {
        console.log('Tax settings load error:', e.message);
      }
    };
    loadTaxSettings();
  }, [restaurantId]);

  // Fetch UPI settings from customer app settings
  useEffect(() => {
    if (!restaurantId) return;
    const loadUpiSettings = async () => {
      try {
        const csRes = await apiClient.getCustomerAppSettings(restaurantId);
        if (csRes?.paymentSettings) setUpiSettings(csRes.paymentSettings);
        else setUpiSettings({});
      } catch (e) {
        console.log('Customer app settings fetch error:', e);
        setUpiSettings({});
      }
    };
    loadUpiSettings();
  }, [restaurantId]);

  // Load menu items & pricing rules for billing modal (multi-tier pricing support)
  useEffect(() => {
    if (!restaurantId) return;
    const loadMenuAndPricing = async () => {
      try {
        const [menuRes, pricingRes] = await Promise.all([
          apiClient.getMenu(restaurantId),
          apiClient.getPricingSettings(restaurantId).catch(() => null),
        ]);
        setMenuItems(menuRes?.menuItems || []);
        const mp = pricingRes?.settings?.multiPricing;
        if (mp?.enabled) {
          setMultiPricingEnabled(true);
          setPricingRules((mp.rules || []).filter(r => r.isActive));
        } else {
          setMultiPricingEnabled(false);
          setPricingRules([]);
        }
      } catch (e) {
        console.log('Menu/pricing load for billing:', e.message);
      }
    };
    loadMenuAndPricing();
  }, [restaurantId]);

  // Fetch WhatsApp connection status
  useEffect(() => {
    if (!restaurantId) return;
    const loadWa = async () => {
      try {
        const waRes = await apiClient.getWhatsAppSettings(restaurantId);
        setWhatsappConnected(waRes?.connected || false);
      } catch { setWhatsappConnected(false); }
    };
    loadWa();
  }, [restaurantId]);

  // Fetch sub-restaurants when restaurantId changes
  useEffect(() => {
    if (!restaurantId) return;
    const fetchSubRestaurants = async () => {
      try {
        const response = await apiClient.getSubRestaurants(restaurantId);
        setSubRestaurants(response?.subRestaurants || []);
      } catch (err) {
        console.log('Sub-restaurants not available:', err.message);
        setSubRestaurants([]);
      }
    };
    fetchSubRestaurants();
    setFilterSubRestaurant('all');
  }, [restaurantId]);

  // Listen for restaurant changes — update state so Pusher reconnects via dependency
  useEffect(() => {
    const handleRestaurantChange = (event) => {
      const newId = event.detail?.restaurantId || localStorage.getItem('selectedRestaurantId');
      const newRestaurant = event.detail?.restaurant || JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
      if (newId && newId !== restaurantId) {
        console.log('📡 OrderHistory: Restaurant changed, switching to', newId);
        setRestaurantId(newId);
        if (newRestaurant) {
          setRestaurant(newRestaurant);
          setAllowOrderDelete(newRestaurant?.orderSettings?.allowOrderDelete === true);
        }
      }
    };
    window.addEventListener('restaurantChanged', handleRestaurantChange);
    return () => window.removeEventListener('restaurantChanged', handleRestaurantChange);
  }, [restaurantId]);

  // Stable ref for fetchOrders so Firebase handler doesn't re-subscribe on every render
  const fetchOrdersRef = useRef(fetchOrders);
  useEffect(() => { fetchOrdersRef.current = fetchOrders; }, [fetchOrders]);

  // Firebase RTDB subscription for real-time order updates
  useEffect(() => {
    if (!restaurantId) return;
    // Cloud mode needs Firebase; local-server (offline LAN) mode does not.
    if (!isLocalServerMode() && !database) return;

    // Smart incremental sync — batch Firebase events, fetch only changed orders
    // Collects orderIds over 2s window, then fetches them individually and merges
    let pendingIds = new Set();
    let batchTimer = null;

    const flushBatch = async () => {
      const ids = [...pendingIds];
      pendingIds.clear();
      if (ids.length === 0) return;

      // Fetch each changed order individually (O(1) Firestore read each)
      const fetches = ids.map(id =>
        apiClient.getOrderById(id).then(r => r?.orders?.[0]).catch(() => null)
      );
      const results = await Promise.all(fetches);
      const fetchedOrders = results.filter(Boolean);
      if (fetchedOrders.length === 0) return;

      setOrders(prev => {
        const existingIds = new Set(prev.map(o => o.id));
        let updated = [...prev];

        for (const order of fetchedOrders) {
          const idx = updated.findIndex(o => o.id === order.id);
          if (idx >= 0) {
            // Update existing order in-place
            updated[idx] = order;
          } else {
            // New order — prepend (newest first)
            updated.unshift(order);
          }
        }

        // Re-sort by createdAt descending
        updated.sort((a, b) => {
          const da = a.createdAt?._seconds ? a.createdAt._seconds * 1000 : new Date(a.createdAt).getTime();
          const db = b.createdAt?._seconds ? b.createdAt._seconds * 1000 : new Date(b.createdAt).getTime();
          return db - da;
        });

        return updated;
      });
    };

    const queueOrderFetch = (orderId) => {
      if (!orderId) return;
      pendingIds.add(orderId);
      if (batchTimer) clearTimeout(batchTimer);
      batchTimer = setTimeout(flushBatch, 2000);
    };

    const handler = (event) => {
      if (!event) return;

      if (event.type === 'order-created') {
        console.log(`Firebase RTDB: Received 'order-created' event:`, event);
        queueOrderFetch(event.orderId);
      } else if (event.type === 'order-status-updated') {
        console.log(`Firebase RTDB: Received 'order-status-updated' event:`, event);
        queueOrderFetch(event.orderId);
      } else if (event.type === 'order-updated') {
        console.log(`Firebase RTDB: Received 'order-updated' event:`, event);
        queueOrderFetch(event.orderId);
      } else if (event.type === 'order-deleted') {
        console.log(`Firebase RTDB: Received 'order-deleted' event:`, event);
        if (event.orderId) {
          setOrders(prev => prev.filter(o => o.id !== event.orderId));
        }
      }
    };

    const unsub = subscribeRestaurantEvents(restaurantId, 'orders', handler);

    console.log(`Firebase RTDB: Subscribed to events/${restaurantId}/orders`);

    // Cleanup on unmount
    return () => {
      if (batchTimer) clearTimeout(batchTimer);
      console.log(`Firebase RTDB: Unsubscribing from events/${restaurantId}/orders`);
      unsub();
    };
  }, [restaurantId]); // Only re-subscribe when restaurant changes

  // ──── Server-controlled order-history screen polling fallback (default OFF · Electron only) ────
  // Safety net for terminals where the Firebase RTDB live socket can't stay up (seen on some
  // Windows machines) — without it the list stops updating live and needs a manual refresh. When
  // enabled, while THIS order-history screen is open AND the window is visible, it re-fetches
  // orders so new/updated ones still appear on their own.
  //   • DEFAULT OFF — enable per restaurant from the DB: printSettings.orderHistoryPollingEnabled = true
  //   • Interval:   printSettings.orderHistoryPollingIntervalSec (default 5s, clamped 3–60s)
  //   • Electron ONLY — web is untouched (RTDB works there); no extra reads on web.
  //   • Stops the instant you leave this screen (effect unmounts) or the window is hidden.
  useEffect(() => {
    const isElectronApp = typeof window !== 'undefined' && !!window.electronAPI;
    if (!isElectronApp || !restaurantId) return;
    if (printSettings?.orderHistoryPollingEnabled !== true) return; // server switch — OFF by default
    const intervalMs = Math.max(3, Math.min(parseInt(printSettings?.orderHistoryPollingIntervalSec) || 5, 60)) * 1000;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      // Never poll a hidden/background window — only the active, open order screen.
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      try { if (fetchOrdersRef.current) fetchOrdersRef.current(false); } catch (_) { /* never break the screen */ }
    };
    const timer = setInterval(tick, intervalMs);
    // Catch up immediately when the window regains focus after being hidden.
    const onVis = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') tick(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => {
      stopped = true;
      clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
    };
  }, [restaurantId, printSettings?.orderHistoryPollingEnabled, printSettings?.orderHistoryPollingIntervalSec]);

  // Reset to page 1 only when filters change (not when currentPage changes – that was breaking Next/Prev)
  useEffect(() => { setCurrentPage(1); }, [selectedStatus, selectedOrderType, myOrdersOnly, originFilter, searchTerm, dateFilterMode, selectedPaymentMethod, selectedPaymentStatus, customStartDate, customEndDate]);

  // Scroll-aware collapsing header — only for orders view (other views have no stat cards)
  // Uses wide hysteresis + cooldown to prevent layout-thrashing flicker
  useEffect(() => {
    if (activeView !== 'orders') {
      setIsScrolled(false);
      return;
    }
    const scrollEl = document.querySelector('main.overflow-auto') || window;
    let rafId = null;
    let cooldown = false;
    const handleScroll = () => {
      if (rafId || cooldown) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const scrollTop = scrollEl === window ? window.scrollY : scrollEl.scrollTop;
        setIsScrolled(prev => {
          const next = prev ? (scrollTop < 20) ? false : prev   // expand only at near-top
                            : (scrollTop > 120) ? true : prev;  // collapse well past stat cards
          if (next !== prev) {
            // Lock out further changes during the CSS transition (300ms)
            cooldown = true;
            setTimeout(() => { cooldown = false; }, 350);
          }
          return next;
        });
      });
    };
    scrollEl.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener('scroll', handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [activeView]);

  const handleSearch = (e) => { e.preventDefault(); fetchOrders(); };
  const handlePageChange = (newPage) => { if (newPage >= 1 && newPage <= totalPages) setCurrentPage(newPage); };
  
  const handleViewOrder = (order) => {
    setSelectedOrderForModal(order);
  };

  const handleViewInvoice = (order) => {
    setSelectedOrderForInvoice(order);
  };

  const handleDownloadPDF = () => {
    printDocument({
      type: 'bill',
      domSelector: '.invoice-print-wrapper',
      orderId: selectedOrderForInvoice?.id,
      restaurantId: selectedOrderForInvoice?.restaurantId || restaurantId,
    });
  };

  const handleCancelOrder = (orderId) => {
    setCancelModalOrderId(orderId);
    setCancelReason('');
    setCancelError(null);
  };

  const closeCancelModal = () => {
    if (cancelSubmitting) return;
    setCancelModalOrderId(null);
    setCancelReason('');
    setCancelError(null);
  };

  const submitCancelOrder = async () => {
    if (!cancelModalOrderId) return;
    const reason = cancelReason.trim();
    if (!reason) {
      setCancelError('Please enter a cancellation reason');
      return;
    }
    setCancelSubmitting(true);
    setCancelError(null);
    try {
      // Offline: queue for later sync
      if (!isOnline) {
        if (!getOfflineEngineEnabled()) {
          setCancelError('You are offline. Please go online to cancel orders.');
          return;
        }
        await queueOfflineOrder({
          restaurantId,
          _offlineAction: 'cancel_order',
          _existingOrderId: cancelModalOrderId,
          _cancelReason: reason,
          idempotencyKey: generateIdempotencyKey(),
        });
        // Optimistic local update
        setOrders(prev => prev.map(o =>
          o.id === cancelModalOrderId ? { ...o, status: 'cancelled' } : o
        ));
        setScheduledOrders(prev => prev.map(o =>
          o.id === cancelModalOrderId ? { ...o, status: 'cancelled' } : o
        ));
        setCancelModalOrderId(null);
        setCancelReason('');
        setDeleteSuccess('Order cancelled offline — will sync when online');
        setTimeout(() => setDeleteSuccess(null), 4000);
        return;
      }

      await apiClient.cancelOrder(cancelModalOrderId, reason);
      // Update scheduledOrders locally
      setScheduledOrders(prev => prev.map(o =>
        o.id === cancelModalOrderId ? { ...o, status: 'cancelled' } : o
      ));
      setCancelModalOrderId(null);
      setCancelReason('');
      fetchOrders();
      setDeleteSuccess(t('orderHistory.status.cancelled') || 'Order cancelled — all calculations reversed');
      setTimeout(() => setDeleteSuccess(null), 4000);
    } catch (error) {
      console.error('Error cancelling:', error);
      setCancelError(error.message || 'Failed to cancel order');
    } finally {
      setCancelSubmitting(false);
    }
  };

  // ─── Refund handlers ───
  const handleOpenRefund = (order) => {
    const amount = order.finalAmount || order.totalAmount || 0;
    setRefundModalOrder(order);
    setRefundReturnQty({});
    setRefundAmount(String(amount));
    setRefundType('full');
    setRefundReason('');
    setRefundError(null);
  };

  const closeRefundModal = () => {
    if (refundSubmitting) return;
    setRefundModalOrder(null);
    setRefundAmount('');
    setRefundReason('');
    setRefundError(null);
  };

  const submitRefund = async () => {
    if (!refundModalOrder) return;
    const amount = parseFloat(refundAmount);
    const maxAmount = refundModalOrder.finalAmount || refundModalOrder.totalAmount || 0;
    if (!amount || amount <= 0) {
      setRefundError('Please enter a valid refund amount');
      return;
    }
    if (amount > maxAmount) {
      setRefundError(`Refund cannot exceed order total (${formatCurrency(maxAmount)})`);
      return;
    }
    if (!refundReason.trim()) {
      setRefundError('Please provide a reason for the refund');
      return;
    }

    setRefundSubmitting(true);
    setRefundError(null);
    const order = refundModalOrder;
    try {
      // Items handed back on a partial refund go back to stock (a full refund returns everything).
      const returnedItems = amount >= maxAmount ? [] : (order.items || [])
        .map((it, idx) => ({ it, q: Number(refundReturnQty[idx]) || 0 }))
        .filter(({ q }) => q > 0)
        .map(({ it, q }) => ({ menuItemId: it.menuItemId || it.id, name: it.name, quantity: q, selectedVariant: it.selectedVariant || null }));
      await apiClient.processRefund(order.id, {
        refundAmount: amount,
        refundReason: refundReason.trim(),
        refundType: amount >= maxAmount ? 'full' : 'partial',
        ...(returnedItems.length ? { returnedItems } : {}),
      });
      const isFullRefund = amount >= maxAmount;

      // Kenya KRA eTIMS: a refund on a fiscalised sale must be reported as a Credit Note and printed.
      // Only on the eTIMS desktop (VSCU relay) and only when the original sale carried a KRA invoice
      // number. Non-fatal: a CN failure never blocks the refund (already recorded) — it's surfaced.
      let cnMsg = '';
      if (etimsActiveFor(restaurant) && order.etims && order.etims.invcNo) {
        try {
          const cn = await fiscaliseCreditNote(restaurantId, order.id, { rfdRsnCd: refundRfdRsnCd });
          if (cn && cn.creditNote && cn.creditNote.rcptSign) {
            cnMsg = ' KRA credit note issued.';
            try {
              const inv = buildInvoiceFromOrder(order);
              inv.etims = cn.creditNote;
              inv.isCreditNote = true;
              inv.creditNoteOrgInvcNo = cn.creditNote.orgInvcNo;
              inv.creditNoteReason = (KRA_REFUND_REASONS.find(r => r.code === refundRfdRsnCd) || {}).label || 'Refund';
              inv.creditNoteAmount = amount;
              const html = generateBillHTML(inv, printSettings || {}, {});
              await printDocument({ html, type: 'bill', orderId: order.id, restaurantId, printSettings: printSettings || {}, orderData: inv });
            } catch (pErr) { console.warn('Credit note print failed (non-fatal):', pErr?.message); }
          }
        } catch (cnErr) {
          console.error('KRA credit note fiscalisation failed:', cnErr);
          cnMsg = ` ⚠ KRA credit note failed: ${cnErr?.message || 'VSCU error'} — it will auto-retry.`;
          // Event-driven recovery: nudge the background worker to drain the credit-note backlog.
          try { if (typeof window !== 'undefined') window.dispatchEvent(new Event('kra:retry')); } catch (_) { /* ignore */ }
        }
      }

      setRefundModalOrder(null);
      fetchOrders();
      setDeleteSuccess(
        (isFullRefund
          ? `Full refund of ${formatCurrency(amount)} processed. All calculations reversed.`
          : `Partial refund of ${formatCurrency(amount)} recorded.`) + cnMsg
      );
      setTimeout(() => setDeleteSuccess(null), 6000);
    } catch (error) {
      console.error('Error processing refund:', error);
      setRefundError(error.message || 'Failed to process refund');
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleMarkCompleted = (orderId) => {
    const order = orders.find(o => o.id === orderId) || scheduledOrders.find(o => o.id === orderId);
    if (!order) return;

    const cartItems = (order.items || []).map(item => {
      const menuItem = menuItems?.find(m => m.id === (item.menuItemId || item.id));
      // Keep the price this order was placed at (tier / zone / edited price) — same as
      // OrderEditModal. The server stores line price = billed base + toppings; the cart keeps the
      // BASE (toppings stay in selectedCustomizations and are added back exactly once). Re-pricing
      // to today's base menu price lost tier prices; edited lines with toppings counted them twice.
      const savedBase = savedLineBasePrice(item);
      const variantPriceVal = item.selectedVariant?.price;
      const linePrice = savedBase != null
        ? savedBase
        : (variantPriceVal != null ? variantPriceVal : (menuItem?.price ?? 0));
      const itemBasePrice = savedBase != null
        ? savedBase
        : (variantPriceVal != null
          ? variantPriceVal
          : (item.basePrice != null ? item.basePrice : (menuItem?.price ?? 0)));
      return {
        id: item.menuItemId || item.id,
        name: menuItem?.name || item.name,
        price: linePrice,
        quantity: item.quantity || 1,
        selectedVariant: item.selectedVariant,
        selectedCustomizations: item.selectedCustomizations,
        basePrice: itemBasePrice,
        priceEdited: item.priceEdited === true,
        menuPrice: typeof item.menuPrice === 'number' ? item.menuPrice : null,
        isCustomItem: item.isCustomItem || false,
        pricingRules: menuItem?.pricingRules || item.pricingRules || {},
        category: item.category || menuItem?.category || '',
        taxGroupId: item.taxGroupId || menuItem?.taxGroupId || null,
        // Per-item tax flags (order line, else menu) — an inclusive item must not be taxed on top.
        ...lineTaxFlags(item, menuItem),
        ...(item.soldByWeight ? { soldByWeight: true, itemWeight: item.itemWeight || 0, priceUnit: item.priceUnit || 'per_kg', weightUnit: item.weightUnit || 'kg' } : {}),
        notes: item.notes || '',
        // Seat-level ordering: seat must survive the billing round-trip
        ...(item.seat != null ? { seat: item.seat } : {}),
        cartId: `${item.menuItemId || item.id}-${Date.now()}-${Math.random()}`
      };
    });

    setBillingModalCart(cartItems);
    // Bill under the ORDER's pricing rule (its lines were priced with it).
    setActivePricingRuleId(order.pricingRuleId || null);
    setBillingModalPaymentMethod(order.paymentMethod || 'cash');
    setBillingModalPaymentReference(order.paymentReference || '');
    setBillingCustomerName(order.customerInfo?.name || '');
    setBillingCustomerMobile(order.customerInfo?.phone || '');
    setBillingTableNumber(order.tableNumber || '');
    setBillingModalOrder(order);
  };

  const closeBillingModal = () => {
    setBillingModalOrder(null);
    setBillingModalCart([]);
    setBillingModalProcessing(false);
    setBillingOrderSuccess(null);
    setBillingCustomerName('');
    setBillingCustomerMobile('');
    setBillingTableNumber('');
  };

  // Billing-modal subtotal — the SAME logic as the main POS (utils/billingPrice mirrors
  // dashboard getEffectiveItemPrice/getTotalAmount): variant/zone price + toppings (× weight).
  // Previously summed item.price × qty only, which dropped toppings from subtotal, tax and totals.
  const getBillingModalTotalAmount = () =>
    getCartSubtotal(billingModalCart, { multiPricingEnabled, activePricingRuleId, pricingRules, menuItems });

  const handleBillingProcessOrder = async (taxData = {}) => {
    if (!billingModalOrder || !restaurantId || billingModalProcessing) return;

    setBillingModalProcessing(true);
    const order = billingModalOrder;

    const {
      taxBreakdown = [], totalTax = 0, finalAmount = null, subtotal = null,
      serviceChargeAmount, serviceChargeRate, tipAmount, tipPercentage,
      cashReceived, changeReturned, splitPayments, roundOffAmount,
      compItems, voidItems, partialPayAmount, manualDiscount, offerDiscount,
      offerIds, selectedOfferName, totalDiscountAmount, specialInstructions,
      redeemLoyaltyPoints, loyaltyDiscount,
      serviceChargeEnabled, manualDiscountType, manualDiscountValue,
      fullDue,
      couponDiscount, couponCode, couponId,
      walletRedeemAmount, walletCustomerId,
      deliveryInfo: deliveryInfoData, deliveryAddress: deliveryAddrData,
      managerPin, taxInclusiveMode, discountReason,
    } = taxData;

    try {
      const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
      const paymentAmount = finalAmount || order.finalAmount || order.totalAmount || getBillingModalTotalAmount();
      const isFullDue = fullDue === true || (partialPayAmount != null && partialPayAmount === 0);
      const isPartialPayment = !isFullDue && partialPayAmount && partialPayAmount > 0 && partialPayAmount < paymentAmount;

      const updateData = {
        status: 'completed',
        paymentStatus: isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid'),
        paymentMethod: splitPayments ? 'split' : billingModalPaymentMethod,
        // M-Pesa transaction code — only when an M-Pesa method is chosen and a code was typed
        ...(!splitPayments && billingModalPaymentReference && isMpesaMethod(billingModalPaymentMethod, (restaurant?.posSettings?.paymentMethods || []).find(m => m?.id === billingModalPaymentMethod)?.label)
          ? { paymentReference: billingModalPaymentReference } : {}),
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...(taxBreakdown.length > 0 && {
          totalAmount: subtotal || getBillingModalTotalAmount(),
          taxBreakdown,
          taxAmount: totalTax,
          finalAmount,
        }),
        ...(serviceChargeAmount > 0 && { serviceChargeAmount, serviceChargeRate }),
        ...(serviceChargeEnabled != null && { serviceChargeEnabled }),
        ...(tipAmount > 0 && { tipAmount, tipPercentage }),
        ...(cashReceived > 0 && { cashReceived, changeReturned }),
        ...(splitPayments && { splitPayments }),
        ...(roundOffAmount && roundOffAmount !== 0 && { roundOffAmount }),
        ...(compItems && { compItems }),
        ...(voidItems && { voidItems }),
        // Full Due: send partialPayAmount=0, paidAmount=0, outstandingAmount=full amount
        ...(isFullDue && {
          partialPayAmount: 0,
          paidAmount: 0,
          outstandingAmount: Math.round(paymentAmount * 100) / 100,
        }),
        ...(isPartialPayment && {
          partialPayAmount,
          paidAmount: partialPayAmount,
          outstandingAmount: Math.round((paymentAmount - partialPayAmount) * 100) / 100,
        }),
        // Discount fields — always include so zeros can clear previous values
        manualDiscount: manualDiscount || 0,
        manualDiscountType: manualDiscountType || null,
        manualDiscountValue: manualDiscountValue != null ? manualDiscountValue : null,
        offerDiscount: offerDiscount || 0,
        offerIds: offerIds && offerIds.length > 0 ? offerIds : [],
        selectedOfferName: selectedOfferName || null,
        totalDiscountAmount: totalDiscountAmount || 0,
        ...(discountReason !== undefined && { discountReason: discountReason || null }),
        specialInstructions: specialInstructions || null,
        redeemLoyaltyPoints: redeemLoyaltyPoints || 0,
        loyaltyDiscount: loyaltyDiscount || 0,
        // Coupon fields
        couponDiscount: couponDiscount || null,
        couponCode: couponCode || null,
        couponId: couponId || null,
        // Wallet fields
        walletRedeemAmount: walletRedeemAmount || null,
        walletCustomerId: walletCustomerId || null,
        // Delivery fields
        deliveryInfo: deliveryInfoData || order.deliveryInfo || null,
        deliveryAddress: deliveryAddrData || order.deliveryAddress || null,
        // Manager pin & tax mode
        managerPin: managerPin || null,
        taxInclusiveMode: taxInclusiveMode || null,
        customerId: order.customerId || null,
        tableNumber: billingTableNumber || order.tableNumber || null,
        customerInfo: {
          name: billingCustomerName || order.customerInfo?.name || '',
          phone: billingCustomerMobile || order.customerInfo?.phone || null,
          tableNumber: billingTableNumber || order.tableNumber || null,
        },
        lastUpdatedBy: {
          name: currentUser.name || 'Staff',
          id: currentUser.id,
          role: currentUser.role || 'waiter',
        },
      };

      // Offline: queue for later sync
      if (!isOnline) {
        if (!getOfflineEngineEnabled()) {
          alert('You are offline. Please go online to complete billing.');
          setBillingModalProcessing(false);
          return;
        }
        // Persist the REAL method (incl. custom methods like gpay/phonepe/bank) — do NOT collapse to 'cash'.
        const _offBillingMethod = splitPayments ? (splitPayments[0]?.method || 'cash') : billingModalPaymentMethod;
        const _offSafeMethod = _offBillingMethod || 'cash';
        const paymentData = {
          orderId: order.id,
          paymentMethod: _offSafeMethod,
          amount: isFullDue ? 0 : (isPartialPayment ? partialPayAmount : paymentAmount),
          userId: currentUser.id,
          restaurantId,
          paymentStatus: isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid'),
        };
        await queueOfflineOrder({
          ...updateData,
          restaurantId,
          _offlineAction: 'complete_billing_existing',
          _existingOrderId: order.id,
          _paymentData: paymentData,
          idempotencyKey: generateIdempotencyKey(),
        });
        // Optimistic local update
        const offlinePayStatus = isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid');
        setOrders(prevOrders => prevOrders.map(o =>
          o.id === order.id ? { ...o, status: 'completed', paymentStatus: offlinePayStatus } : o
        ));
        setScheduledOrders(prev => prev.map(o =>
          o.id === order.id ? { ...o, status: 'completed', paymentStatus: offlinePayStatus } : o
        ));
        closeBillingModal();
        setDeleteSuccess('Order billed offline — will sync when online');
        setTimeout(() => setDeleteSuccess(null), 4000);
        setBillingModalProcessing(false);
        return { orderId: order.id };
      }

      await apiClient.updateOrder(order.id, updateData);

      // Persist the REAL method (incl. custom methods like gpay/phonepe/bank) — do NOT collapse to 'cash'.
      const _billingMethod = splitPayments ? (splitPayments[0]?.method || 'cash') : billingModalPaymentMethod;
      const _safeMethod = _billingMethod || 'cash';
      await apiClient.verifyPayment({
        orderId: order.id,
        paymentMethod: _safeMethod,
        amount: isFullDue ? 0 : (isPartialPayment ? partialPayAmount : paymentAmount),
        userId: currentUser.id,
        restaurantId,
        paymentStatus: isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid'),
      });

      const resolvedPaymentStatus = isFullDue ? 'due' : (isPartialPayment ? 'partial' : 'paid');
      setOrders(prevOrders => prevOrders.map(o =>
        o.id === order.id ? { ...o, status: 'completed', paymentStatus: resolvedPaymentStatus } : o
      ));
      setScheduledOrders(prev => prev.map(o =>
        o.id === order.id ? { ...o, status: 'completed', paymentStatus: resolvedPaymentStatus } : o
      ));
      // Don't close modal here — let OrderSummary generate invoice + print first
      // Modal will auto-close after invoice is generated and print is triggered
      setTimeout(() => {
        closeBillingModal();
        fetchOrders(false);
      }, 3000);

      return { orderId: order.id };
    } catch (error) {
      console.error('Billing error:', error);
      alert('Billing failed: ' + (error.message || 'Unknown error'));
      setBillingModalProcessing(false); // Only reset on error so user can retry; on success keep disabled until modal closes
    }
  };

  // Mark Paid: how the money came in (the store's own methods, e.g. M-Pesa) and how much — the full due
  // by default; less leaves the rest due on the bill and the customer's khata.
  const [markPaidMethod, setMarkPaidMethod] = useState('cash');
  const [markPaidAmount, setMarkPaidAmount] = useState('');
  const [markPaidKey, setMarkPaidKey] = useState(null); // one request id per Mark Paid — a retry can't pay twice
  const [markPaidMethods, setMarkPaidMethods] = useState([{ id: 'cash', label: 'Cash' }, { id: 'card', label: 'Card' }, { id: 'upi', label: 'UPI' }]);
  const handleMarkPaid = (orderId) => {
    const o = orders.find(x => x.id === orderId);
    // the restaurant's own payment methods — the same list the POS billing shows
    let ps = {};
    try { ps = (restaurant && restaurant.posSettings) || (JSON.parse(localStorage.getItem('selectedRestaurant') || '{}') || {}).posSettings || {}; } catch (e) {}
    const opts = posPaymentMethodOptions(ps);
    setMarkPaidMethods(opts);
    setMarkPaidMethod(opts.some(m => m.id === 'cash') ? 'cash' : (opts[0]?.id || 'cash'));
    setMarkPaidAmount(o && o.outstandingAmount > 0 ? String(Math.round(o.outstandingAmount * 100) / 100) : '');
    setMarkPaidKey('markpaid_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10));
    setMarkPaidOrderId(orderId);
  };

  const executeMarkPaid = async (orderId) => {
    const order = orders.find(o => o.id === orderId);
    if (!order) return;
    setMarkPaidSubmitting(true);
    try {
      const outstanding = order.outstandingAmount || 0;
      const finalAmt = order.finalAmount || order.totalAmount || 0;
      let paidNow = outstanding;
      if (order.customerId && outstanding > 0) {
        paidNow = Math.round((parseFloat(markPaidAmount) || 0) * 100) / 100;
        if (!(paidNow > 0) || paidNow > outstanding + 0.009) {
          alert('Enter an amount between 0 and ' + formatCurrency(outstanding));
          setMarkPaidSubmitting(false);
          return;
        }
        // Use settle-credit API which updates order, customer khata, totalSpent, daily stats and the drawer
        await apiClient.settleCustomerCredit(order.customerId, {
          amount: paidNow,
          paymentMethod: markPaidMethod || order.paymentMethod || 'cash',
          orderId: order.id,
          idempotencyKey: markPaidKey || undefined
        });
      } else {
        // No customer linked — just update order directly
        await apiClient.updateOrder(order.id, {
          paidAmount: Math.round(finalAmt * 100) / 100,
          outstandingAmount: 0,
          paymentStatus: 'paid',
        });
      }
      const leftAfter = Math.max(0, Math.round((outstanding - paidNow) * 100) / 100);
      setOrders(prev => prev.map(o =>
        o.id === order.id
          ? (leftAfter > 0
            ? { ...o, paidAmount: Math.round((finalAmt - leftAfter) * 100) / 100, outstandingAmount: leftAfter, paymentStatus: 'partial' }
            : { ...o, paidAmount: finalAmt, outstandingAmount: 0, paymentStatus: 'paid' })
          : o
      ));
      setMarkPaidOrderId(null);
      setTimeout(() => fetchOrders(false), 500);
    } catch (error) {
      console.error('Error marking as paid:', error);
      alert('Failed to mark as paid: ' + (error.message || 'Unknown error'));
    } finally {
      setMarkPaidSubmitting(false);
    }
  };

  const handleEditOrder = (orderId) => router.push(`/dashboard?orderId=${orderId}&mode=edit&from=orderhistory`);

  // Edit completed order handlers
  const handleOpenEditCompleted = async (order) => {
    setEditCompletedOrder(order);
    setEditCompletedForm({
      orderType: order.orderType || 'dine-in',
      paymentMethod: order.paymentMethod || 'cash',
      paymentStatus: order.paymentStatus || 'paid',
      splitPayments: order.splitPayments?.length >= 2 ? JSON.parse(JSON.stringify(order.splitPayments))
        : (order.paymentMethod === 'split' ? [{ method: 'cash', amount: 0 }, { method: 'upi', amount: 0 }] : []),
      cashReceived: order.cashReceived || 0,
      changeReturned: order.changeReturned || 0,
      paidAmount: order.paidAmount || 0,
      outstandingAmount: order.outstandingAmount || 0,
      deliveryType: order.deliveryType || '',
      tableNumber: order.tableNumber || '',
      notes: order.notes || order.specialInstructions || '',
      customerName: order.customerInfo?.name || order.customerDisplay?.name || '',
      customerPhone: order.customerInfo?.phone || order.customerDisplay?.phone || '',
      customerTin: order.customerTin || '',
      paymentReference: order.paymentReference || '',
    });
    setEditCompletedHistory(order.editHistory || []);
    // Also fetch latest edit history from server
    try {
      const res = await apiClient.getOrderEditHistory(order.id);
      if (res.editHistory) setEditCompletedHistory(res.editHistory);
    } catch {}
  };

  const handleSaveEditCompleted = async () => {
    if (!editCompletedOrder) return;
    setEditCompletedSaving(true);
    try {
      const isSplit = editCompletedForm.paymentMethod === 'split';
      const orderTotal = editCompletedOrder.finalAmount || editCompletedOrder.totalAmount || 0;
      const origMethod = editCompletedOrder.paymentMethod || 'cash';
      const origStatus = editCompletedOrder.paymentStatus || 'paid';
      const statusChanged = editCompletedForm.paymentStatus !== origStatus;

      const payload = {
        orderType: editCompletedForm.orderType,
        paymentMethod: editCompletedForm.paymentMethod,
        paymentStatus: editCompletedForm.paymentStatus,
        deliveryType: editCompletedForm.deliveryType,
        tableNumber: editCompletedForm.tableNumber,
        notes: editCompletedForm.notes,
        customerInfo: {
          name: editCompletedForm.customerName,
          phone: editCompletedForm.customerPhone,
        },
      };
      // Customer's KRA PIN — sent only when changed (the field shows for Kenya eTIMS stores only)
      const newPin = editCompletedForm.customerTin || '';
      if (newPin !== (editCompletedOrder.customerTin || '') && !kraPinLocked(editCompletedOrder)) {
        if (newPin && !isKraPin(newPin)) { alert(KRA_PIN_HINT); return; }
        payload.customerTin = newPin;
      }
      // M-Pesa transaction code — sent only when changed
      const newRef = editCompletedForm.paymentReference || '';
      if (newRef !== (editCompletedOrder.paymentReference || '')) payload.paymentReference = newRef || null;

      // Only send split payments if method is/was split
      if (isSplit || origMethod === 'split') {
        payload.splitPayments = isSplit && editCompletedForm.splitPayments?.length >= 2 ? editCompletedForm.splitPayments : null;
      }
      // Only send cash tendering if method is/was cash
      if (editCompletedForm.paymentMethod === 'cash' || origMethod === 'cash') {
        payload.cashReceived = editCompletedForm.paymentMethod === 'cash' ? (editCompletedForm.cashReceived || 0) : 0;
        payload.changeReturned = editCompletedForm.paymentMethod === 'cash' ? (editCompletedForm.changeReturned || 0) : 0;
      }
      // Only send paid/outstanding amounts if status changed or is partial
      if (statusChanged || editCompletedForm.paymentStatus === 'partial') {
        payload.paidAmount = editCompletedForm.paymentStatus === 'partial' ? editCompletedForm.paidAmount : (editCompletedForm.paymentStatus === 'due' ? 0 : orderTotal);
        payload.outstandingAmount = editCompletedForm.paymentStatus === 'partial' ? Math.max(0, orderTotal - (editCompletedForm.paidAmount || 0)) : (editCompletedForm.paymentStatus === 'due' ? orderTotal : 0);
      }
      const res = await apiClient.editCompletedOrder(editCompletedOrder.id, payload);
      if (res.success) {
        // Update order in local state
        setOrders(prev => prev.map(o => o.id === editCompletedOrder.id ? { ...o, ...res.order } : o));
        setEditCompletedHistory(res.order?.editHistory || [...editCompletedHistory, res.editEntry]);
        setEditCompletedOrder(null);
      }
    } catch (err) {
      alert(err.message || 'Failed to save changes');
    } finally {
      setEditCompletedSaving(false);
    }
  };

  // --- Edit Completed Order Items handlers ---
  const handleEditItemsClick = (order) => {
    setEditReason('');
    setPinCode(''); setPinError('');
    setOtpCode(''); setOtpError(''); setOtpSentInfo('');
    setEditReasonModal(order);
    // OTP method: send the code immediately so it's arriving while the reason is typed —
    // reason + code live in ONE modal, so there's no second popup. Only when enabled.
    if (requirePin && editApprovalMethod === 'otp') {
      handleSendEditOtp(order);
    }
  };

  // Single combined gate: reason (always) + PIN/OTP (only when approval is enabled).
  const handleEditReasonSubmit = () => {
    if (!editReason.trim() || editReason.trim().length < 3) return;
    if (requirePin) {
      if (editApprovalMethod === 'otp') {
        if (!otpCode || otpCode.length !== 6) { setOtpError('Enter the 6-digit code'); return; }
      } else {
        if (!pinCode || pinCode.length < 4) { setPinError('PIN must be at least 4 digits'); return; }
      }
    }
    const order = editReasonModal;
    setEditReasonModal(null);
    setEditItemsOrder(order); // OrderEditModal receives editReason + pinCode + otp props
  };

  const handleSendEditOtp = async (orderArg) => {
    const order = orderArg || otpModal;
    if (!order?.id || otpSending) return;
    setOtpSending(true); setOtpError('');
    try {
      const res = await apiClient.sendCompletedEditOtp(order.id);
      const via = res?.channel === 'email' ? 'email' : 'WhatsApp';
      setOtpSentInfo(`Code sent to the manager on ${via}${res?.sentTo ? ` (${res.sentTo})` : ''}.`);
    } catch (e) {
      setOtpError(e?.error || e?.message || 'Could not send the code. Check the manager number in settings.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleOtpSubmit = () => {
    if (!otpCode || otpCode.length !== 6) {
      setOtpError('Enter the 6-digit code');
      return;
    }
    const order = otpModal;
    setOtpModal(null);
    setEditItemsOrder(order);
  };

  const handlePinSubmit = () => {
    if (!pinCode || pinCode.length < 4) {
      setPinError('PIN must be at least 4 digits');
      return;
    }
    const order = pinModal;
    setPinModal(null);
    setEditItemsOrder(order);
  };

  const handleEditItemsComplete = (updatedOrder, response) => {
    // Update order in local state
    if (updatedOrder?.id) {
      setOrders(prev => prev.map(o => o.id === updatedOrder.id ? { ...o, ...updatedOrder } : o));
    }
    setEditItemsOrder(null);
    setEditReason('');
    setPinCode('');
    setOtpCode('');
    setOtpSentInfo('');
  };

  const [syncingOrderKey, setSyncingOrderKey] = useState(null);
  const handleRetrySync = async (order) => {
    if (!order?.idempotencyKey) return;
    if (!navigator.onLine) {
      setDeleteError('Cannot sync while offline. Please connect to the internet first.');
      return;
    }
    setSyncingOrderKey(order.idempotencyKey);
    try {
      // Reset to pending so sync engine picks it up
      await updateOrderSyncStatus(order.idempotencyKey, 'pending', { retryCount: 0 });
      await syncPendingOrders(apiClient);
      // Remove the offline order from local display immediately
      setOrders(prev => prev.filter(o => o.idempotencyKey !== order.idempotencyKey));
      setDeleteSuccess('Order synced successfully');
      setTimeout(() => setDeleteSuccess(null), 4000);
      // Refresh from server to get the synced version
      await fetchOrders();
    } catch (err) {
      console.error('Retry sync failed:', err);
      setDeleteError('Sync failed — will retry automatically when online');
    } finally {
      setSyncingOrderKey(null);
    }
  };

  const handleDeleteOrder = (orderId) => {
    // Allow delete for offline orders even when offline; server orders need connectivity
    const targetOrder = orders.find(o => o.id === orderId);
    if (!targetOrder?._isOffline && !isOnline) return;
    setDeleteError(null);
    setDeleteConfirmOrderId(orderId);
  };

  const executeDeleteOrder = async () => {
    if (!deleteConfirmOrderId) return;
    setDeleteSubmitting(true);
    setDeleteError(null);
    try {
      // Check if this is an unsynced offline order
      const targetOrder = orders.find(o => o.id === deleteConfirmOrderId);
      if (targetOrder?._isOffline) {
        // Delete from local IndexedDB — no server call needed
        await deleteOfflineOrder(deleteConfirmOrderId);
        setOrders(prev => prev.filter(o => o.id !== deleteConfirmOrderId));
        setDeleteConfirmOrderId(null);
        setDeleteSuccess(t('orderHistory.deleteSuccess') || 'Offline order deleted.');
        setTimeout(() => setDeleteSuccess(null), 5000);
      } else {
        await apiClient.deleteOrder(deleteConfirmOrderId);
        setDeleteConfirmOrderId(null);
        setDeleteSuccess(t('orderHistory.deleteSuccess') || 'Order deleted. View it under status "Deleted".');
        setTimeout(() => setDeleteSuccess(null), 5000);
        fetchOrders(false);
      }
    } catch (error) {
      console.error('Error deleting order:', error);
      setDeleteError(error.message || t('common.error') || 'Failed to delete order');
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const printFoodCourtTokensForOrder = async (order, delay = 1200) => {
    if (!printSettings?.tokenBillingEnabled || order?.status !== 'completed') return;

    const tokenRestaurantId = order.restaurantId || restaurantId || restaurant?.id;
    const orderId = order.id || order.orderId;
    if (!tokenRestaurantId || !orderId) return;

    try {
      const tokenRes = await apiClient.getTokenRender(tokenRestaurantId, orderId);
      const tokens = tokenRes?.tokens || [];
      if (!tokenRes?.success || tokens.length === 0) return;

      const tokenHtml = buildTokenSlipsDocumentHTML(tokens, printSettings);
      setTimeout(() => {
        printHtmlInHiddenFrame(tokenHtml).catch((err) => {
          console.error('Food court token print failed:', err);
        });
      }, delay);
    } catch (err) {
      console.error('Food court token print error:', err);
    }
  };

  // Build invoice data from an order for the bill template system
  const buildInvoiceFromOrder = (order) => {
    const items = order.items || [];
    const subtotal = items.reduce((sum, item) => sum + (Number(item.total) || (Number(item.price) * Number(item.quantity)) || 0), 0);
    const isPreBill = order.status !== 'completed';
    const compBill = isComplimentaryOrder(order); // saved total is 0 on purpose — don't fall back

    return {
      // Real bill times → bills print the FIRST bill time (helpers.billDateOf), not the print time.
      billedAt: (order.billedBy && order.billedBy.at) || null,
      completedAt: order.completedAt || null,
      createdAt: order.createdAt || null,
      status: order.status,
      id: order.id,
      orderId: order.id,
      dailyOrderId: order.dailyOrderId || order.orderNumber,
      orderNumberDisplay: order.orderNumberDisplay || null,
      taxInvoiceNo: order.taxInvoiceNo || null,
      // Offline-made orders: an unsynced bill shows "OFFLINE-CBCF" (billNumberLabel); synced ones the real number.
      syncSource: order.syncSource || null,
      idempotencyKey: order.idempotencyKey || null,
      // Correct, template-matching header identity. (Previously used wrong keys —
      // address/phone/legalBusinessName — so reprinted bills dropped the address / phone /
      // legal name. buildBillIdentity emits restaurantAddress/restaurantPhone/restaurantLegalName
      // and honours the printSettings receipt-address/phone overrides.)
      ...buildBillIdentity(restaurant, printSettings),
      items,
      subtotal,
      taxBreakdown: order.taxBreakdown || [],
      taxAmount: order.taxAmount || 0,
      showInclusiveTaxOnBill: order.showInclusiveTaxOnBill,
      finalAmount: compBill ? 0 : (Number(order.finalAmount) || subtotal + (Number(order.taxAmount) || 0)),
      tableNumber: order.tableNumber || order.customerDisplay?.tableNumber || order.customerInfo?.tableNumber || '',
      floorName: order.floorName || '',
      roomNumber: order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber || '',
      customerName: order.customerDisplay?.name || order.customerInfo?.name || '',
      customerTin: order.customerTin || null,
      paymentReference: order.paymentReference || null, // M-Pesa transaction code → printed on the bill
      customerPhone: order.customerDisplay?.phone || order.customerInfo?.phone || '',
      waiterName: order.waiterName || '',
      cashierName: order.cashierName || '',
      orderType: order.orderType || '',
      paymentMethod: order.paymentMethod || 'CASH',
      currencySymbol: getCurrencySymbol(),
      isPreBill,
      editCount: order.editCount || 0,
      updateCount: order.updateCount || 0,
      covers: order.covers,
      // ── Bill-template fields ──────────────────────────────────────────────
      // IMPORTANT: the bill templates (printTemplates/*) read the backend
      // invoice field names — grandTotal, serviceChargeAmount, tipAmount,
      // roundOffAmount, changeReturned, splitPayments, discountAmount,
      // walletRedeemAmount. The stored order uses those exact names too (see
      // getOrderBreakdown). Emit them so the printed bill matches the on-screen
      // breakdown and the charged total. grandTotal is set from the authoritative
      // saved finalAmount so the printed TOTAL is always correct regardless of
      // how the individual lines are reconstructed.
      grandTotal: compBill ? 0 : (Number(order.finalAmount) || (subtotal + (Number(order.taxAmount) || 0))),
      discountAmount: Number(order.discountAmount) || 0,
      appliedOffer: order.appliedOffer || order.offerName || '',
      manualDiscount: Number(order.manualDiscount) || 0,
      discountReason: order.discountReason || '',
      loyaltyDiscount: Number(order.loyaltyDiscount) || 0,
      couponDiscount: Number(order.couponDiscount) || 0,
      couponCode: order.couponCode || '',
      serviceChargeAmount: Number(order.serviceChargeAmount) || 0,
      serviceChargeRate: order.serviceChargeRate,
      additionalCharges: Array.isArray(order.additionalCharges) ? order.additionalCharges : [],
      additionalChargesTotal: Number(order.additionalChargesTotal) || 0,
      tipAmount: Number(order.tipAmount) || 0,
      tipPercentage: order.tipPercentage,
      roundOffAmount: Number(order.roundOffAmount) || 0,
      cashReceived: order.cashReceived,
      changeReturned: order.changeReturned != null ? order.changeReturned : order.change,
      splitPayments: order.splitPayments || order.splitPayment,
      walletRedeemAmount: Number(order.walletRedeemAmount) || 0,
      paidAmount: order.paidAmount,
      outstandingAmount: order.outstandingAmount,
      partialPayment: order.partialPayment,
      splitBill: order.splitBill,
      taxInclusiveMode: order.taxInclusiveMode,
      deliveryAddress: order.deliveryAddress,
      deliveryInfo: order.deliveryInfo,
      restaurantEmail: restaurant?.email || '',
    };
  };

  // Print bill using template system (supports pre-bill banner, silent printing, same as dashboard)
  const browserPrintBill = (order) => {
    const btype = restaurant?.businessType || 'restaurant';
    const billingLabels = {
      restaurant: { billTitle: 'BILL', itemCol: 'Item', qtyCol: 'Qty', customerLabel: 'Customer', footer: 'Thank you for dining with us!', billLabel: 'Bill' },
      bar: { billTitle: 'BAR TAB', itemCol: 'Drink / Item', qtyCol: 'Qty', customerLabel: 'Guest', footer: 'Thank you for visiting! Cheers!', billLabel: 'Tab' },
      bakery: { billTitle: 'RECEIPT', itemCol: 'Item', qtyCol: 'Qty', customerLabel: 'Customer', footer: 'Thank you! Enjoy your fresh bakes!', billLabel: 'Receipt' },
      ice_cream: { billTitle: 'RECEIPT', itemCol: 'Item / Flavor', qtyCol: 'Qty', customerLabel: 'Customer', footer: 'Thank you! Stay cool, visit again!', billLabel: 'Receipt' },
      cafe: { billTitle: 'RECEIPT', itemCol: 'Item', qtyCol: 'Qty', customerLabel: 'Name', footer: 'Thanks for stopping by! See you soon.', billLabel: 'Receipt' },
      qsr: { billTitle: 'ORDER RECEIPT', itemCol: 'Item', qtyCol: 'Qty', customerLabel: 'Token', footer: 'Thank you! Visit again.', billLabel: 'Receipt' }
    };
    const bLabels = billingLabels[btype] || billingLabels.restaurant;

    const invoiceData = buildInvoiceFromOrder(order);
    // still unpaid → the restaurant's pre-bill footer (never "FINAL BILL"); no banner change
    if (!['completed', 'paid', 'settled'].includes(String(order.status || '').toLowerCase()) && String(order.paymentStatus || '').toLowerCase() !== 'paid') invoiceData.notFinal = true;
    const billLabels = {
      billTitle: bLabels.billTitle, billLabel: bLabels.billLabel,
      itemCol: bLabels.itemCol, qtyCol: bLabels.qtyCol, amt: 'Amt',
      date: 'Date', table: 'Table', room: 'Room',
      customer: bLabels.customerLabel, payment: 'Payment',
      subtotal: 'Subtotal', offer: 'Offer', manualDiscount: 'Discount',
      loyaltyRedeem: 'Loyalty', serviceCharge: 'Service Charge', tip: 'Tip',
      roundOff: 'Round Off', total: 'TOTAL', splitPayment: 'Split Payment',
      cashReceived: 'Cash Received', change: 'Change Due', partialPayment: 'Partial Payment',
      paid: 'Paid', outstanding: 'Outstanding', walletApplied: 'Wallet Applied',
      amountToPay: 'Amount to Pay',
      footer: bLabels.footer, poweredBy: 'Powered by DineOpen', tel: 'Tel',
    };

    const billContent = generateBillHTML(invoiceData, printSettings || {}, billLabels);

    if (supportsNativeAutoPrint()) {
      printDocument({ html: billContent, type: 'bill', orderId: order.id, restaurantId, printSettings: printSettings || {}, orderData: invoiceData });
    } else {
      const win = window.open('', '_blank', 'width=400,height=600');
      if (win) {
        win.document.write(billContent);
        win.document.close();
        win.focus();
        setTimeout(() => { win.print(); }, 500);
      }
    }
    if (order.status === 'completed') {
      printFoodCourtTokensForOrder(order);
    }
  };

  // Print KOT using inline HTML (KOT format only used for explicit "Print KOT" action)
  const browserPrintKOT = async (order) => {
    // Multi-station (Electron): route each category's items to its station printer like the
    // dashboard billing KOT. handled:false for single-printer/non-Electron → combined print below.
    try {
      const routed = await printKOTByStations({
        restaurantId,
        orderId: order.id,
        order,
        restaurantName: restaurant?.name || '',
        categories: restaurant?.categories || [],
        printSettings: printSettings || {},
        posSettings: restaurant?.posSettings || {},
        t,
        currencySymbol: getCurrencySymbol(),
      });
      if (routed?.handled) return;
    } catch (_) { /* fall through to combined print */ }

    const restaurantName = restaurant?.name || 'Restaurant';
    const orderNum = orderDisplayNumber(order);
    const tableNum = order.tableNumber || order.customerDisplay?.tableNumber || order.customerInfo?.tableNumber || null;
    const roomNum = order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber || null;
    const customerName = order.customerDisplay?.name || order.customerInfo?.name || null;
    const orderType = order.orderType || null;
    const items = order.items || [];
    // Reprint of an existing order → the KOT keeps the order's original time.
    const kotOrigTime = toPrintDate(order.createdAt) || new Date();
    const formattedTime = fmtTime(kotOrigTime, 'en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }); // restaurant's timezone
    const formattedDate = fmtDate(kotOrigTime, 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const kotReprintNote = `<div style="text-align:center;font-size:10px;margin-top:4px;">*** REPRINT *** ${fmtDate(new Date(), 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} ${fmtTime(new Date(), 'en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}</div>`;
    const totalItems = items.reduce((sum, i) => sum + (i.quantity || 1), 0);
    const specialInstructions = order.specialInstructions || '';
    const kotContent = `<!DOCTYPE html><html><head><title>KOT - ${orderNum}</title><style>${getKOTPrintCSS(printSettings?.kotFontScale || printSettings?.billFontScale || printSettings?.billFontSize, printSettings?.billFontFamily, printSettings?.printerWidth, printSettings)}</style></head><body><div class="kot-header"><div class="restaurant-name">${restaurantName.replace(/</g,'&lt;')}</div><div class="kot-title">--- KITCHEN ORDER ---</div></div><div class="divider">--------------------------------</div><div class="kot-info"><div><strong>Order#:</strong> ${orderNum}</div>${tableNum ? `<div><strong>Table:</strong> ${tableNum}</div>` : ''}${roomNum ? `<div><strong>Room:</strong> ${roomNum}</div>` : ''}<div><strong>Time:</strong> ${formattedTime}</div><div><strong>Date:</strong> ${formattedDate}</div>${customerName ? `<div><strong>Customer:</strong> ${String(customerName).replace(/</g,'&lt;')}</div>` : ''}${orderType ? `<div><strong>Type:</strong> ${orderType}</div>` : ''}</div><div class="divider">--------------------------------</div><div style="font-weight:bold;margin-bottom:4px;">QTY &nbsp; ITEM</div><div class="divider">--------------------------------</div>${items.map(i => `<div class="item"><div class="item-main"><span class="item-qty">${i.quantity || 1}x</span><span class="item-name">${(i.name || '').replace(/</g,'&lt;')}</span></div>${i.selectedVariant?.name ? `<div class="item-detail">[${i.selectedVariant.name}]</div>` : ''}${(i.selectedCustomizations || []).map(c => `<div class="item-detail">+ ${(c.name || c || '').toString().replace(/</g,'&lt;')}</div>`).join('')}${i.notes ? `<div class="item-note">Note: ${(i.notes || '').replace(/</g,'&lt;')}</div>` : ''}</div>`).join('')}<div class="divider">--------------------------------</div>${specialInstructions ? `<div class="special-instructions"><strong>*** SPECIAL INSTRUCTIONS ***</strong><div>${specialInstructions.replace(/</g,'&lt;')}</div></div><div class="divider">--------------------------------</div>` : ''}<div class="kot-footer">Total Items: ${totalItems}</div><div class="divider">================================</div>${kotReprintNote}</body></html>`;

    if (supportsNativeAutoPrint()) {
      printDocument({ html: kotContent, type: 'kot', orderId: order.id, restaurantId, printSettings: printSettings || {} });
    } else {
      const pw = window.open('', '_blank', 'width=400,height=600');
      if (pw) {
        pw.document.write(kotContent);
        pw.document.close();
        pw.focus();
        setTimeout(() => { pw.print(); }, 400);
      }
    }
  };

  // Legacy browserPrint - routes to bill or KOT based on context
  const browserPrint = (order, forceType) => {
    if (forceType === 'kot') {
      browserPrintKOT(order);
    } else {
      browserPrintBill(order);
    }
  };

  // Re-print permission gate (#3 KOT re-print, #4 bill re-print). Roles configured in
  // Admin → Billing Settings (billingSettings.reprintKotRoles / reprintBillRoles). Empty
  // array (default) = everyone allowed, so existing installs are unchanged. Owner/admin
  // always allowed.
  const canReprintKind = (kind) => {
    try {
      const rest = JSON.parse(localStorage.getItem('selectedRestaurant') || '{}');
      const bs = rest.billingSettings || {};
      const roles = kind === 'kot' ? bs.reprintKotRoles : bs.reprintBillRoles;
      if (!Array.isArray(roles) || roles.length === 0) return true;
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      const role = (user.role || '').toLowerCase();
      if (role === 'owner' || role === 'admin') return true;
      return roleInList(roles, role);
    } catch { return true; }
  };

  // Re-print after billing (Admin → Billing Settings → billingSettings.reprintAfterBillRoles).
  // Empty (default) = no extra rule, everything as before. When roles are chosen, anyone else
  // does not see Print (bill / KOT) or Print / Download PDF on a billed order. Owner/admin always can.
  const canReprintBilled = (order) => {
    if (!['completed', 'paid', 'settled', 'refunded'].includes(order?.status)) return true;
    try {
      const roles = reprintAfterBillRoles;
      if (!Array.isArray(roles) || roles.length === 0) return true;
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      const role = (user.role || '').toLowerCase();
      if (role === 'owner' || role === 'admin') return true;
      return roleInList(roles, role);
    } catch { return true; }
  };

  const handlePrintBill = (order) => {
    setPrintDropdownOrderId(null);
    if (!canReprintBilled(order)) return;
    if (!canReprintKind('bill')) {
      setPrintSuccess('You do not have permission to re-print bills.');
      setTimeout(() => setPrintSuccess(null), 3000);
      return;
    }
    // On the Electron desktop POS, always print locally (silent) — same as the
    // dashboard billing screen. The Pusher/KOT-printer-app path below is only for
    // WEB terminals that offload printing to a separate networked KOT app; on
    // Electron it sends the job to the cloud and nothing prints on this machine
    // (and requestManualPrint resolves "success", so the fallback never fires).
    // Existing non-fiscal print path, unchanged — kept as `plainPrint` so the KRA-aware hook can
    // wrap it: a Kenya eTIMS store fiscalises a completed bill + prints the fiscal receipt (asking
    // "Send to KRA?" if configured), exactly like the dashboard billing screen; everywhere else
    // (web, non-Kenya, eTIMS off, or a pre-bill) this runs as before.
    const plainPrint = () => {
      const isElectronApp = typeof window !== 'undefined' && !!window.electronAPI;
      // Print bill with original status — template shows PRE-BILL banner when not completed
      if (!isElectronApp && printSettings?.kotPrinterEnabled && printSettings?.usePusherForKOT) {
        // Try KOT printer app first
        setPrintingOrderId(order.id);
        return apiClient.requestManualPrint(order.id, 'bill')
          .then((response) => {
            if (response?.success) {
              const label = order.status === 'completed' ? 'Bill' : 'Pre-Bill';
              setPrintSuccess(`${label} sent to printer (#${orderDisplayNumber(order)})`);
              setTimeout(() => setPrintSuccess(null), 3000);
            }
          })
          .catch(() => browserPrintBill(order))
          .finally(() => setPrintingOrderId(null));
      }
      return browserPrintBill(order);
    };
    printBillKra({ restaurantId, order, restaurant, printSettings, plainPrint });
  };

  const handlePrintKOT = (order) => {
    setPrintDropdownOrderId(null);
    if (!canReprintBilled(order)) return;
    if (!canReprintKind('kot')) {
      setPrintSuccess('You do not have permission to re-print KOTs.');
      setTimeout(() => setPrintSuccess(null), 3000);
      return;
    }
    // Electron desktop POS → local silent print (routes to the configured KOT
    // printer, incl. IP printers). Pusher/KOT-app path is web-only. See handlePrintBill.
    const isElectronApp = typeof window !== 'undefined' && !!window.electronAPI;
    if (!isElectronApp && printSettings?.kotPrinterEnabled && printSettings?.usePusherForKOT) {
      setPrintingOrderId(order.id);
      apiClient.requestManualPrint(order.id, 'kot')
        .then((response) => {
          if (response?.success) {
            setPrintSuccess(`KOT sent to printer (#${orderDisplayNumber(order)})`);
            setTimeout(() => setPrintSuccess(null), 3000);
          }
        })
        .catch(() => browserPrintKOT(order))
        .finally(() => setPrintingOrderId(null));
    } else {
      browserPrintKOT(order);
    }
  };

  // Smart print - tries KOT Printer app first, falls back to browser print
  const handleSmartPrint = async (order) => {
    // Electron desktop POS → local silent print (same as dashboard). Pusher/KOT-app
    // path is web-only; on Electron it would send to the cloud and not print here.
    const isElectronApp = typeof window !== 'undefined' && !!window.electronAPI;
    // If KOT Printer is enabled, send to printer app via API
    if (!isElectronApp && printSettings?.kotPrinterEnabled && printSettings?.usePusherForKOT) {
      try {
        setPrintingOrderId(order.id);
        const response = await apiClient.requestManualPrint(order.id);
        if (response?.success) {
          const printType = order.status === 'completed' ? 'Bill' : 'Pre-Bill';
          setPrintSuccess(`${printType} sent to printer (#${orderDisplayNumber(order)})`);
          setTimeout(() => setPrintSuccess(null), 3000);
        }
      } catch (error) {
        console.error('Manual print API error:', error);
        // Fallback to local print
        browserPrintBill(order);
      } finally {
        setPrintingOrderId(null);
      }
    } else {
      // KOT Printer not enabled, use local print
      browserPrintBill(order);
    }
  };

  // Helper: safely convert any value to number (handles strings from Firestore)
  const n = (v) => { const x = Number(v); return isNaN(x) ? 0 : x; };

  const getOrderBreakdown = (order) => {
    // Calculate subtotal from items (raw total before discounts)
    let subtotal = 0;
    if (order.items && Array.isArray(order.items)) {
      subtotal = order.items.reduce((sum, item) => sum + (n(item.total) || (n(item.price) * n(item.quantity)) || 0), 0);
    } else if (n(order.subtotal) > 0) subtotal = n(order.subtotal);
    else if (n(order.totalAmount) > 0) subtotal = n(order.totalAmount);
    subtotal = parseFloat(subtotal.toFixed(2));

    let taxAmount = 0;
    const taxLines = [];

    // PRIORITY: Use saved tax data from order (tax at time of order placement)
    // This ensures historical accuracy - orders show the tax that was applied when placed
    if (order.taxBreakdown && Array.isArray(order.taxBreakdown) && order.taxBreakdown.length > 0) {
      // Use saved tax breakdown (individual tax lines)
      order.taxBreakdown.forEach(tax => {
        const amt = parseFloat(n(tax.amount).toFixed(2));
        taxAmount += amt;
        taxLines.push({ name: tax.name || 'Tax', rate: tax.rate, amount: amt });
      });
    } else if (n(order.taxAmount) > 0) {
      // Use saved total tax amount (for orders without detailed breakdown)
      taxAmount = parseFloat(n(order.taxAmount).toFixed(2));
      taxLines.push({ name: 'Tax', rate: null, amount: taxAmount });
    }
    // Note: No fallback to current taxSettings - this prevents showing wrong tax on old orders
    // Old orders without saved tax data will show no tax (which is accurate if tax wasn't applied)

    // Calculate discount breakdown from order data
    let discountAmount = 0;
    const discountLines = [];

    if (n(order.discountAmount) > 0) {
      const amt = parseFloat(n(order.discountAmount).toFixed(2));
      discountAmount += amt;
      const offerName = (typeof order.appliedOffer === 'string' ? order.appliedOffer : order.appliedOffer?.name) || order.selectedOfferName || (order.appliedOffers?.length > 0 ? (typeof order.appliedOffers[0] === 'string' ? order.appliedOffers[0] : order.appliedOffers[0]?.name) : null) || 'Offer Discount';
      discountLines.push({ name: offerName, amount: amt });
    }
    if (n(order.manualDiscount) > 0) {
      const amt = parseFloat(n(order.manualDiscount).toFixed(2));
      discountAmount += amt;
      discountLines.push({ name: 'Manual Discount', amount: amt });
    }
    if (n(order.loyaltyDiscount) > 0) {
      const amt = parseFloat(n(order.loyaltyDiscount).toFixed(2));
      discountAmount += amt;
      discountLines.push({ name: 'Loyalty Points', amount: amt });
    }
    if (n(order.couponDiscount) > 0) {
      const amt = parseFloat(n(order.couponDiscount).toFixed(2));
      discountAmount += amt;
      discountLines.push({ name: order.couponCode ? `Coupon (${order.couponCode})` : 'Coupon Discount', amount: amt });
    }

    // Billing feature amounts
    const serviceCharge = n(order.serviceChargeAmount) ? parseFloat(n(order.serviceChargeAmount).toFixed(2)) : 0;
    const tip = n(order.tipAmount) ? parseFloat(n(order.tipAmount).toFixed(2)) : 0;
    const roundOff = n(order.roundOffAmount) ? parseFloat(n(order.roundOffAmount).toFixed(2)) : 0;

    // Use saved finalAmount if available, otherwise calculate
    const fa = n(order.finalAmount);
    const total = fa > 0
      ? parseFloat(fa.toFixed(2))
      : parseFloat((subtotal - discountAmount + serviceCharge + taxAmount + tip + roundOff).toFixed(2));

    return { subtotal, taxAmount, taxLines, discountAmount, discountLines, serviceCharge, tip, roundOff, total };
  };

  const calculateOrderTotal = (order) => {
    const { total } = getOrderBreakdown(order);
    if (total > 0) return total;
    let subtotal = 0;
    if (order.items && Array.isArray(order.items)) {
      subtotal = order.items.reduce((sum, item) => sum + (n(item.total) || (n(item.price) * n(item.quantity)) || 0), 0);
    } else if (n(order.totalAmount) > 0) subtotal = n(order.totalAmount);
    const fa = n(order.finalAmount);
    if (fa > 0) return parseFloat(fa.toFixed(2));
    return parseFloat(subtotal.toFixed(2));
  };

  // Calculate summary statistics — memoized; use server-side analytics for consistency with HQ page
  const stats = useMemo(() => {
    if (analyticsStats) {
      // Use server-side analytics (same source as HQ and Analytics pages)
      return {
        totalRevenue: analyticsStats.totalRevenue || 0,
        totalRevenueWithTax: analyticsStats.totalRevenueWithTax || 0,
        orderCount: analyticsStats.totalOrders || 0,
        // Use the server-side completed count over the FULL date range. Falling
        // back to `orders` (only the current paginated page) capped this at the
        // page size (e.g. 10) even when every order in the range was completed.
        completedCount: analyticsStats.completedOrders ?? orders.filter(o => o.status === 'completed').length,
        paymentBreakdown: analyticsStats.paymentBreakdown || {},
        // Reconciled buckets (flag-gated UI). Default 0 when absent (older backend or the
        // long-range dailyStats aggregate path, which doesn't carry per-status buckets).
        openCount: analyticsStats.openCount || 0, openTotal: analyticsStats.openTotal || 0,
        cancelledCount: analyticsStats.cancelledCount || 0, cancelledTotal: analyticsStats.cancelledTotal || 0,
        refundedCount: analyticsStats.refundedCount || 0, refundedTotal: analyticsStats.refundedTotal || 0,
        dueTotal: analyticsStats.dueTotal || 0, dueOrders: analyticsStats.dueOrders || 0,
        placedCount: analyticsStats.placedCount ?? (analyticsStats.totalOrders || 0),
        grossPlacedTotal: analyticsStats.grossPlacedTotal || 0
      };
    }

    // Fallback: client-side calculation from current page (before analytics loads)
    const validOrders = orders.filter(order => {
      return !['cancelled', 'deleted', 'saved', 'refunded', 'awaiting_approval', 'pending_payment'].includes(order.status);
    });

    // Revenue + payments only from REALIZED (completed/paid/settled) orders — matches the backend, so the
    // pre-analytics fallback doesn't briefly count OPEN/unbilled orders as revenue (the wrong→correct flash).
    const realizedOrders = validOrders.filter(o => ['completed', 'paid', 'settled'].includes(String(o.status || '').toLowerCase()));
    const totalRevenue = realizedOrders.reduce((sum, order) => {
      const refundAdj = order.refundAmount || 0;
      return sum + calculateOrderTotal(order) - refundAdj;
    }, 0);
    const orderCount = validOrders.length;
    const completedCount = realizedOrders.length;

    // Client-side payment breakdown fallback (realized only)
    const paymentBreakdown = {};
    realizedOrders.forEach(order => {
      const method = (order.paymentMethod || 'cash').toLowerCase();
      const refundAdj = order.refundAmount || 0;
      if (!paymentBreakdown[method]) paymentBreakdown[method] = { count: 0, total: 0 };
      paymentBreakdown[method].count += 1;
      paymentBreakdown[method].total += calculateOrderTotal(order) - refundAdj;
    });

    // Reconciled buckets — best-effort from the current page until server analytics loads.
    const _low = (o) => String(o.status || '').toLowerCase();
    const _open = orders.filter(o => !['completed','paid','settled','cancelled','deleted','saved','refunded','awaiting_approval','pending_payment'].includes(_low(o)));
    const _canc = orders.filter(o => ['cancelled','deleted','void'].includes(_low(o)));
    const _refd = orders.filter(o => _low(o) === 'refunded' || (o.refundAmount || 0) > 0);
    return { totalRevenue, orderCount, completedCount, paymentBreakdown,
      openCount: _open.length, openTotal: _open.reduce((s,o)=>s+calculateOrderTotal(o),0),
      cancelledCount: _canc.length, cancelledTotal: _canc.reduce((s,o)=>s+calculateOrderTotal(o),0),
      refundedCount: _refd.length, refundedTotal: _refd.reduce((s,o)=>s+(o.refundAmount||0),0),
      dueTotal: 0, dueOrders: 0, placedCount: orderCount, grossPlacedTotal: 0 };
  }, [orders, analyticsStats]);

  // Flag: show the reconciled Order summary (Open/Unbilled · Cancelled · Refunded · Due) — opt-in per restaurant.

  // Client-side sub-restaurant filtering (memoized)
  const displayedOrders = useMemo(() => {
    let list = filterSubRestaurant !== 'all'
      ? orders.filter(order => order.subRestaurantId === filterSubRestaurant)
      : orders;
    // Keep scheduled (future / not-yet-fired) orders OUT of the active orders list — they live in
    // the Scheduled tab. Exception: when the user explicitly filters by the "scheduled" type.
    // Once an order is auto-fired at its time, isScheduled is cleared so it shows here normally.
    if (selectedOrderType !== 'scheduled') {
      // Hide only scheduled orders that haven't FIRED yet (they live in the Scheduled tab).
      // Once auto-fired at their time (scheduledFired=true) they behave like a normal live order.
      list = list.filter(order => !(order.isScheduled && !order.scheduledFired));
    }
    // "Unfiled to KRA" filter (Kenya): only orders whose KRA doc isn't filed yet — the explicit
    // compliance backlog. Non-refunded → sale not signed & not dead-lettered; refunded → credit
    // note not signed & not dead-lettered. (The toggle is only shown for eTIMS stores.)
    if (kraUnfiledOnly) {
      list = list.filter(o => {
        const s = String(o.status || '').toLowerCase();
        if (['cancelled', 'deleted', 'saved'].includes(s)) return false;
        const e = o.etims || {}; const cn = o.etimsCreditNote || {};
        const refunded = !!o.refundedAt || s === 'refunded';
        // Show the full "not filed to KRA" backlog — including needsReconciliation (⚠), which is
        // NOT filed and needs a human to verify on the KRA portal.
        return refunded ? !cn.rcptSign : !e.rcptSign;
      });
    }
    return list;
  }, [orders, filterSubRestaurant, selectedOrderType, kraUnfiledOnly]);

  // Fetch scheduled orders
  // opts.silent: refresh in place (no loading spinner over the list) — after an action on a card, so its
  // result message stays on screen.
  const fetchScheduledOrders = useCallback(async (opts) => {
    if (!restaurantId) return;
    const silent = !!(opts && opts.silent === true);
    if (!silent) setScheduledLoading(true);
    try {
      const filters = {
        page: 1,
        limit: 200,
        isScheduled: 'true',
      };
      const response = await apiClient.getOrders(restaurantId, filters);
      let schOrders = response.orders || [];
      // Sort by scheduledFor ascending (upcoming first)
      schOrders.sort((a, b) => {
        const dateA = parseTs(a.scheduledFor) || parseTs(a.createdAt) || new Date(0);
        const dateB = parseTs(b.scheduledFor) || parseTs(b.createdAt) || new Date(0);
        return dateA - dateB;
      });
      setScheduledOrders(schOrders);
    } catch (err) {
      console.error('Failed to fetch scheduled orders:', err);
    } finally {
      if (!silent) setScheduledLoading(false);
    }
  }, [restaurantId]);

  // View toggle — updates URL so refresh preserves view
  const switchView = useCallback((view) => {
    setActiveView(view);
    const params = new URLSearchParams(window.location.search);
    if (view === 'summary') {
      params.set('view', 'summary');
    } else if (view === 'scheduled') {
      params.set('view', 'scheduled');
    } else if (view === 'bookings') {
      params.set('view', 'bookings');
    } else {
      params.delete('view');
    }
    const qs = params.toString();
    // Preserve current path (important: /mobile/orderhistory vs /orderhistory)
    const basePath = window.location.pathname || '/orderhistory';
    router.replace(`${basePath}${qs ? '?' + qs : ''}`, { scroll: false });

    // Fetch summary data when switching to summary view
    if (view === 'summary' && !summaryData && restaurantId) {
      fetchSummaryData();
    }
    if (view === 'scheduled' && restaurantId) {
      fetchScheduledOrders();
    }
    if (view === 'bookings' && restaurantId) {
      fetchBookingsData();
      loadBookingMeta();
    }
  }, [restaurantId, summaryData, fetchScheduledOrders]);

  // Fetch bookings for the Bookings tab
  const fetchBookingsData = useCallback(async () => {
    if (!restaurantId) return;
    setBookingsLoading(true);
    try {
      const resp = await apiClient.getBookings(restaurantId, bookingsFilters);
      setBookingsData(resp.bookings || []);
    } catch (err) {
      console.error('Failed to load bookings:', err);
    } finally {
      setBookingsLoading(false);
    }
  }, [restaurantId, bookingsFilters]);

  // Load booking settings + venues when bookings tab first opens
  const loadBookingMeta = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const restData = JSON.parse(localStorage.getItem('selectedRestaurant') || '{}');
      if (restData.bookingSettings) setBookingSettings(restData.bookingSettings);
      const venuesResp = await apiClient.request('/api/bookings/' + restaurantId + '/venues');
      setBookingVenues(venuesResp.venues || []);
    } catch (err) {
      console.error('Failed to load booking meta:', err);
    }
  }, [restaurantId]);

  const handleBookingSave = useCallback(async (formData) => {
    if (!restaurantId) return;
    try {
      const payload = {
        type: formData.type,
        customer: formData.customer,
        eventName: formData.eventName,
        eventDate: formData.eventDate,
        eventEndDate: formData.endDate || null,
        eventTime: formData.startTime || null,
        eventEndTime: formData.endTime || null,
        guestCount: Number(formData.guestCount) || 0,
        specialInstructions: formData.specialInstructions || '',
        venue: formData.type === 'venue' && formData.venueId ? {
          venueId: formData.venueId,
          venueName: (bookingVenues.find(v => v.id === formData.venueId) || {}).name || '',
        } : null,
        items: (formData.items || []).map(item => ({
          id: item.id || String(Date.now()),
          name: item.name,
          price: Number(item.price) || 0,
          quantity: Number(item.qty) || 1,
          isCustom: item.isCustom || false,
          notes: item.notes || null,
          category: item.category || null,
        })),
        subtotal: formData.subtotal || 0,
        discount: formData.discount && formData.discount.value ? {
          type: formData.discount.type || 'percentage',
          value: Number(formData.discount.value) || 0,
          amount: formData.discountAmount || 0,
        } : null,
        taxAmount: Number(formData.taxAmount) || 0,
        serviceCharge: Number(formData.serviceCharge) || 0,
        totalAmount: formData.totalAmount || 0,
        payments: formData.payment && formData.payment.enabled && formData.payment.amount ? [{
          amount: Number(formData.payment.amount),
          method: formData.payment.method || 'cash',
          date: new Date().toISOString(),
          type: 'advance',
        }] : [],
        trackExpense: formData.trackInExpenses || false,
      };
      if (bookingsEditingBooking) {
        await apiClient.updateBooking(restaurantId, bookingsEditingBooking.id, payload);
      } else {
        await apiClient.createBooking(restaurantId, payload);
      }
      setBookingsFormOpen(false);
      setBookingsEditingBooking(null);
      fetchBookingsData();
    } catch (err) {
      alert('Failed to save booking: ' + (err.message || 'Unknown error'));
    }
  }, [restaurantId, bookingsEditingBooking, fetchBookingsData, bookingVenues]);

  const fetchSummaryData = useCallback(async (period) => {
    if (!restaurantId) return;
    const p = period || summaryPeriod;
    setSummaryLoading(true);
    try {
      const options = {};
      if (p === 'custom' && summaryCustomStart && summaryCustomEnd) {
        options.startDate = summaryCustomStart;
        options.endDate = summaryCustomEnd;
      } else if (p !== 'custom') {
        options.period = p;
      }
      const res = await apiClient.getDailySummary(restaurantId, options);
      if (res?.success) setSummaryData(res.summary);
      if (res?.scope === 'own') setSalesScopeOwn(true);
    } catch (err) {
      console.error('Summary fetch error:', err);
    } finally {
      setSummaryLoading(false);
    }
  }, [restaurantId, summaryPeriod, summaryCustomStart, summaryCustomEnd]);

  const handleSummaryPeriodChange = useCallback((period) => {
    setSummaryPeriod(period);
    setSummaryData(null);
    if (period !== 'custom') {
      fetchSummaryData(period);
    }
  }, [fetchSummaryData]);

  const handleSummaryCustomApply = useCallback(() => {
    if (summaryCustomStart && summaryCustomEnd) {
      fetchSummaryData('custom');
    }
  }, [summaryCustomStart, summaryCustomEnd, fetchSummaryData]);

  // Auto-fetch summary when view is summary and restaurantId loads
  useEffect(() => {
    if (activeView === 'summary' && restaurantId && !summaryData && !summaryLoading) {
      fetchSummaryData();
    }
  }, [activeView, restaurantId]);

  // Auto-fetch scheduled orders when view is scheduled and restaurantId loads
  useEffect(() => {
    if (activeView === 'scheduled' && restaurantId && scheduledOrders.length === 0 && !scheduledLoading) {
      fetchScheduledOrders();
    }
    if (activeView === 'bookings' && restaurantId && bookingsData.length === 0 && !bookingsLoading) {
      fetchBookingsData();
      loadBookingMeta();
    }
  }, [activeView, restaurantId]);

  // Refetch bookings when filters change
  useEffect(() => {
    if (activeView === 'bookings' && restaurantId) {
      fetchBookingsData();
    }
  }, [bookingsFilters]);

  const toggleSummarySort = (field) => {
    if (summarySortBy === field) {
      setSummarySortDir(d => d === 'desc' ? 'asc' : 'desc');
    } else {
      setSummarySortBy(field);
      setSummarySortDir('desc');
    }
  };

  const summaryCatOf = (i) => i.category || 'Uncategorized';
  // Report groups (Food, Drinks, …) set up in Reports → Category Sales: pick a group in the category
  // filter, or see "Groups by day". Restaurants without groups see nothing new.
  const summaryGroupsInfo = useSummaryGroups(restaurantId, summaryData?.dateRange?.start, summaryData?.dateRange?.end, salesScopeOwn);
  const summaryHasGroups = summaryGroupsInfo.groups.length > 0;
  const [summaryGroupSetupOpen, setSummaryGroupSetupOpen] = useState(false);
  const summaryPickedGroup = summaryCategory.startsWith(GROUP_PREFIX) ? summaryCategory.slice(GROUP_PREFIX.length) : '';
  const summaryInCategory = useCallback((cat) => {
    if (!summaryCategory) return true;
    if (summaryPickedGroup) return summaryGroupsInfo.groupOf(cat) === summaryPickedGroup;
    return cat === summaryCategory;
  }, [summaryCategory, summaryPickedGroup, summaryGroupsInfo.groupOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const summaryCategoryLabel = summaryPickedGroup ? (summaryGroupsInfo.groups.find(g => g.id === summaryPickedGroup)?.name || summaryPickedGroup) : summaryCategory;
  // Categories present in this period (for the filter), biggest revenue first
  const summaryCategoryOptions = useMemo(() => {
    const m = {};
    (summaryData?.items || []).forEach(i => {
      const c = summaryCatOf(i);
      if (!m[c]) m[c] = { name: c, items: 0, revenue: 0 };
      m[c].items += 1;
      m[c].revenue += i.revenue || 0;
    });
    return Object.values(m).sort((a, b) => b.revenue - a.revenue);
  }, [summaryData?.items]);

  // A category that isn't in the newly loaded period → back to All
  useEffect(() => {
    if (!summaryCategory) return;
    if (summaryCategory.startsWith(GROUP_PREFIX)) {
      if (summaryGroupsInfo.groups.length && !summaryGroupsInfo.groups.some(g => GROUP_PREFIX + g.id === summaryCategory)) setSummaryCategory('');
      return;
    }
    if (!summaryCategoryOptions.some(c => c.name === summaryCategory)) setSummaryCategory('');
  }, [summaryCategoryOptions, summaryCategory, summaryGroupsInfo.groups]);
  // "Groups by day" only while the restaurant has groups
  useEffect(() => { if (summaryGroupBy === 'groups' && !summaryHasGroups) setSummaryGroupBy('item'); }, [summaryGroupBy, summaryHasGroups]);

  const filteredSummaryItems = useMemo(() => {
    if (!summaryData?.items) return [];
    let items = [...summaryData.items];
    if (summaryCategory) items = items.filter(i => summaryInCategory(summaryCatOf(i)));
    if (summarySearch) {
      const term = summarySearch.toLowerCase();
      items = items.filter(i => i.name.toLowerCase().includes(term) || summaryCatOf(i).toLowerCase().includes(term));
    }
    items.sort((a, b) => {
      let cmp = 0;
      if (summarySortBy === 'quantity') cmp = a.quantity - b.quantity;
      else if (summarySortBy === 'revenue') cmp = a.revenue - b.revenue;
      else cmp = a.name.localeCompare(b.name);
      return summarySortDir === 'desc' ? -cmp : cmp;
    });
    return items;
  }, [summaryData?.items, summarySearch, summarySortBy, summarySortDir, summaryCategory, summaryInCategory]);

  // Category totals of the items shown (same filter/search), for the "Categories" view + export
  const summaryCategoryRows = useMemo(() => {
    const m = {};
    filteredSummaryItems.forEach(i => {
      const c = summaryCatOf(i);
      if (!m[c]) m[c] = { name: c, items: 0, quantity: 0, revenue: 0 };
      m[c].items += 1;
      m[c].quantity += i.quantity || 0;
      m[c].revenue += i.revenue || 0;
    });
    const rows = Object.values(m);
    rows.sort((a, b) => {
      let cmp = 0;
      if (summarySortBy === 'quantity') cmp = a.quantity - b.quantity;
      else if (summarySortBy === 'revenue') cmp = a.revenue - b.revenue;
      else cmp = a.name.localeCompare(b.name);
      return summarySortDir === 'desc' ? -cmp : cmp;
    });
    return rows;
  }, [filteredSummaryItems, summarySortBy, summarySortDir]);

  // Rows for CSV / Excel: items (with Category) + category totals
  const buildItemSalesExport = () => {
    const items = filteredSummaryItems;
    const totalRev = items.reduce((s, i) => s + i.revenue, 0);
    const pct = (v) => (totalRev > 0 ? ((v / totalRev) * 100).toFixed(1) : '0.0') + '%';
    const itemRows = [['#', 'Item', 'Category', 'Qty', 'Revenue', '% of Total']];
    items.forEach((item, idx) => itemRows.push([idx + 1, item.name, summaryCatOf(item), item.quantity, item.revenue, pct(item.revenue)]));
    itemRows.push(['', 'Total', '', items.reduce((s, i) => s + i.quantity, 0), totalRev, '100%']);
    const catRows = [['#', 'Category', 'Items', 'Qty', 'Revenue', '% of Total']];
    summaryCategoryRows.forEach((c, idx) => catRows.push([idx + 1, c.name, c.items, c.quantity, Math.round(c.revenue * 100) / 100, pct(c.revenue)]));
    catRows.push(['', 'Total', items.length, items.reduce((s, i) => s + i.quantity, 0), totalRev, '100%']);
    const suffix = `${summaryPeriod}${summaryCategoryLabel ? '-' + summaryCategoryLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-') : ''}`;
    return { itemRows, catRows, suffix };
  };

  // Item-wise Sales → "Date-wise": the same items day by day (the sales-comparison report, by day,
  // up to one year). Category filter and search apply as in the other two views.
  const [summaryDaily, setSummaryDaily] = useState({ key: '', data: null, loading: false, error: '' });
  const summaryRangeStart = summaryData?.dateRange?.start, summaryRangeEnd = summaryData?.dateRange?.end;
  useEffect(() => {
    if (summaryGroupBy !== 'date' || !restaurantId || !summaryRangeStart || !summaryRangeEnd) return undefined;
    const key = `${restaurantId}|${summaryRangeStart}|${summaryRangeEnd}`;
    if (summaryDaily.key === key && (summaryDaily.data || summaryDaily.error)) return undefined;
    let live = true;
    setSummaryDaily({ key, data: null, loading: true, error: '' });
    const qs = new URLSearchParams({ by: 'day', startDate: summaryRangeStart, endDate: summaryRangeEnd, view: 'rows' });
    apiClient.request(`/api/analytics/${restaurantId}/sales-comparison?${qs}`)
      .then(d => { if (live) setSummaryDaily({ key, data: d, loading: false, error: '' }); })
      .catch(e => {
        if (!live) return;
        const msg = /62 days|one year/.test(e?.message || '') ? 'Date-wise works for up to one year — please pick a shorter date range.' : (e?.message || 'Could not load the day-by-day sales');
        setSummaryDaily({ key, data: null, loading: false, error: msg });
      });
    return () => { live = false; };
  }, [summaryGroupBy, restaurantId, summaryRangeStart, summaryRangeEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  // [{ day: 'YYYY-MM-DD', quantity, revenue, items: [{ name, category, quantity, revenue }] }], oldest day first
  const summaryDailyRows = useMemo(() => {
    const d = summaryDaily.data;
    if (!d || !Array.isArray(d.items)) return [];
    const catName = {};
    (d.categories || []).forEach(c => { if (c && c.key != null) catName[c.key] = c.name || c.key; });
    // Same category as the Items view (an item sold under two categories is shown under its main one)
    const itemCat = {};
    (summaryData?.items || []).forEach(i => { if (i && i.name) itemCat[String(i.name).toLowerCase()] = summaryCatOf(i); });
    const term = (summarySearch || '').toLowerCase();
    const days = {};
    d.items.forEach(it => {
      const category = itemCat[String(it.name || '').toLowerCase()] || catName[it.cat] || it.cat || 'Uncategorized';
      if (!summaryInCategory(category)) return;
      const name = it.size ? `${it.name} · ${it.size}` : it.name;
      if (term && !String(name).toLowerCase().includes(term) && !category.toLowerCase().includes(term)) return;
      Object.keys(it.qty || {}).forEach(day => {
        const quantity = Number(it.qty[day]) || 0, revenue = Number(it.amount && it.amount[day]) || 0;
        if (!quantity && !revenue) return;
        if (!days[day]) days[day] = { day, items: [], byKey: {}, quantity: 0, revenue: 0 };
        const g = days[day], k = `${name}\u0000${category}`;
        if (!g.byKey[k]) { g.byKey[k] = { name, category, quantity: 0, revenue: 0 }; g.items.push(g.byKey[k]); }
        g.byKey[k].quantity += quantity;
        g.byKey[k].revenue += revenue;
        g.quantity += quantity;
        g.revenue += revenue;
      });
    });
    return Object.values(days).sort((a, b) => a.day.localeCompare(b.day))
      .map(({ byKey, ...g }) => ({ ...g, revenue: Math.round(g.revenue * 100) / 100, items: g.items.sort((x, y) => y.revenue - x.revenue) }));
  }, [summaryDaily.data, summaryData?.items, summaryCategory, summarySearch, summaryInCategory]);
  const summaryDayLabel = (day) => {
    const dt = new Date(`${day}T12:00:00Z`);
    return Number.isNaN(dt.getTime()) ? day : dt.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };
  // Export rows for the Date-wise view: one row per day × item, and the day totals
  const buildDailySalesExport = () => {
    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const rows = [['Date', 'Item', 'Category', 'Qty', 'Revenue']];
    const dayRows = [['Date', 'Items', 'Qty', 'Revenue']];
    let q = 0, rev = 0;
    summaryDailyRows.forEach(g => {
      g.items.forEach(i => rows.push([g.day, i.name, i.category, i.quantity, r2(i.revenue)]));
      dayRows.push([g.day, g.items.length, g.quantity, r2(g.revenue)]);
      q += g.quantity; rev += g.revenue;
    });
    // Each item over the whole period (days it sold, qty, revenue), biggest revenue first
    const itemTot = {};
    summaryDailyRows.forEach(g => g.items.forEach(i => {
      const k = `${i.name}\u0000${i.category}`;
      if (!itemTot[k]) itemTot[k] = { name: i.name, category: i.category, days: 0, quantity: 0, revenue: 0 };
      itemTot[k].days += 1;
      itemTot[k].quantity += i.quantity;
      itemTot[k].revenue += i.revenue;
    }));
    const itemRows = [['Item', 'Category', 'Days sold', 'Qty', 'Revenue']];
    Object.values(itemTot).sort((x, y) => y.revenue - x.revenue)
      .forEach(t2 => itemRows.push([t2.name, t2.category, t2.days, r2(t2.quantity), r2(t2.revenue)]));
    rows.push(['Total', '', '', q, r2(rev)]);
    dayRows.push(['Total', '', q, r2(rev)]);
    itemRows.push(['Total', '', '', r2(q), r2(rev)]);
    const suffix = `${summaryPeriod}${summaryCategoryLabel ? '-' + summaryCategoryLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-') : ''}`;
    return { rows, dayRows, itemRows, suffix };
  };

  const summaryPeriods = [
    { key: 'today', label: t('orderHistory.summaryToday') },
    { key: 'yesterday', label: t('orderHistory.summaryYesterday') },
    { key: '7d', label: t('orderHistory.summary7Days') },
    { key: '30d', label: t('orderHistory.summary30Days') },
    { key: 'custom', label: t('orderHistory.summaryCustom') },
  ];

  // QR order approval: Approve / Reject a customer order that is waiting (also in the POS panel).
  const decideHeldOrder = async (orderId, action, done) => {
    let reason = '';
    if (action === 'reject') {
      const r = typeof window !== 'undefined' ? window.prompt('Reject this order? Reason for the customer (optional):', '') : '';
      if (r === null) return; // cancelled
      reason = r.trim();
    }
    try {
      await apiClient.decideQrOrder(orderId, action, reason);
      if (typeof done === 'function') done();
      fetchOrders(false);
    } catch (e) {
      alert(e?.message || 'Could not update the order');
    }
  };

  // Paytm QR order: ask Paytm now (the order is placed automatically once Paytm confirms).
  const checkPaytmPayment = async (orderId, done) => {
    try {
      const r = await apiClient.checkPaytmPayment(orderId);
      if (r?.placed) alert('Payment received — the order is now placed.');
      else if (r?.status === 'cancelled') alert(r?.refundStatus ? `Order cancelled — refund: ${r.refundStatus.replace(/_/g, ' ')}` : 'The guest did not complete the payment — order cancelled.');
      else if (r?.status === 'pending_payment') {
        const why = { NO_RECORD_FOUND: 'the guest has not paid yet', TXN_FAILURE: 'their last try failed', PENDING: 'the bank is still processing it' }[r?.lastStatus] || '';
        alert(`Still waiting for the guest's Paytm payment${why ? ` — ${why}` : ''}. It is placed automatically once paid, or cancelled after 20 minutes.`);
      }
      if (typeof done === 'function' && r?.status !== 'pending_payment') done();
      fetchOrders(false);
    } catch (e) {
      alert(e?.message || 'Could not check the payment');
    }
  };

  const OrderDetailsModal = ({ order, onClose }) => {
    if (!order) return null;
    const statusStyle = getStatusStyle(order.status, order.orderFlow, order.lastStatus, order);
    const breakdown = getOrderBreakdown(order);
    const orderTotal = breakdown.total;
    const subtotal = breakdown.subtotal;
    const modalSourceChip = getOrderSourceChip(order);
    const roomVal = order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber;

    return (
      <div
        className={`fixed inset-0 flex items-center justify-center ${isMobileEmbed ? 'pb-16' : ''}`}
        style={{ zIndex: 10100, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', padding: isMobileEmbed ? '8px' : undefined }}
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <div className={`bg-white w-full max-w-2xl rounded-xl shadow-2xl flex flex-col overflow-hidden ${isMobileEmbed ? '' : 'max-h-[92vh]'}`} style={isMobileEmbed ? { maxHeight: 'calc(var(--app-height, 85vh) - 60px)' } : {}}>
          {/* Header */}
          <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-gray-900 flex items-center justify-center">
                <span className="text-white font-bold text-sm">#{orderDisplayNumber(order)}</span>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide"
                    style={{ backgroundColor: statusStyle.bg, color: statusStyle.text }}
                  >
                    {statusStyle.label}
                  </span>
                  {modalSourceChip && (
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${modalSourceChip.className}`}>
                      {modalSourceChip.label}
                    </span>
                  )}
                  {order.subRestaurantName && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '2px 6px', backgroundColor: '#fff7ed', color: '#9a3412', borderRadius: '4px', fontSize: '10px', fontWeight: '600', border: '1px solid #fed7aa' }}>
                      <FaStore size={8} /> {order.subRestaurantName}
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-400 mt-0.5 flex items-center gap-1">
                  <FaClock className="text-[10px]" /> {formatDate(order.createdAt)}
                </div>
              </div>
            </div>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
              <FaTimes className="text-gray-400 text-sm" />
            </button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto">
            {/* Info strip */}
            <div className="grid grid-cols-4 divide-x divide-gray-100 border-b border-gray-100 bg-gray-50/50">
              <div className="px-4 py-3">
                <div className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mb-1">{t('orderHistory.customer')}</div>
                <div className="text-sm font-semibold text-gray-900 truncate">{order.customerDisplay?.name || t('orderHistory.walkIn')}</div>
                <div className="text-xs text-gray-400 truncate">{order.customerDisplay?.phone || '—'}</div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mb-1">
                  {roomVal ? t('orderHistory.room') : t('orderHistory.table')}
                </div>
                <div className="text-sm font-semibold text-gray-900">
                  {roomVal || tableLabel(order.customerDisplay?.tableNumber || order.tableNumber) || '—'}
                </div>
                <div className="text-xs text-gray-400 capitalize truncate">
                  {roomVal ? t('orderHistory.hotelRoom') : (order.customerDisplay?.floorName || '—')}
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mb-1">{t('common.category')}</div>
                <div className="text-sm font-semibold text-gray-900 capitalize">{order.orderType?.replace('-', ' ') || t('orderHistory.type.dineIn')}</div>
                <div className="text-xs text-gray-400 capitalize">{paymentDisplayLabel(order, t('orderHistory.unpaid'))}{mpesaRefOf(order) && <span className="normal-case font-mono"> · {mpesaRefOf(order)}</span>}</div>
              </div>
              <div className="px-4 py-3" style={{ position: 'relative' }}>
                <div className="text-[10px] text-gray-400 uppercase tracking-wider font-medium mb-1">Assigned Staff</div>
                {editingStaffOrderId === order.id ? (
                  <div style={{ position: 'relative' }}>
                    <input
                      autoFocus
                      type="text"
                      placeholder="Search or type name..."
                      value={displayStaffQuery}
                      onFocus={() => { fetchHistoryStaffList(); setHistoryStaffDropdownOpen(true); }}
                      onBlur={() => setTimeout(() => {
                        setHistoryStaffDropdownOpen(false);
                        if (displayStaffQuery.trim()) {
                          handleReassignStaff(order, { name: displayStaffQuery.trim(), id: null });
                        } else if (!displayStaffQuery && !reassigningStaff) {
                          setEditingStaffOrderId(null);
                        }
                      }, 200)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDisplayStaffQuery(val);
                        clearTimeout(staffQueryDebounceRef.current);
                        staffQueryDebounceRef.current = setTimeout(() => setHistoryStaffQuery(val), 300);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && displayStaffQuery.trim()) {
                          clearTimeout(staffQueryDebounceRef.current);
                          setHistoryStaffQuery(displayStaffQuery);
                          e.target.blur();
                        } else if (e.key === 'Escape') {
                          setHistoryStaffQuery('');
                          setDisplayStaffQuery('');
                          setEditingStaffOrderId(null);
                          setHistoryStaffDropdownOpen(false);
                        }
                      }}
                      style={{
                        width: '100%',
                        padding: '4px 8px',
                        border: '2px solid #3b82f6',
                        borderRadius: '6px',
                        fontSize: '12px',
                        color: '#1f2937',
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                    {historyStaffDropdownOpen && filteredHistoryStaff.length > 0 && (
                      <div style={{
                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 100,
                        background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.12)', maxHeight: '150px', overflow: 'auto', marginTop: '4px',
                      }}>
                        {filteredHistoryStaff.map(s => (
                          <div key={s.id} onMouseDown={(e) => {
                            e.preventDefault();
                            handleReassignStaff(order, { name: s.name, id: s.id });
                          }} style={{
                            padding: '6px 10px', cursor: 'pointer', fontSize: '11px',
                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                            borderBottom: '1px solid #f8fafc',
                          }}
                            onMouseEnter={(e) => e.currentTarget.style.background = '#f8fafc'}
                            onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                          >
                            <span style={{ fontWeight: 500, color: '#1f2937' }}>{s.name}</span>
                            <span style={{ fontSize: '9px', color: '#9ca3af' }}>{s.role}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    onClick={() => {
                      setEditingStaffOrderId(order.id);
                      setHistoryStaffQuery('');
                      setDisplayStaffQuery('');
                      setHistoryStaffFetched(false);
                    }}
                    style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                    title="Click to assign or reassign staff"
                  >
                    <div className="text-sm font-semibold text-gray-900 truncate">
                      {order.assignedStaff?.name || <span className="text-gray-400 font-normal">Not assigned</span>}
                    </div>
                    <FaEdit size={10} className="text-gray-400 flex-shrink-0" />
                  </div>
                )}
                {reassigningStaff && editingStaffOrderId === order.id && (
                  <div className="text-[10px] text-blue-500 mt-0.5">Saving...</div>
                )}
              </div>
            </div>

            {/* Items */}
            <div className="px-5 py-4">
              <div className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">{t('orderHistory.items')}</div>
              <div className="space-y-0 divide-y divide-gray-50">
                {order.items?.map((item, i) => (
                  <div key={i} className="flex items-start justify-between py-2.5">
                    <div className="flex-1 min-w-0 pr-4">
                      <div className="text-sm font-medium text-gray-900">
                        {item.name}
                        {item.isCustomItem && (
                          <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-700 border border-purple-200">
                            CUSTOM
                          </span>
                        )}
                        {item.priceEdited && (
                          <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-700 border border-amber-200">
                            PRICE EDITED
                          </span>
                        )}
                      </div>
                      {item.priceEdited && item.menuPrice != null && (
                        <div className="text-[11px] text-amber-600 mt-0.5">
                          Menu: <span className="line-through">{formatCurrency(item.menuPrice)}</span> &rarr; {formatCurrency(item.price)}
                        </div>
                      )}
                      {(item.selectedVariant || item.variant) && (
                        <span className="text-[11px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded mt-0.5 inline-block">
                          Variant: {(item.selectedVariant || item.variant)?.name || item.selectedVariant || item.variant}
                        </span>
                      )}
                      {(item.selectedCustomizations?.length > 0 || item.addons?.length > 0) && (
                        <div className="text-[11px] text-gray-400 mt-0.5">+ {(item.selectedCustomizations || item.addons).map(a => a.name).join(', ')}</div>
                      )}
                      {item.notes && (
                        <div className="text-[11px] text-amber-600 mt-0.5 italic">{item.notes}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[11px] text-gray-400 w-14 text-right">{formatCurrency(item.price)}</span>
                      <span className="text-xs text-gray-400 w-8 text-center">x{item.quantity}</span>
                      <span className="text-sm font-semibold text-gray-900 w-20 text-right">{formatCurrency(item.total || (item.price * item.quantity))}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {order.notes && (
              <div className="mx-5 mb-4 px-3 py-2.5 bg-amber-50 rounded-lg text-xs text-amber-800">
                <span className="font-semibold">{t('orderHistory.orderNote')}:</span> {order.notes}
              </div>
            )}

            {/* Delivery Info */}
            {(order.deliveryInfo?.personName || order.deliveryInfo?.personPhone || order.deliveryAddress) && (
              <div className="mx-5 mb-4 px-3 py-2.5 bg-blue-50 rounded-lg text-xs text-blue-800">
                <div className="font-semibold mb-1.5 flex items-center gap-1.5">
                  <FaTruck className="text-[10px]" /> Delivery Details
                </div>
                {order.deliveryInfo?.personName && (
                  <div className="flex items-center gap-1 mb-0.5">
                    <span className="text-blue-500">Person:</span> <span className="font-medium">{order.deliveryInfo.personName}</span>
                  </div>
                )}
                {order.deliveryInfo?.personPhone && (
                  <div className="flex items-center gap-1 mb-0.5">
                    <span className="text-blue-500">Phone:</span> <span className="font-medium">{order.deliveryInfo.personPhone}</span>
                  </div>
                )}
                {order.deliveryAddress && (
                  <div className="flex items-center gap-1 mb-0.5">
                    <span className="text-blue-500">Address:</span> <span className="font-medium">{deliveryAddressText(order)}</span>
                  </div>
                )}
                {order.deliveryInfo?.cashHandedOver && (
                  <div className="mt-1 text-[11px] text-green-700 bg-green-50 px-2 py-0.5 rounded inline-block">Cash handed over</div>
                )}
              </div>
            )}

            {/* Billing breakdown */}
            <div className="mx-5 mb-4 bg-gray-50 rounded-lg p-4">
              <div className="space-y-2">
                <div className="flex justify-between text-sm text-gray-500">
                  <span>{t('orderHistory.subtotal')}</span>
                  <span className="font-medium">{formatCurrency(subtotal)}</span>
                </div>
                {/* Offer discount with name */}
                {(order.discountAmount > 0 || order.offerDiscount > 0) && (
                  <div className="flex justify-between text-sm text-green-600">
                    <span>{t('orderHistory.offerDiscount')}{(() => {
                      const n = typeof order.appliedOffer === 'string' ? order.appliedOffer : (order.appliedOffer?.name || order.selectedOfferName);
                      return n ? ` (${n})` : '';
                    })()}</span>
                    <span className="font-medium">-{formatCurrency(order.discountAmount || order.offerDiscount)}</span>
                  </div>
                )}
                {/* Manual discount */}
                {order.manualDiscount > 0 && (
                  <div className="flex justify-between text-sm text-green-600">
                    <span>{t('orderHistory.manualDiscount')}{order.manualDiscountType === 'percentage' && order.manualDiscountValue ? ` (${order.manualDiscountValue}%)` : ''}</span>
                    <span className="font-medium">-{formatCurrency(order.manualDiscount)}</span>
                  </div>
                )}
                {/* Loyalty discount */}
                {order.loyaltyDiscount > 0 && (
                  <div className="flex justify-between text-sm" style={{ color: '#b45309' }}>
                    <span>{t('orderHistory.loyaltyRedeem')}{order.redeemLoyaltyPoints ? ` (${order.redeemLoyaltyPoints} pts)` : ''}</span>
                    <span className="font-medium">-{formatCurrency(order.loyaltyDiscount)}</span>
                  </div>
                )}
                {/* Coupon discount */}
                {order.couponDiscount > 0 && (
                  <div className="flex justify-between text-sm text-purple-600">
                    <span>Coupon{order.couponCode ? ` (${order.couponCode})` : ''}</span>
                    <span className="font-medium">-{formatCurrency(order.couponDiscount)}</span>
                  </div>
                )}
                {order.serviceChargeAmount > 0 && (
                  <div className="flex justify-between text-sm text-gray-500">
                    <span>{t('orderHistory.serviceCharge')} {order.serviceChargeRate ? `(${order.serviceChargeRate}%)` : ''}</span>
                    <span className="font-medium">{formatCurrency(order.serviceChargeAmount)}</span>
                  </div>
                )}
                {/* Per-tax breakdown */}
                {order.taxBreakdown && order.taxBreakdown.length > 0 ? (
                  order.taxBreakdown.map((tax, idx) => (
                    <div key={idx} className="flex justify-between text-sm text-gray-500">
                      <span>{tax.name} ({tax.rate}%){tax.inclusive ? ' (Incl.)' : ''}</span>
                      <span className="font-medium">{formatCurrency(tax.amount || 0)}</span>
                    </div>
                  ))
                ) : breakdown.taxAmount > 0 ? (
                  <div className="flex justify-between text-sm text-gray-500">
                    <span>{t('orderHistory.tax')}</span>
                    <span className="font-medium">{formatCurrency(breakdown.taxAmount)}</span>
                  </div>
                ) : null}
                {order.tipAmount > 0 && (
                  <div className="flex justify-between text-sm text-gray-500">
                    <span>{t('orderHistory.tip')} {order.tipPercentage ? `(${order.tipPercentage}%)` : ''}</span>
                    <span className="font-medium">{formatCurrency(order.tipAmount)}</span>
                  </div>
                )}
                {order.roundOffAmount != null && order.roundOffAmount !== 0 && (
                  <div className="flex justify-between text-sm text-gray-400">
                    <span>{t('orderHistory.roundOff')}</span>
                    <span className="font-medium">{order.roundOffAmount > 0 ? '+' : ''}{formatCurrency(order.roundOffAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-gray-200 mt-1">
                  <span className="text-base font-bold text-gray-900">{t('orderHistory.total')}</span>
                  <span className="text-base font-bold text-red-600">{formatCurrency(orderTotal)}</span>
                </div>
                {order.taxInclusiveMode === 'inclusive' && (
                  <div className="text-[10px] text-gray-400 text-right mt-0.5">(Tax inclusive pricing)</div>
                )}
                {order.taxInclusiveMode === 'mixed' && (
                  <div className="text-[10px] text-gray-400 text-right mt-0.5">(Mixed tax: some items inclusive)</div>
                )}
              </div>

              {/* Wallet Applied */}
              {order.walletRedeemAmount > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200 text-sm">
                  <div className="flex justify-between" style={{ color: '#2563eb' }}>
                    <span className="font-medium">{t('orderHistory.walletApplied')}</span>
                    <span className="font-medium">-{formatCurrency(order.walletRedeemAmount)}</span>
                  </div>
                  <div className="flex justify-between mt-1">
                    <span className="font-bold text-gray-900">{t('orderHistory.amountToPay')}</span>
                    <span className="font-bold text-gray-900">{formatCurrency(Math.max(0, orderTotal - order.walletRedeemAmount))}</span>
                  </div>
                </div>
              )}

              {/* Split payments */}
              {order.splitPayments && order.splitPayments.length > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">{t('orderHistory.splitPayment')}</div>
                  {order.splitPaymentsStale && (
                    <div className="text-[10px] text-amber-600 bg-amber-50 rounded px-2 py-1 mb-1.5">Split amounts don&apos;t match updated total. Please re-split.</div>
                  )}
                  {order.splitPayments.map((sp, i) => (
                    <div key={i} className="flex justify-between text-xs text-gray-500">
                      <span className="capitalize">{sp.method}</span>
                      <span>{formatCurrency(sp.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Split Bill — per-guest split (equal / by item / by amount) */}
              {order.splitBill && Array.isArray(order.splitBill.splits) && order.splitBill.splits.length > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-2">
                    Split Bill · {order.splitBill.method === 'by-item' ? 'By Item' : order.splitBill.method === 'by-amount' ? 'By Amount' : 'Equal'} · {order.splitBill.splits.length} guests
                  </div>
                  <div className="space-y-2">
                    {order.splitBill.splits.map((s, i) => (
                      <div key={i} className="bg-white rounded-lg border border-gray-100 px-3 py-2">
                        <div className="flex justify-between items-center">
                          <span className="text-xs font-semibold text-gray-800">{s.guestName || s.guestLabel || `Guest ${(typeof s.guestIndex === 'number' ? s.guestIndex : i) + 1}`}</span>
                          <span className="text-xs font-bold text-gray-900">{formatCurrency(s.totalAmount || 0)}</span>
                        </div>
                        <div className="text-[10px] text-gray-400 capitalize mt-0.5">{s.paymentMethod || 'cash'}{s.paid ? ' · paid' : ''}</div>
                        {Array.isArray(s.items) && s.items.length > 0 && (
                          <div className="mt-1 pt-1 border-t border-gray-50 space-y-0.5">
                            {s.items.map((it, j) => (
                              <div key={j} className="flex justify-between text-[10px] text-gray-500">
                                <span>{it.quantity || 1}x {it.name}</span>
                                <span>{formatCurrency(it.total || (it.price || 0) * (it.quantity || 1))}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {order.cashReceived > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200 text-xs text-gray-500">
                  <div className="flex justify-between"><span>{t('orderHistory.cashReceived')}</span><span>{formatCurrency(order.cashReceived)}</span></div>
                  {order.changeReturned > 0 && (
                    <div className="flex justify-between text-green-600 mt-0.5"><span>{t('orderHistory.changeReturned')}</span><span>{formatCurrency(order.changeReturned)}</span></div>
                  )}
                </div>
              )}
              {(order.paidAmount > 0 || order.outstandingAmount > 0) && (
                <div className="mt-3 pt-3 border-t border-gray-200 text-xs">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">{t('orderHistory.paymentStatus')}</div>
                  {order.paidAmount > 0 && (
                    <div className="flex justify-between text-green-600"><span>{t('orderHistory.paid').replace(':','')}</span><span>{formatCurrency(order.paidAmount)}</span></div>
                  )}
                  {order.outstandingAmount > 0 && (
                    <div className="flex justify-between text-red-600 font-semibold mt-0.5"><span>{t('orderHistory.outstanding')}</span><span>{formatCurrency(order.outstandingAmount)}</span></div>
                  )}
                </div>
              )}

              {/* Comp/Void items */}
              {order.compItems && order.compItems.length > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200 text-xs">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Comp Items</div>
                  {order.compItems.map((ci, i) => (
                    <div key={i} className="flex justify-between text-gray-500">
                      <span>{ci.name || ci.itemName} x{ci.quantity || 1}</span>
                      <span className="text-green-600">{ci.reason || 'Complimentary'}</span>
                    </div>
                  ))}
                </div>
              )}
              {order.voidItems && order.voidItems.length > 0 && (
                <div className="mt-3 pt-3 border-t border-gray-200 text-xs">
                  <div className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1">Void Items</div>
                  {order.voidItems.map((vi, i) => (
                    <div key={i} className="flex justify-between text-gray-500">
                      <span>{vi.name || vi.itemName} x{vi.quantity || 1}</span>
                      <span className="text-red-500">{vi.reason || 'Voided'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Footer buttons */}
          <div className="px-5 py-3 border-t border-gray-100 flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2.5 bg-gray-100 text-gray-700 font-medium text-sm rounded-lg hover:bg-gray-200 transition-colors"
            >
              {t('orderHistory.close')}
            </button>
            {(order.paymentStatus === 'partial' || order.outstandingAmount > 0) && order.status === 'completed' && (
              <button
                onClick={() => { handleMarkPaid(order.id); onClose(); }}
                className="flex-1 px-4 py-2.5 bg-amber-500 text-white font-medium text-sm rounded-lg hover:bg-amber-600 transition-colors flex items-center justify-center gap-2"
              >
                <FaWallet /> {t('orderHistory.markAsPaid')}
              </button>
            )}
            {order.status === 'pending_payment' && (
              <button
                onClick={() => checkPaytmPayment(order.id, onClose)}
                className="flex-1 px-4 py-2.5 bg-blue-600 text-white font-medium text-sm rounded-lg hover:bg-blue-700 transition-colors"
              >
                ⟳ Check payment
              </button>
            )}
            {order.status === 'awaiting_approval' && (
              <>
                <button
                  onClick={() => decideHeldOrder(order.id, 'approve', onClose)}
                  className="flex-1 px-4 py-2.5 bg-green-600 text-white font-medium text-sm rounded-lg hover:bg-green-700 transition-colors"
                >
                  ✓ Approve
                </button>
                <button
                  onClick={() => decideHeldOrder(order.id, 'reject', onClose)}
                  className="flex-1 px-4 py-2.5 bg-white text-red-600 border border-red-200 font-medium text-sm rounded-lg hover:bg-red-50 transition-colors"
                >
                  ✕ Reject
                </button>
              </>
            )}
            {order.status !== 'completed' && !isHeldStatus(order.status) && !order.orderFlow?.isDirectBilling && (
            <button
              onClick={() => { handleEditOrder(order.id); onClose(); }}
              className="flex-1 px-4 py-2.5 bg-gray-900 text-white font-medium text-sm rounded-lg hover:bg-gray-800 transition-colors"
            >
              {t('orderHistory.editOrder')}
            </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const FilterDropdown = ({ isOpen, onToggle, selectedValue, options, onSelect, placeholder, icon: Icon }) => (
    <div className="relative custom-dropdown">
      <button
        onClick={onToggle}
        className={`w-full px-3 py-1.5 text-left bg-white border rounded-lg flex items-center justify-between text-sm font-medium transition-all whitespace-nowrap ${isOpen ? 'border-red-400 ring-1 ring-red-100 shadow-sm' : selectedValue !== 'all' ? 'border-red-300 bg-red-50 text-red-700' : 'border-gray-200 hover:border-gray-300'}`}
      >
        <div className="flex items-center gap-1.5 truncate">
          {Icon && <Icon className="text-gray-400 text-[10px]" />}
          <span className={selectedValue !== 'all' ? 'text-red-700' : 'text-gray-700'}>{options.find(opt => opt.value === selectedValue)?.label || placeholder}</span>
        </div>
        <FaChevronDown className={`text-gray-400 text-[10px] ml-1.5 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="absolute z-20 min-w-[180px] mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-56 overflow-auto">
          {options.map((option) => (
            <button
              key={option.value}
              onClick={() => { onSelect(option.value); onToggle(); }}
              className={`w-full px-3 py-2 text-left text-sm transition-colors first:rounded-t-lg last:rounded-b-lg ${selectedValue === option.value ? 'bg-red-50 text-red-700 font-semibold' : 'text-gray-700 hover:bg-gray-50'}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  if (loading && orders.length === 0) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-14 h-14 rounded-full border-[3px] border-gray-200" />
            <div className="absolute inset-0 w-14 h-14 rounded-full border-[3px] border-transparent border-t-red-500 animate-spin" />
            <FaReceipt className="absolute inset-0 m-auto text-red-400 text-lg" />
          </div>
          <div className="text-center">
            <p className="text-sm font-medium text-gray-700">{t('orderHistory.loadingOrders')}</p>
            <p className="text-xs text-gray-400 mt-0.5">{t('orderHistory.fetchingData')}</p>
          </div>
        </div>
      </div>
    );
  }

  const statusOptions = [
    { value: 'all', label: t('orderHistory.status.all') },
    { value: 'pending', label: t('orderHistory.status.pending') },
    { value: 'confirmed', label: t('orderHistory.status.confirmed') },
    { value: 'completed', label: t('orderHistory.status.completed') },
    { value: 'cancelled', label: t('orderHistory.status.cancelled') },
    { value: 'refunded', label: 'Refunded' },
    { value: 'deleted', label: t('orderHistory.status.deleted') }
  ];

  const typeOptions = [
    { value: 'all', label: t('orderHistory.type.all') },
    { value: 'dine-in', label: t('orderHistory.type.dineIn') },
    { value: 'takeaway', label: t('orderHistory.type.takeaway') },
    { value: 'delivery', label: t('orderHistory.type.delivery') },
    { value: 'scheduled', label: 'Scheduled' }
  ];

  const paymentStatusOptions = [
    { value: 'all', label: t('orderHistory.allPayments') },
    { value: 'paid', label: t('orderHistory.fullyPaid') },
    { value: 'partial', label: t('orderHistory.partialPayment') },
    { value: 'unpaid', label: t('orderHistory.unpaid') }
  ];

  const partialPaymentEnabled = restaurant?.billingSettings?.partialPaymentEnabled;

  // Refund access: check refundsEnabled + role restriction
  const canRefund = (() => {
    if (restaurant?.billingSettings?.refundsEnabled === false) return false;
    const refundsRoles = restaurant?.billingSettings?.refundsRoles;
    if (!refundsRoles || refundsRoles.length === 0) return true;
    try {
      const userRole = (JSON.parse(localStorage.getItem('user') || '{}').role || 'waiter').toLowerCase();
      const key = (r) => String(r || '').trim().replace(/\s+/g, ' ').toLowerCase();
      return refundsRoles.some(r => key(r) === key(userRole)); // case / space-insensitive
    } catch { return true; }
  })();

  // ─── KRA eTIMS per-order status + resend ───
  // kraEnabled = show the KRA status badge on every order card (Kenya store with eTIMS on).
  // Display-only, so it works on web too. kraCapable adds the extra requirement for actually
  // (re)sending: the desktop app, where the local VSCU relay lives.
  const kraEnabled = (() => {
    const cs = restaurant?.currencySettings || {};
    const isKenya = cs.countryCode === 'KE' || cs.currencyCode === 'KES';
    return !!(isKenya && restaurant?.etimsConfig?.enabled);
  })();
  const kraCapable = isEtimsCapable();

  // Re-send a sale to KRA (idempotent: backend no-ops if already fiscalised). Recovers orders that
  // failed/timed-out at the VSCU so they still get reported. Desktop-only (needs the VSCU relay).
  const handleResendKra = async (order) => {
    if (!kraCapable) { setDeleteError('Send to KRA from the desktop POS app — the KRA (VSCU) connection runs there.'); setTimeout(() => setDeleteError(null), 5000); return; }
    setResendingKraId(order.id);
    try {
      const res = await fiscaliseOrder(restaurantId, order.id);
      if (res?.etims?.rcptSign) {
        setOrders(prev => prev.map(o => o.id === order.id ? { ...o, etims: res.etims } : o));
        setDeleteSuccess(`Order sent to KRA (invoice #${res.etims.invcNo}).`);
        setTimeout(() => setDeleteSuccess(null), 5000);
      } else if (res?.skipped) {
        setDeleteError('Send to KRA from the desktop POS app.'); setTimeout(() => setDeleteError(null), 5000);
      } else {
        setDeleteError('KRA did not confirm the sale — check eTIMS diagnostics.'); setTimeout(() => setDeleteError(null), 6000);
      }
    } catch (e) {
      setDeleteError(`KRA send failed: ${e?.message || 'VSCU error'}`); setTimeout(() => setDeleteError(null), 6000);
    } finally {
      setResendingKraId(null);
    }
  };

  // Re-send a REFUND to KRA as a Credit Note (idempotent: reuses the reserved CN number, so it can
  // never create a second credit note). Desktop-only (VSCU relay).
  const handleResendCreditNote = async (order) => {
    if (!kraCapable) { setDeleteError('Send to KRA from the desktop POS app — the KRA (VSCU) connection runs there.'); setTimeout(() => setDeleteError(null), 5000); return; }
    setResendingKraId(order.id);
    try {
      const rfd = order?.etimsCreditNote?.rfdRsnCd || '06';
      const res = await fiscaliseCreditNote(restaurantId, order.id, { rfdRsnCd: rfd });
      if (res?.creditNote?.rcptSign) {
        setOrders(prev => prev.map(o => o.id === order.id ? { ...o, etimsCreditNote: res.creditNote } : o));
        setDeleteSuccess(`Credit note sent to KRA (invoice #${res.creditNote.invcNo}).`);
        setTimeout(() => setDeleteSuccess(null), 5000);
      } else if (res?.skipped) {
        setDeleteError('Send to KRA from the desktop POS app.'); setTimeout(() => setDeleteError(null), 5000);
      } else {
        setDeleteError('KRA did not confirm the credit note — check eTIMS diagnostics.'); setTimeout(() => setDeleteError(null), 6000);
      }
    } catch (e) {
      setDeleteError(`KRA credit note failed: ${e?.message || 'VSCU error'}`); setTimeout(() => setDeleteError(null), 6000);
    } finally {
      setResendingKraId(null);
    }
  };

  // Fully free bill (100% discount) — green COMPLIMENTARY tag with the reason. Only when the
  // restaurant turned on printSettings.complimentaryTag (off by default).
  const renderCompChip = (order, compact) => {
    if (printSettings?.complimentaryTag !== true || !isComplimentaryOrder(order)) return null;
    const why = complimentaryReason(order);
    return (
      <span data-testid="comp-chip" title={why ? `Complimentary: ${why}` : 'Complimentary bill'} className={`inline-flex items-center gap-1 rounded-full font-bold uppercase tracking-wide w-fit ${compact ? 'px-1.5 py-px text-[9px]' : 'px-2 py-px text-[10px]'}`}
        style={{ background: '#d1fae5', color: '#065f46', border: '1px solid #6ee7b7', whiteSpace: 'nowrap' }}>
        Complimentary{why ? ` · ${why}` : ''}
      </span>
    );
  };

  // Refund visibility chip: a PARTIAL refund keeps status 'completed' (order still counts) so nothing
  // on the card otherwise shows it happened; a FULL refund shows the "Refunded" status badge but not
  // the amount. This chip surfaces the refunded amount for BOTH, with reason/date/by in the tooltip.
  // Display-only — the refund amount/status is already stored + accounted server-side.
  const renderRefundChip = (order, compact) => {
    // Customer order paid online (Razorpay / Paytm) but rejected / not placed: its money goes back
    // online (prepaidRefundAmount — never a sale, so not in refundAmount). Show where that refund is.
    const pre = Number(order?.prepaidRefundAmount) || 0;
    if (pre > 0 && !(Number(order?.refundAmount) > 0)) {
      const st = String(order?.refundStatus || '');
      const look = st === 'refund_needed'
        ? { bg: '#fee2e2', fg: '#b91c1c', bd: '#fecaca', label: 'Refund needed' }
        : st === 'refund_pending'
          ? { bg: '#e0f2fe', fg: '#075985', bd: '#bae6fd', label: 'Refund in progress' }
          : { bg: '#fef3c7', fg: '#92400e', bd: '#fde68a', label: 'Refunded online' };
      const tip = `${look.label}: ${formatCurrency(pre)} to the customer (${order?.paymentMethod || 'online'})${order?.refundError ? ` — ${order.refundError}` : ''}`;
      return (
        <span title={tip} className={`inline-flex items-center gap-1 rounded-full font-semibold ${compact ? 'px-1.5 py-px text-[9px]' : 'px-2 py-px text-[10px]'}`}
          style={{ background: look.bg, color: look.fg, border: `1px solid ${look.bd}`, whiteSpace: 'nowrap' }}>
          <FaUndoAlt size={compact ? 8 : 9} /> {look.label} {formatCurrency(pre)}
        </span>
      );
    }
    const amt = Number(order?.refundAmount) || 0;
    if (amt <= 0) return null;
    const total = Number(order?.finalAmount) || Number(order?.totalAmount) || 0;
    const full = String(order?.refundType || '').toLowerCase() === 'full' || (total > 0 && amt >= total - 0.01);
    const who = order?.refundedBy ? ` · by ${order.refundedBy}` : '';
    const when = order?.refundedAt ? ` · ${formatDate(order.refundedAt, true)}` : '';
    const title = `${full ? 'Full' : 'Partial'} refund of ${formatCurrency(amt)}${order?.refundReason ? ` — ${order.refundReason}` : ''}${when}${who}`;
    return (
      <span
        title={title}
        className={`inline-flex items-center gap-1 rounded-full font-semibold ${compact ? 'px-1.5 py-px text-[9px]' : 'px-2 py-px text-[10px]'}`}
        style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a', whiteSpace: 'nowrap' }}
      >
        <FaUndoAlt size={compact ? 8 : 9} /> {full ? 'Refunded' : 'Partial refund'} {formatCurrency(amt)}
      </span>
    );
  };

  // Badge (+ resend button) showing whether an order reached KRA. compact=true for the table view.
  // Refunded orders show their CREDIT NOTE status (that's the KRA doc a refund owes); other orders
  // show the SALE status.
  const renderKraStatus = (order, compact) => {
    if (!kraEnabled) return null;
    // Cancelled/deleted/saved orders are never fiscalised — don't nag about them.
    if (['cancelled', 'deleted', 'saved'].includes(String(order.status || '').toLowerCase())) return null;
    const sending = resendingKraId === order.id;
    const mkBadgeStyle = (col) => ({
      fontSize: compact ? '9px' : '10px', fontWeight: 700, padding: compact ? '1px 5px' : '2px 7px',
      borderRadius: '6px', whiteSpace: 'nowrap', background: col.bg, color: col.fg, border: `1px solid ${col.bd}`,
    });
    const GREEN = { bg: '#dcfce7', fg: '#166534', bd: '#86efac' };
    const AMBER = { bg: '#fffbeb', fg: '#92400e', bd: '#fde68a' };
    const RED = { bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' };
    const WARN = { bg: '#fff7ed', fg: '#9a3412', bd: '#fed7aa' }; // ⚠ needs manual KRA reconciliation
    // Surface the persisted last error on the badge tooltip (no log-diving).
    const errNote = (le) => (le ? ` · KRA said ${le.resultCd || '?'}${le.resultMsg ? ': ' + String(le.resultMsg).slice(0, 80) : ''}` : '');
    const mkResendBtn = (onClick, label) => (
      <button
        onClick={(e) => { e.stopPropagation(); onClick(order); }}
        disabled={sending}
        title="Send to KRA"
        className={compact
          ? 'h-7 px-2 rounded-lg flex items-center justify-center gap-1 text-[9px] font-bold text-white border transition-colors'
          : `${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-white rounded-md transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
        style={{ background: sending ? '#93c5fd' : '#2563eb', borderColor: '#2563eb', cursor: sending ? 'default' : 'pointer' }}
      >
        <FaCloudUploadAlt size={compact ? 10 : (isMobile ? 11 : 12)} /> {compact ? (sending ? '' : label.short) : (sending ? 'Sending…' : label.full)}
      </button>
    );

    // ── Refunded order → show the CREDIT NOTE status (the KRA doc a refund owes) ──
    const isRefunded = !!order?.refundedAt || String(order.status || '').toLowerCase() === 'refunded';
    if (isRefunded) {
      const cn = order?.etimsCreditNote || {};
      const cnSent = !!cn.rcptSign;
      const cnNeedsRec = !cnSent && !!cn.needsReconciliation;   // ⚠ verify on KRA — not resent, not "filed"
      const saleSigned = !!(order?.etims?.rcptSign);
      const cnPending = !cnSent && !cnNeedsRec && saleSigned; // sale on KRA, credit note owed (auto-retrying)
      const col = cnSent ? GREEN : cnNeedsRec ? WARN : cnPending ? AMBER : RED;
      const label = cnSent ? `CN ✓${cn.invcNo ? ' #' + cn.invcNo : ''}` : cnNeedsRec ? 'CN ⚠' : cnPending ? 'CN ⏳' : 'CN ✗';
      const title = cnSent ? `Refund credit note filed — invoice #${cn.invcNo}`
        : cnNeedsRec ? `Credit note couldn't be confirmed with KRA — verify on the KRA portal${errNote(cn.lastError)}`
        : cnPending ? `Refund not yet sent to KRA — auto-retrying${errNote(cn.lastError)}` : 'Original sale is not on KRA — a credit note cannot be filed';
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          <span style={mkBadgeStyle(col)} title={title}>{label}</span>
          {cnPending && kraCapable && mkResendBtn(handleResendCreditNote, { short: 'CN', full: 'Send credit note' })}
        </span>
      );
    }

    // ── Normal order → SALE status ──
    const e = order?.etims || {};
    const sent = !!e.rcptSign;
    const needsRec = !sent && !!e.needsReconciliation;   // ⚠ verify on KRA — not resent, not "filed"
    // "pending" = prepared but not signed (failed/timed-out at the VSCU) → the auto-retry queue is
    // working on it. Distinct from "never sent" (no order.etims at all, e.g. cashier-skipped).
    const pending = !sent && !needsRec && !!e.pendingInvcNo;
    const col = sent ? GREEN : needsRec ? WARN : pending ? AMBER : RED;
    const label = sent ? `KRA ✓${e.invcNo ? ' #' + e.invcNo : ''}` : needsRec ? 'KRA ⚠' : pending ? 'KRA ⏳' : 'KRA ✗';
    const title = sent ? `Fiscalised to KRA — invoice #${e.invcNo}`
      : needsRec ? `Couldn't confirm with KRA — verify on the KRA portal${errNote(e.lastError)}`
      : pending ? `Prepared but not yet signed — auto-retrying${errNote(e.lastError)}` : `Not yet reported to KRA${errNote(e.lastError)}`;
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
        <span style={mkBadgeStyle(col)} title={title}>{label}</span>
        {!sent && !needsRec && kraCapable && mkResendBtn(handleResendKra, { short: 'KRA', full: 'Send to KRA' })}
      </span>
    );
  };

  // Who can advance order status (preparing/ready/served) from the orders list.
  const canAdvanceStatus = (() => {
    const roles = restaurant?.billingSettings?.orderStatusRoles;
    if (!roles || roles.length === 0) return true; // unset = any staff
    try {
      const userRole = (JSON.parse(localStorage.getItem('user') || '{}').role || 'waiter').toLowerCase();
      return userRole === 'owner' || userRole === 'admin' || roleInList(roles, userRole);
    } catch { return true; }
  })();

  // Next status action for an active order (contextual: Start → Ready → Served).
  const nextStatusAction = (status) => {
    if (status === 'pending' || status === 'confirmed') return { label: 'Start', next: 'preparing', color: '#f59e0b' };
    if (status === 'preparing') return { label: 'Ready', next: 'ready', color: '#16a34a' };
    if (status === 'ready') return { label: 'Served', next: 'served', color: '#2563eb' };
    return null;
  };

  const handleAdvanceStatus = async (order, next) => {
    try {
      if (next === 'preparing') await apiClient.startCooking(order.id);
      else if (next === 'ready') await apiClient.markReady(order.id);
      else if (next === 'served') await apiClient.markServed(order.id, restaurant?.id);
      else return;
      setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: next } : o));
    } catch (e) {
      alert(e?.message || 'Failed to update order status');
    }
  };

  const subRestaurantOptions = [
    { value: 'all', label: 'All Outlets' },
    ...subRestaurants.map(sr => ({ value: sr.id, label: sr.name }))
  ];

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 flex flex-col">
      <OfflineBanner />
      {/* Header Section — collapses on scroll for more content space */}
      <div className={`bg-white shadow-sm border-b sticky top-0 z-20 transition-shadow duration-300 ${isScrolled ? 'shadow-md' : ''}`}>
        <div className={`w-full ${isMobileEmbed ? 'px-3' : 'pl-14 pr-3 sm:px-6 lg:px-8'}`}>
          {isMobileEmbed ? (
          <div className="flex items-center justify-between pt-2 pb-1">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-red-500 to-red-600 flex items-center justify-center flex-shrink-0 shadow-sm">
                <FaReceipt className="text-white text-[10px]" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-gray-900 truncate">{t('orderHistory.title')}</h1>
                {restaurant?.name && <p className="text-[9px] text-gray-400 truncate">{restaurant.name}</p>}
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <div className="flex bg-white border border-gray-200 p-0.5 rounded-md shadow-sm">
                <button
                  onClick={() => setIsCompactView(true)}
                  className={`p-1 rounded transition-all ${isCompactView ? 'bg-red-50 text-red-600' : 'text-gray-400'}`}
                >
                  <FaList size={10} />
                </button>
                <button
                  onClick={() => setIsCompactView(false)}
                  className={`p-1 rounded transition-all ${!isCompactView ? 'bg-red-50 text-red-600' : 'text-gray-400'}`}
                >
                  <FaTh size={10} />
                </button>
              </div>
            </div>
          </div>
          ) : (
          <div className={`flex flex-row items-center justify-between gap-2 sm:gap-4 transition-all duration-300 ${isScrolled ? 'py-1.5 sm:py-2' : 'py-2 sm:py-4'}`}>
            <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1">
              <div className={`bg-gradient-to-br from-red-500 to-red-600 rounded-lg shadow-lg flex-shrink-0 flex items-center justify-center transition-all duration-300 ${isScrolled || isMobile ? 'w-7 h-7' : 'p-2 sm:p-3 sm:rounded-xl'}`}>
                <FaReceipt className={`text-white transition-all duration-300 ${isScrolled || isMobile ? 'text-xs' : 'text-base sm:text-xl'}`} />
              </div>
              <div className="min-w-0">
                <h1 className={`font-bold text-gray-900 truncate transition-all duration-300 ${isScrolled || isMobile ? 'text-sm sm:text-base' : 'text-lg sm:text-2xl'}`}>{t('orderHistory.title')}</h1>
                <p className={`text-xs sm:text-sm text-gray-500 mt-0.5 hidden sm:block transition-all duration-300 overflow-hidden ${isScrolled ? 'max-h-0 opacity-0 mt-0' : 'max-h-6 opacity-100'}`}>{restaurant?.name}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
              {/* Mobile: filter toggle + order count */}
              {isMobile && activeView === 'orders' && (
                <>
                  <span className="text-[10px] text-gray-500 font-medium">{totalOrders}</span>
                  <button
                    onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}
                    className={`relative p-1.5 rounded-lg border transition-all ${mobileFiltersOpen || hasActiveFilters ? 'bg-red-50 border-red-300 text-red-600' : 'bg-white border-gray-200 text-gray-500'}`}
                  >
                    <FaFilter className="text-xs" />
                    {activeFilterCount > 0 && (
                      <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-red-500 text-white text-[8px] font-bold rounded-full flex items-center justify-center">{activeFilterCount}</span>
                    )}
                  </button>
                </>
              )}
              <div className={`hidden sm:flex items-center gap-2 text-sm text-gray-600 bg-gray-50 rounded-lg transition-all duration-300 ${isScrolled ? 'px-2 py-1 text-xs' : 'px-3 py-1.5'}`}>
                <span className="font-medium">{totalOrders}</span>
                <span className="text-gray-400">{t('orderHistory.orders')}</span>
              </div>
              <button
                disabled={exporting}
                onClick={async () => {
                  if (exporting) return;
                  setExporting(true);
                  try {
                    const XLSX = await import('xlsx');
                    // Sales Summary tab → the full sales report of the period on screen
                    if (activeView === 'summary' && summaryData) {
                      const sd = summaryData;
                      const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
                      const period = sd.dateRange ? (sd.dateRange.start === sd.dateRange.end ? sd.dateRange.start : `${sd.dateRange.start} to ${sd.dateRange.end}`) : summaryPeriod;
                      const itemsSold = (sd.items || []).reduce((s, i) => s + (Number(i.quantity) || 0), 0);
                      const { itemRows, catRows } = salesSheetRows(sd.items || []);
                      const wb = XLSX.utils.book_new();
                      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
                        ['Sales Summary', restaurant?.name || ''],
                        ['Period', period],
                        [],
                        ['Revenue (incl. tax)', r2(sd.totalRevenueWithTax || sd.totalRevenue)],
                        ['Revenue (before tax)', r2(sd.totalRevenue)],
                        ['Orders', sd.totalOrders || 0],
                        ['Average order value', r2(sd.avgOrderValue)],
                        ['Items sold', itemsSold],
                        ['Customers', sd.uniqueCustomers || 0],
                        ...(sd.openOrders && sd.openOrders.count ? [['Open (unbilled) orders', sd.openOrders.count], ['Open orders amount', r2(sd.openOrders.amount)]] : []),
                        ...(sd.duesCollected && sd.duesCollected.total > 0 ? [['Dues collected (udhaar bills of earlier days)', r2(sd.duesCollected.total)], ...(sd.duesCollected.byMethod || []).map(m => ['  ' + m.method, r2(m.amount)])] : []),
                      ]), 'Summary');
                      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(catRows), 'Category-wise Sales');
                      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(itemRows), 'Item-wise Sales');
                      if (Array.isArray(sd.paymentBreakdown) && sd.paymentBreakdown.length) {
                        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
                          ['Payment method', 'Transactions', 'Amount', '% of Revenue'],
                          ...sd.paymentBreakdown.map(p => [p.method, p.transactions, r2(p.amount), `${p.percentage || 0}%`]),
                        ]), 'Payment Methods');
                      }
                      if (sd.ordersByType && Object.keys(sd.ordersByType).length) {
                        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
                          ['Order type', 'Orders'],
                          ...Object.entries(sd.ordersByType).sort((a, b) => b[1] - a[1]),
                        ]), 'Order Types');
                      }
                      if (Array.isArray(sd.dailyRevenue) && sd.dailyRevenue.length) {
                        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
                          ['Date', 'Orders', 'Revenue'],
                          ...sd.dailyRevenue.map(d => [d.date, d.orders || 0, r2(d.revenue)]),
                        ]), 'Daily Revenue');
                      }
                      XLSX.writeFile(wb, `sales-summary-${String(period).replace(/\s+to\s+/, '_to_')}.xlsx`);
                      return;
                    }
                    // The on-screen `orders` is only the current page (limit 10/20). For the export
                    // we re-fetch ALL orders that match the active filters/date range so the Excel
                    // contains every order in the report — not just the visible page.
                    let exportOrders = [];
                    try {
                      const dateRange = getDateRange();
                      const exportFilters = {
                        page: 1,
                        limit: 100000,
                        status: selectedStatus !== 'all' ? selectedStatus : undefined,
                        orderType: selectedOrderType !== 'all' && selectedOrderType !== 'scheduled' ? selectedOrderType : undefined,
                        ...(selectedOrderType === 'scheduled' ? { isScheduled: 'true' } : {}),
                        paymentMethod: selectedPaymentMethod !== 'all' ? selectedPaymentMethod : undefined,
                        paymentStatus: selectedPaymentStatus !== 'all' ? selectedPaymentStatus : undefined,
                        myOrdersOnly: myOrdersOnly ? user?.id : undefined,
                        search: searchTerm.trim() || undefined,
                        ...dateRange
                      };
                      const resp = await apiClient.getOrders(restaurantId, exportFilters);
                      exportOrders = resp?.orders || [];
                    } catch (fetchErr) {
                      console.error('Export: full fetch failed, falling back to loaded page:', fetchErr);
                      exportOrders = orders || [];
                    }
                    // Newest first, robust to the various createdAt shapes.
                    const toDate = (o) => {
                      const ca = o?.createdAt ?? o?.date;
                      if (!ca) return null;
                      const d = ca.toDate ? ca.toDate() : (ca._seconds != null ? new Date(ca._seconds * 1000) : new Date(ca));
                      return (d && !isNaN(d.getTime())) ? d : null;
                    };
                    exportOrders = [...exportOrders].sort((a, b) => (toDate(b)?.getTime() || 0) - (toDate(a)?.getTime() || 0));
                    const rows = [['Order #', 'Date', 'Time', 'Type', 'Table', 'Customer', 'Items', 'Subtotal', 'Tax', 'Discount', 'Total', 'Payment', 'Status']];
                    exportOrders.forEach(o => {
                      // createdAt may be a Firestore Timestamp ({_seconds}/.toDate()), an ISO string,
                      // or a number — new Date() on the Timestamp object gives "Invalid Date". Parse
                      // robustly (same as the sort logic above) and never emit "Invalid Date".
                      const d = toDate(o);
                      rows.push([
                        orderDisplayNumber(o),
                        d ? fmtDate(d, 'en-IN') : '', // restaurant's timezone (an owner abroad downloads restaurant times)
                        d ? fmtTime(d, 'en-IN', { hour: '2-digit', minute: '2-digit' }) : '',
                        o.orderType || 'dine_in',
                        o.tableNumber || '',
                        o.customerInfo?.name || o.customerName || '',
                        (o.items || []).map(i => `${i.quantity}x ${i.name}`).join(', '),
                        o.totalAmount || 0,
                        o.taxAmount || 0,
                        o.discountAmount || 0,
                        o.finalAmount || o.totalAmount || 0,
                        o.paymentMethod || 'cash',
                        o.status || '',
                      ]);
                    });
                    const wb = XLSX.utils.book_new();
                    const ws = XLSX.utils.aoa_to_sheet(rows);
                    XLSX.utils.book_append_sheet(wb, ws, 'Orders');
                    // + category-wise and item-wise sales of the same orders (billed ones)
                    const sales = salesSheetRows(itemSalesFromOrders(exportOrders, restaurant?.categories));
                    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sales.catRows), 'Category-wise Sales');
                    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sales.itemRows), 'Item-wise Sales');
                    XLSX.writeFile(wb, `order-history-${new Date().toISOString().split('T')[0]}.xlsx`);
                  } catch (err) { console.error('Order export failed:', err); }
                  finally { setExporting(false); }
                }}
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-lg hover:bg-green-50 hover:text-green-700 hover:border-green-300 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                title={activeView === 'summary' ? 'Download the sales summary report (Excel: summary, category-wise, item-wise, payments)' : 'Export orders to Excel (+ category-wise and item-wise sales)'}
              >
                <FaFileExcel className="text-green-600" /> {exporting ? 'Exporting…' : 'Export'}
              </button>
              <div className="flex bg-white border border-gray-200 p-0.5 sm:p-1 rounded-lg shadow-sm" title={isCompactView ? t('orderHistory.compactView') : t('orderHistory.detailedView')}>
                <button
                  onClick={() => setIsCompactView(true)}
                  className={`p-1.5 sm:p-2 rounded-md transition-all ${isCompactView ? 'bg-red-50 text-red-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                  title={t('orderHistory.compactView')}
                >
                  <FaList size={isMobile ? 12 : 14} className="sm:w-4 sm:h-4" />
                </button>
                <button
                  onClick={() => setIsCompactView(false)}
                  className={`p-1.5 sm:p-2 rounded-md transition-all ${!isCompactView ? 'bg-red-50 text-red-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                  title={t('orderHistory.detailedView')}
                >
                  <FaTh size={isMobile ? 12 : 14} className="sm:w-4 sm:h-4" />
                </button>
              </div>
            </div>
          </div>
          )}

          {/* View Tabs: Orders | Summary — compact on scroll */}
          <div className={`flex items-center gap-1 border-b border-gray-100 transition-all duration-300 ${isMobileEmbed ? 'pt-2 pb-1.5' : ''} ${isScrolled || isMobile ? 'pb-1.5' : 'pb-2 sm:pb-3'}`}>
            <button
              onClick={() => switchView('orders')}
              className={`flex items-center gap-1 sm:gap-1.5 rounded-lg font-medium transition-all duration-300 ${
                isScrolled || isMobile ? 'px-2 sm:px-3 py-1 text-[11px] sm:text-xs' : 'px-3 sm:px-4 py-1.5 sm:py-2 text-sm'
              } ${
                activeView === 'orders'
                  ? 'bg-red-600 text-white shadow-md shadow-red-200'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <FaClipboardList className="text-xs" />
              {t('orderHistory.orders')}
            </button>
            <button
              onClick={() => switchView('scheduled')}
              className={`flex items-center gap-1 sm:gap-1.5 rounded-lg font-medium transition-all duration-300 ${
                isScrolled || isMobile ? 'px-2 sm:px-3 py-1 text-[11px] sm:text-xs' : 'px-3 sm:px-4 py-1.5 sm:py-2 text-sm'
              } ${
                activeView === 'scheduled'
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-200'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <FaCalendarAlt className="text-xs" />
              Scheduled
            </button>
            <button
              onClick={() => switchView('summary')}
              className={`flex items-center gap-1 sm:gap-1.5 rounded-lg font-medium transition-all duration-300 ${
                isScrolled || isMobile ? 'px-2 sm:px-3 py-1 text-[11px] sm:text-xs' : 'px-3 sm:px-4 py-1.5 sm:py-2 text-sm'
              } ${
                activeView === 'summary'
                  ? 'bg-rose-600 text-white shadow-md shadow-rose-200'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <FaChartPie className="text-xs" />
              {isMobile || isMobileEmbed ? 'Summary' : t('orderHistory.salesSummary')}
            </button>
            <button
              onClick={() => switchView('bookings')}
              className={`flex items-center gap-1 sm:gap-1.5 rounded-lg font-medium transition-all duration-300 ${
                isScrolled || isMobile ? 'px-2 sm:px-3 py-1 text-[11px] sm:text-xs' : 'px-3 sm:px-4 py-1.5 sm:py-2 text-sm'
              } ${
                activeView === 'bookings'
                  ? 'bg-amber-500 text-white shadow-md shadow-amber-200'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              <FaCalendarCheck className="text-xs" />
              Bookings
            </button>
            {/* Mobile embed: filter button + order count on the right */}
            {isMobileEmbed && activeView === 'orders' && (
              <div className="flex items-center gap-2 ml-auto">
                <span className="text-xs text-gray-500 font-medium">{totalOrders} orders</span>
                <button
                  onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}
                  className={`relative p-1.5 rounded-lg border transition-all ${mobileFiltersOpen || hasActiveFilters ? 'bg-red-50 border-red-300 text-red-600' : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'}`}
                >
                  <FaFilter className="text-sm" />
                  {activeFilterCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-red-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">{activeFilterCount}</span>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Summary Stats — only in orders view; full cards or compact inline strip based on scroll */}
          {activeView === 'orders' && (<>
          {salesScopeOwn && (
            <div className="mb-2 rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2 text-[12px] text-indigo-800">
              Showing <b>your own sales</b> — the totals are for your current shift. {myOrdersOnly ? <>Untick <b>Mine</b> to also see other staff&apos;s running (unbilled) orders — customers&apos; QR orders always show.</> : <>Running orders of all staff and customers&apos; QR orders are shown; billed orders are only yours.</>}
            </div>
          )}
          {/* Order summary — reconciled cards (Net Sales·payments / Total Sales / Open / Orders·breakdown). Live for all. */}
            <div className="pb-2 sm:pb-3">
              {/* Colorful metric tiles — colored backgrounds, BLACK values for readability */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
                <div className="rounded-xl border border-green-200 bg-gradient-to-br from-green-50 to-green-100 p-3 shadow-sm">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-green-700">Net Sales</div>
                  {/* Bill amounts incl. tax, so the card matches the UPI/Cash split below, Home and the Sales Summary tab */}
                  <div className="text-lg sm:text-2xl font-extrabold text-gray-900 leading-tight mt-0.5">{formatCurrency((stats.totalRevenueWithTax || stats.totalRevenue || 0) - (stats.refundedTotal || 0))}</div>
                  <div className="text-[10.5px] text-gray-700 mt-0.5">{stats.completedCount} billed{stats.refundedCount > 0 ? ` · −${formatCurrency(stats.refundedTotal)} refunds` : ''}{stats.totalRevenueWithTax > stats.totalRevenue && stats.totalRevenue > 0 ? ` · ${formatCurrency(stats.totalRevenue)} before tax` : ''}</div>
                  {((stats.paymentBreakdown && Object.keys(stats.paymentBreakdown).length > 0) || stats.dueTotal > 0) && (
                    <div className="mt-2 pt-2 border-t border-green-200/70 flex flex-wrap gap-1">
                      {Object.entries(stats.paymentBreakdown || {}).sort((a, b) => b[1].total - a[1].total).map(([m, d]) => (
                        <span key={m} className="inline-flex items-center gap-1 rounded-full bg-white/80 border border-green-200/60 px-2 py-0.5 text-[10.5px]"><span className="capitalize text-gray-500">{m}</span> <span className="font-bold text-gray-900">{formatCurrency(d.total)}</span>{d.count ? <span className="text-gray-400">({d.count})</span> : null}</span>
                      ))}
                      {stats.dueTotal > 0 && (<span className="inline-flex items-center gap-1 rounded-full bg-orange-100 border border-orange-200 px-2 py-0.5 text-[10.5px]"><span className="text-orange-700">Due</span> <span className="font-bold text-gray-900">{formatCurrency(stats.dueTotal)}</span></span>)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50 to-blue-100 p-3 shadow-sm">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-blue-700">Total Sales</div>
                  <div className="text-lg sm:text-2xl font-extrabold text-gray-900 leading-tight mt-0.5">{formatCurrency((stats.totalRevenueWithTax || stats.totalRevenue || 0) + (stats.openTotal || 0))}</div>
                  <div className="text-[10.5px] text-gray-700 mt-0.5">billed + unbilled</div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-amber-100 p-3 shadow-sm">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-amber-700">Open · Unbilled</div>
                  <div className="text-lg sm:text-2xl font-extrabold text-gray-900 leading-tight mt-0.5">{formatCurrency(stats.openTotal)}</div>
                  <div className="text-[10.5px] text-gray-700 mt-0.5">{stats.openCount} to settle</div>
                </div>
                <div className="rounded-xl border border-purple-200 bg-gradient-to-br from-purple-50 to-purple-100 p-3 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-purple-700">Orders</span>
                    <span className="text-lg sm:text-2xl font-extrabold text-gray-900 leading-none">{(stats.placedCount || 0) + (stats.cancelledCount || 0) + (stats.refundedCount || 0)}</span>
                  </div>
                  <div className="mt-2 pt-2 border-t border-purple-200/70 space-y-1">
                    <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-gray-700"><span className="w-1.5 h-1.5 rounded-full bg-green-500" />Billed</span><b className="text-gray-900">{stats.completedCount}</b></div>
                    <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-gray-700"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" />Unbilled</span><b className="text-gray-900">{stats.openCount}</b></div>
                    <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-gray-700"><span className="w-1.5 h-1.5 rounded-full bg-slate-400" />Cancelled</span><b className="text-gray-900">{stats.cancelledCount}</b></div>
                    <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-1.5 text-gray-700"><span className="w-1.5 h-1.5 rounded-full bg-red-500" />Refunded</span><b className="text-gray-900">{stats.refundedCount}</b></div>
                  </div>
                </div>
              </div>
            </div>

          {/* Delete success banner */}
          {deleteSuccess && (
            <div className="mx-3 sm:mx-6 lg:mx-8 mt-2 flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-green-50 border border-green-200 text-green-800">
              <span className="text-sm font-medium">{deleteSuccess}</span>
              <button
                type="button"
                onClick={() => setDeleteSuccess(null)}
                className="p-1 rounded hover:bg-green-100 text-green-600"
                aria-label={t('orderHistory.dismiss')}
              >
                <FaTimes className="text-lg" />
              </button>
            </div>
          )}

          {/* Print success banner */}
          {printSuccess && (
            <div className="mx-3 sm:mx-6 lg:mx-8 mt-2 flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-orange-50 border border-orange-200 text-orange-800">
              <span className="text-sm font-medium"><FaPrint className="inline mr-2" />{printSuccess}</span>
              <button
                type="button"
                onClick={() => setPrintSuccess(null)}
                className="p-1 rounded hover:bg-orange-100 text-orange-600"
                aria-label={t('orderHistory.dismiss')}
              >
                <FaTimes className="text-lg" />
              </button>
            </div>
          )}

          </>)}

          {/* ========== SUMMARY VIEW — Period Tabs + Filters ========== */}
          {activeView === 'summary' && (
            <div className="py-2 sm:py-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(salesScopeOwn ? [{ key: 'today', label: 'Your shift' }] : summaryPeriods).map(p => (
                  <button
                    key={p.key}
                    onClick={() => handleSummaryPeriodChange(p.key)}
                    className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
                      summaryPeriod === p.key
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {summaryPeriod === 'custom' && (
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <input type="date" value={summaryCustomStart} onChange={e => setSummaryCustomStart(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none" />
                  <span className="text-gray-400 text-sm">{t('orderHistory.to')}</span>
                  <input type="date" value={summaryCustomEnd} onChange={e => setSummaryCustomEnd(e.target.value)}
                    className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none" />
                  <button onClick={handleSummaryCustomApply} disabled={!summaryCustomStart || !summaryCustomEnd}
                    className="bg-rose-600 text-white px-4 py-1.5 rounded-lg text-sm font-medium hover:bg-rose-700 disabled:opacity-50">
                    {t('orderHistory.apply')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ========== SCHEDULED VIEW — Filter Chips + View Toggle ========== */}
          {activeView === 'scheduled' && (
            <div className="py-2 sm:py-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {/* Date filter chips */}
                {[
                  { value: 'upcoming', label: 'Upcoming' },
                  { value: 'today', label: 'Today' },
                  { value: 'thisWeek', label: 'This Week' },
                  { value: 'thisMonth', label: 'This Month' },
                  { value: 'all', label: 'All' },
                  { value: 'past', label: 'Past' },
                ].map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => setScheduledDateFilter(opt.value)}
                    className={`px-3 py-1.5 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
                      scheduledDateFilter === opt.value
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                {/* Separator */}
                <div className="hidden sm:block w-px h-5 bg-gray-200 mx-1" />
                {/* View mode toggle */}
                <div className="flex bg-white border border-gray-200 p-0.5 rounded-lg shadow-sm ml-auto">
                  <button
                    onClick={() => setScheduledViewMode('list')}
                    className={`p-1.5 rounded-md transition-all ${scheduledViewMode === 'list' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                    title="List View"
                  >
                    <FaList size={12} />
                  </button>
                  <button
                    onClick={() => setScheduledViewMode('calendar')}
                    className={`p-1.5 rounded-md transition-all ${scheduledViewMode === 'calendar' ? 'bg-blue-50 text-blue-600 shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
                    title="Calendar View"
                  >
                    <FaCalendarAlt size={12} />
                  </button>
                </div>
                {/* Refresh */}
                <button
                  onClick={fetchScheduledOrders}
                  className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-500 transition-all"
                  title="Refresh"
                >
                  <FaSync size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Mobile: slide-down filter panel (for mobile embed and mobile screens) */}
          {(isMobileEmbed || isMobile) && activeView === 'orders' && mobileFiltersOpen && (
          <div className="py-2 border-t border-gray-200 bg-gray-50 animate-in slide-in-from-top duration-200">
            <div className="flex flex-wrap gap-1.5 items-center px-1">
              <div className="relative min-w-0 w-full shrink-0 mb-1">
                <FaSearch className="absolute left-2.5 top-1/2 transform -translate-y-1/2 text-gray-400 text-xs" />
                <input
                  type="text"
                  placeholder={t('orderHistory.search')}
                  value={displaySearchTerm}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDisplaySearchTerm(val);
                    clearTimeout(searchDebounceRef.current);
                    searchDebounceRef.current = setTimeout(() => setSearchTerm(val), 300);
                  }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') {
                      clearTimeout(searchDebounceRef.current);
                      setSearchTerm(displaySearchTerm);
                      handleSearch(e);
                    }
                  }}
                  className="w-full pl-8 pr-2 py-2 text-sm bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-red-400 focus:border-red-400 transition-all placeholder:text-gray-400"
                />
              </div>
              <FilterDropdown
                isOpen={statusDropdownOpen}
                onToggle={() => { setStatusDropdownOpen(!statusDropdownOpen); setTypeDropdownOpen(false); setPaymentStatusDropdownOpen(false); setSubRestaurantDropdownOpen(false); }}
                selectedValue={selectedStatus}
                options={statusOptions}
                onSelect={setSelectedStatus}
                placeholder={t('orderHistory.status.all')}
                icon={FaFilter}
              />
              <FilterDropdown
                isOpen={typeDropdownOpen}
                onToggle={() => { setTypeDropdownOpen(!typeDropdownOpen); setStatusDropdownOpen(false); setPaymentStatusDropdownOpen(false); setSubRestaurantDropdownOpen(false); }}
                selectedValue={selectedOrderType}
                options={typeOptions}
                onSelect={setSelectedOrderType}
                placeholder={t('orderHistory.type.all')}
                icon={FaUtensils}
              />
              {subRestaurants.length > 0 && (
                <FilterDropdown
                  isOpen={subRestaurantDropdownOpen}
                  onToggle={() => { setSubRestaurantDropdownOpen(!subRestaurantDropdownOpen); setStatusDropdownOpen(false); setTypeDropdownOpen(false); setPaymentStatusDropdownOpen(false); }}
                  selectedValue={filterSubRestaurant}
                  options={subRestaurantOptions}
                  onSelect={setFilterSubRestaurant}
                  placeholder="All Outlets"
                  icon={FaStore}
                />
              )}
              {partialPaymentEnabled && (
                <button
                  onClick={() => setSelectedPaymentStatus(selectedPaymentStatus === 'partial' ? 'all' : 'partial')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    selectedPaymentStatus === 'partial'
                      ? 'bg-amber-50 text-amber-700 border-amber-300 ring-1 ring-amber-100'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <FaWallet className="text-[10px]" />
                  {t('orderHistory.partialPayment')}
                </button>
              )}
              {/* Date quick-filter chips */}
              <div className="flex flex-wrap gap-1 w-full mt-1">
                {(salesScopeOwn ? [{ value: 'today', label: 'Your shift' }] : [
                  { value: 'today', label: t('orderHistory.today') },
                  { value: 'yesterday', label: t('orderHistory.yesterday') },
                  { value: 'last7days', label: t('orderHistory.sevenDays') },
                  { value: 'last30days', label: t('orderHistory.thirtyDays') },
                ]).map(option => (
                  <button
                    key={option.value}
                    onClick={() => setDateFilterMode(option.value)}
                    className={`px-2 py-1.5 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap ${
                      dateFilterMode === option.value
                        ? 'bg-red-500 text-white border-red-500 shadow-sm'
                        : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
                {!salesScopeOwn && <button
                  type="button"
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFilterModalOpen(true); }}
                  className={`p-1.5 rounded-lg border transition-all cursor-pointer ${dateFilterMode === 'custom' ? 'bg-red-50 border-red-300 text-red-600' : 'bg-white border-gray-200 text-gray-500 hover:border-red-300 hover:bg-red-50 hover:text-red-500'}`}
                  title={t('orderHistory.customDateRange')}
                >
                  <FaCalendarAlt className="text-sm" />
                </button>}
              </div>
              {hasActiveFilters && (
                <button type="button" onClick={() => { resetAllFilters(); setMobileFiltersOpen(false); }} className="flex items-center gap-1 px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-lg border border-red-200 shrink-0 transition-all mt-1">
                  <FaTimes className="text-[10px]" /> {t('orderHistory.clear')}
                </button>
              )}
            </div>
          </div>
          )}

          {/* Filters — All in one line (orders view only, hidden on mobile embed and mobile screens) */}
          {activeView === 'orders' && !isMobileEmbed && !isMobile && (
          <div className="py-2 sm:py-2.5 border-t border-gray-200">
            <div className="flex flex-wrap gap-1.5 items-center">
              <div className="relative min-w-0 w-36 sm:w-44 shrink-0">
                <FaSearch className="absolute left-2.5 top-1/2 transform -translate-y-1/2 text-gray-400 text-xs" />
                <input
                  type="text"
                  placeholder={t('orderHistory.search')}
                  value={displaySearchTerm}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDisplaySearchTerm(val);
                    clearTimeout(searchDebounceRef.current);
                    searchDebounceRef.current = setTimeout(() => setSearchTerm(val), 300);
                  }}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') {
                      clearTimeout(searchDebounceRef.current);
                      setSearchTerm(displaySearchTerm);
                      handleSearch(e);
                    }
                  }}
                  className="w-full pl-8 pr-2 py-1.5 text-sm bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-red-400 focus:border-red-400 transition-all placeholder:text-gray-400"
                />
              </div>
              <FilterDropdown
                isOpen={statusDropdownOpen}
                onToggle={() => { setStatusDropdownOpen(!statusDropdownOpen); setTypeDropdownOpen(false); setPaymentStatusDropdownOpen(false); setSubRestaurantDropdownOpen(false); }}
                selectedValue={selectedStatus}
                options={statusOptions}
                onSelect={setSelectedStatus}
                placeholder={t('orderHistory.status.all')}
                icon={FaFilter}
              />
              <FilterDropdown
                isOpen={typeDropdownOpen}
                onToggle={() => { setTypeDropdownOpen(!typeDropdownOpen); setStatusDropdownOpen(false); setPaymentStatusDropdownOpen(false); setSubRestaurantDropdownOpen(false); }}
                selectedValue={selectedOrderType}
                options={typeOptions}
                onSelect={setSelectedOrderType}
                placeholder={t('orderHistory.type.all')}
                icon={FaUtensils}
              />
              {subRestaurants.length > 0 && (
                <FilterDropdown
                  isOpen={subRestaurantDropdownOpen}
                  onToggle={() => { setSubRestaurantDropdownOpen(!subRestaurantDropdownOpen); setStatusDropdownOpen(false); setTypeDropdownOpen(false); setPaymentStatusDropdownOpen(false); }}
                  selectedValue={filterSubRestaurant}
                  options={subRestaurantOptions}
                  onSelect={setFilterSubRestaurant}
                  placeholder="All Outlets"
                  icon={FaStore}
                />
              )}
              {partialPaymentEnabled && (
                <button
                  onClick={() => setSelectedPaymentStatus(selectedPaymentStatus === 'partial' ? 'all' : 'partial')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    selectedPaymentStatus === 'partial'
                      ? 'bg-amber-50 text-amber-700 border-amber-300 ring-1 ring-amber-100'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <FaWallet className="text-[10px]" />
                  {t('orderHistory.partialPayment')}
                </button>
              )}
              {/* Separator */}
              <div className="hidden sm:block w-px h-5 bg-gray-200" />
              {/* Date quick-filter chips */}
              {(salesScopeOwn ? [{ value: 'today', label: 'Your shift' }] : [
                { value: 'today', label: t('orderHistory.today') },
                { value: 'yesterday', label: t('orderHistory.yesterday') },
                { value: 'last7days', label: t('orderHistory.sevenDays') },
                { value: 'last30days', label: t('orderHistory.thirtyDays') },
              ]).map(option => (
                <button
                  key={option.value}
                  onClick={() => setDateFilterMode(option.value)}
                  className={`px-2 py-1.5 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap ${
                    dateFilterMode === option.value
                      ? 'bg-red-500 text-white border-red-500 shadow-sm'
                      : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                  }`}
                >
                  {option.label}
                </button>
              ))}
              {dateFilterMode === 'custom' && customStartDate && customEndDate && (
                <span className="px-2 py-1.5 rounded-lg text-xs font-semibold bg-red-500 text-white border border-red-500">
                  {customStartDate} ~ {customEndDate}
                </span>
              )}
              {/* Calendar icon to open date modal */}
              {!salesScopeOwn && <button
                type="button"
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFilterModalOpen(true); }}
                className={`p-1.5 rounded-lg border transition-all cursor-pointer ${dateFilterMode === 'custom' ? 'bg-red-50 border-red-300 text-red-600' : 'bg-white border-gray-200 text-gray-500 hover:border-red-300 hover:bg-red-50 hover:text-red-500'}`}
                title={t('orderHistory.customDateRange')}
              >
                <FaCalendarAlt className="text-sm" />
              </button>}
              {/* Separator */}
              <div className="hidden sm:block w-px h-5 bg-gray-200" />
              <label className={`hidden sm:flex items-center gap-1 px-2 py-1.5 rounded-lg cursor-pointer transition-all text-xs font-medium whitespace-nowrap shrink-0 border ${myOrdersOnly ? 'bg-red-50 text-red-700 border-red-200' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                <input type="checkbox" checked={myOrdersOnly} onChange={(e) => { mineAutoAppliedRef.current = true; setMyOrdersOnly(e.target.checked); }} className="w-3 h-3 text-red-600 rounded focus:ring-red-500 border-gray-300" />
                {t('orderHistory.mine')}
              </label>
              {/* Source: customer orders (QR / app / WhatsApp / delivery) vs staff orders — customer orders
                  belong to nobody until billed, so everyone who handles orders sees them (MFC) */}
              <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Order source">
                {[['all', 'All'], ['customer', 'Customer orders'], ['staff', 'Staff orders']].map(([k, label]) => (
                  <button key={k} type="button" onClick={() => setOriginFilter(k)}
                    title={k === 'customer' ? 'QR scan, self-order kiosk, customer app, WhatsApp and delivery-app orders' : k === 'staff' ? 'Orders taken by staff (POS, waiter app, desktop)' : 'All orders'}
                    className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap border transition-all ${originFilter === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                    {label}
                    {k === 'customer' && customerRunning > 0 && (
                      <span className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold inline-flex items-center justify-center ${originFilter === k ? 'bg-white text-indigo-700' : 'bg-indigo-600 text-white'}`}
                        title={`${customerRunning} customer order${customerRunning === 1 ? '' : 's'} not billed yet`}>{customerRunning}</span>
                    )}
                  </button>
                ))}
              </div>
              {/* Kenya eTIMS: quick filter to the KRA compliance backlog (orders not yet on KRA). */}
              {kraEnabled && (
                <label className={`flex items-center gap-1 px-2 py-1.5 rounded-lg cursor-pointer transition-all text-xs font-medium whitespace-nowrap shrink-0 border ${kraUnfiledOnly ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`} title="Show only orders not yet reported to KRA">
                  <input type="checkbox" checked={kraUnfiledOnly} onChange={(e) => setKraUnfiledOnly(e.target.checked)} className="w-3 h-3 text-amber-600 rounded focus:ring-amber-500 border-gray-300" />
                  Unfiled to KRA
                </label>
              )}
              {hasActiveFilters && (
                <button type="button" onClick={resetAllFilters} className="flex items-center gap-1 px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-lg border border-red-200 shrink-0 transition-all" title="Reset all filters">
                  <FaTimes className="text-[10px]" /> <span className="hidden sm:inline">{t('orderHistory.clear')}</span>
                </button>
              )}
            </div>
          </div>
          )}
        </div>
      </div>

      {/* ========== ORDERS VIEW CONTENT ========== */}
      {activeView === 'orders' && (<>
      {/* Loading indicator bar — shows during filter changes / data fetch */}
      {(loading || backgroundLoading) && orders.length > 0 && (
        <div className="relative w-full h-1 bg-gray-100 overflow-hidden z-10">
          <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-red-500 via-orange-400 to-red-500 rounded-full" style={{ width: '40%', animation: 'loadingSlide 1.2s ease-in-out infinite' }} />
          <style>{`@keyframes loadingSlide { 0% { left: -40%; } 100% { left: 100%; } }`}</style>
        </div>
      )}

      {/* Orders List */}
      <div className={`flex-1 ${isMobileEmbed ? 'p-2' : 'p-3 sm:px-6 sm:py-4'} overflow-y-auto relative`}>
        {/* Overlay removed — thin loading bar at top is sufficient */}
        <div className={`w-full ${isMobileEmbed ? 'px-1' : 'px-3 sm:px-6 lg:px-8'}`}>
          {!loading && orders.length === 0 ? (
            <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-16 text-center">
              <div className="w-20 h-20 bg-gradient-to-br from-gray-100 to-gray-200 rounded-full flex items-center justify-center mx-auto mb-6">
                <FaSearch className="text-3xl text-gray-400" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">{t('orderHistory.noOrders')}</h3>
              <p className="text-sm text-gray-500">{t('orderHistory.adjustFilters')}</p>
            </div>
          ) : isCompactView ? (
            /* ═══════════════════════════════════════════════════════ */
            /* TABLE VIEW — proper data table with expandable rows    */
            /* ═══════════════════════════════════════════════════════ */
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm" style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
                  <thead>
                    <tr className="bg-gradient-to-r from-gray-50 to-gray-100 border-b-2 border-gray-200">
                      <th className="w-8 px-2 py-3"></th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Order</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Time</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Customer</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Table</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Type</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Status</th>
                      <th className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Payment</th>
                      <th className="px-3 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Amount</th>
                      <th className="px-3 py-3 text-center text-xs font-bold text-gray-500 uppercase tracking-wider">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedOrders.map((order) => {
                      const statusStyle = getStatusStyle(order.status, order.orderFlow, order.lastStatus, order);
                      const breakdown = getOrderBreakdown(order);
                      const itemCount = Array.isArray(order.items) ? order.items.length : 0;
                      const sourceChip = getOrderSourceChip(order);
                      const isExpanded = expandedOrders.has(order.id);
                      const tableOrRoom = order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber || tableLabel(order.customerDisplay?.tableNumber || order.tableNumber) || '—';
                      const isRoom = !!(order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber);

                      return (
                        <React.Fragment key={order.id}>
                          {/* Main row */}
                          <tr
                            className={`border-b border-gray-100 transition-colors cursor-pointer group ${isExpanded ? 'bg-red-50/40' : 'hover:bg-gray-50'}`}
                            onClick={() => toggleOrderExpansion(order.id)}
                          >
                            {/* Expand arrow */}
                            <td className="px-2 py-2.5 text-center">
                              <div className={`w-5 h-5 rounded-md flex items-center justify-center transition-all ${isExpanded ? 'bg-red-100 text-red-600 rotate-180' : 'text-gray-400 group-hover:text-gray-600'}`}>
                                <FaChevronDown size={10} />
                              </div>
                            </td>
                            {/* Order # */}
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-gray-900 text-sm">#{orderDisplayNumber(order)}</span>
                                {order.syncSource === 'offline' && <FaCloudUploadAlt className="text-blue-400 text-[10px]" title={t('orderHistory.syncedFromOffline')} />}
                              </div>
                              <div className="text-[10px] text-gray-400 font-mono mt-0.5 truncate max-w-[80px]" title={order.id}>{order.id.slice(0, 8)}...</div>
                            </td>
                            {/* Time */}
                            <td className="px-3 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                              {formatDate(order.createdAt, true)}
                            </td>
                            {/* Customer */}
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-6 h-6 rounded-full bg-gray-100 flex items-center justify-center flex-shrink-0 text-[10px] font-bold text-gray-500">
                                  {(order.customerDisplay?.name || 'W')[0].toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-gray-900 truncate max-w-[120px]">{order.customerDisplay?.name || t('orderHistory.walkIn')}</div>
                                  {(order.customerDisplay?.phone || order.customerInfo?.phone) && (
                                    <div className="text-[10px] text-gray-400 truncate">{order.customerDisplay?.phone || order.customerInfo?.phone}</div>
                                  )}
                                </div>
                              </div>
                            </td>
                            {/* Table/Room */}
                            <td className="px-3 py-2.5">
                              {isDeliveryOrder(order) ? (
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5 text-xs text-gray-600 max-w-[220px]" title={deliveryAddressText(order) || 'No address'}>
                                    <FaTruck size={10} className="text-gray-400 flex-shrink-0" />
                                    <span className="truncate">{deliveryAddressText(order) || 'No address'}</span>
                                  </div>
                                  <DeliveryRiderChip order={order} restaurantId={restaurantId} apiClient={apiClient} onChanged={() => fetchOrders(false)} compact />
                                  <PaidOnlineNote order={order} formatCurrency={formatCurrency} />
                                </div>
                              ) : (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-1.5 text-xs text-gray-600">
                                  {isRoom ? <FaBed size={10} className="text-gray-400" /> : <FaTable size={10} className="text-gray-400" />}
                                  <span>{tableOrRoom}</span>
                                </div>
                                <PaidOnlineNote order={order} formatCurrency={formatCurrency} />
                              </div>
                              )}
                            </td>
                            {/* Type */}
                            <td className="px-3 py-2.5">
                              <span className="text-xs text-gray-600 capitalize">{order.orderType?.replace('-', ' ') || t('orderHistory.type.dineIn')}</span>
                            </td>
                            {/* Status */}
                            <td className="px-3 py-2.5">
                              <div className="flex flex-col gap-1">
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide w-fit"
                                  style={{ backgroundColor: statusStyle.bg, color: statusStyle.text, border: `1px solid ${statusStyle.border}` }}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: statusStyle.text, opacity: 0.6 }} />
                                  {statusStyle.label}
                                </span>
                                {renderRefundChip(order, true)}
                                {renderCompChip(order, true)}
                                {sourceChip && (
                                  <span className={`inline-flex px-1.5 py-0.5 rounded text-[9px] font-medium border w-fit ${sourceChip.className}`}>
                                    {sourceChip.label}
                                  </span>
                                )}
                                {order.assignedStaff?.name && (
                                  <span style={{ display: 'inline-flex', padding: '1px 5px', backgroundColor: '#f0fdf4', color: '#166534', borderRadius: '4px', fontSize: '9px', fontWeight: '600', border: '1px solid #bbf7d0', width: 'fit-content' }}>
                                    Staff: {order.assignedStaff.name}
                                  </span>
                                )}
                                {order.subRestaurantName && (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', padding: '1px 5px', backgroundColor: '#fff7ed', color: '#9a3412', borderRadius: '4px', fontSize: '9px', fontWeight: '600', border: '1px solid #fed7aa', width: 'fit-content' }}>
                                    <FaStore size={7} /> {order.subRestaurantName}
                                  </span>
                                )}
                              </div>
                            </td>
                            {/* Payment */}
                            <td className="px-3 py-2.5">
                              <span className="text-xs text-gray-600 capitalize">{paymentDisplayLabel(order, t('orderHistory.cash'))}</span>
                              {mpesaRefOf(order) && <div className="text-[10px] text-green-700 font-mono" title="M-Pesa transaction ID">{mpesaRefOf(order)}</div>}
                              {order.outstandingAmount > 0 && (
                                <div className="mt-0.5">
                                  <span className="text-[9px] font-semibold text-white bg-red-500 px-1.5 py-0.5 rounded-full">{t('orderHistory.partial')}</span>
                                </div>
                              )}
                            </td>
                            {/* Amount */}
                            <td className="px-3 py-2.5 text-right">
                              <div className="font-bold text-gray-900">{formatCurrency(breakdown.total)}</div>
                              {breakdown.discountAmount > 0 && (
                                <div className="text-[10px] text-green-600">-{formatCurrency(breakdown.discountAmount)}</div>
                              )}
                              {breakdown.taxAmount > 0 && (
                                <div className="text-[10px] text-gray-400">+tax {formatCurrency(breakdown.taxAmount)}</div>
                              )}
                            </td>
                            {/* Actions */}
                            <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-center gap-1">
                                {order.status === 'pending_payment' && (
                                  <button
                                    onClick={() => checkPaytmPayment(order.id)}
                                    className="px-2 h-7 rounded-lg flex items-center justify-center text-white bg-blue-600 hover:bg-blue-700 text-[11px] font-semibold transition-colors whitespace-nowrap"
                                    title="Waiting for the guest's Paytm payment — check with Paytm now"
                                  >
                                    Check payment
                                  </button>
                                )}
                                {order.status === 'awaiting_approval' && (
                                  <>
                                    <button
                                      onClick={() => decideHeldOrder(order.id, 'approve')}
                                      className="px-2 h-7 rounded-lg flex items-center justify-center text-white bg-green-600 hover:bg-green-700 text-[11px] font-semibold transition-colors"
                                      title="Approve this customer order"
                                    >
                                      Approve
                                    </button>
                                    <button
                                      onClick={() => decideHeldOrder(order.id, 'reject')}
                                      className="px-2 h-7 rounded-lg flex items-center justify-center text-red-600 bg-white hover:bg-red-50 border border-red-200 text-[11px] font-semibold transition-colors"
                                      title="Reject this customer order"
                                    >
                                      Reject
                                    </button>
                                  </>
                                )}
                                {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                                  <button
                                    onClick={() => handleMarkCompleted(order.id)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-green-600 bg-green-50 hover:bg-green-100 border border-green-200 transition-colors"
                                    title={t('orderHistory.markBillComplete')}
                                  >
                                    <FaCheckCircle size={11} />
                                  </button>
                                )}
                                {(order.paymentStatus === 'partial' || order.outstandingAmount > 0) && order.status === 'completed' && (
                                  <button
                                    onClick={() => handleMarkPaid(order.id)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors"
                                    title={t('orderHistory.markAsFullyPaid')}
                                  >
                                    <FaWallet size={11} />
                                  </button>
                                )}
                                {order.customerId && (order.paymentStatus === 'partial' || order.paymentStatus === 'due' || order.outstandingAmount > 0) && (
                                  <button
                                    onClick={() => setStatementFor({ id: order.customerId, name: order.customerInfo?.name || order.customerDisplay?.name || '', phone: order.customerInfo?.phone || order.customerDisplay?.phone || '', email: order.customerInfo?.email || '' })}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors"
                                    title="Customer statement"
                                  >
                                    <FaListAlt size={11} />
                                  </button>
                                )}
                                <div style={{ position: 'relative', display: (isHeldStatus(order.status) || !canReprintBilled(order)) ? 'none' : undefined }}>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (isHeldStatus(order.status)) return; // nothing prints until approved / paid
                                      setPrintDropdownOrderId(prev => prev === order.id ? null : order.id);
                                    }}
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-colors ${printingOrderId === order.id ? 'bg-orange-200 border-orange-300 cursor-wait' : 'text-orange-600 bg-orange-50 hover:bg-orange-100 border-orange-200'}`}
                                    title="Print"
                                    disabled={printingOrderId === order.id}
                                  >
                                    {printingOrderId === order.id ? <FaSpinner size={11} className="animate-spin" /> : <FaPrint size={11} />}
                                  </button>
                                  {printDropdownOrderId === order.id && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      style={{
                                        position: 'absolute',
                                        bottom: '100%',
                                        right: 0,
                                        marginBottom: '4px',
                                        background: '#ffffff',
                                        border: '1px solid #e5e7eb',
                                        borderRadius: '8px',
                                        boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
                                        zIndex: 50,
                                        minWidth: '130px',
                                        overflow: 'hidden',
                                      }}
                                    >
                                      <button
                                        onClick={(e) => { e.stopPropagation(); handlePrintBill(order); }}
                                        style={{
                                          width: '100%',
                                          padding: '8px 12px',
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          fontSize: '12px',
                                          fontWeight: 500,
                                          color: '#374151',
                                          background: 'transparent',
                                          border: 'none',
                                          borderBottom: '1px solid #f3f4f6',
                                          cursor: 'pointer',
                                        }}
                                        onMouseEnter={(e) => { e.currentTarget.style.background = '#f9fafb'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                      >
                                        <FaReceipt size={10} style={{ color: '#10b981' }} /> {order.status === 'completed' ? 'Print Bill' : 'Print Pre-Bill'}
                                      </button>
                                      <button
                                        onClick={(e) => { e.stopPropagation(); handlePrintKOT(order); }}
                                        style={{
                                          width: '100%',
                                          padding: '8px 12px',
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '8px',
                                          fontSize: '12px',
                                          fontWeight: 500,
                                          color: '#374151',
                                          background: 'transparent',
                                          border: 'none',
                                          cursor: 'pointer',
                                        }}
                                        onMouseEnter={(e) => { e.currentTarget.style.background = '#f9fafb'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                      >
                                        <FaUtensils size={10} style={{ color: '#f59e0b' }} /> Print KOT
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <button
                                  onClick={() => handleViewOrder(order)}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-600 bg-gray-50 hover:bg-gray-100 border border-gray-200 transition-colors"
                                  title={t('orderHistory.view')}
                                >
                                  <FaEye size={11} />
                                </button>
                                {canAdvanceStatus && !isHeldStatus(order.status) && (() => {
                                  const act = nextStatusAction(order.status);
                                  if (!act) return null;
                                  return (
                                    <button
                                      onClick={() => handleAdvanceStatus(order, act.next)}
                                      className="h-7 px-2 rounded-lg flex items-center justify-center text-white border transition-colors text-[11px] font-bold whitespace-nowrap"
                                      style={{ backgroundColor: act.color, borderColor: act.color }}
                                      title={`Mark ${act.label}`}
                                    >
                                      {act.label}
                                    </button>
                                  );
                                })()}
                                {order.status !== 'deleted' && order.status !== 'completed' && !isHeldStatus(order.status) && !order.orderFlow?.isDirectBilling && (
                                  <button
                                    onClick={() => handleEditOrder(order.id)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-white bg-red-500 hover:bg-red-600 border border-red-500 transition-colors"
                                    title="Update Order"
                                  >
                                    <FaEdit size={10} />
                                  </button>
                                )}
                                {canEditCompletedOrders && order.status === 'completed' && (
                                  <>
                                    <button
                                      onClick={() => handleOpenEditCompleted(order)}
                                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white bg-gray-500 hover:bg-gray-600 border border-gray-500 transition-colors"
                                      title="Edit Details"
                                    >
                                      <FaEdit size={10} />
                                    </button>
                                    <button
                                      onClick={() => handleEditItemsClick(order)}
                                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white bg-red-600 hover:bg-red-700 border border-red-600 transition-colors"
                                      title="Edit Items"
                                    >
                                      <FaUtensils size={10} />
                                    </button>
                                  </>
                                )}
                                {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                                  <button
                                    onClick={() => handleCancelOrder(order.id)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-red-500 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors"
                                    title={t('orderHistory.cancel')}
                                  >
                                    <FaTimesCircle size={11} />
                                  </button>
                                )}
                                {renderKraStatus(order, true)}
                                {order.status === 'completed' && !order.refundedAt && canRefund && (
                                  <button
                                    onClick={() => handleOpenRefund(order)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-orange-600 bg-orange-50 hover:bg-orange-100 border border-orange-200 transition-colors"
                                    title="Refund"
                                  >
                                    <FaUndoAlt size={10} />
                                  </button>
                                )}
                                {allowOrderDelete && order.status !== 'deleted' && (
                                  <button
                                    onClick={() => handleDeleteOrder(order.id)}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors"
                                    title="Delete Order"
                                  >
                                    <FaTrash size={10} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Expanded detail row */}
                          {isExpanded && (
                            <tr className="bg-gradient-to-r from-gray-50/80 to-white">
                              <td colSpan={10} className="px-4 py-3 border-b border-gray-200">
                                <div className="flex gap-6 flex-wrap">
                                  {/* Items list */}
                                  <div className="flex-1 min-w-[250px]">
                                    <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">{itemCount} {t('orderHistory.items')}</div>
                                    <div className="bg-white rounded-lg border border-gray-100 overflow-hidden">
                                      <table className="w-full text-xs">
                                        <thead>
                                          <tr className="bg-gray-50 border-b border-gray-100">
                                            <th className="px-3 py-1.5 text-left text-[10px] font-semibold text-gray-400 uppercase">Item</th>
                                            <th className="px-3 py-1.5 text-right text-[10px] font-semibold text-gray-400 uppercase w-16">Unit</th>
                                            <th className="px-3 py-1.5 text-center text-[10px] font-semibold text-gray-400 uppercase w-12">Qty</th>
                                            <th className="px-3 py-1.5 text-right text-[10px] font-semibold text-gray-400 uppercase w-20">Total</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {order.items?.map((item, idx) => (
                                            <tr key={idx} className="border-b border-gray-50 last:border-0">
                                              <td className="px-3 py-1.5 text-gray-700">
                                                {item.name}
                                                {item.isCustomItem && (
                                                  <span className="ml-1 text-[8px] font-bold text-purple-600">CUSTOM</span>
                                                )}
                                                {item.priceEdited && (
                                                  <span className="ml-1 text-[8px] font-bold text-amber-600">EDITED</span>
                                                )}
                                                {item.notes && <div className="text-[10px] text-amber-600 italic mt-0.5">{item.notes}</div>}
                                                {item.priceEdited && item.menuPrice != null && (
                                                  <div className="text-[9px] text-amber-500">{formatCurrency(item.menuPrice)} &rarr; {formatCurrency(item.price)}</div>
                                                )}
                                              </td>
                                              <td className="px-3 py-1.5 text-right text-gray-500">{formatCurrency(item.price)}</td>
                                              <td className="px-3 py-1.5 text-center text-gray-600">{item.quantity}</td>
                                              <td className="px-3 py-1.5 text-right font-medium text-gray-900">{formatCurrency(item.total || (item.price * item.quantity))}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                    {order.specialInstructions && (
                                      <div className="mt-2 flex items-start gap-1.5 text-xs bg-amber-50 px-3 py-2 rounded-lg border border-amber-100">
                                        <span className="text-amber-600 font-semibold flex-shrink-0">{t('orderHistory.instructions')}</span>
                                        <span className="text-gray-700">{order.specialInstructions}</span>
                                      </div>
                                    )}
                                  </div>

                                  {/* Billing breakdown + IDs */}
                                  <div className="w-[220px] flex-shrink-0">
                                    <div className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Breakdown</div>
                                    <div className="bg-white rounded-lg border border-gray-100 p-3 space-y-1.5 text-xs">
                                      <div className="flex justify-between text-gray-600">
                                        <span>{t('orderHistory.subtotalLabel')}</span>
                                        <span>{formatCurrency(breakdown.subtotal)}</span>
                                      </div>
                                      {breakdown.discountLines?.map((line, i) => (
                                        <div key={`d${i}`} className="flex justify-between text-green-600">
                                          <span>-{line.name}</span>
                                          <span>{formatCurrency(line.amount)}</span>
                                        </div>
                                      ))}
                                      {breakdown.serviceCharge > 0 && (
                                        <div className="flex justify-between text-purple-600">
                                          <span>{t('orderHistory.serviceCharge')}</span>
                                          <span>{formatCurrency(breakdown.serviceCharge)}</span>
                                        </div>
                                      )}
                                      {breakdown.taxLines?.map((line, i) => (
                                        <div key={i} className="flex justify-between text-gray-500">
                                          <span>{line.name}{line.rate != null ? ` (${line.rate}%)` : ''}</span>
                                          <span>{formatCurrency(line.amount)}</span>
                                        </div>
                                      ))}
                                      {breakdown.tip > 0 && (
                                        <div className="flex justify-between text-amber-600">
                                          <span>{t('orderHistory.tip')}</span>
                                          <span>{formatCurrency(breakdown.tip)}</span>
                                        </div>
                                      )}
                                      {breakdown.roundOff !== 0 && (
                                        <div className="flex justify-between text-gray-400">
                                          <span>{t('orderHistory.roundOff')}</span>
                                          <span>{breakdown.roundOff > 0 ? '+' : ''}{formatCurrency(breakdown.roundOff)}</span>
                                        </div>
                                      )}
                                      <div className="flex justify-between pt-1.5 mt-1 border-t border-dashed border-gray-200 font-bold text-gray-900 text-sm">
                                        <span>Total</span>
                                        <span>{formatCurrency(breakdown.total)}</span>
                                      </div>
                                      {Number(order.refundAmount) > 0 && (() => {
                                        const amt = Number(order.refundAmount) || 0;
                                        const total = Number(order.finalAmount) || Number(order.totalAmount) || 0;
                                        const full = String(order.refundType || '').toLowerCase() === 'full' || (total > 0 && amt >= total - 0.01);
                                        return (
                                          <div className="flex justify-between text-amber-700 font-semibold" title={order.refundedAt ? formatDate(order.refundedAt, true) : ''}>
                                            <span>{full ? 'Refunded' : 'Partial refund'}{order.refundReason ? ` — ${order.refundReason}` : ''}</span>
                                            <span>-{formatCurrency(amt)}</span>
                                          </div>
                                        );
                                      })()}
                                      {order.outstandingAmount > 0 && (
                                        <div className="flex justify-between text-red-600 font-semibold">
                                          <span>{t('orderHistory.due')}</span>
                                          <span>{formatCurrency(order.outstandingAmount)}</span>
                                        </div>
                                      )}
                                    </div>
                                    {/* Order IDs */}
                                    <div className="mt-2 space-y-1">
                                      <div
                                        onClick={() => copyToClipboard(String(orderDisplayNumber(order)))}
                                        className="flex items-center gap-1.5 text-[10px] text-gray-400 cursor-pointer hover:text-gray-600 transition-colors"
                                        title={t('orderHistory.clickToCopyOrderNumber')}
                                      >
                                        <span>{t('orderHistory.orderNumberShort')}</span>
                                        <span className="font-mono font-semibold text-gray-600">#{orderDisplayNumber(order)}</span>
                                        <FaCopy size={8} className="text-gray-300" />
                                      </div>
                                      <div
                                        onClick={() => copyToClipboard(order.id)}
                                        className="flex items-center gap-1.5 text-[10px] text-gray-400 cursor-pointer hover:text-gray-600 transition-colors"
                                        title={t('orderHistory.clickToCopyOrderId')}
                                      >
                                        <span>{t('orderHistory.idLabel')}</span>
                                        <span className="font-mono font-semibold text-gray-600 truncate max-w-[120px]">{order.id}</span>
                                        <FaCopy size={8} className="text-gray-300" />
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
            {displayedOrders.map((order) => {
              const statusStyle = getStatusStyle(order.status, order.orderFlow, order.lastStatus, order);
              const orderTotal = calculateOrderTotal(order);
              const breakdown = getOrderBreakdown(order);
              const itemCount = Array.isArray(order.items) ? order.items.length : 0;
              const sourceChip = getOrderSourceChip(order);

              return (
                <div key={order.id} className="bg-white rounded-lg shadow-sm border border-gray-200 hover:border-red-300 hover:shadow-md transition-all duration-200 group overflow-hidden">
                  <div className={isMobile ? 'p-2' : 'p-4'}>
                    <div className={`flex items-start ${isMobile ? 'gap-2' : 'gap-3'}`}>
                      {!isMobile && (
                      <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-red-50 to-red-100 flex items-center justify-center flex-shrink-0">
                        <FaReceipt className="text-red-600 text-sm" />
                      </div>
                      )}
                      <div className="flex-1 min-w-0">
                        {/* Header: Order number + status + amount — single row on mobile */}
                        <div className={`flex items-center justify-between ${isMobile ? 'mb-1' : 'mb-1.5 sm:mb-2'}`}>
                          <div className={`flex items-center ${isMobile ? 'gap-1.5' : 'gap-2'} min-w-0 flex-wrap`}>
                            <h3 className={`${isMobile ? 'text-[13px]' : 'text-base'} font-bold text-gray-900 flex items-center gap-1`}>
                              #{orderDisplayNumber(order)}
                              {order.syncSource === 'offline' && <FaCloudUploadAlt className="text-blue-400 text-xs" title={t('orderHistory.syncedFromOffline')} />}
                            </h3>
                            <span
                              className={`inline-flex ${isMobile ? 'px-1.5 py-px text-[9px] border' : 'px-3 py-1 text-xs border-2'} rounded-full font-semibold uppercase tracking-wide`}
                              style={{ backgroundColor: statusStyle.bg, color: statusStyle.text, borderColor: statusStyle.border }}
                            >
                              {statusStyle.label}
                            </span>
                            {renderRefundChip(order, isMobile)}
                            {renderCompChip(order, isMobile)}
                            {isMobile && (
                              <span className={`text-[10px] text-gray-400 flex items-center gap-0.5`}>
                                <FaClock className="text-[8px]" />
                                {formatDate(order.createdAt, true)}
                              </span>
                            )}
                          </div>
                          <div className="text-right flex-shrink-0">
                            <span className={`${isMobile ? 'text-[15px]' : 'text-xl'} font-bold text-gray-900`}>{formatCurrency(breakdown.total)}</span>
                            <span className={`${isMobile ? 'text-[9px]' : 'text-[11px]'} text-gray-400 ml-1`}>{paymentDisplayLabel(order, t('orderHistory.cash'))}{mpesaRefOf(order) && <span className="font-mono"> · {mpesaRefOf(order)}</span>}</span>
                          </div>
                        </div>

                        {/* Time — desktop only (mobile shows inline above) */}
                        {!isMobile && (
                          <div className="flex items-center gap-1 text-xs text-gray-500 mb-1">
                            <FaClock className="text-[10px]" />
                            {formatDate(order.createdAt, true)}
                          </div>
                        )}

                        {/* Tags row — source, staff, sub-restaurant, scheduled (compact on mobile) */}
                        {(sourceChip || order.assignedStaff?.name || order.subRestaurantName || (order.isScheduled && order.scheduledFor) || order.syncSource === 'offline' || (order._isOffline && (order.syncStatus === 'failed' || order.syncStatus === 'pending'))) && (
                          <div className={`flex flex-wrap items-center ${isMobile ? 'gap-1 mb-1' : 'gap-1.5 mb-1.5'}`}>
                            {sourceChip && (
                              <span className={`inline-flex px-1.5 py-0.5 rounded-md text-[10px] font-medium border ${sourceChip.className}`}>
                                {sourceChip.label}
                              </span>
                            )}
                            {order.assignedStaff?.name && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 5px', backgroundColor: '#f0fdf4', color: '#166534', borderRadius: '5px', fontSize: '10px', fontWeight: '600', border: '1px solid #bbf7d0' }}>
                                Staff: {order.assignedStaff.name}
                              </span>
                            )}
                            {order.subRestaurantName && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 5px', backgroundColor: '#fff7ed', color: '#9a3412', borderRadius: '5px', fontSize: '10px', fontWeight: '600', border: '1px solid #fed7aa' }}>
                                <FaStore size={8} /> {order.subRestaurantName}
                              </span>
                            )}
                            {order.isScheduled && order.scheduledFor && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 5px', backgroundColor: '#eff6ff', color: '#2563eb', borderRadius: '5px', fontSize: '10px', fontWeight: '600' }}>
                                <FaCalendarAlt size={8} /> {formatDate(order.scheduledFor)}
                              </span>
                            )}
                            {order.syncSource === 'offline' && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-blue-50 text-blue-600 border border-blue-200">
                                <FaCloudUploadAlt className="text-[8px]" /> {t('orderHistory.offline')}
                              </span>
                            )}
                            {order._isOffline && (order.syncStatus === 'failed' || order.syncStatus === 'pending') && (
                              <button
                                onClick={(e) => { e.stopPropagation(); handleRetrySync(order); }}
                                disabled={syncingOrderKey === order.idempotencyKey}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium border transition-colors ${order.syncStatus === 'failed' ? 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100' : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'}`}
                                title={order.syncStatus === 'failed' ? t('orderHistory.retrySync') : 'Sync now'}
                              >
                                <FaSync className={`text-[8px] ${syncingOrderKey === order.idempotencyKey ? 'animate-spin' : ''}`} />
                                {syncingOrderKey === order.idempotencyKey ? t('orderHistory.syncing') : (order.syncStatus === 'failed' ? t('orderHistory.retry') : 'Sync')}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Price breakdown — hidden on mobile (too cluttered), shown on desktop */}
                        {!isMobile && (breakdown.taxLines?.length > 0 || breakdown.discountAmount > 0 || breakdown.serviceCharge > 0 || breakdown.tip > 0 || breakdown.roundOff !== 0) && (
                          <div className="text-xs text-gray-500 mb-1.5">
                            {formatCurrency(breakdown.subtotal)}
                            {breakdown.discountAmount > 0 && <span className="text-green-600">{` - ${t('orderHistory.disc')} ${formatCurrency(breakdown.discountAmount)}`}</span>}
                            {breakdown.serviceCharge > 0 && ` + ${t('orderHistory.sc')} ${formatCurrency(breakdown.serviceCharge)}`}
                            {breakdown.taxLines?.length > 0 && ` + ${breakdown.taxLines.map((line) => `${line.name}${line.rate != null ? ` ${line.rate}%` : ''}`).join(', ')}`}
                            {breakdown.tip > 0 && ` + ${t('orderHistory.tip')} ${formatCurrency(breakdown.tip)}`}
                            {breakdown.roundOff !== 0 && ` ${breakdown.roundOff > 0 ? '+' : '-'} ${t('orderHistory.round')} ${formatCurrency(Math.abs(breakdown.roundOff))}`}
                          </div>
                        )}

                        {/* Outstanding / partial badges */}
                        {order.outstandingAmount > 0 && (
                          <div className={`flex items-center gap-1 ${isMobile ? 'mb-1' : 'mb-1.5'}`}>
                            <span className={`${isMobile ? 'text-[10px] px-1.5' : 'text-xs px-2'} font-semibold text-white bg-red-500 py-0.5 rounded-full`}>{t('orderHistory.partial')}</span>
                            <span className={`${isMobile ? 'text-[10px]' : 'text-xs'} text-red-600 font-semibold`}>{t('orderHistory.due')} {formatCurrency(order.outstandingAmount)}</span>
                          </div>
                        )}
                        {order.paymentStatus === 'partial' && !order.outstandingAmount && order.paidAmount > 0 && (
                          <div className={`flex items-center gap-1 ${isMobile ? 'mb-1' : 'mb-1.5'}`}>
                            <span className={`${isMobile ? 'text-[10px] px-1.5' : 'text-xs px-2'} font-semibold text-white bg-amber-500 py-0.5 rounded-full`}>{t('orderHistory.partial')}</span>
                            <span className={`${isMobile ? 'text-[10px]' : 'text-xs'} text-amber-600 font-semibold`}>{t('orderHistory.paid')} {formatCurrency(order.paidAmount)}</span>
                          </div>
                        )}

                        {/* Delivery boy: who has it / where it is + assign / change rider */}
                        {isDeliveryOrder(order) && (
                          <div className="mb-1.5"><DeliveryRiderChip order={order} restaurantId={restaurantId} apiClient={apiClient} onChanged={() => fetchOrders(false)} compact={isMobile} /></div>
                        )}

                        {/* Guest paid online at the QR: paid part + what is still to collect */}
                        <PaidOnlineNote order={order} formatCurrency={formatCurrency} />

                        {/* Customer / Table / Type — compact inline on mobile, grid on desktop */}
                        {isMobile ? (
                          <div className="flex items-center gap-2 text-[11px] text-gray-600 mb-1.5 py-1 px-1.5 bg-gray-50 rounded-md">
                            <span className="flex items-center gap-1 truncate"><FaUser className="text-gray-400 text-[9px] flex-shrink-0" /> {order.customerDisplay?.name || t('orderHistory.walkIn')}</span>
                            <span className="text-gray-300">|</span>
                            {isDeliveryOrder(order) ? (
                            <span className="flex items-center gap-1 min-w-0 truncate" title={deliveryAddressText(order)}>
                              <FaTruck className="text-gray-400 text-[9px] flex-shrink-0" />
                              <span className="truncate">{deliveryAddressText(order) || 'No address'}</span>
                            </span>
                            ) : (
                            <span className="flex items-center gap-1 flex-shrink-0">
                              {order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber ? <FaBed className="text-gray-400 text-[9px]" /> : <FaTable className="text-gray-400 text-[9px]" />}
                              {order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber || tableLabel(order.customerDisplay?.tableNumber || order.tableNumber) || 'N/A'}
                            </span>
                            )}
                            <span className="text-gray-300">|</span>
                            <span className="flex items-center gap-1 capitalize flex-shrink-0"><FaUtensils className="text-gray-400 text-[9px]" /> {order.orderType?.replace('-', ' ') || t('orderHistory.type.dineIn')}</span>
                          </div>
                        ) : (
                        <div className="grid grid-cols-3 gap-2.5 mb-3 p-2.5 bg-gray-50 rounded-lg border border-gray-100">
                          <div className="flex items-center gap-2">
                            <FaUser className="text-gray-400 text-sm flex-shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs text-gray-500">{t('orderHistory.customer')}</div>
                              <div className="text-sm font-medium text-gray-900">{order.customerDisplay?.name || t('orderHistory.walkIn')}</div>
                              {(sourceChip?.label === 'Online order' || sourceChip?.label === 'Dine App') && (order.customerDisplay?.phone || order.customerInfo?.phone) && (
                                <div className="flex items-center gap-1 text-xs text-gray-600 mt-0.5">
                                  <FaPhone className="text-[10px] flex-shrink-0" />
                                  <span>{order.customerDisplay?.phone || order.customerInfo?.phone}</span>
                                </div>
                              )}
                            </div>
                          </div>
                          {isDeliveryOrder(order) ? (
                          <div className="flex items-start gap-2 min-w-0">
                            <FaTruck className="text-gray-400 text-sm mt-0.5 flex-shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs text-gray-500">Delivery address</div>
                              <div className="text-sm font-medium text-gray-900 break-words line-clamp-2" title={deliveryAddressText(order)}>{deliveryAddressText(order) || 'No address'}</div>
                            </div>
                          </div>
                          ) : (
                          <div className="flex items-center gap-2">
                            {order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber ? (
                              <FaBed className="text-gray-400 text-sm" />
                            ) : (
                              <FaTable className="text-gray-400 text-sm" />
                            )}
                            <div>
                              <div className="text-xs text-gray-500">{order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber ? t('orderHistory.room') : t('orderHistory.table')}</div>
                              <div className="text-sm font-medium text-gray-900">{order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber || tableLabel(order.customerDisplay?.tableNumber || order.tableNumber) || 'N/A'}{!order.roomNumber && !order.customerDisplay?.roomNumber && !order.customerInfo?.roomNumber && order.customerDisplay?.floorName ? ` · ${order.customerDisplay.floorName}` : ''}{order.chairNumber ? ` · Seat ${order.chairNumber}` : ''}</div>
                            </div>
                          </div>
                          )}
                          <div className="flex items-center gap-2">
                            <FaUtensils className="text-gray-400 text-sm" />
                            <div>
                              <div className="text-xs text-gray-500">{t('orderHistory.typeLabel')}</div>
                              <div className="text-sm font-medium text-gray-900 capitalize">{order.orderType?.replace('-', ' ') || t('orderHistory.type.dineIn')}</div>
                            </div>
                          </div>
                        </div>
                        )}

                        {/* Items section — collapsed by default, compact on mobile */}
                        <div className={`${isMobile ? 'rounded-md p-1.5 mb-1.5 border border-gray-100 bg-gray-50' : 'bg-gradient-to-r from-gray-50 to-gray-100 rounded-lg p-2.5 border border-gray-200 mb-3'}`}>
                          <div className={`flex items-center justify-between ${isMobile ? 'mb-0.5' : 'mb-2'}`}>
                            <span className={`${isMobile ? 'text-[11px]' : 'text-sm'} font-semibold text-gray-700`}>{itemCount} {t('orderHistory.items')}</span>
                            <button
                              onClick={() => toggleOrderExpansion(order.id)}
                              className={`text-red-600 hover:text-red-700 flex items-center gap-1 ${isMobile ? 'text-[11px]' : 'text-sm'} font-medium transition-colors`}
                              title={expandedOrders.has(order.id) ? t('common.close') : t('common.view')}
                            >
                              {expandedOrders.has(order.id) ? <FaChevronUp size={isMobile ? 9 : 12} className="flex-shrink-0" /> : <FaChevronDown size={isMobile ? 9 : 12} className="flex-shrink-0" />}
                              {expandedOrders.has(order.id) ? t('common.close') : t('common.view')}
                            </button>
                          </div>
                          <div className={isMobile ? 'space-y-0.5' : 'space-y-1.5'}>
                            {(expandedOrders.has(order.id) ? (order.items || []) : (order.items || []).slice(0, 2)).map((item, idx) => (
                              <div key={idx} className={`flex justify-between ${isMobile ? 'text-[11px] py-0.5' : 'text-sm py-1'}`}>
                                <span className="text-gray-700 truncate mr-2">{item.quantity}x {item.name}</span>
                                <span className="font-medium text-gray-900 flex-shrink-0">{formatCurrency(item.total || (item.price * item.quantity))}</span>
                              </div>
                            ))}
                            {!expandedOrders.has(order.id) && itemCount > 2 && (
                              <div className={`${isMobile ? 'text-[10px]' : 'text-xs'} text-gray-500 pt-0.5`}>+{itemCount - 2} {t('common.more')}...</div>
                            )}
                          </div>
                          {order.specialInstructions && (
                            <div className={`${isMobile ? 'mt-1 pt-1' : 'mt-3 pt-2'} border-t border-gray-200`}>
                              <div className={`flex items-start gap-1.5 ${isMobile ? 'text-[11px]' : 'text-sm'}`}>
                                <span className="text-amber-600 font-semibold flex-shrink-0">{t('orderHistory.instructions')}</span>
                                <span className="text-gray-700">{order.specialInstructions}</span>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Action buttons — icon-only on mobile, full labels on desktop */}
                        <div className={`flex items-center ${isMobile ? 'gap-1 pt-1 justify-end' : 'gap-3 mt-1 pt-3 justify-between'} border-t border-gray-100`}>
                          {!isMobile && (
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              onClick={() => copyToClipboard(String(orderDisplayNumber(order)))}
                              className="flex items-center gap-1.5 cursor-pointer hover:bg-gray-50 rounded px-2 py-1 transition-colors"
                              title={t('orderHistory.clickToCopyOrderNumber')}
                            >
                              <span className="text-[11px] text-gray-400">{t('orderHistory.orderNumber')}</span>
                              <span className="text-xs font-mono font-semibold text-gray-600">#{orderDisplayNumber(order)}</span>
                              <FaCopy className="text-gray-300 text-[10px]" />
                            </div>
                            <div
                              onClick={() => copyToClipboard(order.id)}
                              className="flex items-center gap-1.5 cursor-pointer hover:bg-gray-50 rounded px-2 py-1 transition-colors min-w-0"
                              title={t('orderHistory.clickToCopyOrderId')}
                            >
                              <span className="text-[11px] text-gray-400">{t('orderHistory.orderIdLabel')}</span>
                              <span className="text-xs font-mono font-semibold text-gray-600 truncate max-w-[140px]" title={order.id}>{order.id}</span>
                              <FaCopy className="text-gray-300 text-[10px] flex-shrink-0" />
                            </div>
                          </div>
                          )}
                          <div className={`flex items-center ${isMobile ? 'gap-1 flex-wrap' : 'gap-1.5 flex-shrink-0'}`}>
                            {order.status === 'pending_payment' && (
                              <button
                                onClick={() => checkPaytmPayment(order.id)}
                                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors whitespace-nowrap"
                                title="Waiting for the guest's Paytm payment — check with Paytm now"
                              >
                                ⟳ Check payment
                              </button>
                            )}
                            {order.status === 'awaiting_approval' && (
                              <>
                                <button
                                  onClick={() => decideHeldOrder(order.id, 'approve')}
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-green-600 hover:bg-green-700 transition-colors"
                                >
                                  ✓ Approve
                                </button>
                                <button
                                  onClick={() => decideHeldOrder(order.id, 'reject')}
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-red-600 bg-white border border-red-200 hover:bg-red-50 transition-colors"
                                >
                                  ✕ Reject
                                </button>
                              </>
                            )}
                            {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                              <button
                                onClick={() => handleMarkCompleted(order.id)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-green-700 bg-green-50 border border-green-200 rounded-md hover:bg-green-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title={t('orderHistory.complete')}
                              >
                                <FaCheckCircle size={isMobile ? 11 : 12} /> {!isMobile && t('orderHistory.complete')}
                              </button>
                            )}
                            {(order.paymentStatus === 'partial' || order.outstandingAmount > 0) && order.status === 'completed' && (
                              <button
                                onClick={() => handleMarkPaid(order.id)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title={t('orderHistory.markPaid')}
                              >
                                <FaWallet size={isMobile ? 11 : 12} /> {!isMobile && t('orderHistory.markPaid')}
                              </button>
                            )}
                            {order.customerId && (order.paymentStatus === 'partial' || order.paymentStatus === 'due' || order.outstandingAmount > 0) && (
                              <button
                                onClick={() => setStatementFor({ id: order.customerId, name: order.customerInfo?.name || order.customerDisplay?.name || '', phone: order.customerInfo?.phone || order.customerDisplay?.phone || '', email: order.customerInfo?.email || '' })}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title="Customer statement"
                              >
                                <FaListAlt size={isMobile ? 11 : 12} /> {!isMobile && 'Statement'}
                              </button>
                            )}
                            <button
                              onClick={() => handleViewOrder(order)}
                              className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-gray-700 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                              title={t('orderHistory.view')}
                            >
                              <FaEye size={isMobile ? 11 : 12} /> {!isMobile && t('orderHistory.view')}
                            </button>
                            <div style={{ position: 'relative', display: (isHeldStatus(order.status) || !canReprintBilled(order)) ? 'none' : 'inline-block' }} className="flex-shrink-0">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isHeldStatus(order.status)) return; // nothing prints until approved / paid
                                  setPrintDropdownOrderId(prev => prev === order.id ? null : order.id);
                                }}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium rounded-md transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0 ${printingOrderId === order.id ? 'bg-orange-200 border border-orange-300 cursor-wait' : 'text-orange-700 bg-orange-50 border border-orange-200 hover:bg-orange-100'}`}
                                title="Print"
                                disabled={printingOrderId === order.id}
                              >
                                {printingOrderId === order.id ? <FaSpinner className="animate-spin" size={isMobile ? 11 : 12} /> : <FaPrint size={isMobile ? 11 : 12} />}
                                {!isMobile && (printingOrderId === order.id ? t('orderHistory.sending') : 'Print')}
                              </button>
                              {printDropdownOrderId === order.id && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    position: 'absolute',
                                    bottom: '100%',
                                    right: 0,
                                    marginBottom: '4px',
                                    background: '#ffffff',
                                    border: '1px solid #e5e7eb',
                                    borderRadius: '8px',
                                    boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
                                    zIndex: 50,
                                    minWidth: '130px',
                                    overflow: 'hidden',
                                  }}
                                >
                                  <button
                                    onClick={(e) => { e.stopPropagation(); handlePrintBill(order); }}
                                    style={{
                                      width: '100%',
                                      padding: '8px 12px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '8px',
                                      fontSize: '12px',
                                      fontWeight: 500,
                                      color: '#374151',
                                      background: 'transparent',
                                      border: 'none',
                                      borderBottom: '1px solid #f3f4f6',
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => { e.currentTarget.style.background = '#f9fafb'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                  >
                                    <FaReceipt size={10} style={{ color: '#10b981' }} /> {order.status === 'completed' ? 'Print Bill' : 'Print Pre-Bill'}
                                  </button>
                                  <button
                                    onClick={(e) => { e.stopPropagation(); handlePrintKOT(order); }}
                                    style={{
                                      width: '100%',
                                      padding: '8px 12px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '8px',
                                      fontSize: '12px',
                                      fontWeight: 500,
                                      color: '#374151',
                                      background: 'transparent',
                                      border: 'none',
                                      cursor: 'pointer',
                                    }}
                                    onMouseEnter={(e) => { e.currentTarget.style.background = '#f9fafb'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                                  >
                                    <FaUtensils size={10} style={{ color: '#f59e0b' }} /> Print KOT
                                  </button>
                                </div>
                              )}
                            </div>
                            {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                              <button
                                onClick={() => handleCancelOrder(order.id)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title={t('orderHistory.cancel')}
                              >
                                <FaTimesCircle size={isMobile ? 11 : 12} /> {!isMobile && t('orderHistory.cancel')}
                              </button>
                            )}
                            {renderKraStatus(order, false)}
                            {order.status === 'completed' && !order.refundedAt && canRefund && (
                              <button
                                onClick={() => handleOpenRefund(order)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-orange-700 bg-orange-50 border border-orange-200 rounded-md hover:bg-orange-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title="Refund"
                              >
                                <FaUndoAlt size={isMobile ? 11 : 12} /> {!isMobile && 'Refund'}
                              </button>
                            )}
                            {canAdvanceStatus && !isHeldStatus(order.status) && (() => {
                              const act = nextStatusAction(order.status);
                              if (!act) return null;
                              return (
                                <button
                                  onClick={() => handleAdvanceStatus(order, act.next)}
                                  className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-bold text-white rounded-md transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                  style={{ backgroundColor: act.color }}
                                  title={`Mark ${act.label}`}
                                >
                                  {act.label}
                                </button>
                              );
                            })()}
                            {order.status !== 'deleted' && order.status !== 'completed' && !isHeldStatus(order.status) && !order.orderFlow?.isDirectBilling && (
                              <button
                                onClick={() => handleEditOrder(order.id)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-white bg-red-600 rounded-md hover:bg-red-700 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title="Update Order"
                              >
                                <FaEdit size={isMobile ? 11 : 12} /> {!isMobile && 'Update Order'}
                              </button>
                            )}
                            {canEditCompletedOrders && order.status === 'completed' && (
                              <>
                                <button
                                  onClick={() => handleOpenEditCompleted(order)}
                                  className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-gray-700 bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-200 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                  title="Edit Details"
                                >
                                  <FaEdit size={isMobile ? 11 : 12} /> {!isMobile && 'Edit Details'}
                                </button>
                                <button
                                  onClick={() => handleEditItemsClick(order)}
                                  className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-white bg-red-600 rounded-md hover:bg-red-700 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                  title="Edit Items"
                                >
                                  <FaUtensils size={isMobile ? 11 : 12} /> {!isMobile && 'Edit Items'}
                                </button>
                              </>
                            )}
                            {allowOrderDelete && order.status !== 'deleted' && (
                              <button
                                onClick={() => handleDeleteOrder(order.id)}
                                className={`${isMobile ? 'p-1.5 text-[10px]' : 'px-3 py-1.5 text-xs'} font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 transition-all flex items-center gap-1 whitespace-nowrap flex-shrink-0`}
                                title="Delete"
                              >
                                <FaTrash size={isMobile ? 11 : 12} /> {!isMobile && 'Delete'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          )}

        </div>

        {/* Pagination — page-wise: click any page number or Prev/Next */}
        {totalPages > 1 && (
          <div className="w-full px-4 sm:px-6 lg:px-8 mt-8 flex flex-col sm:flex-row items-center justify-between gap-4 bg-white rounded-xl shadow-md border border-gray-200 p-4">
            <div className="text-sm text-gray-600">
              <span className="font-medium text-gray-900">{t('orderHistory.showing')}</span>{' '}
              {((currentPage - 1) * limit) + 1}-{Math.min(currentPage * limit, totalOrders)} {t('orderHistory.of')} {totalOrders} {t('orderHistory.orders')}
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-center">
              <button 
                onClick={() => handlePageChange(currentPage - 1)} 
                disabled={currentPage === 1} 
                className="p-2.5 bg-white border-2 border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
                aria-label={t('orderHistory.previousPage')}
              >
                <FaChevronLeft />
              </button>
              {/* Page numbers: click any page to go there; show up to 7 numbers or 1 … window … last */}
              {(() => {
                const maxVisible = 7;
                let pages = [];
                if (totalPages <= maxVisible) {
                  pages = Array.from({ length: totalPages }, (_, i) => i + 1);
                } else {
                  const w = 1;
                  const from = Math.max(2, currentPage - w);
                  const to = Math.min(totalPages - 1, currentPage + w);
                  pages.push(1);
                  if (from > 2) pages.push('…');
                  for (let p = from; p <= to; p++) pages.push(p);
                  if (to < totalPages - 1) pages.push('…');
                  if (totalPages > 1) pages.push(totalPages);
                }
                return pages.map((p, i) =>
                  p === '…' ? (
                    <span key={`ellipsis-${i}`} className="px-2 text-gray-400">…</span>
                  ) : (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handlePageChange(p)}
                      className={`min-w-[2.25rem] sm:min-w-[2.5rem] h-9 sm:h-10 px-2 rounded-lg border-2 text-sm font-semibold transition-all ${
                        p === currentPage
                          ? 'bg-red-600 border-red-600 text-white shadow-sm'
                          : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50 hover:border-gray-400'
                      }`}
                      aria-label={t('orderHistory.page') + ` ${p}`}
                      aria-current={p === currentPage ? 'page' : undefined}
                    >
                      {p}
                    </button>
                  )
                );
              })()}
              <button 
                onClick={() => handlePageChange(currentPage + 1)} 
                disabled={currentPage === totalPages} 
                className="p-2.5 bg-white border-2 border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm"
                aria-label={t('orderHistory.nextPage')}
              >
                <FaChevronRight />
              </button>
            </div>
          </div>
        )}
      </div>

      </>)}

      {selectedOrderForModal && typeof document !== 'undefined' && createPortal(
        <OrderDetailsModal
          order={selectedOrderForModal}
          onClose={() => setSelectedOrderForModal(null)}
        />,
        document.body
      )}

      {selectedOrderForInvoice && (
        <InvoiceModal
          order={selectedOrderForInvoice}
          restaurant={restaurant}
          onClose={() => setSelectedOrderForInvoice(null)}
          onDownloadPDF={canReprintBilled(selectedOrderForInvoice) ? handleDownloadPDF : null}
          calculateOrderTotal={calculateOrderTotal}
          formatDate={formatDate}
        />
      )}

      {/* Billing Completion Modal — rendered via portal to sit above sidebar */}
      {billingModalOrder && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes billingBackdropIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes billingSlideIn { from { opacity: 0; transform: translateY(24px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
          ` }} />
          <div
            className={`fixed inset-0 z-[10200] flex items-center justify-center ${isMobileEmbed ? 'p-2 pb-16' : 'p-3'}`}
            style={{ animation: 'billingBackdropIn 0.2s ease-out' }}
            onClick={() => !billingModalProcessing && closeBillingModal()}
          >
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <div
              className="relative w-full rounded-2xl shadow-2xl bg-white overflow-hidden flex flex-col"
              style={{
                maxWidth: '720px',
                maxHeight: isMobileEmbed ? 'calc(var(--app-height, 85vh) - 60px)' : '94vh',
                animation: 'billingSlideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                border: '1px solid rgba(0,0,0,0.06)',
                boxShadow: '0 25px 60px rgba(0,0,0,0.12), 0 4px 16px rgba(0,0,0,0.06)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div style={{
                background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                padding: '14px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    width: '36px', height: '36px', borderRadius: '10px',
                    background: 'rgba(255,255,255,0.2)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                  }}>
                    <FaReceipt size={16} style={{ color: '#ffffff' }} />
                  </div>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: '#ffffff' }}>
                      {t('orderHistory.completeBilling')}
                    </div>
                    <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.8)', marginTop: '1px' }}>
                      {t('orderHistory.orderHash')}{orderDisplayNumber(billingModalOrder)}
                      {billingTableNumber ? ` \u00B7 ${t('orderHistory.tablePrefix')} ${billingTableNumber}` : ''}
                      {billingCustomerName ? ` \u00B7 ${billingCustomerName}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => !billingModalProcessing && closeBillingModal()}
                  style={{
                    width: '32px', height: '32px', borderRadius: '50%', border: 'none',
                    background: 'rgba(255,255,255,0.2)', color: '#ffffff', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    transition: 'all 0.2s'
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.3)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.2)'; }}
                >
                  <FaTimes size={14} />
                </button>
              </div>

              {/* OrderSummary in billing mode */}
              {billingModalCart.length > 0 ? (
                <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                  <OrderSummary
                    restaurant={restaurant}
                    cart={billingModalCart}
                    setCart={setBillingModalCart}
                    orderType={billingModalOrder.orderType || 'dine-in'}
                    setOrderType={() => {}}
                    paymentMethod={billingModalPaymentMethod}
                    setPaymentMethod={setBillingModalPaymentMethod}
                    paymentReference={billingModalPaymentReference}
                    onPaymentReferenceChange={setBillingModalPaymentReference}
                    onClearCart={() => {}}
                    onProcessOrder={handleBillingProcessOrder}
                    onSaveOrder={() => {}}
                    onPlaceOrder={() => {}}
                    onRemoveFromCart={() => {}}
                    onAddToCart={() => {}}
                    onUpdateCartItemQuantity={(cartId, newQty) => {
                      setBillingModalCart(prev => prev.map(item =>
                        item.cartId === cartId ? { ...item, quantity: newQty } : item
                      ).filter(item => item.quantity > 0));
                    }}
                    onTableNumberChange={(val) => setBillingTableNumber(val)}
                    onCustomerNameChange={(val) => setBillingCustomerName(val)}
                    onCustomerMobileChange={(val) => setBillingCustomerMobile(val)}
                    processing={billingModalProcessing}
                    placingOrder={false}
                    orderSuccess={billingOrderSuccess}
                    setOrderSuccess={setBillingOrderSuccess}
                    error={null}
                    getTotalAmount={getBillingModalTotalAmount}
                    tableNumber={billingTableNumber}
                    customerName={billingCustomerName}
                    customerMobile={billingCustomerMobile}
                    orderLookup=""
                    setOrderLookup={() => {}}
                    currentOrder={billingModalOrder}
                    setCurrentOrder={() => {}}
                    onShowQRCode={() => {}}
                    restaurantId={restaurantId}
                    restaurantName={restaurant?.name || ''}
                    taxSettings={taxSettings}
                    printSettings={printSettings}
                    menuItems={menuItems}
                    onClose={closeBillingModal}
                    billingMode={true}
                    billingSettings={restaurant?.billingSettings || {}}
                    businessType={restaurant?.businessType || 'restaurant'}
                    countryCode={restaurant?.countryCode || 'IN'}
                    defaultTaxName={restaurant?.currencySettings?.taxLabel || 'Tax'}
                    multiPricingEnabled={multiPricingEnabled}
                    pricingRules={pricingRules}
                    activePricingRuleId={activePricingRuleId}
                    setActivePricingRuleId={setActivePricingRuleId}
                    upiSettings={upiSettings}
                    whatsappConnected={whatsappConnected}
                    posSettings={restaurant?.posSettings || {}}
                    userRole={(() => { try { return JSON.parse(localStorage.getItem('user') || '{}').role || 'waiter'; } catch { return 'waiter'; } })()}
                  />
                </div>
              ) : (
                <div style={{ padding: '60px', textAlign: 'center' }}>
                  <div style={{
                    width: '64px', height: '64px', margin: '0 auto 20px', borderRadius: '50%',
                    background: 'linear-gradient(135deg, #f3f4f6 0%, #e5e7eb 100%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                  }}>
                    <FaReceipt size={28} style={{ color: '#9ca3af' }} />
                  </div>
                  <div style={{ fontSize: '16px', color: '#6b7280', fontWeight: 500 }}>{t('orderHistory.noItemsInOrder')}</div>
                </div>
              )}
            </div>
          </div>
        </>,
        document.body
      )}

      {statementFor && (
        <StatementModal customerId={statementFor.id} customerName={statementFor.name} customerPhone={statementFor.phone}
          customerEmail={statementFor.email} onClose={() => setStatementFor(null)} />
      )}
      {/* Mark as Fully Paid confirmation modal */}
      {markPaidOrderId && typeof document !== 'undefined' && createPortal((() => {
        const paidOrder = orders.find(o => o.id === markPaidOrderId);
        const outstandingAmt = paidOrder?.outstandingAmount || 0;
        return (
          <>
            <style dangerouslySetInnerHTML={{ __html: `
              @keyframes markPaidBackdropIn { from { opacity: 0; } to { opacity: 1; } }
              @keyframes markPaidDialogIn { from { opacity: 0; transform: scale(0.92) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
            ` }} />
            <div
              className="fixed inset-0 flex items-center justify-center p-4 sm:p-6"
              style={{ zIndex: 10100, animation: 'markPaidBackdropIn 0.2s ease-out' }}
              aria-modal="true"
              role="dialog"
              aria-labelledby="mark-paid-title"
            >
              <div
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={() => !markPaidSubmitting && setMarkPaidOrderId(null)}
              />
              <div
                className="relative w-full max-w-[min(90vw,400px)] rounded-2xl shadow-2xl border-2 border-gray-200 bg-white overflow-hidden"
                style={{ animation: 'markPaidDialogIn 0.35s cubic-bezier(0.34,1.56,0.64,1)' }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="p-5 sm:p-6 text-center">
                  <div className="mx-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-amber-100 flex items-center justify-center mb-4">
                    <FaWallet className="text-amber-600 text-2xl sm:text-3xl" />
                  </div>
                  <h2 id="mark-paid-title" className="text-lg sm:text-xl font-bold text-gray-900 mb-2">
                    {t('orderHistory.markAsFullyPaidTitle')}
                  </h2>
                  <p className="text-sm sm:text-base text-gray-600 mb-2">
                    {t('orderHistory.markAsFullyPaidDesc')}
                  </p>
                  {outstandingAmt > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
                      <span className="text-sm text-amber-700">{t('orderHistory.outstandingLabel')} </span>
                      <span className="text-lg font-bold text-amber-800">{formatCurrency(outstandingAmt)}</span>
                    </div>
                  )}
                  {outstandingAmt > 0 && paidOrder?.customerId && (
                    <div className="text-left mb-4 space-y-3">
                      <div>
                        <div className="text-xs font-semibold text-gray-600 mb-1">Amount received</div>
                        <input type="number" min="0" step="0.01" value={markPaidAmount}
                          onChange={(e) => setMarkPaidAmount(e.target.value)}
                          className="w-full px-3 py-2 border-2 border-gray-200 rounded-xl text-base font-bold" />
                        {(parseFloat(markPaidAmount) || 0) > 0 && (parseFloat(markPaidAmount) || 0) < outstandingAmt - 0.009 && (
                          <div className="text-xs text-amber-700 mt-1">{formatCurrency(Math.round((outstandingAmt - (parseFloat(markPaidAmount) || 0)) * 100) / 100)} stays due on this bill</div>
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-gray-600 mb-1">Paid by</div>
                        <div className="flex flex-wrap gap-2">
                          {markPaidMethods.map(m => (
                            <button key={m.id} type="button" onClick={() => setMarkPaidMethod(m.id)}
                              className={'px-3 py-1.5 rounded-lg text-xs font-semibold border-2 ' + (markPaidMethod === m.id ? 'border-green-600 bg-green-50 text-green-800' : 'border-gray-200 bg-white text-gray-700')}>
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="flex flex-col-reverse sm:flex-row gap-3 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => !markPaidSubmitting && setMarkPaidOrderId(null)}
                      disabled={markPaidSubmitting}
                      className="min-h-[48px] sm:min-h-[44px] w-full sm:flex-1 px-4 py-3 sm:py-2 text-sm font-medium text-gray-700 bg-gray-100 border-2 border-gray-200 rounded-xl hover:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-2 disabled:opacity-60 transition-all touch-manipulation"
                    >
                      {t('orderHistory.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => executeMarkPaid(markPaidOrderId)}
                      disabled={markPaidSubmitting}
                      className="min-h-[48px] sm:min-h-[44px] w-full sm:flex-1 px-4 py-3 sm:py-2 text-sm font-medium text-amber-700 bg-amber-50 border-2 border-amber-200 rounded-xl hover:bg-amber-100 flex items-center justify-center gap-2 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-2 disabled:opacity-60 transition-all touch-manipulation"
                    >
                      {markPaidSubmitting ? (
                        <>
                          <FaSpinner className="text-lg" style={{ animation: 'spin 1s linear infinite' }} />
                          {t('orderHistory.settling')}
                        </>
                      ) : (
                        <>
                          <FaWallet />
                          {t('orderHistory.markAsPaid')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        );
      })(), document.body)}

      {/* Cancel order modal — replaces native prompt() */}
      {cancelModalOrderId && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes cancelBackdropIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes cancelDialogIn { from { opacity: 0; transform: scale(0.92) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
          ` }} />
          <div
            className="fixed inset-0 z-[10300] flex items-center justify-center p-4 sm:p-6"
            style={{ animation: 'cancelBackdropIn 0.2s ease-out' }}
            aria-modal="true"
            role="dialog"
            aria-labelledby="cancel-order-title"
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={closeCancelModal}
            />
            <div
              className="relative w-full max-w-[min(92vw,460px)] rounded-2xl shadow-2xl border-2 border-gray-200 bg-white overflow-hidden"
              style={{ animation: 'cancelDialogIn 0.35s cubic-bezier(0.34,1.56,0.64,1)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0">
                    <FaTimesCircle className="text-red-600 text-2xl" />
                  </div>
                  <div>
                    <h2 id="cancel-order-title" className="text-lg sm:text-xl font-bold text-gray-900">
                      {t('orderHistory.cancelThisOrder')}
                    </h2>
                    <p className="text-xs sm:text-sm text-gray-500">
                      {t('orderHistory.provideReasonForCancellation')}
                    </p>
                  </div>
                </div>

                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
                  {t('orderHistory.cancellationReason')} <span className="text-red-600">*</span>
                </label>
                <textarea
                  value={cancelReason}
                  onChange={(e) => { setCancelReason(e.target.value); if (cancelError) setCancelError(null); }}
                  disabled={cancelSubmitting}
                  rows={3}
                  autoFocus
                  placeholder={t('orderHistory.cancelReasonPlaceholder')}
                  className="w-full px-3 py-2.5 text-sm border-2 border-gray-200 rounded-lg focus:outline-none focus:border-red-400 focus:ring-2 focus:ring-red-100 resize-none disabled:bg-gray-50"
                />

                {/* Quick reason chips */}
                <div className="flex flex-wrap gap-2 mt-3">
                  {[t('orderHistory.customerChangedMind'), t('orderHistory.itemUnavailable'), t('orderHistory.wrongOrder'), t('orderHistory.longWaitTime'), t('orderHistory.duplicateOrder')].map(r => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => { setCancelReason(r); if (cancelError) setCancelError(null); }}
                      disabled={cancelSubmitting}
                      className="px-3 py-1 text-xs font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-full transition-colors disabled:opacity-60"
                    >
                      {r}
                    </button>
                  ))}
                </div>

                {cancelError && (
                  <p className="text-sm text-red-600 mt-3">{cancelError}</p>
                )}

                <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
                  <button
                    type="button"
                    onClick={closeCancelModal}
                    disabled={cancelSubmitting}
                    className="min-h-[44px] w-full sm:flex-1 px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 border-2 border-gray-200 rounded-xl hover:bg-gray-200 disabled:opacity-60 transition-all"
                  >
                    {t('orderHistory.keepOrder')}
                  </button>
                  <button
                    type="button"
                    onClick={submitCancelOrder}
                    disabled={cancelSubmitting || !cancelReason.trim()}
                    className="min-h-[44px] w-full sm:flex-1 px-4 py-2 text-sm font-medium text-white bg-red-600 border-2 border-red-600 rounded-xl hover:bg-red-700 flex items-center justify-center gap-2 disabled:opacity-60 transition-all"
                  >
                    {cancelSubmitting ? (
                      <>
                        <FaSpinner className="animate-spin" />
                        {t('orderHistory.cancelling')}
                      </>
                    ) : (
                      <>
                        <FaTimesCircle />
                        {t('orderHistory.cancelOrder')}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>,
      document.body)}

      {/* Refund modal */}
      {refundModalOrder && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes refundBackdropIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes refundDialogIn { from { opacity: 0; transform: scale(0.92) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
          ` }} />
          <div
            className="fixed inset-0 z-[10300] flex items-center justify-center p-4 sm:p-6"
            style={{ animation: 'refundBackdropIn 0.2s ease-out' }}
            aria-modal="true"
            role="dialog"
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={closeRefundModal}
            />
            <div
              className="relative w-full max-w-[min(92vw,480px)] rounded-2xl shadow-2xl border-2 border-gray-200 bg-white overflow-hidden"
              style={{ animation: 'refundDialogIn 0.35s cubic-bezier(0.34,1.56,0.64,1)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5 sm:p-6">
                {/* Header */}
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-12 h-12 rounded-full bg-orange-50 flex items-center justify-center flex-shrink-0">
                    <FaUndoAlt className="text-orange-600 text-xl" />
                  </div>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-gray-900">
                      Refund Order #{orderDisplayNumber(refundModalOrder)}
                    </h2>
                    <p className="text-xs sm:text-sm text-gray-500">
                      Order total: {formatCurrency(refundModalOrder.finalAmount || refundModalOrder.totalAmount || 0)}
                    </p>
                  </div>
                </div>

                {/* Full / Partial toggle */}
                <div className="flex gap-2 mb-4">
                  <button
                    type="button"
                    onClick={() => {
                      setRefundType('full');
                      setRefundAmount(String(refundModalOrder.finalAmount || refundModalOrder.totalAmount || 0));
                      if (refundError) setRefundError(null);
                    }}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border-2 transition-all ${
                      refundType === 'full'
                        ? 'bg-orange-50 border-orange-300 text-orange-700'
                        : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    Full Refund
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRefundType('partial');
                      setRefundAmount('');
                      if (refundError) setRefundError(null);
                    }}
                    className={`flex-1 px-3 py-2 text-xs font-semibold rounded-lg border-2 transition-all ${
                      refundType === 'partial'
                        ? 'bg-orange-50 border-orange-300 text-orange-700'
                        : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                    }`}
                  >
                    Partial Refund
                  </button>
                </div>

                {/* Info banner */}
                {refundType === 'full' ? (
                  <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                    <p className="text-xs text-amber-800">
                      <span className="font-semibold">Full refund</span> will reverse all calculations — inventory, loyalty points, customer stats, and promo usage will be restored.
                    </p>
                  </div>
                ) : (
                  <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <p className="text-xs text-blue-800">
                      <span className="font-semibold">Partial refund</span> records the refund amount. Order stays completed in reports. No inventory/loyalty reversals.
                    </p>
                  </div>
                )}

                {/* Refund amount */}
                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
                  Refund Amount <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={refundModalOrder.finalAmount || refundModalOrder.totalAmount || 0}
                  value={refundAmount}
                  onChange={(e) => { setRefundAmount(e.target.value); if (refundError) setRefundError(null); }}
                  disabled={refundSubmitting || refundType === 'full'}
                  placeholder="Enter refund amount"
                  className="w-full px-3 py-2.5 text-sm border-2 border-gray-200 rounded-lg focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:bg-gray-50 mb-3"
                />

                {/* Partial refund: which items came back (optional) — those go back to stock */}
                {refundType === 'partial' && (refundModalOrder.items || []).length > 0 && (
                  <div className="mb-3">
                    <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wide mb-1">
                      Items returned to stock <span className="font-normal normal-case text-gray-400">(optional)</span>
                    </label>
                    <p className="text-[11px] text-gray-400 mb-2">Only if the customer handed items back unused. Leave at 0 for a price adjustment.</p>
                    <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
                      {(refundModalOrder.items || []).map((it, idx) => {
                        const max = Number(it.quantity) || 0;
                        const q = Number(refundReturnQty[idx]) || 0;
                        const setQ = (v) => setRefundReturnQty(prev => ({ ...prev, [idx]: Math.max(0, Math.min(max, v)) }));
                        return (
                          <div key={idx} className="flex items-center justify-between gap-2 px-3 py-2">
                            <span className="text-sm text-gray-700 truncate">
                              {it.name}{it.selectedVariant?.name ? ` (${it.selectedVariant.name})` : ''}
                              <span className="text-gray-400"> × {max}</span>
                            </span>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <button type="button" disabled={refundSubmitting || q <= 0} onClick={() => setQ(q - 1)}
                                className="w-7 h-7 rounded-md border border-gray-200 text-gray-600 disabled:opacity-40" aria-label={`Return one less ${it.name}`}>−</button>
                              <span className="w-6 text-center text-sm font-semibold tabular-nums">{q}</span>
                              <button type="button" disabled={refundSubmitting || q >= max} onClick={() => setQ(q + 1)}
                                className="w-7 h-7 rounded-md border border-gray-200 text-gray-600 disabled:opacity-40" aria-label={`Return one more ${it.name}`}>+</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* KRA credit-note reason (Kenya eTIMS) — sent to KRA as rfdRsnCd (§4.16) on the credit note */}
                {etimsActiveFor(restaurant) && (
                  <div className="mb-3">
                    <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
                      KRA Credit Note Reason <span className="text-red-600">*</span>
                    </label>
                    <select
                      value={refundRfdRsnCd}
                      onChange={(e) => setRefundRfdRsnCd(e.target.value)}
                      disabled={refundSubmitting}
                      className="w-full px-3 py-2.5 text-sm border-2 border-gray-200 rounded-lg focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:bg-gray-50"
                    >
                      {KRA_REFUND_REASONS.map(r => (
                        <option key={r.code} value={r.code}>{r.code} — {r.label}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-gray-400 mt-1">Reported to KRA eTIMS as the credit-note reason; the refund is fiscalised + printed as a credit note.</p>
                  </div>
                )}

                {/* Reason */}
                <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wide mb-2">
                  Reason <span className="text-red-600">*</span>
                </label>
                <textarea
                  value={refundReason}
                  onChange={(e) => { setRefundReason(e.target.value); if (refundError) setRefundError(null); }}
                  disabled={refundSubmitting}
                  rows={2}
                  placeholder="e.g. Customer complaint, wrong item, quality issue..."
                  className="w-full px-3 py-2.5 text-sm border-2 border-gray-200 rounded-lg focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 resize-none disabled:bg-gray-50"
                />

                {/* Quick reason chips */}
                <div className="flex flex-wrap gap-2 mt-3">
                  {['Customer Complaint', 'Wrong Item Served', 'Quality Issue', 'Overcharged', 'Item Not Received'].map(r => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => { setRefundReason(r); if (refundError) setRefundError(null); }}
                      disabled={refundSubmitting}
                      className="px-3 py-1 text-xs font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-full transition-colors disabled:opacity-60"
                    >
                      {r}
                    </button>
                  ))}
                </div>

                {refundError && (
                  <p className="text-sm text-red-600 mt-3">{refundError}</p>
                )}

                {/* Actions */}
                <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
                  <button
                    type="button"
                    onClick={closeRefundModal}
                    disabled={refundSubmitting}
                    className="min-h-[44px] w-full sm:flex-1 px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 border-2 border-gray-200 rounded-xl hover:bg-gray-200 disabled:opacity-60 transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={submitRefund}
                    disabled={refundSubmitting || !refundAmount || !refundReason.trim()}
                    className="min-h-[44px] w-full sm:flex-1 px-4 py-2 text-sm font-medium text-white bg-orange-600 border-2 border-orange-600 rounded-xl hover:bg-orange-700 flex items-center justify-center gap-2 disabled:opacity-60 transition-all"
                  >
                    {refundSubmitting ? (
                      <>
                        <FaSpinner className="animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <FaUndoAlt />
                        {refundType === 'full' ? `Refund ${formatCurrency(parseFloat(refundAmount) || 0)}` : `Refund ${formatCurrency(parseFloat(refundAmount) || 0)}`}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Delete order confirmation modal */}
      {deleteConfirmOrderId && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes deleteBackdropIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes deleteDialogIn { from { opacity: 0; transform: scale(0.92) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
          ` }} />
          <div
            className="fixed inset-0 z-[10200] flex items-center justify-center p-4 sm:p-6"
            style={{ animation: 'deleteBackdropIn 0.2s ease-out' }}
            aria-modal="true"
            role="dialog"
            aria-labelledby="delete-order-title"
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => !deleteSubmitting && (setDeleteConfirmOrderId(null), setDeleteError(null))}
            />
            <div
              className="relative w-full max-w-md rounded-2xl shadow-2xl border-2 border-gray-200 bg-white overflow-hidden"
              style={{ animation: 'deleteDialogIn 0.35s cubic-bezier(0.34,1.56,0.64,1)', minWidth: '340px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5 sm:p-6 text-center">
                <div className="mx-auto w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
                  <FaTrash className="text-gray-600 text-2xl sm:text-3xl" />
                </div>
                <h2 id="delete-order-title" className="text-lg sm:text-xl font-bold text-gray-900 mb-2">
                  {t('orderHistory.deleteModalTitle') || 'Delete this order?'}
                </h2>
                <p className="text-sm sm:text-base text-gray-600 mb-6">
                  {t('orderHistory.deleteConfirm') || 'Are you sure you want to delete this order? It will move to Deleted and you can view it under status "Deleted".'}
                </p>
                {deleteError && (
                  <p className="text-sm text-red-600 mb-4 px-2">{deleteError}</p>
                )}
                <div className="flex flex-col-reverse sm:flex-row gap-3 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => !deleteSubmitting && (setDeleteConfirmOrderId(null), setDeleteError(null))}
                    disabled={deleteSubmitting}
                    className="min-h-[48px] sm:min-h-[44px] w-full sm:flex-1 px-4 py-3 sm:py-2 text-sm font-medium text-gray-700 bg-gray-100 border-2 border-gray-200 rounded-xl hover:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-gray-400 focus:ring-offset-2 disabled:opacity-60 transition-all touch-manipulation"
                  >
                    {t('common.cancel') || 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={executeDeleteOrder}
                    disabled={deleteSubmitting}
                    className="min-h-[48px] sm:min-h-[44px] w-full sm:flex-1 px-4 py-3 sm:py-2 text-sm font-medium text-white bg-red-600 border-2 border-red-600 rounded-xl hover:bg-red-700 flex items-center justify-center gap-2 focus:outline-none focus:ring-2 focus:ring-red-400 focus:ring-offset-2 disabled:opacity-60 transition-all touch-manipulation"
                  >
                    {deleteSubmitting ? (
                      <>
                        <FaSpinner className="text-lg" style={{ animation: 'spin 1s linear infinite' }} />
                        {t('common.deleting') || 'Deleting…'}
                      </>
                    ) : (
                      <>
                        <FaTrash />
                        {t('common.delete') || 'Delete'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* ========== EDIT COMPLETED ORDER MODAL ========== */}
      {editCompletedOrder && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes editCompBackdropIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes editCompDialogIn { from { opacity: 0; transform: scale(0.92) translateY(16px); } to { opacity: 1; transform: scale(1) translateY(0); } }
          ` }} />
          <div
            className={`fixed inset-0 z-[10400] flex items-center justify-center ${isMobileEmbed ? 'p-3 pb-16' : 'p-4 sm:p-6'}`}
            style={{ animation: 'editCompBackdropIn 0.2s ease-out' }}
            aria-modal="true"
            role="dialog"
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => !editCompletedSaving && setEditCompletedOrder(null)}
            />
            <div
              className={`relative w-full max-w-[min(95vw,560px)] rounded-2xl shadow-2xl border border-gray-200 bg-white overflow-hidden flex flex-col ${isMobileEmbed ? '' : 'max-h-[90vh]'}`}
              style={{ animation: 'editCompDialogIn 0.35s cubic-bezier(0.34,1.56,0.64,1)', ...(isMobileEmbed ? { maxHeight: 'calc(var(--app-height, 85vh) - 60px)' } : {}) }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between flex-shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center">
                    <FaEdit className="text-red-600 text-lg" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-gray-900">Edit Completed Order</h2>
                    <p className="text-xs text-gray-500">#{orderDisplayNumber(editCompletedOrder)} &bull; {editCompletedOrder.id?.slice(0, 8)}...</p>
                  </div>
                </div>
                <button
                  onClick={() => setEditCompletedOrder(null)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors"
                >
                  <FaTimes size={16} />
                </button>
              </div>

              {/* Scrollable body */}
              <div className="overflow-y-auto flex-1 px-5 py-4 space-y-4">
                {/* Items (read-only) */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 block">Items (read-only)</label>
                  <div className="bg-gray-50 rounded-xl p-3 text-sm text-gray-700 space-y-1">
                    {(editCompletedOrder.items || []).map((item, i) => (
                      <div key={i} className="flex justify-between">
                        <span>{item.quantity}x {item.name}{(item.selectedVariant?.name || item.variant?.name) ? ` (${item.selectedVariant?.name || item.variant?.name})` : ''}</span>
                        <span className="font-medium">{formatCurrency(item.total || item.price * item.quantity)}</span>
                      </div>
                    ))}
                    <div className="border-t border-gray-200 pt-2 mt-2 flex justify-between font-bold">
                      <span>Total</span>
                      <span>{formatCurrency(editCompletedOrder.finalAmount || editCompletedOrder.totalAmount)}</span>
                    </div>
                  </div>
                </div>

                {/* Order Type */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Order Type</label>
                  <select
                    value={editCompletedForm.orderType}
                    onChange={(e) => setEditCompletedForm(f => ({ ...f, orderType: e.target.value }))}
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                  >
                    <option value="dine-in">Dine-in</option>
                    <option value="takeaway">Takeaway</option>
                    <option value="delivery">Delivery</option>
                  </select>
                </div>

                {/* Payment Details */}
                <div className="space-y-3">
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block">Payment Method</label>
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      // The restaurant's own methods (e.g. M-PESA in Kenya) when it has its own list — the same
                      // buttons the POS shows — plus the bill's current method and Settlement. Otherwise as before.
                      const own = Array.isArray(restaurant?.posSettings?.paymentMethods) ? posPaymentMethodOptions(restaurant.posSettings).map(o => o.id) : null;
                      if (!own) return ['cash', 'upi', 'card', 'online', 'other', 'split'];
                      const cur = editCompletedOrder?.paymentMethod;
                      return [...own, ...(cur && cur !== 'split' && !own.includes(cur) ? [cur] : []), 'split'];
                    })().map(m => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          const updates = { paymentMethod: m };
                          if (m === 'split' && editCompletedForm.splitPayments.length < 2) {
                            updates.splitPayments = [{ method: 'cash', amount: 0 }, { method: 'upi', amount: 0 }];
                          }
                          if (m !== 'cash') { updates.cashReceived = 0; updates.changeReturned = 0; }
                          setEditCompletedForm(f => ({ ...f, ...updates }));
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-all capitalize ${
                          editCompletedForm.paymentMethod === m
                            ? 'bg-red-50 border-red-300 text-red-700 ring-1 ring-red-200'
                            : 'bg-gray-50 border-gray-200 text-gray-600 hover:bg-gray-100'
                        }`}
                      >
                        {m === 'split' ? 'Settlement' : (Array.isArray(restaurant?.posSettings?.paymentMethods) ? paymentMethodLabel(m, posPaymentMethodOptions(restaurant.posSettings)) : m)}
                      </button>
                    ))}
                  </div>

                  {/* M-Pesa transaction code — add or fix it on a closed bill */}
                  {isMpesaMethod(editCompletedForm.paymentMethod, (restaurant?.posSettings?.paymentMethods || []).find(x => x?.id === editCompletedForm.paymentMethod)?.label) && (
                    <input
                      type="text"
                      data-testid="edit-mpesa-ref"
                      placeholder="M-Pesa Transaction ID (e.g. SL45HX2K9P)"
                      value={editCompletedForm.paymentReference || ''}
                      onChange={(e) => setEditCompletedForm(f => ({ ...f, paymentReference: cleanPaymentReference(e.target.value) }))}
                      className="w-full px-3 py-2 text-sm border border-green-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-200 tracking-wide"
                    />
                  )}

                  {/* Split Payment Editor */}
                  {editCompletedForm.paymentMethod === 'split' && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2">
                      <div className="text-xs font-semibold text-blue-700">Settlement Breakdown</div>
                      {(editCompletedForm.splitPayments || []).map((sp, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <select
                            value={sp.method}
                            onChange={(e) => {
                              const updated = [...editCompletedForm.splitPayments];
                              updated[i] = { ...updated[i], method: e.target.value };
                              setEditCompletedForm(f => ({ ...f, splitPayments: updated }));
                            }}
                            className="px-2 py-1.5 text-xs rounded-lg border border-blue-200 bg-white focus:ring-1 focus:ring-blue-300 outline-none"
                          >
                            {['cash', 'upi', 'card', 'online', 'other'].map(m => (
                              <option key={m} value={m} className="capitalize">{m.charAt(0).toUpperCase() + m.slice(1)}</option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="0"
                            value={sp.amount || ''}
                            onChange={(e) => {
                              const updated = [...editCompletedForm.splitPayments];
                              updated[i] = { ...updated[i], amount: Number(e.target.value) || 0 };
                              setEditCompletedForm(f => ({ ...f, splitPayments: updated }));
                            }}
                            placeholder="Amount"
                            className="flex-1 px-2 py-1.5 text-xs rounded-lg border border-blue-200 bg-white focus:ring-1 focus:ring-blue-300 outline-none"
                          />
                          {editCompletedForm.splitPayments.length > 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = editCompletedForm.splitPayments.filter((_, j) => j !== i);
                                setEditCompletedForm(f => ({ ...f, splitPayments: updated }));
                              }}
                              className="w-6 h-6 flex items-center justify-center rounded-full text-red-400 hover:text-red-600 hover:bg-red-50 text-xs"
                            >✕</button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setEditCompletedForm(f => ({
                            ...f,
                            splitPayments: [...(f.splitPayments || []), { method: 'cash', amount: 0 }]
                          }));
                        }}
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium"
                      >
                        + Add Payment Method
                      </button>
                      {(() => {
                        const splitTotal = (editCompletedForm.splitPayments || []).reduce((s, sp) => s + (sp.amount || 0), 0);
                        const orderTotal = editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0;
                        const balanced = Math.abs(splitTotal - orderTotal) < 0.01;
                        return (
                          <div className={`flex justify-between items-center text-xs pt-2 border-t border-blue-200 font-semibold ${balanced ? 'text-green-600' : 'text-amber-600'}`}>
                            <span>Total: {formatCurrency(splitTotal)} / {formatCurrency(orderTotal)}</span>
                            <span>{balanced ? '✓ Balanced' : `${getCurrencySymbol()}${Math.abs(orderTotal - splitTotal).toFixed(2)} ${splitTotal < orderTotal ? 'remaining' : 'over'}`}</span>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Cash Tendering — flag-gated (same toggle that drives the POS panel + bill print) */}
                  {editCompletedForm.paymentMethod === 'cash' && restaurant?.billingSettings?.cashTenderingEnabled && (
                    <div className="rounded-xl border border-gray-200 bg-gray-50/50 p-3 space-y-2">
                      <div className="flex items-center gap-3">
                        <div className="flex-1">
                          <label className="text-[10px] font-semibold text-gray-400 uppercase">Cash Received</label>
                          <input
                            type="number"
                            min="0"
                            value={editCompletedForm.cashReceived || ''}
                            onChange={(e) => {
                              const cr = Number(e.target.value) || 0;
                              const orderTotal = editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0;
                              setEditCompletedForm(f => ({ ...f, cashReceived: cr, changeReturned: Math.max(0, cr - orderTotal) }));
                            }}
                            className="w-full px-2 py-1.5 text-sm rounded-lg border border-gray-200 focus:ring-1 focus:ring-red-200 outline-none"
                          />
                        </div>
                        {editCompletedForm.changeReturned > 0 && (
                          <div className="flex-1">
                            <label className="text-[10px] font-semibold text-gray-400 uppercase">Change Returned</label>
                            <div className="px-2 py-1.5 text-sm text-green-600 font-medium">{formatCurrency(editCompletedForm.changeReturned)}</div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Payment Status */}
                  <div>
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Payment Status</label>
                    <div className="flex gap-2">
                      {[
                        { id: 'paid', label: 'Paid', active: 'bg-green-50 border-green-300 text-green-700 ring-1 ring-green-200' },
                        { id: 'partial', label: 'Partial', active: 'bg-amber-50 border-amber-300 text-amber-700 ring-1 ring-amber-200' },
                        { id: 'due', label: 'Due (Udhar)', active: 'bg-red-50 border-red-300 text-red-700 ring-1 ring-red-200' },
                      ].map(s => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            const orderTotal = editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0;
                            const updates = { paymentStatus: s.id };
                            if (s.id === 'paid') { updates.paidAmount = orderTotal; updates.outstandingAmount = 0; }
                            else if (s.id === 'due') { updates.paidAmount = 0; updates.outstandingAmount = orderTotal; }
                            else if (s.id === 'partial') { updates.paidAmount = editCompletedForm.paidAmount || 0; updates.outstandingAmount = Math.max(0, orderTotal - (editCompletedForm.paidAmount || 0)); }
                            setEditCompletedForm(f => ({ ...f, ...updates }));
                          }}
                          className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border transition-all ${
                            editCompletedForm.paymentStatus === s.id
                              ? s.active
                              : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-gray-100'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Partial / Due Amount Details */}
                  {(editCompletedForm.paymentStatus === 'partial' || editCompletedForm.paymentStatus === 'due') && (
                    <div className={`rounded-xl border p-3 space-y-2 ${editCompletedForm.paymentStatus === 'due' ? 'border-red-200 bg-red-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
                      {editCompletedForm.paymentStatus === 'partial' && (
                        <div>
                          <label className="text-[10px] font-semibold text-gray-400 uppercase">Paid Amount</label>
                          <input
                            type="number"
                            min="0"
                            max={editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0}
                            value={editCompletedForm.paidAmount || ''}
                            onChange={(e) => {
                              const pa = Number(e.target.value) || 0;
                              const orderTotal = editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0;
                              setEditCompletedForm(f => ({ ...f, paidAmount: pa, outstandingAmount: Math.max(0, orderTotal - pa) }));
                            }}
                            className="w-full px-2 py-1.5 text-sm rounded-lg border border-gray-200 focus:ring-1 focus:ring-amber-200 outline-none"
                          />
                        </div>
                      )}
                      <div className="flex justify-between text-xs">
                        <span className={`font-semibold ${editCompletedForm.paymentStatus === 'due' ? 'text-red-600' : 'text-amber-600'}`}>Outstanding</span>
                        <span className={`font-bold ${editCompletedForm.paymentStatus === 'due' ? 'text-red-700' : 'text-amber-700'}`}>
                          {formatCurrency(editCompletedForm.outstandingAmount || (editCompletedOrder?.finalAmount || editCompletedOrder?.totalAmount || 0))}
                        </span>
                      </div>
                      {editCompletedForm.paymentStatus === 'partial' && editCompletedForm.paidAmount > 0 && (
                        <div className="flex justify-between text-xs">
                          <span className="font-semibold text-green-600">Paid</span>
                          <span className="font-bold text-green-700">{formatCurrency(editCompletedForm.paidAmount)}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Delivery Type */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Delivery Type</label>
                  <input
                    type="text"
                    value={editCompletedForm.deliveryType}
                    onChange={(e) => setEditCompletedForm(f => ({ ...f, deliveryType: e.target.value }))}
                    placeholder="e.g., self-pickup, delivery partner"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                  />
                </div>

                {/* Table Number */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Table Number</label>
                  <input
                    type="text"
                    value={editCompletedForm.tableNumber}
                    onChange={(e) => setEditCompletedForm(f => ({ ...f, tableNumber: e.target.value }))}
                    placeholder="Table number"
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                  />
                </div>

                {/* Customer Info */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Customer Name</label>
                    <input
                      type="text"
                      value={editCompletedForm.customerName}
                      onChange={(e) => setEditCompletedForm(f => ({ ...f, customerName: e.target.value }))}
                      placeholder="Customer name"
                      className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Customer Phone</label>
                    <input
                      type="text"
                      value={editCompletedForm.customerPhone}
                      onChange={(e) => setEditCompletedForm(f => ({ ...f, customerPhone: e.target.value }))}
                      placeholder="Phone number"
                      className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                    />
                  </div>
                </div>

                {/* Customer's KRA PIN (Kenya eTIMS) — add / fix it while the bill is not yet at KRA */}
                {kraEnabled && (
                  <div>
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Customer KRA PIN</label>
                    {kraPinLocked(editCompletedOrder) ? (
                      <div className="px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 text-sm text-gray-600">
                        {editCompletedOrder.customerTin || 'No PIN'}
                        <div className="text-xs text-gray-500 mt-1">{kraPinLockReason(editCompletedOrder)}</div>
                      </div>
                    ) : (
                      <>
                        <input
                          type="text"
                          value={editCompletedForm.customerTin || ''}
                          onChange={(e) => setEditCompletedForm(f => ({ ...f, customerTin: cleanKraPin(e.target.value) }))}
                          placeholder="e.g. P051813230X"
                          className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tracking-wide focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                        />
                        <div className={`text-xs mt-1 ${editCompletedForm.customerTin && !isKraPin(editCompletedForm.customerTin) ? 'text-red-600' : 'text-gray-500'}`}>
                          {editCompletedForm.customerTin && !isKraPin(editCompletedForm.customerTin)
                            ? KRA_PIN_HINT
                            : 'Not sent to KRA yet. Save, then use Send to KRA (or Print → Yes) and the PIN goes on the KRA receipt.'}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Notes */}
                <div>
                  <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1 block">Notes</label>
                  <textarea
                    value={editCompletedForm.notes}
                    onChange={(e) => setEditCompletedForm(f => ({ ...f, notes: e.target.value }))}
                    placeholder="Any additional notes..."
                    rows={2}
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none resize-none"
                  />
                </div>

                {/* Edit History */}
                {Array.isArray(editCompletedHistory) && editCompletedHistory.length > 0 && (
                  <div>
                    <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2 block">Edit History</label>
                    <div className="space-y-2">
                      {editCompletedHistory.filter(e => e && typeof e === 'object').reverse().map((entry, i) => (
                        <div key={i} className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-xs font-semibold text-amber-800">
                              {entry.editedBy?.name || 'Unknown'} ({entry.editedBy?.role})
                            </span>
                            <span className="text-xs text-amber-600">
                              {fmtDateTime(entry.editedAt, 'en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <div className="space-y-0.5">
                            {/* items-style entry = changes is an object ({itemsAdded…}): 'items' here, 'billing' when
                                items were edited on a paid bill from the POS (XPRESS 2337 crashed on .map of it) */}
                            {entry.type === 'items' || (entry.changes && typeof entry.changes === 'object' && !Array.isArray(entry.changes)) ? (
                              <>
                                {entry.editReason && <div className="text-xs text-gray-600 italic mb-1">Reason: {entry.editReason}</div>}
                                {(entry.changes?.itemsAdded || []).map((item, j) => (
                                  <div key={`a${j}`} className="text-xs text-green-700">+ Added: {item.name} x{item.quantity}</div>
                                ))}
                                {(entry.changes?.itemsRemoved || []).map((item, j) => (
                                  <div key={`r${j}`} className="text-xs text-red-600">- Removed: {item.name} x{item.quantity}</div>
                                ))}
                                {(entry.changes?.itemsModified || []).map((item, j) => (
                                  <div key={`m${j}`} className="text-xs text-blue-600">~ {item.name}: qty {item.from} → {item.to}</div>
                                ))}
                                {entry.changes?.oldTotal != null && entry.changes?.newTotal != null && (
                                  <div className="text-xs font-medium mt-1">Total: {formatCurrency(entry.changes.oldTotal)} → {formatCurrency(entry.changes.newTotal)}</div>
                                )}
                              </>
                            ) : (
                              (Array.isArray(entry.changes) ? entry.changes : []).map((c, j) => (
                                <div key={j} className="text-xs text-gray-700">
                                  <span className="font-medium">{c.field}</span>: <span className="text-red-600 line-through">{c.from || '(empty)'}</span> → <span className="text-green-700 font-medium">{c.to || '(empty)'}</span>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className={`px-5 border-t border-gray-100 flex gap-3 flex-shrink-0 ${isMobileEmbed ? 'py-3 pb-16' : 'py-4'}`}>
                <button
                  onClick={() => setEditCompletedOrder(null)}
                  disabled={editCompletedSaving}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 border border-gray-200 rounded-xl hover:bg-gray-200 transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveEditCompleted}
                  disabled={editCompletedSaving}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                >
                  {editCompletedSaving ? (
                    <><FaSpinner className="animate-spin" /> Saving...</>
                  ) : (
                    <><FaEdit /> Save Changes</>
                  )}
                </button>
              </div>
            </div>
          </div>
        </>
      , document.body)}

      {/* ========== EDIT REASON MODAL ========== */}
      {editReasonModal && typeof document !== 'undefined' && createPortal(
        <>
          <style dangerouslySetInnerHTML={{ __html: `
            @keyframes editReasonIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
          ` }} />
          <div className="fixed inset-0 z-[10500] flex items-center justify-center p-4" onClick={() => setEditReasonModal(null)}>
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <div
              className="relative w-full max-w-md rounded-2xl shadow-2xl border border-gray-200 bg-white overflow-hidden"
              style={{ animation: 'editReasonIn 0.2s ease-out' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-gray-100">
                <h3 className="text-lg font-bold text-gray-900">Edit Completed Order</h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {requirePin
                    ? (editApprovalMethod === 'otp' ? 'Add a reason and enter the manager approval code.' : 'Add a reason and enter the approval PIN.')
                    : 'Why are you editing this completed order?'}
                </p>
              </div>
              <div className="px-5 py-4 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Reason</label>
                  <textarea
                    value={editReason}
                    onChange={e => setEditReason(e.target.value)}
                    placeholder="e.g., Customer requested item change, wrong item billed..."
                    rows={2}
                    autoFocus
                    className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none resize-none"
                  />
                  {editReason.trim().length > 0 && editReason.trim().length < 3 && (
                    <p className="text-xs text-red-500 mt-1">Minimum 3 characters required</p>
                  )}
                </div>

                {/* Approval — only rendered when the setting is enabled. WhatsApp OTP or Shared PIN. */}
                {requirePin && editApprovalMethod === 'otp' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Manager approval code</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={otpCode}
                      onChange={e => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setOtpError(''); }}
                      placeholder="Enter 6-digit code"
                      maxLength={6}
                      className="w-full px-3 py-3 rounded-xl border border-gray-200 text-center text-2xl tracking-widest font-mono focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                      onKeyDown={e => e.key === 'Enter' && handleEditReasonSubmit()}
                    />
                    <div className="flex items-center justify-between mt-2">
                      <span className="text-xs text-emerald-600">{otpSentInfo}</span>
                      <button
                        type="button"
                        onClick={() => handleSendEditOtp(editReasonModal)}
                        disabled={otpSending}
                        className="text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
                      >
                        {otpSending ? 'Sending…' : 'Resend code'}
                      </button>
                    </div>
                    {otpError && <p className="text-xs text-red-500 mt-1">{otpError}</p>}
                  </div>
                )}
                {requirePin && editApprovalMethod !== 'otp' && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">Approval PIN</label>
                    <input
                      type="password"
                      value={pinCode}
                      onChange={e => { setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(''); }}
                      placeholder="Enter 4-6 digit PIN"
                      maxLength={6}
                      className="w-full px-3 py-3 rounded-xl border border-gray-200 text-center text-2xl tracking-widest font-mono focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                      onKeyDown={e => e.key === 'Enter' && handleEditReasonSubmit()}
                    />
                    {pinError && <p className="text-xs text-red-500 mt-1">{pinError}</p>}
                  </div>
                )}
              </div>
              <div className="px-5 py-4 border-t border-gray-100 flex gap-3">
                <button onClick={() => setEditReasonModal(null)} className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 border border-gray-200 rounded-xl hover:bg-gray-200">Cancel</button>
                <button
                  onClick={handleEditReasonSubmit}
                  disabled={
                    !editReason.trim() || editReason.trim().length < 3 ||
                    (requirePin && editApprovalMethod === 'otp' && (!otpCode || otpCode.length !== 6)) ||
                    (requirePin && editApprovalMethod !== 'otp' && (!pinCode || pinCode.length < 4))
                  }
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </>
      , document.body)}

      {/* ========== PIN VERIFICATION MODAL ========== */}
      {pinModal && typeof document !== 'undefined' && createPortal(
        <>
          <div className="fixed inset-0 z-[10500] flex items-center justify-center p-4" onClick={() => setPinModal(null)}>
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <div className="relative w-full max-w-sm rounded-2xl shadow-2xl border border-gray-200 bg-white overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-4 border-b border-gray-100">
                <h3 className="text-lg font-bold text-gray-900">Enter PIN</h3>
                <p className="text-xs text-gray-500 mt-0.5">PIN required to edit completed orders</p>
              </div>
              <div className="px-5 py-4">
                <input
                  type="password"
                  value={pinCode}
                  onChange={e => { setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(''); }}
                  placeholder="Enter 4-6 digit PIN"
                  maxLength={6}
                  autoFocus
                  className="w-full px-3 py-3 rounded-xl border border-gray-200 text-center text-2xl tracking-widest font-mono focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                  onKeyDown={e => e.key === 'Enter' && handlePinSubmit()}
                />
                {pinError && <p className="text-xs text-red-500 mt-2 text-center">{pinError}</p>}
              </div>
              <div className="px-5 py-4 border-t border-gray-100 flex gap-3">
                <button onClick={() => setPinModal(null)} className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 border border-gray-200 rounded-xl hover:bg-gray-200">Cancel</button>
                <button
                  onClick={handlePinSubmit}
                  disabled={!pinCode || pinCode.length < 4}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Verify
                </button>
              </div>
            </div>
          </div>
        </>
      , document.body)}

      {/* ========== OTP VERIFICATION MODAL (manager approval via WhatsApp/email) ========== */}
      {otpModal && typeof document !== 'undefined' && createPortal(
        <>
          <div className="fixed inset-0 z-[10500] flex items-center justify-center p-4" onClick={() => setOtpModal(null)}>
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
            <div className="relative w-full max-w-sm rounded-2xl shadow-2xl border border-gray-200 bg-white overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-4 border-b border-gray-100">
                <h3 className="text-lg font-bold text-gray-900">Manager Approval Code</h3>
                <p className="text-xs text-gray-500 mt-0.5">A one-time code was sent to the manager to approve this edit</p>
              </div>
              <div className="px-5 py-4">
                <input
                  type="text"
                  inputMode="numeric"
                  value={otpCode}
                  onChange={e => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setOtpError(''); }}
                  placeholder="Enter 6-digit code"
                  maxLength={6}
                  autoFocus
                  className="w-full px-3 py-3 rounded-xl border border-gray-200 text-center text-2xl tracking-widest font-mono focus:ring-2 focus:ring-red-200 focus:border-red-400 outline-none"
                  onKeyDown={e => e.key === 'Enter' && handleOtpSubmit()}
                />
                {otpSentInfo && <p className="text-xs text-emerald-600 mt-2 text-center">{otpSentInfo}</p>}
                {otpError && <p className="text-xs text-red-500 mt-2 text-center">{otpError}</p>}
                <button
                  onClick={() => handleSendEditOtp()}
                  disabled={otpSending}
                  className="mt-3 w-full text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
                >
                  {otpSending ? 'Sending…' : 'Resend code'}
                </button>
              </div>
              <div className="px-5 py-4 border-t border-gray-100 flex gap-3">
                <button onClick={() => setOtpModal(null)} className="flex-1 px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 border border-gray-200 rounded-xl hover:bg-gray-200">Cancel</button>
                <button
                  onClick={handleOtpSubmit}
                  disabled={!otpCode || otpCode.length !== 6}
                  className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Verify
                </button>
              </div>
            </div>
          </div>
        </>
      , document.body)}

      {/* ========== ORDER EDIT MODAL (COMPLETED ORDER ITEMS) ========== */}
      {editItemsOrder && (
        <OrderEditModal
          isOpen={true}
          onClose={() => { setEditItemsOrder(null); setEditReason(''); setPinCode(''); setOtpCode(''); setOtpSentInfo(''); }}
          orderId={editItemsOrder.id}
          selectedRestaurant={restaurant}
          onOrderUpdated={handleEditItemsComplete}
          mode="completed"
          editReason={editReason}
          pinCode={pinCode}
          otp={otpCode}
          menuItems={menuItems}
          taxSettings={taxSettings}
          printSettings={printSettings}
          billingSettings={restaurant?.billingSettings || {}}
          multiPricingEnabled={multiPricingEnabled}
          pricingRules={pricingRules}
          activePricingRuleId={activePricingRuleId}
          setActivePricingRuleId={setActivePricingRuleId}
          upiSettings={upiSettings}
          whatsappConnected={whatsappConnected}
          countryCode={restaurant?.countryCode || 'IN'}
          businessType={restaurant?.businessType || 'restaurant'}
          defaultTaxName={restaurant?.currencySettings?.taxLabel || 'Tax'}
        />
      )}

      {/* ========== SUMMARY VIEW CONTENT ========== */}
      {activeView === 'summary' && (
        <div className="flex-1 p-4 sm:px-6 sm:py-5 overflow-y-auto">
          {summaryLoading ? (
            <div className="flex justify-center items-center py-20">
              <FaSpinner className="animate-spin text-rose-500 text-3xl" />
            </div>
          ) : summaryData ? (
            <div className="max-w-7xl mx-auto">
              {/* Money collected on these days for older udhaar bills — not sales of these days (those stay on
                the bill's date); shown so the report matches the cash drawer. */}
            {summaryData.duesCollected && summaryData.duesCollected.total > 0 && (
              <div className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-emerald-900">Dues collected (udhaar bills of earlier days)</div>
                  <div className="text-[11.5px] text-emerald-700 leading-snug">
                    Money received on these days for udhaar bills of earlier days — their sales count on the day each bill was made.
                    {(summaryData.duesCollected.byMethod || []).length > 0 && ' ' + summaryData.duesCollected.byMethod.map(m => m.method.toUpperCase() + ' ' + formatCurrency(m.amount)).join(' · ')}
                  </div>
                </div>
                <div className="text-lg font-extrabold text-emerald-900 flex-shrink-0">{formatCurrency(summaryData.duesCollected.total)}</div>
              </div>
            )}
              {/* KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-6">
                <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center">
                      <span className="text-emerald-600 font-bold text-sm">{getCurrencySymbol()}</span>
                    </div>
                    <span className="text-xs text-gray-500 font-medium uppercase">{t('orderHistory.revenue')}</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-gray-900">{formatCurrency(summaryData.totalRevenueWithTax || summaryData.totalRevenue || 0)}</div>
                  {summaryData.totalRevenueWithTax > summaryData.totalRevenue && summaryData.totalRevenue > 0 && (
                    <div className="text-[11px] text-gray-400 mt-0.5">{t('orderHistory.exclTax')} {formatCurrency(summaryData.totalRevenue)}</div>
                  )}
                </div>
                <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center">
                      <FaShoppingBag className="text-blue-600 text-sm" />
                    </div>
                    <span className="text-xs text-gray-500 font-medium uppercase">{t('orderHistory.orders')}</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-gray-900">{summaryData.totalOrders}</div>
                  {summaryData.avgOrderValue > 0 && (
                    <div className="text-[11px] text-gray-400 mt-0.5">{t('orderHistory.avg')} {formatCurrency(summaryData.avgOrderValue)}</div>
                  )}
                </div>
                <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-purple-100 flex items-center justify-center">
                      <FaChartPie className="text-purple-600 text-sm" />
                    </div>
                    <span className="text-xs text-gray-500 font-medium uppercase">{t('orderHistory.itemsSold')}</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-gray-900">{summaryData.items?.reduce((s, i) => s + i.quantity, 0) || 0}</div>
                  <div className="text-[11px] text-gray-400 mt-0.5">{summaryData.items?.length || 0} {t('orderHistory.uniqueItems')}</div>
                </div>
                <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center">
                      <FaUsers className="text-amber-600 text-sm" />
                    </div>
                    <span className="text-xs text-gray-500 font-medium uppercase">{t('orderHistory.customers')}</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-bold text-gray-900">{summaryData.uniqueCustomers || 0}</div>
                </div>
              </div>

              {/* Daily Revenue Trend (multi-day) */}
              {summaryData.dailyRevenue && summaryData.dailyRevenue.length > 1 && (
                <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 mb-6">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">{t('orderHistory.dailyRevenueTrend')}</h3>
                  <div className="flex items-end gap-1 h-32">
                    {(() => {
                      const maxRev = Math.max(...summaryData.dailyRevenue.map(d => d.revenue), 1);
                      return summaryData.dailyRevenue.map((day, idx) => {
                        const height = Math.max((day.revenue / maxRev) * 100, 4);
                        const dateLabel = new Date(day.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
                        return (
                          <div key={idx} className="flex-1 flex flex-col items-center gap-1 group relative">
                            <div className="absolute -top-8 bg-gray-800 text-white text-[10px] px-2 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-10">
                              {formatCurrency(day.revenue)} &middot; {day.orders} {t('orderHistory.orders')}
                            </div>
                            <div className="w-full bg-gradient-to-t from-rose-500 to-rose-400 rounded-t-md hover:from-rose-600 hover:to-rose-500 transition-all cursor-pointer min-w-[8px]" style={{ height: `${height}%` }} />
                            <span className="text-[9px] text-gray-400 truncate w-full text-center">{dateLabel}</span>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}

              {/* Order Type & Busiest Hours */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                {summaryData.ordersByType && Object.keys(summaryData.ordersByType).length > 0 && (
                  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <h3 className="text-sm font-semibold text-gray-700 mb-3">{t('orderHistory.orderTypes')}</h3>
                    <div className="space-y-2">
                      {(() => {
                        const typeTotal = Object.values(summaryData.ordersByType).reduce((s, v) => s + v, 0);
                        return Object.entries(summaryData.ordersByType).sort((a, b) => b[1] - a[1]).map(([type, count]) => {
                          const pct = typeTotal > 0 ? Math.round((count / typeTotal) * 100) : 0;
                          const colors = { dine_in: 'bg-blue-500', delivery: 'bg-green-500', takeaway: 'bg-amber-500', customer_self_order: 'bg-purple-500' };
                          return (
                            <div key={type}>
                              <div className="flex items-center justify-between text-sm mb-1">
                                <span className="capitalize text-gray-700 font-medium">{type.replace(/_/g, ' ')}</span>
                                <span className="text-gray-500">{count} ({pct}%)</span>
                              </div>
                              <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                                <div className={`h-2 rounded-full ${colors[type] || 'bg-gray-400'}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
                {summaryData.hourlyBreakdown && Object.keys(summaryData.hourlyBreakdown).length > 0 && (
                  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <h3 className="text-sm font-semibold text-gray-700 mb-3">{t('orderHistory.busiestHours')}</h3>
                    <div className="space-y-1.5">
                      {Object.entries(summaryData.hourlyBreakdown).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([hour, count]) => {
                        const h = parseInt(hour);
                        const label = h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
                        const maxH = Math.max(...Object.values(summaryData.hourlyBreakdown));
                        const pct = maxH > 0 ? Math.round((count / maxH) * 100) : 0;
                        return (
                          <div key={hour} className="flex items-center gap-2">
                            <span className="text-xs text-gray-500 w-12 text-right font-mono">{label}</span>
                            <div className="flex-1 bg-gray-100 rounded-full h-3">
                              <div className="h-3 rounded-full bg-gradient-to-r from-orange-400 to-rose-500" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-xs text-gray-600 font-semibold w-8">{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Item-wise Sales Table */}
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="px-4 py-3 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <h3 className="text-base font-bold text-gray-800">
                    {t('orderHistory.itemWiseSales')}
                    <span className="text-xs text-gray-400 font-normal ml-2">({summaryData.items?.length || 0} {t('orderHistory.items')})</span>
                  </h3>
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Category filter + Items / Categories view */}
                    {summaryCategoryOptions.length > 0 && summaryGroupBy !== 'groups' && (
                      <select
                        value={summaryCategory}
                        onChange={e => setSummaryCategory(e.target.value)}
                        aria-label="Filter by category"
                        className="px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold text-gray-700 bg-white max-w-[180px] focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none"
                      >
                        <option value="">All categories</option>
                        {summaryHasGroups ? (
                          <>
                            <optgroup label="Groups">
                              {summaryGroupsInfo.groups.map(g => (
                                <option key={g.id} value={GROUP_PREFIX + g.id}>{g.name} (group)</option>
                              ))}
                            </optgroup>
                            <optgroup label="Categories">
                              {summaryCategoryOptions.map(c => (
                                <option key={c.name} value={c.name}>{c.name} ({c.items})</option>
                              ))}
                            </optgroup>
                          </>
                        ) : summaryCategoryOptions.map(c => (
                          <option key={c.name} value={c.name}>{c.name} ({c.items})</option>
                        ))}
                      </select>
                    )}
                    <div className="flex rounded-lg border border-gray-200 overflow-hidden text-xs font-semibold">
                      {[['item', 'Items'], ['category', 'Categories'], ['date', 'Date-wise'], ...(summaryHasGroups ? [['groups', 'Groups by day']] : [])].map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSummaryGroupBy(key)}
                          data-testid={`summary-view-${key}`}
                          className={`px-2.5 py-1.5 ${summaryGroupBy === key ? 'bg-rose-500 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {/* Download buttons */}
                    <button
                      onClick={() => {
                        // CSV = what is on screen: items (with Category), category totals, or day × item (Date-wise)
                        if (summaryGroupBy === 'groups') {
                          const g = groupsByDayCsv(summaryGroupsInfo.data);
                          if (!g) { alert(summaryGroupsInfo.loading ? 'Sales by group are still loading — please try again in a moment.' : (summaryGroupsInfo.error || 'No sales to download for this date range.')); return; }
                          const csvG = g.map(r => r.map(c => typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');
                          const urlG = URL.createObjectURL(new Blob([csvG], { type: 'text/csv' }));
                          const aG = document.createElement('a'); aG.href = urlG; aG.download = `sales-by-group-${summaryPeriod}.csv`;
                          document.body.appendChild(aG); aG.click(); aG.remove(); URL.revokeObjectURL(urlG);
                          return;
                        }
                        if (summaryGroupBy === 'date' && !summaryDailyRows.length) { alert(summaryDaily.loading ? 'Day-by-day sales are still loading — please try again in a moment.' : (summaryDaily.error || 'No sales to download for this date range.')); return; }
                        const { itemRows, catRows, suffix } = buildItemSalesExport();
                        const rows = summaryGroupBy === 'date' ? buildDailySalesExport().rows : summaryGroupBy === 'category' ? catRows : itemRows;
                        const csv = rows.map(r => r.map(c => typeof c === 'string' && /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(',')).join('\n');
                        const blob = new Blob([csv], { type: 'text/csv' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a'); a.href = url; a.download = `${summaryGroupBy === 'date' ? 'date-wise' : summaryGroupBy === 'category' ? 'category-wise' : 'item-wise'}-sales-${suffix}.csv`;
                        document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-lg hover:bg-green-50 hover:text-green-700 hover:border-green-300 transition-all"
                      title="Download CSV"
                    >
                      <FaFileCsv className="text-green-600" /> CSV
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          if (summaryGroupBy === 'groups') {
                            const done = await downloadGroupsByDayExcel(summaryGroupsInfo.data, summaryPeriod);
                            if (!done) alert(summaryGroupsInfo.loading ? 'Sales by group are still loading — please try again in a moment.' : (summaryGroupsInfo.error || 'No sales to download for this date range.'));
                            return;
                          }
                          const XLSX = await import('xlsx');
                          const wb = XLSX.utils.book_new();
                          if (summaryGroupBy === 'date') {
                            if (!summaryDailyRows.length) { alert(summaryDaily.loading ? 'Day-by-day sales are still loading — please try again in a moment.' : (summaryDaily.error || 'No sales to download for this date range.')); return; }
                            // Date-wise: every day × item (with filters), the day totals and the item totals
                            const { rows, dayRows, itemRows: dailyItemRows, suffix: sfx } = buildDailySalesExport();
                            const ws = XLSX.utils.aoa_to_sheet(rows);
                            ws['!cols'] = [{ wch: 12 }, { wch: 40 }, { wch: 22 }, { wch: 8 }, { wch: 14 }];
                            ws['!autofilter'] = { ref: `A1:E${rows.length - 1}` };
                            XLSX.utils.book_append_sheet(wb, ws, 'Date-wise Sales');
                            const wsDays = XLSX.utils.aoa_to_sheet(dayRows);
                            wsDays['!cols'] = [{ wch: 12 }, { wch: 8 }, { wch: 10 }, { wch: 14 }];
                            XLSX.utils.book_append_sheet(wb, wsDays, 'Day totals');
                            const wsItems = XLSX.utils.aoa_to_sheet(dailyItemRows);
                            wsItems['!cols'] = [{ wch: 40 }, { wch: 22 }, { wch: 10 }, { wch: 8 }, { wch: 14 }];
                            XLSX.utils.book_append_sheet(wb, wsItems, 'Item totals');
                            XLSX.writeFile(wb, `date-wise-sales-${sfx}.xlsx`);
                            return;
                          }
                          // Two sheets: every item with its Category, and the category totals
                          const { itemRows, catRows, suffix } = buildItemSalesExport();
                          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(itemRows), 'Item-wise Sales');
                          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(catRows), 'Category-wise Sales');
                          XLSX.writeFile(wb, `item-wise-sales-${suffix}.xlsx`);
                        } catch (err) { console.error('Excel export failed:', err); }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-lg hover:bg-green-50 hover:text-green-700 hover:border-green-300 transition-all"
                      title="Download Excel"
                    >
                      <FaFileExcel className="text-green-600" /> Excel
                    </button>
                    {/* Search */}
                    {summaryGroupBy !== 'groups' && <div className="relative">
                      <FaSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs" />
                      <input type="text" placeholder={t('orderHistory.searchItems')} value={displaySummarySearch} onChange={e => {
                        const val = e.target.value;
                        setDisplaySummarySearch(val);
                        clearTimeout(summarySearchDebounceRef.current);
                        summarySearchDebounceRef.current = setTimeout(() => setSummarySearch(val), 300);
                      }}
                        className="pl-8 pr-3 py-1.5 border border-gray-200 rounded-lg text-sm w-44 focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none" />
                    </div>}
                  </div>
                </div>
                {summaryGroupBy === 'groups' && (
                  <GroupsByDayTable data={summaryGroupsInfo.data} loading={summaryGroupsInfo.loading} error={summaryGroupsInfo.error} formatCurrency={formatCurrency} onEditGroups={() => setSummaryGroupSetupOpen(true)} />
                )}
                {summaryGroupSetupOpen && (
                  <GroupSetup
                    restaurantId={restaurantId}
                    initial={summaryGroupsInfo.groups}
                    extraCats={summaryGroupsInfo.data?.categories}
                    onClose={() => setSummaryGroupSetupOpen(false)}
                    onSaved={() => { setSummaryGroupSetupOpen(false); summaryGroupsInfo.reload(); }}
                  />
                )}
                {summaryGroupBy === 'date' && (() => {
                  if (summaryDaily.loading || (!summaryDaily.data && !summaryDaily.error)) {
                    return <div className="text-center py-12 text-gray-400 text-sm">Loading day-by-day sales…</div>;
                  }
                  if (summaryDaily.error) {
                    return <div className="text-center py-10 px-4 text-sm text-amber-700" data-testid="summary-datewise-error">{summaryDaily.error}</div>;
                  }
                  const groups = summaryDailyRows;
                  const totalQty = groups.reduce((s2, g) => s2 + g.quantity, 0);
                  const totalRev = groups.reduce((s2, g) => s2 + g.revenue, 0);
                  return groups.length > 0 ? (
                    <div className="overflow-x-auto" data-testid="summary-datewise">
                      <table className="w-full">
                        <thead>
                          <tr className="bg-gray-50 text-left text-xs text-gray-500 uppercase">
                            <th className="px-4 py-2.5 font-semibold">Item</th>
                            <th className="px-4 py-2.5 font-semibold">Category</th>
                            <th className="px-4 py-2.5 font-semibold text-center">{t('orderHistory.qty')}</th>
                            <th className="px-4 py-2.5 font-semibold text-right">{t('orderHistory.revenue')}</th>
                          </tr>
                        </thead>
                        {groups.map(g => (
                          <tbody key={g.day} className="divide-y divide-gray-50">
                            <tr className="bg-rose-50/70 border-t border-rose-100">
                              <td className="px-4 py-2 font-bold text-gray-800 text-sm" colSpan={2}>
                                {summaryDayLabel(g.day)}
                                <span className="ml-2 text-xs font-normal text-gray-500">{g.items.length} item{g.items.length === 1 ? '' : 's'}</span>
                              </td>
                              <td className="px-4 py-2 text-center text-sm font-bold text-blue-700">{g.quantity}</td>
                              <td className="px-4 py-2 text-right text-sm font-bold text-gray-800">{formatCurrency(g.revenue)}</td>
                            </tr>
                            {g.items.map(i => (
                              <tr key={`${g.day}|${i.name}|${i.category}`} className="hover:bg-gray-50/60">
                                <td className="px-4 py-2 pl-8 text-sm text-gray-800">{i.name}</td>
                                <td className="px-4 py-2"><span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{i.category}</span></td>
                                <td className="px-4 py-2 text-center text-sm text-gray-700">{i.quantity}</td>
                                <td className="px-4 py-2 text-right text-sm text-gray-700">{formatCurrency(i.revenue)}</td>
                              </tr>
                            ))}
                          </tbody>
                        ))}
                        <tfoot>
                          <tr className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                            <td className="px-4 py-3 text-gray-800" colSpan={2}>{t('orderHistory.total')} · {groups.length} day{groups.length === 1 ? '' : 's'}</td>
                            <td className="px-4 py-3 text-center text-sm text-blue-800">{totalQty}</td>
                            <td className="px-4 py-3 text-right text-emerald-700 text-sm">{formatCurrency(totalRev)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-400">{summarySearch ? t('orderHistory.noItemsMatchSearch') : t('orderHistory.noSalesDataPeriod')}</div>
                  );
                })()}
                {summaryGroupBy === 'category' && (() => {
                  const rows = summaryCategoryRows;
                  const totalQty = rows.reduce((s, c) => s + c.quantity, 0);
                  const totalRev = rows.reduce((s, c) => s + c.revenue, 0);
                  const totalItems = rows.reduce((s, c) => s + c.items, 0);
                  return rows.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="bg-gray-50 text-left text-xs text-gray-500 uppercase">
                            <th className="px-4 py-2.5 font-semibold w-10">#</th>
                            <th className="px-4 py-2.5 font-semibold cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('name')}>Category</th>
                            <th className="px-4 py-2.5 font-semibold text-center">Items</th>
                            <th className="px-4 py-2.5 font-semibold text-center cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('quantity')}>{t('orderHistory.qty')}</th>
                            <th className="px-4 py-2.5 font-semibold text-right cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('revenue')}>{t('orderHistory.revenue')}</th>
                            <th className="px-4 py-2.5 font-semibold text-right">{t('orderHistory.percentOfTotal')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {rows.map((c, idx) => {
                            const revPct = totalRev > 0 ? ((c.revenue / totalRev) * 100) : 0;
                            return (
                              <tr
                                key={c.name}
                                onClick={() => { setSummaryCategory(c.name); setSummaryGroupBy('item'); }}
                                title="Show this category's items"
                                className="hover:bg-rose-50/60 transition-colors cursor-pointer"
                              >
                                <td className="px-4 py-3 text-xs text-gray-400">{idx + 1}</td>
                                <td className="px-4 py-3 font-medium text-gray-800 text-sm">{c.name}</td>
                                <td className="px-4 py-3 text-center text-sm text-gray-600">{c.items}</td>
                                <td className="px-4 py-3 text-center">
                                  <span className="inline-flex items-center justify-center bg-blue-50 text-blue-700 font-bold text-sm px-3 py-0.5 rounded-full min-w-[40px]">{c.quantity}</span>
                                </td>
                                <td className="px-4 py-3 text-right font-semibold text-gray-800 text-sm">{formatCurrency(c.revenue)}</td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    <div className="w-16 bg-gray-100 rounded-full h-1.5">
                                      <div className="h-1.5 rounded-full bg-rose-400" style={{ width: `${Math.min(revPct, 100)}%` }} />
                                    </div>
                                    <span className="text-xs text-gray-500 w-10 text-right">{revPct.toFixed(1)}%</span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                            <td className="px-4 py-3"></td>
                            <td className="px-4 py-3 text-gray-800">{t('orderHistory.total')}</td>
                            <td className="px-4 py-3 text-center text-sm text-gray-700">{totalItems}</td>
                            <td className="px-4 py-3 text-center">
                              <span className="inline-flex items-center justify-center bg-blue-100 text-blue-800 font-bold text-sm px-3 py-0.5 rounded-full">{totalQty}</span>
                            </td>
                            <td className="px-4 py-3 text-right text-emerald-700 text-sm">{formatCurrency(totalRev)}</td>
                            <td className="px-4 py-3 text-right text-xs text-gray-500">100%</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-400">{summarySearch ? t('orderHistory.noItemsMatchSearch') : t('orderHistory.noSalesDataPeriod')}</div>
                  );
                })()}
                {summaryGroupBy === 'item' && (() => {
                  const items = filteredSummaryItems;
                  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
                  const totalRev = items.reduce((s, i) => s + i.revenue, 0);
                  return items.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="bg-gray-50 text-left text-xs text-gray-500 uppercase">
                            <th className="px-4 py-2.5 font-semibold w-10">#</th>
                            <th className="px-4 py-2.5 font-semibold cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('name')}>
                              <span className="flex items-center gap-1">{t('orderHistory.item')} {summarySortBy === 'name' && (summarySortDir === 'desc' ? <FaSortAmountDown className="text-[10px]" /> : <FaSortAmountUp className="text-[10px]" />)}</span>
                            </th>
                            <th className="px-4 py-2.5 font-semibold">Category</th>
                            <th className="px-4 py-2.5 font-semibold text-center cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('quantity')}>
                              <span className="flex items-center justify-center gap-1">{t('orderHistory.qty')} {summarySortBy === 'quantity' && (summarySortDir === 'desc' ? <FaSortAmountDown className="text-[10px]" /> : <FaSortAmountUp className="text-[10px]" />)}</span>
                            </th>
                            <th className="px-4 py-2.5 font-semibold text-right cursor-pointer hover:text-gray-700" onClick={() => toggleSummarySort('revenue')}>
                              <span className="flex items-center justify-end gap-1">{t('orderHistory.revenue')} {summarySortBy === 'revenue' && (summarySortDir === 'desc' ? <FaSortAmountDown className="text-[10px]" /> : <FaSortAmountUp className="text-[10px]" />)}</span>
                            </th>
                            <th className="px-4 py-2.5 font-semibold text-right">{t('orderHistory.percentOfTotal')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {items.map((item, idx) => {
                            const revPct = totalRev > 0 ? ((item.revenue / totalRev) * 100) : 0;
                            const isTop3 = idx < 3 && summarySortBy === 'quantity' && summarySortDir === 'desc';
                            return (
                              <tr key={item.originalKey || item.name} className="hover:bg-gray-50/80 transition-colors">
                                <td className="px-4 py-3 text-xs text-gray-400">{idx + 1}</td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-2">
                                    {isTop3 && (
                                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${idx === 0 ? 'bg-yellow-100 text-yellow-700' : idx === 1 ? 'bg-gray-100 text-gray-600' : 'bg-orange-50 text-orange-600'}`}>
                                        {idx === 0 ? t('orderHistory.first') : idx === 1 ? t('orderHistory.second') : t('orderHistory.third')}
                                      </span>
                                    )}
                                    <span className="font-medium text-gray-800 text-sm">{item.name}</span>
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <button
                                    type="button"
                                    onClick={() => setSummaryCategory(summaryCatOf(item))}
                                    title="Show only this category"
                                    className="text-xs text-gray-600 bg-gray-100 hover:bg-rose-50 hover:text-rose-700 px-2 py-0.5 rounded-full whitespace-nowrap"
                                  >
                                    {summaryCatOf(item)}
                                  </button>
                                </td>
                                <td className="px-4 py-3 text-center">
                                  <span className="inline-flex items-center justify-center bg-blue-50 text-blue-700 font-bold text-sm px-3 py-0.5 rounded-full min-w-[40px]">{item.quantity}</span>
                                </td>
                                <td className="px-4 py-3 text-right font-semibold text-gray-800 text-sm">{formatCurrency(item.revenue)}</td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    <div className="w-16 bg-gray-100 rounded-full h-1.5">
                                      <div className="h-1.5 rounded-full bg-rose-400" style={{ width: `${Math.min(revPct, 100)}%` }} />
                                    </div>
                                    <span className="text-xs text-gray-500 w-10 text-right">{revPct.toFixed(1)}%</span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                            <td className="px-4 py-3"></td>
                            <td className="px-4 py-3 text-gray-800">{t('orderHistory.total')}</td>
                            <td className="px-4 py-3 text-xs text-gray-500 font-semibold">{summaryCategoryLabel || ''}</td>
                            <td className="px-4 py-3 text-center">
                              <span className="inline-flex items-center justify-center bg-blue-100 text-blue-800 font-bold text-sm px-3 py-0.5 rounded-full">{totalQty}</span>
                            </td>
                            <td className="px-4 py-3 text-right text-emerald-700 text-sm">{formatCurrency(totalRev)}</td>
                            <td className="px-4 py-3 text-right text-xs text-gray-500">100%</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="text-center py-12 text-gray-400">{summarySearch ? t('orderHistory.noItemsMatchSearch') : t('orderHistory.noSalesDataPeriod')}</div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="text-center py-20 text-gray-400">
              <FaChartPie className="text-5xl mx-auto mb-4 text-gray-300" />
              <p className="text-lg font-medium">{t('orderHistory.noSalesDataAvailable')}</p>
              <p className="text-sm mt-1">{t('orderHistory.startTakingOrdersSummary')}</p>
            </div>
          )}
        </div>
      )}

      {/* ========== SCHEDULED VIEW CONTENT ========== */}
      {activeView === 'scheduled' && (
        <div className="flex-1 p-3 sm:px-6 sm:py-4 overflow-y-auto">
          {scheduledLoading ? (
            <div className="flex justify-center items-center py-20">
              <FaSpinner className="animate-spin text-blue-500 text-3xl" />
            </div>
          ) : (() => {
            // Filter scheduled orders based on scheduledDateFilter
            const now = new Date();
            const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
            const todayEnd = new Date(now); todayEnd.setHours(23, 59, 59, 999);
            const weekEnd = new Date(todayStart); weekEnd.setDate(weekEnd.getDate() + 7);
            const monthEnd = new Date(todayStart); monthEnd.setMonth(monthEnd.getMonth() + 1);

            const filtered = scheduledOrders.filter(order => {
              const schDate = parseTs(order.scheduledFor) || parseTs(order.createdAt) || new Date(0);
              switch (scheduledDateFilter) {
                case 'upcoming': return schDate >= now;
                case 'today': return schDate >= todayStart && schDate <= todayEnd;
                case 'thisWeek': return schDate >= todayStart && schDate <= weekEnd;
                case 'thisMonth': return schDate >= todayStart && schDate <= monthEnd;
                case 'past': return schDate < now;
                case 'all': default: return true;
              }
            });

            // Stats for scheduled orders
            const totalScheduled = filtered.length;
            const totalValue = filtered.reduce((sum, o) => sum + (o.finalAmount || o.totalAmount || 0), 0);
            const todayCount = filtered.filter(o => {
              const d = parseTs(o.scheduledFor) || new Date(0);
              return d >= todayStart && d <= todayEnd;
            }).length;

            // Group by date for calendar view
            const groupedByDate = {};
            filtered.forEach(order => {
              const dateKey = restaurantDateKey(parseTs(order.scheduledFor) || parseTs(order.createdAt) || new Date(0)); // YYYY-MM-DD, restaurant's calendar
              if (!groupedByDate[dateKey]) groupedByDate[dateKey] = [];
              groupedByDate[dateKey].push(order);
            });
            const sortedDates = Object.keys(groupedByDate).sort();

            if (totalScheduled === 0) {
              return (
                <div className="flex flex-col items-center justify-center py-20 text-gray-400">
                  <FaCalendarAlt className="text-5xl mb-4 text-gray-300" />
                  <p className="text-lg font-medium text-gray-500">No scheduled orders</p>
                  <p className="text-sm mt-1">Scheduled orders will appear here when created from the billing page</p>
                </div>
              );
            }

            return (
              <div className="max-w-7xl mx-auto">
                {/* Summary cards */}
                <div className="grid grid-cols-3 gap-3 mb-5">
                  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-1">
                      <div className="w-7 h-7 rounded-lg bg-blue-100 flex items-center justify-center">
                        <FaCalendarAlt className="text-blue-600 text-xs" />
                      </div>
                      <span className="text-[10px] text-gray-500 font-medium uppercase">Scheduled</span>
                    </div>
                    <div className="text-xl font-bold text-gray-900">{totalScheduled}</div>
                  </div>
                  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-1">
                      <div className="w-7 h-7 rounded-lg bg-emerald-100 flex items-center justify-center">
                        <span className="text-emerald-600 font-bold text-xs">{getCurrencySymbol()}</span>
                      </div>
                      <span className="text-[10px] text-gray-500 font-medium uppercase">Value</span>
                    </div>
                    <div className="text-xl font-bold text-gray-900">{formatCurrency(totalValue)}</div>
                  </div>
                  <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
                    <div className="flex items-center gap-2 mb-1">
                      <div className="w-7 h-7 rounded-lg bg-amber-100 flex items-center justify-center">
                        <FaClock className="text-amber-600 text-xs" />
                      </div>
                      <span className="text-[10px] text-gray-500 font-medium uppercase">Today</span>
                    </div>
                    <div className="text-xl font-bold text-gray-900">{todayCount}</div>
                  </div>
                </div>

                {/* List view */}
                {scheduledViewMode === 'list' && (
                  <div className="space-y-2">
                    {filtered.map((order) => {
                      const schDate = parseTs(order.scheduledFor) || new Date(0);
                      const isPast = schDate < now;
                      const isToday = schDate >= todayStart && schDate <= todayEnd;
                      const orderNum = order.orderNumber || order.id?.slice(-6);
                      const items = order.items || order.orderItems || [];
                      const itemCount = items.reduce((s, i) => s + (i.quantity || 1), 0);

                      return (
                        <div
                          key={order.id}
                          className={`bg-white rounded-xl border shadow-sm hover:shadow-md transition-all p-4 ${
                            isPast ? 'border-gray-200 opacity-70' : isToday ? 'border-blue-300 ring-1 ring-blue-100' : 'border-gray-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${
                                isPast ? 'bg-gray-100' : isToday ? 'bg-blue-100' : 'bg-indigo-50'
                              }`}>
                                <FaCalendarAlt className={`text-sm ${isPast ? 'text-gray-400' : isToday ? 'text-blue-600' : 'text-indigo-500'}`} />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-gray-900">#{orderNum}</span>
                                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    isPast ? 'bg-gray-100 text-gray-500' : isToday ? 'bg-blue-100 text-blue-700' : 'bg-indigo-50 text-indigo-600'
                                  }`}>
                                    {isPast ? 'Past' : isToday ? 'Today' : fmtDate(schDate, 'en-IN', { month: 'short', day: 'numeric' })}
                                  </span>
                                  <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                    order.status === 'completed' ? 'bg-green-100 text-green-700' :
                                    order.status === 'cancelled' ? 'bg-red-100 text-red-600' :
                                    order.status === 'confirmed' ? 'bg-blue-100 text-blue-700' :
                                    'bg-yellow-100 text-yellow-700'
                                  }`}>
                                    {order.status || 'pending'}
                                  </span>
                                </div>
                                <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-2">
                                  <span><FaClock className="inline mr-1 text-[10px]" />{fmtTime(schDate, 'en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
                                  <span>{fmtDate(schDate, 'en-IN', { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                                  {order.customerInfo?.name && <span><FaUser className="inline mr-1 text-[10px]" />{order.customerInfo.name}</span>}
                                </div>
                              </div>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <div className="text-base font-bold text-gray-900">{formatCurrency(order.finalAmount || order.totalAmount || 0)}</div>
                              <div className="text-[10px] text-gray-400">{itemCount} item{itemCount !== 1 ? 's' : ''} · {paymentDisplayLabel(order, 'cash')}</div>
                            </div>
                          </div>
                          {/* WhatsApp bulk order: confirm / decline; any scheduled order: send to kitchen now */}
                          <ScheduledOrderActions order={order} onChanged={() => fetchScheduledOrders({ silent: true })} />
                          {/* Items preview + actions */}
                          <div className="mt-2 pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
                            <div className="text-xs text-gray-500 min-w-0 truncate">
                              {items.slice(0, 4).map((item, i) => (
                                <span key={i}>{i > 0 ? ', ' : ''}{item.quantity || 1}x {item.name}</span>
                              ))}
                              {items.length > 4 && <span className="text-gray-400"> +{items.length - 4} more</span>}
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                                <button
                                  onClick={() => handleMarkCompleted(order.id)}
                                  className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-green-700 bg-green-50 border border-green-200 rounded-lg hover:bg-green-100 transition-all"
                                >
                                  <FaCheckCircle className="text-[10px]" /> Complete
                                </button>
                              )}
                              <button
                                onClick={() => setSelectedOrderForModal(order)}
                                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-all"
                              >
                                <FaEye className="text-[10px]" /> View
                              </button>
                              {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                                <button
                                  onClick={() => setCancelModalOrderId(order.id)}
                                  className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-all"
                                >
                                  <FaTimesCircle className="text-[10px]" /> Cancel
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Calendar/Date-grouped view */}
                {scheduledViewMode === 'calendar' && (
                  <div className="space-y-4">
                    {sortedDates.map(dateKey => {
                      const dayOrders = groupedByDate[dateKey];
                      const dateObj = new Date(dateKey + 'T00:00:00');
                      const isToday = dateKey === restaurantDateKey(new Date());
                      const isPast = dateObj < todayStart;
                      const dayTotal = dayOrders.reduce((s, o) => s + (o.finalAmount || o.totalAmount || 0), 0);

                      return (
                        <div key={dateKey}>
                          {/* Date header */}
                          <div className={`flex items-center justify-between px-4 py-2.5 rounded-xl mb-2 ${
                            isToday ? 'bg-blue-600 text-white' : isPast ? 'bg-gray-200 text-gray-600' : 'bg-gradient-to-r from-indigo-50 to-blue-50 text-indigo-900 border border-indigo-100'
                          }`}>
                            <div className="flex items-center gap-2">
                              <FaCalendarAlt className="text-sm" />
                              <span className="font-bold text-sm">
                                {isToday ? 'Today' : dateObj.toLocaleDateString('en-IN', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-sm">
                              <span className="font-medium">{dayOrders.length} order{dayOrders.length !== 1 ? 's' : ''}</span>
                              <span className="font-bold">{formatCurrency(dayTotal)}</span>
                            </div>
                          </div>
                          {/* Orders for this date in a table-like layout */}
                          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden divide-y divide-gray-100">
                            {dayOrders
                              .sort((a, b) => (parseTs(a.scheduledFor)?.getTime() || 0) - (parseTs(b.scheduledFor)?.getTime() || 0))
                              .map(order => {
                                const schTime = parseTs(order.scheduledFor) || new Date(0);
                                const items = order.items || order.orderItems || [];
                                const itemCount = items.reduce((s, i) => s + (i.quantity || 1), 0);
                                return (
                                  <div key={order.id} className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className="text-sm font-mono font-bold text-gray-700 w-16 flex-shrink-0">
                                        {fmtTime(schTime, 'en-IN', { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-semibold text-sm text-gray-900">#{order.orderNumber || order.id?.slice(-6)}</span>
                                          <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${
                                            order.status === 'completed' ? 'bg-green-100 text-green-700' :
                                            order.status === 'cancelled' ? 'bg-red-100 text-red-600' :
                                            'bg-yellow-100 text-yellow-700'
                                          }`}>{order.status || 'pending'}</span>
                                        </div>
                                        <div className="text-[11px] text-gray-400 truncate">
                                          {items.slice(0, 3).map((item, i) => `${i > 0 ? ', ' : ''}${item.quantity || 1}x ${item.name}`).join('')}
                                          {items.length > 3 ? ` +${items.length - 3}` : ''}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                      {order.customerInfo?.name && (
                                        <span className="text-xs text-gray-500 hidden sm:block"><FaUser className="inline mr-1 text-[10px]" />{order.customerInfo.name}</span>
                                      )}
                                      <span className="text-xs text-gray-400 hidden sm:inline">{itemCount} items</span>
                                      <span className="font-bold text-sm text-gray-900 w-20 text-right">{formatCurrency(order.finalAmount || order.totalAmount || 0)}</span>
                                      {order.status !== 'completed' && order.status !== 'cancelled' && order.status !== 'deleted' && order.status !== 'refunded' && !isHeldStatus(order.status) && (
                                        <button
                                          onClick={() => handleMarkCompleted(order.id)}
                                          className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-green-700 bg-green-50 border border-green-200 rounded-md hover:bg-green-100 transition-all"
                                        >
                                          <FaCheckCircle className="text-[9px]" /> Complete
                                        </button>
                                      )}
                                      <button
                                        onClick={() => setSelectedOrderForModal(order)}
                                        className="p-1.5 text-blue-600 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 transition-all"
                                        title="View"
                                      >
                                        <FaEye className="text-[10px]" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Bookings Tab Content */}
      {activeView === 'bookings' && (
        <div className="flex-1 p-3 sm:px-6 sm:py-4 overflow-y-auto">
          {/* New Booking button */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '12px' }}>
            <button
              onClick={function() { setBookingsEditingBooking(null); setBookingsFormOpen(true); }}
              style={{
                padding: '9px 18px', borderRadius: '10px', border: 'none',
                background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#fff',
                fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: '6px',
                boxShadow: '0 2px 8px rgba(245,158,11,0.25)'
              }}
            >
              <FaCalendarCheck size={12} /> New Booking
            </button>
          </div>
          <BookingList
            bookings={bookingsData.map(b => ({
              ...b,
              booking_number: b.bookingNumber,
              customer_name: b.customer?.name || '',
              customer_phone: b.customer?.phone || '',
              event_name: b.eventName,
              event_date: b.eventDate,
              guests: b.guestCount,
              total_amount: b.totalAmount,
              paid_amount: b.paidAmount,
              balance_amount: b.balanceAmount,
            }))}
            loading={bookingsLoading}
            onView={function(booking) { setBookingsSelectedBooking(booking); setBookingsDetailOpen(true); }}
            onEdit={function(booking) { setBookingsEditingBooking(booking); setBookingsFormOpen(true); }}
            onAddPayment={async function(booking) {
              var amountStr = prompt('Payment amount:');
              if (!amountStr) return;
              var amount = parseFloat(amountStr);
              if (isNaN(amount) || amount <= 0) { alert('Invalid amount'); return; }
              var method = prompt('Payment method (cash/card/upi):', 'cash') || 'cash';
              try {
                await apiClient.addBookingPayment(restaurantId, booking.id, { amount: amount, method: method });
                fetchBookingsData();
              } catch (err) { alert('Failed: ' + (err.message || '')); }
            }}
            onComplete={async function(booking) {
              if (!confirm('Mark this booking as completed?')) return;
              try {
                await apiClient.completeBooking(restaurantId, booking.id);
                fetchBookingsData();
              } catch (err) { alert('Failed: ' + (err.message || '')); }
            }}
            onCancel={async function(booking, reason) {
              try {
                await apiClient.deleteBooking(restaurantId, booking.id, reason || '');
                fetchBookingsData();
              } catch (err) { alert('Failed: ' + (err.message || '')); }
            }}
            onDelete={async function(booking, reason) {
              try {
                await apiClient.deleteBooking(restaurantId, booking.id, reason || '', { permanent: true });
                fetchBookingsData();
              } catch (err) { alert('Failed: ' + (err.message || '')); }
            }}
            onShareInvoice={async function(booking) {
              try {
                var resp = await apiClient.getBookingInvoice(restaurantId, booking.id);
                if (resp.invoice) { setBookingsSelectedBooking(resp.invoice); setBookingsDetailOpen(true); }
              } catch (err) { alert('Failed: ' + (err.message || '')); }
            }}
            isMobile={isMobile}
            formatCurrency={formatCurrency}
            filters={bookingsFilters}
            onFiltersChange={setBookingsFilters}
          />
          {bookingsDetailOpen && bookingsSelectedBooking && (
            <BookingDetail
              booking={bookingsSelectedBooking}
              isOpen={bookingsDetailOpen}
              onClose={function() { setBookingsDetailOpen(false); setBookingsSelectedBooking(null); }}
              onAddPayment={async function(booking) {
                var amountStr = prompt('Payment amount:');
                if (!amountStr) return;
                var amount = parseFloat(amountStr);
                if (isNaN(amount) || amount <= 0) { alert('Invalid amount'); return; }
                var method = prompt('Payment method (cash/card/upi):', 'cash') || 'cash';
                try {
                  await apiClient.addBookingPayment(restaurantId, booking.id, { amount: amount, method: method });
                  fetchBookingsData();
                  // Refresh the detail view
                  var resp = await apiClient.getBooking(restaurantId, booking.id);
                  if (resp.booking) setBookingsSelectedBooking(resp.booking);
                } catch (err) { alert('Failed: ' + (err.message || '')); }
              }}
              onComplete={async function(booking) {
                if (!confirm('Mark this booking as completed?')) return;
                try {
                  await apiClient.completeBooking(restaurantId, booking.id);
                  fetchBookingsData();
                  setBookingsDetailOpen(false);
                } catch (err) { alert('Failed: ' + (err.message || '')); }
              }}
              onShareInvoice={async function(booking) {
                try {
                  var resp = await apiClient.getBookingInvoice(restaurantId, booking.id);
                  if (resp.invoice) { setBookingsSelectedBooking(resp.invoice); }
                } catch (err) { alert('Failed: ' + (err.message || '')); }
              }}
              formatCurrency={formatCurrency}
              isMobile={isMobile}
            />
          )}
          <BookingForm
            isOpen={bookingsFormOpen}
            onClose={function() { setBookingsFormOpen(false); setBookingsEditingBooking(null); }}
            onSave={handleBookingSave}
            editingBooking={bookingsEditingBooking}
            venues={bookingVenues}
            restaurantId={restaurantId}
            isMobile={isMobile}
            bookingSettings={bookingSettings}
            onVenuesChange={setBookingVenues}
          />
        </div>
      )}

      {/* KOT Printer Setup Note */}
      {restaurantId && <KOTPrinterNote restaurantId={restaurantId} />}

      {/* Date Filter Modal — rendered via portal to appear above sidebar */}
      {filterModalOpen && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[10002] flex items-center justify-center">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setFilterModalOpen(false)} />
          {/* Modal */}
          <div className="relative bg-white w-full max-w-sm rounded-2xl shadow-2xl border border-gray-100 overflow-hidden mx-4" style={{ animation: 'modalSlideIn 0.2s ease-out' }}>
            {/* Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-red-500 to-red-600 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FaCalendarAlt className="text-white/90 text-sm" />
                <h3 className="text-base font-bold text-white">{t('orderHistory.selectDateRange')}</h3>
              </div>
              <button onClick={() => setFilterModalOpen(false)} className="p-1 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors"><FaTimes className="text-sm" /></button>
            </div>
            {/* Body */}
            <div className="p-5">
              {/* Quick Presets */}
              <div className="grid grid-cols-2 gap-2 mb-4">
                {[
                  { value: 'today', label: t('orderHistory.summaryToday'), icon: '📅' },
                  { value: 'yesterday', label: t('orderHistory.summaryYesterday'), icon: '⏪' },
                  { value: 'last7days', label: t('orderHistory.last7Days'), icon: '📆' },
                  { value: 'last30days', label: t('orderHistory.last30Days'), icon: '🗓' },
                ].map(option => (
                  <button
                    key={option.value}
                    onClick={() => { setDateFilterMode(option.value); setFilterModalOpen(false); }}
                    className={`flex items-center gap-2.5 px-4 py-3 rounded-xl text-sm font-semibold border-2 transition-all ${
                      dateFilterMode === option.value
                        ? 'bg-red-50 text-red-700 border-red-300 shadow-sm'
                        : 'bg-gray-50 text-gray-700 border-transparent hover:border-gray-200 hover:bg-gray-100'
                    }`}
                  >
                    <span className="text-base">{option.icon}</span>
                    {option.label}
                  </button>
                ))}
              </div>

              {/* Custom Date Range */}
              <div className={`rounded-xl border-2 p-4 transition-all ${dateFilterMode === 'custom' ? 'border-red-200 bg-red-50/30' : 'border-gray-100 bg-gray-50'}`}>
                <button
                  onClick={() => setDateFilterMode('custom')}
                  className={`flex items-center gap-2 text-sm font-semibold mb-3 ${dateFilterMode === 'custom' ? 'text-red-700' : 'text-gray-600'}`}
                >
                  <FaCalendarAlt className="text-xs" />
                  {t('orderHistory.customRange')}
                </button>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <label className="text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1 block">{t('orderHistory.from')}</label>
                    <input
                      type="date"
                      value={customStartDate}
                      onChange={(e) => { setCustomStartDate(e.target.value); setDateFilterMode('custom'); }}
                      className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-transparent bg-white"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="text-[10px] font-medium text-gray-400 uppercase tracking-wider mb-1 block">{t('orderHistory.toLabel')}</label>
                    <input
                      type="date"
                      value={customEndDate}
                      onChange={(e) => { setCustomEndDate(e.target.value); setDateFilterMode('custom'); }}
                      className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-transparent bg-white"
                    />
                  </div>
                </div>
              </div>
            </div>
            {/* Footer */}
            <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-between bg-gray-50/50">
              <button
                onClick={() => { setDateFilterMode('today'); setCustomStartDate(''); setCustomEndDate(''); setFilterModalOpen(false); }}
                className="text-sm font-medium text-gray-500 hover:text-red-600 transition-colors"
              >
                {t('orderHistory.resetToToday')}
              </button>
              <button
                onClick={() => setFilterModalOpen(false)}
                className="px-5 py-2 bg-red-500 text-white text-sm font-bold rounded-xl hover:bg-red-600 transition-colors shadow-sm"
              >
                {t('orderHistory.apply')}
              </button>
            </div>
          </div>
          <style>{`@keyframes modalSlideIn { from { opacity: 0; transform: scale(0.95) translateY(10px); } to { opacity: 1; transform: scale(1) translateY(0); } }`}</style>
        </div>,
        document.body
      )}
      {/* KRA "Send to KRA?" prompt (portaled) — shown by the shared bill-print hook when needed */}
      {KraPrompt}
    </div>
  );
};

// KOT Printer Setup Note Component
const KOTPrinterNote = ({ restaurantId }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const printKotUrl = `https://dineopen.com/print-kot?restaurant=${restaurantId}`;

  const copyToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(printKotUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  return (
    <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border-t border-blue-200 px-4 sm:px-6 lg:px-8 py-4">
      <div className="max-w-4xl mx-auto">
        {/* Collapsed View - Always Visible */}
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 mt-0.5">
            <FaPrint className="text-blue-600 text-sm" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-gray-700">
              <span className="font-semibold text-blue-800">KOT Auto-Print Setup:</span> Open the URL below in Chrome kiosk mode on your kitchen PC to auto-print orders to thermal printer.
            </p>

            {/* URL Copy Section */}
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <code className="text-xs bg-white px-2 py-1 rounded border border-blue-200 text-blue-900 font-mono break-all">
                {printKotUrl}
              </code>
              <button
                onClick={copyToClipboard}
                className="flex-shrink-0 px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors flex items-center gap-1"
              >
                <FaCopy className="text-xs" />
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>

            {/* Expand/Collapse Toggle */}
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="mt-2 text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1"
            >
              {isExpanded ? (
                <>
                  <FaChevronUp className="text-xs" /> Hide setup instructions
                </>
              ) : (
                <>
                  <FaChevronDown className="text-xs" /> Show detailed setup instructions (Windows & Mac)
                </>
              )}
            </button>

            {/* Expanded Content */}
            {isExpanded && (
              <div className="mt-4 space-y-4 text-xs text-gray-700 bg-white rounded-lg border border-blue-200 p-4">
                {/* Windows Instructions */}
                <div>
                  <h4 className="font-bold text-gray-900 flex items-center gap-2 mb-2">
                    <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded">Windows</span>
                    Chrome Kiosk Setup
                  </h4>
                  <ol className="list-decimal list-inside space-y-1.5 text-gray-600 ml-2">
                    <li><strong>Set thermal printer as default:</strong> Settings → Printers & Scanners → Select your printer → Set as default</li>
                    <li><strong>Create Chrome shortcut:</strong> Right-click Desktop → New → Shortcut</li>
                    <li><strong>Enter this target:</strong>
                      <code className="block mt-1 bg-gray-100 p-2 rounded text-xs font-mono break-all">
                        &quot;C:\Program Files\Google\Chrome\Application\chrome.exe&quot; --kiosk --kiosk-printing &quot;{printKotUrl}&quot;
                      </code>
                    </li>
                    <li><strong>Name it:</strong> &quot;KOT Printer&quot; and click Finish</li>
                    <li><strong>Auto-start (optional):</strong> Press <kbd className="bg-gray-200 px-1 rounded">Win+R</kbd> → type <code className="bg-gray-100 px-1 rounded">shell:startup</code> → copy shortcut there</li>
                    <li><strong>To exit kiosk:</strong> Press <kbd className="bg-gray-200 px-1 rounded">Alt+F4</kbd> or <kbd className="bg-gray-200 px-1 rounded">Ctrl+W</kbd></li>
                  </ol>
                </div>

                {/* Mac Instructions */}
                <div className="pt-3 border-t border-gray-200">
                  <h4 className="font-bold text-gray-900 flex items-center gap-2 mb-2">
                    <span className="bg-gray-100 text-gray-800 px-2 py-0.5 rounded">macOS</span>
                    Chrome Kiosk Setup
                  </h4>
                  <ol className="list-decimal list-inside space-y-1.5 text-gray-600 ml-2">
                    <li><strong>Set thermal printer as default:</strong> System Settings → Printers & Scanners → Right-click printer → Set as default</li>
                    <li><strong>Open Terminal</strong> (Applications → Utilities → Terminal)</li>
                    <li><strong>Run this command:</strong>
                      <code className="block mt-1 bg-gray-100 p-2 rounded text-xs font-mono break-all">
                        /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --kiosk --kiosk-printing &quot;{printKotUrl}&quot;
                      </code>
                    </li>
                    <li><strong>Create Automator app (optional):</strong> Open Automator → New Application → Add &quot;Run Shell Script&quot; → Paste command above → Save as &quot;KOT Printer.app&quot;</li>
                    <li><strong>Auto-start (optional):</strong> System Settings → General → Login Items → Add &quot;KOT Printer.app&quot;</li>
                    <li><strong>To exit kiosk:</strong> Press <kbd className="bg-gray-200 px-1 rounded">Cmd+Q</kbd> or <kbd className="bg-gray-200 px-1 rounded">Cmd+W</kbd></li>
                  </ol>
                </div>

                {/* Important Notes */}
                <div className="pt-3 border-t border-gray-200 bg-amber-50 -mx-4 -mb-4 p-4 rounded-b-lg">
                  <h4 className="font-bold text-amber-800 mb-2">Important Notes:</h4>
                  <ul className="list-disc list-inside space-y-1 text-amber-700 ml-2">
                    <li>The <code className="bg-amber-100 px-1 rounded">--kiosk-printing</code> flag enables <strong>silent printing</strong> (no print dialog)</li>
                    <li>Thermal printer must be set as the <strong>default system printer</strong></li>
                    <li>Page polls for new orders every <strong>5 seconds</strong> and auto-prints</li>
                    <li>Each order prints <strong>only once</strong> (tracked via database)</li>
                    <li>Use the <strong>Reprint</strong> button on the page if you need to print again</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// Invoice Modal Component
const InvoiceModal = ({ order, restaurant, onClose, onDownloadPDF, calculateOrderTotal, formatDate }) => {
  const { formatCurrency } = useCurrency();
  // Fetch unified bill render payload so on-screen invoice matches exactly
  // what android/electron thermal printers show — same endpoint, same fields,
  // same labels, same totals. Falls back to local computation on failure.
  const [billRender, setBillRender] = useState(null);
  useEffect(() => {
    if (!order?.id || !order?.restaurantId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.getBillRender(order.restaurantId, order.id);
        if (!cancelled && res?.success && res.bill) setBillRender(res);
      } catch (err) {
        console.warn('Bill render fetch (falling back to local compute):', err);
      }
    })();
    return () => { cancelled = true; };
  }, [order?.id, order?.restaurantId]);

  if (!order) return null;

  // Prefer server-assembled render payload when available, fall back to local.
  const b = billRender?.bill;
  const serverLabels = billRender?.labels;
  const serverRestaurant = billRender?.restaurant;

  const btype = (serverRestaurant || restaurant)?.businessType || 'restaurant';
  const invoiceLabels = {
    restaurant: { title: t('orderHistory.invoiceLabels.restaurant.title'), billTo: t('orderHistory.invoiceLabels.restaurant.billTo'), itemCol: t('orderHistory.invoiceLabels.restaurant.itemCol'), footer: t('orderHistory.invoiceLabels.restaurant.footer') },
    bar: { title: t('orderHistory.invoiceLabels.bar.title'), billTo: t('orderHistory.invoiceLabels.bar.billTo'), itemCol: t('orderHistory.invoiceLabels.bar.itemCol'), footer: t('orderHistory.invoiceLabels.bar.footer') },
    bakery: { title: t('orderHistory.invoiceLabels.bakery.title'), billTo: t('orderHistory.invoiceLabels.bakery.billTo'), itemCol: t('orderHistory.invoiceLabels.bakery.itemCol'), footer: t('orderHistory.invoiceLabels.bakery.footer') },
    ice_cream: { title: t('orderHistory.invoiceLabels.ice_cream.title'), billTo: t('orderHistory.invoiceLabels.ice_cream.billTo'), itemCol: t('orderHistory.invoiceLabels.ice_cream.itemCol'), footer: t('orderHistory.invoiceLabels.ice_cream.footer') },
    cafe: { title: t('orderHistory.invoiceLabels.cafe.title'), billTo: t('orderHistory.invoiceLabels.cafe.billTo'), itemCol: t('orderHistory.invoiceLabels.cafe.itemCol'), footer: t('orderHistory.invoiceLabels.cafe.footer') },
    qsr: { title: t('orderHistory.invoiceLabels.qsr.title'), billTo: t('orderHistory.invoiceLabels.qsr.billTo'), itemCol: t('orderHistory.invoiceLabels.qsr.itemCol'), footer: t('orderHistory.invoiceLabels.qsr.footer') }
  };
  const iLabels = serverLabels || invoiceLabels[btype] || invoiceLabels.restaurant;
  const orderTotal = b?.grandTotal ?? calculateOrderTotal(order);
  const subtotal = b?.subtotal ?? (order.items?.reduce((sum, item) => sum + (item.total || (item.price * item.quantity) || 0), 0) || 0);
  const taxAmount = b?.totalTax ?? b?.taxAmount ?? order.taxAmount ?? Math.max(0, orderTotal - subtotal);
  const offerDiscount = b?.discountAmount ?? order.discountAmount ?? 0;
  const manualDiscountAmt = b?.manualDiscount ?? order.manualDiscount ?? 0;
  const loyaltyDiscountAmt = b?.loyaltyDiscount ?? order.loyaltyDiscount ?? 0;
  const couponDiscountAmt = order.couponDiscount ?? 0;
  const totalDiscount = b?.totalDiscount ?? (offerDiscount + manualDiscountAmt + loyaltyDiscountAmt + couponDiscountAmt);
  // Same bill number as the printed bill (billNumberLabel).
  const invoiceNumber = (b && (b.orderNumberDisplay || b.dailyOrderId != null || b.orderNumber != null))
    ? billNumberLabel({ ...order, ...b })
    : billNumberLabel(order);
  
  return (
    <>
      {/* Print Styles */}
      <style dangerouslySetInnerHTML={{__html: `
        @media print {
          @page {
            margin: 1.5cm;
            size: A4;
          }
          body * {
            visibility: hidden;
          }
          .invoice-print-wrapper,
          .invoice-print-wrapper * {
            visibility: visible;
          }
          .invoice-print-wrapper {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            background: white;
            z-index: 99999;
          }
          .invoice-print {
            position: relative;
            width: 100%;
            margin: 0;
            padding: 0;
            background: white;
          }
          .no-print {
            display: none !important;
          }
        }
      `}} />

      {/* Modal Overlay */}
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[10200] flex items-center justify-center p-4 no-print">
        <div className={`bg-white w-full max-w-4xl rounded-2xl shadow-2xl flex flex-col overflow-hidden border-2 border-gray-200 ${typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? '' : 'max-h-[90vh]'}`} style={typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? { maxHeight: 'calc(var(--app-height, 90vh) - 8px)' } : {}}>
          <div className="px-6 py-5 border-b border-gray-200 flex items-center justify-between bg-gradient-to-r from-gray-50 to-white no-print">
            <h2 className="text-2xl font-bold text-gray-900">{t('orderHistory.invoiceHash')}{invoiceNumber}</h2>
            <div className="flex items-center gap-2">
              {onDownloadPDF && <button 
                onClick={onDownloadPDF}
                className="px-4 py-2 text-sm font-medium text-blue-700 bg-blue-50 border-2 border-blue-200 rounded-lg hover:bg-blue-100 transition-all flex items-center gap-2"
              >
                <FaDownload /> {t('orderHistory.downloadPDF')}
              </button>}
              <button 
                onClick={onClose} 
                className="p-2.5 hover:bg-gray-100 rounded-lg transition-colors border border-gray-200"
              >
                <FaTimes className="text-gray-500 text-lg" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {/* Invoice Content - Printable */}
            <div className="invoice-print-wrapper">
              <div className="invoice-print bg-white p-8 max-w-4xl mx-auto">
              {/* Header */}
              <div className="border-b-2 border-gray-300 pb-6 mb-6">
                <div className="flex justify-between items-start">
                  <div>
                    <h1 className="text-3xl font-bold text-gray-900 mb-2">{restaurant?.name || t('orderHistory.restaurant')}</h1>
                    {restaurant?.address && <p className="text-gray-600 text-sm">{restaurant.address}</p>}
                    {restaurant?.phone && <p className="text-gray-600 text-sm">{t('orderHistory.phone')} {restaurant.phone}</p>}
                    {restaurant?.email && <p className="text-gray-600 text-sm">{t('orderHistory.email')} {restaurant.email}</p>}
                    {restaurant?.gstin && <p className="text-gray-600 text-sm">{t('orderHistory.gstinLabel')} {restaurant.gstin}</p>}
                  </div>
                  <div className="text-right">
                    <h2 className="text-2xl font-bold text-gray-900 mb-4">{iLabels.title}</h2>
                    <div className="text-sm text-gray-600 space-y-1">
                      <p><strong>{t('orderHistory.invoiceNumberLabel')}</strong> {invoiceNumber}</p>
                      <p><strong>{t('orderHistory.date')}</strong> {formatDate(order.createdAt)}</p>
                      {order.status && <p><strong>{t('orderHistory.statusLabel')}</strong> <span className="uppercase">{order.status}</span></p>}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bill To */}
              <div className="grid grid-cols-2 gap-8 mb-6">
                <div>
                  <h3 className="text-sm font-semibold text-gray-700 uppercase mb-2">{iLabels.billTo}:</h3>
                  <div className="text-gray-900">
                    <p className="font-semibold">{order.customerDisplay?.name || t('orderHistory.walkInCustomer')}</p>
                    {order.customerDisplay?.phone && <p className="text-sm">{t('orderHistory.phone')} {order.customerDisplay.phone}</p>}
                    {order.customerDisplay?.email && <p className="text-sm">{t('orderHistory.email')} {order.customerDisplay.email}</p>}
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-gray-700 uppercase mb-2">{t('orderHistory.orderDetails')}</h3>
                  <div className="text-gray-900 text-sm">
                    {(order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber) ? (
                      <p>{t('orderHistory.roomLabel')} {order.roomNumber || order.customerDisplay?.roomNumber || order.customerInfo?.roomNumber}</p>
                    ) : (
                      order.customerDisplay?.tableNumber && <p>{t('orderHistory.tableLabel')} {order.customerDisplay.tableNumber}</p>
                    )}
                    {order.customerDisplay?.floorName && !order.roomNumber && !order.customerDisplay?.roomNumber && !order.customerInfo?.roomNumber && <p>{t('orderHistory.floorLabel')} {order.customerDisplay.floorName}</p>}
                    {order.orderType && <p>{t('orderHistory.typeLabel')} <span className="capitalize">{order.orderType.replace('-', ' ')}</span></p>}
                    {order.subRestaurantName && <p>Outlet: <span className="font-semibold">{order.subRestaurantName}</span></p>}
                    {order.paymentMethod && <p>{t('orderHistory.paymentLabel')} <span className="capitalize">{paymentDisplayLabel(order)}</span></p>}
                    {mpesaRefOf(order) && <p>M-Pesa Transaction ID: <span className="font-mono">{mpesaRefOf(order)}</span></p>}
                  </div>
                </div>
              </div>

              {/* Items Table */}
              <div className="mb-6">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="bg-gray-100 border-b-2 border-gray-300">
                      <th className="text-left py-3 px-4 font-semibold text-gray-700">{iLabels.itemCol}</th>
                      <th className="text-center py-3 px-4 font-semibold text-gray-700">{t('orderHistory.qty')}</th>
                      <th className="text-right py-3 px-4 font-semibold text-gray-700">{t('orderHistory.unitPrice')}</th>
                      <th className="text-right py-3 px-4 font-semibold text-gray-700">{t('orderHistory.total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.items?.map((item, i) => (
                      <tr key={i} className="border-b border-gray-200">
                        <td className="py-3 px-4">
                          <div className="font-medium text-gray-900">
                            {item.name}
                            {item.isCustomItem && (
                              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-700 border border-purple-200">
                                CUSTOM ITEM
                              </span>
                            )}
                            {item.priceEdited && (
                              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-700 border border-amber-200">
                                PRICE EDITED
                              </span>
                            )}
                          </div>
                          {(item.selectedVariant || item.variant) && (
                            <div className="text-xs text-gray-500 mt-1">{t('orderHistory.variantLabel')} {(item.selectedVariant || item.variant)?.name || item.selectedVariant || item.variant}</div>
                          )}
                          {(item.selectedCustomizations?.length > 0 || item.addons?.length > 0) && (
                            <div className="text-xs text-gray-500 mt-1">{t('orderHistory.addonsLabel')} {(item.selectedCustomizations || item.addons).map(a => a.name).join(', ')}</div>
                          )}
                          {item.notes && (
                            <div className="text-xs text-amber-700 mt-1 italic">{t('orderHistory.noteLabel')} {item.notes}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center text-gray-700">{item.quantity}</td>
                        <td className="py-3 px-4 text-right text-gray-700">
                          {formatCurrency(item.price)}
                          {item.priceEdited && item.menuPrice != null && (
                            <div className="text-[10px] text-amber-600">
                              was <span className="line-through">{formatCurrency(item.menuPrice)}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-gray-900">{formatCurrency(item.total || (item.price * item.quantity))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Notes */}
              {order.notes && (
                <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded">
                  <p className="text-sm text-amber-900"><strong>{t('orderHistory.orderNotes')}</strong> {order.notes}</p>
                </div>
              )}

              {/* Totals */}
              <div className="border-t-2 border-gray-300 pt-4">
                <div className="flex justify-end">
                  <div className="w-64 space-y-2">
                    <div className="flex justify-between text-gray-700">
                      <span>{t('orderHistory.subtotalLabel2')}</span>
                      <span>{formatCurrency(subtotal)}</span>
                    </div>
                    {offerDiscount > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>{(typeof order.appliedOffer === 'string' ? order.appliedOffer : order.appliedOffer?.name) || order.selectedOfferName || t('orderHistory.offerDiscount')}:</span>
                        <span>-{formatCurrency(offerDiscount)}</span>
                      </div>
                    )}
                    {manualDiscountAmt > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>{t('orderHistory.manualDiscount')}</span>
                        <span>-{formatCurrency(manualDiscountAmt)}</span>
                      </div>
                    )}
                    {loyaltyDiscountAmt > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>{t('orderHistory.loyaltyPoints')}</span>
                        <span>-{formatCurrency(loyaltyDiscountAmt)}</span>
                      </div>
                    )}
                    {order.couponDiscount > 0 && (
                      <div className="flex justify-between text-green-600">
                        <span>{order.couponCode ? `Coupon (${order.couponCode})` : 'Coupon Discount'}</span>
                        <span>-{formatCurrency(order.couponDiscount)}</span>
                      </div>
                    )}
                    {order.serviceChargeAmount > 0 && (
                      <div className="flex justify-between text-gray-700">
                        <span>Service Charge{order.serviceChargeRate ? ` (${order.serviceChargeRate}%)` : ''}</span>
                        <span>{formatCurrency(order.serviceChargeAmount)}</span>
                      </div>
                    )}
                    {order.taxBreakdown && order.taxBreakdown.length > 0 ? (
                      order.taxBreakdown.map((tax, idx) => (
                        <div key={idx} className="flex justify-between text-gray-700">
                          <span>{tax.name} ({tax.rate}%){tax.inclusive ? ' (Incl.)' : ''}</span>
                          <span>{formatCurrency(tax.amount || 0)}</span>
                        </div>
                      ))
                    ) : taxAmount > 0 ? (
                      <div className="flex justify-between text-gray-700">
                        <span>{t('orderHistory.taxLabel')}</span>
                        <span>{formatCurrency(taxAmount)}</span>
                      </div>
                    ) : null}
                    {totalDiscount > 0 && (
                      <div className="flex justify-between text-green-600 text-sm">
                        <span>{t('orderHistory.youSaved')}</span>
                        <span>{formatCurrency(totalDiscount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-xl font-bold text-gray-900 pt-2 border-t-2 border-gray-300">
                      <span>{t('orderHistory.totalLabel')}</span>
                      <span className="text-red-600">{formatCurrency(orderTotal)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="mt-8 pt-6 border-t border-gray-200 text-center text-sm text-gray-500">
                <p className="font-medium">{iLabels.footer}</p>
                <p className="mt-2">{t('orderHistory.forAnyQueries')}</p>
              </div>
              </div>
            </div>
          </div>

          {/* Action Buttons - Non-printable */}
          <div className="bg-gradient-to-br from-gray-50 to-gray-100 border-t-2 border-gray-200 p-6 no-print">
            <div className="flex gap-3 justify-end">
              {onDownloadPDF && <button 
                onClick={onDownloadPDF}
                className="px-5 py-3 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-all shadow-lg flex items-center gap-2"
              >
                <FaPrint /> {t('orderHistory.printDownloadPDF')}
              </button>}
              <button 
                onClick={onClose}
                className="px-5 py-3 bg-white border-2 border-gray-300 text-gray-700 font-semibold rounded-lg hover:bg-gray-50 hover:border-gray-400 transition-all shadow-sm"
              >
                {t('orderHistory.close')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export default OrderHistory;
