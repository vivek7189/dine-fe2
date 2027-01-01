'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { orderDisplayNumber } from '../../../utils/orderNumber';
import useTableLabels from '../../../hooks/useTableLabels';
import { useRouter } from 'next/navigation';
// import Pusher from 'pusher-js'; // COMMENTED OUT — replaced by Firebase RTDB
import { ref, onChildAdded, off, query, orderByChild, startAt } from 'firebase/database';
import { subscribeRestaurantEvents } from '../../../lib/realtimeSubscribe';
import { isLocalServerMode } from '../../../lib/localServer';
import { database } from '../../../../firebase';
import {
  FaPrint,
  FaClock,
  FaCheck,
  FaFire,
  FaBell,
  FaUtensils,
  FaEye,
  FaCheckCircle,
  FaTimesCircle,
  FaPlay,
  FaSync,
  FaHome,
  FaTruck,
  FaShoppingBag,
  FaSpinner,
  FaTrash,
  FaReceipt,
  FaEllipsisV,
  FaVolumeUp,
  FaVolumeMute
} from 'react-icons/fa';
import { GiChefToque } from "react-icons/gi";
import apiClient from '../../../lib/api';
import Notification from '../../../components/Notification';
import { getCachedKotData, setCachedKotData } from '../../../utils/dashboardCache';
import { getCachedData, setCachedData, getPendingOrders } from '../../../lib/offlineDb';
import { getOfflineEngineEnabled } from '../../../hooks/useSyncEngine';
import OfflineBanner from '../../../components/OfflineBanner';
import { t } from '../../../lib/i18n';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import { useCurrency } from '../../../contexts/CurrencyContext';
import { seatLabel } from '../../../utils/orderItemKey';
import { buildCategoryIndex, resolveCategoryPath } from '../../../utils/categoryTree';
import { fmtTime } from '../../../lib/restaurantTime';

// ─── Tab Definitions ───
const TABS = [
  { key: 'all', label: 'All Active', statuses: ['pending', 'confirmed', 'preparing', 'ready'], color: '#ef4444', activeColor: '#ef4444' },
  { key: 'new', label: t('kot.tabNew'), statuses: ['pending', 'confirmed'], color: '#f59e0b', activeColor: '#f59e0b' },
  { key: 'cooking', label: t('kot.tabCooking'), statuses: ['preparing'], color: '#3b82f6', activeColor: '#3b82f6' },
  { key: 'ready', label: t('kot.tabReady'), statuses: ['ready'], color: '#22c55e', activeColor: '#22c55e' },
  { key: 'done', label: t('kot.tabDone'), statuses: ['completed', 'served'], color: '#6b7280', activeColor: '#6b7280' },
];

// ─── Status Colors for Cards ───
const STATUS_COLORS = {
  pending:   { label: 'NEW',     color: '#f59e0b', bg: '#fffbeb', border: '#f59e0b', actionColor: '#f59e0b' },
  confirmed: { label: 'NEW',     color: '#f59e0b', bg: '#fffbeb', border: '#f59e0b', actionColor: '#f59e0b' },
  preparing: { label: 'COOKING', color: '#3b82f6', bg: '#eff6ff', border: '#3b82f6', actionColor: '#3b82f6' },
  ready:     { label: 'READY',   color: '#22c55e', bg: '#f0fdf4', border: '#22c55e', actionColor: '#22c55e' },
  completed: { label: 'DONE',    color: '#6b7280', bg: '#f9fafb', border: '#9ca3af', actionColor: '#6b7280' },
};

// ─── Timer Aging Colors ───
const getTimerColor = (minutes) => {
  if (minutes >= 15) return { color: '#ef4444', bg: '#fef2f2', pulse: true };
  if (minutes >= 8) return { color: '#f59e0b', bg: '#fffbeb', pulse: false };
  return { color: '#22c55e', bg: '#f0fdf4', pulse: false };
};

// ─── Sound Helper (Web Audio API) ───
const playSound = (type) => {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.value = 0.15;

    if (type === 'newOrder') {
      // Two-tone chime: C5 → E5
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = 523.25; // C5
      o1.connect(gain);
      o1.start(ctx.currentTime);
      o1.stop(ctx.currentTime + 0.15);

      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = 659.25; // E5
      o2.connect(gain);
      o2.start(ctx.currentTime + 0.18);
      o2.stop(ctx.currentTime + 0.35);
    } else if (type === 'overdue') {
      // Single high beep
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = 880; // A5
      o.connect(gain);
      o.start(ctx.currentTime);
      o.stop(ctx.currentTime + 0.2);
    }

    setTimeout(() => ctx.close(), 1000);
  } catch (e) {
    // Audio not supported
  }
};

// Merge pending offline orders into the KOT list so they show immediately
async function mergeOfflineKotOrders(existingOrders, restaurantId) {
  try {
    // Local-server mode: client offline engine is OFF; don't surface phantom IndexedDB orders.
    if (!getOfflineEngineEnabled()) return existingOrders;
    // Timeout after 3s so a blocked IndexedDB can't hang the page forever
    const offlineOrders = await Promise.race([
      getPendingOrders(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('IndexedDB timeout')), 3000))
    ]);
    if (offlineOrders.length === 0) return existingOrders;

    const existingIds = new Set(existingOrders.map(o => o.id));
    const offlineFormatted = offlineOrders
      .filter(o => {
        const rid = o.orderData?.restaurantId;
        return rid === restaurantId && !existingIds.has(o.idempotencyKey);
      })
      .map(o => ({
        id: o.idempotencyKey,
        items: o.orderData?.items || [],
        tableNumber: o.orderData?.tableNumber || null,
        orderType: o.orderData?.orderType || 'dine-in',
        status: o.orderData?.status === 'completed' ? 'completed' : (o.orderData?.status || 'confirmed'),
        kotTime: new Date(o.createdAt).toISOString(),
        createdAt: new Date(o.createdAt).toISOString(),
        customerInfo: o.orderData?.customerInfo || {},
        _isOffline: true,
        syncStatus: o.syncStatus,
      }));

    return [...existingOrders, ...offlineFormatted];
  } catch (e) {
    return existingOrders;
  }
}

// Guest name for a ticket: the order's customer, never the POS placeholders ("Walk-in", "Guest").
const PLACEHOLDER_NAMES = ['walk-in', 'walk in', 'walk-in customer', 'walkin', 'guest', 'customer', 'n/a', '-'];
function kotCustomerName(kot) {
  const n = String(kot?.customerInfo?.name || kot?.customerName || '').trim();
  return n && !PLACEHOLDER_NAMES.includes(n.toLowerCase()) ? n : '';
}
const kotChair = (kot) => String(kot?.chairNumber ?? kot?.customerInfo?.chairNumber ?? '').trim();

