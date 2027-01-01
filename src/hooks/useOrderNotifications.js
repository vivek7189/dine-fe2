'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { orderDisplayNumber } from '../utils/orderNumber';
import { usePathname } from 'next/navigation';
// import Pusher from 'pusher-js'; // COMMENTED OUT — replaced by Firebase RTDB
import { ref, onChildAdded, off, query, orderByChild, startAt } from 'firebase/database';
import { subscribeRestaurantEvents } from '../lib/realtimeSubscribe';
import { isLocalServerMode } from '../lib/localServer';
import { database } from '../../firebase';

const STORAGE_KEY = 'orderNotifications';
const SOUND_KEY = 'orderNotifSound';
const MAX_NOTIFICATIONS = 50;

// ─── Sound Helper (Web Audio API) — 3-tone ascending chime ───
const playOrderSound = () => {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    gain.gain.value = 0.18;

    // Three-tone ascending: C5 → E5 → G5
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start(ctx.currentTime + i * 0.15);
      osc.stop(ctx.currentTime + i * 0.15 + 0.14);
    });

    setTimeout(() => ctx.close(), 1500);
  } catch (e) {
    // Audio not supported
  }
};

// Load notifications from localStorage
const loadNotifications = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
};

// Save notifications to localStorage
const saveNotifications = (notifications) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications.slice(0, MAX_NOTIFICATIONS)));
  } catch {}
};

// Which alert a new order gets → { skip, orderType, isWhatsApp }.
// Online orders (public QR page + dine-app/crave) come through with an orderSource tag, or a
// 'dine_in' (underscore) orderType from the public endpoint: they always notify (staff aren't at the
// counter for these) and show the "Online" badge. WhatsApp orders (orderSource 'whatsapp') do the
// same with a "WhatsApp" badge, but follow their own setting: whatsappAlerts 'off' → no alert.
// Everything else follows notificationOrderTypes when it is set.
export function classifyOrderAlert(orderData, notificationOrderTypes, whatsappAlerts = 'sound') {
  const rawType = orderData.orderType || 'dine-in';
  const isWhatsApp = /whatsapp/i.test(String(orderData.orderSource || ''));
  if (isWhatsApp && whatsappAlerts === 'off') return { skip: true, orderType: 'whatsapp', isWhatsApp };
  const isOnline = isWhatsApp || /online|crave|kiosk/i.test(String(orderData.orderSource || '')) || rawType === 'dine_in';
  const orderType = isWhatsApp ? 'whatsapp' : (isOnline ? 'online' : rawType);
  if (!isOnline && notificationOrderTypes && notificationOrderTypes.length > 0 && !notificationOrderTypes.includes(orderType)) {
    return { skip: true, orderType, isWhatsApp };
  }
  return { skip: false, orderType, isWhatsApp };
}

