'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import Sidebar from '../../components/Sidebar';
import { DineAIProvider } from '../../contexts/DineAIContext';
import { CurrencyProvider } from '../../contexts/CurrencyContext';
import { TerminalLockProvider } from '../../contexts/TerminalLockContext';
import DineAIButton from '../../components/dineai/DineAIButton';
import BulkMenuUpload from '../../components/BulkMenuUpload';
import OrderNotificationBell from '../../components/OrderNotificationBell';
import OrderNotificationToast from '../../components/OrderNotificationToast';
import QrApprovalPanel from '../../components/QrApprovalPanel';
import { useIdlePrefetch } from '../../hooks/useIdlePrefetch';
import { useAutoPrint } from '../../hooks/useAutoPrint';
import useRealtimeConnection from '../../hooks/useRealtimeConnection';
import useRemoteTerminal from '../../hooks/useRemoteTerminal';
import { useOrderNotifications } from '../../hooks/useOrderNotifications';
import PrintEventToast from '../../components/PrintEventToast';
import SyncStatus from '../../components/SyncStatus';
import SyncStatusDot from '../../components/SyncStatusDot';
// Local-first: no online/offline routing switch. A read-only SyncStatusDot floats top-right.
import OfflineFallback from '../../components/OfflineFallback';
import AccountNoticeGate from '../../components/AccountNoticeGate';
import { TrialEndedBar } from '../../components/TrialNotice';
import StaffAccessGate from '../../components/StaffAccessGate';
import { useKraRetryQueue } from '../../hooks/useKraRetryQueue';
import { KraStatusContext } from '../../contexts/KraStatusContext';
import { isWeb, isTauri, isElectron } from '../../utils/platform';
import { isAutoUpdateEnabled, checkForUpdates, restartApp } from '../../utils/autoUpdater';
import apiClient from '../../lib/api';
import { preferLoopbackIfLocal } from '../../lib/localServer';
import { reconnectLan } from '../../lib/lanRealtime';
import { initPrintDiagnostics } from '../../lib/printDiagnostics';
import { canAccessRoute } from '../../lib/pageAccessConfig';
import { rolesAllowsPath } from '../../lib/rolesRouteMap';
import ManagerPinPrompt from '../../components/ManagerPinPrompt';
import { FaCloudUploadAlt, FaArrowRight, FaUtensils, FaSyncAlt } from 'react-icons/fa';
import { readTablesFocus, TABLES_FOCUS_EVENT } from '../../hooks/useTableCardSize';
import { DineBotProvider } from '../../components/DineBotProvider';
import { takePendingCode } from '../../lib/screens';

// One rule shared with Sidebar / Home tiles (lib/pageAccessConfig.canAccessRoute).
const checkRouteAccess = canAccessRoute;