// kdsMode (kitchen display login, /kitchen-display): { canUpdateStatus, station } from the login's
// settings. Absent on the normal /kot page → everything below behaves exactly as before.
const KitchenOrderTicket = ({ kdsMode = null } = {}) => {
  const router = useRouter();
  const { formatCurrency } = useCurrency();
  const [kotOrders, setKotOrders] = useState([]);
  const [selectedTab, setSelectedTab] = useState('all');
  const [dateFilter, setDateFilter] = useState('today');
  const [selectedKot, setSelectedKot] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [currentRestaurant, setCurrentRestaurant] = useState(null);
  const tableLabel = useTableLabels(currentRestaurant?.id); // "BAR" → "1 · BAR" (only tables with a number)
  const [timers, setTimers] = useState({});
  const [isMobile, setIsMobile] = useState(false);
  const [isClient, setIsClient] = useState(false);
  const [userRole, setUserRole] = useState(null);
  const [notification, setNotification] = useState({ show: false });
  const [isPollingActive, setIsPollingActive] = useState(false);
  const [pollCount, setPollCount] = useState(0);
  const [deleteModal, setDeleteModal] = useState({ show: false, orderId: null, kotId: null });
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingOrderId, setDeletingOrderId] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [undoToast, setUndoToast] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [transitioning, setTransitioning] = useState({}); // { orderId: { newStatus, label, targetTab } }
  const overdueAlertedRef = useRef(new Set());
  const undoTimeoutRef = useRef(null);
  const { isOnline } = useNetworkStatus();

  // ─── Data Loading ───
  const loadKotData = useCallback(async (showSpinner = true, useCache = true) => {
    try {
      setError('');
      const userData = localStorage.getItem('user');
      if (!userData) {
        setError('User not authenticated');
        setCurrentRestaurant(null);
        setKotOrders([]);
        return;
      }

      const user = JSON.parse(userData);
      let restaurantId = null;

      const userRole = (user.role || '').toLowerCase();
      // Any staff member (chef, dosai master, captain … — custom roles too) works at their assigned
      // restaurant; only owner / admin pick one (custom roles got "Invalid user role": MFC).
      if (user.restaurantId && userRole !== 'owner' && userRole !== 'admin') {
        restaurantId = user.restaurantId;
      } else if (userRole === 'owner' || userRole === 'admin') {
        try {
          const restaurants = await apiClient.getRestaurants();
          if (!restaurants.restaurants || restaurants.restaurants.length === 0) {
            setError('No restaurants found');
            setCurrentRestaurant(null);
            setKotOrders([]);
            return;
          }
          const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
          const defaultId = restaurants.defaultRestaurantId;
          const selectedRestaurant = restaurants.restaurants.find(r => r.id === savedRestaurantId) ||
                                    (defaultId ? restaurants.restaurants.find(r => r.id === defaultId) : null) ||
                                    restaurants.restaurants[0];
          restaurantId = selectedRestaurant.id;
          localStorage.setItem('selectedRestaurantId', restaurantId);
          localStorage.setItem('selectedRestaurant', JSON.stringify(selectedRestaurant));
          setCurrentRestaurant(selectedRestaurant);
        } catch (error) {
          console.warn('🔌 Restaurants API failed, using cached data:', error.message);
          const savedRestaurant = localStorage.getItem('selectedRestaurant');
          if (savedRestaurant) {
            const parsed = JSON.parse(savedRestaurant);
            restaurantId = parsed.id;
            setCurrentRestaurant(parsed);
          } else {
            console.error('Error fetching restaurants:', error);
            setError('Failed to load restaurants');
            return;
          }
        }
      } else {
        setError('Invalid user role');
        return;
      }

      if (!restaurantId) {
        setError('No restaurant selected');
        setCurrentRestaurant(null);
        setKotOrders([]);
        return;
      }

      if (useCache && showSpinner) {
        const cachedData = getCachedKotData(restaurantId);
        if (cachedData) {
          if (cachedData.orders) setKotOrders(cachedData.orders);
          if (cachedData.currentRestaurant) setCurrentRestaurant(cachedData.currentRestaurant);
          setLoading(false);
          setBackgroundLoading(true);
          window.dispatchEvent(new CustomEvent('kotBackgroundLoading', { detail: { loading: true } }));
        } else {
          setLoading(true);
        }
      } else if (showSpinner) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }

      // Use apiClient so Electron routes through offline engine / local SQLite.
      // On web, apiClient.getKotOrders uses fetch internally — same result.
      const kotData = await apiClient.getKotOrders(restaurantId);
      const freshOrders = kotData.orders || [];

      // Merge any pending offline orders so they show immediately
      const mergedOrders = await mergeOfflineKotOrders(freshOrders, restaurantId);
      setKotOrders(mergedOrders);

      setCachedKotData(restaurantId, {
        orders: freshOrders,
        currentRestaurant: currentRestaurant || null
      });
      // Persist to IndexedDB for offline use
      setCachedData(`kot_${restaurantId}`, { orders: freshOrders, currentRestaurant: currentRestaurant || null }).catch(() => {});

    } catch (error) {
      console.error('Error loading KOT data:', error);
      // Fall back to IndexedDB cached data
      try {
        const restaurantId = localStorage.getItem('selectedRestaurantId');
        const idbData = await Promise.race([
          getCachedData(`kot_${restaurantId}`),
          new Promise((_, reject) => setTimeout(() => reject(new Error('IDB timeout')), 3000))
        ]);
        const cachedOrders = idbData?.orders || [];
        // Always merge offline orders with whatever cached data we have
        const mergedOrders = await mergeOfflineKotOrders(cachedOrders, restaurantId);
        if (mergedOrders.length > 0) {
          setKotOrders(mergedOrders);
          if (idbData?.currentRestaurant) setCurrentRestaurant(idbData.currentRestaurant);
          setError('');
        } else {
          setError('No cached kitchen orders available');
        }
      } catch (idbErr) {
        setError('Failed to load kitchen orders');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
      setBackgroundLoading(false);
      window.dispatchEvent(new CustomEvent('kotBackgroundLoading', { detail: { loading: false } }));
    }
  }, []);

  // ─── Mobile Detection ───
  useEffect(() => {
    setIsClient(true);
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

  // ─── Refs for stable callbacks ───
  const loadKotDataRef = useRef(loadKotData);
  useEffect(() => { loadKotDataRef.current = loadKotData; }, [loadKotData]);

  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);

  // ─── Initial Data Load ───
  const initialLoadDone = useRef(false);
  useEffect(() => {
    if (initialLoadDone.current) return;
    initialLoadDone.current = true;
    loadKotData(true, true);
  }, [loadKotData]);

  // RTDB events path has public read access — no Firebase Auth needed for staff
  const firebaseAuthReady = true;

  // ─── Firebase RTDB Subscription (replaces Pusher) ───
  const [rtdbRestaurantId, setRtdbRestaurantId] = useState(() => {
    if (typeof window === 'undefined') return null;
    const userData = localStorage.getItem('user');
    if (!userData) return null;
    const user = JSON.parse(userData);
    const role = (user.role || '').toLowerCase();
    if (user.restaurantId && role !== 'owner' && role !== 'admin') {
      return user.restaurantId;
    }
    return localStorage.getItem('selectedRestaurantId') || null;
  });

  useEffect(() => {
    if (!rtdbRestaurantId) return;
    // Cloud mode also needs Firebase ready; local-server (offline LAN) mode does not.
    if (!isLocalServerMode() && (!database || !firebaseAuthReady)) return;

    setIsPollingActive(true);
    console.log(`📡 KOT live: Subscribed to ${rtdbRestaurantId}/orders`);

    // Debounce — if multiple events arrive within 1s, only fetch once
    let debounceTimer = null;
    const handleOrderEvent = (eventName, data) => {
      console.log(`📡 KOT live: Received '${eventName}'`, data);
      setPollCount(prev => prev + 1);
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        loadKotDataRef.current(false, false);
      }, 1000);
      // No kitchen sound for a customer order still waiting for approval (it isn't a ticket yet).
      if (eventName === 'order-created' && soundEnabledRef.current && data?.status !== 'awaiting_approval' && data?.status !== 'pending_payment') {
        playSound('newOrder');
      }
      // QR customer added items to their running table order (same order, so it arrives as an
      // update) — the kitchen gets the same chime. Ordinary order updates stay silent.
      if (eventName === 'order-updated' && data?.merged === true && data?.approvedReplay !== true && soundEnabledRef.current) {
        playSound('newOrder');
      }
    };

    const processEvent = (data) => {
      if (!data) return;
      if (data.type === 'order-voided') {
        handleOrderEvent('order-deleted', data);
        try {
          const user = JSON.parse(localStorage.getItem('user') || '{}');
          if (user.role === 'owner' || user.role === 'admin') {
            setNotification({
              show: true, type: 'error',
              message: `Order #${orderDisplayNumber(data)} VOIDED by ${data.cancelledBy || 'Staff'}${data.reason ? ` — ${data.reason}` : ''}`
            });
          }
        } catch (e) { /* ignore */ }
      } else {
        handleOrderEvent(data.type, data);
      }
    };

    const unsub = subscribeRestaurantEvents(rtdbRestaurantId, 'orders', processEvent, {
      onError: (error) => {
        console.error('📡 KOT live: subscription error:', error.message);
        setIsPollingActive(false);
      },
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      console.log('📡 KOT live: Unsubscribing');
      unsub();
      setIsPollingActive(false);
    };
  }, [rtdbRestaurantId, firebaseAuthReady]);

  // ─── Safety refresh ─── a live event can be missed (screen asleep, Wi-Fi blip, Firebase reconnecting),
  // and then a new ticket only showed after a manual refresh (TSMC 30 Nov). Re-check every 20 s while the
  // screen is visible, and at once when it wakes up / comes back online. Same quiet reload as a live event.
  useEffect(() => {
    if (!rtdbRestaurantId) return;
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 5000) return;
      last = Date.now();
      loadKotDataRef.current(false, false);
    };
    const timer = setInterval(refresh, 20000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [rtdbRestaurantId]);

  // ─── Restaurant Change ───
  useEffect(() => {
    const handleRestaurantChange = (event) => {
      initialLoadDone.current = false;
      loadKotData(true, true);
      const newId = event.detail?.restaurantId || localStorage.getItem('selectedRestaurantId');
      if (newId) setRtdbRestaurantId(newId);
    };
    window.addEventListener('restaurantChanged', handleRestaurantChange);
    return () => window.removeEventListener('restaurantChanged', handleRestaurantChange);
  }, [loadKotData]);

  // Also set rtdbRestaurantId once currentRestaurant loads (for owner/admin first visit)
  useEffect(() => {
    if (currentRestaurant?.id && !rtdbRestaurantId) {
      setRtdbRestaurantId(currentRestaurant.id);
    }
  }, [currentRestaurant, rtdbRestaurantId]);

  // ─── Cleanup on unmount ───
  useEffect(() => {
    return () => {
      if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
    };
  }, []);

  // ─── Cooking Timers ───
  useEffect(() => {
    const interval = setInterval(() => {
      setTimers(prevTimers => {
        const newTimers = { ...prevTimers };
        kotOrders.forEach(order => {
          if (order.status === 'preparing' && order.cookingStartTime) {
            const startTime = new Date(order.cookingStartTime);
            const now = new Date();
            newTimers[order.id] = Math.floor((now - startTime) / 1000);
          }
        });
        return newTimers;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [kotOrders]);

  // ─── Overdue Sound Alerts ───
  useEffect(() => {
    if (!soundEnabled) return;
    kotOrders.forEach(order => {
      if (order.status !== 'completed' && order.status !== 'cancelled') {
        const elapsed = getTimeElapsed(order.kotTime);
        if (elapsed >= 15 && !overdueAlertedRef.current.has(order.id)) {
          overdueAlertedRef.current.add(order.id);
          playSound('overdue');
        }
      }
    });
  }, [kotOrders, soundEnabled]);

  // ─── Auth Check ───
  useEffect(() => {
    const token = localStorage.getItem('authToken');
    if (!token) { router.push('/auth'); return; }
    const userData = localStorage.getItem('user');
    if (userData) {
      try { setUserRole(JSON.parse(userData).role); } catch (e) {}
    }
  }, [router]);

  // ─── Close overflow menu on outside click ───
  useEffect(() => {
    const handleClick = () => setOpenMenuId(null);
    if (openMenuId) document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [openMenuId]);

  // ─── Helper Functions ───
  const getOrderTypeInfo = (type) => {
    const typeMap = {
      'dine-in': { icon: FaHome, label: t('kot.dineIn'), color: '#6b7280' },
      'delivery': { icon: FaTruck, label: t('kot.delivery'), color: '#6b7280' },
      'pickup': { icon: FaShoppingBag, label: t('kot.pickup'), color: '#6b7280' },
      // Takeaway / parcel orders were falling through to "Dine In" on every kitchen card.
      'takeaway': { icon: FaShoppingBag, label: t('kot.takeaway'), color: '#6b7280' },
    };
    const k = String(type || '').toLowerCase().replace(/[\s_]+/g, '-');
    return typeMap[k] || typeMap[k === 'take-away' || k === 'parcel' ? 'takeaway' : k === 'dinein' ? 'dine-in' : ''] || typeMap['dine-in'];
  };

  const getVariantName = (item) => {
    if (!item) return null;
    if (item.selectedVariant?.name) return item.selectedVariant.name;
    if (typeof item.variantName === 'string' && item.variantName.trim()) return item.variantName;
    if (item.variant?.name) return item.variant.name;
    if (item.size) return item.size;
    if (item.portion) return item.portion;
    return null;
  };

  const getToppings = (item) => {
    if (!item) return [];
    if (Array.isArray(item.selectedCustomizations)) return item.selectedCustomizations;
    if (Array.isArray(item.customizations)) return item.customizations;
    if (Array.isArray(item.addons)) return item.addons;
    if (Array.isArray(item.toppings)) return item.toppings;
    return [];
  };

  const getTimeElapsed = (kotTime) => {
    try {
      const now = new Date();
      const kotDate = new Date(kotTime);
      return Math.max(0, Math.floor((now - kotDate) / (1000 * 60)));
    } catch (e) { return 0; }
  };

  const formatTime = (timeString) => {
    try {
      return fmtTime(timeString, 'en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }, '--:--'); // restaurant's timezone
    } catch (e) { return '--:--'; }
  };

  const formatCookingTime = (seconds) => {
    if (seconds == null || isNaN(seconds)) return '0:00';
    const s = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const getOrderDateCategory = (orderDate) => {
    if (!orderDate) return 'unknown';
    const order = new Date(orderDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const orderDateOnly = new Date(order);
    orderDateOnly.setHours(0, 0, 0, 0);
    if (orderDateOnly.getTime() === today.getTime()) return 'today';
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    if (orderDateOnly.getTime() === yesterday.getTime()) return 'yesterday';
    return 'older';
  };

  // ─── Smooth Transition Helper ───
  // Shows a "Moving to X" overlay on the card, then updates status after a delay
  const smoothTransition = (kotId, orderId, newStatus, targetTab, label) => {
    // 1. Show transition overlay on card immediately
    setTransitioning(prev => ({ ...prev, [orderId]: { newStatus, label, targetTab } }));

    // 2. After 1.5s, update status + switch to target tab
    setTimeout(() => {
      setKotOrders(orders => orders.map(order =>
        order.kotId === kotId ? { ...order, status: newStatus, ...(newStatus === 'preparing' ? { cookingStartTime: new Date().toISOString() } : {}), ...(newStatus === 'ready' ? { cookingEndTime: new Date().toISOString() } : {}) } : order
      ));
      setTransitioning(prev => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      // Auto-switch to the target tab only if filtering a specific status (not "all")
      if (selectedTab !== 'all') {
        setSelectedTab(targetTab);
      }
    }, 1500);
  };

  // ─── Actions ───
  const _isElectronKot = typeof window !== 'undefined' && !!window.electronAPI?.apiRequest;
  const startCooking = async (kotId, orderId) => {
    if (!isOnline && !_isElectronKot) return;
    setUpdatingOrderId(orderId);
    try {
      await apiClient.startCooking(orderId);
      setUpdatingOrderId(null);
      smoothTransition(kotId, orderId, 'preparing', 'cooking', t('kot.tabCooking'));
      setTimeout(() => loadKotData(false), 2500);
    } catch (error) {
      console.error('Error starting cooking:', error);
      setNotification({ show: true, type: 'error', message: t('kot.failedStartCooking') });
      setUpdatingOrderId(null);
    }
  };

  const markReady = async (kotId, orderId) => {
    if (!isOnline && !_isElectronKot) return;
    setUpdatingOrderId(orderId);
    try {
      await apiClient.markReady(orderId);
      setUpdatingOrderId(null);
      if (soundEnabled) playSound('newOrder');
      smoothTransition(kotId, orderId, 'ready', 'ready', t('kot.tabReady'));
      setTimeout(() => loadKotData(false), 2500);
    } catch (error) {
      console.error('Error marking ready:', error);
      setNotification({ show: true, type: 'error', message: t('kot.failedMarkReady') });
      setUpdatingOrderId(null);
    }
  };

  const markDone = (kotId, orderId) => {
    if (!isOnline && !_isElectronKot) return;
    // Show transition overlay first
    setTransitioning(prev => ({ ...prev, [orderId]: { newStatus: 'completed', label: t('kot.tabDone'), targetTab: 'done' } }));

    // After 1.5s, move card to done
    setTimeout(() => {
      setKotOrders(orders => orders.map(order =>
        order.kotId === kotId ? { ...order, status: 'completed' } : order
      ));
      setTransitioning(prev => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }, 1500);

    // Clear any existing undo timeout
    if (undoTimeoutRef.current) {
      clearTimeout(undoTimeoutRef.current);
    }

    // Show undo toast
    setUndoToast({ orderId, kotId, previousStatus: 'ready' });

    // After 5 seconds, persist to backend
    undoTimeoutRef.current = setTimeout(async () => {
      try {
        // Admin → KOT "Kitchen Done": 'auto' (default) closes the bill as before; if this person may
        // not take payment (server says no), the order is marked SERVED instead of failing. 'complete'
        // = always close the bill (old behaviour), 'served' = kitchen never closes the bill.
        // Kitchen display login: Done only marks the order served — it never closes the bill.
        const doneAction = kdsMode ? 'served' : (currentRestaurant?.posSettings?.kitchenDoneAction || 'auto');
        if (doneAction === 'served') {
          await apiClient.updateKotStatus(orderId, 'served');
        } else {
          try {
            await apiClient.completeOrder(orderId);
          } catch (e) {
            if (doneAction !== 'auto' || e?.status !== 403) throw e;
            await apiClient.updateKotStatus(orderId, 'served');
          }
        }
        setTimeout(() => loadKotData(false), 1000);
      } catch (error) {
        console.error('Error completing order:', error);
        setKotOrders(orders => orders.map(order =>
          order.kotId === kotId ? { ...order, status: 'ready' } : order
        ));
        setNotification({ show: true, type: 'error', message: t('kot.failedCompleteOrder') });
      }
      setUndoToast(null);
      undoTimeoutRef.current = null;
    }, 5000);
  };

  const undoMarkDone = () => {
    if (!undoToast) return;
    if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
    // Revert to ready
    setKotOrders(orders => orders.map(order =>
      order.kotId === undoToast.kotId ? { ...order, status: undoToast.previousStatus } : order
    ));
    setUndoToast(null);
    undoTimeoutRef.current = null;
  };

  const cancelOrder = async (kotId, orderId) => {
    if (!isOnline && !_isElectronKot) return;
    const reason = prompt(t('kot.cancelReason'));
    if (reason === null) return;
    setUpdatingOrderId(orderId);
    try {
      await apiClient.cancelOrder(orderId, reason);
      setKotOrders(orders => orders.filter(order => order.kotId !== kotId));
      if (selectedKot && selectedKot.id === orderId) setSelectedKot(null);
      setNotification({ show: true, type: 'success', message: t('kot.orderCancelled') });
      setTimeout(() => loadKotData(false), 1000);
    } catch (error) {
      console.error('Error cancelling order:', error);
      setNotification({ show: true, type: 'error', message: t('kot.failedCancelOrder') });
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const openDeleteModal = (orderId, kotId) => {
    setDeleteModal({ show: true, orderId, kotId });
    setDeleteReason('');
    setOpenMenuId(null);
  };

  const closeDeleteModal = () => {
    setDeleteModal({ show: false, orderId: null, kotId: null });
    setDeleteReason('');
  };

  const confirmDeleteOrder = async () => {
    if (!isOnline && !_isElectronKot) return;
    const { orderId } = deleteModal;
    closeDeleteModal();
    setDeletingOrderId(orderId);
    try {
      await apiClient.deleteOrder(orderId, deleteReason.trim() || undefined);
      setKotOrders(prev => prev.filter(order => order.id !== orderId));
      if (selectedKot && selectedKot.id === orderId) setSelectedKot(null);
      setNotification({ show: true, type: 'success', message: t('kot.orderDeleted') });
    } catch (error) {
      console.error('Error deleting order:', error);
      setNotification({ show: true, type: 'error', message: error.message || t('kot.failedDeleteOrder') });
    } finally {
      setDeletingOrderId(null);
    }
  };

  const printKot = (kot) => {
    console.log('Printing KOT:', kot.kotId || kot.id);
    alert(`Printing KOT ${kot.kotId || kot.id} to kitchen printer...`);
  };

  // ─── Bar / Kitchen stations (screen-only) ───
  // posSettings.kdsStations.barCategories = the menu categories made at the bar. When set, each
  // machine can pick its station (saved in this browser): Bar shows only bar items, Kitchen
  // everything else, All = today's screen. Nothing else changes — orders, KOT printing and routing
  // are untouched. On a station screen "Done" only clears the ticket from THAT screen (it comes
  // back if new items for this station are added to the order); order status is not changed.
  const [stationCfg, setStationCfg] = useState(null);       // { barCategories: [] }
  // Food court mode (restaurant.foodCourt): each active stall is also a station here — its screen shows
  // only that stall's items (same category rules as the stalls report). Off → nothing changes.
  const [foodCourtCfg, setFoodCourtCfg] = useState(null);
  const [menuCatIndex, setMenuCatIndex] = useState(null);
  const [menuCatOf, setMenuCatOf] = useState(null);         // Map menuItemId → category
  const [menuCats, setMenuCats] = useState([]);             // [{ value, label }]
  const [station, setStation] = useState('all');
  const [stationDone, setStationDone] = useState([]);       // keys of tickets cleared on this screen
  const [stationSetup, setStationSetup] = useState(null);   // draft list while the setup panel is open
  const [stationSaving, setStationSaving] = useState(false);
  // Item ticks (kdsStations.itemTicks): 'off' (default) | 'on' (tick items as made) | 'required'
  // (Done / Bar done / Kitchen done only once every item on the ticket is ticked). Ticks are saved
  // on the order line (kdsReady) so every screen shows them.
  const [ticksDraft, setTicksDraft] = useState(null);
  const stationRid = rtdbRestaurantId || currentRestaurant?.id || null;
  const normCat = (c) => String(c || '').trim().toLowerCase();

  useEffect(() => {
    if (!stationRid) return;
    let alive = true;
    try {
      setStation(localStorage.getItem(`kds_station:${stationRid}`) || 'all');
      setStationDone(JSON.parse(localStorage.getItem(`kds_station_done:${stationRid}`) || '[]'));
    } catch (_) { /* storage blocked — defaults */ }
    apiClient.getRestaurant(stationRid)
      .then((r) => {
        if (!alive) return;
        setStationCfg((r && r.restaurant && r.restaurant.posSettings && r.restaurant.posSettings.kdsStations) || {});
        setFoodCourtCfg((r && r.restaurant && r.restaurant.foodCourt) || null);
      })
      .catch(() => { if (alive) setStationCfg({}); });
    return () => { alive = false; };
  }, [stationRid]);

  const barCategories = Array.isArray(stationCfg?.barCategories) ? stationCfg.barCategories : [];
  const stallStations = (foodCourtCfg && foodCourtCfg.enabled === true && Array.isArray(foodCourtCfg.stalls))
    ? foodCourtCfg.stalls.filter(s => s && s.id && s.active !== false) : [];
  const isStallStation = (s) => typeof s === 'string' && s.startsWith('stall:');
  const stationsOn = barCategories.length > 0 || stallStations.length > 0;
  // Kitchen display login with a fixed station (Bar / Kitchen / All) — no picker on that screen.
  const fixedStation = kdsMode && ['all', 'bar', 'kitchen'].includes(kdsMode.station) ? kdsMode.station : null;
  let activeStation = stationsOn ? (fixedStation || station) : 'all';
  // A station saved on this machine that no longer exists (stall removed / bar categories cleared) → All.
  if (isStallStation(activeStation) && !stallStations.some(s => `stall:${s.id}` === activeStation)) activeStation = 'all';
  if ((activeStation === 'bar' || activeStation === 'kitchen') && barCategories.length === 0) activeStation = 'all';
  const activeStall = isStallStation(activeStation) ? stallStations.find(s => `stall:${s.id}` === activeStation) : null;

  // The menu tells each item's category (order lines may not carry it). Loaded only when needed.
  useEffect(() => {
    if (!stationRid || menuCatOf || (!stationsOn && !stationSetup)) return;
    let alive = true;
    apiClient.getMenu(stationRid).then((res) => {
      if (!alive) return;
      const items = (res && res.menuItems) || [];
      const names = new Map(((res && res.categories) || []).map(c => [normCat(c.id), c.name]).concat(((res && res.categories) || []).map(c => [normCat(c.name), c.name])));
      const map = new Map();
      const cats = new Map();
      items.forEach((it) => {
        map.set(it.id, it.category);
        const v = normCat(it.category);
        if (v && !cats.has(v)) cats.set(v, { value: v, label: names.get(v) || String(it.category).replace(/[-_]+/g, ' ') });
      });
      setMenuCatOf(map);
      setMenuCatIndex(buildCategoryIndex((res && res.categories) || []));
      setMenuCats([...cats.values()].sort((a, b) => a.label.localeCompare(b.label)));
    }).catch(() => {});
    return () => { alive = false; };
  }, [stationRid, stationsOn, stationSetup, menuCatOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const barSet = new Set(barCategories.map(normCat));
  const isBarItem = (item) => {
    const cat = (menuCatOf && menuCatOf.get(item.menuItemId || item.id)) || item.category;
    return barSet.has(normCat(cat));
  };
  // Which stall made this line: an item picked for a stall wins, else the deepest category on the
  // item's path that a stall owns (backend utils/foodCourt.js stallMatcher — same rule).
  const stallOfItem = (item) => {
    const mid = normCat(item.menuItemId || item.id);
    for (const s of stallStations) if ((s.itemIds || []).some(x => normCat(x) === mid)) return s.id;
    const cat = (menuCatOf && menuCatOf.get(item.menuItemId || item.id)) || item.subCategory || item.category;
    const path = menuCatIndex ? resolveCategoryPath({ category: cat }, menuCatIndex).slice().reverse() : [{ id: cat, name: cat }];
    for (const n of path) {
      for (const s of stallStations) {
        if ((s.categories || []).some(c => normCat(c) === normCat(n.id) || normCat(c) === normCat(n.name))) return s.id;
      }
    }
    return null;
  };
  const onThisStation = (i) => (activeStation === 'bar' ? isBarItem(i)
    : activeStation === 'kitchen' ? !isBarItem(i)
    : activeStall ? stallOfItem(i) === activeStall.id : true);
  const stationKey = (o) => `${activeStation}:${o.id}:${(o.items || []).map(i => `${i.menuItemId || i.id || i.name}x${i.quantity}`).join(',')}`;
  const withLineIdx = (o) => ({ ...o, items: (Array.isArray(o.items) ? o.items : []).map((i, idx) => ({ ...i, _idx: idx })) });
  const stationOrders = activeStation === 'all'
    ? kotOrders.map(withLineIdx)
    : kotOrders.map(withLineIdx)
      .map(o => ({ ...o, items: o.items.filter(onThisStation) }))
      .filter(o => o.items.length > 0 && !stationDone.includes(stationKey(o)));

  const pickStation = (s) => {
    setStation(s);
    try { localStorage.setItem(`kds_station:${stationRid}`, s); } catch (_) { /* ignore */ }
  };
  const markStationDone = (o) => {
    const next = [...stationDone, stationKey(o)].slice(-500);
    setStationDone(next);
    try { localStorage.setItem(`kds_station_done:${stationRid}`, JSON.stringify(next)); } catch (_) { /* ignore */ }
  };
  // Stall screen "Done": the stall's lines are marked made (kdsReady, saved on the order) so the stall's
  // token screen shows the customer's token as ready, then the ticket leaves this screen.
  const markStallDone = async (o) => {
    if (!(kdsMode && kdsMode.canUpdateStatus === false) && !o._isOffline) {
      for (const it of (o.items || []).filter(i => !i.kdsReady && i._idx != null)) {
        try {
          await apiClient.request(`/api/kot/${encodeURIComponent(o.id)}/item-ready`, {
            method: 'PATCH', body: JSON.stringify({ index: it._idx, menuItemId: it.menuItemId || it.id || '', name: it.name || '', ready: true, restaurantId: o.restaurantId }),
          });
        } catch (e) {
          setNotification({ show: true, type: 'error', message: e?.message || 'Could not mark the items ready' });
          return;
        }
      }
    }
    markStationDone(o);
  };
  const itemTicks = ['on', 'required'].includes(stationCfg?.itemTicks) ? stationCfg.itemTicks : 'off';
  const canTick = itemTicks !== 'off' && !(kdsMode && kdsMode.canUpdateStatus === false);
  const [tickBusy, setTickBusy] = useState(null); // `${orderId}:${idx}` while saving
  // A billed / cancelled order is closed: the server refuses ticks on it, so its boxes are shown read-only.
  const isClosedKot = (kot) => ['completed', 'cancelled'].includes(String(kot?.status || '').toLowerCase());
  const toggleItemReady = async (kot, item) => {
    if (!canTick || kot._isOffline || item._idx == null || isClosedKot(kot)) return;
    const key = `${kot.id}:${item._idx}`;
    if (tickBusy === key) return;
    const ready = !item.kdsReady;
    const setLine = (val) => setKotOrders(list => list.map(o => (o.id !== kot.id ? o : {
      ...o, items: (o.items || []).map((it, i) => (i === item._idx ? { ...it, kdsReady: val || undefined } : it)),
    })));
    setLine(ready); // show it at once
    setTickBusy(key);
    try {
      await apiClient.request(`/api/kot/${encodeURIComponent(kot.id)}/item-ready`, {
        method: 'PATCH', body: JSON.stringify({ index: item._idx, menuItemId: item.menuItemId || item.id || '', name: item.name || '', ready, restaurantId: kot.restaurantId }),
      });
    } catch (e) {
      setLine(!ready);
      setNotification({ show: true, type: 'error', message: e?.message || 'Could not tick the item' });
    }
    setTickBusy(null);
  };
  const [canSetStations, setCanSetStations] = useState(false);
  useEffect(() => {
    try { setCanSetStations(['owner'].includes(String(JSON.parse(localStorage.getItem('user') || '{}').role || '').toLowerCase())); } catch (_) { /* ignore */ }
  }, []);
  const saveStations = async () => {
    setStationSaving(true);
    try {
      const next = { ...(stationCfg || {}), barCategories: stationSetup || [], itemTicks: ticksDraft || stationCfg?.itemTicks || 'off' };
      await apiClient.updateRestaurant(stationRid, { posSettingsPatch: { kdsStations: next } });
      apiClient.invalidateCache && apiClient.invalidateCache(`/api/restaurants/${stationRid}`);
      setStationCfg(next);
      setStationSetup(null);
      setTicksDraft(null);
      setNotification({ show: true, type: 'success', message: next.barCategories.length ? 'Bar categories saved. Pick Bar or Kitchen on each screen.' : 'Bar / Kitchen screens turned off.' });
    } catch (e) {
      setNotification({ show: true, type: 'error', message: e?.message || 'Could not save' });
    }
    setStationSaving(false);
  };

  // ─── Filtering & Sorting ───
  const currentTab = TABS.find(t => t.key === selectedTab) || TABS[0];

  const filteredOrders = stationOrders
    .filter(order => {
      const orderDate = order.kotTime || order.createdAt || order.timestamp;
      if (!orderDate) return false;
      const orderTime = new Date(orderDate).getTime();
      const now = new Date().getTime();

      if (dateFilter === 'today') {
        if (getOrderDateCategory(orderDate) !== 'today') return false;
      } else if (dateFilter === 'last24hours') {
        if ((now - orderTime) / (1000 * 60 * 60) > 24) return false;
      }

      return currentTab.statuses.includes(order.status);
    })
    .sort((a, b) => {
      const aTime = new Date(a.kotTime || a.createdAt || a.timestamp).getTime();
      const bTime = new Date(b.kotTime || b.createdAt || b.timestamp).getTime();
      // Newest first for all tabs (new orders appear on top)
      return bTime - aTime;
    });

  // Tab counts
  const tabCounts = {};
  TABS.forEach(tab => {
    tabCounts[tab.key] = stationOrders.filter(order => {
      const orderDate = order.kotTime || order.createdAt || order.timestamp;
      if (!orderDate) return false;
      if (dateFilter === 'today') {
        if (getOrderDateCategory(orderDate) !== 'today') return false;
      } else if (dateFilter === 'last24hours') {
        const orderTime = new Date(orderDate).getTime();
        if ((new Date().getTime() - orderTime) / (1000 * 60 * 60) > 24) return false;
      }
      return tab.statuses.includes(order.status);
    }).length;
  });

  // ─── Loading State (Skeleton) ───
  if (loading) {
    return (
      <div style={{ minHeight: '100vh', background: 'linear-gradient(to bottom right, #f9fafb, #f3f4f6)' }}>
        <div style={{ padding: '24px' }}>
          {/* Skeleton header */}
          <div style={{ marginBottom: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
              <div>
                <div style={{ width: '180px', height: '24px', borderRadius: '6px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite', marginBottom: '8px' }} />
                <div style={{ width: '120px', height: '14px', borderRadius: '4px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} style={{ width: '90px', height: '36px', borderRadius: '20px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
              ))}
            </div>
          </div>
          {/* Skeleton cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} style={{
                borderRadius: '16px',
                border: '1px solid #e5e7eb',
                borderLeft: '4px solid #e5e7eb',
                overflow: 'hidden',
                background: 'white'
              }}>
                <div style={{ padding: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '16px' }}>
                    <div style={{ width: '120px', height: '16px', borderRadius: '4px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
                    <div style={{ width: '50px', height: '16px', borderRadius: '4px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
                  </div>
                  {[1, 2, 3].map(j => (
                    <div key={j} style={{ width: '100%', height: '36px', borderRadius: '6px', background: '#f3f4f6', marginBottom: '8px', animation: 'shimmer 1.5s infinite' }} />
                  ))}
                </div>
                <div style={{ padding: '12px 16px', borderTop: '1px solid #f3f4f6' }}>
                  <div style={{ width: '100%', height: '40px', borderRadius: '10px', background: '#e5e7eb', animation: 'shimmer 1.5s infinite' }} />
                </div>
              </div>
            ))}
          </div>
        </div>
        <style jsx>{`
          @keyframes shimmer { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
        `}</style>
      </div>
    );
  }

  // ─── Error State ───
  if (error && kotOrders.length === 0) {
    return (
      <div style={{
        minHeight: '100vh',
        background: 'linear-gradient(to bottom right, #f9fafb, #f3f4f6)',
        display: 'flex', alignItems: 'center', justifyContent: 'center'
      }}>
        <div style={{
          textAlign: 'center', maxWidth: '500px', padding: '40px 20px',
          backgroundColor: 'white', borderRadius: '24px',
          border: '1px solid #e5e7eb', boxShadow: '0 20px 40px rgba(0, 0, 0, 0.08)'
        }}>
          <div style={{
            width: '80px', height: '80px', backgroundColor: '#fef2f2', borderRadius: '50%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            margin: '0 auto 24px auto'
          }}>
            <FaReceipt size={32} style={{ color: '#ef4444' }} />
          </div>
          <h1 style={{
            fontSize: '24px', fontWeight: 'bold', color: '#1f2937', marginBottom: '12px'
          }}>{t('kot.kitchenDisplay')}</h1>
          <p style={{ fontSize: '15px', color: '#6b7280', marginBottom: '24px', lineHeight: '1.6' }}>
            {t('kot.errorSetup')}
          </p>
          <button
            onClick={() => router.push('/dashboard')}
            style={{
              padding: '12px 28px', background: 'linear-gradient(135deg, #ef4444, #dc2626)',
              color: 'white', border: 'none', borderRadius: '12px',
              fontWeight: '600', fontSize: '15px', cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)'
            }}
          >
            {t('kot.goToDashboard')}
          </button>
        </div>
      </div>
    );
  }

  // ─── Main Render ───
  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(to bottom right, #f9fafb, #f3f4f6)' }}>
      <OfflineBanner />
      <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>

        {/* ─── Background Loading Bar ─── */}
        {(backgroundLoading || refreshing) && (
          <div style={{
            position: 'absolute', top: 0, left: 0, right: 0, height: '3px',
            background: '#f3f4f6', overflow: 'hidden', zIndex: 50
          }}>
            <div style={{
              position: 'absolute', top: 0, left: '-40%', width: '40%', height: '100%',
              background: 'linear-gradient(90deg, transparent, #ef4444, #f97316, transparent)',
              animation: 'loadingSlide 1.2s ease-in-out infinite'
            }} />
          </div>
        )}

        {/* ─── Header ─── */}
        <div style={{
          backgroundColor: 'white',
          padding: isClient && isMobile ? '12px 16px' : '16px 24px',
          borderBottom: '1px solid #e5e7eb',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
        }}>
          {/* Title Row */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: isClient && isMobile ? '10px' : '14px' }}>
              <div style={{
                width: isClient && isMobile ? '36px' : '44px',
                height: isClient && isMobile ? '36px' : '44px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                borderRadius: '12px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(239, 68, 68, 0.25)'
              }}>
                <GiChefToque color="white" size={isClient && isMobile ? 18 : 22} />
              </div>
              <div>
                <h1 style={{ fontSize: isClient && isMobile ? '17px' : '22px', fontWeight: '700', color: '#1f2937', margin: 0 }}>
                  {t('kot.kitchenDisplay')}
                </h1>
                <p style={{ color: '#6b7280', margin: 0, fontSize: isClient && isMobile ? '11px' : '13px' }}>
                  {currentRestaurant?.name || t('kot.restaurant')}
                  {' '}&middot;{' '}{t('kot.ordersInQueue', { count: (tabCounts.new || 0) + (tabCounts.cooking || 0) + (tabCounts.ready || 0) })}
                  {isPollingActive && (
                    <span style={{ color: '#22c55e' }}> &middot; {t('kot.live')}</span>
                  )}
                </p>
              </div>
            </div>

            {/* Right controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {/* Bar / Kitchen station (this screen) */}
              {stationsOn && !fixedStation && (
                <div style={{ display: 'flex', gap: 2, background: '#f3f4f6', padding: 3, borderRadius: 9 }}>
                  {[['all', 'All'], ...(barCategories.length ? [['kitchen', 'Kitchen'], ['bar', 'Bar']] : []), ...stallStations.map(s => [`stall:${s.id}`, s.name])].map(([k, label]) => (
                    <button key={k} onClick={() => pickStation(k)}
                      style={{ padding: isClient && isMobile ? '5px 8px' : '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: isClient && isMobile ? '11px' : '13px', fontWeight: 600,
                        background: activeStation === k ? (k === 'bar' ? '#7c3aed' : k === 'kitchen' ? '#ea580c' : isStallStation(k) ? '#d97706' : 'white') : 'transparent',
                        color: activeStation === k ? (k === 'all' ? '#111827' : 'white') : '#6b7280',
                        boxShadow: activeStation === k ? '0 1px 3px rgba(0,0,0,0.12)' : 'none' }}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {canSetStations && (
                <button onClick={() => setStationSetup(barCategories.map(normCat))} title="Bar / Kitchen screens"
                  style={{ padding: isClient && isMobile ? '6px 8px' : '7px 10px', borderRadius: '8px', border: '1px solid #e5e7eb', cursor: 'pointer', backgroundColor: '#f9fafb', color: '#374151', fontSize: isClient && isMobile ? '11px' : '13px', fontWeight: 500 }}>
                  {isClient && isMobile ? 'Bar' : 'Bar / Kitchen'}
                </button>
              )}
              {/* Date dropdown */}
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                style={{
                  padding: isClient && isMobile ? '6px 8px' : '7px 12px',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  fontSize: isClient && isMobile ? '11px' : '13px',
                  fontWeight: '500',
                  color: '#374151',
                  backgroundColor: '#f9fafb',
                  cursor: 'pointer',
                  outline: 'none'
                }}
              >
                <option value="today">{t('kot.today')}</option>
                <option value="last24hours">{t('kot.last24h')}</option>
                <option value="all">{t('kot.allTime')}</option>
              </select>

              <button
                onClick={() => setSoundEnabled(!soundEnabled)}
                style={{
                  padding: isClient && isMobile ? '7px' : '9px',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  cursor: 'pointer',
                  backgroundColor: soundEnabled ? '#f0fdf4' : '#f9fafb',
                  color: soundEnabled ? '#16a34a' : '#9ca3af',
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}
                title={soundEnabled ? t('kot.soundOn') : t('kot.soundOff')}
              >
                {soundEnabled ? <FaVolumeUp size={isClient && isMobile ? 12 : 14} /> : <FaVolumeMute size={isClient && isMobile ? 12 : 14} />}
              </button>

              <button
                onClick={() => loadKotData(false)}
                disabled={refreshing}
                style={{
                  padding: isClient && isMobile ? '7px 10px' : '8px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: refreshing ? 'not-allowed' : 'pointer',
                  background: refreshing ? '#f87171' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                  color: 'white',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  gap: '6px',
                  boxShadow: '0 2px 6px rgba(239, 68, 68, 0.25)',
                  fontSize: isClient && isMobile ? '11px' : '13px',
                  fontWeight: '600',
                  opacity: refreshing ? 0.8 : 1,
                }}
                title={t('kot.refresh')}
              >
                <FaSync size={isClient && isMobile ? 11 : 12} className={refreshing ? 'animate-spin' : ''} />
                {!isMobile && (refreshing ? t('kot.refreshing') : t('kot.refresh'))}
              </button>
            </div>
          </div>

          {/* ─── Tab Pills ─── */}
          <div style={{
            display: 'flex',
            gap: '6px',
            overflowX: 'auto',
            paddingBottom: '2px'
          }}>
            {TABS.map(tab => {
              const isActive = selectedTab === tab.key;
              const count = tabCounts[tab.key] || 0;
              return (
                <button
                  key={tab.key}
                  onClick={() => setSelectedTab(tab.key)}
                  style={{
                    padding: isClient && isMobile ? '6px 14px' : '8px 20px',
                    borderRadius: '20px',
                    fontWeight: '600',
                    fontSize: isClient && isMobile ? '12px' : '13px',
                    border: isActive ? 'none' : '1px solid #e5e7eb',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    backgroundColor: isActive ? tab.activeColor : 'white',
                    color: isActive ? 'white' : '#6b7280',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    whiteSpace: 'nowrap',
                    boxShadow: isActive ? `0 2px 8px ${tab.activeColor}40` : 'none'
                  }}
                >
                  {tab.label}
                  <span style={{
                    backgroundColor: isActive ? 'rgba(255,255,255,0.25)' : '#f3f4f6',
                    color: isActive ? 'white' : '#6b7280',
                    padding: '1px 7px',
                    borderRadius: '10px',
                    fontSize: isClient && isMobile ? '10px' : '11px',
                    fontWeight: 'bold',
                    minWidth: '20px',
                    textAlign: 'center'
                  }}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ─── KOT Grid ─── */}
        <div style={{ flex: 1, padding: isClient && isMobile ? '12px' : '20px', overflowY: 'auto' }}>
          {filteredOrders.length > 0 ? (
            <div style={{
              display: 'grid',
              gridTemplateColumns: isClient && isMobile ? '1fr' : 'repeat(auto-fill, minmax(340px, 1fr))',
              gap: isClient && isMobile ? '12px' : '16px'
            }}>
              {filteredOrders.map((kot) => {
                const timeElapsed = getTimeElapsed(kot.kotTime);
                const timerInfo = getTimerColor(timeElapsed);
                const typeInfo = getOrderTypeInfo(kot.orderType);
                const TypeIcon = typeInfo.icon;
                const isUpdating = updatingOrderId === kot.id;
                const isDeleting = deletingOrderId === kot.id;
                const itemCount = Array.isArray(kot.items) ? kot.items.length : 0;

                // Determine primary action based on order status (not selected tab)
                const statusConfig = STATUS_COLORS[kot.status] || STATUS_COLORS.pending;
                let actionButton = null;
                if (['pending', 'confirmed'].includes(kot.status)) {
                  actionButton = {
                    label: t('kot.startCooking'),
                    icon: FaPlay,
                    color: statusConfig.actionColor,
                    shadow: `${statusConfig.actionColor}40`,
                    onClick: () => startCooking(kot.kotId, kot.id)
                  };
                } else if (kot.status === 'preparing') {
                  actionButton = {
                    label: t('kot.markReady'),
                    icon: FaCheckCircle,
                    color: statusConfig.actionColor,
                    shadow: `${statusConfig.actionColor}40`,
                    onClick: () => markReady(kot.kotId, kot.id)
                  };
                } else if (kot.status === 'ready') {
                  actionButton = {
                    label: t('kot.doneBtnLabel'),
                    icon: FaCheck,
                    color: statusConfig.actionColor,
                    shadow: `${statusConfig.actionColor}40`,
                    onClick: () => markDone(kot.kotId, kot.id)
                  };
                }
                // Bar / Kitchen screen: "Done" clears the ticket from this screen only.
                if (activeStation !== 'all' && !['completed', 'served'].includes(kot.status)) {
                  actionButton = {
                    label: activeStall ? `${activeStall.name} done` : activeStation === 'bar' ? 'Bar done' : 'Kitchen done',
                    icon: FaCheck,
                    color: '#16a34a',
                    shadow: '#16a34a40',
                    onClick: () => (activeStall ? markStallDone(kot) : markStationDone(kot)),
                    screenOnly: true,
                  };
                }
                // View-only kitchen display: no buttons that change the order (clearing a ticket from a
                // Bar / Kitchen screen only hides it on this screen, so it stays).
                if (kdsMode && !kdsMode.canUpdateStatus && actionButton && !actionButton.screenOnly) actionButton = null;
                // Item ticks 'required': the final step (Done here / Bar done / Kitchen done) only once every
                // item on this ticket is ticked.
                if (actionButton && itemTicks === 'required' && !kot._isOffline && (actionButton.screenOnly || kot.status === 'ready')) {
                  const left = (Array.isArray(kot.items) ? kot.items : []).filter(i => !i.kdsReady).length;
                  if (left > 0) actionButton = { ...actionButton, locked: true, label: `Tick all items (${left} left)`, color: '#9ca3af', shadow: 'transparent', onClick: () => {} };
                }

                const isTransitioning = !!transitioning[kot.id];
                const transitionInfo = transitioning[kot.id];

                return (
                  <div
                    key={kot.id}
                    style={{
                      backgroundColor: 'white',
                      borderRadius: '16px',
                      overflow: 'hidden',
                      borderLeft: `4px solid ${statusConfig.border}`,
                      boxShadow: '0 1px 3px rgba(0,0,0,0.08), 0 4px 12px rgba(0,0,0,0.04)',
                      transition: 'all 0.3s ease',
                      position: 'relative',
                      display: 'flex',
                      flexDirection: 'column',
                      opacity: (isUpdating || isDeleting) ? 0.5 : isTransitioning ? 0.85 : 1,
                      transform: isTransitioning ? 'scale(0.97)' : 'scale(1)'
                    }}
                    onMouseEnter={(e) => {
                      if (!isUpdating && !isDeleting && !isTransitioning) {
                        e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.1), 0 8px 24px rgba(0,0,0,0.06)';
                        e.currentTarget.style.transform = 'translateY(-2px)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isTransitioning) {
                        e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.08), 0 4px 12px rgba(0,0,0,0.04)';
                        e.currentTarget.style.transform = 'scale(1)';
                      }
                    }}
                  >
                    {/* Updating overlay */}
                    {(isUpdating || isDeleting) && (
                      <div style={{
                        position: 'absolute', inset: 0, backgroundColor: 'rgba(255,255,255,0.7)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 5,
                        borderRadius: '16px'
                      }}>
                        <FaSpinner size={20} className="animate-spin" style={{ color: '#ef4444' }} />
                      </div>
                    )}

                    {/* Transition overlay — "Moving to Cooking/Ready/Done" */}
                    {isTransitioning && (() => {
                      const targetColor = (STATUS_COLORS[transitionInfo?.newStatus] || STATUS_COLORS.preparing).color;
                      return (
                        <div style={{
                          position: 'absolute', inset: 0,
                          background: `linear-gradient(135deg, ${targetColor}10, ${targetColor}20)`,
                          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', zIndex: 5,
                          borderRadius: '16px', backdropFilter: 'blur(2px)'
                        }}>
                          <FaCheckCircle size={24} style={{ color: targetColor, marginBottom: '6px' }} />
                          <span style={{ fontSize: '13px', fontWeight: '700', color: targetColor }}>
                            {t('kot.movedTo', { label: transitionInfo.label })}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Card Header */}
                    <div style={{
                      padding: '12px 16px',
                      background: `linear-gradient(135deg, ${statusConfig.bg}, white)`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderBottom: `1px solid ${statusConfig.border}20`
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {/* Status Badge */}
                        <span style={{
                          background: statusConfig.color,
                          color: 'white',
                          fontSize: '9px',
                          fontWeight: '700',
                          padding: '3px 7px',
                          borderRadius: '4px',
                          letterSpacing: '0.5px',
                          lineHeight: 1,
                        }}>
                          {statusConfig.label}
                        </span>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                          <span style={{
                            fontSize: '15px', fontWeight: '800', color: '#1f2937',
                            cursor: 'pointer', letterSpacing: '-0.3px'
                          }}
                            onClick={() => {
                              navigator.clipboard.writeText(orderDisplayNumber(kot));
                              setNotification({ show: true, type: 'success', message: t('kot.orderNumberCopied') });
                            }}
                            title={t('kot.clickToCopyOrderNumber')}
                          >
                            #{orderDisplayNumber(kot)}
                          </span>
                          <span style={{
                            fontSize: '9px', fontWeight: '500', color: '#9ca3af',
                            cursor: 'pointer', letterSpacing: '0.2px'
                          }}
                            onClick={() => {
                              navigator.clipboard.writeText(kot.id);
                              setNotification({ show: true, type: 'success', message: t('kot.orderIdCopied') });
                            }}
                            title={t('kot.clickToCopyOrderId')}
                          >
                            ID: {kot.id.slice(-6).toUpperCase()}
                          </span>
                        </div>

                        {kot.tableNumber && (
                          <span style={{
                            fontSize: '15px', fontWeight: '800', color: 'white', whiteSpace: 'nowrap',
                            backgroundColor: '#1f2937', padding: '3px 10px', borderRadius: '8px', lineHeight: 1.2
                          }}>
                            {t('kot.table')} {tableLabel(kot.tableNumber)}{kotChair(kot) ? ` · ${kotChair(kot)}` : ''}
                          </span>
                        )}

                        <span style={{
                          fontSize: '10px', fontWeight: '500', color: '#9ca3af',
                          display: 'flex', alignItems: 'center', gap: '3px'
                        }}>
                          <TypeIcon size={9} />
                          {typeInfo.label}
                        </span>

                        {kot.orderSource === 'customer_app' && (
                          <span style={{
                            fontSize: '9px', fontWeight: '600', color: '#ec4899',
                            backgroundColor: '#fce7f3', padding: '2px 6px', borderRadius: '8px'
                          }}>
                            {t('kot.app')}
                          </span>
                        )}

                        {(kot.source === 'whatsapp' || kot.origin === 'whatsapp') && (
                          <span style={{
                            fontSize: '9px', fontWeight: '600', color: '#15803d',
                            backgroundColor: '#dcfce7', padding: '2px 6px', borderRadius: '8px'
                          }}>
                            WhatsApp
                          </span>
                        )}

                        {kot._isOffline && (
                          <span style={{
                            fontSize: '9px', fontWeight: '600', color: '#d97706',
                            backgroundColor: '#fef3c7', padding: '2px 6px', borderRadius: '8px'
                          }}>
                            {t('kot.offlinePendingSync')}
                          </span>
                        )}
                      </div>

                      {/* Timer + View */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {kot.status === 'preparing' && timers[kot.id] != null && (
                          <div style={{
                            fontSize: '11px', fontWeight: '700', color: '#3b82f6',
                            backgroundColor: '#eff6ff', padding: '4px 8px', borderRadius: '8px',
                            display: 'flex', alignItems: 'center', gap: '3px'
                          }}>
                            <FaFire size={9} />
                            {formatCookingTime(timers[kot.id])}
                          </div>
                        )}

                        <div style={{
                          display: 'flex', alignItems: 'center', gap: '3px',
                          fontSize: '12px', fontWeight: '700', color: timerInfo.color,
                          ...(timerInfo.pulse ? { animation: 'pulse 1.5s infinite' } : {})
                        }}>
                          <FaClock size={10} />
                          {timeElapsed}m
                        </div>

                        <button
                          onClick={() => setSelectedKot(kot)}
                          style={{
                            padding: '5px',
                            borderRadius: '6px',
                            border: 'none',
                            backgroundColor: 'rgba(0,0,0,0.06)',
                            color: '#6b7280',
                            cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            transition: 'all 0.15s'
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#ef4444'; e.currentTarget.style.color = 'white'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(0,0,0,0.06)'; e.currentTarget.style.color = '#6b7280'; }}
                          title={t('kot.viewFullDetails')}
                        >
                          <FaEye size={11} />
                        </button>
                      </div>
                    </div>

                    {/* Guest name (QR / POS orders that have one) */}
                    {kotCustomerName(kot) && (
                      <div style={{
                        padding: '6px 16px 0', fontSize: '14px', fontWeight: '700', color: '#111827',
                        display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis'
                      }} title={kotCustomerName(kot)}>
                        <span style={{ fontSize: '10px', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{t('kot.customer')}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{kotCustomerName(kot)}</span>
                      </div>
                    )}

                    {/* Items */}
                    <div style={{ padding: '4px 16px 12px', flex: 1 }}>
                      <div style={{
                        fontSize: '10px', fontWeight: '600', color: '#b0b0b0',
                        textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '8px'
                      }}>
                        {t('kot.items', { count: itemCount })}
                      </div>
                      {itemTicks !== 'off' && !kot._isOffline && isClosedKot(kot) && (
                        <div style={{ fontSize: '11px', fontWeight: '600', color: '#6b7280', background: '#f3f4f6', borderRadius: '6px', padding: '4px 8px', marginBottom: '6px' }}>
                          {kot.status === 'cancelled' ? 'Order cancelled' : 'Bill closed'} — items can&apos;t be ticked now
                        </div>
                      )}

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        {(() => {
                          if (!Array.isArray(kot.items)) return null;
                          const hasUpdateHistory = kot.updateHistory && kot.updateHistory.length > 0;
                          const originalItems = hasUpdateHistory ? kot.items.filter(item => !item.isNew && !item.isUpdated) : kot.items;
                          const newItems = hasUpdateHistory ? kot.items.filter(item => item.isNew) : [];
                          const updatedItems = hasUpdateHistory ? kot.items.filter(item => item.isUpdated) : [];
                          const removedItems = hasUpdateHistory ? (kot.removedItems || []) : [];
                          const firstChangedItem = [...newItems, ...updatedItems][0];
                          const addedTime = (firstChangedItem?.addedAt || firstChangedItem?.updatedAt)
                            ? fmtTime(firstChangedItem.addedAt || firstChangedItem.updatedAt, 'en-IN', { hour: '2-digit', minute: '2-digit' })
                            : '';

                          const renderItem = (item, index, totalCount, options = {}) => {
                            const { isNewItem, isUpdatedItem, isRemovedItem, showDelta } = options;
                            // For updated items, show only the delta quantity (what was added/removed)
                            const displayQuantity = showDelta && item.quantityDelta != null
                              ? Math.abs(item.quantityDelta)
                              : item.quantity;
                            const isDeltaPositive = item.quantityDelta > 0;
                            const isDeltaNegative = item.quantityDelta < 0;

                            const tickable = itemTicks !== 'off' && !isRemovedItem && !kot._isOffline && item._idx != null;
                            const ticked = tickable && !!item.kdsReady;
                            const tickLocked = !canTick || isClosedKot(kot);
                            return (
                              <div key={index} style={{
                                display: 'flex', alignItems: 'flex-start', gap: '10px',
                                padding: '7px 0',
                                borderBottom: index < totalCount - 1 ? '1px solid #f3f4f6' : 'none',
                                opacity: isRemovedItem ? 0.7 : ticked ? 0.5 : 1,
                                textDecoration: (isRemovedItem || ticked) ? 'line-through' : 'none'
                              }}>
                                {tickable && (
                                  <button type="button" onClick={() => toggleItemReady(kot, item)} disabled={tickLocked}
                                    aria-label={ticked ? `Untick ${item.name}` : `Tick ${item.name} as made`}
                                    style={{ width: '24px', height: '24px', flexShrink: 0, borderRadius: '6px', marginTop: '-2px',
                                      border: ticked ? '2px solid #16a34a' : '2px solid #d1d5db', background: ticked ? '#16a34a' : 'white',
                                      color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                      cursor: tickLocked ? 'default' : 'pointer', opacity: tickLocked && !ticked ? 0.45 : 1, padding: 0 }}>
                                    {ticked && <FaCheck size={12} />}
                                  </button>
                                )}
                                <span style={{
                                  fontSize: '14px', fontWeight: '700',
                                  color: isRemovedItem ? '#ef4444' : isDeltaNegative ? '#f59e0b' : '#374151',
                                  minWidth: '26px', textAlign: 'right'
                                }}>
                                  {isRemovedItem ? item.previousQuantity : displayQuantity}×
                                </span>
                                <div style={{ flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '13px', fontWeight: '600', color: isRemovedItem ? '#ef4444' : '#1f2937' }}>
                                      {item.name}
                                    </span>
                                    {item.seat != null && (
                                      <span style={{ fontSize: '8px', fontWeight: '700', color: '#1d4ed8', backgroundColor: '#dbeafe', padding: '1px 4px', borderRadius: '3px' }}>
                                        {seatLabel(item.seat)}
                                      </span>
                                    )}
                                    {isNewItem && <span style={{ fontSize: '8px', fontWeight: '700', color: 'white', backgroundColor: '#22c55e', padding: '1px 4px', borderRadius: '3px' }}>{t('kot.new')}</span>}
                                    {isUpdatedItem && isDeltaPositive && (
                                      <span style={{ fontSize: '8px', fontWeight: '700', color: 'white', backgroundColor: '#22c55e', padding: '1px 4px', borderRadius: '3px' }}>+{item.quantityDelta} {t('kot.new')}</span>
                                    )}
                                    {isUpdatedItem && isDeltaNegative && (
                                      <span style={{ fontSize: '8px', fontWeight: '700', color: 'white', backgroundColor: '#f59e0b', padding: '1px 4px', borderRadius: '3px' }}>{item.quantityDelta}</span>
                                    )}
                                    {isRemovedItem && <span style={{ fontSize: '8px', fontWeight: '700', color: 'white', backgroundColor: '#ef4444', padding: '1px 4px', borderRadius: '3px' }}>VOID</span>}
                                    {item.spiceLevel && item.spiceLevel !== 'mild' && (
                                      <FaFire size={10} style={{ color: item.spiceLevel === 'hot' ? '#ef4444' : '#f59e0b' }} />
                                    )}
                                    {currentRestaurant?.posSettings?.showPriceOnKot && item.price != null && !isRemovedItem && (
                                      <span style={{ fontSize: '11px', fontWeight: '500', color: '#6b7280', marginLeft: 'auto' }}>
                                        {formatCurrency(item.price * (displayQuantity || 1))}
                                      </span>
                                    )}
                                  </div>
                                  {/* Variant + Toppings */}
                                  {(getVariantName(item) || getToppings(item).length > 0) && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '2px' }}>
                                      {getVariantName(item) && (
                                        <span style={{ fontSize: '10px', fontWeight: '600', color: '#c2410c', backgroundColor: '#fff7ed', border: '1px solid #fed7aa', padding: '1px 6px', borderRadius: '999px' }}>
                                          {getVariantName(item)}
                                        </span>
                                      )}
                                      {getToppings(item).map((c, idx) => (
                                        <span key={idx} style={{ fontSize: '10px', fontWeight: '600', color: '#065f46', backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', padding: '1px 6px', borderRadius: '999px' }}>
                                          {c.name || c}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {item.notes && (
                                    <div style={{ fontSize: '11px', color: '#f59e0b', fontWeight: '500', marginTop: '2px' }}>
                                      — {item.notes}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          };

                          return (
                            <>
                              {originalItems.map((item, index) => renderItem(item, index, originalItems.length))}
                              {/* Removed items section */}
                              {removedItems.length > 0 && hasUpdateHistory && (
                                <div style={{
                                  textAlign: 'center',
                                  padding: '6px 8px',
                                  margin: '4px 0',
                                  background: 'linear-gradient(90deg, transparent, #fee2e2, transparent)',
                                  borderTop: '1px dashed #ef4444',
                                  borderBottom: '1px dashed #ef4444',
                                  fontSize: '10px',
                                  fontWeight: '600',
                                  color: '#dc2626',
                                  letterSpacing: '0.5px',
                                }}>
                                  ✦ CANCELLED ITEMS ✦
                                </div>
                              )}
                              {removedItems.map((item, index) => renderItem(item, index, removedItems.length, { isRemovedItem: true }))}
                              {/* New/updated items section */}
                              {(newItems.length > 0 || updatedItems.length > 0) && hasUpdateHistory && (
                                <div style={{
                                  textAlign: 'center',
                                  padding: '6px 8px',
                                  margin: '4px 0',
                                  background: 'linear-gradient(90deg, transparent, #dcfce7, transparent)',
                                  borderTop: '1px dashed #22c55e',
                                  borderBottom: '1px dashed #22c55e',
                                  fontSize: '10px',
                                  fontWeight: '600',
                                  color: '#16a34a',
                                  letterSpacing: '0.5px',
                                }}>
                                  ✦ NEW ITEMS {addedTime ? `(${addedTime})` : ''} ✦
                                </div>
                              )}
                              {updatedItems.filter(item => item.quantityDelta > 0).map((item, index) => renderItem(item, index, updatedItems.filter(i => i.quantityDelta > 0).length, { isUpdatedItem: true, showDelta: true }))}
                              {newItems.map((item, index) => renderItem(item, index, newItems.length, { isNewItem: true }))}
                              {/* Items with reduced quantity — shown in cancelled section style */}
                              {updatedItems.filter(item => item.quantityDelta < 0).length > 0 && removedItems.length === 0 && (
                                <div style={{
                                  textAlign: 'center',
                                  padding: '6px 8px',
                                  margin: '4px 0',
                                  background: 'linear-gradient(90deg, transparent, #fef3c7, transparent)',
                                  borderTop: '1px dashed #f59e0b',
                                  borderBottom: '1px dashed #f59e0b',
                                  fontSize: '10px',
                                  fontWeight: '600',
                                  color: '#d97706',
                                  letterSpacing: '0.5px',
                                }}>
                                  ✦ REDUCED ITEMS ✦
                                </div>
                              )}
                              {updatedItems.filter(item => item.quantityDelta < 0).map((item, index) => {
                                const reducedItems = updatedItems.filter(i => i.quantityDelta < 0);
                                return renderItem(item, index, reducedItems.length, { isUpdatedItem: true, showDelta: true });
                              })}
                            </>
                          );
                        })()}
                      </div>

                      {/* Special Instructions */}
                      {kot.specialInstructions && (
                        <div style={{
                          marginTop: '8px', padding: '8px 10px',
                          backgroundColor: '#fffbeb', border: '1px solid #fde68a',
                          borderRadius: '8px', fontSize: '12px', color: '#92400e', fontWeight: '500'
                        }}>
                          <strong>{t('kot.note')}</strong> {kot.specialInstructions}
                        </div>
                      )}
                    </div>

                    {/* Action Footer */}
                    <div style={{
                      padding: '8px 16px 12px',
                      marginTop: 'auto',
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center'
                    }}>
                      {actionButton ? (
                          <button
                            onClick={actionButton.onClick}
                            disabled={isUpdating || actionButton.locked}
                            style={{
                              flex: 1,
                              backgroundColor: actionButton.color,
                              color: 'white',
                              padding: '10px 16px',
                              borderRadius: '10px',
                              fontWeight: '700',
                              fontSize: '13px',
                              border: 'none',
                              cursor: (isUpdating || actionButton.locked) ? 'not-allowed' : 'pointer',
                              transition: 'all 0.2s',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '8px',
                              boxShadow: `0 2px 8px ${actionButton.shadow}`,
                              letterSpacing: '0.5px'
                            }}
                          >
                            <actionButton.icon size={13} />
                            {actionButton.label}
                          </button>
                        ) : (
                          /* Done tab — View Details button instead */
                          <button
                            onClick={() => setSelectedKot(kot)}
                            style={{
                              flex: 1,
                              backgroundColor: '#f3f4f6',
                              color: '#374151',
                              padding: '10px 16px',
                              borderRadius: '10px',
                              fontWeight: '600',
                              fontSize: '13px',
                              border: 'none',
                              cursor: 'pointer',
                              transition: 'all 0.2s',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '8px'
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#e5e7eb'; }}
                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#f3f4f6'; }}
                          >
                            <FaEye size={12} />
                            {t('kot.viewDetails')}
                          </button>
                        )}

                        {/* 3-dot overflow menu */}
                        <div style={{ position: 'relative' }}>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(openMenuId === kot.id ? null : kot.id);
                            }}
                            style={{
                              padding: '10px 8px',
                              borderRadius: '10px',
                              border: '1px solid #e5e7eb',
                              backgroundColor: 'white',
                              color: '#6b7280',
                              cursor: 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center'
                            }}
                          >
                            <FaEllipsisV size={13} />
                          </button>

                          {openMenuId === kot.id && (
                            <div style={{
                              position: 'absolute',
                              bottom: '100%',
                              right: 0,
                              marginBottom: '4px',
                              backgroundColor: 'white',
                              borderRadius: '10px',
                              border: '1px solid #e5e7eb',
                              boxShadow: '0 10px 25px rgba(0,0,0,0.12)',
                              zIndex: 20,
                              minWidth: '160px',
                              overflow: 'hidden'
                            }}>
                              <button
                                onClick={(e) => { e.stopPropagation(); setSelectedKot(kot); setOpenMenuId(null); }}
                                style={{
                                  width: '100%', padding: '10px 14px', border: 'none', backgroundColor: 'white',
                                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
                                  fontSize: '13px', color: '#374151', fontWeight: '500'
                                }}
                                onMouseEnter={(e) => e.target.style.backgroundColor = '#f9fafb'}
                                onMouseLeave={(e) => e.target.style.backgroundColor = 'white'}
                              >
                                <FaEye size={12} /> {t('kot.viewDetails')}
                              </button>
                              <button
                                onClick={(e) => { e.stopPropagation(); printKot(kot); setOpenMenuId(null); }}
                                style={{
                                  width: '100%', padding: '10px 14px', border: 'none', backgroundColor: 'white',
                                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
                                  fontSize: '13px', color: '#374151', fontWeight: '500'
                                }}
                                onMouseEnter={(e) => e.target.style.backgroundColor = '#f9fafb'}
                                onMouseLeave={(e) => e.target.style.backgroundColor = 'white'}
                              >
                                <FaPrint size={12} /> {t('kot.printKOT')}
                              </button>
                              {!kdsMode && kot.status !== 'completed' && kot.status !== 'cancelled' && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); cancelOrder(kot.kotId, kot.id); setOpenMenuId(null); }}
                                  style={{
                                    width: '100%', padding: '10px 14px', border: 'none', backgroundColor: 'white',
                                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
                                    fontSize: '13px', color: '#f59e0b', fontWeight: '500',
                                    borderTop: '1px solid #f3f4f6'
                                  }}
                                  onMouseEnter={(e) => e.target.style.backgroundColor = '#fffbeb'}
                                  onMouseLeave={(e) => e.target.style.backgroundColor = 'white'}
                                >
                                  <FaTimesCircle size={12} /> Cancel
                                </button>
                              )}
                              {(userRole === 'admin' || userRole === 'owner') && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); openDeleteModal(kot.id, kot.kotId); }}
                                  style={{
                                    width: '100%', padding: '10px 14px', border: 'none', backgroundColor: 'white',
                                    cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
                                    fontSize: '13px', color: '#dc2626', fontWeight: '500',
                                    borderTop: '1px solid #f3f4f6'
                                  }}
                                  onMouseEnter={(e) => e.target.style.backgroundColor = '#fef2f2'}
                                  onMouseLeave={(e) => e.target.style.backgroundColor = 'white'}
                                >
                                  <FaTrash size={12} /> Delete
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* ─── Empty State ─── */
            <div style={{
              textAlign: 'center', padding: '60px 20px',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              height: '100%'
            }}>
              <div style={{
                width: '80px', height: '80px', backgroundColor: '#f3f4f6', borderRadius: '50%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                margin: '0 auto 20px auto'
              }}>
                <GiChefToque size={36} style={{ color: '#9ca3af' }} />
              </div>
              <h3 style={{ fontSize: '20px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>
                {selectedTab === 'all' ? 'No active orders' : t('kot.noOrders', { tab: currentTab.label })}
              </h3>
              <p style={{ fontSize: '14px', color: '#9ca3af', marginBottom: '20px', maxWidth: '320px' }}>
                {(selectedTab === 'all' || selectedTab === 'new') && t('kot.newOrdersWillAppear')}
                {selectedTab === 'cooking' && t('kot.startCookingFromNew')}
                {selectedTab === 'ready' && t('kot.ordersAppearWhenDone')}
                {selectedTab === 'done' && t('kot.completedOrdersShow')}
              </p>
              {selectedTab !== 'new' && selectedTab !== 'all' && (
                <button
                  onClick={() => setSelectedTab('all')}
                  style={{
                    padding: '10px 24px', backgroundColor: '#ef4444', color: 'white',
                    border: 'none', borderRadius: '10px', fontWeight: '600',
                    fontSize: '13px', cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(239, 68, 68, 0.3)'
                  }}
                >
                  View All Orders
                </button>
              )}
            </div>
          )}
        </div>


        {/* ─── Bar / Kitchen setup (owner / manager) ─── */}
        {stationSetup && (
          <div onClick={() => !stationSaving && setStationSetup(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 16, width: '100%', maxWidth: 520, maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ padding: '18px 20px 10px' }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>Bar &amp; Kitchen screens</div>
                <div style={{ fontSize: 13, color: '#6b7280', marginTop: 4, lineHeight: 1.45 }}>
                  Tick the categories made at the <b>bar</b>. Then on each machine open this page and pick <b>Bar</b> or <b>Kitchen</b> at the top — the bar screen shows only these items, the kitchen screen everything else. Printing and order routing don&apos;t change. Untick all to turn it off.
                </div>
              </div>
              <div style={{ padding: '6px 20px', overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {!menuCatOf && <div style={{ fontSize: 13, color: '#9ca3af', padding: '8px 0' }}>Loading categories…</div>}
                {menuCats.map((c) => {
                  const on = stationSetup.includes(c.value);
                  return (
                    <button key={c.value} onClick={() => setStationSetup(on ? stationSetup.filter(x => x !== c.value) : [...stationSetup, c.value])}
                      style={{ padding: '7px 12px', borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: 'pointer', border: on ? '2px solid #7c3aed' : '1px solid #d1d5db', background: on ? '#f5f3ff' : 'white', color: on ? '#5b21b6' : '#374151', textTransform: 'capitalize' }}>
                      {on ? '✓ ' : ''}{c.label}
                    </button>
                  );
                })}
              </div>
              <div style={{ padding: '12px 20px 4px', borderTop: '1px solid #f3f4f6' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#111827' }}>Tick items as they are made</div>
                <div style={{ fontSize: 12, color: '#6b7280', margin: '3px 0 8px', lineHeight: 1.4 }}>A tick box on each item on every kitchen / bar screen.{' '}<b>Required</b>: Done / Bar done / Kitchen done only once every item on the ticket is ticked.</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[['off', 'Off'], ['on', 'On'], ['required', 'Required before Done']].map(([k, label]) => {
                    const cur = ticksDraft || stationCfg?.itemTicks || 'off';
                    return (
                      <button key={k} type="button" onClick={() => setTicksDraft(k)}
                        style={{ padding: '7px 12px', borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: 'pointer', border: cur === k ? '2px solid #16a34a' : '1px solid #d1d5db', background: cur === k ? '#f0fdf4' : 'white', color: cur === k ? '#166534' : '#374151' }}>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ padding: '14px 20px', borderTop: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: '#6b7280' }}>{stationSetup.length} bar categor{stationSetup.length === 1 ? 'y' : 'ies'}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => { setStationSetup(null); setTicksDraft(null); }} disabled={stationSaving} style={{ padding: '9px 14px', borderRadius: 9, border: '1px solid #e5e7eb', background: 'white', cursor: 'pointer', fontSize: 13 }}>Cancel</button>
                  <button onClick={saveStations} disabled={stationSaving} style={{ padding: '9px 16px', borderRadius: 9, border: 'none', background: '#111827', color: 'white', cursor: 'pointer', fontSize: 13, fontWeight: 600, opacity: stationSaving ? 0.7 : 1 }}>{stationSaving ? 'Saving…' : 'Save'}</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ─── Undo Toast ─── */}
        {undoToast && (
          <div style={{
            position: 'fixed',
            bottom: '24px',
            left: '50%',
            transform: 'translateX(-50%)',
            backgroundColor: '#1f2937',
            color: 'white',
            padding: '12px 20px',
            borderRadius: '12px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.2)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            zIndex: 100,
            animation: 'slideUp 0.3s ease-out',
            fontSize: '14px',
            fontWeight: '500'
          }}>
            <span>{t('kot.markedDone', { id: undoToast.orderId.slice(-6).toUpperCase() })}</span>
            <button
              onClick={undoMarkDone}
              style={{
                padding: '6px 16px',
                backgroundColor: '#ef4444',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '700',
                fontSize: '13px',
                cursor: 'pointer'
              }}
            >
              {t('kot.undo')}
            </button>
          </div>
        )}
      </div>

      {/* ─── Detail Modal ─── */}
      {selectedKot && (
        <div
          style={{
            position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: isClient && isMobile ? 'flex-end' : 'center',
            justifyContent: 'center',
            zIndex: 50,
            padding: isClient && isMobile ? '0' : '16px'
          }}
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedKot(null); }}
        >
          <div style={{
            backgroundColor: 'white',
            borderRadius: isClient && isMobile ? '20px 20px 0 0' : '20px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            width: '100%',
            maxWidth: isClient && isMobile ? '100%' : '700px',
            maxHeight: isClient && isMobile ? '85vh' : '90vh',
            overflowY: 'auto',
            border: '1px solid #e5e7eb'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '20px 24px',
              borderBottom: '1px solid #e5e7eb',
              background: 'linear-gradient(135deg, #fef2f2, #fff1f2)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    width: '40px', height: '40px',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    borderRadius: '12px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                  }}>
                    <GiChefToque color="white" size={18} />
                  </div>
                  <div>
                    <h2 style={{ fontSize: '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>
                      Order #{orderDisplayNumber(selectedKot)}
                    </h2>
                    <p style={{ fontSize: '12px', color: '#6b7280', margin: 0 }}>
                      ID: {selectedKot.id.slice(-6).toUpperCase()} · {getOrderTypeInfo(selectedKot.orderType).label}
                      {selectedKot.tableNumber && ` · ${t('kot.table')} ${tableLabel(selectedKot.tableNumber)}`}
                      {selectedKot.waiterName && ` · ${selectedKot.waiterName}`}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedKot(null)}
                  style={{
                    width: '32px', height: '32px', borderRadius: '8px',
                    border: '1px solid #e5e7eb', backgroundColor: 'white',
                    cursor: 'pointer', fontSize: '18px', color: '#6b7280',
                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                  }}
                >
                  ×
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '20px 24px' }}>
              {/* Info Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: isClient && isMobile ? '1fr 1fr' : 'repeat(4, 1fr)',
                gap: '12px',
                marginBottom: '20px'
              }}>
                {[
                  { label: t('kot.orderTime'), value: formatTime(selectedKot.orderTime) },
                  { label: t('kot.kotTime'), value: formatTime(selectedKot.kotTime) },
                  { label: t('kot.elapsed'), value: `${getTimeElapsed(selectedKot.kotTime)}m` },
                  { label: t('kot.customer'), value: kotCustomerName(selectedKot) || selectedKot.customerName || '—' }
                ].map((info, i) => (
                  <div key={i} style={{
                    padding: '10px 12px', backgroundColor: '#f9fafb',
                    borderRadius: '10px', border: '1px solid #f3f4f6'
                  }}>
                    <div style={{ fontSize: '10px', fontWeight: '600', color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '4px' }}>
                      {info.label}
                    </div>
                    <div style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937' }}>
                      {info.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Items */}
              <div style={{ marginBottom: '20px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '10px' }}>
                  {t('kot.itemsCount', { count: Array.isArray(selectedKot.items) ? selectedKot.items.length : 0 })}
                </h3>
                {Array.isArray(selectedKot.items) && selectedKot.items.map((item, index) => (
                  <div key={index} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '12px', backgroundColor: '#f9fafb', borderRadius: '10px',
                    marginBottom: '8px', border: '1px solid #f3f4f6'
                  }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                        <span style={{
                          fontWeight: '700', fontSize: '14px', color: '#ef4444',
                          backgroundColor: '#fef2f2', padding: '2px 8px', borderRadius: '6px'
                        }}>
                          {item.quantity}×
                        </span>
                        <span style={{ fontWeight: '600', color: '#1f2937', fontSize: '14px' }}>{item.name}</span>
                        {item.seat != null && (
                          <span style={{ fontSize: '10px', fontWeight: '700', color: '#1d4ed8', backgroundColor: '#dbeafe', padding: '2px 6px', borderRadius: '4px' }}>
                            {seatLabel(item.seat)}
                          </span>
                        )}
                        {item.category && (
                          <span style={{ fontSize: '10px', color: '#6b7280', backgroundColor: '#e5e7eb', padding: '2px 6px', borderRadius: '4px', textTransform: 'uppercase' }}>
                            {item.category}
                          </span>
                        )}
                      </div>
                      {(getVariantName(item) || getToppings(item).length > 0) && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '4px' }}>
                          {getVariantName(item) && (
                            <span style={{ fontSize: '10px', fontWeight: '600', color: '#c2410c', backgroundColor: '#fff7ed', border: '1px solid #fed7aa', padding: '2px 6px', borderRadius: '999px' }}>
                              {getVariantName(item)}
                            </span>
                          )}
                          {getToppings(item).map((c, idx) => (
                            <span key={idx} style={{ fontSize: '10px', fontWeight: '600', color: '#065f46', backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', padding: '2px 6px', borderRadius: '999px' }}>
                              {c.name || c}
                            </span>
                          ))}
                        </div>
                      )}
                      {item.notes && (
                        <p style={{ fontSize: '12px', color: '#f59e0b', fontWeight: '500', margin: 0 }}>— {item.notes}</p>
                      )}
                    </div>
                    {item.estimatedTime && (
                      <div style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280' }}>
                        {item.estimatedTime}m
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {selectedKot.specialInstructions && (
                <div style={{
                  backgroundColor: '#fffbeb', border: '1px solid #fde68a',
                  padding: '14px', borderRadius: '10px', marginBottom: '20px'
                }}>
                  <p style={{ fontSize: '13px', color: '#92400e', margin: 0, fontWeight: '500' }}>
                    <strong>{t('kot.specialInstructions')}</strong> {selectedKot.specialInstructions}
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div style={{
              padding: '16px 24px',
              borderTop: '1px solid #f3f4f6',
              display: 'flex', gap: '10px'
            }}>
              <button
                onClick={() => setSelectedKot(null)}
                style={{
                  flex: 1, padding: '11px', borderRadius: '10px',
                  border: '1px solid #e5e7eb', backgroundColor: 'white',
                  color: '#374151', fontWeight: '600', fontSize: '14px', cursor: 'pointer'
                }}
              >
                {t('kot.close')}
              </button>
              <button
                onClick={() => printKot(selectedKot)}
                style={{
                  flex: 1, padding: '11px', borderRadius: '10px',
                  border: 'none', background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                  color: 'white', fontWeight: '600', fontSize: '14px', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                  boxShadow: '0 2px 8px rgba(239, 68, 68, 0.3)'
                }}
              >
                <FaPrint size={13} />
                {t('kot.printKOT')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Delete Modal ─── */}
      {deleteModal.show && (
        <div
          style={{
            position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: isClient && isMobile ? 'flex-end' : 'center',
            justifyContent: 'center',
            zIndex: 60,
            padding: isClient && isMobile ? '0' : '16px'
          }}
          onClick={(e) => { if (e.target === e.currentTarget) closeDeleteModal(); }}
        >
          <div style={{
            backgroundColor: 'white',
            borderRadius: isClient && isMobile ? '20px 20px 0 0' : '16px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            width: '100%', maxWidth: '420px', overflow: 'hidden'
          }}>
            <div style={{
              padding: '20px 24px 16px',
              borderBottom: '1px solid #fee2e2',
              background: 'linear-gradient(135deg, #fef2f2, #fee2e2)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '40px', height: '40px', backgroundColor: '#dc2626',
                  borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}>
                  <FaTrash color="white" size={16} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#991b1b' }}>{t('kot.deleteOrder')}</h3>
                  <p style={{ margin: 0, fontSize: '13px', color: '#b91c1c', marginTop: '2px' }}>{t('kot.cannotBeUndone')}</p>
                </div>
              </div>
            </div>

            <div style={{ padding: '20px 24px' }}>
              <p style={{ margin: '0 0 16px', fontSize: '14px', color: '#4b5563', lineHeight: '1.5' }}>
                {t('kot.deleteOrderConfirm', { id: deleteModal.orderId?.slice(-6)?.toUpperCase() })}
              </p>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                  {t('kot.reason')} <span style={{ color: '#9ca3af', fontWeight: '400' }}>{t('kot.optional')}</span>
                </label>
                <textarea
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="e.g. Customer changed mind, duplicate..."
                  rows={3}
                  style={{
                    width: '100%', padding: '10px 12px', border: '1px solid #d1d5db',
                    borderRadius: '8px', fontSize: '14px', color: '#1f2937',
                    resize: 'vertical', outline: 'none', boxSizing: 'border-box'
                  }}
                  onFocus={(e) => { e.target.style.borderColor = '#f87171'; }}
                  onBlur={(e) => { e.target.style.borderColor = '#d1d5db'; }}
                  autoFocus
                />
              </div>
            </div>

            <div style={{
              padding: '16px 24px', borderTop: '1px solid #f3f4f6',
              display: 'flex', gap: '12px', justifyContent: 'flex-end'
            }}>
              <button
                onClick={closeDeleteModal}
                style={{
                  padding: '10px 20px', borderRadius: '8px',
                  border: '1px solid #d1d5db', backgroundColor: 'white',
                  color: '#374151', fontSize: '14px', fontWeight: '600', cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteOrder}
                style={{
                  padding: '10px 20px', borderRadius: '8px', border: 'none',
                  backgroundColor: '#dc2626', color: 'white', fontSize: '14px',
                  fontWeight: '600', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: '6px'
                }}
              >
                <FaTrash size={12} />
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notification */}
      <Notification
        show={notification.show}
        type={notification.type}
        title={notification.title}
        message={notification.message}
        onClose={() => setNotification({ show: false })}
      />

      {/* ─── CSS Animations ─── */}
      <style jsx>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.6; }
        }
        @keyframes loadingSlide {
          0% { left: -40%; }
          100% { left: 100%; }
        }
        @keyframes shimmer {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
        @keyframes slideUp {
          from { opacity: 0; transform: translate(-50%, 20px); }
          to { opacity: 1; transform: translate(-50%, 0); }
        }
        .animate-spin {
          animation: spin 1s linear infinite;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};

export default KitchenOrderTicket;
