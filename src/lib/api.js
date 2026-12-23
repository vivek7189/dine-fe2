import { track, trackOnce, identifyUser, resetAnalytics, trackApiError, trackLead } from './analytics';
import { reportNetworkFailure, reportNetworkSuccess } from '../hooks/useNetworkStatus';
import { setCachedData, getCachedData } from './offlineDb';
import { getLocalServerUrl, setLocalServerUrl, isServerApp } from './localServer';
import { offlineEditBlocked } from './offlineEditLock';
import { getCloudPin, getApiBase, getCloudApiBase, setApiBase, clearApiBase, refreshRemoteBackend, DEFAULT_API_BASE, PG_API_BASE, BACKEND_URL_KEY, getBackendOverride, clearBackendOverride, getPublicBackend } from './apiBase';
import { detectMultiTerminal } from '../utils/orderNumber';
import { getStableTerminalId } from '../utils/terminalId';
import { isElectron } from '../utils/platform';
import { stampServedBy } from './servedBy';

// POST /api/orders, PATCH /api/orders/:id, PATCH /api/orders/:id/status, POST /api/orders/:id/manual-print
const BILL_ROUTE_RE = /^\/api\/orders(\/[^/]+(\/(status|manual-print))?)?\/?$/;

// Default cloud backend + the persisted-backend key both come from the SINGLE source
// of truth (lib/apiBase.js). Never hardcode a backend URL or read the env directly
// anywhere else — call getApiBase().
const API_BASE_URL = DEFAULT_API_BASE;

// ---------------------------------------------------------------------------
// Request timeout budgets (client-side safety net so a request can NEVER hang
// the UI forever — e.g. a stalled serverless function or a dropped connection).
//
// Tuned deliberately, POS-style:
//  • GET (reads: menu, reports…) — short; safe to fail fast, cache/retry covers it.
//  • MUTATION (create/complete order, payment) — GENEROUS, set *above* the
//    backend's max serverless function duration (~60s on Vercel). If this fires,
//    the server has already died, so there is no "did it go through after we
//    aborted?" ambiguity. A retry is duplicate-safe because order-create sends
//    an idempotencyKey the backend dedupes on. NEVER make this aggressive —
//    cutting off a live-but-slow billing call is worse than waiting.
// Change these numbers here, in one place.
// ---------------------------------------------------------------------------
const REQUEST_TIMEOUT_MS = {
  GET: 30000,        // 30s for reads (generous — heavy reports/analytics can be slow;
                     //   still bounded so a dropped socket can't hang a read forever)
  MUTATION: 75000,   // 75s for writes (> Vercel's 60s function cap, ~Stripe's 80s default)
};

const timeoutForMethod = (method) =>
  (method || 'GET').toUpperCase() === 'GET'
    ? REQUEST_TIMEOUT_MS.GET
    : REQUEST_TIMEOUT_MS.MUTATION;

// A clear, recognizable timeout error. The message is safe to surface to the
// cashier; the `.isTimeout` flag lets UI code special-case it (e.g. "check
// Order History before billing again") without string-matching.
class RequestTimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RequestTimeoutError';
    this.isTimeout = true;
  }
}

// Race any promise against a timeout. Used for the Electron/Tauri IPC paths,
// where the actual fetch happens in another process and AbortController on the
// renderer's fetch wouldn't reach it. On timeout we reject on the renderer side
// so the awaiting UI unblocks; the underlying request may still complete on the
// backend, which is fine — idempotency makes any retry safe.
const withTimeout = (promise, timeoutMs, label) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new RequestTimeoutError(`Request timed out after ${Math.round(timeoutMs / 1000)}s${label ? ` (${label})` : ''}. Please check before retrying.`)),
      timeoutMs
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Migrated (flagged) cloud accounts live on GCP; the Electron main process learns that GCP
// backend from the Vercel proxy's X-Dine-Backend header (see electron/directBackend.js). Most
// calls already go direct via the IPC proxy, but a few deliberately bypass IPC — notably Kenya
// KRA eTIMS (real-time fiscalisation, never offline-queued). For those we fetch the learned
// backend here so they can go DIRECT to GCP instead of taking the extra Vercel→GCP hop.
//
// Fail-safe by construction: returns null for web, local-server mode, non-migrated accounts,
// or before the backend is learned → callers keep using their normal base (today's working
// path). So KRA can never be broken by this — worst case it uses the proven proxy route.
let _learnedDirectBackend = null; // sticky once set (main-process learning is idempotent per session)
async function getLearnedDirectBackend() {
  if (_learnedDirectBackend) return _learnedDirectBackend;
  if (typeof window === 'undefined' || !window.electronAPI?.getDirectBackend) return null;
  if (getLocalServerUrl() || isServerApp()) return null; // never override the local-server app's base
  try {
    const v = await window.electronAPI.getDirectBackend();
    if (typeof v === 'string' && /^https:\/\//i.test(v)) {
      _learnedDirectBackend = v.replace(/\/+$/, '');
      return _learnedDirectBackend;
    }
  } catch (_) { /* fall back to the normal base */ }
  return null;
}

// Menu file uploads: the server's per-file limit (checked in the browser first)
export const MENU_FILE_LIMIT = 100 * 1024 * 1024; // whole upload (all files together) — same as the server

class ApiClient {
  constructor() {
    // Local-server (offline LAN) mode: when this terminal is pointed at the on-prem
    // server machine, talk HTTP directly to it. Otherwise use the restaurant's chosen cloud
    // backend (dine-admin "pgBackendUrl" switch, persisted so a page reload routes there on the
    // FIRST call — before the dashboard re-applies it), else the default cloud API base.
    this.baseURL = getApiBase();
    // Refresh the remote backend config (cutover switch) in the background; applies on
    // the next getApiBase() read. Fire-and-forget — never blocks or breaks startup.
    try { refreshRemoteBackend(); } catch (_) {}
    this.isRefreshing = false;
    this.refreshQueue = [];

    // In-memory cache for GET requests (survives navigation, dies on page refresh)
    this._cache = new Map();
    // Track in-flight requests to prevent duplicate concurrent calls
    this._inflight = new Map();
    // Max number of cached endpoints to prevent unbounded memory growth
    this._cacheMaxSize = 150;
    // Business day start hour (0 = midnight/default, 1-23 = custom)
    this._businessDayStartHour = 0;
    // Restaurant's IANA timezone (e.g. 'Asia/Kolkata', 'Asia/Qatar')
    // When set, API calls use this instead of browser's OS timezone
    this._restaurantTimezone = null;
    // Whether the two values above were set (by the dashboard layout) or loaded from the saved
    // restaurant. React runs a page's effects BEFORE the layout's, so on a fresh load the first
    // report request would otherwise go out with the DEVICE timezone.
    this._restaurantClockReady = false;

    // Periodic cleanup: prune expired entries every 5 minutes
    // Prevents memory growth in long-running POS sessions (12-16 hours)
    if (typeof window !== 'undefined') {
      this._cleanupInterval = setInterval(() => {
        const now = Date.now();
        const maxAge = 10 * 60 * 1000; // 10 min hard expiry for cleanup
        for (const [key, entry] of this._cache) {
          if (now - entry.timestamp > maxAge) {
            this._cache.delete(key);
          }
        }
      }, 5 * 60 * 1000);
    }
  }

  /**
   * Cached GET request — returns cached data if available and not expired.
   * Deduplicates concurrent requests to the same endpoint.
   * @param {string} endpoint - API endpoint
   * @param {number} ttlMs - Cache TTL in milliseconds (default: 5 min)
   * @returns {Promise<any>} - API response data
   */
  async cachedGet(endpoint, ttlMs = 5 * 60 * 1000, baseOverride = null) {
    // Cache/dedup key includes the base so a cloud-sourced read (local-server app, online) and a
    // local-server-sourced read never collide under the same endpoint. invalidateCache still matches
    // via includes(endpoint), so writes clear both variants.
    const cacheKey = baseOverride ? `${baseOverride}|${endpoint}` : endpoint;
    // Check in-memory cache
    const cached = this._cache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < ttlMs) {
      return cached.data;
    }

    // Deduplicate: if same request is already in-flight, wait for it
    if (this._inflight.has(cacheKey)) {
      return this._inflight.get(cacheKey);
    }

    // Make the request and cache it
    const promise = this.request(endpoint, baseOverride ? { baseOverride } : {})
      .then(data => {
        // Evict oldest entries if cache exceeds max size
        if (this._cache.size >= this._cacheMaxSize) {
          const firstKey = this._cache.keys().next().value;
          this._cache.delete(firstKey);
        }
        this._cache.set(cacheKey, { data, timestamp: Date.now() });
        this._inflight.delete(cacheKey);
        return data;
      })
      .catch(err => {
        this._inflight.delete(cacheKey);
        throw err;
      });