function DashboardLayoutContent({ children }) {
  const [isMobile, setIsMobile] = useState(false);
  const isMobileEmbed = isMobile && typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__;
  const [selectedRestaurantId, setSelectedRestaurantId] = useState(null);
  // Selected restaurant (for the terminal-lock config + name). Read from the same
  // localStorage the rest of the app uses; refresh on restaurant switch.
  const [lockRestaurant, setLockRestaurant] = useState(null);
  useEffect(() => {
    const read = () => { try { setLockRestaurant(JSON.parse(localStorage.getItem('selectedRestaurant') || 'null')); } catch { setLockRestaurant(null); } };
    read();
    window.addEventListener('restaurantChanged', read);
    return () => window.removeEventListener('restaurantChanged', read);
  }, []);

  // App-version telemetry: report which build this user + terminal is running. Low-frequency
  // (once on open + every ~6h) so already-logged-in tills are captured without per-request cost.
  // Native app only; no-op on web. Fire-and-forget.
  useEffect(() => {
    try { apiClient.reportAppVersion?.(); } catch (_) {}
    const id = setInterval(() => { try { apiClient.reportAppVersion?.(); } catch (_) {} }, 6 * 60 * 60 * 1000);
    return () => clearInterval(id);
  }, []);
  // KRA eTIMS auto-retry: while the POS is open, re-drive any sales the VSCU couldn't sign
  // (store-and-forward). No-op unless Kenya + eTIMS + desktop. Drives the health banner below.
  const kra = useKraRetryQueue(lockRestaurant, selectedRestaurantId, apiClient);

  // Connectivity-based routing (online → cloud, offline → local server) is handled by the
  // <OfflineFallback/> reconciler below — it probes the real cloud and pins/unpins accordingly.

  const [notificationOrderTypes, setNotificationOrderTypes] = useState(null);
  // New WhatsApp order alert on the POS (WhatsApp Ordering page): 'sound' | 'silent' | 'off'.
  const [whatsappAlerts, setWhatsappAlerts] = useState('sound');
  useEffect(() => {
    const onChange = (e) => setWhatsappAlerts(['silent', 'off'].includes(e?.detail) ? e.detail : 'sound');
    window.addEventListener('dine-whatsapp-alerts', onChange);
    return () => window.removeEventListener('dine-whatsapp-alerts', onChange);
  }, []);
  const [isClient, setIsClient] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // /tables Focus mode: drop the sidebar like the billing screen (menu opens as an overlay).
  const [tablesFocus, setTablesFocus] = useState(false);
  useEffect(() => {
    const sync = () => setTablesFocus(readTablesFocus());
    sync();
    window.addEventListener(TABLES_FOCUS_EVENT, sync);
    return () => window.removeEventListener(TABLES_FOCUS_EVENT, sync);
  }, []);
  const [accessChecked, setAccessChecked] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  const [nativePrintSettings, setNativePrintSettings] = useState(null);
  const [hasDefaultMenu, setHasDefaultMenu] = useState(false);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  // Check if current page is dashboard (POS) — these pages hide the persistent
  // sidebar so the billing panel gets full width; the nav only appears as a
  // click-triggered overlay (slides in over the content, click-outside closes).
  //
  // NOTE: must be robust to Electron. The desktop app loads via the app://
  // protocol (e.g. `app://pos/dashboard`), so usePathname() can carry a host/path
  // prefix, a trailing slash, or a ".html" suffix. A strict `=== '/dashboard'`
  // match silently failed there, which is why the sidebar wrongly took layout
  // space on the desktop app (worked on web, broke on Electron/Windows+Mac).
  const _navPath = (pathname || '').split('?')[0].split('#')[0].replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  const isDashboardPage =
    _navPath.endsWith('/dashboard') ||
    _navPath.endsWith('/dashboard/bar') ||
    _navPath.endsWith('/dashboard/v2') ||
    // Voice Ticket: full-screen order station — the nav opens as an overlay from its menu button.
    _navPath.endsWith('/voice') ||
    // Tables page in Focus mode (its ☰ button opens the nav overlay).
    (tablesFocus && _navPath.endsWith('/tables'));

  // ─── Order Notifications (global Pusher listener) ───
  const {
    notifications: orderNotifications,
    unreadCount: orderUnreadCount,
    toasts: orderToasts,
    soundEnabled: orderSoundEnabled,
    markAsRead: markOrderRead,
    markAllRead: markAllOrdersRead,
    clearAll: clearAllOrders,
    dismissToast: dismissOrderToast,
    toggleSound: toggleOrderSound,
  } = useOrderNotifications(selectedRestaurantId, notificationOrderTypes, whatsappAlerts);

  // Broadcast unread count to child pages (dashboard, home) via CustomEvent
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('orderUnreadCountChanged', { detail: { count: orderUnreadCount } }));
  }, [orderUnreadCount]);

  // Listen for mark-all-read from child pages (dashboard/home badge clicks)
  useEffect(() => {
    const handler = () => markAllOrdersRead();
    window.addEventListener('markAllOrderNotificationsRead', handler);
    return () => window.removeEventListener('markAllOrderNotificationsRead', handler);
  }, [markAllOrdersRead]);

  // Prefetch dashboard data when browser is idle (skips if already on /dashboard)
  useIdlePrefetch(pathname);

  // Register print-failure telemetry (Electron desktop only; idempotent + no-op on web)
  useEffect(() => {
    initPrintDiagnostics();
  }, []);

  // Fetch print settings for native auto-print (no-op on web). Kept LIVE — re-fetched on window
  // focus + a short poll — so enabling remote/desktop print or changing printers on ANY device
  // takes effect on this terminal within seconds, with no manual refresh (the old 30-min cache
  // meant changes could take up to half an hour to apply). We only update state when the settings
  // actually changed, so the auto-print realtime subscription doesn't churn every poll.
  useEffect(() => {
    if (isWeb() || !selectedRestaurantId) return;
    let cancelled = false;
    const refresh = () => {
      apiClient.getPrintSettings(selectedRestaurantId)
        .then(res => {
          if (cancelled) return;
          const next = (res && res.printSettings) || res || null;
          setNativePrintSettings(prev => {
            try { if (JSON.stringify(prev) === JSON.stringify(next)) return prev; } catch (_) { /* fall through */ }
            return next;
          });
        })
        .catch(() => {});
    };
    refresh();
    // Restore KOT station→printer bindings from the server for any station this terminal has no
    // local binding for (fresh install / new machine). Fills ONLY empties, so a configured
    // terminal is untouched. Prevents multi-station KOT silently collapsing to one printer.
    import('../../utils/stationPrinterSync').then(({ hydrateStationPrinters }) => hydrateStationPrinters(selectedRestaurantId)).catch(() => {});

    const onFocus = () => refresh();
    const onVisible = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') refresh(); };
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    const poll = setInterval(refresh, 20000); // keep settings live across terminals (~20s max staleness)
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
      clearInterval(poll);
    };
  }, [selectedRestaurantId]);

  // Auto-print on native platforms (Capacitor/Tauri) — no-op on web
  useAutoPrint(selectedRestaurantId, nativePrintSettings);

  // Keep the Firebase realtime socket alive + auto-reconnect if it drops (the pipeline that
  // feeds auto-print). Critical on long-running Electron/Windows POS terminals.
  useRealtimeConnection(selectedRestaurantId);

  // Desktop check-in for remote support: PC name, version, printers → a change support queued for
  // this PC (printers, update, restart, clear old Windows print jobs). Electron only; never on the print path.
  const remoteTerminal = useRemoteTerminal(selectedRestaurantId);

  // Auto-update check on Tauri desktop — runs once on mount after 5s delay
  const [updateReady, setUpdateReady] = useState(null);
  useEffect(() => {
    if ((!isTauri() && !isElectron()) || !isAutoUpdateEnabled()) return;
    const timer = setTimeout(() => {
      checkForUpdates({
        autoInstall: true,
        onUpdateFound: ({ version }) => {
          console.log('[AutoUpdater] Update found:', version);
        },
        onUpToDate: () => {
          console.log('[AutoUpdater] App is up to date');
        },
        onError: (err) => {
          console.warn('[AutoUpdater] Check failed:', err);
        },
      }).then((result) => {
        if (result?.installed) {
          setUpdateReady(result.version);
        }
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  // Route guard: check if user has permission to access current page
  useEffect(() => {
    // Map URL segments to sidebar nav item IDs (for superAdminDisabledPages check)
    const ROUTE_TO_NAV_ID = {
      'dashboard': 'pos', 'orderhistory': 'orders', 'open-orders': 'orders', 'kot': 'kot', 'tables': 'tables',
      'menu': 'menu', 'inventory': 'inventory', 'customers': 'customers', 'billing': 'billing',
      'invoice': 'invoice', 'admin': 'admin', 'attendance': 'attendance', 'hotel': 'hotel',
      'dineai': 'dineai', 'analytics': 'analytics', 'parking': 'parking', 'bookings': 'bookings',
      'shifts-cash': 'shifts-cash', 'books': 'books', 'offers': 'offers',
    };

    try {
      const userData = localStorage.getItem('user');
      if (!userData) {
        router.replace('/login');
        return;
      }
      const user = JSON.parse(userData);
      if (!user || !user.role) {
        router.replace('/login');
        return;
      }
      // Kitchen display login: no dashboard pages — always the full-screen kitchen screen.
      if (String(user.role).toLowerCase() === 'kitchen_display') {
        router.replace('/kitchen-display');
        return;
      }
      // Food court stall owner login: no dashboard pages — only their stall's sales page.
      if (String(user.role).toLowerCase() === 'stall_owner') {
        router.replace('/my-stall');
        return;
      }
      // Scanned a TV's pairing QR while logged out → back to pairing it, right after login.
      if (takePendingCode({ peek: true })) {
        router.replace('/tv/pair');
        return;
      }

      // Super admin disabled pages check — applies to ALL roles including owner/admin
      const routeSegment = pathname.split('/').filter(Boolean)[0] || '';
      const navId = ROUTE_TO_NAV_ID[routeSegment];
      if (navId) {
        try {
          const cachedSA = localStorage.getItem('navSuperAdminDisabledPages');
          const saDisabled = cachedSA ? JSON.parse(cachedSA) : [];
          if (saDisabled.includes(navId)) {
            router.replace('/home');
            return;
          }
        } catch {}
      }

      // For roles that need pageAccess, check permissions
      if (!['owner', 'admin', 'waiter'].includes(user.role)) {
        const cached = localStorage.getItem('navPageAccess');
        const pageAccess = cached ? JSON.parse(cached) : null;
        if (pageAccess && !checkRouteAccess(pathname, user, pageAccess)) {
          router.replace('/home');
          return;
        }
      }

      // Roles on (rolesV2): pages with no pageAccess key (reports…) follow the person's role.
      try {
        const rp = JSON.parse(localStorage.getItem('navRolePermissions') || 'null');
        if (rp && rp.rid === localStorage.getItem('selectedRestaurantId') && !rolesAllowsPath(pathname, user.role, rp.permissions)) {
          router.replace('/home');
          return;
        }
      } catch {}

      // Async: re-check with fresh data from API (covers cache staleness)
      apiClient.getUserPageAccess?.()
        .then(res => {
          if (!res) return;
          // Update superAdminDisabledPages cache and re-check
          const freshSA = res.superAdminDisabledPages || [];
          localStorage.setItem('navSuperAdminDisabledPages', JSON.stringify(freshSA));
          if (navId && freshSA.includes(navId)) {
            router.replace('/home');
            return;
          }
          // Roles on → keep the person's permissions for page checks; roles off → forget them.
          if (res.rolesV2 === true && res.permissions) {
            localStorage.setItem('navRolePermissions', JSON.stringify({ rid: localStorage.getItem('selectedRestaurantId'), permissions: res.permissions }));
            if (!rolesAllowsPath(pathname, user.role, res.permissions)) {
              router.replace('/home');
              return;
            }
          } else {
            localStorage.removeItem('navRolePermissions');
          }
          // Update pageAccess cache and re-check for non-owner roles
          if (res.pageAccess) {
            localStorage.setItem('navPageAccess', JSON.stringify(res.pageAccess));
            if (!checkRouteAccess(pathname, user, res.pageAccess)) {
              router.replace('/home');
            }
          }
        })
        .catch(() => {}); // Don't block on API failure
    } catch {
      // On error, allow access (don't lock users out due to parsing errors)
    }
    setAccessChecked(true);
  }, [pathname, router]);

  // Check if device is mobile and set client-side flag
  useEffect(() => {
    setIsClient(true);

    // Electron / tablet POS terminal — never use mobile layout
    if (typeof window !== 'undefined' && (window.electronAPI || window.__DINEOPEN_FORCE_DESKTOP__)) {
      setIsMobile(false);
      return;
    }

    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Listen for sidebar collapse changes
  useEffect(() => {
    const checkSidebarState = () => {
      const collapsed = localStorage.getItem('sidebarCollapsed') === 'true';
      setSidebarCollapsed(collapsed);
    };

    checkSidebarState();

    // Listen for storage changes
    window.addEventListener('storage', checkSidebarState);

    // Custom event for same-window updates
    const handleSidebarToggle = () => checkSidebarState();
    window.addEventListener('sidebarToggle', handleSidebarToggle);

    return () => {
      window.removeEventListener('storage', checkSidebarState);
      window.removeEventListener('sidebarToggle', handleSidebarToggle);
    };
  }, []);

  // Check if restaurant has default/demo menu
  const checkDefaultMenu = (restId) => {
    if (!restId) return;
    if (sessionStorage.getItem(`demoMenuDismissed_${restId}`) === 'true') return;
    apiClient.getRestaurants()
      .then(res => {
        const rest = res?.restaurants?.find(r => r.id === restId);
        // Only set true here; client-side demo mode is handled via demoModeActivated event
        if (rest?.hasDefaultMenu) setHasDefaultMenu(true);
      })
      .catch(() => {});
  };

  useEffect(() => {
    checkDefaultMenu(selectedRestaurantId);
  }, [selectedRestaurantId]);

  // Re-check on pathname change (covers fresh login redirect to dashboard)
  useEffect(() => {
    if (selectedRestaurantId) {
      checkDefaultMenu(selectedRestaurantId);
    } else {
      // If restaurantId not set yet (just logged in), retry after short delay
      const timer = setTimeout(() => {
        const savedId = localStorage.getItem('selectedRestaurantId');
        if (savedId) {
          setSelectedRestaurantId(savedId);
        }
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [pathname]);

  // Listen for menu uploaded event to dismiss banner
  useEffect(() => {
    const handleMenuUploaded = () => {
      setHasDefaultMenu(false);
      sessionStorage.setItem(`demoMenuDismissed_${selectedRestaurantId}`, 'true');
    };
    // Listen for demo mode activated (dashboard loaded client-side demo menu)
    const handleDemoMode = () => {
      setHasDefaultMenu(true);
    };
    window.addEventListener('menuUploaded', handleMenuUploaded);
    window.addEventListener('demoModeActivated', handleDemoMode);
    return () => {
      window.removeEventListener('menuUploaded', handleMenuUploaded);
      window.removeEventListener('demoModeActivated', handleDemoMode);
    };
  }, [selectedRestaurantId]);

  // Get selected restaurant ID from localStorage
  useEffect(() => {
    const getSelectedRestaurant = () => {
      const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
      if (savedRestaurantId) {
        setSelectedRestaurantId(savedRestaurantId);
      }
      // Load notification order types and business day start from restaurant settings
      try {
        const restaurant = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
        const types = restaurant?.orderSettings?.notificationOrderTypes;
        setNotificationOrderTypes(types && types.length > 0 ? types : ['online']);
        setWhatsappAlerts(['silent', 'off'].includes(restaurant?.orderSettings?.whatsappOrderAlerts) ? restaurant.orderSettings.whatsappOrderAlerts : 'sound');
        apiClient.setBusinessDayStartHour(restaurant?.posSettings?.businessDayStartHour || 0);
        apiClient.setRestaurantTimezone(restaurant?.posSettings?.timezone || null);
        apiClient.setWeekStartsOn(restaurant?.posSettings?.weekStartsOn || null);
        apiClient.setRestaurantBaseURL(restaurant);
      } catch { setNotificationOrderTypes(['online']); }
    };

    getSelectedRestaurant();

    // Listen for restaurant changes
    const handleRestaurantChange = (event) => {
      console.log('Restaurant changed in layout:', event.detail);
      setHasDefaultMenu(false); // Reset on switch; checkDefaultMenu or demoModeActivated will set true if needed
      setSelectedRestaurantId(event.detail.restaurantId);
      // Update notification order types and business day start from new restaurant
      try {
        const restaurant = event.detail?.restaurant || JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
        const types = restaurant?.orderSettings?.notificationOrderTypes;
        setNotificationOrderTypes(types && types.length > 0 ? types : ['online']);
        setWhatsappAlerts(['silent', 'off'].includes(restaurant?.orderSettings?.whatsappOrderAlerts) ? restaurant.orderSettings.whatsappOrderAlerts : 'sound');
        apiClient.setBusinessDayStartHour(restaurant?.posSettings?.businessDayStartHour || 0);
        apiClient.setRestaurantTimezone(restaurant?.posSettings?.timezone || null);
        apiClient.setWeekStartsOn(restaurant?.posSettings?.weekStartsOn || null);
        apiClient.setRestaurantBaseURL(restaurant);
      } catch { setNotificationOrderTypes(['online']); }
    };

    window.addEventListener('restaurantChanged', handleRestaurantChange);

    return () => {
      window.removeEventListener('restaurantChanged', handleRestaurantChange);
    };
  }, []);

  // Kitchen display login: render nothing here (the route guard above sends it to /kitchen-display).
  if (typeof window !== 'undefined') {
    try { if (['kitchen_display', 'stall_owner'].includes(String(JSON.parse(localStorage.getItem('user') || '{}').role || '').toLowerCase())) return null; } catch { /* ignore */ }
  }

  return (
    <TerminalLockProvider restaurantId={selectedRestaurantId} restaurantName={lockRestaurant?.name} terminalLock={lockRestaurant?.posSettings?.terminalLock}>
    <CurrencyProvider>
    <DineBotProvider>
      <DineAIProvider>
        <style>{`
          @keyframes pageFadeIn {
            from { opacity: 0; transform: translateY(6px); }
            to { opacity: 1; transform: none; }
          }
          .dashboard-page-content {
            animation: pageFadeIn 0.25s ease-out forwards;
          }
        `}</style>
        {/* Global mobile embed fix: prevent content from hiding behind dine-app bottom nav (~60px) */}
        {isMobileEmbed && (
          <style>{`
            :root { --dine-bottom-nav: 60px; }
            /* All Tailwind fixed inset-0 modal overlays: add bottom padding */
            .fixed.inset-0 { padding-bottom: var(--dine-bottom-nav) !important; }
            /* Scrollable page content containers */
            .dashboard-page-content { padding-bottom: var(--dine-bottom-nav) !important; }
          `}</style>
        )}
        <div style={{
            display: 'flex',
            height: '100vh',
            backgroundColor: '#f9fafb',
            overflow: 'hidden',
            position: 'relative'
          }}>
            {/* Sidebar Navigation */}
            <Sidebar isDashboardPage={isDashboardPage} />

            {/* Main Content with dynamic width based on sidebar */}
            <main
              className="overflow-auto transition-all duration-300"
              style={{
                backgroundColor: '#f9fafb',
                width: (isMobile || isDashboardPage) ? '100%' : `calc(100% - ${sidebarCollapsed ? '70px' : '240px'})`,
                marginLeft: (isMobile || isDashboardPage) ? '0' : (sidebarCollapsed ? '70px' : '240px'),
                height: '100vh',
                paddingTop: isMobile ? 'var(--sat, 0px)' : '0',
              }}
            >
              {/* Remote support asked this desktop to update / restart */}
              {remoteTerminal.notice && (
                <div data-testid="remote-terminal-notice" style={{ background: '#fef3c7', padding: '10px 20px', display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid #f59e0b' }}>
                  <span style={{ fontSize: '13px', color: '#78350f', fontWeight: '600', flex: 1 }}>
                    {remoteTerminal.notice.text} Finish the bill you are on, then restart — saved orders stay.
                  </span>
                  <button onClick={() => remoteTerminal.restartNow()} style={{ padding: '6px 14px', backgroundColor: '#d97706', color: 'white', border: 'none', borderRadius: '8px', fontWeight: '700', fontSize: '12px', cursor: 'pointer' }}>
                    Restart Now
                  </button>
                  <button onClick={() => remoteTerminal.dismiss()} style={{ padding: '6px 14px', backgroundColor: 'transparent', color: '#b45309', border: '1px solid #d97706', borderRadius: '8px', fontWeight: '600', fontSize: '12px', cursor: 'pointer' }}>
                    Later
                  </button>
                </div>
              )}
              {/* Auto-update ready banner (Tauri only) */}
              {updateReady && (
                <div style={{
                  background: 'linear-gradient(135deg, #dbeafe 0%, #bfdbfe 100%)',
                  padding: '10px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  borderBottom: '1px solid #3b82f6',
                }}>
                  <span style={{ fontSize: '13px', color: '#1e3a5f', fontWeight: '600', flex: 1 }}>
                    Update v{updateReady} is ready. Restart to apply.
                  </span>
                  <button
                    onClick={() => restartApp()}
                    style={{
                      padding: '6px 14px', backgroundColor: '#3b82f6', color: 'white',
                      border: 'none', borderRadius: '8px', fontWeight: '700', fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    Restart Now
                  </button>
                  <button
                    onClick={() => setUpdateReady(null)}
                    style={{
                      padding: '6px 14px', backgroundColor: 'transparent', color: '#3b82f6',
                      border: '1px solid #3b82f6', borderRadius: '8px', fontWeight: '600', fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    Later
                  </button>
                </div>
              )}

              {/* Trial ended — new owners only, until they pay (hidden on /billing) */}
              <TrialEndedBar />

              {/* Demo menu banner — show on all pages except /menu */}
              {hasDefaultMenu && pathname !== '/menu' && (
                <div style={{
                  background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
                  padding: '10px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  borderBottom: '1px solid #f59e0b',
                }}>
                  <FaUtensils size={16} color="#92400e" style={{ flexShrink: 0 }} />
                  <span style={{ fontSize: '13px', color: '#78350f', fontWeight: '600', flex: 1, minWidth: '200px' }}>
                    You&apos;re viewing a sample menu. Upload your own to get started
                  </span>
                  <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                    <button
                      onClick={() => setShowBulkUpload(true)}
                      style={{
                        padding: '6px 14px', backgroundColor: '#ef4444', color: 'white',
                        border: 'none', borderRadius: '8px', fontWeight: '700', fontSize: '12px',
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px',
                        boxShadow: '0 2px 6px rgba(239,68,68,0.3)',
                      }}
                    >
                      <FaCloudUploadAlt size={13} /> Upload Menu
                    </button>
                    <button
                      onClick={() => router.push('/menu')}
                      style={{
                        padding: '6px 14px', backgroundColor: 'rgba(255,255,255,0.7)', color: '#92400e',
                        border: '1px solid #f59e0b', borderRadius: '8px', fontWeight: '600', fontSize: '12px',
                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px',
                      }}
                    >
                      Go to Menu <FaArrowRight size={10} />
                    </button>
                  </div>
                </div>
              )}

              <div key={pathname} className="dashboard-page-content" style={{ width: '100%', minHeight: '100%' }}>
                <KraStatusContext.Provider value={kra}>
                  {accessChecked ? children : null}
                </KraStatusContext.Provider>
              </div>
            </main>

            {/* Order Notification Bell — fixed top-right, only on home & dashboard */}
            {(pathname === '/home' || pathname === '/dashboard') && (
            <div style={{
              position: 'fixed',
              top: '14px',
              right: '20px',
              zIndex: 9998,
            }}>
              <OrderNotificationBell
                notifications={orderNotifications}
                unreadCount={orderUnreadCount}
                soundEnabled={orderSoundEnabled}
                onMarkAsRead={markOrderRead}
                onMarkAllRead={markAllOrdersRead}
                onClearAll={clearAllOrders}
                onToggleSound={toggleOrderSound}
                hideButton={pathname === '/dashboard'}
              />
            </div>
            )}

            {/* Order Notification Toasts */}
            <OrderNotificationToast
              toasts={orderToasts}
              onDismiss={dismissOrderToast}
            />

            {/* QR order approval — customer orders waiting for Approve / Reject (only when used) */}
            {selectedRestaurantId && <QrApprovalPanel restaurantId={selectedRestaurantId} />}

            {/* Print event debug toasts — shows when remote print commands arrive */}
            <PrintEventToast printSettings={nativePrintSettings} />

            {/* Refresh button — Electron only (no browser refresh bar) */}
            {isClient && isElectron() && (
              <button
                onClick={() => window.location.reload()}
                title="Refresh page"
                style={{
                  position: 'fixed',
                  bottom: '16px',
                  left: '16px',
                  zIndex: 9997,
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  border: '1px solid #e5e7eb',
                  backgroundColor: 'rgba(255,255,255,0.9)',
                  backdropFilter: 'blur(8px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.1)',
                  color: '#6b7280',
                  transition: 'all 0.2s',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#f3f4f6'; e.currentTarget.style.color = '#374151'; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.9)'; e.currentTarget.style.color = '#6b7280'; }}
              >
                <FaSyncAlt size={13} />
              </button>
            )}

            {/* The Internet⇄LAN switch now lives INLINE in the dashboard header (next to TABLES),
                and the detailed sync status lives on the Local Server page — so no floating
                top-right toggle and no bottom-right pill cluttering the POS screen. */}
            {/* LAN-first resilience: if on Internet mode and it drops, fall back to local server */}
            <OfflineFallback />

            {/* Per-restaurant account/billing gate banner (super-admin controlled).
                Self-portals to <body>; info→bottom banner, warning→popup, blocking→full-screen. */}
            <AccountNoticeGate />

            {/* Staff Access Rules: 'Clock in to start' screen for staff who must clock in (off shift / on leave) */}
            <StaffAccessGate />
            <ManagerPinPrompt />

            {/* KRA eTIMS health banner is no longer floated on every page — the auto-retry WORKER
                still runs here (useKraRetryQueue above, draining pending sales in the background on
                all pages), but the banner itself renders only on the KRA settings page, which reads
                the status via KraStatusContext. */}

            {/* DineAI Floating Button */}
            <DineAIButton />

            {/* Always-visible sync status dot (local-server app only). Toast-style: the till is
                local-first, so this is an honest status indicator — 🟢 Synced / 🔵 Syncing / 🟡 Offline —
                NOT a routing switch. Floats top-right on every dashboard page. */}
            <SyncStatusDot />

            {/* Offline-first sync: first-run loader ONLY here (self-gates to local-server mode).
                The persistent status pill now lives inline in the dashboard header next to TABLES. */}
            <SyncStatus showPill={false} />

            {/* BulkMenuUpload modal — portal to body */}
            {typeof document !== 'undefined' && createPortal(
              <BulkMenuUpload
                isOpen={showBulkUpload}
                onClose={() => setShowBulkUpload(false)}
                restaurantId={selectedRestaurantId}
                onMenuItemsAdded={() => {
                  setHasDefaultMenu(false);
                  sessionStorage.setItem(`demoMenuDismissed_${selectedRestaurantId}`, 'true');
                  setShowBulkUpload(false);
                  window.dispatchEvent(new CustomEvent('menuUploaded'));
                  // Reload current page to reflect new menu
                  window.location.reload();
                }}
                currentMenuItems={[]}
              />,
              document.body
            )}
          </div>
      </DineAIProvider>
    </DineBotProvider>
    </CurrencyProvider>
    </TerminalLockProvider>
  );
}

export default function DashboardLayout({ children }) {
  return (
    <DashboardLayoutContent>{children}</DashboardLayoutContent>
  );
}