// whatsappAlerts (restaurant orderSettings.whatsappOrderAlerts): 'sound' (default) popup + sound,
// 'silent' popup only, 'off' nothing. WhatsApp orders are told apart by orderSource 'whatsapp'.
export function useOrderNotifications(restaurantId, notificationOrderTypes = null, whatsappAlerts = 'sound') {
  const [notifications, setNotifications] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const pathname = usePathname();
  const soundEnabledRef = useRef(true);
  const pathnameRef = useRef(pathname);

  // Keep refs in sync
  useEffect(() => { pathnameRef.current = pathname; }, [pathname]);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);

  // Load initial state
  useEffect(() => {
    setNotifications(loadNotifications());
    const savedSound = localStorage.getItem(SOUND_KEY);
    if (savedSound !== null) {
      const enabled = savedSound !== 'false';
      setSoundEnabled(enabled);
      soundEnabledRef.current = enabled;
    }
  }, []);

  const unreadCount = notifications.filter(n => !n.read).length;

  const addNotification = useCallback((orderData) => {
    const decision = classifyOrderAlert(orderData, notificationOrderTypes, whatsappAlerts);
    if (decision.skip) return;
    const { orderType, isWhatsApp } = decision;

    const notification = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      orderId: orderData.id || orderData.orderId,
      dailyOrderId: orderData.dailyOrderId || orderData.orderNumber,
      orderNumberDisplay: orderData.orderNumberDisplay || null,
      orderType,
      customerName: orderData.customerName || orderData.customer?.name || '',
      customerPhone: orderData.customerPhone || orderData.customer?.phone || '',
      itemsCount: orderData.itemsCount || orderData.items?.length || 0,
      tableNumber: orderData.tableNumber || '',
      totalAmount: orderData.totalAmount || orderData.finalAmount || 0,
      // QR order approval: the customer order is waiting for Approve / Reject.
      needsApproval: orderData.status === 'awaiting_approval',
      // Customer added more items to their running table order (QR) — not a new order.
      isAddition: orderData.isAddition === true,
      timestamp: Date.now(),
      read: false,
    };

    setNotifications(prev => {
      const updated = [notification, ...prev].slice(0, MAX_NOTIFICATIONS);
      saveNotifications(updated);
      return updated;
    });

    // Add toast
    setToasts(prev => {
      const newToasts = [notification, ...prev].slice(0, 3);
      return newToasts;
    });

    // Play sound (skip on KOT page — it has its own)
    if (soundEnabledRef.current && pathnameRef.current !== '/kot' && !(isWhatsApp && whatsappAlerts === 'silent')) {
      playOrderSound();
    }
  }, [notificationOrderTypes, whatsappAlerts]);

  // A guest paid online on the QR page but the order could not be placed (it was refunded, or needs a
  // refund). Always shown — it is about money — and its toast stays until closed.
  const addPaymentIssue = useCallback((data) => {
    const pi = data.paymentIssue || {};
    const notification = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      orderId: data.orderId || null,
      dailyOrderId: null,
      orderNumberDisplay: null,
      orderType: 'online',
      customerName: pi.customerName || '',
      itemsCount: Number(pi.itemsCount) || 0,
      tableNumber: data.tableNumber || '',
      totalAmount: Number(pi.amount) || Number(data.totalAmount) || 0,
      paymentIssue: { amount: Number(pi.amount) || 0, refundStatus: pi.refundStatus || 'refund_needed', reason: pi.reason || '' },
      timestamp: Date.now(),
      read: false,
    };
    setNotifications(prev => {
      const updated = [notification, ...prev].slice(0, MAX_NOTIFICATIONS);
      saveNotifications(updated);
      return updated;
    });
    setToasts(prev => [notification, ...prev].slice(0, 3));
    if (soundEnabledRef.current) playOrderSound();
  }, []);

  const markAsRead = useCallback((notificationId) => {
    setNotifications(prev => {
      const updated = prev.map(n => n.id === notificationId ? { ...n, read: true } : n);
      saveNotifications(updated);
      return updated;
    });
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications(prev => {
      const updated = prev.map(n => ({ ...n, read: true }));
      saveNotifications(updated);
      return updated;
    });
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
    saveNotifications([]);
  }, []);

  const dismissToast = useCallback((toastId) => {
    setToasts(prev => prev.filter(t => t.id !== toastId));
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled(prev => {
      const next = !prev;
      localStorage.setItem(SOUND_KEY, String(next));
      soundEnabledRef.current = next;
      return next;
    });
  }, []);

  // Auto-dismiss toasts after 8 seconds (oldest first). Payment-issue toasts stay until closed.
  useEffect(() => {
    if (!toasts.some(t => !t.paymentIssue)) return;
    const timer = setTimeout(() => {
      setToasts(prev => {
        let idx = -1;
        for (let i = prev.length - 1; i >= 0; i--) { if (!prev[i].paymentIssue) { idx = i; break; } }
        return idx === -1 ? prev : prev.filter((_, k) => k !== idx);
      });
    }, 8000);
    return () => clearTimeout(timer);
  }, [toasts]);

  // ─── Real-time order events (LAN socket offline, Firebase RTDB in cloud) ───
  useEffect(() => {
    if (!restaurantId) return;
    if (!isLocalServerMode() && !database) return;

    console.log(`🔔 OrderNotifications: Subscribed to ${restaurantId}/orders`);

    const processEvent = (data) => {
      // Paid online but not placed (backend qrPayRescue) — a cancelled-order event carrying paymentIssue.
      if (data && data.type === 'order-status-updated' && data.paymentIssue) {
        if (data.ts && Date.now() - data.ts > 10 * 60 * 1000) return;
        addPaymentIssue(data);
        return;
      }
      // A QR customer adding items to their running order arrives as an order UPDATE (same order);
      // it alerts like a new order. Every other update stays silent, as before.
      const isQrAddition = !!data && data.type === 'order-updated' && data.merged === true && data.approvedReplay !== true;
      if (data && (data.type === 'order-created' || isQrAddition)) {
        // Skip stale events (> 2 min old) to prevent notification floods
        // after a real-time reconnect from a network drop.
        const eventAge = data.ts ? Date.now() - data.ts : 0;
        if (eventAge > 2 * 60 * 1000) {
          console.log(`🔔 OrderNotifications: Skipping stale order event (${Math.round(eventAge / 1000)}s old)`);
          return;
        }
        // Inside the DineOpen phone app, the app shows its own WhatsApp-order banner + ring (it sets
        // this flag only for logins that get it) → skip ours so the phone doesn't alert twice.
        if (/whatsapp/i.test(String(data.orderSource || '')) && typeof window !== 'undefined' && window.__DINEOPEN_NATIVE_WA_ALERTS__ === true) return;
        console.log(`🔔 OrderNotifications: ${isQrAddition ? 'Items added to order' : 'New order received'}`, data);
        addNotification(isQrAddition ? { ...data, isAddition: true, itemsCount: data.addedItemsCount } : data);
      }
    };

    const unsub = subscribeRestaurantEvents(restaurantId, 'orders', processEvent);

    return () => {
      console.log(`🔔 OrderNotifications: Unsubscribing`);
      unsub();
    };
  }, [restaurantId, addNotification, addPaymentIssue]);

  // ─── FCM Web Push (background notifications) ───
  useEffect(() => {
    if (!restaurantId) return;
    // Delay FCM init to avoid blocking initial render
    const timer = setTimeout(() => {
      import('../lib/fcmWeb').then(({ initFCM, isFCMSupported }) => {
        if (isFCMSupported()) {
          initFCM(restaurantId).then(result => {
            if (result.success) {
              console.log('🔔 FCM Web Push: Registered successfully');
            } else if (result.error !== 'permission-denied') {
              console.warn('🔔 FCM Web Push:', result.error);
            }
          });
        }
      }).catch(() => {});
    }, 5000);
    return () => clearTimeout(timer);
  }, [restaurantId]);

  return {
    notifications,
    unreadCount,
    toasts,
    soundEnabled,
    markAsRead,
    markAllRead,
    clearAll,
    dismissToast,
    toggleSound,
  };
}