    this._inflight.set(cacheKey, promise);
    return promise;
  }

  /**
   * Invalidate cache entries matching a prefix (e.g., after a write operation)
   * @param {string} prefix - URL prefix to match (e.g., '/api/menus/')
   */
  invalidateCache(prefix) {
    for (const key of this._cache.keys()) {
      if (key.startsWith(prefix) || key.includes(prefix)) {
        this._cache.delete(key);
      }
    }
  }

  /**
   * Clear all cached data (e.g., on restaurant switch or logout)
   */
  clearAllCache() {
    this._cache.clear();
    this._inflight.clear();
  }

  /**
   * Switch API base URL based on restaurant config.
   * If restaurant has pgBackendUrl set, route all API calls to that URL (e.g. GCP Cloud Run).
   * Otherwise, fall back to the default (Vercel).
   * Call this on restaurant selection/switch and after login.
   */
  setRestaurantBaseURL(restaurant) {
    // Local-server (offline LAN) mode always wins — never let a restaurant switch
    // route us back to the cloud when we're pinned to the on-prem server.
    const localSrv = getLocalServerUrl();
    const customUrl = restaurant?.pgBackendUrl;
    // A session backend override (Local Admin test) wins over the restaurant's pgBackendUrl,
    // so an impersonation session stays on the chosen backend across restaurant switches.
    const override = getBackendOverride();
    // Fall back to the SESSION's resolved home (getApiBase → login resolver / per-user pin),
    // NOT the baked Vercel default. A GCP-native restaurant has no pgBackendUrl (it's *native*,
    // not *toggled*), so `|| API_BASE_URL` used to slam the session back to Vercel and split-brain
    // the routing (page-access→Vercel 404 while restaurants→GCP). Absence of pgBackendUrl means
    // "use the user's home", never "force Vercel".
    const newBase = localSrv || override || customUrl || getApiBase();
    // Only persist an explicit per-restaurant pin. Do NOT clearApiBase() when customUrl is empty —
    // that would wipe the session home the login resolver set for a native user.
    if (customUrl) setApiBase(customUrl);
    if (this.baseURL !== newBase) {
      console.log(`🔀 API routing: ${newBase}${localSrv ? ' (local server)' : override ? ' (override)' : customUrl ? ' (pgBackendUrl)' : ' (session home)'}`);
      this.baseURL = newBase;
      this.clearAllCache(); // Clear cache when switching backends
    }
  }

  /**
   * Point this terminal's ONLINE (cloud) calls at a specific backend — e.g. the GCP
   * Cloud Run URL chosen on the setup screen's "Online" toggle. Persists to the same
   * key the dine-admin pgBackendUrl switch uses, so a reload/restart keeps routing there
   * on the FIRST call. Never overrides local-server mode (that is pinned separately and wins).
   * Pass null/'' to clear back to the default cloud API base.
   */
  setCloudBackend(url) {
    const norm = String(url || '').trim().replace(/\/+$/, '');
    if (norm) setApiBase(norm); else clearApiBase();
    // Cloud choice only takes effect when NOT pinned to a local server or a session
    // override (both win over the per-user pin).
    if (!getLocalServerUrl()) {
      const newBase = getBackendOverride() || norm || API_BASE_URL;
      if (this.baseURL !== newBase) { this.baseURL = newBase; this.clearAllCache(); }
    }
    return norm || API_BASE_URL;
  }

  /**
   * Point this terminal at the on-prem local server (or clear with null/'').
   * Persists across restarts and switches API routing + LAN real-time immediately.
   */
  setLocalServer(url) {
    const norm = setLocalServerUrl(url);
    this.baseURL = norm || API_BASE_URL;
    this.clearAllCache();
    console.log(norm ? `🖥️  Local server set: ${norm}` : '☁️  Local server cleared — using cloud');
    return norm;
  }

  // Process queued requests after token refresh
  processQueue(newToken) {
    this.refreshQueue.forEach(({ resolve }) => resolve(newToken));
    this.refreshQueue = [];
  }

  // Reject all queued requests on refresh failure
  rejectQueue(error) {
    this.refreshQueue.forEach(({ reject }) => reject(error));
    this.refreshQueue = [];
  }

  // Attempt to refresh the token
  async refreshToken() {
    const currentToken = this.getToken();
    if (!currentToken) {
      throw new Error('No token to refresh');
    }

    try {
      const response = await fetch(`${getApiBase()}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${currentToken}`
        }
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Token refresh failed');
      }

      // Save the new token
      this.setToken(data.token);
      return data.token;
    } catch (error) {
      console.error('Token refresh failed:', error);
      throw error;
    }
  }

  // Wait for token refresh if one is in progress
  waitForRefresh() {
    return new Promise((resolve, reject) => {
      this.refreshQueue.push({ resolve, reject });
    });
  }

  async request(endpoint, options = {}, isRetry = false) {
    // Offline app on its local server: refuse menu / owner-setting saves with a clear message
    // (they'd be lost or conflict on reconnect). Never blocks in the online app or on the web.
    const _offlineLock = offlineEditBlocked(endpoint, options.method, options.body);
    if (_offlineLock) throw new Error(_offlineLock);
    // Keep the cached base in sync with the session's resolved home. getApiBase() is the
    // single source of truth (local-server → override → per-user/session pin → default);
    // the localStorage pin can change AFTER this singleton was constructed (e.g. the login
    // resolver pins a new user to GCP) without going through setCloudBackend, which would
    // otherwise leave this.baseURL stale and split-brain the routing (create→Vercel while
    // reads→GCP). Resyncing here makes every request follow the current home.
    if (!options.baseOverride) {
      const home = getApiBase();
      if (home && this.baseURL !== home) this.baseURL = home;
    }
    // Auto-inject client timezone offset into every API call so the backend
    // can compute correct date boundaries regardless of server timezone.
    // Uses restaurant's stored timezone when available, falls back to browser OS timezone.
    // tz = minutes from UTC (e.g. -180 for UTC+3, -330 for IST UTC+5:30)
    this._ensureRestaurantClock();
    if (!endpoint.includes('tz=')) {
      const sep = endpoint.includes('?') ? '&' : '?';
      const tzOffset = this._restaurantTimezone
        ? this._computeIanaOffset(this._restaurantTimezone)
        : new Date().getTimezoneOffset();
      endpoint = `${endpoint}${sep}tz=${tzOffset}`;
    }
    // Auto-inject business day start hour if configured (custom day boundary)
    if (this._businessDayStartHour > 0 && !endpoint.includes('dayStart=')) {
      const sep = endpoint.includes('?') ? '&' : '?';
      endpoint = `${endpoint}${sep}dayStart=${this._businessDayStartHour}`;
    }
    let url = `${options.baseOverride || this.baseURL}${endpoint}`;
    const token = this.getToken();
    
    // SECURITY: Commented out to prevent exposing sensitive token data in console logs
    // console.log('🌐 API Request:', { endpoint, hasToken: !!token, method: options.method || 'GET' });
    // if (token) {
    //   console.log('🔑 Token preview:', token.substring(0, 20) + '...');
    // }

    // Multi-terminal printing: the desktop says which terminal it is on the order calls that can
    // raise a bill print, so the server can send that bill to this desktop only. Omitted on any error.
    let billTerminal = null;
    if (options.method && options.method !== 'GET' && BILL_ROUTE_RE.test(endpoint.split('?')[0]) && isElectron()) {
      try { billTerminal = await getStableTerminalId(); } catch { billTerminal = null; }
    }

    // Merge headers properly to ensure Authorization token is always included
    this._resolveAppVersion();
    const headers = {
      // Only set Content-Type for non-FormData requests
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(billTerminal && { 'X-Terminal-Id': billTerminal }),
      ...(options.headers || {}),
      // Always add Authorization token if available (this should override any conflicting header)
      ...(token && { Authorization: `Bearer ${token}` }),
      // Installed app build (Electron/native) — backend records it per restaurant.
      ...(this.appVersion && { 'X-App-Version': this.appVersion }),
    };

    const config = {
      ...options,
      headers,
    };

    // SECURITY: Commented out to prevent exposing sensitive auth data in console logs
    // console.log('🔧 Final request config:', {
    //   url,
    //   method: config.method,
    //   headers: config.headers,
    //   hasAuth: !!config.headers.Authorization,
    //   authValue: config.headers.Authorization ? config.headers.Authorization.substring(0, 20) + '...' : 'none',
    //   allHeaders: Object.keys(config.headers),
    //   optionsHeaders: options.headers ? Object.keys(options.headers) : 'none'
    // });

    if (config.body && typeof config.body === 'object' && !(config.body instanceof FormData)) {
      config.body = JSON.stringify(config.body);
    }

    try {
      // Tauri desktop: route through Rust proxy for offline SQLite cache.
      // Race the IPC against the timeout so a hung main process can't wedge the UI.
      if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
        return await withTimeout(this._tauriRequest(endpoint, config, isRetry), timeoutForMethod(config.method), endpoint);
      }

      // Electron desktop (CLOUD app only): route through Node.js main process for the legacy
      // SQLite offline cache. Skip IPC for FormData (file uploads) — can't serialize through IPC.
      // ALSO skip IPC for the LOCAL-SERVER app (isServerApp) entirely: it must talk HTTP straight to
      // its resolved backend — the CLOUD (getApiBase → cloud) when online, or the on-prem
      // dine-backend on loopback when offline. Routing it through the legacy SQLite proxy served
      // stale single-tenant local data (e.g. "1 restaurant") and ignored baseURL — the root cause
      // of the account/overview showing 1 instead of the whole cloud account.
      // Kenya KRA eTIMS calls (device init, prepare/confirm-sale, diagnostics) are REAL-TIME
      // fiscalisation — they must reach the backend synchronously and can NEVER be served from the
      // SQLite cache or queued offline. A queued prepare/confirm-sale = a sale that never gets its
      // KRA signature (the "prepared but never signed" failure). Route eTIMS straight over HTTP.
      const isEtimsCall = typeof endpoint === 'string' && endpoint.includes('/api/etims/');
      if (typeof window !== 'undefined' && window.electronAPI?.apiRequest
          && !(config.body instanceof FormData) && !getLocalServerUrl() && !isServerApp() && !isEtimsCall) {
        return await withTimeout(this._electronRequest(endpoint, config, isRetry), timeoutForMethod(config.method), endpoint);
      }

      // KRA eTIMS bypasses the IPC proxy (must be real-time, never offline-queued). For a
      // migrated cloud account, send it DIRECT to the learned GCP backend so fiscalisation
      // doesn't depend on the Vercel hop. If nothing is learned yet (or not applicable), this
      // is a no-op and the request uses its normal base — KRA can never break from this.
      if (isEtimsCall && !options.baseOverride) {
        const direct = await getLearnedDirectBackend();
        if (direct) url = `${direct}${endpoint}`;
      }

      // Abort the request if it exceeds the per-verb timeout budget, so a
      // stalled connection can never hang the UI forever. Respect any signal
      // the caller already passed (don't clobber it).
      const _timeoutMs = timeoutForMethod(config.method);
      const _timeoutCtrl = (typeof AbortController !== 'undefined' && !config.signal) ? new AbortController() : null;
      const _timeoutId = _timeoutCtrl ? setTimeout(() => _timeoutCtrl.abort(), _timeoutMs) : null;
      let response;
      try {
        response = await fetch(url, _timeoutCtrl ? { ...config, signal: _timeoutCtrl.signal } : config);
      } catch (fetchErr) {
        // Our own timeout fired → surface a clear, cashier-safe timeout error.
        trackApiError(endpoint, 0, options.method || 'GET');
        if (_timeoutCtrl && _timeoutCtrl.signal.aborted) {
          reportNetworkFailure();
          throw new RequestTimeoutError(`Request timed out after ${Math.round(_timeoutMs / 1000)}s. Please check before retrying.`);
        }
        throw fetchErr;
      } finally {
        if (_timeoutId) clearTimeout(_timeoutId);
      }

      // Report network success — we got a response from the server
      reportNetworkSuccess();

      // ── Auto-route to the restaurant's DIRECT backend (no logout/login, no reload) ──
      // The Vercel→GCP proxy stamps `X-Dine-Backend` (the restaurant's direct GCP URL) on responses
      // it forwards. When we see it, pin that URL so the NEXT request skips the proxy hop and goes
      // straight to GCP. getApiBase() reads the pin at call time, so it takes effect immediately.
      // Strictly guarded: only a real https URL, only when it differs, and NEVER during local-server
      // (offline) / impersonation-override / public-QR modes — those pins must not be disturbed.
      // Only flagged restaurants are ever proxied, so only they self-pin; unsynced ones are untouched.
      try {
        const _pg = response.headers.get('x-dine-backend');
        if (_pg && /^https:\/\/[^\s]+$/.test(_pg) && this.baseURL !== _pg
            && !getLocalServerUrl() && !getBackendOverride() && !getPublicBackend()) {
          setApiBase(_pg);
          this.baseURL = _pg;
          console.log(`🎯 Auto-pinned direct backend: ${_pg}`);
        }
      } catch (_) { /* header unreadable / storage disabled — harmless no-op */ }

      // Handle non-JSON responses
      let data;
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        try {
          data = await response.json();
        } catch (jsonError) {
          // If JSON parsing fails, create error object
          data = { error: 'Invalid JSON response' };
        }
      } else {
        const text = await response.text();
        data = { error: text || 'API request failed' };
      }

      if (!response.ok) {
        trackApiError(endpoint, response.status, options.method || 'GET');
        // Roles "Needs manager PIN": ask for the PIN (ManagerPinPrompt) and retry with it; a wrong PIN
        // asks again. Cancel → the action fails with a clear message. Only when a prompt is mounted.
        if ((data?.code === 'MANAGER_PIN_REQUIRED' || data?.code === 'MANAGER_PIN_INVALID')
            && typeof window !== 'undefined' && typeof window.__dineRequestManagerPin === 'function') {
          const pin = await window.__dineRequestManagerPin({ message: data.error, wrong: data.code === 'MANAGER_PIN_INVALID' });
          if (pin) {
            return this.request(endpoint, { ...options, headers: { ...(options.headers || {}), 'X-Manager-Pin': String(pin) } }, isRetry);
          }
          const cancelled = new Error('Cancelled — a manager PIN is needed for this.');
          cancelled.status = response.status; cancelled.code = 'MANAGER_PIN_CANCELLED'; cancelled.data = data;
          throw cancelled;
        }
        // Staff Access Rules: not clocked in / on leave / shift over → the dashboard shows the
        // clock-in screen (StaffAccessGate listens for this). The request still fails as before.
        if (response.status === 423 && data && String(data.code || '').startsWith('STAFF_ACCESS_') && typeof window !== 'undefined') {
          try { window.dispatchEvent(new CustomEvent('staffAccessBlocked', { detail: data })); } catch (_) { /* ignore */ }
        }
        // Staff/employee deactivated: clear auth and redirect to login (web + app)
        if (response.status === 401 && data && data.inactive === true) {
          this.forceLogout();
          // Don't redirect in mobile WebView embed — let the native app handle auth
          if (typeof window !== 'undefined' && !window.__DINEOPEN_MOBILE_EMBED__) {
            window.location.href = '/login';
          }
          throw new Error(data.message || data.error || 'Your account has been deactivated.');
        }

        // Token expired or unauthorized: force logout and redirect
        if (response.status === 401) {
          console.log('🔒 401 Unauthorized - Token may be expired');
          this.forceLogout();
          if (data && data.code === 'SESSION_ENDED') this.noteLogoutReason('session-ended');
          // Don't redirect in mobile WebView embed — let the native app handle auth
          if (typeof window !== 'undefined' && !window.__DINEOPEN_MOBILE_EMBED__ && !window.location.pathname.includes('/login')) {
            window.location.href = '/login';
          }
          throw new Error(data.message || data.error || 'Session expired. Please login again.');
        }

        // Forbidden - check if it's a token expiration issue
        if (response.status === 403) {
          const errorMsg = data.error || data.message || '';

          // Check if this is a token expiration error (not a role/permission issue)
          if (errorMsg.toLowerCase().includes('invalid or expired token') && !isRetry) {
            console.log('🔄 Token expired - attempting refresh...');

            // If already refreshing, wait for it
            if (this.isRefreshing) {
              try {
                const newToken = await this.waitForRefresh();
                // Retry with new token
                return this.request(endpoint, options, true);
              } catch (refreshError) {
                this.forceLogout();
                if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
                  if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
                }
                throw new Error('Session expired. Please login again.');
              }
            }

            // Start token refresh
            this.isRefreshing = true;

            try {
              const newToken = await this.refreshToken();
              this.isRefreshing = false;
              this.processQueue(newToken);

              console.log('✅ Token refreshed successfully - retrying request');
              // Retry the original request with new token
              return this.request(endpoint, options, true);
            } catch (refreshError) {
              this.isRefreshing = false;
              this.rejectQueue(refreshError);

              console.log('❌ Token refresh failed - logging out');
              this.forceLogout();
              if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
                if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
              }
              throw new Error('Session expired. Please login again.');
            }
          }

          // Not a token issue - regular 403 forbidden (role/permission based)
          console.log('🚫 403 Forbidden - Access denied');
          const forbidden = new Error(data.message || data.error || 'Access denied.');
          forbidden.status = 403; forbidden.code = data && data.code; forbidden.data = data;
          throw forbidden;
        }

        // Provide more specific error message for 404
        if (response.status === 404) {
          const notFound = new Error(data.message || data.error || `Endpoint ${endpoint} not found`);
          notFound.status = 404; notFound.code = data && data.code;
          throw notFound;
        }
        const apiErr = new Error(data.message || data.error || `API request failed (${response.status})`);
        apiErr.status = response.status; // e.g. 423 / 403 with data.code 'STAFF_ACCESS_…'
        apiErr.code = data && data.code;
        apiErr.data = data;
        throw apiErr;
      }

      // Cache successful GET responses to IndexedDB for offline fallback (all pages)
      const method = (config.method || 'GET').toUpperCase();
      if (method === 'GET') {
        setCachedData(`api_${endpoint}`, data).catch(() => {});
      }

      return data;
    } catch (error) {
      // Network error (fetch itself failed — no response at all)
      // Chrome/Firefox: "Failed to fetch", Safari/WebKit/Tauri: "Load failed"
      // A request timeout is treated the same for the GET cache-fallback below:
      // a read that timed out should still serve last-known data offline. A
      // mutation timeout is NOT cache-recoverable and propagates the clear error.
      const isNetworkError = (error instanceof TypeError && (error.message.includes('fetch') || error.message.includes('Load failed') || error.message.includes('NetworkError') || error.message.includes('cancelled'))) || error.isTimeout === true;
      if (isNetworkError) {
        reportNetworkFailure();

        // Offline fallback: serve cached data for GET requests
        const method = (config.method || 'GET').toUpperCase();
        if (method === 'GET') {
          try {
            const cached = await getCachedData(`api_${endpoint}`);
            if (cached) return cached;
          } catch { /* cache miss — fall through to throw */ }
        }
      }
      // Only log if it's not a handled error to reduce console noise
      if (error.message && !error.message.includes('not found') && !error.message.includes('failed')) {
        console.error('API Error:', error);
      }
      throw error;
    }
  }

  // Tauri proxy: route API calls through Rust for SQLite offline cache
  // isRetry: this call is the one retry after a token refresh (stops a refresh loop).
  async _tauriRequest(endpoint, config, isRetry = false) {
    const method = (config.method || 'GET').toUpperCase();
    const headers = {};
    if (config.headers) {
      Object.keys(config.headers).forEach(k => {
        if (config.headers[k]) headers[k] = config.headers[k];
      });
    }

    const result = await window.__TAURI_INTERNALS__.invoke('api_request', {
      request: {
        endpoint,
        method,
        body: typeof config.body === 'string' ? config.body : null,
        headers: Object.keys(headers).length > 0 ? headers : null,
        cache_ttl: null,
      }
    });

    // Handle errors (mirror the fetch path behavior)
    if (result.error && result.status_code >= 400) {
      let errorData;
      try { errorData = JSON.parse(result.error); } catch { errorData = { error: result.error }; }

      // Staff deactivated
      if (result.status_code === 401 && errorData.inactive) {
        this.forceLogout();
        if (typeof window !== 'undefined') if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
        throw new Error(errorData.message || 'Your account has been deactivated.');
      }

      // Token expired
      if (result.status_code === 401) {
        this.forceLogout();
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
          if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
        }
        throw new Error(errorData.message || errorData.error || 'Session expired. Please login again.');
      }

      // 403 with expired token — attempt refresh (only once, !isRetry prevents infinite loop)
      if (result.status_code === 403) {
        const errorMsg = errorData.error || errorData.message || '';
        if (errorMsg.toLowerCase().includes('invalid or expired token') && !isRetry) {
          try {
            await this.refreshToken();
            return this.request(endpoint, { ...config, method }, true);
          } catch {
            this.forceLogout();
            if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
              if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
            }
            throw new Error('Session expired. Please login again.');
          }
        }
        // If isRetry and still 403, token refresh didn't help — force logout
        if (errorMsg.toLowerCase().includes('invalid or expired token') && isRetry) {
          this.forceLogout();
          if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
            if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
          }
          throw new Error('Session expired. Please login again.');
        }
        throw new Error(errorData.message || errorData.error || 'Access denied.');
      }

      const apiErr = new Error(errorData.message || errorData.error || `API request failed (${result.status_code})`);
      apiErr.status = result.status_code; // same fields as the web path (e.g. 409 ORDER_CHANGED)
      apiErr.code = errorData && errorData.code;
      apiErr.data = errorData;
      throw apiErr;
    }

    // Report network status — from_cache on Electron/Tauri just means "local-first SQLite",
    // not a network failure. Only report offline if navigator confirms no connectivity.
    if (result.from_cache && typeof navigator !== 'undefined' && !navigator.onLine) {
      reportNetworkFailure();
    } else if (!result.from_cache && !result.is_queued) {
      reportNetworkSuccess();
    }

    return result.data;
  }

  // Electron proxy: route API calls through Node.js main process for SQLite offline cache
  async _electronRequest(endpoint, config, isRetry = false) {
    const method = (config.method || 'GET').toUpperCase();
    const headers = {};
    if (config.headers) {
      Object.keys(config.headers).forEach(k => {
        if (config.headers[k]) headers[k] = config.headers[k];
      });
    }

    if (method !== 'GET') {
      console.log(`[_electronRequest] ${method} ${endpoint} — sending IPC`);
    }

    const result = await window.electronAPI.apiRequest({
      endpoint,
      method,
      body: typeof config.body === 'string' ? config.body : (config.body ? JSON.stringify(config.body) : null),
      headers: Object.keys(headers).length > 0 ? headers : null,
    });

    if (method !== 'GET') {
      console.log(`[_electronRequest] ${method} ${endpoint} — result:`, { status_code: result?.status_code, error: result?.error, from_cache: result?.from_cache, is_queued: result?.is_queued, dataKeys: result?.data ? Object.keys(result.data) : null });
    }

    // Handle errors (same logic as _tauriRequest)
    // Check both top-level error field AND status_code (local router errors may have error=null but status>=400)
    if ((result.error || result.status_code >= 400) && result.status_code >= 400) {
      let errorData;
      const errStr = result.error || (result.data ? JSON.stringify(result.data) : 'Unknown error');
      try { errorData = typeof errStr === 'string' ? JSON.parse(errStr) : errStr; } catch { errorData = { error: errStr }; }

      if (result.status_code === 401 && errorData.inactive) {
        this.forceLogout();
        if (typeof window !== 'undefined') if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
        throw new Error(errorData.message || 'Your account has been deactivated.');
      }

      if (result.status_code === 401) {
        this.forceLogout();
        if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
          if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
        }
        throw new Error(errorData.message || errorData.error || 'Session expired. Please login again.');
      }

      if (result.status_code === 403) {
        const errorMsg = errorData.error || errorData.message || '';
        if (errorMsg.toLowerCase().includes('invalid or expired token') && !isRetry) {
          try {
            await this.refreshToken();
            return this.request(endpoint, { ...config, method }, true);
          } catch {
            this.forceLogout();
            if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
              if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
            }
            throw new Error('Session expired. Please login again.');
          }
        }
        // If isRetry and still 403, token refresh didn't help — force logout
        if (errorMsg.toLowerCase().includes('invalid or expired token') && isRetry) {
          this.forceLogout();
          if (typeof window !== 'undefined' && !window.location.pathname.includes('/login')) {
            if (!window.__DINEOPEN_MOBILE_EMBED__) window.location.href = '/login';
          }
          throw new Error('Session expired. Please login again.');
        }
        throw new Error(errorData.message || errorData.error || 'Access denied.');
      }

      const apiErr = new Error(errorData.message || errorData.error || `API request failed (${result.status_code})`);
      apiErr.status = result.status_code; // same fields as the web path (e.g. 409 ORDER_CHANGED)
      apiErr.code = errorData && errorData.code;
      apiErr.data = errorData;
      throw apiErr;
    }

    // Report network status — from_cache on Electron/Tauri just means "local-first SQLite",
    // not a network failure. Only report offline if navigator confirms no connectivity.
    if (result.from_cache && typeof navigator !== 'undefined' && !navigator.onLine) {
      reportNetworkFailure();
    } else if (!result.from_cache && !result.is_queued) {
      reportNetworkSuccess();
    }

    return result.data;
  }

  // HTTP method shortcuts
  async get(endpoint, options = {}) {
    return this.request(endpoint, { ...options, method: 'GET' });
  }

  async post(endpoint, data, options = {}) {
    return this.request(endpoint, { ...options, method: 'POST', body: data });
  }

  async put(endpoint, data, options = {}) {
    return this.request(endpoint, { ...options, method: 'PUT', body: data });
  }

  async patch(endpoint, data, options = {}) {
    return this.request(endpoint, { ...options, method: 'PATCH', body: data });
  }

  async delete(endpoint, options = {}) {
    return this.request(endpoint, { ...options, method: 'DELETE' });
  }

  // File upload with FormData (supports progress tracking)
  async upload(endpoint, formData, options = {}) {
    // Same resync as request(): never let a stale cached base split a file upload
    // (e.g. a GCP-native user's menu image) onto the wrong backend.
    if (!options.baseOverride) {
      const home = getApiBase();
      if (home && this.baseURL !== home) this.baseURL = home;
    }
    const url = `${options.baseOverride || this.baseURL}${endpoint}`;
    const token = this.getToken();

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();

      // Track upload progress
      if (options.onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const progress = Math.round((event.loaded / event.total) * 100);
            options.onProgress(progress);
          }
        };
      }

      xhr.onload = () => {
        try {
          const response = JSON.parse(xhr.responseText);
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(response);
          } else {
            reject(new Error(response.error || 'Upload failed'));
          }
        } catch (e) {
          reject(new Error('Invalid response from server'));
        }
      };

      xhr.onerror = () => {
        reject(new Error('Network error during upload'));
      };

      xhr.open('POST', url);
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.send(formData);
    });
  }

  getToken() {
    // Use cookie-based storage for cross-subdomain SSO
    if (typeof document !== 'undefined') {
      // Inside our Android / iOS app, the app writes its CURRENT login into localStorage before every
      // page loads. An older cookie on the phone (another account logged in earlier) must not win —
      // the pages then ran as that account: empty restaurant list, 403s, endless spinner (TSMC, Dec
      // 2026). In the app: the app's token first, and the cookie follows it. Browsers are unchanged.
      if (typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) {
        const appToken = localStorage.getItem('authToken');
        if (appToken) {
          if (this.getCookie('dine_auth_token') !== appToken) this.setCookie('dine_auth_token', appToken, 30, '.dineopen.com');
          return appToken;
        }
      }

      // First try cookie (shared across subdomains)
      const cookieToken = this.getCookie('dine_auth_token');
      if (cookieToken) {
        // Sync to localStorage for backward compatibility
        if (typeof window !== 'undefined') {
          localStorage.setItem('authToken', cookieToken);
        }
        return cookieToken;
      }
      
      // Fallback to localStorage (same domain)
      if (typeof window !== 'undefined') {
        const localToken = localStorage.getItem('authToken');
        // If found in localStorage but not cookie, sync to cookie
        if (localToken) {
          this.setCookie('dine_auth_token', localToken, 30, '.dineopen.com');
        }
        return localToken;
      }
    }
    return null;
  }

  setToken(token) {
    // Store in both cookie (for cross-subdomain SSO) and localStorage (for backward compatibility)
    if (typeof document !== 'undefined') {
      this.setCookie('dine_auth_token', token, 30, '.dineopen.com');
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('authToken', token);
      // Partner sign-up link (?partner=CODE) remembered earlier → link this new account (once).
      import('../modules/partners/referral').then(m => m.attributeAfterLogin(token)).catch(() => {});
    }
  }

  // First use before the layout has set them: read the timezone / business-day start of the
  // restaurant saved in localStorage (the same record the layout reads). Runs once.
  _ensureRestaurantClock() {
    if (this._restaurantClockReady) return;
    this._restaurantClockReady = true;
    if (typeof window === 'undefined') return;
    try {
      const saved = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
      const ps = saved && saved.posSettings;
      if (!ps) return;
      if (!this._restaurantTimezone && ps.timezone) this._restaurantTimezone = ps.timezone;
      if (!this._weekStartsOn && ps.weekStartsOn) this._weekStartsOn = ps.weekStartsOn;
      if (!this._businessDayStartHour && ps.businessDayStartHour) {
        const n = Number(ps.businessDayStartHour);
        this._businessDayStartHour = (isNaN(n) || n < 0 || n > 23) ? 0 : Math.floor(n);
      }
    } catch { /* no saved restaurant → device timezone (unchanged) */ }
  }

  setBusinessDayStartHour(hour) {
    this._restaurantClockReady = true;
    const n = Number(hour);
    this._businessDayStartHour = (isNaN(n) || n < 0 || n > 23) ? 0 : Math.floor(n);
  }

  // Business-day start hour (0..23) — the same value sent to the backend as ?dayStart, so the
  // frontend date-range presets can align to the business day too.
  getBusinessDayStartHour() {
    this._ensureRestaurantClock();
    return this._businessDayStartHour || 0;
  }

  setRestaurantTimezone(iana) {
    this._restaurantClockReady = true;
    this._restaurantTimezone = iana || null;
  }

  // posSettings.weekStartsOn ('monday' → weekly views start on Monday; unset → each screen's default).
  setWeekStartsOn(value) {
    this._weekStartsOn = value || null;
  }

  getWeekStartsOn() {
    this._ensureRestaurantClock();
    return this._weekStartsOn || null;
  }

  // The restaurant's configured IANA timezone (or null → fall back to device tz).
  // Single source of truth for rendering order times/dates the same for every viewer
  // regardless of where they sign in from (e.g. an owner abroad sees restaurant-local time).
  getRestaurantTimezone() {
    this._ensureRestaurantClock();
    return this._restaurantTimezone || null;
  }

  // Convert IANA timezone string to getTimezoneOffset()-compatible value
  _computeIanaOffset(iana) {
    try {
      const now = new Date();
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: iana,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: false
      });
      const parts = fmt.formatToParts(now);
      const get = (t) => parseInt(parts.find(p => p.type === t)?.value);
      const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') === 24 ? 0 : get('hour'), get('minute'), get('second'));
      return Math.round((now.getTime() - local) / 60000);
    } catch (_) {
      return new Date().getTimezoneOffset();
    }
  }

  // Cookie helper methods for cross-subdomain SSO
  setCookie(name, value, days = 30, domain = '.dineopen.com') {
    if (typeof document === 'undefined') return;
    
    const expires = new Date();
    expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
    
    // Set cookie with domain for subdomain sharing
    const isProduction = typeof window !== 'undefined' && window.location.hostname.includes('dineopen.com');
    const cookieString = `${name}=${encodeURIComponent(value)};expires=${expires.toUTCString()};path=/;SameSite=Lax${isProduction ? ';Secure' : ''}${isProduction ? `;domain=${domain}` : ''}`;
    document.cookie = cookieString;
  }

  getCookie(name) {
    if (typeof document === 'undefined') return null;
    
    const nameEQ = name + '=';
    const ca = document.cookie.split(';');
    
    for (let i = 0; i < ca.length; i++) {
      let c = ca[i];
      while (c.charAt(0) === ' ') c = c.substring(1, c.length);
      if (c.indexOf(nameEQ) === 0) {
        return decodeURIComponent(c.substring(nameEQ.length, c.length));
      }
    }
    
    return null;
  }

  deleteCookie(name, domain = '.dineopen.com') {
    if (typeof document === 'undefined') return;
    
    const isProduction = typeof window !== 'undefined' && window.location.hostname.includes('dineopen.com');
    // Set expiration to past date
    document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Lax${isProduction ? ';Secure' : ''}${isProduction ? `;domain=${domain}` : ''}`;
    // Also try without domain for current domain
    document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 UTC;path=/;SameSite=Lax${isProduction ? ';Secure' : ''}`;
  }

  clearToken() {
    if (typeof window !== 'undefined') {
      // Clear ALL localStorage (not just specific keys)
      // This ensures all cache keys are cleared too
      localStorage.clear();
      
      // Clear ALL sessionStorage
      sessionStorage.clear();
    }
  }

  // Sync auth data from cookies to localStorage (for cross-tab support)
  syncAuthFromCookies() {
    if (typeof window === 'undefined') return false;
    // getToken() and getUser() already check cookies first and sync to localStorage
    const token = this.getToken();
    const user = this.getUser();
    return !!(token && user);
  }

  // Authentication utilities
  isAuthenticated() {
    if (typeof window === 'undefined') return false;
    // First check localStorage (fast path)
    const token = localStorage.getItem('authToken');
    const user = localStorage.getItem('user');
    if (token && user) return true;
    // Fallback: check cookies and sync to localStorage (cross-tab support)
    return this.syncAuthFromCookies();
  }

  // Validate token with backend - returns true if valid, false if expired/invalid
  async validateToken() {
    if (typeof window === 'undefined') return false;
    const token = this.getToken();
    if (!token) return false;

    try {
      // Use getUserPageAccess as a lightweight endpoint to verify token
      // This endpoint requires auth and will return 401 if token is invalid
      const response = await fetch(`${getApiBase()}/api/user/page-access`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        return true;
      }

      // Token is invalid or expired - clean up
      if (response.status === 401 || response.status === 403) {
        console.log('🔒 Token expired or invalid, logging out...');
        let code = null;
        try { code = (await response.json())?.code || null; } catch { /* not JSON */ }
        this.forceLogout();
        if (code === 'SESSION_ENDED') this.noteLogoutReason('session-ended');
        return false;
      }

      // Other errors (5xx, network issues) - don't logout, might be server issue
      // Return true to avoid logging out user on temporary server issues
      return true;
    } catch (error) {
      console.error('Token validation error:', error);
      // On network error, assume token might still be valid (offline mode)
      // Don't force logout on network issues
      return this.isAuthenticated();
    }
  }

  // Why this browser was logged out, for the login page (set AFTER forceLogout, which clears storage).
  // 'session-ended' = "Log out other devices" was used on another device.
  noteLogoutReason(reason) {
    try { if (typeof window !== 'undefined') sessionStorage.setItem('dine_logout_reason', reason); } catch { /* ignore */ }
  }

  // Force logout - clears all auth data completely
  forceLogout() {
    if (typeof window === 'undefined') return;
    if (!window.__DINEOPEN_MOBILE_EMBED__) resetAnalytics();

    // In mobile WebView embed, don't clear auth — the native app manages auth.
    // Clearing localStorage would destroy the injected token/user from dine-app.
    if (window.__DINEOPEN_MOBILE_EMBED__) {
      console.warn('forceLogout skipped in mobile embed — native app manages auth');
      this.clearAllCache();
      return;
    }

    // Clear cookies
    this.deleteCookie('dine_auth_token');
    this.deleteCookie('dine_user_data');

    // Clear any Local-Admin session backend override so it never leaks to the next login.
    clearBackendOverride();

    // Clear localStorage completely
    localStorage.clear();

    // Clear sessionStorage
    { let _why = null; try { _why = sessionStorage.getItem('dine_logout_reason'); } catch { /* ignore */ } sessionStorage.clear(); if (_why) { try { sessionStorage.setItem('dine_logout_reason', _why); } catch { /* ignore */ } } } // keep why we were logged out (many requests log out at once)

    // Reset refresh state
    this.isRefreshing = false;
    this.refreshQueue = [];

    // Reset backend routing to default (localStorage.clear() above already dropped the persisted
    // pgBackendUrl) so the next login on this device authenticates against the default backend.
    // Also drop the cookie mirror. Local-server mode has its own key that survives; respect it.
    clearApiBase();
    this.baseURL = getLocalServerUrl() || API_BASE_URL;

    // Clear API cache
    this.clearAllCache();

    console.log('🚪 Force logout completed - all auth data cleared');
  }

  // Manually refresh the auth token - can be used proactively
  async refreshAuthToken() {
    try {
      const newToken = await this.refreshToken();
      console.log('✅ Auth token refreshed successfully');
      return { success: true, token: newToken };
    } catch (error) {
      console.error('❌ Failed to refresh auth token:', error);
      return { success: false, error: error.message };
    }
  }

  getUser() {
    // Use cookie-based storage for cross-subdomain SSO
    if (typeof document !== 'undefined') {
      // First try cookie (shared across subdomains)
      const cookieUser = this.getCookie('dine_user_data');
      if (cookieUser) {
        try {
          const userData = JSON.parse(decodeURIComponent(cookieUser));
          // Sync to localStorage for backward compatibility
          if (typeof window !== 'undefined') {
            localStorage.setItem('user', JSON.stringify(userData));
          }
          return userData;
        } catch (error) {
          console.error('Failed to parse user data from cookie:', error);
        }
      }
      
      // Fallback to localStorage (same domain)
      if (typeof window !== 'undefined') {
        const localUser = localStorage.getItem('user');
        if (localUser) {
          try {
            const userData = JSON.parse(localUser);
            // Sync to cookie for cross-subdomain access
            this.setCookie('dine_user_data', encodeURIComponent(localUser), 30, '.dineopen.com');
            return userData;
          } catch (error) {
            console.error('Failed to parse user data from localStorage:', error);
          }
        }
      }
    }
    return null;
  }

  setUser(userData) {
    // Store in both cookie (for cross-subdomain) and localStorage (for backward compatibility)
    identifyUser(userData);
    const userJson = JSON.stringify(userData);
    if (typeof document !== 'undefined') {
      this.setCookie('dine_user_data', encodeURIComponent(userJson), 30, '.dineopen.com');
    }
    if (typeof window !== 'undefined') {
      localStorage.setItem('user', userJson);
    }
  }

  getRedirectPath() {
    if (typeof window === 'undefined') return '/login';
    const user = this.getUser();
    if (!user) return '/login';
    // Kitchen display login: only ever the kitchen screen.
    if (String(user.role || '').toLowerCase() === 'kitchen_display') return '/kitchen-display';
    // Food court stall owner login: only their stall's sales page.
    if (String(user.role || '').toLowerCase() === 'stall_owner') return '/my-stall';

    // Role-based landing page (opt-in). Owner/admin configure a per-role default
    // page in POS Settings (posSettings.roleLandingPages), e.g. cashier -> /dashboard,
    // waiter -> /tables. Falls back to /home when unset for the role.
    try {
      const role = (user.role || '').toLowerCase();
      // Config lives on the selected restaurant's posSettings; fall back to the user's.
      let posSettings = null;
      try {
        const sr = localStorage.getItem('selectedRestaurant');
        if (sr) posSettings = JSON.parse(sr)?.posSettings || null;
      } catch {}
      if (!posSettings) posSettings = user.restaurant?.posSettings || null;
      const map = posSettings?.roleLandingEnabled ? (posSettings?.roleLandingPages || null) : null;
      if (map && role && typeof map[role] === 'string') {
        // '/orders' (older setting) = Order History, which lives at /orderhistory ('/orders' opened the
        // online-ordering page instead).
        const dest = map[role] === '/orders' ? '/orderhistory' : map[role];
        // Only allow known internal dashboard paths (no external/open redirect).
        const ALLOWED = ['/home', '/dashboard', '/tables', '/orderhistory', '/menu', '/kot', '/customers', '/analytics', '/inventory', '/bookings'];
        if (ALLOWED.includes(dest)) return dest;
      }
    } catch {}

    // Default: role-based home dashboard
    return '/home';
  }

  // Auth endpoints
  async register(userData) {
    return this.request('/api/auth/register', {
      method: 'POST',
      body: userData,
    });
  }

  async verifyEmail(email, otp) {
    return this.request('/api/auth/verify-email', {
      method: 'POST',
      body: { email, otp },
    });
  }

  // Forgot / reset password (email link). Response is intentionally generic (no email enumeration).
  async forgotPassword(email) {
    return this.request('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
  }

  async resetPassword(token, newPassword) {
    return this.request('/api/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword },
    });
  }

  async login(credentials) {
    const response = await this.request('/api/auth/login', {
      method: 'POST',
      body: credentials,
    });
    
    if (response.token) {
      this.setToken(response.token);
    }
    
    return response;
  }

  async googleLogin(token) {
    const response = await this.request('/api/auth/google', {
      method: 'POST',
      body: { token, platform: 'dine-frontend' },
    });
    
    if (response.token) {
      this.setToken(response.token);
    }
    
    return response;
  }

  async sendPhoneOTP(phone) {
    return this.request('/api/auth/phone/send-otp', {
      method: 'POST',
      body: { phone },
    });
  }

  async verifyPhoneOTP(phone, otp, name) {
    const response = await this.request('/api/auth/phone/verify-otp', {
      method: 'POST',
      body: { phone, otp, name, platform: 'dine-frontend' },
    });
    
    if (response.token) {
      this.setToken(response.token);
    }
    
    return response;
  }

  // Restaurant endpoints
  async getRestaurants() {
    // Server app: the restaurant list/switcher is account-level → always from the cloud (the local
    // server holds only ONE). Fresh (no cache) so it can't get stuck on a stale 1-restaurant list.
    const base = this.accountScopeBase();
    if (base) return this.request('/api/restaurants', { baseOverride: base });
    return this.cachedGet('/api/restaurants', 10 * 60 * 1000); // 10 min — rarely changes
  }

  // Public Directory
  async getPublicRestaurants(filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/public/restaurants${queryString}`);
  }

  async createRestaurant(restaurantData) {
    return this.request('/api/restaurants', {
      method: 'POST',
      body: restaurantData,
    });
  }

  async getRestaurant(restaurantId) {
    return this.cachedGet(`/api/restaurants/${restaurantId}`, 10 * 60 * 1000);
  }

  // Lightweight poll for the account/billing gate banner (super-admin controlled).
  // Short cache so a newly-set/cleared notice surfaces within a couple of minutes.
  // Desktop / app builds also say which client + version they are, so super-admin broadcasts can
  // target them and a required desktop update can be requested (web sends nothing extra).
  async getBillingNotice(restaurantId) {
    let qs = '';
    try {
      if (typeof window !== 'undefined' && window.electronAPI) {
        let v = this.appVersion;
        if (!v && window.electronAPI.getVersion) v = await window.electronAPI.getVersion().catch(() => null);
        qs = `?client=desktop${v ? `&v=${encodeURIComponent(v)}` : ''}`;
      } else if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
        qs = '?client=mobile-app';
      }
    } catch (_) { qs = ''; }
    return this.cachedGet(`/api/restaurants/${restaurantId}/billing-notice${qs}`, 90 * 1000);
  }

  async updateRestaurant(restaurantId, updateData) {
    const result = await this.request(`/api/restaurants/${restaurantId}`, {
      method: 'PATCH',
      body: updateData,
    });
    this.invalidateCache('/api/restaurants');
    return result;
  }

  async deleteRestaurant(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}`, {
      method: 'DELETE',
    });
  }

  // Sub-restaurant endpoints
  async getSubRestaurants(restaurantId) {
    return this.cachedGet(`/api/restaurants/${restaurantId}/sub-restaurants`, 5 * 60 * 1000);
  }

  async createSubRestaurant(restaurantId, data) {
    return this.request(`/api/restaurants/${restaurantId}/sub-restaurants`, {
      method: 'POST',
      body: data,
    });
  }

  async updateSubRestaurant(restaurantId, subId, data) {
    return this.request(`/api/restaurants/${restaurantId}/sub-restaurants/${subId}`, {
      method: 'PATCH',
      body: data,
    });
  }

  async deleteSubRestaurant(restaurantId, subId) {
    return this.request(`/api/restaurants/${restaurantId}/sub-restaurants/${subId}`, {
      method: 'DELETE',
    });
  }

  // Feedback Forms
  async getFeedbackForms(restaurantId) {
    return this.request(`/api/feedback/${restaurantId}/forms`);
  }
  async createFeedbackForm(restaurantId, data) {
    return this.request(`/api/feedback/${restaurantId}/forms`, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } });
  }
  async getFeedbackForm(restaurantId, formId) {
    return this.request(`/api/feedback/${restaurantId}/forms/${formId}`);
  }
  async updateFeedbackForm(restaurantId, formId, data) {
    return this.request(`/api/feedback/${restaurantId}/forms/${formId}`, { method: 'PUT', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } });
  }
  async deleteFeedbackForm(restaurantId, formId) {
    return this.request(`/api/feedback/${restaurantId}/forms/${formId}`, { method: 'DELETE' });
  }
  async generateFeedbackFormAI(restaurantId, prompt, restaurantType) {
    return this.request(`/api/feedback/${restaurantId}/forms/ai-generate`, { method: 'POST', body: JSON.stringify({ prompt, restaurantType }), headers: { 'Content-Type': 'application/json' } });
  }
  async getFeedbackAnalytics(restaurantId, formId, params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/feedback/${restaurantId}/forms/${formId}/analytics${query ? '?' + query : ''}`);
  }
  async getFeedbackOverview(restaurantId, days = 30) {
    return this.request(`/api/feedback/${restaurantId}/analytics/overview?days=${days}`);
  }
  async getFeedbackResponses(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/feedback/${restaurantId}/responses${query ? '?' + query : ''}`);
  }
  async exportFeedbackResponses(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/feedback/${restaurantId}/responses/export${query ? '?' + query : ''}`);
  }
  async generateFeedbackInsights(restaurantId, formId) {
    return this.request(`/api/feedback/${restaurantId}/forms/${formId}/ai-insights`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  }
  async getFeedbackTemplates() {
    return this.request('/api/feedback/templates/list');
  }
  async getFeedbackTemplate(templateId) {
    return this.request(`/api/feedback/templates/${templateId}`);
  }

  // Menu endpoints
  async getMenu(restaurantId, category = null) {
    const query = category ? `?category=${category}` : '';
    const endpoint = `/api/menus/${restaurantId}${query}`;
    // Local-server app: the menu is authored in the CLOUD (dashboard / other terminals). The local hub's
    // copy can lag, so when online we fetch the AUTHORITATIVE cloud menu (and cache it); fall back to the
    // local server when offline or if the cloud call fails, so the POS always renders. Scoped to server
    // mode — the normal cloud app is unaffected (its baseURL is already the cloud).
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isServerApp() && online && this.cloudBase()) {
      try {
        return await this.cachedGet(endpoint, 5 * 60 * 1000, this.cloudBase());
      } catch (e) {
        console.warn('[getMenu] cloud fetch failed — falling back to local server:', e?.message);
      }
    }
    return this.cachedGet(endpoint, 5 * 60 * 1000); // 5 min
  }

  async createMenuItem(restaurantId, menuItemData) {
    const result = await this.request(`/api/menus/${restaurantId}`, {
      method: 'POST',
      body: menuItemData,
    });
    this.invalidateCache(`/api/menus/${restaurantId}`);
    this.invalidateCache(`/api/categories/${restaurantId}`);
    return result;
  }

  async updateMenuItem(itemId, updateData, restaurantId) {
    const query = restaurantId ? `?restaurantId=${restaurantId}` : '';
    const result = await this.request(`/api/menus/item/${itemId}${query}`, {
      method: 'PATCH',
      body: updateData,
    });
    if (restaurantId) {
      this.invalidateCache(`/api/menus/${restaurantId}`);
      this.invalidateCache(`/api/categories/${restaurantId}`);
    }
    return result;
  }

  // Deleted / hidden menu items (the menu API returns active ones only) + restore
  async getHiddenMenuItems(restaurantId) {
    return this.request(`/api/menus/${restaurantId}/hidden`, { method: 'GET' });
  }

  async restoreMenuItem(itemId, restaurantId) {
    return this.updateMenuItem(itemId, { status: 'active' }, restaurantId);
  }

  async deleteMenuItem(itemId, restaurantId) {
    const query = restaurantId ? `?restaurantId=${restaurantId}` : '';
    const result = await this.request(`/api/menus/item/${itemId}${query}`, {
      method: 'DELETE',
    });
    if (restaurantId) {
      this.invalidateCache(`/api/menus/${restaurantId}`);
      this.invalidateCache(`/api/categories/${restaurantId}`);
    }
    return result;
  }

  // Apply ONE modifier group to MANY products at once. mode: 'merge' | 'replace'.
  async bulkApplyModifierGroup(restaurantId, { itemIds, modifierGroup, mode = 'merge' }) {
    return this.request(`/api/menus/${restaurantId}/bulk-modifier-group`, {
      method: 'POST',
      body: { itemIds, modifierGroup, mode },
    });
  }

  async bulkDeleteMenuItems(restaurantId, reason) {
    const result = await this.request(`/api/menus/${restaurantId}/bulk-delete`, {
      method: 'DELETE',
      body: JSON.stringify({ reason: reason || '' }),
    });
    this.invalidateCache(`/api/menus/${restaurantId}`);
    this.invalidateCache(`/api/categories/${restaurantId}`);
    return result;
  }

  async markMenuItemAsFavorite(restaurantId, itemId) {
    const result = await this.post(`/api/menus/${restaurantId}/item/${itemId}/favorite`);
    this.invalidateCache(`/api/menus/${restaurantId}`);
    return result;
  }

  async unmarkMenuItemAsFavorite(restaurantId, itemId) {
    const result = await this.delete(`/api/menus/${restaurantId}/item/${itemId}/favorite`);
    this.invalidateCache(`/api/menus/${restaurantId}`);
    return result;
  }

  // Bulk menu upload endpoints
  // Menu files → AI extraction. The size is checked HERE, before anything is sent (a too-big upload
  // used to stream for minutes and then be refused): up to 100 MB for all the files together.
  async uploadMenuFiles(restaurantId, files) {
    const list = Array.from(files || []);
    const total = list.reduce((n, f) => n + (f.size || 0), 0);
    if (total > MENU_FILE_LIMIT) {
      const e = new Error(`${list.length > 1 ? 'These files are' : `${list[0]?.name || 'This file'} is`} ${Math.round(total / (1024 * 1024))} MB — the most is ${MENU_FILE_LIMIT / (1024 * 1024)} MB. Please use a smaller file (e.g. fewer pages or a smaller photo).`);
      e.code = 'FILE_TOO_LARGE';
      throw e;
    }
    const fd = new FormData();
    list.forEach((f) => fd.append('menuFiles', f));
    return this.bulkUploadMenu(restaurantId, fd);
  }

  async bulkUploadMenu(restaurantId, formData) {
    // AI extraction runs in the cloud (OpenAI + Cloud Storage), never the offline local server.
    const url = `${this.cloudBase()}/api/menus/bulk-upload/${restaurantId}`;
    const token = this.getToken();

    const config = {
      method: 'POST',
      body: formData,
      headers: {
        // Don't set Content-Type, let the browser set it for FormData
        ...(token && { Authorization: `Bearer ${token}` }),
      }
    };

    try {
      const response = await fetch(url, config);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'API request failed');
      }

      return data;
    } catch (error) {
      console.error('API Error:', error);
      throw error;
    }
  }

  // Cloud backend for cloud-only features. AI menu extraction needs OpenAI + Cloud Storage,
  // which the OFFLINE local server does not have — so those calls must hit the cloud (GCP),
  // never the local server. The extracted items are then saved to whatever backend is active
  // (local or cloud) via bulk-save. Returns the persisted cloud choice, else the default base.
  cloudBase() {
    try {
      // The remembered cloud pin with the same rules as everywhere else (never the old GCP forwarder).
      return getCloudPin() || API_BASE_URL;
    } catch (_) { return API_BASE_URL; }
  }

  // Account/owner-level scope: the multi-outlet owner dashboard ("all my restaurants", revenue
  // across outlets) must ALWAYS come from the CLOUD — the local server only holds this ONE bound
  // restaurant, so asking it about the whole account would only ever answer "1". On a local-first
  // terminal this returns the cloud base (used as baseOverride); on web / the cloud app there is
  // no local server so it returns undefined and routing is unchanged. Needs internet by design —
  // it is the ONLINE overview, distinct from the offline-capable POS.
  accountScopeBase() {
    // When this terminal is pinned to a LOCAL server, account/owner-level reads (all restaurants,
    // owner dashboard) must still come from the CLOUD — the local server is single-tenant (holds
    // ONE restaurant), so it would only ever answer "1". Gate on the LOCAL PIN being active (not on
    // isServerApp, which the earlier working build proved is the right, reliable condition). Return
    // the per-user pin when it's a real cloud URL, else the GCP/PG default; NEVER a loopback/LAN URL.
    // No local pin (already cloud) or web/cloud app → undefined (normal routing).
    try {
      if (typeof window === 'undefined' || !getLocalServerUrl()) return undefined;
      const pin = getCloudPin();
      if (pin && !/127\.0\.0\.1|localhost|\.local|:3003/.test(pin)) return pin.replace(/\/+$/, '');
      return PG_API_BASE;
    } catch (_) { return undefined; }
  }

  // ─── Signed-URL bulk upload (large files) — AI extraction runs in the CLOUD ─────────────
  async getMenuUploadUrl(restaurantId, { fileName, fileType, fileSize }) {
    return this.request(`/api/menus/upload-url/${restaurantId}`, {
      method: 'POST',
      body: { fileName, fileType, fileSize },
      baseOverride: this.cloudBase(),
    });
  }

  async processMenuUpload(restaurantId, { jobId, gcsPath, fileName, fileType }) {
    return this.request(`/api/menus/process-upload/${restaurantId}`, {
      method: 'POST',
      body: { jobId, gcsPath, fileName, fileType },
      baseOverride: this.cloudBase(),
    });
  }

  async getMenuUploadStatus(restaurantId, jobId) {
    return this.request(`/api/menus/upload-status/${restaurantId}/${jobId}`, { baseOverride: this.cloudBase() });
  }

  async getMenuUploadResult(restaurantId, jobId) {
    return this.request(`/api/menus/upload-result/${restaurantId}/${jobId}`, { baseOverride: this.cloudBase() });
  }

  // qrMenuId: save into that QR menu's own menu (e.g. an event menu) instead of the normal menu
  async bulkSaveMenuItems(restaurantId, menuItems, categories = null, qrMenuId = null) {
    const body = { menuItems };
    if (categories && Array.isArray(categories) && categories.length > 0) {
      body.categories = categories;
    }
    if (qrMenuId) body.qrMenuId = qrMenuId;
    const result = await this.request(`/api/menus/bulk-save/${restaurantId}`, {
      method: 'POST',
      body,
    });
    this.invalidateCache(`/api/menus/${restaurantId}`);
    this.invalidateCache(`/api/categories/${restaurantId}`);
    return result;
  }

  async getUploadStatus(restaurantId) {
    return this.request(`/api/menus/upload-status/${restaurantId}`);
  }

  // Public API endpoints (no authentication required)
  async getPublicMenu(restaurantId, qrMenuId = '') {
    return this.request(`/api/public/menu/${restaurantId}${qrMenuId ? `?menu=${encodeURIComponent(qrMenuId)}` : ''}`);
  }

  // WhatsApp order timings for the online-order page opened from the bot's link (no login)
  async getWhatsAppOrderHours(restaurantId) {
    return this.request(`/api/whatsapp-ordering/public-hours/${restaurantId}`);
  }

  async placePublicOrder(restaurantId, orderData) {
    return this.request(`/api/public/orders/${restaurantId}`, {
      method: 'POST',
      body: orderData,
    });
  }

  // Razorpay OAuth (restaurant payment gateway - public)
  async createRazorpayOrder(restaurantId, data) {
    return this.request(`/api/public/razorpay/create-order/${restaurantId}`, {
      method: 'POST',
      body: data,
    });
  }

  // Paid on Razorpay but the page was lost before the order was sent → { status: placed|not_paid|placing|failed|unknown, order? }
  async recoverRazorpayOrder(restaurantId, razorpayOrderId) {
    return this.request(`/api/public/razorpay/recover/${restaurantId}`, {
      method: 'POST',
      body: { razorpayOrderId },
    });
  }

  // Menu Theme APIs
  async getMenuTheme(restaurantId) {
    return this.request(`/api/menu-theme/${restaurantId}`);
  }

  async saveMenuTheme(restaurantId, themeData) {
    return this.request(`/api/menu-theme/${restaurantId}`, {
      method: 'POST',
      body: themeData,
    });
  }

  async getPublicMenuTheme(restaurantId) {
    return this.request(`/api/public/menu-theme/${restaurantId}`);
  }

  // Order endpoints
  async createOrder(orderData, extraOptions = {}) {
    // Terminal-lock attribution: if a shared-terminal operator has unlocked the POS,
    // stamp the order with who placed it (unless the caller already set it). No-op
    // when the lock is off (no stored operator). Covers every order-creation path.
    if (orderData && !orderData.operatorId && typeof window !== 'undefined') {
      try {
        const raw = sessionStorage.getItem('dineTerminalOperator');
        const op = raw ? JSON.parse(raw) : null;
        if (op && op.id) { orderData.operatorId = op.id; orderData.operatorName = op.name || null; }
      } catch {}
    }
    // "Served by" (counter orders → the chosen waiter's sales). Not on offline replays: those were
    // stamped when the order was taken, not with whatever this terminal has chosen now.
    if (!(extraOptions && extraOptions.headers && extraOptions.headers['x-sync-source'])) stampServedBy(orderData);
    // Multi-terminal print ownership: stamp WHICH terminal created this order (header) so the
    // backend can route each KOT to exactly one terminal. ONLY a real desktop printing station
    // (Electron) claims ownership — tablets / phones / web / dine-app do NOT, so their orders
    // carry no origin and print on the designated Main terminal (never owned by a device that
    // can't print → no missed ticket). Backend also ignores it for public self-orders, and only
    // acts on it when the restaurant enables multiTerminalPrinting. Fail-open: omit on any error.
    let _termHeader = {};
    try {
      if (isElectron()) { const _tid = await getStableTerminalId(); if (_tid) _termHeader = { 'X-Terminal-Id': _tid }; }
    } catch { /* omit → fail-open */ }
    console.log('📤 API Client - Creating order with data:', orderData);
    return this.request('/api/orders', {
      method: 'POST',
      body: orderData,
      ...extraOptions,
      headers: { ...(extraOptions.headers || {}), ..._termHeader },
    });
  }

  async getOrders(restaurantId, filters = {}) {
    // Filter out undefined values to avoid sending them in query params
    const cleanFilters = Object.fromEntries(
      Object.entries(filters).filter(([_, value]) => value !== undefined && value !== null && value !== '')
    );
    const query = new URLSearchParams(cleanFilters).toString();
    const queryString = query ? `?${query}` : '';
    console.log('📤 API Client - getOrders filters:', cleanFilters);
    const res = await this.request(`/api/orders/${restaurantId}${queryString}`);
    // Central multi-terminal detection: if these orders carry ≥2 distinct terminal tags, remember it
    // so orderDisplayNumber() shows the "T2-45" prefix everywhere. Best-effort, never affects the result.
    try { detectMultiTerminal(Array.isArray(res) ? res : (res && res.orders)); } catch (_) {}
    return res;
  }

  async getOrderById(orderId) {
    return this.request(`/api/orders/single/${orderId}`);
  }

  // All currently-open (unsettled) orders, any date, with age — for the Open Orders page/indicator.
  async getOpenOrders(restaurantId, options = {}) {
    const query = new URLSearchParams(
      Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== null && v !== ''))
    ).toString();
    return this.request(`/api/orders/${restaurantId}/open${query ? `?${query}` : ''}`);
  }

  async updateOrderStatus(orderId, status, restaurantId = null) {
    const body = { status };
    if (restaurantId) {
      body.restaurantId = restaurantId;
    }
    return this.request(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      body,
    });
  }

  // QR order approval: approve or reject a customer order that is waiting for approval.
  // Paytm QR orders: ask Paytm about a 'pending_payment' order (placed automatically once paid).
  async checkPaytmPayment(orderId) {
    return this.request(`/api/orders/${orderId}/paytm-check`, { method: 'POST', body: {} });
  }

  // Owner: the restaurant's own Paytm merchant account (keys are stored encrypted server-side).
  async getPaytmSettings(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}/paytm`);
  }

  async connectPaytm(restaurantId, { mid, merchantKey, websiteName, env }) {
    return this.request(`/api/restaurants/${restaurantId}/paytm`, { method: 'PUT', body: { mid, merchantKey, websiteName, env } });
  }

  async disconnectPaytm(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}/paytm`, { method: 'DELETE' });
  }

  async decideQrOrder(orderId, action, reason = '') {
    return this.request(`/api/orders/${orderId}/qr-approval`, {
      method: 'POST',
      body: { action, ...(reason ? { reason } : {}) },
    });
  }

  async updateOrder(orderId, updateData, extraOptions = {}) {
    return this.request(`/api/orders/${orderId}`, {
      method: 'PATCH',
      body: updateData,
      ...extraOptions,
    });
  }

  async moveOrderToTable(orderId, { targetTableId, targetTableName, targetFloorId, targetFloorName, restaurantId }) {
    return this.request(`/api/orders/${orderId}/move-table`, {
      method: 'POST',
      body: { targetTableId, targetTableName, targetFloorId, targetFloorName, restaurantId },
    });
  }

  // Saved Carts (parked orders & templates — separate from orders, no side effects)
  async getSavedCarts(restaurantId, type = null) {
    const query = type ? `?type=${type}` : '';
    return this.request(`/api/saved-carts/${restaurantId}${query}`);
  }

  async createSavedCart(cartData, extraOptions = {}) {
    return this.request('/api/saved-carts', {
      method: 'POST',
      body: cartData,
      ...extraOptions,
    });
  }

  async updateSavedCart(cartId, updateData) {
    return this.request(`/api/saved-carts/${cartId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async deleteSavedCart(cartId) {
    return this.request(`/api/saved-carts/${cartId}`, {
      method: 'DELETE',
    });
  }

  // Payment endpoints
  async createPayment(orderData) {
    return this.request('/api/payments/create', {
      method: 'POST',
      body: orderData,
    });
  }

  async verifyPayment(paymentData) {
    return this.request('/api/payments/verify', {
      method: 'POST',
      body: paymentData,
    });
  }

  async completeOrder(orderId) {
    return this.request(`/api/orders/${orderId}/complete`, {
      method: 'POST',
    });
  }

  // Category Management APIs
  async getCategories(restaurantId) {
    return this.cachedGet(`/api/categories/${restaurantId}`, 10 * 60 * 1000); // 10 min
  }

  async createCategory(restaurantId, categoryData) {
    const result = await this.request(`/api/categories/${restaurantId}`, {
      method: 'POST',
      body: categoryData,
    });
    this.invalidateCache(`/api/categories/${restaurantId}`);
    this.invalidateCache(`/api/menus/${restaurantId}`); // Dashboard reads category names from the menu response — must refresh too
    return result;
  }

  async updateCategory(restaurantId, categoryId, categoryData) {
    const result = await this.request(`/api/categories/${restaurantId}/${categoryId}`, {
      method: 'PATCH',
      body: categoryData,
    });
    this.invalidateCache(`/api/categories/${restaurantId}`);
    this.invalidateCache(`/api/menus/${restaurantId}`); // Dashboard reads category names from the menu response — must refresh too
    return result;
  }

  async deleteCategory(restaurantId, categoryId) {
    const result = await this.request(`/api/categories/${restaurantId}/${categoryId}`, {
      method: 'DELETE',
    });
    this.invalidateCache(`/api/categories/${restaurantId}`);
    this.invalidateCache(`/api/menus/${restaurantId}`); // Dashboard reads category names from the menu response — must refresh too
    return result;
  }

  // Analytics endpoints
  async getAnalytics(restaurantId, period = '7d', options = {}) {
    const params = new URLSearchParams({ period });
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    return this.request(`/api/analytics/${restaurantId}?${params.toString()}`);
  }

  async getTableAnalytics(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.date) params.append('date', options.date);
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/tables/${restaurantId}/analytics${qs ? '?' + qs : ''}`);
  }

  async getHourlySales(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    if (options.orderType) params.append('orderType', options.orderType);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/hourly-sales${qs ? '?' + qs : ''}`);
  }

  async getMenuEngineering(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/menu-engineering${qs ? '?' + qs : ''}`);
  }

  async getReprintLog(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/reprint-log${qs ? '?' + qs : ''}`);
  }

  async getStaffSales(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/staff-sales${qs ? '?' + qs : ''}`);
  }

  // Daily Diary (manager's anticipation & assessment + incidents; posSettings.dailyDiary)
  async getDiary(restaurantId, { from, to } = {}) {
    const q = new URLSearchParams(); if (from) q.append('from', from); if (to) q.append('to', to);
    return this.request(`/api/diary/${restaurantId}?${q.toString()}`);
  }
  async getDiaryDay(restaurantId, date) {
    return this.request(`/api/diary/${restaurantId}/day/${date}`);
  }
  async saveDiaryDay(restaurantId, date, body) {
    return this.request(`/api/diary/${restaurantId}/day/${date}`, { method: 'PUT', body });
  }
  async getDiaryIncidents(restaurantId, status = 'open') {
    return this.request(`/api/diary/${restaurantId}/incidents?status=${encodeURIComponent(status)}`);
  }

  // Team incentives by station (stations from the rota settings, team from shifts + attendance)
  async getTeamSales(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/team-sales${qs ? '?' + qs : ''}`);
  }

  async getPromotionReport(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/promotion-report${qs ? '?' + qs : ''}`);
  }

  async getSplitBills(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/split-bills${qs ? '?' + qs : ''}`);
  }

  async getCompReport(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/comp-report${qs ? '?' + qs : ''}`);
  }

  async getAuditTrail(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    if (options.actionType) params.append('actionType', options.actionType);
    // tz: added by request() as the numeric offset the backend's parseTZ reads (restaurant timezone
    // aware). An IANA name here ("Asia/Kolkata") was ignored → report bucketed by the server clock.
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/audit-trail${qs ? '?' + qs : ''}`);
  }

  async logReprint(orderId) {
    return this.request(`/api/orders/${orderId}/reprint-log`, { method: 'POST' });
  }

  // ── Staff Access Rules ──
  // Latest rules for the logged-in staff (kept by StaffAccessGate; null / restricted:false = none)
  setStaffAccess(v) { this._staffAccess = v || null; }
  getStaffAccess() { return this._staffAccess || null; }
  async getStaffAccessMe(restaurantId, { fresh = false } = {}) {
    return this.request(`/api/staff-access/${restaurantId}/me${fresh ? '?fresh=1' : ''}`);
  }
  async staffAccessOverride(restaurantId, { staffId, pin, minutes } = {}) {
    return this.request(`/api/staff-access/${restaurantId}/override`, { method: 'POST', body: JSON.stringify({ staffId, pin, minutes }) });
  }
  async getMySales(restaurantId, period = 'today') {
    return this.request(`/api/staff-access/${restaurantId}/my-sales?period=${encodeURIComponent(period)}`);
  }
  async transferOrder(orderId, toStaffId) {
    return this.request(`/api/orders/${orderId}/transfer`, { method: 'POST', body: JSON.stringify({ toStaffId }) });
  }

  async getDailySummary(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.date) params.append('date', options.date);
    if (options.period) params.append('period', options.period);
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.subRestaurantId) params.append('subRestaurantId', options.subRestaurantId);
    const qs = params.toString();
    const endpoint = `/api/analytics/${restaurantId}/daily-summary${qs ? '?' + qs : ''}`;
    // Home-page report: on the local-server app, the hub only aggregates orders rung up ON this hub,
    // so its daily summary undercounts online/other-terminal sales. When internet is available read the
    // AUTHORITATIVE cloud summary; fall back to the local server offline or on failure. Scoped to server
    // mode; the normal cloud app is unaffected. (Mirrors getOrders / getMenu.)
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isServerApp() && online && this.cloudBase()) {
      try {
        return await this.request(endpoint, { baseOverride: this.cloudBase() });
      } catch (e) {
        console.warn('[getDailySummary] cloud fetch failed — falling back to local server:', e?.message);
      }
    }
    return this.request(endpoint);
  }

  async getCancelledOrdersReport(restaurantId, options = {}) {
    const params = new URLSearchParams();
    if (options.period) params.append('period', options.period);
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.type) params.append('type', options.type);
    const qs = params.toString();
    return this.request(`/api/analytics/${restaurantId}/cancelled-orders${qs ? '?' + qs : ''}`);
  }

  // Table management endpoints
  async getTables(restaurantId) {
    return this.request(`/api/tables/${restaurantId}`);
  }

  async createTable(restaurantId, tableData) {
    return this.request(`/api/tables/${restaurantId}`, {
      method: 'POST',
      body: tableData,
    });
  }

  async bulkCreateTables(restaurantId, bulkData) {
    return this.request(`/api/tables/${restaurantId}/bulk`, {
      method: 'POST',
      body: bulkData,
    });
  }

  async resetAllTables(restaurantId) {
    return this.request(`/api/tables/${restaurantId}/reset-all`, {
      method: 'POST',
    });
  }

  async updateTableStatus(tableId, status, orderId = null, restaurantId = null) {
    const body = { status };
    if (orderId) body.orderId = orderId;
    if (restaurantId) body.restaurantId = restaurantId;
    
    return this.request(`/api/tables/${tableId}/status`, {
      method: 'PATCH',
      body,
    });
  }

  async updateTable(tableId, updateData, restaurantId = null) {
    const body = { ...updateData };
    if (restaurantId) body.restaurantId = restaurantId;
    
    return this.request(`/api/tables/${tableId}`, {
      method: 'PATCH',
      body,
    });
  }

  async deleteTable(tableId, restaurantId = null) {
    const body = {};
    if (restaurantId) body.restaurantId = restaurantId;

    return this.request(`/api/tables/${tableId}`, {
      method: 'DELETE',
      body,
    });
  }

  // Merge two or more tables into one non-destructive group (primary + secondaries).
  async mergeTables(restaurantId, primaryTableId, tableIds) {
    return this.request(`/api/tables/${restaurantId}/merge`, {
      method: 'POST',
      body: { primaryTableId, tableIds },
    });
  }

  // Un-merge a group by its primary table id.
  async unmergeTables(restaurantId, primaryTableId) {
    return this.request(`/api/tables/${restaurantId}/unmerge`, {
      method: 'POST',
      body: { primaryTableId },
    });
  }

  // #1b — Merge several open orders/checks into ONE bill (the primary). The source orders
  // become status 'merged' and all their tables point at the primary's combined bill.
  async mergeOrders(restaurantId, primaryOrderId, sourceOrderIds) {
    return this.request('/api/orders/merge', {
      method: 'POST',
      body: { restaurantId, primaryOrderId, sourceOrderIds },
    });
  }

  // Split one table into N sub-tables (e.g. 7 → 7A/7B/7C). Each becomes a real,
  // independently-billable table. count = 2..8.
  async splitTable(restaurantId, tableId, count) {
    return this.request(`/api/tables/${restaurantId}/split`, {
      method: 'POST',
      body: { tableId, count },
    });
  }

  // Un-split: remove a table's sub-tables and restore it (all sub-tables must be free).
  async unsplitTable(restaurantId, tableId) {
    return this.request(`/api/tables/${restaurantId}/unsplit`, {
      method: 'POST',
      body: { tableId },
    });
  }

  // Dynamic parties: add another independent party (check) to a table on demand (base stays
  // Party A; siblings 7-B/7-C). Returns { party }. Optional partyName (guest name).
  async addTableParty(restaurantId, tableId, partyName) {
    return this.request(`/api/tables/${restaurantId}/add-party`, {
      method: 'POST',
      body: { tableId, partyName: partyName || null },
    });
  }
  // Remove an empty party (no active order).
  async removeTableParty(restaurantId, tableId) {
    return this.request(`/api/tables/${restaurantId}/remove-party`, {
      method: 'POST',
      body: { tableId },
    });
  }

  // Transfer an order/table to another server (waiter). Metadata only.
  async transferServer(orderId, { waiterId = null, waiterName = null, restaurantId = null } = {}) {
    return this.request(`/api/orders/${orderId}/transfer-server`, {
      method: 'POST',
      body: { waiterId, waiterName, restaurantId },
    });
  }

  // Assign (or clear, pass nulls) the server on a single table.
  async assignTableServer(tableId, { restaurantId, waiterId = null, waiterName = null }) {
    return this.request(`/api/tables/${tableId}/assign-server`, {
      method: 'PATCH',
      body: { restaurantId, waiterId, waiterName },
    });
  }

  // Assign a server to every table in a section or floor.
  async assignSectionServer(restaurantId, { section = null, floorId = null, waiterId = null, waiterName = null }) {
    return this.request(`/api/tables/${restaurantId}/assign-section-server`, {
      method: 'POST',
      body: { section, floorId, waiterId, waiterName },
    });
  }

  // ── Walk-in waitlist ──
  async getWaitlist(restaurantId) {
    return this.request(`/api/waitlist/${restaurantId}`);
  }
  async addWaitlist(restaurantId, entry) {
    return this.request(`/api/waitlist/${restaurantId}`, { method: 'POST', body: entry });
  }
  async updateWaitlist(restaurantId, entryId, update) {
    return this.request(`/api/waitlist/${restaurantId}/${entryId}`, { method: 'PATCH', body: update });
  }
  async notifyWaitlist(restaurantId, entryId) {
    return this.request(`/api/waitlist/${restaurantId}/${entryId}/notify`, { method: 'POST', body: {} });
  }

  // Save the drag-and-drop floor-plan layout for a floor.
  async saveFloorLayout(restaurantId, floorId, tables) {
    return this.request(`/api/tables/${restaurantId}/layout`, {
      method: 'POST',
      body: { floorId, tables },
    });
  }

  // Floor management endpoints
  // NOT cached — floors contain table statuses which change with every order
  async getFloors(restaurantId) {
    return this.request(`/api/floors/${restaurantId}`);
  }

  async createFloor(restaurantId, floorData) {
    const result = await this.request(`/api/floors/${restaurantId}`, {
      method: 'POST',
      body: floorData,
    });
    this.invalidateCache(`/api/floors/${restaurantId}`);
    return result;
  }

  async updateFloor(floorId, updateData) {
    const result = await this.request(`/api/floors/${floorId}`, {
      method: 'PATCH',
      body: updateData,
    });
    this.invalidateCache('/api/floors/');
    return result;
  }

  async reorderFloors(restaurantId, floorOrder) {
    const result = await this.request(`/api/floors/reorder/${restaurantId}`, {
      method: 'PATCH',
      body: { floorOrder },
    });
    this.invalidateCache('/api/floors/');
    return result;
  }

  async reorderTables(restaurantId, floorId, tableOrder) {
    const result = await this.request(`/api/tables/reorder/${restaurantId}`, {
      method: 'PATCH',
      body: { floorId, tableOrder },
    });
    this.invalidateCache('/api/floors/');
    this.invalidateCache('/api/tables/');
    return result;
  }

  // Reorder the public menu: itemOrder = item IDs top-to-bottom, categoryOrder = category names.
  async reorderMenu(restaurantId, { itemOrder, categoryOrder } = {}) {
    const result = await this.request(`/api/menus/reorder/${restaurantId}`, {
      method: 'PATCH',
      body: { ...(itemOrder ? { itemOrder } : {}), ...(categoryOrder ? { categoryOrder } : {}) },
    });
    // Bust BOTH caches: the menu (items) AND the categories list (folder order is derived from
    // getCategories, cached separately). Without the categories bust the new order only appears
    // after a hard page refresh (which recreates the in-memory cache).
    this.invalidateCache('/api/menus/');
    this.invalidateCache('/api/categories/');
    return result;
  }

  // ── Biometric attendance (ZKTeco/eSSL/Realtime) ──────────────────────────
  getBiometricSetupInfo(restaurantId) { return this.request(`/api/biometric/setup-info/${restaurantId}`); }
  getBiometricDevices(restaurantId) { return this.request(`/api/biometric/devices/${restaurantId}`); }
  registerBiometricDevice(restaurantId, serialNumber, name) {
    return this.request(`/api/biometric/devices/${restaurantId}`, { method: 'POST', body: { serialNumber, name } });
  }
  removeBiometricDevice(restaurantId, sn) { return this.request(`/api/biometric/devices/${restaurantId}/${sn}`, { method: 'DELETE' }); }
  getBiometricUnclaimed() { return this.request(`/api/biometric/unclaimed`); }
  getBiometricMappings(restaurantId) { return this.request(`/api/biometric/mappings/${restaurantId}`); }
  setBiometricMapping(restaurantId, deviceUserId, staffId, staffName, role) {
    return this.request(`/api/biometric/mappings/${restaurantId}`, { method: 'POST', body: { deviceUserId, staffId, staffName, role } });
  }
  deleteBiometricMapping(restaurantId, deviceUserId) { return this.request(`/api/biometric/mappings/${restaurantId}/${deviceUserId}`, { method: 'DELETE' }); }
  getBiometricDiagnostics(restaurantId, sn) { return this.request(`/api/biometric/diagnostics/${restaurantId}/${sn}`); }
  getBiometricDeviceLogs(restaurantId, sn, limit = 100) { return this.request(`/api/biometric/devices/${restaurantId}/${sn}/logs?limit=${limit}`); }
  getBiometricDeviceUsers(restaurantId) { return this.request(`/api/biometric/device-users/${restaurantId}`); }
  refreshBiometricDeviceUsers(restaurantId) { return this.request(`/api/biometric/device-users/${restaurantId}/refresh`, { method: 'POST', body: {} }); }
  getBiometricPunchesDay(restaurantId, date) { return this.request(`/api/biometric/punches-day/${restaurantId}?date=${encodeURIComponent(date)}`); }

  async deleteFloor(floorId, restaurantId) {
    const result = await this.request(`/api/floors/${floorId}?restaurantId=${restaurantId}`, {
      method: 'DELETE',
    });
    this.invalidateCache('/api/floors/');
    return result;
  }

  // Table booking endpoints
  async createBooking(restaurantId, bookingData) {
    return this.request(`/api/bookings/${restaurantId}`, {
      method: 'POST',
      body: bookingData,
    });
  }

  async getBookings(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/bookings/${restaurantId}${queryString}`);
  }

  async updateBooking(bookingId, updateData) {
    return this.request(`/api/bookings/${bookingId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async cancelBooking(bookingId) {
    return this.request(`/api/bookings/${bookingId}`, {
      method: 'DELETE',
    });
  }

  // Space booking endpoints
  async getOwnerSpaces() {
    return this.request('/api/space-booking/spaces');
  }

  async updateSpaceSettings(spaceId, settings) {
    return this.request(`/api/space-booking/spaces/${spaceId}/settings`, {
      method: 'PATCH',
      body: settings,
    });
  }

  async getSpaceBookings(filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/space-booking/bookings${queryString}`);
  }

  async updateSpaceBookingStatus(bookingId, data) {
    return this.request(`/api/space-booking/bookings/${bookingId}/status`, {
      method: 'PATCH',
      body: data,
    });
  }

  // Utility endpoints
  async seedData(restaurantId) {
    return this.request(`/api/seed-data/${restaurantId}`, {
      method: 'POST',
    });
  }

  async seedDefaultMenu(restaurantId, countryCode = 'IN') {
    const result = await this.request(`/api/restaurants/${restaurantId}/seed-default`, {
      method: 'POST',
      body: { countryCode },
    });
    this.invalidateCache('/api/restaurants');
    this.invalidateCache(`/api/menus/${restaurantId}`);
    return result;
  }

  // AI localized starter menu — real local dishes + prices for the store's country/cuisine.
  async generateAiStarterMenu(restaurantId, opts = {}) {
    const result = await this.request(`/api/restaurants/${restaurantId}/ai-starter-menu`, {
      method: 'POST',
      body: opts, // { businessType, countryCode, countryName, cuisine } — all optional (server reads the restaurant)
    });
    this.invalidateCache('/api/restaurants');
    this.invalidateCache(`/api/menus/${restaurantId}`);
    return result;
  }

  async seedOrders(restaurantId) {
    return this.request(`/api/seed-orders/${restaurantId}`, {
      method: 'POST',
    });
  }

  async getWaiters(restaurantId) {
    return this.request(`/api/waiters/${restaurantId}`);
  }

  // Staff Management endpoints
  async getStaff(restaurantId) {
    return this.request(`/api/staff/${restaurantId}`);
  }

  // ── Staff documents (ID / contract upload) ───────────────────────────
  async uploadStaffDocument(staffId, formData) {
    // formData: FormData with 'document' (file) and optional 'name'
    return this.request(`/api/staff/${staffId}/documents`, { method: 'POST', body: formData });
  }
  async deleteStaffDocument(staffId, url) {
    return this.request(`/api/staff/${staffId}/documents`, { method: 'DELETE', body: { url } });
  }

  // Open a private (encrypted, logged-in only) staff file in a new tab. `path` = API path, e.g.
  // /api/staff/:id/documents/file/:fileId. Older documents with a direct https link open as before.
  async openPrivateFile(path) {
    if (/^https?:\/\//i.test(String(path || ''))) { window.open(path, '_blank', 'noopener'); return; }
    const win = window.open('', '_blank'); // opened now so pop-up blockers allow it
    try {
      const token = this.getToken();
      const res = await fetch(`${getApiBase()}${path}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Could not open the file');
      }
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (win) win.close();
      throw e;
    }
  }

  // ── Staff ID & licence documents (any country; staffId 'me' = the signed-in person) ──
  async getStaffIdDocuments(staffId) {
    return this.request(`/api/staff/${staffId || 'me'}/id-documents`);
  }
  async saveStaffIdDocuments(staffId, documents) {
    return this.request(`/api/staff/${staffId || 'me'}/id-documents`, { method: 'PUT', body: { documents } });
  }
  async uploadStaffIdFile(staffId, file) {
    const fd = new FormData();
    fd.append('file', file);
    return this.request(`/api/staff/${staffId || 'me'}/id-documents/files`, { method: 'POST', body: fd });
  }
  async openStaffIdFile(staffId, fileId) {
    return this.openPrivateFile(`/api/staff/${staffId || 'me'}/id-documents/files/${fileId}`);
  }

  // ── Staff HR profile (personal & emergency contact, health, experience) — owner / admin ──
  async getStaffProfile(staffId) {
    return this.request(`/api/staff/${staffId}/profile`);
  }
  async saveStaffProfile(staffId, profile) {
    return this.request(`/api/staff/${staffId}/profile`, { method: 'PUT', body: { profile } });
  }
  // The signed-in staff member's own profile (My Pay → My Profile).
  async getMyStaffProfile() {
    return this.request('/api/staff/me/profile');
  }
  async saveMyStaffProfile(profile) {
    return this.request('/api/staff/me/profile', { method: 'PUT', body: { profile } });
  }
  // Staff whose profile the caller may open (managers: the staff they manage).
  // Staff for the Books pickers when the full staff list isn't allowed (managers): only the
  // people this user may manage.
  async getPayrollStaff(restaurantId) {
    return this.request(`/api/payroll/${restaurantId}/staff`);
  }
  async getStaffProfilesList(restaurantId) {
    return this.request(`/api/staff-profiles/${restaurantId}`);
  }

  // ── Staff advances (HR) ──────────────────────────────────────────────
  async getStaffAdvances(restaurantId, options = {}) {
    const q = new URLSearchParams(Object.entries(options).filter(([, v]) => v != null && v !== '')).toString();
    return this.request(`/api/staff-advances/${restaurantId}${q ? `?${q}` : ''}`);
  }
  async createStaffAdvance(restaurantId, data) {
    return this.request(`/api/staff-advances/${restaurantId}`, { method: 'POST', body: data });
  }
  async updateStaffAdvance(restaurantId, advanceId, data) {
    return this.request(`/api/staff-advances/${restaurantId}/${advanceId}`, { method: 'PATCH', body: data });
  }
  // Remove = kept as "Removed" (with the reason) on the server, restorable — never erased.
  async deleteStaffAdvance(restaurantId, advanceId, reason = '') {
    const q = reason ? `?reason=${encodeURIComponent(reason)}` : '';
    return this.request(`/api/staff-advances/${restaurantId}/${advanceId}${q}`, { method: 'DELETE', body: { reason } });
  }
  async restoreStaffAdvance(restaurantId, advanceId) {
    return this.request(`/api/staff-advances/${restaurantId}/${advanceId}`, { method: 'PATCH', body: { restore: true } });
  }

  // ── Staff bonuses (HR) ───────────────────────────────────────────────
  async getStaffBonuses(restaurantId, options = {}) {
    const q = new URLSearchParams(Object.entries(options).filter(([, v]) => v != null && v !== '')).toString();
    return this.request(`/api/staff-bonuses/${restaurantId}${q ? `?${q}` : ''}`);
  }
  async createStaffBonus(restaurantId, data) {
    return this.request(`/api/staff-bonuses/${restaurantId}`, { method: 'POST', body: data });
  }
  async updateStaffBonus(restaurantId, bonusId, data) {
    return this.request(`/api/staff-bonuses/${restaurantId}/${bonusId}`, { method: 'PATCH', body: data });
  }
  // Remove = kept as "Removed" (with the reason) on the server, restorable — never erased.
  async deleteStaffBonus(restaurantId, bonusId, reason = '') {
    const q = reason ? `?reason=${encodeURIComponent(reason)}` : '';
    return this.request(`/api/staff-bonuses/${restaurantId}/${bonusId}${q}`, { method: 'DELETE', body: { reason } });
  }
  async restoreStaffBonus(restaurantId, bonusId) {
    return this.request(`/api/staff-bonuses/${restaurantId}/${bonusId}`, { method: 'PATCH', body: { restore: true } });
  }

  // ── Staff appraisals (HR) ────────────────────────────────────────────
  async getStaffAppraisals(restaurantId, options = {}) {
    const q = new URLSearchParams(Object.entries(options).filter(([, v]) => v != null && v !== '')).toString();
    return this.request(`/api/staff-appraisals/${restaurantId}${q ? `?${q}` : ''}`);
  }
  async createStaffAppraisal(restaurantId, data) {
    return this.request(`/api/staff-appraisals/${restaurantId}`, { method: 'POST', body: data });
  }
  async updateStaffAppraisal(restaurantId, appraisalId, data) {
    return this.request(`/api/staff-appraisals/${restaurantId}/${appraisalId}`, { method: 'PATCH', body: data });
  }
  // Remove = kept as "Removed" (who / when / why), restorable — never erased
  async deleteStaffAppraisal(restaurantId, appraisalId, reason = '') {
    const q = reason ? `?reason=${encodeURIComponent(reason)}` : '';
    return this.request(`/api/staff-appraisals/${restaurantId}/${appraisalId}${q}`, { method: 'DELETE', body: { reason } });
  }
  async restoreStaffAppraisal(restaurantId, appraisalId) {
    return this.request(`/api/staff-appraisals/${restaurantId}/${appraisalId}`, { method: 'PATCH', body: { restore: true } });
  }

  // Terminal-lock PIN
  async verifyStaffPin(restaurantId, pin) {
    return this.request(`/api/staff/${restaurantId}/verify-pin`, { method: 'POST', body: { pin } });
  }
  async updateStaffPin(staffId, { pin, enabled } = {}) {
    return this.request(`/api/staff/${staffId}/pin`, { method: 'PATCH', body: { pin, enabled } });
  }

  // Set the CURRENT logged-in user's own terminal PIN (server resolves identity from the JWT).
  async updateMyPin({ pin, enabled } = {}) {
    return this.request('/api/staff/me/pin', { method: 'PATCH', body: { pin, enabled } });
  }

  // Whether the current user has an APPROVAL PIN set (unlock terminal + approve completed-order
  // edits) — distinct from getPinStatus(), which reports the LOGIN PIN.
  async getApprovalPinStatus() {
    return this.request('/api/staff/me/pin/status');
  }

  // Food court mode (backend routes/foodCourt.js): stalls settings, settlement report, stall owner view.
  async getFoodCourtSettings(restaurantId) {
    return this.request(`/api/food-court/${restaurantId}/settings`);
  }

  async saveFoodCourtSettings(restaurantId, settings) {
    return this.request(`/api/food-court/${restaurantId}/settings`, { method: 'PUT', body: settings });
  }

  async getFoodCourtReport(restaurantId, startDate, endDate) {
    return this.request(`/api/food-court/${restaurantId}/report?startDate=${startDate}&endDate=${endDate}`);
  }

  async getMyStall() {
    return this.request('/api/food-court/me');
  }

  async getMyStallReport(startDate, endDate) {
    return this.request(`/api/food-court/me/report?startDate=${startDate}&endDate=${endDate}`);
  }

  async addStaff(restaurantId, staffData) {
    return this.request(`/api/staff/${restaurantId}`, {
      method: 'POST',
      body: staffData,
    });
  }

  async updateStaff(staffId, updateData) {
    return this.request(`/api/staff/${staffId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async deleteStaff(staffId) {
    return this.request(`/api/staff/${staffId}`, {
      method: 'DELETE',
    });
  }

  // Multi-restaurant staff access
  async getStaffRestaurants(staffId) {
    return this.request(`/api/staff/${staffId}/restaurants`);
  }

  async assignStaffRestaurant(staffId, restaurantId) {
    return this.request(`/api/staff/${staffId}/restaurants`, {
      method: 'POST',
      body: { restaurantId },
    });
  }

  async removeStaffRestaurant(staffId, restaurantId) {
    return this.request(`/api/staff/${staffId}/restaurants/${restaurantId}`, {
      method: 'DELETE',
    });
  }

  // Bulk staff upload
  async bulkUploadStaff(restaurantId, formData) {
    const url = `${getApiBase()}/api/bulk-staff/${restaurantId}/extract`;
    const token = this.getToken();
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
      headers: { ...(token && { Authorization: `Bearer ${token}` }) },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to extract staff data');
    return data;
  }

  async bulkExtractStaffFromText(restaurantId, text) {
    return this.request(`/api/bulk-staff/${restaurantId}/extract`, {
      method: 'POST',
      body: { text },
    });
  }

  async bulkSaveStaff(restaurantId, staff) {
    return this.request(`/api/bulk-staff/${restaurantId}/save`, {
      method: 'POST',
      body: { staff },
    });
  }

  async switchRestaurant(restaurantId) {
    return this.request('/api/auth/staff/switch-restaurant', {
      method: 'POST',
      body: { restaurantId },
    });
  }

  // User Page Access
  async getUserPageAccess() {
    // Include selectedRestaurantId so backend can look up superAdminDisabledPages
    // (owners may not have restaurantId on their user doc since they can own multiple restaurants)
    const rid = typeof window !== 'undefined' ? localStorage.getItem('selectedRestaurantId') : null;
    const query = rid ? `?restaurantId=${encodeURIComponent(rid)}` : '';
    return this.request(`/api/user/page-access${query}`);
  }

  // Intelligent Chatbot
  async intelligentChatbotQuery(query, restaurantId, userId, context = {}) {
    return this.post('/api/chatbot/intelligent-query', {
      query,
      restaurantId,
      userId,
      context
    });
  }

  // User Profile
  async getUserProfile() {
    return this.request('/api/user/profile');
  }

  async updateUserPreferences(preferences) {
    return this.request('/api/user/preferences', {
      method: 'PATCH',
      body: preferences,
    });
  }

  async staffLogin(loginId, password) {
    const response = await this.request('/api/auth/staff/login', {
      method: 'POST',
      body: { loginId, password },
    });
    
    if (response.token) {
      this.setToken(response.token);
    }
    
    return response;
  }

  // PIN Login endpoints
  async pinLogin(identifier, pin) {
    const response = await this.request('/api/auth/pin/login', {
      method: 'POST',
      body: { identifier, pin, platform: 'dine-frontend' },
    });
    if (response.token) {
      this.setToken(response.token);
    }
    return response;
  }

  async getPinStatus() {
    return this.request('/api/auth/pin/status');
  }

  async setPin(pin, confirmPin) {
    return this.request('/api/auth/pin/set', {
      method: 'POST',
      body: { pin, confirmPin },
    });
  }

  async changePin(currentPin, newPin, confirmNewPin) {
    return this.request('/api/auth/pin/change', {
      method: 'POST',
      body: { currentPin, newPin, confirmNewPin },
    });
  }

  async disablePin(currentPin) {
    return this.request('/api/auth/pin/disable', {
      method: 'POST',
      body: { currentPin },
    });
  }

  async updateFeatures(notAllowedPages) {
    return this.request('/api/user/features', {
      method: 'PATCH',
      body: { notAllowedPages },
    });
  }

  // KOT (Kitchen Order Ticket) endpoints
  async getKotOrders(restaurantId, status = null) {
    const query = status ? `?status=${status}` : '';
    return this.request(`/api/kot/${restaurantId}${query}`);
  }

  async updateKotStatus(orderId, status, notes = null) {
    return this.request(`/api/kot/${orderId}/status`, {
      method: 'PATCH',
      body: { status, ...(notes && { notes }) },
    });
  }

  async getKotDetails(restaurantId, orderId) {
    return this.request(`/api/kot/${restaurantId}/${orderId}`);
  }

  async startCooking(orderId) {
    return this.request(`/api/kot/${orderId}/status`, {
      method: 'PATCH',
      body: { 
        status: 'preparing',
        cookingStartTime: new Date().toISOString()
      }
    });
  }

  async markReady(orderId) {
    return this.request(`/api/kot/${orderId}/status`, {
      method: 'PATCH',
      body: { 
        status: 'ready',
        cookingEndTime: new Date().toISOString()
      }
    });
  }

  async markServed(orderId) {
    return this.request(`/api/kot/${orderId}/status`, {
      method: 'PATCH',
      body: { status: 'served' },
    });
  }

  async completeOrder(orderId) {
    return this.request(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      body: { status: 'completed' },
    });
  }

  async cancelOrder(orderId, reason = '') {
    return this.request(`/api/orders/${orderId}/cancel`, {
      method: 'PATCH',
      body: { reason },
    });
  }

  async lookupCustomerByCard(cardNumber, restaurantId) {
    return this.request(`/api/customers/lookup-card/${encodeURIComponent(cardNumber)}?restaurantId=${restaurantId}`);
  }

  async linkCustomerCard(customerId, data) {
    return this.request(`/api/customers/${customerId}/link-card`, {
      method: 'POST',
      body: data,
    });
  }

  async restoreOrder(orderId, reason = '') {
    return this.request(`/api/orders/${orderId}/restore`, {
      method: 'PATCH',
      body: { reason },
    });
  }

  async getStaffCredentials(staffId) {
    return this.request(`/api/staff/${staffId}/credentials`);
  }

  async resetStaffPassword(staffId, body = {}) {
    return this.request(`/api/staff/${staffId}/reset-password`, {
      method: 'POST',
      body,
    });
  }

  async deleteStaff(staffId) {
    return this.request(`/api/staff/${staffId}`, {
      method: 'DELETE',
    });
  }

  // Shift Scheduling APIs
  async getShifts(restaurantId, startDate, endDate) {
    const params = new URLSearchParams();
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}${params.toString() ? '?' + params.toString() : ''}`);
  }

  async createShift(restaurantId, shiftData) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}`, {
      method: 'POST',
      body: shiftData,
    });
  }

  async deleteShift(shiftId) {
    return this.request(`/api/shift-scheduling/shifts/${shiftId}`, {
      method: 'DELETE',
    });
  }

  async bulkCreateShifts(restaurantId, shifts) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/bulk`, {
      method: 'POST',
      body: { shifts },
    });
  }

  async autoGenerateShifts(restaurantId, startDate, endDate, preferences, shiftTypes) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/auto-generate`, {
      method: 'POST',
      body: { startDate, endDate, preferences, shiftTypes },
    });
  }

  async getStaffAvailability(staffId) {
    return this.request(`/api/shift-scheduling/availability/${staffId}`);
  }

  // payload = { availability, unavailableDates, preferences } (a bare object is treated as legacy preferences)
  async updateStaffAvailability(staffId, payload) {
    const body = payload && (payload.availability !== undefined || payload.unavailableDates !== undefined || payload.preferences !== undefined)
      ? payload : { preferences: payload };
    return this.request(`/api/shift-scheduling/availability/${staffId}`, { method: 'POST', body });
  }

  async getAllStaffAvailability(restaurantId) {
    return this.request(`/api/shift-scheduling/availability-all/${restaurantId}`);
  }

  // Publish every draft in the range and send each staff member their schedule.
  // Urgent: need extra staff — creates + publishes open shift(s) and alerts the staff who can take them.
  async requestUrgentStaff(restaurantId, body) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/urgent-need`, { method: 'POST', body });
  }

  async publishShifts(restaurantId, startDate, endDate, notify = true) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/publish`, { method: 'POST', body: { startDate, endDate, notify } });
  }

  async getMyShifts(restaurantId, startDate, endDate) {
    const q = new URLSearchParams();
    if (startDate) q.append('startDate', startDate);
    if (endDate) q.append('endDate', endDate);
    return this.request(`/api/shift-scheduling/my-shifts/${restaurantId}${q.toString() ? '?' + q.toString() : ''}`);
  }

  // Incentive on an open shift (owner / admin / manager). amount 0 / null removes it.
  async setShiftIncentive(restaurantId, shiftId, { amount, note }) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/${shiftId}/incentive`, {
      method: 'POST',
      body: { amount, note },
    });
  }

  async decideShiftClaim(restaurantId, shiftId, staffId, approve) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/${shiftId}/claims/${staffId}/decide`, { method: 'POST', body: { approve } });
  }

  async decideShiftSwap(restaurantId, shiftId, approve) {
    return this.request(`/api/shift-scheduling/shifts/${restaurantId}/${shiftId}/swap/decide`, { method: 'POST', body: { approve } });
  }

  async getShiftHoursReport(restaurantId, startDate, endDate) {
    return this.request(`/api/shift-scheduling/report/${restaurantId}?startDate=${startDate}&endDate=${endDate}`);
  }

  // Staff → Activity: active now / used app on a date / login history (owner, admin, manager)
  async getStaffActivity(restaurantId, date) {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return this.request(`/api/staff-activity/${restaurantId}${qs}`);
  }

  async getShiftSettings(restaurantId) {
    return this.request(`/api/shift-scheduling/settings/${restaurantId}`);
  }

  async updateShiftSettings(restaurantId, settings) {
    return this.request(`/api/shift-scheduling/settings/${restaurantId}`, {
      method: 'POST',
      body: settings,
    });
  }

  // Cash Register / Shift Management
  openRegister(restaurantId, data) { return this.request(`/api/register/${restaurantId}/open`, { method: 'POST', body: data }); }
  getCurrentRegister(restaurantId) { return this.request(`/api/register/${restaurantId}/current`); }
  registerTransaction(registerId, data) { return this.request(`/api/register/${registerId}/transaction`, { method: 'POST', body: data }); }
  closeRegister(registerId, data) { return this.request(`/api/register/${registerId}/close`, { method: 'POST', body: data }); }
  getRegisterHistory(restaurantId, params) { const qs = params ? '?' + new URLSearchParams(params).toString() : ''; return this.request(`/api/register/${restaurantId}/history${qs}`); }
  getXReport(registerId) { return this.request(`/api/register/${registerId}/x-report`); }

  // Shifts & Cash (Per-Staff)
  openShift(restaurantId, data) { return this.request(`/api/shifts-cash/${restaurantId}/open`, { method: 'POST', body: data }); }
  getCurrentShift(restaurantId) { return this.request(`/api/shifts-cash/${restaurantId}/current`); }
  closeShift(shiftId, data) { return this.request(`/api/shifts-cash/${shiftId}/close`, { method: 'POST', body: data }); }
  // Daily auto-close of open shifts at closing time + entering the cash count later
  getShiftAutoClose(restaurantId) { return this.request(`/api/shifts-cash/${restaurantId}/auto-close`); }
  saveShiftAutoClose(restaurantId, data) { return this.request(`/api/shifts-cash/${restaurantId}/auto-close`, { method: 'PUT', body: data }); }
  countShift(shiftId, data) { return this.request(`/api/shifts-cash/${shiftId}/count`, { method: 'POST', body: data }); }
  // Every business day with its sales and the shifts that covered it (owner / admin / manager)
  getShiftsByDay(restaurantId, { startDate, endDate } = {}) {
    const q = new URLSearchParams();
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    const qs = q.toString();
    return this.request(`/api/shifts-cash/${restaurantId}/by-day${qs ? `?${qs}` : ''}`);
  }
  shiftCashInOut(shiftId, data) { return this.request(`/api/shifts-cash/${shiftId}/cash-in-out`, { method: 'POST', body: data }); }
  getAllActiveShifts(restaurantId) { return this.request(`/api/shifts-cash/${restaurantId}/active-all`); }
  getShiftCashVariance(restaurantId, params) { const qs = params ? '?' + new URLSearchParams(params).toString() : ''; return this.request(`/api/shifts-cash/${restaurantId}/cash-variance${qs}`); }
  getShiftHistory(restaurantId, params) { const qs = params ? '?' + new URLSearchParams(params).toString() : ''; return this.request(`/api/shifts-cash/${restaurantId}/history${qs}`); }
  // Same shifts as the xlsx/csv, as data — for Shifts & Cash → Print Report.
  async getShiftReportData(restaurantId, opts = {}) {
    const params = new URLSearchParams({ format: 'json' });
    if (opts.startDate) params.set('startDate', opts.startDate);
    if (opts.endDate) params.set('endDate', opts.endDate);
    if (opts.staffId) params.set('staffId', opts.staffId);
    return this.request(`/api/shifts-cash/${restaurantId}/report?${params.toString()}`);
  }

  async downloadShiftReport(restaurantId, opts = {}) {
    const params = new URLSearchParams();
    if (opts.format) params.set('format', opts.format);
    if (opts.startDate) params.set('startDate', opts.startDate);
    if (opts.endDate) params.set('endDate', opts.endDate);
    if (opts.staffId) params.set('staffId', opts.staffId);
    const qs = params.toString() ? '?' + params.toString() : '';
    return this.request(`/api/shifts-cash/${restaurantId}/report${qs}`, { responseType: 'blob' });
  }

  // Google Reviews APIs
  async getGoogleReviewSettings(restaurantId) {
    return this.request(`/api/google-reviews/settings/${restaurantId}`);
  }

  async updateGoogleReviewSettings(restaurantId, settings) {
    return this.request(`/api/google-reviews/settings/${restaurantId}`, {
      method: 'POST',
      body: settings,
    });
  }

  async generateQRCode(restaurantId, url) {
    return this.request(`/api/google-reviews/generate-qr/${restaurantId}`, {
      method: 'POST',
      body: { url },
    });
  }

  async generateReviewContent(restaurantId, customerName, rating) {
    return this.request(`/api/google-reviews/generate-content/${restaurantId}`, {
      method: 'POST',
      body: { customerName, rating },
    });
  }

  async getReviewLink(restaurantId, placeId) {
    const params = placeId ? `?placeId=${placeId}` : '';
    return this.request(`/api/google-reviews/review-link/${restaurantId}${params}`);
  }

  async getGoogleAuthUrl(restaurantId) {
    return this.request(`/api/google-reviews/auth/url/${restaurantId}`);
  }

  async disconnectGoogleAccount(restaurantId) {
    return this.request(`/api/google-reviews/auth/disconnect/${restaurantId}`, {
      method: 'POST',
    });
  }

  async getGoogleAuthStatus(restaurantId) {
    return this.request(`/api/google-reviews/auth/status/${restaurantId}`);
  }

  async getGoogleReviews(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/google-reviews/reviews/${restaurantId}${queryString}`);
  }

  async replyToGoogleReview(restaurantId, reviewId, comment) {
    return this.request(`/api/google-reviews/reviews/${restaurantId}/${reviewId}/reply`, {
      method: 'POST',
      body: { comment },
    });
  }

  async deleteGoogleReviewReply(restaurantId, reviewId) {
    return this.request(`/api/google-reviews/reviews/${restaurantId}/${reviewId}/reply`, {
      method: 'DELETE',
    });
  }

  async generateGoogleReviewReply(restaurantId, data) {
    return this.request(`/api/google-reviews/reviews/${restaurantId}/generate-reply`, {
      method: 'POST',
      body: data,
    });
  }

  async deleteOrder(orderId, reason) {
    return this.request(`/api/orders/${orderId}`, {
      method: 'DELETE',
      body: JSON.stringify({ reason: reason || undefined }),
    });
  }

  // Inventory Management endpoints
  async getInventoryItems(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}${queryString}`);
  }

  async getInventoryItem(restaurantId, itemId) {
    return this.request(`/api/inventory/${restaurantId}/${itemId}`);
  }

  _notifyInventoryChanged(restaurantId) {
    this.invalidateCache(`/api/inventory/${restaurantId}`);
    this.invalidateCache(`/api/menus/${restaurantId}`);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('inventoryChanged', { detail: { restaurantId } }));
    }
  }

  async createInventoryItem(restaurantId, itemData) {
    const result = await this.request(`/api/inventory/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(itemData),
    });
    this._notifyInventoryChanged(restaurantId);
    return result;
  }

  async updateInventoryItem(restaurantId, itemId, updateData) {
    const result = await this.request(`/api/inventory/${restaurantId}/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
    this._notifyInventoryChanged(restaurantId);
    return result;
  }

  async deleteInventoryItem(restaurantId, itemId) {
    const result = await this.request(`/api/inventory/${restaurantId}/${itemId}`, {
      method: 'DELETE',
    });
    this._notifyInventoryChanged(restaurantId);
    return result;
  }

  async getItemStockBatches(restaurantId, itemId) {
    return this.request(`/api/inventory/${restaurantId}/${itemId}/batches`);
  }

  // ── Inventory → "Sold as is" (1 menu item = 1 stock item) + Receive stock ──
  async getSoldAsIs(restaurantId) {
    this.invalidateCache(`/api/inventory/${restaurantId}/sold-as-is`);
    return this.request(`/api/inventory/${restaurantId}/sold-as-is`);
  }
  async trackSoldAsIs(restaurantId, items) {
    try { return await this.request(`/api/inventory/${restaurantId}/sold-as-is/track`, { method: 'POST', body: { items } }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); this.invalidateCache('/api/menus'); }
  }
  async receiveStock(restaurantId, itemId, data) {
    try { return await this.request(`/api/inventory/${restaurantId}/${itemId}/receive`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); }
  }
  // Manual stock: add / use many items by hand (direction 'in' | 'out'), and one month of those entries.
  async saveManualStock(restaurantId, data) {
    try { return await this.request(`/api/inventory/${restaurantId}/manual-entries`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); }
  }
  async getManualStock(restaurantId, month) {
    return this.request(`/api/inventory/${restaurantId}/manual-entries?month=${encodeURIComponent(month || '')}`);
  }
  async getItemStockHistory(restaurantId, itemId) {
    return this.request(`/api/inventory/${restaurantId}/${itemId}/history`);
  }

  async getInventoryWastage(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/wastage`);
  }

  async getInventoryCategories(restaurantId) {
    return this.cachedGet(`/api/inventory/${restaurantId}/categories`, 10 * 60 * 1000); // 10 min
  }

  // Inventory → Categories & units (one fixed unit per item + stock categories). Change = owner / admin.
  async getInventorySettings(restaurantId) {
    return this.request(`/api/inventory-settings/${restaurantId}`);
  }

  async saveInventorySettings(restaurantId, settings) {
    const r = await this.request(`/api/inventory-settings/${restaurantId}`, { method: 'PUT', body: settings });
    this.invalidateCache(`/api/inventory/${restaurantId}/categories`);
    return r;
  }

  async renameInventoryCategory(restaurantId, from, to) {
    const r = await this.request(`/api/inventory-settings/${restaurantId}/rename-category`, { method: 'POST', body: { from, to } });
    this.invalidateCache(`/api/inventory/${restaurantId}/categories`);
    this.invalidateCache(`/api/inventory/${restaurantId}`);
    return r;
  }

  async getInventoryDashboard(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/dashboard`);
  }

  async getInventoryTransactions(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}/transactions${queryString}`);
  }

  async getInventoryUsageSummary(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}/usage-summary${queryString}`);
  }

  async getInventoryUsageVariance(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}/usage-variance${queryString}`);
  }

  async parseQuickOrder(restaurantId, payload) {
    if (payload instanceof FormData) {
      return this.upload(`/api/inventory/${restaurantId}/quick-order`, payload);
    }
    return this.request(`/api/inventory/${restaurantId}/quick-order`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async confirmQuickOrder(restaurantId, items, source, notes = '') {
    return this.request(`/api/inventory/${restaurantId}/quick-order`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'confirm', items, source, notes }),
    });
  }

  // Smart Import endpoints
  async smartImportParse(restaurantId, payload) {
    if (payload instanceof FormData) {
      return this.upload(`/api/inventory/${restaurantId}/smart-import/parse`, payload);
    }
    return this.request(`/api/inventory/${restaurantId}/smart-import/parse`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async smartImportConfirm(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/smart-import/confirm`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Waste Tracking endpoints
  async createWasteEntry(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/waste-entries`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // Waste a whole dish: its recipe ingredients come off stock. data: { menuItemId, variantName?, quantity, reason?, notes?, preview? }
  async wasteDish(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/waste-dish`, { method: 'POST', body: JSON.stringify(data) });
  }

  // FIFO stock value per item (posSettings.inventoryCosting === 'fifo').
  async getFifoValuation(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/fifo-valuation`);
  }

  // Petty cash float (posSettings.pettyCash). params: { from, to } ISO.
  async getPettyCash(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/petty-cash/${restaurantId}${q ? `?${q}` : ''}`);
  }
  async addPettyCashEntry(restaurantId, data) {
    return this.request(`/api/petty-cash/${restaurantId}/entries`, { method: 'POST', body: JSON.stringify(data) });
  }
  async countPettyCash(restaurantId, data) {
    return this.request(`/api/petty-cash/${restaurantId}/count`, { method: 'POST', body: JSON.stringify(data) });
  }
  async voidPettyCashEntry(restaurantId, entryId, reason) {
    return this.request(`/api/petty-cash/${restaurantId}/entries/${entryId}/void`, { method: 'POST', body: JSON.stringify({ reason }) });
  }

  async getWasteEntries(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}/waste-entries${queryString}`);
  }

  async createStockAudit(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/stock-audits`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getStockAudits(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/stock-audits`);
  }

  // Stock count (stock take): draft → submitted → posted
  async getStockCounts(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/stock-counts`);
  }

  async getStockCount(restaurantId, countId) {
    return this.request(`/api/inventory/${restaurantId}/stock-counts/${countId}`);
  }

  async createStockCount(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/stock-counts`, { method: 'POST', body: JSON.stringify(data || {}) });
  }

  async saveStockCountLines(restaurantId, countId, lines) {
    return this.request(`/api/inventory/${restaurantId}/stock-counts/${countId}/lines`, { method: 'PATCH', body: JSON.stringify({ lines }) });
  }

  async stockCountAction(restaurantId, countId, action) {
    return this.request(`/api/inventory/${restaurantId}/stock-counts/${countId}/${action}`, { method: 'POST', body: JSON.stringify({}) });
  }

  async createProductionEntry(restaurantId, data) {
    return this.request(`/api/inventory/${restaurantId}/production-entries`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async closeProductionEntry(restaurantId, entryId, data) {
    return this.request(`/api/inventory/${restaurantId}/production-entries/${entryId}/close`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async getProductionEntries(restaurantId, params = {}) {
    const query = new URLSearchParams(params).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/inventory/${restaurantId}/production-entries${queryString}`);
  }

  async getExpiryAlerts(restaurantId, days = 7) {
    return this.request(`/api/inventory/${restaurantId}/expiry-alerts?days=${days}`);
  }

  async getWasteSummary(restaurantId) {
    return this.request(`/api/inventory/${restaurantId}/waste-summary`);
  }

  async markExpiredWaste(restaurantId, batchId) {
    return this.request(`/api/inventory/${restaurantId}/mark-expired-waste`, {
      method: 'POST',
      body: JSON.stringify({ batchId }),
    });
  }

  async analyzeLeftovers(restaurantId, text) {
    return this.request(`/api/inventory/${restaurantId}/analyze-leftovers`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  }

  async confirmLeftoverWaste(restaurantId, items) {
    return this.request(`/api/inventory/${restaurantId}/confirm-leftover-waste`, {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
  }

  // Suppliers Management endpoints
  async getSuppliers(restaurantId) {
    return this.cachedGet(`/api/suppliers/${restaurantId}`, 10 * 60 * 1000); // 10 min
  }

  async createSupplier(restaurantId, supplierData) {
    return this.request(`/api/suppliers/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(supplierData),
    });
  }

  async updateSupplier(restaurantId, supplierId, updateData) {
    return this.request(`/api/suppliers/${restaurantId}/${supplierId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  async deleteSupplier(restaurantId, supplierId) {
    return this.request(`/api/suppliers/${restaurantId}/${supplierId}`, {
      method: 'DELETE',
    });
  }

  // Recipes Management endpoints
  async getRecipes(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/recipes/${restaurantId}${queryString}`);
  }

  // Recipes with per-ingredient cost + total + cost-per-serving (Recipe Cost Sheet export).
  async getRecipeCostExport(restaurantId) {
    return this.request(`/api/recipes/${restaurantId}/cost-export`);
  }

  async createRecipe(restaurantId, recipeData) {
    return this.request(`/api/recipes/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(recipeData),
    });
  }

  async updateRecipe(restaurantId, recipeId, updateData) {
    return this.request(`/api/recipes/${restaurantId}/${recipeId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  async generateRecipeSteps(restaurantId, recipeData) {
    return this.request(`/api/recipes/${restaurantId}/generate-steps`, {
      method: 'POST',
      body: JSON.stringify(recipeData),
    });
  }

  async generateFullRecipe(restaurantId, data) {
    return this.request(`/api/recipes/${restaurantId}/generate-full`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteRecipe(restaurantId, recipeId) {
    return this.request(`/api/recipes/${restaurantId}/${recipeId}`, {
      method: 'DELETE',
    });
  }

  // Purchase Orders endpoints
  async getPurchaseOrders(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/purchase-orders/${restaurantId}${queryString}`);
  }

  async createPurchaseOrder(restaurantId, orderData) {
    return this.request(`/api/purchase-orders/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(orderData),
    });
  }

  async updatePurchaseOrder(restaurantId, orderId, updateData) {
    return this.request(`/api/purchase-orders/${restaurantId}/${orderId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  async emailPurchaseOrder(restaurantId, orderId, emailData) {
    return this.request(`/api/purchase-orders/${restaurantId}/${orderId}/email`, {
      method: 'POST',
      body: JSON.stringify(emailData),
    });
  }

  // Customer Management endpoints

  // getSuppliers keeps the list 10 min — clear it after every change (MFC: an edited phone looked unsaved).
  async createSupplier(restaurantId, supplierData) {
    try { return await this.request(`/api/suppliers/${restaurantId}`, { method: 'POST', body: supplierData }); }
    finally { this.invalidateCache(`/api/suppliers/${restaurantId}`); }
  }

  async updateSupplier(restaurantId, supplierId, updateData) {
    try { return await this.request(`/api/suppliers/${restaurantId}/${supplierId}`, { method: 'PATCH', body: updateData }); }
    finally { this.invalidateCache(`/api/suppliers/${restaurantId}`); }
  }

  async deleteSupplier(restaurantId, supplierId) {
    try { return await this.request(`/api/suppliers/${restaurantId}/${supplierId}`, { method: 'DELETE' }); }
    finally { this.invalidateCache(`/api/suppliers/${restaurantId}`); }
  }

  async getSupplier(restaurantId, supplierId) {
    return this.request(`/api/suppliers/${restaurantId}/${supplierId}`);
  }

  // GRN (Goods Receipt Note) endpoints
  async getGRNs(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/grn/${restaurantId}${queryString}`);
  }

  async getGRN(restaurantId, grnId) {
    return this.request(`/api/grn/${restaurantId}/${grnId}`);
  }

  async createGRN(restaurantId, grnData) {
    return this.request(`/api/grn/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(grnData),
    });
  }

  async updateGRN(restaurantId, grnId, updateData) {
    return this.request(`/api/grn/${restaurantId}/${grnId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  // Purchase Requisitions endpoints
  async getPurchaseRequisitions(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/purchase-requisitions/${restaurantId}${queryString}`);
  }

  async createPurchaseRequisition(restaurantId, requisitionData) {
    try { return await this.request(`/api/purchase-requisitions/${restaurantId}`, { method: 'POST', body: JSON.stringify(requisitionData) }); }
    finally { this.invalidateCache(`/api/purchase-requisitions/${restaurantId}`); }
  }

  async updatePurchaseRequisition(restaurantId, reqId, updateData) {
    try { return await this.request(`/api/purchase-requisitions/${restaurantId}/${reqId}`, { method: 'PATCH', body: JSON.stringify(updateData) }); }
    finally { this.invalidateCache(`/api/purchase-requisitions/${restaurantId}`); }
  }

  async convertRequisitionToPO(restaurantId, reqId, poData) {
    return this.request(`/api/purchase-requisitions/${restaurantId}/${reqId}/convert-to-po`, {
      method: 'POST',
      body: JSON.stringify(poData),
    });
  }

  // Supplier Invoices endpoints
  async getSupplierInvoices(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/supplier-invoices/${restaurantId}${queryString}`);
  }

  async createSupplierInvoice(restaurantId, invoiceData) {
    return this.request(`/api/supplier-invoices/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(invoiceData),
    });
  }

  async matchInvoice(restaurantId, invoiceId) {
    return this.request(`/api/supplier-invoices/${restaurantId}/${invoiceId}/match`, {
      method: 'POST',
    });
  }

  async generateInvoiceFromPO(restaurantId, purchaseOrderId) {
    return this.request(`/api/supplier-invoices/${restaurantId}/generate-from-po`, {
      method: 'POST',
      body: JSON.stringify({ purchaseOrderId }),
    });
  }

  // Recipe mapping (read-only): how every menu item uses stock; and where a stock item is used.
  async getStockMapping(restaurantId) {
    return this.request(`/api/recipes/${restaurantId}/mapping`);
  }

  async getMenuItemStockSetup(restaurantId, menuItemId) {
    return this.request(`/api/recipes/${restaurantId}/mapping/item/${menuItemId}`);
  }

  async setExactRecipeMatching(restaurantId, enabled) {
    return this.request(`/api/recipes/${restaurantId}/mapping/exact-matching`, { method: 'POST', body: JSON.stringify({ enabled: !!enabled }) });
  }

  async applyStockMappingAction(restaurantId, body) {
    return this.request(`/api/recipes/${restaurantId}/mapping/action`, { method: 'POST', body: JSON.stringify(body) });
  }

  async getStockItemUsage(restaurantId, itemId) {
    return this.request(`/api/inventory/${restaurantId}/${itemId}/used-in`);
  }

  async deleteSupplierInvoice(restaurantId, invoiceId) {
    return this.request(`/api/supplier-invoices/${restaurantId}/${invoiceId}`, {
      method: 'DELETE',
    });
  }

  async updateSupplierInvoice(restaurantId, invoiceId, updateData) {
    return this.request(`/api/supplier-invoices/${restaurantId}/${invoiceId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  // Supplier payments + ledger (one payment → several bills, advances, statement)
  async recordSupplierPayment(restaurantId, payment) {
    return this.request(`/api/supplier-payments/${restaurantId}`, { method: 'POST', body: JSON.stringify(payment) });
  }

  async applySupplierAdvance(restaurantId, supplierId) {
    return this.request(`/api/supplier-payments/${restaurantId}/apply-advance`, { method: 'POST', body: JSON.stringify({ supplierId }) });
  }

  async voidSupplierPayment(restaurantId, paymentId, reason) {
    return this.request(`/api/supplier-payments/${restaurantId}/${paymentId}/void`, { method: 'POST', body: JSON.stringify({ reason }) });
  }

  // Staff perks: settings (owner / admin save), staff list, and the till's quote for a staff order
  async getStaffPerks(restaurantId) {
    return this.request(`/api/staff-perks/${restaurantId}`);
  }

  async saveStaffPerks(restaurantId, settings) {
    return this.request(`/api/staff-perks/${restaurantId}`, { method: 'PUT', body: JSON.stringify(settings) });
  }

  async quoteStaffPerk(restaurantId, { staffId, items, orderId = null }) {
    return this.request(`/api/staff-perks/${restaurantId}/quote`, { method: 'POST', body: JSON.stringify({ staffId, items, orderId }) });
  }

  // Opening balance of a supplier: { amount (0 = remove), direction: 'owe' | 'advance', asOf: 'YYYY-MM-DD', note }
  async setSupplierOpeningBalance(restaurantId, supplierId, body) {
    return this.request(`/api/supplier-opening-balance/${restaurantId}/${supplierId}`, { method: 'PUT', body: JSON.stringify(body) });
  }

  // { balances: { supplierId: { owed, advance, balance, unpaidBills, paidBills, opening } } }
  async getSupplierBalances(restaurantId) {
    return this.request(`/api/supplier-balances/${restaurantId}`);
  }

  async getSupplierLedger(restaurantId, supplierId, params = {}) {
    const q = new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, v]) => v))).toString();
    return this.request(`/api/supplier-ledger/${restaurantId}/${supplierId}${q ? `?${q}` : ''}`);
  }

  // Supplier Performance endpoints
  async getSupplierPerformance(restaurantId, supplierId) {
    return this.request(`/api/suppliers/${restaurantId}/${supplierId}/performance`);
  }

  async getAllSuppliersPerformance(restaurantId) {
    return this.request(`/api/suppliers/${restaurantId}/performance`);
  }

  // AI Services endpoints
  async getAIReorderSuggestions(restaurantId) {
    return this.request(`/api/ai/reorder-suggestions/${restaurantId}`);
  }

  async getAIDemandPrediction(restaurantId, itemId, daysAhead = 7) {
    return this.request(`/api/ai/demand-prediction/${restaurantId}/${itemId}?daysAhead=${daysAhead}`);
  }

  async getAIWastePrediction(restaurantId) {
    return this.request(`/api/ai/waste-prediction/${restaurantId}`);
  }

  async getAIWasteSummary(restaurantId) {
    return this.request(`/api/ai/waste-summary/${restaurantId}`);
  }

  async processInvoiceOCR(restaurantId, imageUrl) {
    return this.request(`/api/ai/invoice-ocr/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify({ imageUrl }),
    });
  }

  // Price Intelligence endpoints
  async getPriceComparison(restaurantId, itemId) {
    return this.request(`/api/ai/price-comparison/${restaurantId}/${itemId}`);
  }

  async getPriceTrend(restaurantId, itemId, days = 90) {
    return this.request(`/api/ai/price-trend/${restaurantId}/${itemId}?days=${days}`);
  }

  async getPriceAnomalies(restaurantId, itemId) {
    return this.request(`/api/ai/price-anomalies/${restaurantId}/${itemId}`);
  }

  async getBestSupplier(restaurantId, itemId) {
    return this.request(`/api/ai/best-supplier/${restaurantId}/${itemId}`);
  }

  // Supplier Returns endpoints
  async getSupplierReturns(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/supplier-returns/${restaurantId}${queryString}`);
  }

  async createSupplierReturn(restaurantId, returnData) {
    return this.request(`/api/supplier-returns/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(returnData),
    });
  }

  async updateSupplierReturn(restaurantId, returnId, updateData) {
    return this.request(`/api/supplier-returns/${restaurantId}/${returnId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  async deleteSupplierReturn(restaurantId, returnId) {
    return this.request(`/api/supplier-returns/${restaurantId}/${returnId}`, {
      method: 'DELETE',
    });
  }

  // Stock Transfers endpoints
  async getStockTransfers(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    const queryString = query ? `?${query}` : '';
    return this.request(`/api/stock-transfers/${restaurantId}${queryString}`);
  }

  async createStockTransfer(restaurantId, transferData) {
    return this.request(`/api/stock-transfers/${restaurantId}`, {
      method: 'POST',
      body: JSON.stringify(transferData),
    });
  }

  async updateStockTransfer(restaurantId, transferId, updateData) {
    return this.request(`/api/stock-transfers/${restaurantId}/${transferId}`, {
      method: 'PATCH',
      body: JSON.stringify(updateData),
    });
  }

  async deleteStockTransfer(restaurantId, transferId) {
    return this.request(`/api/stock-transfers/${restaurantId}/${transferId}`, {
      method: 'DELETE',
    });
  }

  // Admin Settings endpoints
  async getAdminSettings(restaurantId) {
    return this.request(`/api/admin/settings/${restaurantId}`);
  }

  async updateAdminSettings(restaurantId, settingsData) {
    return this.request(`/api/admin/settings/${restaurantId}`, {
      method: 'PUT',
      body: settingsData,
    });
  }

  async applyDiscount(restaurantId, discountData) {
    return this.request(`/api/admin/settings/${restaurantId}/apply-discount`, {
      method: 'POST',
      body: discountData,
    });
  }

  async getRestaurantStatus(restaurantId) {
    return this.request(`/api/admin/settings/${restaurantId}/status`);
  }

  async updateRestaurantStatus(restaurantId, statusData) {
    return this.request(`/api/admin/settings/${restaurantId}/status`, {
      method: 'PUT',
      body: statusData,
    });
  }

  // Tax Management endpoints
  async getTaxSettings(restaurantId) {
    return this.cachedGet(`/api/admin/tax/${restaurantId}`, 30 * 60 * 1000); // 30 min — rarely changes
  }

  async updateTaxSettings(restaurantId, taxSettings) {
    const result = await this.request(`/api/admin/tax/${restaurantId}`, {
      method: 'PUT',
      body: { taxSettings },
    });
    this.invalidateCache(`/api/admin/tax/${restaurantId}`);
    // Clear localStorage cache so dashboard picks up changes immediately
    try { localStorage.removeItem(`dine_tax_${restaurantId}`); } catch (_) {}
    return result;
  }

  async calculateTax(restaurantId, items, subtotal) {
    return this.request(`/api/tax/calculate/${restaurantId}`, {
      method: 'POST',
      body: { items, subtotal },
    });
  }

  // Currency Settings endpoints
  async getCurrencySettings(restaurantId) {
    return this.cachedGet(`/api/admin/currency/${restaurantId}`, 60 * 60 * 1000); // 1 hour — almost never changes
  }

  async updateCurrencySettings(restaurantId, currencySettings) {
    const result = await this.request(`/api/admin/currency/${restaurantId}`, {
      method: 'PUT',
      body: { currencySettings },
    });
    this.invalidateCache(`/api/admin/currency/${restaurantId}`);
    return result;
  }

  // Print Settings endpoints
  async getPrintSettings(restaurantId) {
    // LIVE — no client cache. Print settings (remote/desktop print, auto-print, station config)
    // must take effect across terminals immediately, so hit the server each time. The backend
    // read is Redis-cached (getCachedRestDoc), so this is cheap — no 30-minute staleness trap.
    return this.request(`/api/admin/print-settings/${restaurantId}`);
  }

  // Fire-and-forget: report a remote-print diagnostic event to the server so support can
  // see, per-restaurant, exactly what happened on a desktop terminal. Never throws.
  logPrintDiagnostic(restaurantId, event) {
    if (!restaurantId || !event) return;
    try {
      this.request(`/api/print-diagnostics/${restaurantId}`, { method: 'POST', body: { event } })
        .catch(() => {});
    } catch (_) { /* diagnostics must never affect printing */ }
  }

  // Resolve the installed app version once (Electron/native). Sent as the X-App-Version
  // header on requests so the backend can record which build a restaurant is running.
  _resolveAppVersion() {
    if (this._appVersionResolved) return;
    this._appVersionResolved = true;
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.getVersion) {
        window.electronAPI.getVersion().then((v) => { this.appVersion = v || null; }).catch(() => {});
      }
    } catch (_) { /* ignore */ }
  }

  // Report which installed build THIS user + THIS terminal (device) is running, so the
  // backend can track the fleet per-user and per-terminal. Called low-frequency (app open
  // + every ~6h from the dashboard layout), never per request. Native app only; no-op on
  // web. Fire-and-forget — telemetry must never surface an error to the UI.
  async reportAppVersion() {
    try {
      if (typeof window === 'undefined' || !window.electronAPI?.getVersion) return;
      const appVersion = await window.electronAPI.getVersion().catch(() => null);
      if (!appVersion) return;
      let terminalId = 'default';
      try { terminalId = (await window.electronAPI.lanHub?.getTerminalId?.()) || 'default'; } catch (_) {}
      const platform = (typeof navigator !== 'undefined' && navigator.platform) ? navigator.platform : '';
      await this.request('/api/telemetry/app-version', {
        method: 'POST',
        body: { appVersion, terminalId, platform },
      });
    } catch (_) { /* telemetry: never throw */ }
  }

  async updatePrintSettings(restaurantId, printSettings) {
    const result = await this.request(`/api/admin/print-settings/${restaurantId}`, {
      method: 'PUT',
      body: { printSettings },
    });
    this.invalidateCache(`/api/admin/print-settings/${restaurantId}`);
    return result;
  }

  // Print Stations (kitchen routing) endpoints
  async getPrintStations(restaurantId, ttlMs = 10 * 60 * 1000) {
    return this.cachedGet(`/api/admin/print-stations/${restaurantId}`, ttlMs);
  }

  async updatePrintStations(restaurantId, printStations, kotPrintingMode) {
    const result = await this.request(`/api/admin/print-stations/${restaurantId}`, {
      method: 'PUT',
      body: { printStations, kotPrintingMode },
    });
    this.invalidateCache(`/api/admin/print-stations/${restaurantId}`);
    return result;
  }

  async getBusinessSettings(restaurantId) {
    return this.request(`/api/admin/business/${restaurantId}`);
  }

  async updateBusinessSettings(restaurantId, settings) {
    const result = await this.request(`/api/admin/business/${restaurantId}`, {
      method: 'PUT',
      body: settings,
    });
    return result;
  }

  // Manual print request - sends print to KOT Printer app via Pusher
  // printType: 'kot' or 'bill' (optional - auto-detected based on order status)
  async requestManualPrint(orderId, printType = null) {
    return this.request(`/api/orders/${orderId}/manual-print`, {
      method: 'POST',
      body: printType ? { printType } : {},
    });
  }

  // Print installer (KOT Printer exe/dmg) – public URLs for download
  async getPrintInstallerUrls() {
    return this.request('/api/print-installer/urls');
  }

  // Upload installer (owner only). file: File object (.exe or .dmg)
  async uploadPrintInstaller(file) {
    const formData = new FormData();
    formData.append('installer', file);
    return this.request('/api/print-installer/upload', {
      method: 'POST',
      body: formData,
    });
  }

  // Invoice Management endpoints
  async generateInvoice(orderId) {
    return this.request(`/api/invoice/generate/${orderId}`, {
      method: 'POST',
    });
  }

  // Unified "ready-to-print" bill payload (restaurant + bill + printSettings
  // + labels). Single source of truth shared between web bill summary, the
  // electron KOT printer, and the android KOT printer so all three render
  // identical bills. Public endpoint, scope-checked by restaurantId.
  async getBillRender(restaurantId, orderId) {
    return this.request(`/api/bill/render/${restaurantId}/${orderId}`);
  }

  async generateArabicNames(restaurantId) {
    return this.request(`/api/menus/${restaurantId}/generate-arabic-names`, { method: 'POST' });
  }

  async getKOTRender(restaurantId, orderId, { newOnly = false, stationId = null, eventKey = null } = {}) {
    const params = new URLSearchParams();
    if (newOnly) params.set('newOnly', 'true');
    if (stationId) params.set('stationId', stationId);
    if (eventKey) params.set('eventKey', eventKey);
    const qs = params.toString();
    return this.request(`/api/kot/render/${restaurantId}/${orderId}${qs ? '?' + qs : ''}`);
  }

  async getTokenRender(restaurantId, orderId) {
    return this.request(`/api/token/render/${restaurantId}/${orderId}`);
  }

  // Server-controlled KOT polling fallback. New Electron builds request the RTDB event stream by
  // push-key cursor, so every revision/station event is recoverable independently. `afterKey` is
  // omitted on the bootstrap request; the server then returns only a short, server-clock window.
  // Older callers remain compatible with the legacy recent-orders response.
  async getPrintPoll(restaurantId, sinceSec = 300, afterKey = null) {
    const params = new URLSearchParams({
      sinceSec: String(sinceSec),
      includeEvents: 'true',
      _t: String(Date.now()),
    });
    if (afterKey) params.set('afterKey', afterKey);
    return this.request(`/api/print-poll/${restaurantId}?${params.toString()}`);
  }

  async getInvoice(invoiceId) {
    return this.request(`/api/invoice/${invoiceId}`);
  }

  async getInvoices(restaurantId, options = {}) {
    const queryParams = new URLSearchParams();
    if (options.limit) queryParams.append('limit', options.limit);
    if (options.offset) queryParams.append('offset', options.offset);
    if (options.startDate) queryParams.append('startDate', options.startDate);
    if (options.endDate) queryParams.append('endDate', options.endDate);
    
    const query = queryParams.toString();
    return this.request(`/api/invoices/${restaurantId}${query ? `?${query}` : ''}`);
  }

  // ==================== DINEBOT METHODS ====================

  // Send query to DineBot (Function Calling Agent with role-based access)
  async queryDineBot(query, restaurantId, context = {}) {
    return this.request('/api/chatbot/intelligent-query', {
      method: 'POST',
      body: {
        query,
        restaurantId,
        context
      }
    });
  }

  // Get DineBot status and capabilities
  async getDineBotStatus(restaurantId) {
    return this.request(`/api/dinebot/status?restaurantId=${restaurantId}`);
  }

  // Get context-aware suggestions for DineBot
  async getDineBotSuggestions(restaurantId, context = {}) {
    return this.request('/api/chatbot/suggestions', {
      method: 'POST',
      body: {
        restaurantId,
        currentPage: context.currentPage,
        platform: context.platform,
        userRole: context.userRole,
        setupStatus: context.setupStatus
      }
    });
  }

  // Customer Management API methods
  // dueOnly → only customers who owe money (biggest due first) + { dueCustomers, totalDue }
  async getCustomers(restaurantId, page = 1, pageSize = 50, search = '', cursor = '', dueOnly = false) {
    let url = `/api/customers/${restaurantId}?page=${page}&pageSize=${pageSize}`;
    if (search) url += `&search=${encodeURIComponent(search)}`;
    if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
    if (dueOnly) url += `&due=1`;
    return this.request(url);
  }

  // ── Customer credit statement (Khatabook-style) ──
  async getCustomerStatement(customerId, { from, to } = {}) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    const qs = q.toString();
    return this.request(`/api/customers/${customerId}/statement${qs ? `?${qs}` : ''}`);
  }

  async shareCustomerStatement(customerId, { from, to } = {}) {
    return this.request(`/api/customers/${customerId}/statement/share`, { method: 'POST', body: { from, to } });
  }

  async emailCustomerStatement(customerId, { from, to } = {}) {
    return this.request(`/api/customers/${customerId}/statement/email`, { method: 'POST', body: { from, to } });
  }

  async getStatementSettings(restaurantId) {
    return this.request(`/api/customer-statements/settings/${restaurantId}`);
  }

  async saveStatementSettings(restaurantId, settings) {
    return this.request(`/api/customer-statements/settings/${restaurantId}`, { method: 'PUT', body: settings });
  }

  async getCustomer(customerId) {
    return this.request(`/api/customers/detail/${customerId}`);
  }

  async createCustomer(restaurantId, customerData) {
    return this.request('/api/customers', {
      method: 'POST',
      body: {
        ...customerData,
        restaurantId: restaurantId
      }
    });
  }

  async updateCustomer(customerId, updateData) {
    return this.request(`/api/customers/${customerId}`, {
      method: 'PATCH',
      body: updateData
    });
  }

  async deleteCustomer(customerId) {
    return this.request(`/api/customers/${customerId}`, {
      method: 'DELETE'
    });
  }

  async bulkImportCustomers(restaurantId, customers) {
    return this.request('/api/customers/bulk-import', {
      method: 'POST',
      body: { restaurantId, customers },
    });
  }

  async getCustomerReports(restaurantIds, period = 'this_week', limit = 20, fromDate, toDate) {
    const params = new URLSearchParams({ restaurantIds: restaurantIds.join(','), period, limit: String(limit) });
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    return this.request(`/api/customers/reports?${params.toString()}`);
  }

  // ==================== BOOKINGS & CATERING ====================

  async getBookings(restaurantId, filters = {}) {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.type) params.set('type', filters.type);
    if (filters.startDate) params.set('startDate', filters.startDate);
    if (filters.endDate) params.set('endDate', filters.endDate);
    if (filters.search) params.set('search', filters.search);
    if (filters.page) params.set('page', String(filters.page));
    if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
    const qs = params.toString();
    return this.request(`/api/bookings/${restaurantId}${qs ? '?' + qs : ''}`);
  }

  async getBooking(restaurantId, bookingId) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}`);
  }

  async createBooking(restaurantId, data) {
    return this.request(`/api/bookings/${restaurantId}`, { method: 'POST', body: data });
  }

  async updateBooking(restaurantId, bookingId, data) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}`, { method: 'PATCH', body: data });
  }

  async deleteBooking(restaurantId, bookingId, reason, { permanent = false } = {}) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}`, { method: 'DELETE', body: { reason, permanent } });
  }

  async getBookingCalendar(restaurantId, startDate, endDate) {
    return this.request(`/api/bookings/${restaurantId}/calendar?startDate=${startDate}&endDate=${endDate}`);
  }

  async getBookingVenues(restaurantId) {
    return this.request(`/api/bookings/${restaurantId}/venues`);
  }

  async createBookingVenue(restaurantId, data) {
    return this.request(`/api/bookings/${restaurantId}/venues`, { method: 'POST', body: data });
  }

  async updateBookingVenue(restaurantId, venueId, data) {
    return this.request(`/api/bookings/${restaurantId}/venues/${venueId}`, { method: 'PATCH', body: data });
  }

  async deleteBookingVenue(restaurantId, venueId) {
    return this.request(`/api/bookings/${restaurantId}/venues/${venueId}`, { method: 'DELETE' });
  }

  async checkVenueAvailability(restaurantId, venueId, date, startTime, endTime, endDate) {
    const params = new URLSearchParams({ date });
    if (startTime) params.set('startTime', startTime);
    if (endTime) params.set('endTime', endTime);
    if (endDate) params.set('endDate', endDate);
    return this.request(`/api/bookings/${restaurantId}/venues/${venueId}/availability?${params.toString()}`);
  }

  async addBookingPayment(restaurantId, bookingId, payment) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}/payment`, { method: 'POST', body: payment });
  }

  async completeBooking(restaurantId, bookingId) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}/complete`, { method: 'POST' });
  }

  async getBookingInvoice(restaurantId, bookingId) {
    return this.request(`/api/bookings/${restaurantId}/${bookingId}/invoice`, { method: 'POST' });
  }

  // ==================== EMAIL METHODS ====================

  // Send welcome email to new user
  async sendWelcomeEmail(email, name) {
    return this.request('/api/email/welcome', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: {
        email: email,
        name: name
      }
    });
  }

  // Send weekly analytics report
  async sendWeeklyAnalyticsReport(restaurantId) {
    return this.request('/api/email/weekly-analytics', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: {
        restaurantId: restaurantId
      }
    });
  }

  // Generic image upload. Routes to the CLOUD backend (getCloudApiBase), never the
  // co-located local server — images are stored in cloud Storage (GCS bucket), which
  // the local bundled server can't reach. This is what makes the receipt logo save +
  // print on the local-server app the same way it does on web/Vercel.
  async uploadImage(formData) {
    const url = `${getCloudApiBase()}/api/upload/image`;
    const token = this.getToken();

    const config = {
      method: 'POST',
      body: formData,
      headers: {
        // Don't set Content-Type, let the browser set it for FormData
        ...(token && { Authorization: `Bearer ${token}` }),
      }
    };

    try {
      const response = await fetch(url, config);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'API request failed');
      }

      return data;
    } catch (error) {
      console.error('API Error:', error);
      throw error;
    }
  }

  // Menu item image management
  async uploadMenuItemImages(itemId, files, restaurantId) {
    const formData = new FormData();
    files.forEach((file, index) => {
      formData.append('images', file);
    });
    const query = restaurantId ? `?restaurantId=${restaurantId}` : '';

    const result = await this.request(`/api/menu-items/${itemId}/images${query}`, {
      method: 'POST',
      body: formData
      // Don't set headers - let request method handle auth and Content-Type
    });
    if (restaurantId) {
      this.invalidateCache(`/api/menus/${restaurantId}`);
      this.invalidateCache(`/api/categories/${restaurantId}`);
    }
    return result;
  }

  async deleteMenuItemImage(itemId, imageIndex, restaurantId) {
    const query = restaurantId ? `?restaurantId=${restaurantId}` : '';
    const result = await this.request(`/api/menu-items/${itemId}/images/${imageIndex}${query}`, {
      method: 'DELETE'
    });
    if (restaurantId) {
      this.invalidateCache(`/api/menus/${restaurantId}`);
      this.invalidateCache(`/api/categories/${restaurantId}`);
    }
    return result;
  }

  // Voice Assistant endpoint
  // ── Voice Ticket: spoken order → checked kitchen ticket (posSettings.voiceTicket) ──
  async getVoiceTicketSettings(restaurantId) {
    return this.request(`/api/voice-ticket/${restaurantId}/settings`);
  }
  // audio: a Blob from MediaRecorder; or transcript text (typed / testing)
  async voiceTicketUnderstand(restaurantId, { audio = null, transcript = '' } = {}) {
    if (audio) {
      const fd = new FormData();
      const ext = /mp4|m4a|aac/i.test(audio.type || '') ? 'm4a' : /ogg/i.test(audio.type || '') ? 'ogg' : 'webm';
      fd.append('audio', audio, `order.${ext}`);
      return this.request(`/api/voice-ticket/${restaurantId}/understand`, { method: 'POST', body: fd });
    }
    return this.request(`/api/voice-ticket/${restaurantId}/understand`, { method: 'POST', body: { transcript } });
  }

  // Hands-free Voice Ticket: one spoken sentence + the current draft → ops on the draft + a short reply.
  async voiceTicketConverse(restaurantId, { audio = null, transcript = '', draft = null } = {}) {
    const compact = draft ? {
      orderType: draft.orderType || null, tableNumber: draft.tableNumber || null, customerName: draft.customerName || null,
      lines: (draft.lines || []).map((l) => ({ key: l.key, menuItemId: l.menuItemId, name: l.name, quantity: l.quantity, variant: l.variant || null, notes: l.notes || [] })),
    } : null;
    if (audio) {
      const fd = new FormData();
      fd.append('audio', audio, 'sentence.wav');
      if (compact) fd.append('draft', JSON.stringify(compact));
      return this.request(`/api/voice-ticket/${restaurantId}/converse`, { method: 'POST', body: fd });
    }
    return this.request(`/api/voice-ticket/${restaurantId}/converse`, { method: 'POST', body: { transcript, draft: compact } });
  }

  async processVoiceOrder(transcript, restaurantId) {
    return this.request(`/api/voice/process-order`, {
      method: 'POST',
      body: { transcript, restaurantId },
    });
  }

  // Voice chunk processing for real-time streaming
  async processVoiceChunk(data) {
    return this.request('/api/voice/process-chunk', {
      method: 'POST',
      body: data,
    });
  }

  // Smart Voice Processing - with intent detection and cart context
  async smartVoiceProcess(data) {
    return this.request('/api/voice/smart-process', {
      method: 'POST',
      body: data,
    });
  }

  // Voice Purchase Order processing
  async processVoicePurchaseOrder(transcript, restaurantId) {
    return this.request(`/api/voice/process-purchase-order`, {
      method: 'POST',
      body: { transcript, restaurantId },
    });
  }

  // Invoice OCR
  async processInvoiceOCR(imageFile, restaurantId) {
    const formData = new FormData();
    formData.append('image', imageFile);
    formData.append('restaurantId', restaurantId);
    
    return this.request(`/api/invoice/ocr`, {
      method: 'POST',
      body: formData,
    });
  }

  // Smart suggestions
  async getSmartSuggestions(restaurantId, type = 'po') {
    return this.request(`/api/smart-suggestions/${restaurantId}?type=${type}`);
  }

  // ==================== AUTOMATION & LOYALTY APIs ====================

  // Automations
  async getAutomations(restaurantId) {
    return this.request(`/api/automation/${restaurantId}/automations`);
  }

  async createAutomation(restaurantId, automationData) {
    return this.request(`/api/automation/${restaurantId}/automations`, {
      method: 'POST',
      body: automationData,
    });
  }

  async updateAutomation(restaurantId, automationId, updateData) {
    return this.request(`/api/automation/${restaurantId}/automations/${automationId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async deleteAutomation(restaurantId, automationId) {
    return this.request(`/api/automation/${restaurantId}/automations/${automationId}`, {
      method: 'DELETE',
    });
  }

  // Templates
  async getAutomationTemplates(restaurantId) {
    return this.request(`/api/automation/${restaurantId}/templates`);
  }

  async createTemplate(restaurantId, templateData) {
    return this.request(`/api/automation/${restaurantId}/templates`, {
      method: 'POST',
      body: templateData,
    });
  }

  async updateTemplate(restaurantId, templateId, updateData) {
    return this.request(`/api/automation/${restaurantId}/templates/${templateId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async deleteTemplate(restaurantId, templateId) {
    return this.request(`/api/automation/${restaurantId}/templates/${templateId}`, {
      method: 'DELETE',
    });
  }

  // Analytics
  async getAutomationAnalytics(restaurantId, period = '30d') {
    return this.request(`/api/automation/${restaurantId}/analytics?period=${period}`);
  }

  // Coupons
  async getCoupons(restaurantId) {
    return this.request(`/api/automation/${restaurantId}/coupons`);
  }

  async createCoupon(restaurantId, couponData) {
    return this.request(`/api/automation/${restaurantId}/coupons`, {
      method: 'POST',
      body: couponData,
    });
  }

  async updateCoupon(restaurantId, couponId, updateData) {
    return this.request(`/api/automation/${restaurantId}/coupons/${couponId}`, {
      method: 'PATCH',
      body: updateData,
    });
  }

  async deleteCoupon(restaurantId, couponId) {
    return this.request(`/api/automation/${restaurantId}/coupons/${couponId}`, {
      method: 'DELETE',
    });
  }

  async validateCoupon(restaurantId, code, customerPhone, cartTotal) {
    return this.request(`/api/automation/${restaurantId}/coupons/validate`, {
      method: 'POST',
      body: { code, customerPhone, cartTotal },
    });
  }

  async redeemCoupon(restaurantId, couponId, orderId) {
    return this.request(`/api/automation/${restaurantId}/coupons/redeem`, {
      method: 'POST',
      body: { couponId, orderId },
    });
  }

  async generatePrivateCoupons(restaurantId, data) {
    return this.request(`/api/automation/${restaurantId}/coupons/generate-private`, {
      method: 'POST',
      body: data,
    });
  }

  // One-time codes: a batch of unique codes (e.g. 200 for an event), each usable once
  async generateCouponBatch(restaurantId, data) {
    return this.request(`/api/automation/${restaurantId}/coupons/generate-batch`, {
      method: 'POST',
      body: data,
    });
  }

  async deleteCouponBatch(restaurantId, batchId) {
    return this.request(`/api/automation/${restaurantId}/coupons/batch/${encodeURIComponent(batchId)}`, {
      method: 'DELETE',
    });
  }

  async getCustomerCoupons(restaurantId, phone) {
    return this.request(`/api/automation/${restaurantId}/coupons/customer/${encodeURIComponent(phone)}`);
  }

  // WhatsApp Settings
  async getWhatsAppSettings(restaurantId) {
    return this.cachedGet(`/api/automation/${restaurantId}/whatsapp`, 10 * 60 * 1000);
  }

  async connectWhatsApp(restaurantId, settings) {
    const res = await this.request(`/api/automation/${restaurantId}/whatsapp/connect`, {
      method: 'POST',
      body: settings, // Should include: { mode: 'restaurant' | 'dineopen', accessToken, phoneNumberId, businessAccountId, webhookVerifyToken }
    });
    this.invalidateCache(`/api/automation/${restaurantId}/whatsapp`); // status is cached 10 min — show the new one now
    return res;
  }

  async connectWhatsAppEmbeddedSignup(restaurantId, { code, phone_number_id, waba_id, redirect_uri }) {
    const res = await this.request(`/api/automation/${restaurantId}/whatsapp/embedded-signup`, {
      method: 'POST',
      body: { code, phone_number_id, waba_id, ...(redirect_uri ? { redirect_uri } : {}) },
    });
    this.invalidateCache(`/api/automation/${restaurantId}/whatsapp`);
    return res;
  }

  // Report a browser-side WhatsApp connect failure (popup closed / not verified / SDK error) so
  // the server captures the reason too. Best-effort — never throws, never blocks the UI.
  async reportWhatsAppConnectDiagnostic(restaurantId, rec) {
    try {
      return await this.request(`/api/automation/${restaurantId}/whatsapp/diagnostic`, {
        method: 'POST',
        body: rec || {},
      });
    } catch { return null; }
  }

  async getWhatsAppConnectDiagnostics(restaurantId) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/diagnostics`);
  }

  async disconnectWhatsApp(restaurantId) {
    const res = await this.request(`/api/automation/${restaurantId}/whatsapp/disconnect`, {
      method: 'POST',
    });
    this.invalidateCache(`/api/automation/${restaurantId}/whatsapp`);
    return res;
  }

  // Shared DineOpen number: is "Send a test to my WhatsApp" available for this login (+ masked number)
  async getWhatsAppTestTarget(restaurantId) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/test-target`);
  }

  async testWhatsAppMessage(restaurantId, { phoneNumber, message, templateName, templateLanguage }) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/test`, {
      method: 'POST',
      body: { phoneNumber, message, templateName, templateLanguage },
    });
  }

  async sendBillOnWhatsApp(restaurantId, { customerPhone, customerName, amount, orderId, invoiceText, restaurantName }) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/send-bill`, {
      method: 'POST',
      body: { customerPhone, customerName, amount, orderId, invoiceText, restaurantName },
    });
  }

  // before = ISO time of the oldest message already shown → the next older page ("Load older").
  async getWhatsAppMessages(restaurantId, { page, limit, phone, before } = {}) {
    const params = new URLSearchParams();
    if (page) params.set('page', page);
    if (limit) params.set('limit', limit);
    if (phone) params.set('phone', phone);
    if (before) params.set('before', before);
    return this.request(`/api/automation/${restaurantId}/whatsapp/messages?${params.toString()}`);
  }

  async replyWhatsApp(restaurantId, { phone, message }) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/reply`, {
      method: 'POST',
      body: { phone, message },
    });
  }

  async markWhatsAppRead(restaurantId, phone) {
    return this.request(`/api/automation/${restaurantId}/whatsapp/mark-read`, {
      method: 'POST',
      body: { phone },
    });
  }

  // Demo request endpoint - public, no auth required
  async submitDemoRequest(contactType, phone, email, comment) {
    // Create a request without auth token
    const url = `${getApiBase()}/api/demo-request`;
    const config = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ contactType, phone, email, comment })
    };

    try {
      const response = await fetch(url, config);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || 'Failed to submit demo request');
      }
      trackLead(String(comment || '').includes('PARTNER APPLICATION') ? 'partner_form' : 'demo_form');

      return data;
    } catch (error) {
      console.error('API Error:', error);
      throw error;
    }
  }

  // ==================== HOTEL MANAGEMENT ====================

  // Create hotel check-in
  async hotelCheckIn(checkInData) {
    return this.request('/api/hotel/checkin', {
      method: 'POST',
      body: checkInData,
    });
  }

  // Get all check-ins for a restaurant
  async getHotelCheckIns(restaurantId, status = 'all') {
    return this.request(`/api/hotel/checkins/${restaurantId}?status=${status}`);
  }

  // Get check-in by room number
  async getCheckInByRoom(restaurantId, roomNumber) {
    return this.request(`/api/hotel/checkin/room/${restaurantId}/${roomNumber}`);
  }

  // Link order to hotel check-in
  async linkOrderToCheckIn(checkInId, orderId, orderAmount) {
    return this.request('/api/hotel/link-order', {
      method: 'POST',
      body: { checkInId, orderId, orderAmount },
    });
  }

  // Hotel checkout
  async hotelCheckOut(checkInId, checkoutData) {
    return this.request(`/api/hotel/checkout/${checkInId}`, {
      method: 'POST',
      body: checkoutData,
    });
  }

  // Get invoice for check-in
  async getHotelInvoice(checkInId) {
    return this.request(`/api/hotel/invoice/${checkInId}`);
  }

  // Update check-in details
  async updateCheckIn(checkInId, updates) {
    return this.request(`/api/hotel/checkin/${checkInId}`, {
      method: 'PATCH',
      body: updates,
    });
  }

  // Room Management APIs

  // Add a single room
  async addRoom(roomData) {
    return this.request('/api/room', {
      method: 'POST',
      body: roomData,
    });
  }

  // Bulk add rooms
  async bulkAddRooms(bulkData) {
    return this.request('/api/rooms/bulk', {
      method: 'POST',
      body: bulkData,
    });
  }

  // Get all rooms
  async getRooms(restaurantId, filters = {}) {
    const params = new URLSearchParams();
    if (filters.status) params.append('status', filters.status);
    if (filters.floor) params.append('floor', filters.floor);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/rooms/${restaurantId}${queryString}`);
  }

  // Update room status
  async updateRoomStatus(roomId, status, currentGuest = null) {
    return this.request(`/api/room/${roomId}/status`, {
      method: 'PATCH',
      body: { status, currentGuest },
    });
  }

  async getRoomMaintenanceSchedules(roomId, restaurantId) {
    const params = new URLSearchParams();
    params.append('restaurantId', restaurantId);
    return this.request(`/api/room/${roomId}/maintenance?${params.toString()}`);
  }

  async cancelRoomMaintenance(roomId, restaurantId, startDate = null, endDate = null) {
    const params = new URLSearchParams();
    params.append('restaurantId', restaurantId);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    return this.request(`/api/room/${roomId}/maintenance?${params.toString()}`, {
      method: 'DELETE',
    });
  }

  // Delete room
  async deleteRoom(roomId) {
    return this.request(`/api/room/${roomId}`, {
      method: 'DELETE',
    });
  }

  // Create hotel room booking
  async createHotelBooking(bookingData) {
    return this.request('/api/booking', {
      method: 'POST',
      body: bookingData,
    });
  }

  // Get hotel room bookings
  async getHotelBookings(restaurantId, filters = {}) {
    const params = new URLSearchParams();
    if (filters.status) params.append('status', filters.status);
    if (filters.date) params.append('date', filters.date);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/room-bookings/${restaurantId}${queryString}`);
  }

  // Cancel hotel room booking
  async cancelHotelBooking(bookingId, reason) {
    return this.request(`/api/booking/${bookingId}/cancel`, {
      method: 'PATCH',
      body: { reason }
    });
  }

  // Convert booking to check-in
  async convertBookingToCheckIn(bookingId, checkInData) {
    return this.request(`/api/booking/${bookingId}/checkin`, {
      method: 'POST',
      body: checkInData,
    });
  }

  // Search guests
  async searchGuests(restaurantId, searchParams) {
    const params = new URLSearchParams();
    if (searchParams.phone) params.append('phone', searchParams.phone);
    if (searchParams.name) params.append('name', searchParams.name);

    return this.request(`/api/hotel/guests/${restaurantId}?${params.toString()}`);
  }

  // ==================== OFFERS MANAGEMENT ====================

  // Get all offers for a restaurant
  async getOffers(restaurantId) {
    return this.request(`/api/offers/${restaurantId}`);
  }

  // Create a new offer
  async createOffer(restaurantId, offerData) {
    return this.request(`/api/offers/${restaurantId}`, {
      method: 'POST',
      body: offerData,
    });
  }

  // Update an offer
  async updateOffer(restaurantId, offerId, offerData) {
    return this.request(`/api/offers/${restaurantId}/${offerId}`, {
      method: 'PUT',
      body: offerData,
    });
  }

  // Delete an offer
  async deleteOffer(restaurantId, offerId) {
    return this.request(`/api/offers/${restaurantId}/${offerId}`, {
      method: 'DELETE',
    });
  }

  // ==================== CUSTOMER APP SETTINGS ====================

  // Get customer app settings
  async getCustomerAppSettings(restaurantId) {
    return this.cachedGet(`/api/restaurants/${restaurantId}/customer-app-settings`, 10 * 60 * 1000);
  }

  // Update customer app settings
  async updateCustomerAppSettings(restaurantId, settings) {
    return this.request(`/api/restaurants/${restaurantId}/customer-app-settings`, {
      method: 'PUT',
      body: settings,
    });
  }

  // ==================== ECR TERMINAL (NAPS QATAR) ====================

  // Proxy ECR request to terminal via backend (web platform only)
  async ecrProxy(data) {
    return this.request('/api/ecr/proxy', { method: 'POST', body: data });
  }

  // Test ECR terminal connectivity
  async ecrTest(terminalIp, port) {
    return this.request('/api/ecr/test', { method: 'POST', body: { terminalIp, port } });
  }

  // ==================== SADAD CLOUD PAYMENT ====================

  async sadadCreateOrder(data) {
    return this.request('/api/sadad/create-order', { method: 'POST', body: data });
  }

  async sadadPoll(merchantOrderNo, restaurantId) {
    return this.request(`/api/sadad/poll/${encodeURIComponent(merchantOrderNo)}?restaurantId=${encodeURIComponent(restaurantId)}`);
  }

  async sadadCloseOrder(data) {
    return this.request('/api/sadad/close-order', { method: 'POST', body: data });
  }

  async sadadRefund(data) {
    return this.request('/api/sadad/refund', { method: 'POST', body: data });
  }

  async sadadTest(restaurantId) {
    return this.request('/api/sadad/test', { method: 'POST', body: { restaurantId } });
  }

  // ==================== PRICING SETTINGS ====================

  // Get pricing settings
  async getPricingSettings(restaurantId) {
    return this.cachedGet(`/api/restaurants/${restaurantId}/pricing-settings`, 30 * 60 * 1000); // 30 min
  }

  // Update pricing settings
  async updatePricingSettings(restaurantId, settings) {
    const result = await this.request(`/api/restaurants/${restaurantId}/pricing-settings`, {
      method: 'PUT',
      body: settings,
    });
    this.invalidateCache(`/api/restaurants/${restaurantId}/pricing-settings`);
    return result;
  }

  // ==================== BILLING SETTINGS ====================

  async getBillingSettings(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}/billing-settings`);
  }

  async updateBillingSettings(restaurantId, settings) {
    return this.request(`/api/restaurants/${restaurantId}/billing-settings`, {
      method: 'PUT',
      body: settings,
    });
  }

  async validateManagerPin(restaurantId, pin) {
    return this.request('/api/billing/validate-manager-pin', {
      method: 'POST',
      body: { restaurantId, pin },
    });
  }

  async processRefund(orderId, data) {
    return this.request(`/api/orders/${orderId}/refund`, {
      method: 'POST',
      body: data,
    });
  }

  async recordPartialPayment(orderId, data) {
    return this.request(`/api/orders/${orderId}/partial-payment`, {
      method: 'POST',
      body: data,
    });
  }

  async compVoidItems(orderId, data) {
    return this.request(`/api/orders/${orderId}/comp-void`, {
      method: 'POST',
      body: data,
    });
  }

  // Edit Completed Orders
  async editCompletedOrder(orderId, data) {
    return this.request(`/api/orders/${orderId}/edit-completed`, {
      method: 'PATCH',
      body: data,
    });
  }

  async editCompletedOrderItems(orderId, data) {
    return this.request(`/api/orders/${orderId}/edit-completed-items`, {
      method: 'PATCH',
      body: data,
    });
  }

  // Send an approval OTP (WhatsApp → email fallback) to the configured manager for a
  // completed-order edit. Returns { success, channel, sentTo }.
  async sendCompletedEditOtp(orderId) {
    return this.request(`/api/orders/${orderId}/edit-otp/send`, {
      method: 'POST',
      body: {},
    });
  }

  // Verify manager PIN/OTP approval for editing a completed order (dashboard "Edit" path,
  // which doesn't call edit-completed-items). Returns { ok:true } or throws on 403.
  async verifyCompletedEditApproval(orderId, data) {
    return this.request(`/api/orders/${orderId}/edit-approval/verify`, {
      method: 'POST',
      body: data || {},
    });
  }

  async getOrderEditHistory(orderId) {
    return this.request(`/api/orders/${orderId}/edit-history`);
  }

  async searchAdminUsers(query) {
    return this.request(`/api/admin/users/search?q=${encodeURIComponent(query)}`);
  }

  async toggleEditCompletedPermission(userId, allow) {
    return this.request(`/api/admin/users/${userId}/allow-edit-completed`, {
      method: 'PATCH',
      body: { allow },
    });
  }

  async getUsersWithEditPermission() {
    return this.request('/api/admin/users/edit-completed-users');
  }

  async getCustomerCreditHistory(customerId) {
    return this.request(`/api/customers/${customerId}/credit-history`);
  }

  async settleCustomerCredit(customerId, data) {
    return this.request(`/api/customers/${customerId}/settle-credit`, {
      method: 'POST',
      body: data,
    });
  }

  // Udhaar check — bills vs khata (owner / manager)
  async getUdhaarCheck(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}/udhaar-check`);
  }
  async khataAddBill(customerId, orderId) {
    return this.request(`/api/customers/${customerId}/khata/add-bill`, { method: 'POST', body: { orderId } });
  }
  async khataCloseBill(customerId, orderId) {
    return this.request(`/api/customers/${customerId}/khata/close-bill`, { method: 'POST', body: { orderId } });
  }

  async bulkSettleCredit(customerId, data) {
    return this.request(`/api/customers/${customerId}/bulk-settle-credit`, {
      method: 'POST',
      body: data,
    });
  }

  async getCustomerWallet(customerId) {
    return this.request(`/api/customers/${customerId}/wallet`);
  }

  // Owner/admin only: { mode: 'deduct' | 'reset', amount, comment, cashReturned }
  async adjustCustomerWallet(customerId, data) {
    return this.request(`/api/customers/${customerId}/wallet/adjust`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async addCustomerWalletCredit(customerId, data) {
    return this.request(`/api/customers/${customerId}/wallet/credit`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async redeemCustomerWallet(customerId, data) {
    return this.request(`/api/customers/${customerId}/wallet/redeem`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  // ── Staff meetings (Books → Meetings; staff: My meetings) ──
  async getStaffMeetings(restaurantId) {
    this.invalidateCache(`/api/staff-meetings/${restaurantId}`);
    return this.request(`/api/staff-meetings/${restaurantId}`);
  }
  async getMyMeetings(restaurantId) {
    this.invalidateCache(`/api/staff-meetings/${restaurantId}/mine`);
    return this.request(`/api/staff-meetings/${restaurantId}/mine`);
  }
  async createStaffMeeting(restaurantId, data) {
    return this.request(`/api/staff-meetings/${restaurantId}`, { method: 'POST', body: data });
  }
  async updateStaffMeeting(restaurantId, id, data) {
    return this.request(`/api/staff-meetings/${restaurantId}/${id}`, { method: 'PATCH', body: data });
  }
  // Photos / voice notes for a meeting → [{ url, kind: 'photo' | 'voice', name }] (attach via media).
  async uploadMeetingMedia(restaurantId, files) {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    const r = await this.request(`/api/staff-meetings/${restaurantId}/media`, { method: 'POST', body: formData });
    return (r && r.files) || [];
  }
  async publishMeetingMinutes(restaurantId, id) {
    return this.request(`/api/staff-meetings/${restaurantId}/${id}/publish`, { method: 'POST', body: {} });
  }
  async remindStaffMeeting(restaurantId, id) {
    return this.request(`/api/staff-meetings/${restaurantId}/${id}/remind`, { method: 'POST', body: {} });
  }
  async cancelStaffMeeting(restaurantId, id, reason) {
    return this.request(`/api/staff-meetings/${restaurantId}/${id}/cancel`, { method: 'POST', body: { reason } });
  }
  async acknowledgeMeeting(restaurantId, id) {
    try { return await this.request(`/api/staff-meetings/${restaurantId}/${id}/ack`, { method: 'POST', body: {} }); }
    finally { this.invalidateCache(`/api/staff-meetings/${restaurantId}/mine`); }
  }

  // ── Staff announcements (owner / managers → staff; only where the restaurant has them on) ──
  async getMyAnnouncements(restaurantId) {
    this.invalidateCache(`/api/staff-announcements/${restaurantId}/mine`);
    return this.request(`/api/staff-announcements/${restaurantId}/mine`);
  }
  async getStaffAnnouncements(restaurantId) {
    this.invalidateCache(`/api/staff-announcements/${restaurantId}`);
    return this.request(`/api/staff-announcements/${restaurantId}`);
  }
  async createStaffAnnouncement(restaurantId, data) {
    return this.request(`/api/staff-announcements/${restaurantId}`, { method: 'POST', body: data });
  }
  async updateStaffAnnouncement(restaurantId, id, data) {
    return this.request(`/api/staff-announcements/${restaurantId}/${id}`, { method: 'PATCH', body: data });
  }
  async deleteStaffAnnouncement(restaurantId, id) {
    return this.request(`/api/staff-announcements/${restaurantId}/${id}`, { method: 'DELETE' });
  }
  async markAnnouncementRead(restaurantId, id) {
    return this.request(`/api/staff-announcements/${restaurantId}/${id}/read`, { method: 'POST', body: {} });
  }
  async uploadAnnouncementPhotos(restaurantId, files) {
    const formData = new FormData();
    files.forEach((file) => formData.append('files', file));
    const r = await this.request(`/api/staff-announcements/${restaurantId}/media`, { method: 'POST', body: formData });
    return (r && r.files) || [];
  }

  // ── My Pay (a staff member's own pay records) ──
  // Liquor (bar) stock: per bottle size, tots / pegs poured from bottles (/api/liquor)
  async getLiquor(restaurantId) {
    this.invalidateCache(`/api/liquor/${restaurantId}`);
    return this.request(`/api/liquor/${restaurantId}`);
  }
  async saveLiquorSettings(restaurantId, data) {
    return this.request(`/api/liquor/${restaurantId}/settings`, { method: 'PUT', body: data });
  }
  async setupLiquor(restaurantId, items) {
    try { return await this.request(`/api/liquor/${restaurantId}/setup`, { method: 'POST', body: { items } }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); }
  }
  async setupLiquorAuto(restaurantId, menuItemIds) {
    try { return await this.request(`/api/liquor/${restaurantId}/setup-auto`, { method: 'POST', body: menuItemIds ? { menuItemIds } : {} }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); }
  }
  async countLiquor(restaurantId, inventoryItemId, bottles, note) {
    try { return await this.request(`/api/liquor/${restaurantId}/count`, { method: 'POST', body: { inventoryItemId, bottles, note } }); }
    finally { this.invalidateCache(`/api/inventory/${restaurantId}`); }
  }

  // Repairs + suggestions from staff (/api/staff-requests): staff send + see their own; managers see all.
  async createStaffRequest(restaurantId, data) {
    try { return await this.request(`/api/staff-requests/${restaurantId}`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }
  async getMyStaffRequests(restaurantId) {
    this.invalidateCache(`/api/staff-requests/${restaurantId}/mine`);
    return this.request(`/api/staff-requests/${restaurantId}/mine`);
  }
  async withdrawStaffRequest(restaurantId, id) {
    try { return await this.request(`/api/staff-requests/${restaurantId}/${id}/withdraw`, { method: 'PATCH', body: {} }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }
  async getStaffRequests(restaurantId) {
    this.invalidateCache(`/api/staff-requests/${restaurantId}`);
    return this.request(`/api/staff-requests/${restaurantId}`);
  }
  async updateStaffRequest(restaurantId, id, data) {
    try { return await this.request(`/api/staff-requests/${restaurantId}/${id}`, { method: 'PATCH', body: data }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }
  // Photos for a repair / dish idea / task update → { urls } (attach the urls when sending).
  async uploadStaffRequestPhotos(restaurantId, files) {
    const formData = new FormData();
    files.forEach((file) => formData.append('photos', file));
    return this.request(`/api/staff-requests/${restaurantId}/photos`, { method: 'POST', body: formData });
  }
  // Repair ticket / marketing task history: { kind, note, photos, followUpDate, status, resolution, vendor }.
  async logStaffRequest(restaurantId, id, data) {
    try { return await this.request(`/api/staff-requests/${restaurantId}/${id}/log`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }
  // The same problem reported again → added to that open ticket.
  async staffRequestSameIssue(restaurantId, id, data) {
    try { return await this.request(`/api/staff-requests/${restaurantId}/${id}/same-issue`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }
  // Managers: active staff a marketing task can be given to → { staff: [{ id, name, role, extraRoles }] }.
  async getStaffRequestAssignable(restaurantId) {
    return this.request(`/api/staff-requests/${restaurantId}/assignable`);
  }
  // Progress on a marketing task (assignee or manager): { note, photos, status? }.
  async postStaffTaskProgress(restaurantId, id, data) {
    try { return await this.request(`/api/staff-requests/${restaurantId}/${id}/progress`, { method: 'POST', body: data }); }
    finally { this.invalidateCache(`/api/staff-requests/${restaurantId}`); }
  }

  async getMyPay(restaurantId) {
    this.invalidateCache(`/api/my-pay/${restaurantId}`);
    return this.request(`/api/my-pay/${restaurantId}`);
  }

  async acknowledgeMyAppraisal(restaurantId, appraisalId) {
    try {
      return await this.request(`/api/my-pay/${restaurantId}/appraisals/${appraisalId}/acknowledge`, { method: 'POST', body: {} });
    } finally { this.invalidateCache(`/api/my-pay/${restaurantId}`); }
  }

  // ── Roles (only for restaurants switched to roles) ──
  async getRoles(restaurantId) {
    this.invalidateCache(`/api/roles/${restaurantId}`);
    return this.request(`/api/roles/${restaurantId}`);
  }

  async _rolesWrite(restaurantId, path, method, body) {
    try {
      return await this.request(`/api/roles/${restaurantId}${path}`, { method, ...(body ? { body } : {}) });
    } finally {
      this.invalidateCache(`/api/roles/${restaurantId}`);
    }
  }

  async saveRolePermissions(restaurantId, roleName, permissions, pinRequired) {
    return this._rolesWrite(restaurantId, `/role/${encodeURIComponent(roleName)}`, 'PUT', { permissions, ...(pinRequired ? { pinRequired } : {}) });
  }

  async getPinApprovals(restaurantId) {
    this.invalidateCache(`/api/roles/${restaurantId}/approvals`);
    return this.request(`/api/roles/${restaurantId}/approvals`);
  }

  async createRole(restaurantId, name, copyFrom) {
    return this._rolesWrite(restaurantId, '/role', 'POST', { name, copyFrom: copyFrom || null });
  }

  async deleteRole(restaurantId, roleName) {
    return this._rolesWrite(restaurantId, `/role/${encodeURIComponent(roleName)}`, 'DELETE');
  }

  async saveStaffRoleAccess(restaurantId, staffId, role, exceptions) {
    return this._rolesWrite(restaurantId, `/staff/${staffId}`, 'PUT', { role, exceptions });
  }

  async setRolesEnabled(restaurantId, enabled, dryRun = false) {
    return this._rolesWrite(restaurantId, enabled ? `/enable${dryRun ? '?dryRun=1' : ''}` : '/disable', 'POST', {});
  }

  async getStaffTips(userId) {
    return this.request(`/api/staff/${userId}/tips`);
  }

  // Generate restaurant code
  async generateRestaurantCode(restaurantId) {
    return this.request(`/api/restaurants/${restaurantId}/generate-code`, {
      method: 'POST',
    });
  }

  // Get restaurant by code (public)
  async getRestaurantByCode(code) {
    return this.request(`/api/public/restaurant/code/${code}`);
  }

  // Get restaurant by URL slug (public)
  async getRestaurantBySlug(slug) {
    return this.request(`/api/public/restaurant-by-slug/${slug}`);
  }

  // Check if URL slug is available (public)
  async checkSlugAvailability(slug, excludeRestaurantId = null) {
    const params = excludeRestaurantId ? `?excludeRestaurantId=${excludeRestaurantId}` : '';
    return this.request(`/api/public/check-slug/${slug}${params}`);
  }

  // Update restaurant URL slug (authenticated)
  async updateRestaurantSlug(restaurantId, slug) {
    return this.request(`/api/restaurants/${restaurantId}/slug`, {
      method: 'PATCH',
      body: { slug },
    });
  }

  // Get active offers (public) - used by Crave app
  // isFirstOrder: true/false - Filter first-order-only offers based on customer status
  async getActiveOffers(restaurantId, isFirstOrder = undefined, phone = undefined) {
    const parts = [];
    if (isFirstOrder !== undefined) parts.push(`isFirstOrder=${isFirstOrder}`);
    // Pass the customer's own phone so the server can match phone-targeted offers WITHOUT ever
    // returning other customers' phone lists to the browser (privacy). Omitted → public offers only.
    if (phone) parts.push(`phone=${encodeURIComponent(phone)}`);
    const params = parts.length ? `?${parts.join('&')}` : '';
    return this.request(`/api/public/offers/${restaurantId}${params}`);
  }

  // Get active offers for POS (authenticated, returns full fields including scope, schedule, bogoConfig)
  async getActiveOffersForPOS(restaurantId, isFirstOrder = undefined) {
    // includeUpcoming: pre-load future-dated offers so the POS auto-activates them on
    // their start date (client gates application by validFrom — no early apply, no refresh).
    const parts = ['includeUpcoming=true'];
    if (isFirstOrder !== undefined) parts.push(`isFirstOrder=${isFirstOrder}`);
    return this.request(`/api/offers/${restaurantId}/active?${parts.join('&')}`);
  }

  // Get customer app settings (public)
  async getPublicCustomerAppSettings(restaurantId) {
    return this.request(`/api/public/customer-app-settings/${restaurantId}`);
  }

  // Lookup customer by phone (public) - for loyalty points and customer identification
  async lookupCustomerByPhone(restaurantId, phone, countryCode) {
    // Always send phone as a trimmed string (backend normalizePhone expects string)
    const phoneStr = phone === null || phone === undefined ? '' : String(phone).trim();
    return this.request('/api/public/customer/lookup', {
      method: 'POST',
      body: { restaurantId, phone: phoneStr, countryCode },
    });
  }

  // Public customer-groups lookup (phone -> groups) for offer audience unlock.
  async lookupPublicCustomerGroups(restaurantId, phone) {
    const p = phone == null ? '' : String(phone).trim();
    const qs = new URLSearchParams({ phone: p }).toString();
    return this.request(`/api/public/customer-groups/lookup/${restaurantId}?${qs}`);
  }

  // Get customer loyalty history (public) - for showing points history
  async getCustomerLoyaltyHistory(customerId, page = 1, limit = 20, type = 'all') {
    return this.request(`/api/public/customer/${customerId}/loyalty-history?page=${page}&limit=${limit}&type=${type}`);
  }

  // Get customer order history (public) - for showing order details
  async getCustomerOrderHistory(customerId, page = 1, limit = 20, status = 'all') {
    return this.request(`/api/public/customer/${customerId}/orders?page=${page}&limit=${limit}&status=${status}`);
  }

  // ==================== OWNER CHAIN DASHBOARD ====================

  // Get owner dashboard overview (all restaurants with today's stats)
  async getOwnerDashboard(params = {}) {
    const query = new URLSearchParams();
    if (params.period) query.append('period', params.period);
    if (params.startDate) query.append('startDate', params.startDate);
    if (params.endDate) query.append('endDate', params.endDate);
    const queryString = query.toString();
    return this.request(`/api/owner/dashboard${queryString ? `?${queryString}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Get cross-restaurant analytics
  async getOwnerAnalytics(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.period) queryParams.append('period', params.period);
    if (params.startDate) queryParams.append('startDate', params.startDate);
    if (params.endDate) queryParams.append('endDate', params.endDate);
    if (params.restaurantIds) {
      params.restaurantIds.forEach(id => queryParams.append('restaurantIds[]', id));
    }
    const query = queryParams.toString();
    return this.request(`/api/owner/analytics${query ? `?${query}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Get all staff across owner's restaurants
  async getOwnerStaff(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.page) queryParams.append('page', params.page);
    if (params.limit) queryParams.append('limit', params.limit);
    if (params.role) queryParams.append('role', params.role);
    if (params.status) queryParams.append('status', params.status);
    if (params.search) queryParams.append('search', params.search);
    if (params.restaurantIds) {
      params.restaurantIds.forEach(id => queryParams.append('restaurantIds[]', id));
    }
    const query = queryParams.toString();
    return this.request(`/api/owner/staff${query ? `?${query}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Get menu items across owner's restaurants
  async getOwnerMenuItems(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.page) queryParams.append('page', params.page);
    if (params.limit) queryParams.append('limit', params.limit);
    if (params.category) queryParams.append('category', params.category);
    if (params.search) queryParams.append('search', params.search);
    if (params.restaurantIds) {
      params.restaurantIds.forEach(id => queryParams.append('restaurantIds[]', id));
    }
    const query = queryParams.toString();
    return this.request(`/api/owner/menu-items${query ? `?${query}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Get inventory across owner's restaurants
  async getOwnerInventory(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.page) queryParams.append('page', params.page);
    if (params.limit) queryParams.append('limit', params.limit);
    if (params.stockStatus) queryParams.append('stockStatus', params.stockStatus);
    if (params.category) queryParams.append('category', params.category);
    if (params.search) queryParams.append('search', params.search);
    if (params.restaurantIds) {
      params.restaurantIds.forEach(id => queryParams.append('restaurantIds[]', id));
    }
    const query = queryParams.toString();
    return this.request(`/api/owner/inventory${query ? `?${query}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Update staff status (activate/deactivate)
  async updateOwnerStaffStatus(staffId, status) {
    return this.request(`/api/owner/staff/${staffId}/status`, {
      method: 'PATCH',
      body: { status },
      baseOverride: this.accountScopeBase()
    });
  }

  // ==================== AI INSIGHTS ====================

  // Get AI-generated insights for owner's restaurants
  async getAIInsights(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.period) queryParams.append('period', params.period);
    if (params.restaurantIds) {
      params.restaurantIds.forEach(id => queryParams.append('restaurantIds[]', id));
    }
    const query = queryParams.toString();
    return this.request(`/api/ai/insights${query ? `?${query}` : ''}`, { baseOverride: this.accountScopeBase() });
  }

  // Get email report preferences
  async getEmailPreferences() {
    return this.request('/api/ai/email-preferences', { baseOverride: this.accountScopeBase() });
  }

  // Update email report preferences
  async updateEmailPreferences(preferences) {
    return this.request('/api/ai/email-preferences', {
      method: 'POST',
      body: preferences,
      baseOverride: this.accountScopeBase()
    });
  }

  // Send test email report (accepts single email string or array)
  async sendTestReport(emailOrEmails, currencySymbol, reportFrequency, reportType) {
    const body = Array.isArray(emailOrEmails)
      ? { emails: emailOrEmails }
      : { email: emailOrEmails };
    if (currencySymbol) body.currencySymbol = currencySymbol;
    if (reportFrequency) body.reportFrequency = reportFrequency;
    if (reportType) body.reportType = reportType;
    return this.request('/api/ai/send-test-report', {
      method: 'POST',
      body,
      baseOverride: this.accountScopeBase()
    });
  }

  // Get AI insights usage (remaining count)
  async getAIUsage() {
    return this.request('/api/ai/usage', { baseOverride: this.accountScopeBase() });
  }

  // ─── Books (Accounting) ──────────────────────────────────────────────────
  async getBooksOverview(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/overview${q ? `?${q}` : ''}`);
  }
  async getBooksRevenue(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/revenue${q ? `?${q}` : ''}`);
  }
  async getBooksCogs(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/cogs${q ? `?${q}` : ''}`);
  }
  async getBooksExpenses(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/expenses${q ? `?${q}` : ''}`);
  }
  async createBooksExpense(restaurantId, data) {
    return this.request(`/api/books/${restaurantId}/expenses`, { method: 'POST', body: JSON.stringify(data) });
  }
  async updateBooksExpense(restaurantId, expenseId, data) {
    return this.request(`/api/books/${restaurantId}/expenses/${expenseId}`, { method: 'PATCH', body: JSON.stringify(data) });
  }
  async deleteBooksExpense(restaurantId, expenseId, reason) {
    const q = reason ? `?reason=${encodeURIComponent(String(reason).slice(0, 300))}` : '';
    return this.request(`/api/books/${restaurantId}/expenses/${expenseId}${q}`, { method: 'DELETE' });
  }
  // Books change history (posSettings.booksAuditTrail). params: { entity, from, to, limit }
  async getBooksAuditLog(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/audit-log${q ? `?${q}` : ''}`);
  }
  async getExpenseCategories(restaurantId) {
    return this.request(`/api/books/${restaurantId}/expense-categories`);
  }
  async saveExpenseCategories(restaurantId, categories) {
    return this.request(`/api/books/${restaurantId}/expense-categories`, { method: 'PUT', body: JSON.stringify({ categories }) });
  }
  async getBooksSupplierDues(restaurantId) {
    return this.request(`/api/books/${restaurantId}/supplier-dues`);
  }
  async getBooksPnl(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/books/${restaurantId}/pnl${q ? `?${q}` : ''}`);
  }

  // ─── Payroll ────────────────────────────────────────────────────────────
  async getPayrollConfig(restaurantId) {
    return this.request(`/api/payroll/${restaurantId}/config`);
  }
  async updatePayrollConfig(restaurantId, data) {
    return this.request(`/api/payroll/${restaurantId}/config`, { method: 'POST', body: data });
  }
  async deletePayrollConfig(restaurantId, configId) {
    return this.request(`/api/payroll/${restaurantId}/config/${configId}`, { method: 'DELETE' });
  }
  // Edit a payslip's days present / paid leave / OT hours before paying (server recalculates).
  async savePaySlipAttendance(restaurantId, runId, slipId, data) {
    return this.request(`/api/payroll/${restaurantId}/runs/${runId}/slips/${slipId}/attendance`, { method: 'PUT', body: data });
  }
  async savePaySlipAdjustments(restaurantId, runId, slipId, items) {
    return this.request(`/api/payroll/${restaurantId}/runs/${runId}/slips/${slipId}/adjustments`, { method: 'PUT', body: { items } });
  }
  // HR settings — appraisal templates/recommendations + pay components/payment modes (Books)
  async getHrSettings(restaurantId) {
    return this.request(`/api/hr-settings/${restaurantId}`);
  }
  // Staff alerts: birthdays + annual leave (owner / admins; managers: their staff).
  async getStaffAlerts(restaurantId) {
    return this.request(`/api/staff-alerts/${restaurantId}`);
  }

  // ── Staff dates: birthdays, anniversaries, important personal dates (+ approved leave for managers) ──
  async getStaffDates(restaurantId, from, to) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    this.invalidateCache(`/api/staff-dates/${restaurantId}`);
    return this.request(`/api/staff-dates/${restaurantId}?${q.toString()}`);
  }
  async saveStaffImportantDate(restaurantId, staffId, date) {
    return this.request(`/api/staff-dates/${restaurantId}/${staffId}/dates`, { method: 'POST', body: date });
  }
  async deleteStaffImportantDate(restaurantId, staffId, dateId) {
    return this.request(`/api/staff-dates/${restaurantId}/${staffId}/dates/${dateId}`, { method: 'DELETE' });
  }

  // ── Event Calendar (festivals, public holidays, custom events) ──
  // View: any staff when calendarSettings.staffCanView !== false (else 403 for non-managers).
  // Manage (settings, custom events): owner / admin / co-owner / manager.
  async getCalendar(restaurantId, { from, to, lang } = {}) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (lang) q.set('lang', lang);
    const qs = q.toString();
    return this.request(`/api/calendar/${restaurantId}${qs ? `?${qs}` : ''}`);
  }
  async getUpcomingEvents(restaurantId, { days = 45, lang } = {}) {
    const q = new URLSearchParams({ days: String(days) });
    if (lang) q.set('lang', lang);
    return this.request(`/api/calendar/${restaurantId}/upcoming?${q.toString()}`);
  }
  // Partial settings — the server deep-merges (send only what changed).
  async updateCalendarSettings(restaurantId, partial) {
    return this.request(`/api/calendar/${restaurantId}/settings`, { method: 'PUT', body: partial });
  }
  async createCalendarEvent(restaurantId, event) {
    return this.request(`/api/calendar/${restaurantId}/events`, { method: 'POST', body: event });
  }
  async updateCalendarEvent(restaurantId, eventId, changes) {
    return this.request(`/api/calendar/${restaurantId}/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: changes });
  }
  // { events: [{ name, date, endDate?, repeatYearly?, category?, expectedCrowd?, notes? }] } (≤500)
  // → { created, skipped, errors: [{ row, message }] }
  async bulkCreateCalendarEvents(restaurantId, events) {
    return this.request(`/api/calendar/${restaurantId}/events/bulk`, { method: 'POST', body: { events } });
  }
  async deleteCalendarEvent(restaurantId, eventId) {
    return this.request(`/api/calendar/${restaurantId}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
  }

  async saveHrSettings(restaurantId, settings) {
    return this.request(`/api/hr-settings/${restaurantId}`, { method: 'PUT', body: { settings } });
  }
  async getPayrollRuns(restaurantId) {
    return this.request(`/api/payroll/${restaurantId}/runs`);
  }
  async generatePayrollRun(restaurantId, data) {
    return this.request(`/api/payroll/${restaurantId}/runs`, { method: 'POST', body: data });
  }
  // Delete a run that isn't paid yet (advances + bonuses it touched are restored by the server).
  async deletePayrollRun(restaurantId, runId) {
    return this.request(`/api/payroll/${restaurantId}/runs/${runId}`, { method: 'DELETE' });
  }
  async updatePayrollRun(restaurantId, runId, data) {
    return this.request(`/api/payroll/${restaurantId}/runs/${runId}`, { method: 'PATCH', body: data });
  }
  async getPaySlips(restaurantId, runId) {
    return this.request(`/api/payroll/${restaurantId}/runs/${runId}/slips`);
  }
  // Salary sheet: the month's salary for every staff member, live from attendance (Books → Payroll).
  async getSalarySheet(restaurantId, month) {
    return this.request(`/api/payroll/${restaurantId}/sheet${month ? `?month=${encodeURIComponent(month)}` : ''}`);
  }
  // Change one person's salary for that month: { days, otHours, salary, extra, extraNote, deduct, deductNote, netPay, netNote } or { reset }.
  async saveSalarySheetRow(restaurantId, month, staffId, data) {
    return this.request(`/api/payroll/${restaurantId}/sheet/${month}/${staffId}`, { method: 'PUT', body: data });
  }
  async savePayrollConfig(restaurantId, data) {
    return this.request(`/api/payroll/${restaurantId}/config`, { method: 'POST', body: data });
  }

  // ─── GST Reports ──────────────────────────────────────────────────────
  // Tax report for any country (each tax by name + rate) — non-India Books tab
  async getTaxSummary(restaurantId, month) {
    return this.request(`/api/books/${restaurantId}/tax-summary?month=${encodeURIComponent(month)}`);
  }
  async getGSTR1(restaurantId, month) {
    return this.request(`/api/gst/${restaurantId}/gstr1?month=${month}`);
  }
  async getGSTR3B(restaurantId, month) {
    return this.request(`/api/gst/${restaurantId}/gstr3b?month=${month}`);
  }
  async getHSNSummary(restaurantId, month) {
    return this.request(`/api/gst/${restaurantId}/hsn-summary?month=${month}`);
  }
  async exportGSTReport(restaurantId, type, month) {
    return this.request(`/api/gst/${restaurantId}/export/${type}?month=${month}`, { responseType: 'text' });
  }

  // ─── Ledger ────────────────────────────────────────────────────────────
  async getLedgerAccounts(restaurantId) {
    return this.request(`/api/ledger/${restaurantId}/accounts`);
  }
  async getLedgerEntries(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/ledger/${restaurantId}/entries${q ? `?${q}` : ''}`);
  }
  async createJournalEntry(restaurantId, data) {
    return this.request(`/api/ledger/${restaurantId}/entries`, { method: 'POST', body: data });
  }
  async getTrialBalance(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/ledger/${restaurantId}/trial-balance${q ? `?${q}` : ''}`);
  }
  async getLedgerSummary(restaurantId, params = {}) {
    const q = new URLSearchParams(params).toString();
    return this.request(`/api/ledger/${restaurantId}/summary${q ? `?${q}` : ''}`);
  }

  // ─── Invoice Module ─────────────────────────────────────────────────────
  // Helper: invoice endpoints return { success, data } — unwrap to match what page code expects
  _invUnwrap(promise) {
    return promise.then(r => (r && typeof r.success === 'boolean' && 'data' in r) ? r.data : r);
  }

  // Organization
  getInvoiceOrg() { return this._invUnwrap(this.request('/api/invoice/organizations')); }
  updateInvoiceOrg(data) { return this._invUnwrap(this.request('/api/invoice/organizations', { method: 'PATCH', body: data })); }

  // Settings
  getInvoiceSettings() { return this._invUnwrap(this.request('/api/invoice/settings')); }
  updateInvoiceSettings(data) { return this._invUnwrap(this.request('/api/invoice/settings', { method: 'PATCH', body: data })); }

  // Customers
  getInvoiceCustomers(query = '') { return this._invUnwrap(this.request(`/api/invoice/customers${query ? `?${query}` : ''}`)); }
  getInvoiceCustomer(id) { return this._invUnwrap(this.request(`/api/invoice/customers/${id}`)); }
  getInvoiceDineopenCustomers(restaurantId) { return this._invUnwrap(this.request(`/api/invoice/customers/dineopen?restaurantId=${restaurantId}`)); }
  createInvoiceCustomer(data) { return this._invUnwrap(this.request('/api/invoice/customers', { method: 'POST', body: data })); }
  updateInvoiceCustomer(id, data) { return this._invUnwrap(this.request(`/api/invoice/customers/${id}`, { method: 'PATCH', body: data })); }
  deleteInvoiceCustomer(id) { return this._invUnwrap(this.request(`/api/invoice/customers/${id}`, { method: 'DELETE' })); }

  // Items
  getInvoiceItems(query = '') { return this._invUnwrap(this.request(`/api/invoice/items${query ? `?${query}` : ''}`)); }
  getInvoiceItem(id) { return this._invUnwrap(this.request(`/api/invoice/items/${id}`)); }
  createInvoiceItem(data) { return this._invUnwrap(this.request('/api/invoice/items', { method: 'POST', body: data })); }
  updateInvoiceItem(id, data) { return this._invUnwrap(this.request(`/api/invoice/items/${id}`, { method: 'PATCH', body: data })); }
  deleteInvoiceItem(id) { return this._invUnwrap(this.request(`/api/invoice/items/${id}`, { method: 'DELETE' })); }

  // Invoices
  getInvoices(query = '') { return this._invUnwrap(this.request(`/api/invoice/invoices${query ? `?${query}` : ''}`)); }
  getInvoice(id) { return this._invUnwrap(this.request(`/api/invoice/invoices/${id}`)); }
  getNextInvoiceNumber() { return this._invUnwrap(this.request('/api/invoice/invoices/next-number')); }
  createInvoice(data) { return this._invUnwrap(this.request('/api/invoice/invoices', { method: 'POST', body: data })); }
  updateInvoice(id, data) { return this._invUnwrap(this.request(`/api/invoice/invoices/${id}`, { method: 'PATCH', body: data })); }
  sendInvoice(id) { return this._invUnwrap(this.request(`/api/invoice/invoices/${id}/send`, { method: 'POST' })); }
  voidInvoice(id) { return this._invUnwrap(this.request(`/api/invoice/invoices/${id}/void`, { method: 'POST' })); }
  deleteInvoice(id) { return this._invUnwrap(this.request(`/api/invoice/invoices/${id}`, { method: 'DELETE' })); }

  // Quotes
  getInvoiceQuotes(query = '') { return this._invUnwrap(this.request(`/api/invoice/quotes${query ? `?${query}` : ''}`)); }
  getInvoiceQuote(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}`)); }
  getNextQuoteNumber() { return this._invUnwrap(this.request('/api/invoice/quotes/next-number')); }
  createInvoiceQuote(data) { return this._invUnwrap(this.request('/api/invoice/quotes', { method: 'POST', body: data })); }
  sendInvoiceQuote(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}/send`, { method: 'POST' })); }
  acceptInvoiceQuote(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}/accept`, { method: 'POST' })); }
  declineInvoiceQuote(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}/decline`, { method: 'POST' })); }
  convertQuoteToInvoice(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}/convert`, { method: 'POST' })); }
  deleteInvoiceQuote(id) { return this._invUnwrap(this.request(`/api/invoice/quotes/${id}`, { method: 'DELETE' })); }

  // Challans
  getInvoiceChallans(query = '') { return this._invUnwrap(this.request(`/api/invoice/challans${query ? `?${query}` : ''}`)); }
  getInvoiceChallan(id) { return this._invUnwrap(this.request(`/api/invoice/challans/${id}`)); }
  getNextChallanNumber() { return this._invUnwrap(this.request('/api/invoice/challans/next-number')); }
  createInvoiceChallan(data) { return this._invUnwrap(this.request('/api/invoice/challans', { method: 'POST', body: data })); }
  updateInvoiceChallan(id, data) { return this._invUnwrap(this.request(`/api/invoice/challans/${id}`, { method: 'PATCH', body: data })); }
  deleteInvoiceChallan(id) { return this._invUnwrap(this.request(`/api/invoice/challans/${id}`, { method: 'DELETE' })); }

  // Payments
  getInvoicePayments() { return this._invUnwrap(this.request('/api/invoice/payments')); }
  createInvoicePayment(data) { return this._invUnwrap(this.request('/api/invoice/payments', { method: 'POST', body: data })); }

  // Expenses
  getInvoiceExpenses(query = '') { return this._invUnwrap(this.request(`/api/invoice/expenses${query ? `?${query}` : ''}`)); }
  createInvoiceExpense(data) { return this._invUnwrap(this.request('/api/invoice/expenses', { method: 'POST', body: data })); }

  // Reports
  getInvoiceReportReceivables() { return this._invUnwrap(this.request('/api/invoice/reports/receivables')); }
  getInvoiceReportSales() { return this._invUnwrap(this.request('/api/invoice/reports/sales')); }
  getInvoiceReportExpenses() { return this._invUnwrap(this.request('/api/invoice/reports/expenses')); }

  // AI
  getInvoiceExpenseCategories() { return this._invUnwrap(this.request('/api/invoice/ai/expense-categories')); }
  invoiceAIChat(data) { return this._invUnwrap(this.request('/api/invoice/ai/chat', { method: 'POST', body: data })); }

  // ==================== CHAIN / ENTERPRISE APIs ====================

  // --- Organization Management ---
  createOrganization(data) { return this.request('/api/organizations', { method: 'POST', body: data }); }
  getOrganizations() { return this.request('/api/organizations', { baseOverride: this.accountScopeBase() }); }
  getOrganization(orgId) { return this.request(`/api/organizations/${orgId}`, { baseOverride: this.accountScopeBase() }); }
  updateOrganization(orgId, data) { return this.request(`/api/organizations/${orgId}`, { method: 'PATCH', body: data, baseOverride: this.accountScopeBase() }); }
  addOutletToOrg(orgId, data) { return this.request(`/api/organizations/${orgId}/outlets`, { method: 'POST', body: data, baseOverride: this.accountScopeBase() }); }
  removeOutletFromOrg(orgId, restaurantId) { return this.request(`/api/organizations/${orgId}/outlets/${restaurantId}`, { method: 'DELETE', baseOverride: this.accountScopeBase() }); }
  changeOutletType(orgId, restaurantId, data) { return this.request(`/api/organizations/${orgId}/outlets/${restaurantId}/type`, { method: 'PATCH', body: data, baseOverride: this.accountScopeBase() }); }
  getOrgOutlets(orgId) { return this.request(`/api/organizations/${orgId}/outlets`, { baseOverride: this.accountScopeBase() }); }

  // --- Central Menu Management ---
  createMenuTemplate(orgId, data) { return this.request(`/api/org-menu/${orgId}/templates`, { method: 'POST', body: data }); }
  getMenuTemplates(orgId) { return this.request(`/api/org-menu/${orgId}/templates`); }
  getMenuTemplate(orgId, templateId) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}`); }
  updateMenuTemplate(orgId, templateId, data) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}`, { method: 'PATCH', body: data }); }
  archiveMenuTemplate(orgId, templateId) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}`, { method: 'DELETE' }); }
  addMenuTemplateItem(orgId, templateId, data) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/items`, { method: 'POST', body: data }); }
  updateMenuTemplateItem(orgId, templateId, itemId, data) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/items/${itemId}`, { method: 'PATCH', body: data }); }
  deleteMenuTemplateItem(orgId, templateId, itemId) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/items/${itemId}`, { method: 'DELETE' }); }
  updateOutletPrices(orgId, templateId, itemId, outletPrices) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/items/${itemId}/outlet-prices`, { method: 'PATCH', body: { outletPrices } }); }
  pushMenuTemplate(orgId, templateId, data) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/push`, { method: 'POST', body: data }); }
  syncMenuTemplate(orgId, templateId) { return this.request(`/api/org-menu/${orgId}/templates/${templateId}/sync`, { method: 'POST' }); }
  getMenuSyncStatus(orgId) { return this.request(`/api/org-menu/${orgId}/sync-status`); }
  toggleMenuItemLock(orgId, itemId, data) { return this.request(`/api/org-menu/${orgId}/items/${itemId}/lock`, { method: 'POST', body: data }); }
  importMenuFromOutlet(orgId, restaurantId) { return this.request(`/api/org-menu/${orgId}/import-from-outlet/${restaurantId}`, { method: 'POST' }); }

  // --- Warehouse / Indent System ---
  createIndent(orgId, data) { return this.request(`/api/warehouse/${orgId}/indents`, { method: 'POST', body: data }); }
  async getIndents(orgId, params = {}) {
    const q = new URLSearchParams();
    if (params.status) q.append('status', params.status);
    if (params.requestingOutletId) q.append('requestingOutletId', params.requestingOutletId);
    if (params.warehouseId) q.append('warehouseId', params.warehouseId);
    if (params.page) q.append('page', params.page);
    if (params.limit) q.append('limit', params.limit);
    const qs = q.toString();
    return this.request(`/api/warehouse/${orgId}/indents${qs ? `?${qs}` : ''}`);
  }
  getIndent(orgId, indentId) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}`); }
  receiveIndent(orgId, indentId, data) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}/receive`, { method: 'PATCH', body: data }); }
  cancelIndent(orgId, indentId) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}`, { method: 'DELETE' }); }
  approveIndent(orgId, indentId, data) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}/approve`, { method: 'PATCH', body: data }); }
  rejectIndent(orgId, indentId, data) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}/reject`, { method: 'PATCH', body: data }); }
  pickIndent(orgId, indentId) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}/pick`, { method: 'PATCH' }); }
  dispatchIndent(orgId, indentId, data) { return this.request(`/api/warehouse/${orgId}/indents/${indentId}/dispatch`, { method: 'PATCH', body: data }); }
  getWarehouseStock(orgId, warehouseId) { return this.request(`/api/warehouse/${orgId}/warehouse/${warehouseId}/stock`); }
  getWarehousePending(orgId, warehouseId) { return this.request(`/api/warehouse/${orgId}/warehouse/${warehouseId}/pending`); }

  // --- Central Kitchen / Production ---
  createProductionOrder(orgId, data) { return this.request(`/api/central-kitchen/${orgId}/production-orders`, { method: 'POST', body: data }); }
  async getProductionOrders(orgId, params = {}) {
    const q = new URLSearchParams();
    if (params.status) q.append('status', params.status);
    if (params.centralKitchenId) q.append('centralKitchenId', params.centralKitchenId);
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    if (params.page) q.append('page', params.page);
    if (params.limit) q.append('limit', params.limit);
    const qs = q.toString();
    return this.request(`/api/central-kitchen/${orgId}/production-orders${qs ? `?${qs}` : ''}`);
  }
  getProductionOrder(orgId, orderId) { return this.request(`/api/central-kitchen/${orgId}/production-orders/${orderId}`); }
  startProduction(orgId, orderId) { return this.request(`/api/central-kitchen/${orgId}/production-orders/${orderId}/start`, { method: 'PATCH' }); }
  completeProduction(orgId, orderId, data) { return this.request(`/api/central-kitchen/${orgId}/production-orders/${orderId}/complete`, { method: 'PATCH', body: data }); }
  cancelProductionOrder(orgId, orderId) { return this.request(`/api/central-kitchen/${orgId}/production-orders/${orderId}/cancel`, { method: 'PATCH' }); }
  createDistributionPlan(orgId, data) { return this.request(`/api/central-kitchen/${orgId}/distribution-plans`, { method: 'POST', body: data }); }
  async getDistributionPlans(orgId, params = {}) {
    const q = new URLSearchParams();
    if (params.status) q.append('status', params.status);
    if (params.centralKitchenId) q.append('centralKitchenId', params.centralKitchenId);
    if (params.page) q.append('page', params.page);
    if (params.limit) q.append('limit', params.limit);
    const qs = q.toString();
    return this.request(`/api/central-kitchen/${orgId}/distribution-plans${qs ? `?${qs}` : ''}`);
  }
  getDistributionPlan(orgId, planId) { return this.request(`/api/central-kitchen/${orgId}/distribution-plans/${planId}`); }
  dispatchDistribution(orgId, planId, outletId) { return this.request(`/api/central-kitchen/${orgId}/distribution-plans/${planId}/dispatch/${outletId}`, { method: 'PATCH' }); }
  receiveDistribution(orgId, planId, outletId, data) { return this.request(`/api/central-kitchen/${orgId}/distribution-plans/${planId}/receive/${outletId}`, { method: 'PATCH', body: data }); }
  getKitchenDashboard(orgId, kitchenId) { return this.request(`/api/central-kitchen/${orgId}/kitchen/${kitchenId}/dashboard`); }

  // --- HQ Reports ---
  async getHQReport(orgId, reportType, params = {}) {
    const q = new URLSearchParams();
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    if (params.restaurantIds && Array.isArray(params.restaurantIds)) {
      params.restaurantIds.forEach(id => q.append('restaurantIds[]', id));
    }
    if (params.weekStartsOn != null) q.append('weekStartsOn', String(params.weekStartsOn));
    const qs = q.toString();
    return this.request(`/api/hq-reports/${orgId}/${reportType}${qs ? `?${qs}` : ''}`);
  }
  getInventoryComparison(orgId, params = {}) { return this.getHQReport(orgId, 'inventory-comparison', params); }
  getConsolidatedPL(orgId, params = {}) { return this.getHQReport(orgId, 'consolidated-pl', params); }
  getKitchenReports(orgId, params = {}) { return this.getHQReport(orgId, 'kitchen-reports', params); }
  getWarehouseMetrics(orgId, params = {}) { return this.getHQReport(orgId, 'warehouse-metrics', params); }
  getIndentTracking(orgId, params = {}) { return this.getHQReport(orgId, 'indent-tracking', params); }
  getMenuPerformance(orgId, params = {}) { return this.getHQReport(orgId, 'menu-performance', params); }
  getOutletRanking(orgId, params = {}) { return this.getHQReport(orgId, 'outlet-ranking', params); }
  getSalesSummary(orgId, params = {}) { return this.getHQReport(orgId, 'sales-summary', params); }
  getStaffPerformance(orgId, params = {}) { return this.getHQReport(orgId, 'staff-performance', params); }
  getCategorySales(orgId, params = {}) { return this.getHQReport(orgId, 'category-sales', params); }
  getDiscountReport(orgId, params = {}) { return this.getHQReport(orgId, 'discount-report', params); }
  getTaxSummary(orgId, params = {}) { return this.getHQReport(orgId, 'tax-summary', params); }
  getCustomerInsights(orgId, params = {}) { return this.getHQReport(orgId, 'customer-insights', params); }
  getPaymentAnalytics(orgId, params = {}) { return this.getHQReport(orgId, 'payment-analytics', params); }
  getOrderAnalytics(orgId, params = {}) { return this.getHQReport(orgId, 'order-analytics', params); }
  getRevenueTrends(orgId, params = {}) { return this.getHQReport(orgId, 'revenue-trends', params); }
  getWalletLoyaltyReport(orgId, params = {}) { return this.getHQReport(orgId, 'wallet-loyalty', params); }
  getReportSummaries(orgId, params = {}) {
    const q = new URLSearchParams();
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    if (params.restaurantIds && Array.isArray(params.restaurantIds)) {
      params.restaurantIds.forEach(id => q.append('restaurantIds[]', id));
    }
    const qs = q.toString();
    return this.request(`/api/hq-reports/${orgId}/summaries${qs ? '?' + qs : ''}`);
  }
  exportHQReport(orgId, reportType, params = {}) {
    const q = new URLSearchParams();
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    if (params.restaurantIds && Array.isArray(params.restaurantIds)) {
      params.restaurantIds.forEach(id => q.append('restaurantIds[]', id));
    }
    const qs = q.toString();
    return this.request(`/api/hq-reports/${orgId}/export/${reportType}${qs ? `?${qs}` : ''}`, { rawResponse: true });
  }

  // ==================== AGGREGATOR INTEGRATION APIs ====================

  // --- Talabat ---
  connectTalabat(restaurantId, credentials) { return this.request(`/api/aggregators/talabat/connect/${restaurantId}`, { method: 'POST', body: credentials }); }
  disconnectTalabat(restaurantId) { return this.request(`/api/aggregators/talabat/disconnect/${restaurantId}`, { method: 'DELETE' }); }
  getTalabatStatus(restaurantId) { return this.request(`/api/aggregators/talabat/status/${restaurantId}`); }
  updateTalabatSettings(restaurantId, settings) { return this.request(`/api/aggregators/talabat/settings/${restaurantId}`, { method: 'PATCH', body: settings }); }
  pushMenuToTalabat(restaurantId) { return this.request(`/api/aggregators/talabat/push-menu/${restaurantId}`, { method: 'POST' }); }
  updateTalabatStoreStatus(restaurantId, isOpen) { return this.request(`/api/aggregators/talabat/store-status/${restaurantId}`, { method: 'POST', body: { isOpen } }); }
  acceptTalabatOrder(restaurantId, orderId) { return this.request(`/api/aggregators/talabat/accept-order/${restaurantId}/${orderId}`, { method: 'POST' }); }
  rejectTalabatOrder(restaurantId, orderId, reason) { return this.request(`/api/aggregators/talabat/reject-order/${restaurantId}/${orderId}`, { method: 'POST', body: { reason } }); }
  markTalabatOrderPrepared(restaurantId, orderId) { return this.request(`/api/aggregators/talabat/mark-prepared/${restaurantId}/${orderId}`, { method: 'POST' }); }
  getTalabatOrders(restaurantId, limit) { return this.request(`/api/aggregators/talabat/orders/${restaurantId}${limit ? `?limit=${limit}` : ''}`); }
  getAggregatorWebhookUrls() { return this.request('/api/aggregators/webhook-url'); }

  // ── Dynamics 365 Business Central ─────────────────────────────
  connectD365(restaurantId, config) { return this.request(`/api/d365/connect/${restaurantId}`, { method: 'POST', body: config }); }
  disconnectD365(restaurantId) { return this.request(`/api/d365/disconnect/${restaurantId}`, { method: 'DELETE' }); }
  getD365Status(restaurantId) { return this.request(`/api/d365/status/${restaurantId}`); }
  updateD365Settings(restaurantId, settings) { return this.request(`/api/d365/settings/${restaurantId}`, { method: 'PATCH', body: settings }); }
  getD365Accounts(restaurantId) { return this.request(`/api/d365/accounts/${restaurantId}`); }
  getD365Companies(restaurantId) { return this.request(`/api/d365/companies/${restaurantId}`); }
  syncD365Daily(restaurantId, date) { return this.request(`/api/d365/sync-daily/${restaurantId}${date ? `?date=${date}` : ''}`, { method: 'POST' }); }
  postOrderToD365(restaurantId, orderId) { return this.request(`/api/d365/post-order/${restaurantId}/${orderId}`, { method: 'POST' }); }
  syncD365Items(restaurantId, direction) { return this.request(`/api/d365/sync-items/${restaurantId}`, { method: 'POST', body: { direction } }); }
  syncD365Customers(restaurantId) { return this.request(`/api/d365/sync-customers/${restaurantId}`, { method: 'POST' }); }
  getD365SyncLog(restaurantId, params = {}) { const q = new URLSearchParams(params).toString(); return this.request(`/api/d365/sync-log/${restaurantId}${q ? `?${q}` : ''}`); }

  // ── Parking Management ──────────────────────────────────────
  getParkingConfig(restaurantId) { return this.request(`/api/parking/config/${restaurantId}`); }
  updateParkingConfig(restaurantId, data) { return this.request(`/api/parking/config/${restaurantId}`, { method: 'PUT', body: data }); }
  getParkingDashboardStats(restaurantId) { return this.request(`/api/parking/config/${restaurantId}/dashboard-stats`); }

  getParkingZones(restaurantId) { return this.request(`/api/parking/zones/${restaurantId}`); }
  createParkingZone(restaurantId, data) { return this.request(`/api/parking/zones/${restaurantId}`, { method: 'POST', body: data }); }
  updateParkingZone(restaurantId, zoneId, data) { return this.request(`/api/parking/zones/${restaurantId}/${zoneId}`, { method: 'PUT', body: data }); }
  deleteParkingZone(restaurantId, zoneId) { return this.request(`/api/parking/zones/${restaurantId}/${zoneId}`, { method: 'DELETE' }); }

  getParkingSlots(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    return this.request(`/api/parking/slots/${restaurantId}${query ? `?${query}` : ''}`);
  }
  createParkingSlot(restaurantId, data) { return this.request(`/api/parking/slots/${restaurantId}`, { method: 'POST', body: data }); }
  bulkCreateParkingSlots(restaurantId, data) { return this.request(`/api/parking/slots/${restaurantId}/bulk`, { method: 'POST', body: data }); }
  updateParkingSlot(restaurantId, slotId, data) { return this.request(`/api/parking/slots/${restaurantId}/${slotId}`, { method: 'PUT', body: data }); }
  deleteParkingSlot(restaurantId, slotId) { return this.request(`/api/parking/slots/${restaurantId}/${slotId}`, { method: 'DELETE' }); }

  getParkingRates(restaurantId) { return this.request(`/api/parking/rates/${restaurantId}`); }
  createParkingRate(restaurantId, data) { return this.request(`/api/parking/rates/${restaurantId}`, { method: 'POST', body: data }); }
  updateParkingRate(restaurantId, rateId, data) { return this.request(`/api/parking/rates/${restaurantId}/${rateId}`, { method: 'PUT', body: data }); }
  deleteParkingRate(restaurantId, rateId) { return this.request(`/api/parking/rates/${restaurantId}/${rateId}`, { method: 'DELETE' }); }

  getParkingTickets(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    return this.request(`/api/parking/tickets/${restaurantId}${query ? `?${query}` : ''}`);
  }
  getParkingTicket(restaurantId, ticketId) { return this.request(`/api/parking/tickets/${restaurantId}/${ticketId}`); }
  lookupParkingTicket(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    return this.request(`/api/parking/tickets/${restaurantId}/lookup${query ? `?${query}` : ''}`);
  }
  createParkingEntry(restaurantId, data) { return this.request(`/api/parking/tickets/${restaurantId}/entry`, { method: 'POST', body: data }); }
  processParkingExit(restaurantId, data) { return this.request(`/api/parking/tickets/${restaurantId}/exit`, { method: 'POST', body: data }); }
  confirmParkingExit(restaurantId, data) { return this.request(`/api/parking/tickets/${restaurantId}/exit/confirm`, { method: 'POST', body: data }); }
  updateParkingTicket(restaurantId, ticketId, data) { return this.request(`/api/parking/tickets/${restaurantId}/${ticketId}`, { method: 'PUT', body: data }); }
  cancelParkingTicket(restaurantId, ticketId, reason) { return this.request(`/api/parking/tickets/${restaurantId}/${ticketId}/cancel`, { method: 'POST', body: { reason } }); }
  getParkingTicketPrintData(restaurantId, ticketId) { return this.request(`/api/parking/tickets/${restaurantId}/${ticketId}/print-data`); }

  recognizeLicensePlate(restaurantId, formData) {
    return this.upload(`/api/parking/ai/recognize-plate/${restaurantId}`, formData);
  }

  getParkingReports(restaurantId, filters = {}) {
    const query = new URLSearchParams(filters).toString();
    return this.request(`/api/parking/reports/${restaurantId}${query ? `?${query}` : ''}`);
  }

  async downloadParkingReport(restaurantId, { startDate, endDate, staffId, format = 'xlsx' } = {}) {
    const params = new URLSearchParams();
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    if (staffId) params.append('staffId', staffId);
    params.append('format', format);

    const extMap = { csv: '.csv', xlsx: '.xlsx' };
    const ext = extMap[format] || '.csv';

    const token = this.getToken();
    const response = await fetch(`${getApiBase()}/api/parking/reports/${restaurantId}/download?${params.toString()}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) }
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: 'Download failed' }));
      throw new Error(err.error || 'Download failed');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `parking-report-${startDate || 'all'}${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Convert an image URL to base64 via backend proxy (avoids CORS on GCP Storage)
  async imageToBase64(url) {
    return this.request(`/api/utils/image-to-base64?url=${encodeURIComponent(url)}`);
  }

  // ── Delivery Management ──

  async getDeliveryPartners(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/partners`);
  }

  async assignDeliveryPartner(restaurantId, orderId, staffId, staffName) {
    return this.request(`/api/delivery/${restaurantId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ orderId, staffId, staffName }),
    });
  }

  async getActiveDeliveries(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/active`);
  }

  async getDeliverySettings(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/settings`);
  }

  // Auto-assign settings (owner / admin): { autoAssign, requireAccept, acceptTimeoutMin, maxPerRider }
  async saveDeliveryAssignSettings(restaurantId, settings) {
    return this.request(`/api/delivery/${restaurantId}/settings`, { method: 'PUT', body: settings });
  }

  // Delivery boys: list with load, quick-add (name + WhatsApp number), change channel / duty / remove.
  async getDeliveryRiders(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/riders`);
  }
  async addDeliveryRider(restaurantId, { name, phone, channel }) {
    return this.request(`/api/delivery/${restaurantId}/riders`, { method: 'POST', body: { name, phone, channel } });
  }
  async updateDeliveryRider(restaurantId, staffId, patch) {
    return this.request(`/api/delivery/${restaurantId}/riders/${encodeURIComponent(staffId)}`, { method: 'PATCH', body: patch });
  }
  // WhatsApp for delivery boys: connected + template status; submit the templates (owner / admin).
  async getDeliveryWhatsApp(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/whatsapp`);
  }
  async submitDeliveryTemplates(restaurantId) {
    return this.request(`/api/delivery/${restaurantId}/whatsapp/templates`, { method: 'POST', body: {} });
  }

  async unassignDelivery(restaurantId, orderId) {
    return this.request(`/api/delivery/${restaurantId}/unassign`, { method: 'POST', body: { orderId } });
  }

  // Counter marks the order delivered for the boy (frees him; completes the bill when it is paid).
  async markDeliveredByCounter(restaurantId, orderId, { paymentCollected = false, paymentMethod } = {}) {
    return this.request(`/api/delivery/${restaurantId}/mark-delivered`, { method: 'POST', body: { orderId, asManager: true, paymentCollected, paymentMethod } });
  }

  async getDeliveryTracking(restaurantId, orderId) {
    return this.request(`/api/delivery/${restaurantId}/tracking/${orderId}`);
  }

  async updateDeliverySettings(restaurantId, settings) {
    return this.request(`/api/restaurants/${restaurantId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(settings),
    });
  }
}

// Activation funnel events (see src/lib/analytics.js). Wraps the methods so the events fire
// only after the API call succeeded; "first_*" events fire once per restaurant.
const _afterSuccess = (name, fn) => {
  const orig = ApiClient.prototype[name];
  if (typeof orig !== 'function') return;
  ApiClient.prototype[name] = async function (...args) {
    const result = await orig.apply(this, args);
    try { fn(result, ...args); } catch { /* analytics must never break the app */ }
    return result;
  };
};
const _rid = (r, fallback) => r?.restaurant?.id || r?.restaurantId || r?.id || fallback || null;
_afterSuccess('createRestaurant', (r) => track('restaurant_created', { restaurant_id: _rid(r) }));
_afterSuccess('createMenuItem', (r, restaurantId) => trackOnce('first_menu_item_added', restaurantId, { restaurant_id: restaurantId, method: 'manual' }));
_afterSuccess('bulkUploadMenu', (r, restaurantId) => trackOnce('first_menu_item_added', restaurantId, { restaurant_id: restaurantId, method: 'bulk_upload' }));
_afterSuccess('createOrder', (r, orderData) => {
  const rid = orderData?.restaurantId || (typeof window !== 'undefined' && localStorage.getItem('selectedRestaurantId')) || null;
  trackOnce('first_order_created', rid, { restaurant_id: rid, order_type: orderData?.orderType || null });
  // One "active day" per restaurant per calendar day — cheap retention signal.
  trackOnce('pos_active_day', rid && `${rid}_${new Date().toISOString().slice(0, 10)}`, { restaurant_id: rid });
});
_afterSuccess('completeOrder', () => {
  const rid = (typeof window !== 'undefined' && localStorage.getItem('selectedRestaurantId')) || 'unknown';
  trackOnce('first_order_completed', rid, { restaurant_id: rid });
});
// apiClient.verifyPayment verifies a CUSTOMER's bill payment at the POS, not a DineOpen
// subscription (that is tracked on /billing), so it must not become a Google 'purchase'.
_afterSuccess('verifyPayment', () => track('pos_payment_verified'));

const apiClient = new ApiClient();

// Auto-sync auth from cookies to localStorage on module load (cross-tab support)
// This ensures localStorage has auth data before any page checks it directly
if (typeof window !== 'undefined') {
  apiClient.syncAuthFromCookies();
}

export default apiClient;
